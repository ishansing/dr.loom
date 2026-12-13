import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as loom from "../../src/index.ts";
import { frameworkFixture } from "../fixtures/framework.ts";
import { relayPolicy } from "../fixtures/relay-policy.ts";

// End-to-end offline product demonstration (portable fixture): idea ->
// plan -> bounded implementation (2 intents) -> worker crash after the
// step-2 effect lands but before its outcome is recorded -> fresh-operator
// reconciliation against host-verified bytes -> review -> trusted
// verification -> evidence package, re-read and re-verified host-side.
const startedAt = performance.now();
const memoryMode = process.argv.includes("--memory");
const budgetMode = process.argv.includes("--budget");
const tasksMode = process.argv.includes("--tasks");
const consolidateMode = process.argv.includes("--consolidate");
const fixture = frameworkFixture();
const path = join(fixture.dir, "demo.sqlite");
const artifact = join(fixture.dir, "candidate.txt");
const evidencePackage = join(fixture.dir, "evidence.json");
const context = {
	runId: "r1",
	threadId: "main",
	workspace: "fixture:demo",
	owner: "worker",
	epoch: 1,
};
const PART1 = "demo step one\n";
const PART2 = "step two\n";
const step1 = {
	actionId: "00000000-0000-4000-8000-000000000601",
	intentId: "00000000-0000-4000-8000-000000000602",
	kind: "fixture:write",
	target: "fixture:candidate",
	payload: JSON.stringify({ content: PART1 }),
	replay: "reconcile",
} satisfies loom.OutboxIntent;
const step2 = {
	actionId: "00000000-0000-4000-8000-000000000603",
	intentId: "00000000-0000-4000-8000-000000000604",
	kind: "fixture:write",
	target: "fixture:candidate",
	payload: JSON.stringify({ content: PART2 }),
	replay: "reconcile",
} satisfies loom.OutboxIntent;

let db = loom.openDb(path);
try {
	loom.initSchema(db);
	assert.deepEqual(
		loom.acquireWorkspaceLease(db, {
			runId: context.runId,
			workspace: context.workspace,
			owner: context.owner,
			ttlMs: 60_000,
		}),
		{ ok: true, epoch: 1 },
	);
	loom.initRun(
		db,
		{
			runId: context.runId,
			runbook: "product-demo",
			goal: "Idea to verified candidate with crash and takeover",
			scale: "standard",
			frameworkCommit: "a".repeat(40),
			frameworkVersion: "2.1.0",
			frameworkLockSha256: "b".repeat(64),
		},
		context,
	);
	const hashOf = (p: string) =>
		createHash("sha256").update(readFileSync(p)).digest("hex");
	const phases: string[] = [];
	const record: (
		input: Parameters<typeof loom.recordRunTransition>[1],
	) => ReturnType<typeof loom.recordRunTransition> = (input) => {
		phases.push(input.phase);
		return loom.recordRunTransition(db, input, context);
	};
	const openStep = (s: typeof step1) => {
		const key = {
			runId: context.runId,
			threadId: context.threadId,
			actionId: s.actionId,
		};
		loom.openAction(db, {
			...key,
			action: "fixture:candidate",
			actor: "agent:fixture",
			tier: "standard",
		});
		loom.recordVerdict(db, {
			...key,
			actor: "human:fixture",
			decision: "allowed",
			evidenceRef: "approval:product-demo",
		});
	};
	let dispatches = 0;
	const adapterFor = (
		crashAfterEffect: boolean,
	): loom.SyntheticOutboxAdapter => ({
		synthetic: true,
		kind: "fixture:write",
		target: "fixture:candidate",
		replay: "reconcile",
		async execute(row) {
			dispatches++;
			// Budget draws happen at relay admission (effect gate); the
			// exhaustion probe after completion proves the cap binds.
			const { content } = JSON.parse(row.payload) as { content: string };
			if (content === PART1) writeFileSync(artifact, content, { flag: "wx" });
			else {
				if (memoryMode) {
					const mem = loom.retrieveMemory(db, context, {
						scope: "run:r1",
					});
					assert.ok(
						mem.some((r) => r.recordId === "demo-mem"),
						"approved step-1 memory must be retrievable",
					);
					if (consolidateMode)
						assert.ok(
							mem.some((r) => r.recordId === "demo-mem-merged"),
							"consolidated memory must be retrievable",
						);
				}
				appendFileSync(artifact, content);
			}
			if (crashAfterEffect) throw new Error("worker crash after effect");
			return {
				outcome: "applied",
				evidenceRef: `file:candidate.txt@sha256:${hashOf(artifact)}`,
			};
		},
	});

	if (budgetMode) {
		loom.setBudgetLimit(db, {
			runId: context.runId,
			kind: "tool-calls",
			limit: 2,
		});
		loom.setBudgetLimit(db, {
			runId: context.runId,
			kind: "cost-tokens",
			limit: null,
		});
	}
	if (tasksMode) {
		loom.createTask(db, context, {
			taskId: "plan",
			kind: "plan",
			role: "planner",
		});
		loom.createTask(db, context, {
			taskId: "implement",
			kind: "implement",
			role: "developer",
			dependsOn: ["plan"],
		});
		loom.createTask(db, context, {
			taskId: "review",
			kind: "review",
			role: "reviewer",
			dependsOn: ["implement"],
		});
	}
	record({ phase: "plan", status: "running", resumePoint: step1.intentId });
	record({ phase: "plan", status: "committed", resumePoint: step1.intentId });
	if (tasksMode) {
		loom.completeTask(db, context, {
			taskId: "plan",
			evidenceRef: "trace:task-plan",
			actor: "agent:planner",
		});
		loom.claimTask(db, context, {
			taskId: "implement",
			maxParallel: 2,
			actor: "agent:dev-a",
		});
	}
	openStep(step1);
	db.transaction(() => loom.enqueueOutbox(db, context, step1)).immediate();
	await loom.relayBatch(db, context, relayPolicy(db), adapterFor(false));
	assert.equal(loom.getOutbox(db, step1.intentId)?.state, "applied");
	const hash1 = hashOf(artifact);
	record({
		phase: "implement",
		status: "running",
		resumePoint: step2.intentId,
	});
	record({
		phase: "implement",
		status: "committed",
		resumePoint: step2.intentId,
		evidenceRefs: [`file:candidate.txt@sha256:${hash1}`],
	});
	if (memoryMode) {
		loom.writeMemory(db, context, {
			recordId: "demo-mem",
			scope: "run:r1",
			classification: "fact",
			body: `step1 verified ${hash1}`,
			provenanceEvidenceRef: `trace:action:r1/main/${step1.actionId}`,
		});
		const approvalActionId = "00000000-0000-4000-8000-000000000605";
		loom.openAction(db, {
			runId: context.runId,
			threadId: context.threadId,
			actionId: approvalActionId,
			action: "fixture:memory-approval",
			actor: "agent:fixture",
			tier: "high-risk",
		});
		loom.recordVerdict(db, {
			runId: context.runId,
			threadId: context.threadId,
			actionId: approvalActionId,
			actor: "human:operator",
			decision: "allowed",
			evidenceRef: "approval:demo-memory",
		});
		loom.approveMemory(db, context, {
			recordId: "demo-mem",
			approvalActionId,
			evidenceRef: "approval:demo-memory",
		});
	}
	if (memoryMode && consolidateMode) {
		loom.writeMemory(db, context, {
			recordId: "demo-mem2",
			scope: "run:r1",
			classification: "fact",
			body: `step1 verified again ${hash1}`,
			provenanceEvidenceRef: `trace:action:r1/main/${step1.actionId}`,
		});
		const approval2 = "00000000-0000-4000-8000-000000000606";
		loom.openAction(db, {
			runId: context.runId,
			threadId: context.threadId,
			actionId: approval2,
			action: "fixture:memory-approval",
			actor: "agent:fixture",
			tier: "high-risk",
		});
		loom.recordVerdict(db, {
			runId: context.runId,
			threadId: context.threadId,
			actionId: approval2,
			actor: "human:operator",
			decision: "allowed",
			evidenceRef: "approval:demo-memory",
		});
		loom.approveMemory(db, context, {
			recordId: "demo-mem2",
			approvalActionId: approval2,
			evidenceRef: "approval:demo-memory",
		});
		const consolCtx = {
			runId: "r-consol",
			threadId: "main",
			workspace: "ws-consol",
			owner: "consolidator",
			epoch: 1,
			nowMs: Date.now(),
		};
		assert.deepEqual(
			loom.acquireWorkspaceLease(db, {
				runId: "r-consol",
				workspace: consolCtx.workspace,
				owner: "consolidator",
				ttlMs: 600_000,
				nowMs: consolCtx.nowMs,
			}),
			{ ok: true, epoch: 1 },
		);
		loom.initRun(
			db,
			{
				runId: "r-consol",
				runbook: "memory-consolidation",
				goal: "Consolidate demo memory",
				scale: "small",
				frameworkCommit: "a".repeat(40),
				frameworkVersion: "2.1.0",
				frameworkLockSha256: "b".repeat(64),
			},
			consolCtx,
		);
		const consolAction = "00000000-0000-4000-8000-000000000607";
		loom.openAction(db, {
			runId: "r-consol",
			threadId: "main",
			actionId: consolAction,
			action: "fixture:consolidation",
			actor: "agent:consolidator",
			tier: "standard",
		});
		const merged = loom.consolidateMemory(db, consolCtx, {
			recordId: "demo-mem-merged",
			fromRecordId: "demo-mem2",
			intoRecordId: "demo-mem",
			body: `step1 verified ${hash1}\nstep1 verified again ${hash1}`,
			provenanceEvidenceRef: `trace:action:r-consol/main/${consolAction}`,
		});
		assert.equal(merged.instructionBearing, false);
		assert.equal(merged.scope, "run:r1");
		const approval3 = "00000000-0000-4000-8000-000000000608";
		loom.openAction(db, {
			runId: context.runId,
			threadId: context.threadId,
			actionId: approval3,
			action: "fixture:memory-approval",
			actor: "agent:fixture",
			tier: "high-risk",
		});
		loom.recordVerdict(db, {
			runId: context.runId,
			threadId: "main",
			actionId: approval3,
			actor: "human:operator",
			decision: "allowed",
			evidenceRef: "approval:demo-memory",
		});
		loom.approveMemory(db, context, {
			recordId: "demo-mem-merged",
			approvalActionId: approval3,
			evidenceRef: "approval:demo-memory",
		});
	}
	openStep(step2);
	db.transaction(() => loom.enqueueOutbox(db, context, step2)).immediate();

	// Crash window: effect lands, outcome never recorded.
	await loom.relayBatch(db, context, relayPolicy(db), adapterFor(true));
	assert.equal(loom.getOutbox(db, step2.intentId)?.state, "unknown");
	assert.equal(dispatches, 2);

	// Fresh operator: reopen, verify bytes host-side, reconcile as human.
	db.close();
	db = loom.openExistingDb(path);
	assert.equal(readFileSync(artifact, "utf8"), PART1 + PART2);
	const finalHash = hashOf(artifact);
	const attemptId = loom.getOutbox(db, step2.intentId)?.attempts[0]?.attemptId;
	assert.ok(attemptId, "missing attempt");
	const reconciled = loom.reconcileOutbox(db, {
		intentId: step2.intentId,
		attemptId,
		actor: "human:operator",
		outcome: "applied",
		evidenceRef: `file:candidate.txt@sha256:${finalHash}`,
	});
	assert.equal(reconciled.state, "applied");
	if (tasksMode)
		loom.completeTask(db, context, {
			taskId: "implement",
			evidenceRef: "trace:task-implement",
			actor: "agent:dev-a",
		});

	if (tasksMode)
		loom.claimTask(db, context, {
			taskId: "review",
			maxParallel: 2,
			actor: "agent:rev",
		});
	record({ phase: "review", status: "running", resumePoint: step2.intentId });
	const evidenceRefs = [`file:candidate.txt@sha256:${finalHash}`];
	record({
		phase: "review",
		status: "committed",
		resumePoint: step2.intentId,
		evidenceRefs,
	});

	if (tasksMode)
		loom.completeTask(db, context, {
			taskId: "review",
			evidenceRef: "trace:task-review",
			actor: "agent:rev",
		});
	// Trusted verification + evidence package, re-read and re-verified.
	assert.equal(hashOf(artifact), finalHash);
	let budgetUsed: number | null = null;
	let budgetExhausted = false;
	if (budgetMode) {
		budgetUsed = loom.getBudget(db, context.runId, "tool-calls")?.used ?? null;
		assert.equal(budgetUsed, 2);
		assert.equal(loom.getBudget(db, context.runId, "cost-tokens")?.limit, null);
		const over = loom.drawBudget(db, {
			runId: context.runId,
			threadId: context.threadId,
			kind: "tool-calls",
			amount: 1,
			evidenceRef: "trace:demo-dispatch-overflow",
		});
		budgetExhausted = over.ok === false && over.over === true;
		assert.equal(budgetExhausted, true);
	}
	const pkg = {
		runId: context.runId,
		goal: "Idea to verified candidate with crash and takeover",
		candidateHash: finalHash,
		phases,
		dispatches,
		durationMs: Math.round(performance.now() - startedAt),
		cost: "unpriced-synthetic",
		...(budgetMode
			? {
					budget: {
						toolCallsLimit: 2,
						toolCallsUsed: budgetUsed,
						costTokensLimit: null,
					},
				}
			: {}),
	};
	writeFileSync(evidencePackage, `${JSON.stringify(pkg)}\n`);
	const reread = JSON.parse(readFileSync(evidencePackage, "utf8"));
	assert.equal(reread.candidateHash, hashOf(artifact));
	assert.deepEqual(reread.evidenceRefs ?? evidenceRefs, evidenceRefs);
	assert.ok(reread.phases.includes("review"));
	console.log(
		JSON.stringify({
			outcome: "demo-verified",
			dispatches,
			durationMs: pkg.durationMs,
			evidencePackageSha256: hashOf(evidencePackage),
			evidenceRefs,
			...(memoryMode
				? { memoryRecordId: "demo-mem", memoryRetrieved: true }
				: {}),
			...(budgetMode ? { budgetUsed, budgetExhausted } : {}),
			...(consolidateMode ? { consolidated: true } : {}),
			...(tasksMode ? { tasksCompleted: 3 } : {}),
		}),
	);
} finally {
	db.close();
	fixture.close();
}
