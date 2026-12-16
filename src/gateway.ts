import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	checkCostBudget,
	isKilled,
	recordUsage,
	type SyntheticOutboxAdapter,
	type WriteContext,
} from "./store.ts";

// Supervisor-mediated provider gateway scaffolding (ADR-033, Proposed
// allowance pending): no network effect happens unless a caller injects a
// transport; the default HTTPS transport exists for the future approved
// fixture slice and is not invoked by tests.
export const GATEWAY_REQUEST_MAX_BYTES = 131_072;
export const GATEWAY_RESPONSE_MAX_BYTES = 262_144;
export const GATEWAY_TIMEOUT_MS = 30_000;

export interface GatewayAllowlistEntry {
	operationId: string;
	host: string;
	pathTemplate: string;
	method: string;
	maxRequestBytes?: number;
	maxResponseBytes?: number;
}

export interface GatewayRequest {
	callId: string;
	operationId: string;
	body: string;
	estimateTokens: number;
}

export interface GatewayTransportRequest {
	host: string;
	path: string;
	method: string;
	body: string;
	timeoutMs: number;
	maxResponseBytes?: number;
	signal?: AbortSignal;
}

export interface GatewayTransportResponse {
	status: number;
	body: string;
	usageTokens?: number;
}

export type GatewayTransport = (
	req: GatewayTransportRequest,
) => Promise<GatewayTransportResponse>;

export interface GatewayCallResult {
	callId: string;
	status: number;
	body: string;
	usageTokens: number;
}

/** Recorded ADR-033 allowance expiry (decisions.md; extended 2026-12-16). */
export const GATEWAY_FIXTURE_ALLOWANCE_EXPIRES_AT = Date.parse(
	"2026-12-31T00:00:00Z",
);

/** Recorded ADR-033 allowance model (amended 2026-12-16; predecessor retired). */
export const GATEWAY_FIXTURE_MODEL = "nvidia/nemotron-3.5-lightning:free";

/** Recorded ADR-033 cost-tokens cap (decisions.md; 1B extension 2026-12-14). */
export const GATEWAY_FIXTURE_TOKEN_CAP = 1_000_000_000;

function readEnvFileKey(homeDir: string, name: string): string | undefined {
	const path = join(homeDir, ".config", "loom", "openrouter.env");
	if (!existsSync(path)) return undefined;
	try {
		// Credential file must not be group/world accessible.
		if ((statSync(path).mode & 0o077) !== 0) return undefined;
	} catch {
		return undefined;
	}
	for (const line of readFileSync(path, "utf8").split("\n")) {
		const m = new RegExp(`^(?:export\\s+)?${name}=(.*)$`).exec(line.trim());
		if (m?.[1]) return m[1].trim().replace(/^["']|["']$/g, "");
	}
	return undefined;
}

/**
 * Resolve the OpenRouter key supervisor-side only, in order:
 * OPENROUTER_API_KEY env, env-file OPENROUTER_API_KEY, then the
 * OPENROUTER_API_KEY_BACKUP fallbacks (env, env file) — the backup
 * exists so a primary-key daily-quota exhaustion does not block
 * recorded-allowance work (owner-supplied 2026-12-16). Never
 * persisted or logged by callers.
 */
export function loadGatewayApiKey(
	env: NodeJS.ProcessEnv = process.env,
	homeDir: string = homedir(),
): string | undefined {
	if (env.OPENROUTER_API_KEY) return env.OPENROUTER_API_KEY;
	const primary = readEnvFileKey(homeDir, "OPENROUTER_API_KEY");
	if (primary) return primary;
	if (env.OPENROUTER_API_KEY_BACKUP) return env.OPENROUTER_API_KEY_BACKUP;
	return readEnvFileKey(homeDir, "OPENROUTER_API_KEY_BACKUP");
}

// In-flight reserves scoped per Database instance: two stores sharing a
// runId in one process must not share reservation state.
const inFlightByDb = new WeakMap<Database, Map<string, number>>();
function inFlightFor(db: Database): Map<string, number> {
	let byRun = inFlightByDb.get(db);
	if (!byRun) {
		byRun = new Map();
		inFlightByDb.set(db, byRun);
	}
	return byRun;
}

class GatewayTimeout extends Error {}

export async function executeGatewayCall(
	db: Database,
	ctx: WriteContext,
	args: {
		allowlist: readonly GatewayAllowlistEntry[];
		allowanceExpiresAt: number;
		request: GatewayRequest;
		transport: GatewayTransport;
		timeoutMs?: number;
		inFlightReserved?: number;
	},
): Promise<GatewayCallResult> {
	const now = ctx.nowMs ?? Date.now();
	if (!Number.isSafeInteger(now))
		throw new Error("Invalid gateway context time");
	const { request } = args;
	const op = args.allowlist.find((e) => e.operationId === request.operationId);
	if (!op)
		throw new Error(
			`Gateway allowlist denial: unknown operation ${request.operationId}`,
		);
	if (args.allowanceExpiresAt <= now)
		throw new Error("Gateway allowance expired");
	if (isKilled(db, ctx.runId)) throw new Error("Gateway call denied: killed");
	const reqCap = Math.min(
		op.maxRequestBytes ?? GATEWAY_REQUEST_MAX_BYTES,
		GATEWAY_REQUEST_MAX_BYTES,
	);
	if (Buffer.byteLength(request.body, "utf8") > reqCap)
		throw new Error(
			`Gateway request-too-large: body exceeds ${reqCap} byte bound`,
		);
	const timeoutMs = args.timeoutMs ?? GATEWAY_TIMEOUT_MS;
	const reserved =
		(inFlightFor(db).get(ctx.runId) ?? 0) + (args.inFlightReserved ?? 0);
	const check = checkCostBudget(db, ctx, {
		estimate: request.estimateTokens,
		inFlightReserved: reserved,
	});
	if (!check.ok)
		throw new Error(
			"Gateway budget denied: cost-tokens estimate exceeds limit",
		);
	inFlightFor(db).set(
		ctx.runId,
		(inFlightFor(db).get(ctx.runId) ?? 0) + request.estimateTokens,
	);
	// Strict settle (success path) fails closed: a metering write failure
	// withholds the result. Best-effort settle (scrubbed error paths)
	// keeps the caller-visible outcome the gateway error itself.
	const settle = (amount: number, mode: "strict" | "best-effort") => {
		if (amount <= 0) return;
		try {
			recordUsage(db, {
				runId: ctx.runId,
				threadId: ctx.threadId,
				kind: "cost-tokens",
				amount,
				evidenceRef: `trace:gateway-call:${request.callId}`,
				nowMs: now,
			});
		} catch {
			if (mode === "strict")
				throw new Error("Gateway call failed: metering-error");
		}
	};
	const resCap = Math.min(
		op.maxResponseBytes ?? GATEWAY_RESPONSE_MAX_BYTES,
		GATEWAY_RESPONSE_MAX_BYTES,
	);
	try {
		let resp: GatewayTransportResponse;
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			resp = await Promise.race([
				args.transport({
					host: op.host,
					path: op.pathTemplate,
					method: op.method,
					body: request.body,
					timeoutMs,
					maxResponseBytes: resCap,
				}),
				new Promise<never>((_, reject) => {
					timer = setTimeout(() => reject(new GatewayTimeout()), timeoutMs);
				}),
			]);
		} catch (e) {
			settle(request.estimateTokens, "best-effort");
			if (e instanceof GatewayTimeout)
				throw new Error("Gateway call failed: timeout");
			if (e instanceof Error && e.message.startsWith("response-too-large"))
				throw new Error(
					`Gateway call failed: response-too-large (bound ${resCap})`,
				);
			throw new Error("Gateway call failed: transport-error");
		} finally {
			if (timer !== undefined) clearTimeout(timer);
		}
		if (Buffer.byteLength(resp.body, "utf8") > resCap) {
			settle(request.estimateTokens, "best-effort");
			throw new Error(
				`Gateway call failed: response-too-large (bound ${resCap})`,
			);
		}
		const usageValid =
			resp.usageTokens === undefined ||
			(Number.isSafeInteger(resp.usageTokens) && resp.usageTokens > 0);
		const actual = usageValid
			? (resp.usageTokens ?? request.estimateTokens)
			: request.estimateTokens;
		if (resp.status >= 400) {
			settle(actual, "best-effort");
			throw new Error(`Gateway call failed: http-${resp.status}`);
		}
		if (!usageValid) {
			settle(actual, "best-effort");
			throw new Error("Gateway call failed: metering-error");
		}
		settle(actual, "strict");
		return {
			callId: request.callId,
			status: resp.status,
			body: resp.body,
			usageTokens: actual,
		};
	} finally {
		inFlightFor(db).set(
			ctx.runId,
			Math.max(
				0,
				(inFlightFor(db).get(ctx.runId) ?? 0) - request.estimateTokens,
			),
		);
	}
}

/**
 * HTTPS transport for the future approved fixture slice. Credentials come
 * from the supplied header factory (supervisor side only, never persisted).
 * Response bodies are read streaming and aborted past the caller's byte
 * cap (`response-too-large`), so oversized payloads never fully buffer.
 */
export function createHttpsGatewayTransport(
	credentialHeaders: () => Record<string, string>,
	fetchFn?: typeof fetch,
): GatewayTransport {
	return async (req) => {
		const timeoutSignal = AbortSignal.timeout(req.timeoutMs);
		const signal =
			req.signal && typeof AbortSignal.any === "function"
				? AbortSignal.any([timeoutSignal, req.signal])
				: (req.signal ?? timeoutSignal);
		const res = await (fetchFn ?? globalThis.fetch)(
			`https://${req.host}${req.path}`,
			{
				method: req.method,
				headers: {
					...credentialHeaders(),
					"content-type": "application/json",
				},
				body: req.method === "GET" ? undefined : req.body,
				// Credentialed requests must never follow a redirect off-allowlist.
				redirect: "error",
				signal,
			},
		);
		const maxBytes = req.maxResponseBytes ?? GATEWAY_RESPONSE_MAX_BYTES;
		let body: string;
		if (res.body) {
			const reader = res.body.getReader();
			const dec = new TextDecoder();
			let text = "";
			let bytes = 0;
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				bytes += value.byteLength;
				if (bytes > maxBytes) {
					try {
						await reader.cancel();
					} catch {}
					throw new Error("response-too-large");
				}
				text += dec.decode(value, { stream: true });
			}
			body = text + dec.decode();
		} else {
			body = await res.text();
			if (Buffer.byteLength(body, "utf8") > maxBytes)
				throw new Error("response-too-large");
		}
		let usageTokens: number | undefined;
		try {
			const parsed = JSON.parse(body) as {
				usage?: { total_tokens?: number; totalTokens?: number };
			};
			usageTokens = parsed.usage?.total_tokens ?? parsed.usage?.totalTokens;
		} catch {}
		const out: GatewayTransportResponse = { status: res.status, body };
		if (usageTokens !== undefined) out.usageTokens = usageTokens;
		return out;
	};
}

/** Hash-bound outbox payload for one gateway call (ADR-033 packet §3). */
export function gatewayIntentPayload(args: {
	callId: string;
	operationId: string;
	body: string;
	estimateTokens: number;
}): string {
	return JSON.stringify({
		gatewayCallId: args.callId,
		operationId: args.operationId,
		body: args.body,
		estimateTokens: args.estimateTokens,
		requestHash: createHash("sha256").update(args.body).digest("hex"),
	});
}

export interface GatewayOutboxAdapterArgs {
	db: Database;
	ctx: WriteContext;
	operationId: string;
	allowlist: readonly GatewayAllowlistEntry[];
	allowanceExpiresAt: number;
	transport: GatewayTransport;
	timeoutMs?: number;
	inFlightReserved?: number;
	/** Idempotency log shared across relays of one supervisor process:
	 * a lost-ack retry returns the recorded result without redispatch
	 * or a second settle. */
	callLog?: Map<string, GatewayCallResult>;
}

/**
 * Relay adapter wrapping `executeGatewayCall` as an outbox intent
 * (`kind=fixture:gateway-call`, `target=fixture:gateway:<operationId>`, replay=reconcile).
 * Payload must be `gatewayIntentPayload` output; hash mismatch fails
 * before transport. Lost gateway ack ⇒ intent `unknown` ⇒ retry returns
 * the call-log result without a second dispatch or settle.
 */
export function gatewayOutboxAdapter(
	args: GatewayOutboxAdapterArgs,
): SyntheticOutboxAdapter {
	const callLog = args.callLog ?? new Map<string, GatewayCallResult>();
	return {
		synthetic: true,
		kind: "fixture:gateway-call",
		target: `fixture:gateway:${args.operationId}`,
		replay: "reconcile",
		async execute(intent) {
			let parsed: {
				gatewayCallId?: unknown;
				operationId?: unknown;
				body?: unknown;
				estimateTokens?: unknown;
				requestHash?: unknown;
			};
			try {
				parsed = JSON.parse(intent.payload);
			} catch {
				throw new Error("Gateway call failed: payload");
			}
			if (
				typeof parsed.gatewayCallId !== "string" ||
				parsed.operationId !== args.operationId ||
				typeof parsed.body !== "string" ||
				!Number.isSafeInteger(parsed.estimateTokens) ||
				typeof parsed.requestHash !== "string"
			)
				throw new Error("Gateway call failed: payload");
			const callId = parsed.gatewayCallId;
			const body = parsed.body;
			const digest = createHash("sha256").update(body).digest("hex");
			if (digest !== parsed.requestHash)
				throw new Error("Gateway call failed: payload-hash");
			const cached = callLog.get(callId);
			if (cached)
				return {
					outcome: "applied",
					evidenceRef: `trace:gateway-call:${callId}`,
				};
			const result = await executeGatewayCall(args.db, args.ctx, {
				allowlist: args.allowlist,
				allowanceExpiresAt: args.allowanceExpiresAt,
				request: {
					callId,
					operationId: args.operationId,
					body,
					estimateTokens: parsed.estimateTokens as number,
				},
				transport: args.transport,
				...(args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : {}),
				...(args.inFlightReserved !== undefined
					? { inFlightReserved: args.inFlightReserved }
					: {}),
			});
			callLog.set(callId, result);
			return {
				outcome: "applied",
				evidenceRef: `trace:gateway-call:${callId}`,
			};
		},
	};
}
