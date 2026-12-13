import type { Database } from "bun:sqlite";
import {
	checkCostBudget,
	isKilled,
	recordUsage,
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

const inFlightByRun = new Map<string, number>();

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
		(inFlightByRun.get(ctx.runId) ?? 0) + (args.inFlightReserved ?? 0);
	const check = checkCostBudget(db, ctx, {
		estimate: request.estimateTokens,
		inFlightReserved: reserved,
	});
	if (!check.ok)
		throw new Error(
			"Gateway budget denied: cost-tokens estimate exceeds limit",
		);
	inFlightByRun.set(
		ctx.runId,
		(inFlightByRun.get(ctx.runId) ?? 0) + request.estimateTokens,
	);
	const settle = (amount: number) => {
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
			// Settle is best-effort on scrubbed-error paths; the caller-visible
			// outcome stays the scrubbed gateway error.
		}
	};
	try {
		let resp: GatewayTransportResponse;
		try {
			resp = await Promise.race([
				args.transport({
					host: op.host,
					path: op.pathTemplate,
					method: op.method,
					body: request.body,
					timeoutMs,
				}),
				new Promise<never>((_, reject) =>
					setTimeout(() => reject(new GatewayTimeout()), timeoutMs),
				),
			]);
		} catch (e) {
			settle(request.estimateTokens);
			if (e instanceof GatewayTimeout)
				throw new Error("Gateway call failed: timeout");
			throw new Error("Gateway call failed: transport-error");
		}
		const resCap = Math.min(
			op.maxResponseBytes ?? GATEWAY_RESPONSE_MAX_BYTES,
			GATEWAY_RESPONSE_MAX_BYTES,
		);
		if (Buffer.byteLength(resp.body, "utf8") > resCap) {
			settle(request.estimateTokens);
			throw new Error(
				`Gateway call failed: response-too-large (bound ${resCap})`,
			);
		}
		const actual = resp.usageTokens ?? request.estimateTokens;
		if (resp.status >= 400) {
			settle(actual);
			throw new Error(`Gateway call failed: http-${resp.status}`);
		}
		settle(actual);
		return {
			callId: request.callId,
			status: resp.status,
			body: resp.body,
			usageTokens: actual,
		};
	} finally {
		inFlightByRun.set(
			ctx.runId,
			Math.max(0, (inFlightByRun.get(ctx.runId) ?? 0) - request.estimateTokens),
		);
	}
}

/**
 * HTTPS transport for the future approved fixture slice. Credentials come
 * from the supplied header factory (supervisor side only, never persisted).
 * Note: response size is enforced by the caller after `text()` buffering;
 * streaming cap enforcement is future hardening.
 */
export function createHttpsGatewayTransport(
	credentialHeaders: () => Record<string, string>,
): GatewayTransport {
	return async (req) => {
		const res = await fetch(`https://${req.host}${req.path}`, {
			method: req.method,
			headers: { ...credentialHeaders(), "content-type": "application/json" },
			body: req.method === "GET" ? undefined : req.body,
			signal: AbortSignal.timeout(req.timeoutMs),
		});
		const body = await res.text();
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
