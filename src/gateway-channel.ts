import type { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	GATEWAY_REQUEST_MAX_BYTES,
	type GatewayAllowlistEntry,
	type GatewayCallResult,
	type GatewayTransport,
	gatewayIntentPayload,
	gatewayOutboxAdapter,
} from "./gateway.ts";
import {
	checkCostBudget,
	enqueueOutbox,
	getOutbox,
	listUnresolvedOutbox,
	openAction,
	type RelayPolicy,
	recordVerdict,
	relayBatch,
	type WriteContext,
} from "./store.ts";

// Domain->supervisor gateway channel (SPEC domain channel packet):
// in-domain workers emit bounded chunk/head frames over the direct
// runner protocol; the supervisor reassembles, hash-binds, and relays
// through the existing gateway outbox adapter. The domain never sees
// credentials, URLs, model names, or estimates.

export const GATEWAY_CHUNK_BYTES = 2048;

export interface GatewayChunkFrame {
	version: 1;
	type: "gateway-chunk";
	seq: number;
	callId: string;
	index: number;
	data: string;
}

export interface GatewayRequestFrame {
	version: 1;
	type: "gateway-request";
	seq: number;
	callId: string;
	operationId: string;
	chunks: number;
	totalBytes: number;
	requestHash: string;
}

export type GatewayDeniedReason =
	| "unknown-operation"
	| "hash-mismatch"
	| "missing-chunks"
	| "chunk-index"
	| "request-too-large"
	| "busy"
	| "budget-denied"
	| "duplicate-call"
	| "unresolved-intent";

export type GatewayResultFrame =
	| {
			version: 1;
			type: "gateway-result";
			callId: string;
			outcome: "applied";
			evidenceRef: string;
			artifact: string;
			sha256: string;
			usageTokens: number;
	  }
	| {
			version: 1;
			type: "gateway-result";
			callId: string;
			outcome: "denied";
			reason: GatewayDeniedReason;
	  }
	| {
			version: 1;
			type: "gateway-result";
			callId: string;
			outcome: "failed";
			reason: "gateway-error";
	  };

export interface GatewayChannelOptions {
	allowlist: readonly GatewayAllowlistEntry[];
	/** Supervisor-side reserve estimates per operationId (never domain-supplied). */
	estimates: Readonly<Record<string, number>>;
	allowanceExpiresAt: number;
	transport: GatewayTransport;
	/** Host-side verdict actor; must be human:. */
	approver: string;
	/** Host-side action actor recorded on the audit action. */
	supervisorActor: string;
	timeoutMs?: number;
}

export interface GatewayChannelDeps extends GatewayChannelOptions {
	db: Database;
	ctx: WriteContext;
	deliverResponse: (
		callId: string,
		body: string,
	) => { artifact: string; sha256: string };
}

export function gatewayRequestFrames(
	callId: string,
	operationId: string,
	body: string,
	firstSeq: number,
): Array<GatewayChunkFrame | GatewayRequestFrame> {
	if (
		!callId ||
		!operationId ||
		!body ||
		!Number.isSafeInteger(firstSeq) ||
		firstSeq < 1
	)
		throw new Error("Invalid gateway request");
	const bytes = Buffer.from(body, "utf8");
	const chunks = Math.ceil(bytes.length / GATEWAY_CHUNK_BYTES);
	const frames: Array<GatewayChunkFrame | GatewayRequestFrame> = [];
	let seq = firstSeq;
	for (let index = 0; index < chunks; index++) {
		frames.push({
			version: 1,
			type: "gateway-chunk",
			seq: seq++,
			callId,
			index,
			data: bytes
				.subarray(
					index * GATEWAY_CHUNK_BYTES,
					(index + 1) * GATEWAY_CHUNK_BYTES,
				)
				.toString("base64"),
		});
	}
	frames.push({
		version: 1,
		type: "gateway-request",
		seq,
		callId,
		operationId,
		chunks,
		totalBytes: bytes.length,
		requestHash: createHash("sha256").update(bytes).digest("hex"),
	});
	return frames;
}

/**
 * Deliver an applied response body as a workspace artifact. Same-body
 * redelivery (hash-bound callId) reuses the existing file instead of
 * failing after settle; different content under the same name throws.
 */
export function deliverWorkspaceResponse(
	workspaceRoot: string,
	callId: string,
	body: string,
	aclUids: readonly string[] = [],
): { artifact: string; sha256: string } {
	const artifact = `gateway-response-${callId}.json`;
	const path = join(workspaceRoot, artifact);
	try {
		writeFileSync(path, body, { flag: "wx", mode: 0o640 });
	} catch (e) {
		if ((e as { code?: string }).code !== "EEXIST") throw e;
		if (readFileSync(path, "utf8") !== body) throw e;
	}
	// The artifact is created as the supervisor UID with mode 0640; the
	// in-domain worker runs as a mapped subordinate UID (65532 inside
	// the namespace), so grant it named-user read explicitly. Failure
	// to grant fails delivery closed rather than reporting applied for
	// a body the worker cannot read.
	const uids = [...new Set(aclUids)];
	for (const uid of uids) {
		if (!/^\d+$/.test(uid)) throw new Error("artifact ACL grant failed");
	}
	if (uids.length) {
		const child = spawnSync(
			"/usr/bin/setfacl",
			["-m", uids.map((uid) => `u:${uid}:r--`).join(","), path],
			{ stdio: "pipe" },
		);
		if (child.status !== 0) throw new Error("artifact ACL grant failed");
	}
	return {
		artifact,
		sha256: createHash("sha256").update(body).digest("hex"),
	};
}

function denied(
	callId: string,
	reason: GatewayDeniedReason,
): GatewayResultFrame {
	return {
		version: 1,
		type: "gateway-result",
		callId,
		outcome: "denied",
		reason,
	};
}

export function createGatewayChannel(deps: GatewayChannelDeps) {
	let active: {
		callId: string;
		chunks: Map<number, Buffer>;
		bytes: number;
	} | null = null;
	let executingCallId: string | null = null;
	let executingController: AbortController | null = null;
	const completedCallIds = new Set<string>();

	function handleChunk(frame: GatewayChunkFrame): GatewayResultFrame | null {
		if (completedCallIds.has(frame.callId))
			return denied(frame.callId, "duplicate-call");
		if (executingCallId !== null) return denied(frame.callId, "busy");
		if (active && active.callId !== frame.callId)
			return denied(frame.callId, "busy");
		if (!active) {
			if (frame.index !== 0) return denied(frame.callId, "chunk-index");
			active = { callId: frame.callId, chunks: new Map(), bytes: 0 };
		}
		if (active.chunks.has(frame.index))
			return denied(frame.callId, "chunk-index");
		const decoded = Buffer.from(frame.data, "base64");
		active.bytes += decoded.length;
		if (active.bytes > GATEWAY_REQUEST_MAX_BYTES) {
			active = null;
			return denied(frame.callId, "request-too-large");
		}
		active.chunks.set(frame.index, decoded);
		return null;
	}

	async function handleRequest(
		frame: GatewayRequestFrame,
	): Promise<GatewayResultFrame> {
		if (completedCallIds.has(frame.callId))
			return denied(frame.callId, "duplicate-call");
		if (executingCallId !== null) return denied(frame.callId, "busy");
		if (!active || active.callId !== frame.callId)
			return denied(frame.callId, "missing-chunks");
		const assembled = active;
		active = null;
		if (assembled.chunks.size !== frame.chunks)
			return denied(frame.callId, "missing-chunks");
		const parts: Buffer[] = [];
		for (let index = 0; index < frame.chunks; index++) {
			const part = assembled.chunks.get(index);
			if (!part) return denied(frame.callId, "missing-chunks");
			parts.push(part);
		}
		const bytes = Buffer.concat(parts);
		if (bytes.length !== frame.totalBytes)
			return denied(frame.callId, "hash-mismatch");
		if (bytes.length > GATEWAY_REQUEST_MAX_BYTES)
			return denied(frame.callId, "request-too-large");
		if (createHash("sha256").update(bytes).digest("hex") !== frame.requestHash)
			return denied(frame.callId, "hash-mismatch");
		const estimate = deps.estimates[frame.operationId];
		const allowed = deps.allowlist.some(
			(entry) => entry.operationId === frame.operationId,
		);
		if (
			!allowed ||
			estimate === undefined ||
			!Number.isSafeInteger(estimate) ||
			estimate < 0
		)
			return denied(frame.callId, "unknown-operation");
		let budgetOk = false;
		try {
			budgetOk = checkCostBudget(deps.db, deps.ctx, { estimate }).ok;
		} catch {
			budgetOk = false;
		}
		if (!budgetOk) return denied(frame.callId, "budget-denied");
		// Fence before creating any action/intent: an earlier unresolved
		// gateway intent (e.g. lost ack) blocks new dispatch for the run,
		// mirroring the CLI fence — no orphaned pending intent is created.
		if (
			listUnresolvedOutbox(deps.db, { runId: deps.ctx.runId }).some(
				(row) => row.kind === "fixture:gateway-call",
			)
		)
			return denied(frame.callId, "unresolved-intent");
		executingCallId = frame.callId;
		executingController = new AbortController();
		completedCallIds.add(frame.callId);
		try {
			const body = bytes.toString("utf8");
			const actionId = randomUUID();
			const intentId = randomUUID();
			openAction(deps.db, {
				runId: deps.ctx.runId,
				threadId: deps.ctx.threadId,
				actionId,
				action: "fixture:gateway",
				actor: deps.supervisorActor,
				tier: "standard",
			});
			recordVerdict(deps.db, {
				runId: deps.ctx.runId,
				threadId: deps.ctx.threadId,
				actionId,
				actor: deps.approver,
				decision: "allowed",
				evidenceRef: "approval:gateway-channel",
			});
			const intent = {
				intentId,
				actionId,
				kind: "fixture:gateway-call",
				target: `fixture:gateway:${frame.operationId}`,
				payload: gatewayIntentPayload({
					callId: frame.callId,
					operationId: frame.operationId,
					body,
					estimateTokens: estimate,
				}),
				replay: "reconcile" as const,
			};
			deps.db
				.transaction(() => enqueueOutbox(deps.db, deps.ctx, intent))
				.immediate();
			const callLog = new Map<string, GatewayCallResult>();
			const adapter = gatewayOutboxAdapter({
				db: deps.db,
				ctx: deps.ctx,
				operationId: frame.operationId,
				allowlist: deps.allowlist,
				allowanceExpiresAt: deps.allowanceExpiresAt,
				transport: (req) =>
					deps.transport(
						executingController
							? { ...req, signal: executingController.signal }
							: req,
					),
				...(deps.timeoutMs !== undefined ? { timeoutMs: deps.timeoutMs } : {}),
				callLog,
			});
			const policy: RelayPolicy = {
				defaultEffect: "deny",
				rules: [
					{
						scope: "global",
						tool: "fixture:*",
						pattern: "fixture:*",
						effect: "allow",
					},
				],
				deadlineMs: Date.now() + 60_000,
				authority: { kind: "root" },
			};
			await relayBatch(deps.db, deps.ctx, policy, adapter);
			const row = getOutbox(deps.db, intentId);
			const result = callLog.get(frame.callId);
			if (row?.state !== "applied" || !result)
				return {
					version: 1,
					type: "gateway-result",
					callId: frame.callId,
					outcome: "failed",
					reason: "gateway-error",
				};
			const delivered = deps.deliverResponse(frame.callId, result.body);
			return {
				version: 1,
				type: "gateway-result",
				callId: frame.callId,
				outcome: "applied",
				evidenceRef: `trace:gateway-call:${frame.callId}`,
				artifact: delivered.artifact,
				sha256: delivered.sha256,
				usageTokens: result.usageTokens,
			};
		} catch {
			return {
				version: 1,
				type: "gateway-result",
				callId: frame.callId,
				outcome: "failed",
				reason: "gateway-error",
			};
		} finally {
			executingCallId = null;
			executingController = null;
		}
	}

	function abortInFlight(): void {
		executingController?.abort();
	}

	return { handleChunk, handleRequest, abortInFlight };
}
