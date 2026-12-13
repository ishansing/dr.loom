import assert from "node:assert/strict";
import { join } from "node:path";
import * as loom from "../../src/index.ts";
import { frameworkFixture } from "../fixtures/framework.ts";

// Portable roles/parallelism golden: planner -> two developers claimed
// under a parallelism bound of 2 -> reviewer segregated from implementers.
const startedAt = performance.now();
const fixture = frameworkFixture();
const path = join(fixture.dir, "roles.sqlite");
const context = {
	runId: "r1",
	threadId: "main",
	workspace: "fixture:roles",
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
			runbook: "roles-golden",
			goal: "Planner/developer/reviewer with bounded parallelism",
			scale: "standard",
			frameworkCommit: "a".repeat(40),
			frameworkVersion: "2.1.0",
			frameworkLockSha256: "b".repeat(64),
		},
		context,
	);
	loom.createTask(db, context, {
		taskId: "plan",
		kind: "plan",
		role: "planner",
	});
	loom.createTask(db, context, {
		taskId: "build-a",
		kind: "implement",
		role: "developer",
		dependsOn: ["plan"],
	});
	loom.createTask(db, context, {
		taskId: "build-b",
		kind: "implement",
		role: "developer",
		dependsOn: ["plan"],
	});
	loom.createTask(db, context, {
		taskId: "review",
		kind: "review",
		role: "reviewer",
		dependsOn: ["build-a", "build-b"],
	});
	assert.throws(
		() => loom.claimTask(db, context, { taskId: "build-a", maxParallel: 2 }),
		/ready/,
	);
	loom.completeTask(db, context, {
		taskId: "plan",
		evidenceRef: "trace:task-plan",
		actor: "agent:planner",
	});
	loom.claimTask(db, context, {
		taskId: "build-a",
		maxParallel: 2,
		actor: "agent:dev-a",
	});
	loom.claimTask(db, context, {
		taskId: "build-b",
		maxParallel: 2,
		actor: "agent:dev-b",
	});
	assert.equal(loom.getTask(db, "build-a")?.state, "running");
	loom.completeTask(db, context, {
		taskId: "build-a",
		evidenceRef: "trace:task-build-a",
		actor: "agent:dev-a",
	});
	loom.completeTask(db, context, {
		taskId: "build-b",
		evidenceRef: "trace:task-build-b",
		actor: "agent:dev-b",
	});
	assert.throws(
		() =>
			loom.completeTask(db, context, {
				taskId: "review",
				evidenceRef: "trace:task-review",
				actor: "agent:dev-a",
			}),
		/segregation/,
	);
	loom.completeTask(db, context, {
		taskId: "review",
		evidenceRef: "trace:task-review",
		actor: "agent:rev",
	});
	assert.ok(loom.listTasks(db, "r1").every((t) => t.state === "completed"));
	console.log(
		JSON.stringify({
			outcome: "roles-verified",
			completed: 4,
			maxParallel: 2,
			durationMs: Math.round(performance.now() - startedAt),
		}),
	);
} finally {
	db.close();
	fixture.close();
}
