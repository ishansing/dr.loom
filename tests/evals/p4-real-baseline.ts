import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import * as s from "../../src/index.ts";

// P4 real-cost repeats (lab-gated, spends real allowance):
// each baseline lane runs its offline golden 3x exactly as
// p3-baseline.ts asserts, plus one live gateway call per rep through
// the persistent ledger (outbox adapter + HTTPS transport), recording
// actual tokens/duration. Golden outcomes stay offline-asserted;
// provider responses are shape-checked only (applied + usage>0) —
// this evidences real provider cost/duration metering at
// golden-repeat scale, not model-quality equivalence.
// Requires: LOOM_REAL_BASELINE=1, LOOM_GATEWAY_LEDGER=<path to ledger
// DB with a configured gw run>, supervisor-side OPENROUTER_API_KEY
// (env or ~/.config/loom/openrouter.env). No spend occurs otherwise.
const COST = "real-metered";
const REPS = 3;

const lanes = [
	{
		name: "small",
		file: "p3-offline-golden.ts",
		outcome: "verified-fixture",
		dispatches: 1,
		interventionsPerRun: 0,
	},
	{
		name: "standard",
		file: "p3-standard-golden.ts",
		outcome: "verified-standard",
		dispatches: 2,
		interventionsPerRun: 1,
	},
	{
		name: "greenfield",
		file: "p3-greenfield-golden.ts",
		outcome: "verified-greenfield",
		dispatches: 2,
		interventionsPerRun: 1,
	},
	{
		name: "demo",
		file: "p3-product-demo.ts",
		outcome: "demo-verified",
		dispatches: 2,
		interventionsPerRun: 1,
	},
	{
		name: "demo-memory",
		file: "p3-product-demo.ts",
		args: ["--memory"],
		outcome: "demo-verified",
		dispatches: 2,
		interventionsPerRun: 1,
	},
	{
		name: "demo-tasks",
		file: "p3-product-demo.ts",
		args: ["--tasks"],
		outcome: "demo-verified",
		dispatches: 2,
		interventionsPerRun: 1,
	},
	{
		name: "demo-memory-tasks",
		file: "p3-product-demo.ts",
		args: ["--memory", "--tasks"],
		outcome: "demo-verified",
		dispatches: 2,
		interventionsPerRun: 1,
	},
	{
		name: "demo-budget-memory",
		file: "p3-product-demo.ts",
		args: ["--memory", "--budget"],
		outcome: "demo-verified",
		dispatches: 2,
		interventionsPerRun: 1,
	},
] as const;

if (process.env.LOOM_REAL_BASELINE !== "1") {
	console.log(
		JSON.stringify({
			skipped: true,
			reason:
				"set LOOM_REAL_BASELINE=1 and LOOM_GATEWAY_LEDGER=<ledger db path>; no provider effect",
		}),
	);
	process.exit(0);
}
const ledgerPath = process.env.LOOM_GATEWAY_LEDGER;
assert.ok(ledgerPath, "LOOM_GATEWAY_LEDGER required");
const key = s.loadGatewayApiKey();
assert.ok(key, "OPENROUTER_API_KEY not available supervisor-side");

const RUN_ID = process.env.LOOM_GATEWAY_LEDGER_RUN ?? "gw-ledger";
const WORKSPACE =
	process.env.LOOM_GATEWAY_LEDGER_WORKSPACE ?? "fixture:gateway-ledger";
const OWNER = process.env.LOOM_GATEWAY_LEDGER_OWNER ?? "worker";
const THREAD = "main-3";

const db = s.openExistingDb(ledgerPath);
try {
	const startedAt = Date.now();
	const lease = s.acquireWorkspaceLease(db, {
		runId: RUN_ID,
		workspace: WORKSPACE,
		owner: OWNER,
		ttlMs: 900_000,
		nowMs: startedAt,
	});
	assert.ok(lease.ok, "ledger lease failed");
	const ctx: s.WriteContext = {
		runId: RUN_ID,
		threadId: THREAD,
		workspace: WORKSPACE,
		owner: OWNER,
		epoch: lease.epoch,
		nowMs: startedAt,
	};
	const usedBefore = s.getBudget(db, RUN_ID, "cost-tokens")?.used ?? 0;
	const policy: s.RelayPolicy = {
		defaultEffect: "deny",
		rules: [
			{
				scope: "global",
				tool: "fixture:*",
				pattern: "fixture:*",
				effect: "allow",
			},
		],
		deadlineMs: Date.now() + 900_000,
		authority: { kind: "root" },
	};
	const failedAttempts = new Map<string, number>();
	let gatewayCallsMade = 0;
	const summary: Record<string, unknown> = {};
	for (const lane of lanes) {
		const durations: number[] = [];
		const gateway: Array<Record<string, unknown>> = [];
		for (let rep = 0; rep < REPS; rep++) {
			const child = Bun.spawnSync(
				[
					process.execPath,
					fileURLToPath(new URL(`./${lane.file}`, import.meta.url)),
					...("args" in lane ? lane.args : []),
				],
				{ stdout: "pipe", stderr: "pipe" },
			);
			assert.equal(child.exitCode, 0, `${lane.name} rep ${rep} golden failed`);
			const lines = child.stdout.toString().trim().split("\n");
			const out = JSON.parse(lines[lines.length - 1]!);
			assert.equal(
				out.outcome,
				lane.outcome,
				`${lane.name} rep ${rep} outcome`,
			);
			assert.equal(
				out.dispatches,
				lane.dispatches,
				`${lane.name} rep ${rep} dispatches`,
			);
			assert.equal(typeof out.durationMs, "number");
			durations.push(out.durationMs);

			// One applied call per rep; a transient provider failure
			// (e.g. free-tier 429) cancels the unknown intent and retries
			// once, with failed attempts counted honestly in the summary.
			let applied: s.GatewayCallResult | undefined;
			let gatewayMs = 0;
			for (let attempt = 0; attempt < 3 && !applied; attempt++) {
				// Pace live calls (free-tier windows are strict): 15s between calls.
				if (gatewayCallsMade > 0) await Bun.sleep(15_000);
				gatewayCallsMade++;
				const callId = `real-${lane.name}-${rep}-a${attempt}`;
				const actionId = randomUUID();
				const intentId = randomUUID();
				s.openAction(db, {
					runId: RUN_ID,
					threadId: THREAD,
					actionId,
					action: "fixture:gateway",
					actor: "agent:real-baseline",
					tier: "standard",
				});
				s.recordVerdict(db, {
					runId: RUN_ID,
					threadId: THREAD,
					actionId,
					actor: "human:operator",
					decision: "allowed",
					evidenceRef: "approval:real-baseline",
				});
				const body = JSON.stringify({
					model: s.GATEWAY_FIXTURE_MODEL,
					messages: [
						{
							role: "user",
							content: `Reply with exactly: loom-real-${lane.name}-${rep}`,
						},
					],
					max_tokens: 2000,
				});
				const intent: s.OutboxIntent = {
					intentId,
					actionId,
					kind: "fixture:gateway-call",
					target: "fixture:gateway:fixture.chat",
					payload: s.gatewayIntentPayload({
						callId,
						operationId: "fixture.chat",
						body,
						estimateTokens: 2500,
					}),
					replay: "reconcile",
				};
				db.transaction(() => s.enqueueOutbox(db, ctx, intent)).immediate();
				const callLog = new Map<string, s.GatewayCallResult>();
				const adapter = s.gatewayOutboxAdapter({
					db,
					ctx,
					operationId: "fixture.chat",
					allowlist: [
						{
							operationId: "fixture.chat",
							host: "openrouter.ai",
							pathTemplate: "/api/v1/chat/completions",
							method: "POST",
						},
					],
					allowanceExpiresAt: s.GATEWAY_FIXTURE_ALLOWANCE_EXPIRES_AT,
					transport: s.createHttpsGatewayTransport(() => ({
						Authorization: `Bearer ${key}`,
					})),
					callLog,
				});
				const gwStart = performance.now();
				await s.relayBatch(db, ctx, policy, adapter);
				gatewayMs = Math.round(performance.now() - gwStart);
				const row = s.getOutbox(db, intentId);
				const result = callLog.get(callId);
				if (row?.state === "applied" && result && result.usageTokens > 0) {
					applied = result;
				} else {
					failedAttempts.set(
						lane.name,
						(failedAttempts.get(lane.name) ?? 0) + 1,
					);
					s.cancelOutbox(db, ctx, {
						intentId,
						actor: "human:operator",
						evidenceRef: "trace:gateway-cancel:real-baseline-retry",
					});
				}
			}
			assert.ok(
				applied,
				`${lane.name} rep ${rep} gateway applied after retries`,
			);
			gateway.push({
				rep,
				durationMs: gatewayMs,
				usageTokens: applied.usageTokens,
				bodySha256: createHash("sha256").update(applied.body).digest("hex"),
			});
		}
		durations.sort((a, b) => a - b);
		const gwDurations = gateway
			.map((g) => g.durationMs as number)
			.sort((a, b) => a - b);
		summary[lane.name] = {
			outcome: lane.outcome,
			dispatchesPerRun: lane.dispatches,
			interventionsPerRun: lane.interventionsPerRun,
			failedAttempts: failedAttempts.get(lane.name) ?? 0,
			goldenMedianMs: durations[Math.floor(durations.length / 2)],
			gatewayCalls: gateway,
			gatewayMedianMs: gwDurations[Math.floor(gwDurations.length / 2)],
			gatewayTokensTotal: gateway.reduce(
				(n, g) => n + (g.usageTokens as number),
				0,
			),
			cost: COST,
		};
	}
	const usedAfter = s.getBudget(db, RUN_ID, "cost-tokens")?.used ?? 0;
	console.log(
		JSON.stringify({
			runsPerLane: REPS,
			cost: COST,
			ledgerUsedBefore: usedBefore,
			ledgerUsedAfter: usedAfter,
			ledgerDelta: usedAfter - usedBefore,
			lanes: summary,
		}),
	);
} finally {
	db.close();
}
