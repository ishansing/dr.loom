import assert from "node:assert/strict";
import { join } from "node:path";
import * as loom from "../../src/index.ts";
import { frameworkFixture } from "../fixtures/framework.ts";

// Portable task-graph golden: dependency gating survives store reopen
// (fresh-operator takeover mid-graph), completions are evidence-bound.
const startedAt = performance.now();
const fixture = frameworkFixture();
const path = join(fixture.dir, "tasks.sqlite");
const context = {
	runId: "r1",
	threadId: "main",
	workspace: "fixture:tasks",
	owner: "worker",
	epoch: 1,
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
			runbook: "task-graph-golden",
			goal: "Dependency-gated task execution",
			scale: "standard",
			frameworkCommit: "a".repeat(40),
			frameworkVersion: "2.1.0",
			frameworkLockSha256: "b".repeat(64),
		},
		context,
	);
	loom.createTask(db, context, { taskId: "plan", kind: "plan" });
	loom.createTask(db, context, {
		taskId: "implement",
		kind: "implement",
		dependsOn: ["plan"],
	});
	loom.createTask(db, context, {
		taskId: "side",
		kind: "implement",
		dependsOn: ["plan"],
	});
	loom.createTask(db, context, {
		taskId: "review",
		kind: "review",
		dependsOn: ["implement", "side"],
	});
	assert.throws(
		() =>
			loom.completeTask(db, context, {
				taskId: "implement",
				evidenceRef: "trace:task-implement",
			}),
		/dependencies/,
	);
	loom.completeTask(db, context, {
		taskId: "plan",
		evidenceRef: "trace:task-plan",
	});

	// Fresh operator: reopen mid-graph; ready set and pendings intact.
	db.close();
	db = loom.openExistingDb(path);
	assert.deepEqual(
		loom
			.listTasks(db, "r1")
			.filter((t) => t.state === "ready")
			.map((t) => t.taskId),
		["implement", "side"],
	);
	loom.completeTask(db, context, {
		taskId: "implement",
		evidenceRef: "trace:task-implement",
	});
	assert.throws(
		() =>
			loom.completeTask(db, context, {
				taskId: "review",
				evidenceRef: "trace:task-review",
			}),
		/dependencies/,
	);
	loom.completeTask(db, context, {
		taskId: "side",
		evidenceRef: "trace:task-side",
	});
	loom.completeTask(db, context, {
		taskId: "review",
		evidenceRef: "trace:task-review",
	});
	assert.ok(loom.listTasks(db, "r1").every((t) => t.state === "completed"));
	console.log(
		JSON.stringify({
			outcome: "tasks-verified",
			completed: 4,
			durationMs: Math.round(performance.now() - startedAt),
		}),
	);
} finally {
	db.close();
	fixture.close();
}
