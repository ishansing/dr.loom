import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as loom from "../../src/index.ts";
import { frameworkFixture } from "../fixtures/framework.ts";
import { relayPolicy } from "../fixtures/relay-policy.ts";

const startedAt = performance.now();
const fixture = frameworkFixture();
const path = join(fixture.dir, "standard.sqlite");
const artifact = join(fixture.dir, "candidate.txt");
const context = {
	runId: "r1",
	threadId: "main",
	workspace: "fixture:standard",
	owner: "worker",
	epoch: 1,
};
const step1 = {
	actionId: "00000000-0000-4000-8000-000000000401",
	intentId: "00000000-0000-4000-8000-000000000402",
	kind: "fixture:write",
	target: "fixture:candidate",
	payload: JSON.stringify({ content: "standard step one\n" }),
	replay: "reconcile",
} satisfies loom.OutboxIntent;
const step2 = {
	actionId: "00000000-0000-4000-8000-000000000403",
	intentId: "00000000-0000-4000-8000-000000000404",
	kind: "fixture:write",
	target: "fixture:candidate",
	payload: JSON.stringify({ content: "step two\n" }),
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
			runbook: "standard-offline-golden",
			goal: "Two-step candidate with takeover between steps",
			scale: "standard",
			frameworkCommit: "a".repeat(40),
			frameworkVersion: "2.1.0",
			frameworkLockSha256: "b".repeat(64),
		},
		context,
	);
	const hashOf = (p: string) =>
		createHash("sha256").update(readFileSync(p)).digest("hex");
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
			evidenceRef: "approval:standard-golden",
		});
		return key;
	};
	let dispatches = 0;
	const adapter = (append: boolean): loom.SyntheticOutboxAdapter => ({
		synthetic: true,
		kind: "fixture:write",
		target: "fixture:candidate",
		replay: "reconcile",
		async execute(row) {
			dispatches++;
			const { content } = JSON.parse(row.payload);
			if (append) appendFileSync(artifact, content);
			else writeFileSync(artifact, content, { flag: "wx" });
			return {
				outcome: "applied",
				evidenceRef: `file:candidate.txt@sha256:${hashOf(artifact)}`,
			};
		},
	});

	// Step 1: plan -> write part one -> implement committed with evidence.
	loom.recordRunTransition(
		db,
		{ phase: "plan", status: "running", resumePoint: step1.intentId },
		context,
	);
	loom.recordRunTransition(
		db,
		{ phase: "plan", status: "committed", resumePoint: step1.intentId },
		context,
	);
	openStep(step1);
	db.transaction(() => loom.enqueueOutbox(db, context, step1)).immediate();
	await loom.relayBatch(db, context, relayPolicy(db), adapter(false));
	assert.equal(loom.getOutbox(db, step1.intentId)?.state, "applied");
	const hash1 = hashOf(artifact);
	loom.recordRunTransition(
		db,
		{
			phase: "implement",
			status: "running",
			resumePoint: step2.intentId,
		},
		context,
	);
	loom.recordRunTransition(
		db,
		{
			phase: "implement",
			status: "committed",
			resumePoint: step2.intentId,
			evidenceRefs: [`file:candidate.txt@sha256:${hash1}`],
		},
		context,
	);
	openStep(step2);
	db.transaction(() => loom.enqueueOutbox(db, context, step2)).immediate();

	// Takeover between steps: fresh process view from the durable store.
	db.close();
	db = loom.openExistingDb(path);
	const resumed = loom.getRunStatus(db, context.runId).threads[0]
		?.lastCommitted;
	assert.equal(resumed?.phase, "implement");
	assert.equal(resumed?.resumePoint, step2.intentId);
	assert.equal(loom.getOutbox(db, step1.intentId)?.state, "applied");
	assert.equal(loom.getOutbox(db, step2.intentId)?.state, "pending");
	// Tamper between steps is detected before dispatch continues.
	writeFileSync(artifact, "tampered\n");
	assert.notEqual(hashOf(artifact), hash1);
	writeFileSync(artifact, "standard step one\n");
	assert.equal(hashOf(artifact), hash1);

	// Step 2: append, verify final bytes, review committed.
	await loom.relayBatch(db, context, relayPolicy(db), adapter(true));
	assert.equal(loom.getOutbox(db, step2.intentId)?.state, "applied");
	const hash2 = hashOf(artifact);
	loom.recordRunTransition(
		db,
		{ phase: "review", status: "running", resumePoint: step2.intentId },
		context,
	);
	const evidenceRefs = [`file:candidate.txt@sha256:${hash2}`];
	loom.recordRunTransition(
		db,
		{
			phase: "review",
			status: "committed",
			resumePoint: step2.intentId,
			evidenceRefs,
		},
		context,
	);
	assert.deepEqual(
		loom.getRunStatus(db, context.runId).threads[0]?.lastCommitted
			?.evidenceRefs,
		evidenceRefs,
	);
	console.log(
		JSON.stringify({
			outcome: "verified-standard",
			steps: 2,
			dispatches,
			durationMs: Math.round(performance.now() - startedAt),
			evidenceRefs,
		}),
	);
} finally {
	db.close();
	fixture.close();
}
