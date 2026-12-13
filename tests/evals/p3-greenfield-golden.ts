import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as loom from "../../src/index.ts";
import { frameworkFixture } from "../fixtures/framework.ts";
import { relayPolicy } from "../fixtures/relay-policy.ts";

const startedAt = performance.now();
const fixture = frameworkFixture();
const path = join(fixture.dir, "greenfield.sqlite");
const candidate = join(fixture.dir, "candidate.txt");
const notes = join(fixture.dir, "notes.txt");
assert.equal(existsSync(candidate), false);
assert.equal(existsSync(notes), false);
const context = {
	runId: "r1",
	threadId: "main",
	workspace: "fixture:greenfield",
	owner: "worker",
	epoch: 1,
};
const mkIntent = (n: number, file: string) =>
	({
		actionId: `00000000-0000-4000-8000-00000000050${n}`,
		intentId: `00000000-0000-4000-8000-00000000050${n + 1}`,
		kind: "fixture:write",
		target: `fixture:${file}`,
		payload: JSON.stringify({ file }),
		replay: "reconcile",
	}) satisfies loom.OutboxIntent;
const step1 = mkIntent(1, "candidate.txt");
const step2 = mkIntent(3, "notes.txt");
const contents: Record<string, string> = {
	"candidate.txt": "greenfield candidate\n",
	"notes.txt": "greenfield notes\n",
};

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
			runbook: "greenfield-offline-golden",
			goal: "Create candidate and notes from an empty workspace",
			scale: "greenfield",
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
			action: "fixture:create",
			actor: "agent:fixture",
			tier: "standard",
		});
		loom.recordVerdict(db, {
			...key,
			actor: "human:fixture",
			decision: "allowed",
			evidenceRef: "approval:greenfield-golden",
		});
	};
	let dispatches = 0;
	const adapter: loom.SyntheticOutboxAdapter = {
		synthetic: true,
		kind: "fixture:write",
		target: "fixture:candidate.txt",
		replay: "reconcile",
		async execute(row) {
			dispatches++;
			const { file } = JSON.parse(row.payload) as { file: string };
			const content = contents[file];
			assert.ok(content, `unknown target ${file}`);
			writeFileSync(join(fixture.dir, file), content, { flag: "wx" });
			return {
				outcome: "applied",
				evidenceRef: `file:${file}@sha256:${hashOf(join(fixture.dir, file))}`,
			};
		},
	};
	const adapterFor = (file: string): loom.SyntheticOutboxAdapter => ({
		...adapter,
		target: `fixture:${file}`,
	});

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
	await loom.relayBatch(
		db,
		context,
		relayPolicy(db),
		adapterFor("candidate.txt"),
	);
	assert.equal(loom.getOutbox(db, step1.intentId)?.state, "applied");
	const candidateHash = hashOf(candidate);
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
			evidenceRefs: [`file:candidate.txt@sha256:${candidateHash}`],
		},
		context,
	);
	openStep(step2);
	db.transaction(() => loom.enqueueOutbox(db, context, step2)).immediate();

	db.close();
	db = loom.openExistingDb(path);
	assert.equal(
		loom.getRunStatus(db, context.runId).threads[0]?.lastCommitted?.phase,
		"implement",
	);
	assert.equal(loom.getOutbox(db, step2.intentId)?.state, "pending");

	await loom.relayBatch(db, context, relayPolicy(db), adapterFor("notes.txt"));
	assert.equal(loom.getOutbox(db, step2.intentId)?.state, "applied");
	const notesHash = hashOf(notes);
	loom.recordRunTransition(
		db,
		{ phase: "review", status: "running", resumePoint: step2.intentId },
		context,
	);
	const evidenceRefs = [
		`file:candidate.txt@sha256:${candidateHash}`,
		`file:notes.txt@sha256:${notesHash}`,
	];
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
			outcome: "verified-greenfield",
			artifacts: 2,
			dispatches,
			durationMs: Math.round(performance.now() - startedAt),
			evidenceRefs,
		}),
	);
} finally {
	db.close();
	fixture.close();
}
