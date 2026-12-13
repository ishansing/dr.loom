import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as loom from "../../src/index.ts";
import { frameworkFixture } from "../fixtures/framework.ts";
import { relayPolicy } from "../fixtures/relay-policy.ts";

const fixture = frameworkFixture();
const path = join(fixture.dir, "golden.sqlite");
const artifact = join(fixture.dir, "candidate.txt");
const context = {
	runId: "r1",
	threadId: "main",
	workspace: "fixture:golden",
	owner: "worker",
	epoch: 1,
};
const intent = {
	actionId: "00000000-0000-4000-8000-000000000301",
	intentId: "00000000-0000-4000-8000-000000000302",
	kind: "fixture:write",
	target: "fixture:candidate",
	payload: JSON.stringify({ content: "Verified offline candidate\n" }),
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
			runbook: "small-offline-golden",
			goal: "Produce one independently verified candidate",
			scale: "small",
			frameworkCommit: "a".repeat(40),
			frameworkVersion: "2.1.0",
			frameworkLockSha256: "b".repeat(64),
		},
		context,
	);
	const plan = { phase: "plan", resumePoint: intent.intentId };
	loom.recordRunTransition(db, { ...plan, status: "running" }, context);
	loom.recordRunTransition(db, { ...plan, status: "committed" }, context);
	const key = {
		runId: context.runId,
		threadId: context.threadId,
		actionId: intent.actionId,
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
		evidenceRef: "approval:offline-golden",
	});
	db.transaction(() => loom.enqueueOutbox(db, context, intent)).immediate();

	let dispatches = 0;
	let proposedHash: string | undefined;
	const interrupted = process.argv.includes("--lost-ack");
	const adapter: loom.SyntheticOutboxAdapter = {
		synthetic: true,
		kind: intent.kind,
		target: intent.target,
		replay: intent.replay,
		async execute(row) {
			dispatches++;
			const { content } = JSON.parse(row.payload);
			writeFileSync(artifact, content, { flag: "wx" });
			if (interrupted) throw new Error("Fixture lost acknowledgement");
			proposedHash = createHash("sha256").update(content).digest("hex");
			return { outcome: "applied", evidenceRef: "trace:fixture-write" };
		},
	};
	await loom.relayBatch(db, context, relayPolicy(db), adapter);
	if (interrupted) {
		db.close();
		db = loom.openExistingDb(path);
		assert.equal(loom.getOutbox(db, intent.intentId)?.state, "unknown");
		await assert.rejects(
			loom.relayBatch(db, context, relayPolicy(db), adapter),
			/reconciliation/,
		);
		assert.equal(dispatches, 1);
		assert.equal(
			loom.getRunStatus(db, context.runId).threads[0]?.lastCommitted?.phase,
			"plan",
		);
		console.log(JSON.stringify({ outcome: "fenced", dispatches }));
	} else {
		assert.equal(loom.getOutbox(db, intent.intentId)?.state, "applied");
		const verify = () => {
			const hash = createHash("sha256")
				.update(readFileSync(artifact))
				.digest("hex");
			assert.equal(hash, proposedHash);
			return hash;
		};
		const hash = verify();
		// A changed artifact must fail the independent check before any
		// completion is recorded.
		writeFileSync(artifact, "tampered\n");
		assert.throws(verify);
		writeFileSync(artifact, "Verified offline candidate\n");
		assert.equal(verify(), hash);
		loom.recordRunTransition(
			db,
			{ phase: "review", status: "running", resumePoint: intent.intentId },
			context,
		);
		const evidenceRefs = [`file:candidate.txt@sha256:${hash}`];
		loom.recordRunTransition(
			db,
			{
				phase: "review",
				status: "committed",
				resumePoint: intent.intentId,
				evidenceRefs,
			},
			context,
		);
		assert.deepEqual(
			loom.getRunStatus(db, context.runId).threads[0]?.lastCommitted
				?.evidenceRefs,
			evidenceRefs,
		);
		console.log(JSON.stringify({ outcome: "verified-fixture", evidenceRefs }));
	}
} finally {
	db.close();
	fixture.close();
}
