#!/usr/bin/env bun
// Fixture-only OpenRouter gateway call (ADR-033 allowance, recorded
// 2026-12-13): one bounded chat completion through executeGatewayCall
// with reserve/settle metering. Requires OPENROUTER_API_KEY in the
// supervisor environment; the key is never printed or persisted.
// Usage: OPENROUTER_API_KEY=... bun scripts/gateway-fixture.ts
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as loom from "../src/index.ts";

const ALLOWANCE_EXPIRES_AT = Date.parse("2026-12-20T00:00:00Z");
const key = process.env.OPENROUTER_API_KEY;
if (!key) {
	console.error("OPENROUTER_API_KEY is not set in the supervisor environment");
	process.exit(1);
}

const dir = mkdtempSync(join(tmpdir(), "loom-gateway-fixture-"));
const db = loom.openDb(join(dir, "fixture.sqlite"));
try {
	loom.initSchema(db);
	const ctx = {
		runId: "fixture",
		threadId: "main",
		workspace: "fixture:gateway",
		owner: "worker",
		epoch: 1,
		nowMs: Date.now(),
	};
	const lease = loom.acquireWorkspaceLease(db, {
		runId: ctx.runId,
		workspace: ctx.workspace,
		owner: ctx.owner,
		ttlMs: 600_000,
		nowMs: ctx.nowMs,
	});
	if (!lease.ok) throw new Error("fixture lease failed");
	loom.initRun(
		db,
		{
			runId: ctx.runId,
			runbook: "gateway-fixture",
			goal: "One bounded OpenRouter fixture call",
			scale: "small",
			frameworkCommit: "a".repeat(40),
			frameworkVersion: "2.1.0",
			frameworkLockSha256: "b".repeat(64),
		},
		ctx,
	);
	loom.setBudgetLimit(db, {
		runId: ctx.runId,
		kind: "cost-tokens",
		limit: 200_000,
	});
	const body = JSON.stringify({
		model: "meta/muse-ember-1.1:free",
		messages: [
			{ role: "user", content: "Reply with exactly: loom-fixture-ok" },
		],
		max_tokens: 2000,
	});
	const result = await loom.executeGatewayCall(db, ctx, {
		allowlist: [
			{
				operationId: "fixture.chat",
				host: "openrouter.ai",
				pathTemplate: "/api/v1/chat/completions",
				method: "POST",
			},
		],
		allowanceExpiresAt: ALLOWANCE_EXPIRES_AT,
		request: {
			callId: "fixture-call-1",
			operationId: "fixture.chat",
			body,
			estimateTokens: 2500,
		},
		transport: loom.createHttpsGatewayTransport(() => ({
			Authorization: `Bearer ${key}`,
		})),
	});
	console.log(
		JSON.stringify({
			ok: true,
			status: result.status,
			usageTokens: result.usageTokens,
			bodySha256: createHash("sha256").update(result.body).digest("hex"),
			bodyPreview: result.body.slice(0, 200),
		}),
	);
} catch (e) {
	console.error(
		JSON.stringify({
			ok: false,
			error: e instanceof Error ? e.message : "gateway fixture failed",
		}),
	);
	process.exitCode = 1;
} finally {
	db.close();
	rmSync(dir, { recursive: true, force: true });
}
