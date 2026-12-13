import { expect, test } from "bun:test";
import * as s from "../src/index.ts";

const T0 = 1_700_000_000_000;
type Db = ReturnType<typeof s.openDb>;

function setup(runId = "r1") {
	const db = s.openDb();
	s.initSchema(db);
	const ctx = {
		runId,
		threadId: "main",
		workspace: `ws-${runId}`,
		owner: "worker",
		epoch: 1,
		nowMs: T0,
	};
	expect(
		s.acquireWorkspaceLease(db, {
			runId,
			workspace: ctx.workspace,
			owner: "worker",
			ttlMs: 600_000,
			nowMs: T0,
		}),
	).toEqual({ ok: true, epoch: 1 });
	s.initRun(
		db,
		{
			runId,
			runbook: "tasks-fixture",
			goal: "task graph tests",
			scale: "standard",
			frameworkCommit: "a".repeat(40),
			frameworkVersion: "2.1.0",
			frameworkLockSha256: "b".repeat(64),
		},
		ctx,
	);
	return { db, ctx };
}

function chain(db: Db, ctx: s.WriteContext) {
	s.createTask(db, ctx, { taskId: "plan", kind: "plan" });
	s.createTask(db, ctx, {
		taskId: "implement",
		kind: "implement",
		dependsOn: ["plan"],
	});
	s.createTask(db, ctx, {
		taskId: "side",
		kind: "implement",
		dependsOn: ["plan"],
	});
	s.createTask(db, ctx, {
		taskId: "review",
		kind: "review",
		dependsOn: ["implement", "side"],
	});
}

test("task graph gates completion on dependencies and derives ready state", () => {
	const { db, ctx } = setup();
	try {
		chain(db, ctx);
		const initial = s.listTasks(db, "r1");
		expect(initial.map((t) => [t.taskId, t.state])).toEqual([
			["implement", "pending"],
			["plan", "ready"],
			["review", "pending"],
			["side", "pending"],
		]);
		expect(() =>
			s.completeTask(db, ctx, {
				taskId: "implement",
				evidenceRef: "trace:task-implement",
			}),
		).toThrow(/dependencies/);
		s.completeTask(db, ctx, {
			taskId: "plan",
			evidenceRef: "trace:task-plan",
		});
		expect(
			s
				.listTasks(db, "r1")
				.filter((t) => t.state === "ready")
				.map((t) => t.taskId),
		).toEqual(["implement", "side"]);
		s.completeTask(db, ctx, {
			taskId: "implement",
			evidenceRef: "trace:task-implement",
		});
		expect(() =>
			s.completeTask(db, ctx, {
				taskId: "review",
				evidenceRef: "trace:task-review",
			}),
		).toThrow(/dependencies/);
		s.completeTask(db, ctx, {
			taskId: "side",
			evidenceRef: "trace:task-side",
		});
		s.completeTask(db, ctx, {
			taskId: "review",
			evidenceRef: "trace:task-review",
		});
		expect(s.listTasks(db, "r1").every((t) => t.state === "completed")).toBe(
			true,
		);
		expect(() =>
			s.completeTask(db, ctx, {
				taskId: "review",
				evidenceRef: "trace:task-review-again",
			}),
		).toThrow(/completed/);
	} finally {
		db.close();
	}
});

test("unknown/self dependencies and cross-run completion are rejected", () => {
	const { db, ctx } = setup();
	try {
		s.createTask(db, ctx, { taskId: "a", kind: "plan" });
		expect(() =>
			s.createTask(db, ctx, { taskId: "b", kind: "x", dependsOn: ["missing"] }),
		).toThrow(/unknown|dependency/);
		expect(() =>
			s.createTask(db, ctx, { taskId: "b", kind: "x", dependsOn: ["b"] }),
		).toThrow(/itself|dependency|unknown/);
		const ctx2 = { ...ctx, runId: "r2", workspace: "ws-r2" };
		expect(
			s.acquireWorkspaceLease(db, {
				runId: "r2",
				workspace: "ws-r2",
				owner: "worker",
				ttlMs: 600_000,
				nowMs: T0,
			}),
		).toEqual({ ok: true, epoch: 1 });
		s.initRun(
			db,
			{
				runId: "r2",
				runbook: "tasks-fixture-2",
				goal: "second run",
				scale: "small",
				frameworkCommit: "a".repeat(40),
				frameworkVersion: "2.1.0",
				frameworkLockSha256: "b".repeat(64),
			},
			ctx2,
		);
		expect(() =>
			s.completeTask(db, ctx2, {
				taskId: "a",
				evidenceRef: "trace:other-run",
			}),
		).toThrow(/belongs|run/);
		expect(s.listTasks(db, "r2")).toEqual([]);
	} finally {
		db.close();
	}
});

test("task rows and events are append-only", () => {
	const { db, ctx } = setup();
	try {
		s.createTask(db, ctx, { taskId: "a", kind: "plan" });
		expect(() =>
			db.exec("UPDATE tasks SET kind = 'x' WHERE task_id = 'a'"),
		).toThrow(/append-only/);
		expect(() =>
			db.exec("DELETE FROM task_events WHERE task_id = 'a'"),
		).toThrow(/append-only/);
	} finally {
		db.close();
	}
});

test("roles, claims, parallelism bound, depth and fan-out limits", () => {
	const { db, ctx } = setup();
	try {
		s.createTask(db, ctx, { taskId: "plan", kind: "plan", role: "planner" });
		s.createTask(db, ctx, {
			taskId: "build-a",
			kind: "implement",
			role: "developer",
			dependsOn: ["plan"],
		});
		s.createTask(db, ctx, {
			taskId: "build-b",
			kind: "implement",
			role: "developer",
			dependsOn: ["plan"],
		});
		s.createTask(db, ctx, {
			taskId: "build-c",
			kind: "implement",
			role: "developer",
			dependsOn: ["plan"],
		});
		s.createTask(db, ctx, {
			taskId: "review",
			kind: "review",
			role: "reviewer",
			dependsOn: ["build-a", "build-b", "build-c"],
		});
		expect(s.getTask(db, "review")?.role).toBe("reviewer");
		expect(s.getTask(db, "plan")?.role).toBe("planner");
		expect(() =>
			s.createTask(db, ctx, {
				taskId: "bad-role",
				kind: "x",
				role: "boss" as never,
			}),
		).toThrow(/role/);
		expect(() =>
			s.claimTask(db, ctx, { taskId: "build-a", maxParallel: 2 }),
		).toThrow(/ready|dependencies/);
		s.completeTask(db, ctx, { taskId: "plan", evidenceRef: "trace:task-plan" });
		s.claimTask(db, ctx, {
			taskId: "build-a",
			maxParallel: 2,
			actor: "agent:dev-a",
		});
		s.claimTask(db, ctx, {
			taskId: "build-b",
			maxParallel: 2,
			actor: "agent:dev-b",
		});
		expect(s.getTask(db, "build-a")?.state).toBe("running");
		expect(() =>
			s.claimTask(db, ctx, {
				taskId: "build-c",
				maxParallel: 2,
				actor: "agent:dev-c",
			}),
		).toThrow(/Parallelism/);
		s.completeTask(db, ctx, {
			taskId: "build-a",
			evidenceRef: "trace:task-build-a",
			actor: "agent:dev-a",
		});
		s.completeTask(db, ctx, {
			taskId: "build-b",
			evidenceRef: "trace:task-build-b",
			actor: "agent:dev-b",
		});
		s.claimTask(db, ctx, {
			taskId: "build-c",
			maxParallel: 2,
			actor: "agent:dev-c",
		});
		s.completeTask(db, ctx, {
			taskId: "build-c",
			evidenceRef: "trace:task-build-c",
			actor: "agent:dev-c",
		});
		// Reviewer segregation: implementer cannot complete the review.
		expect(() =>
			s.completeTask(db, ctx, {
				taskId: "review",
				evidenceRef: "trace:task-review",
				actor: "agent:dev-a",
			}),
		).toThrow(/reviewer|segregation|same actor/);
		s.completeTask(db, ctx, {
			taskId: "review",
			evidenceRef: "trace:task-review",
			actor: "agent:rev",
		});
		expect(s.getTask(db, "review")?.state).toBe("completed");
	} finally {
		db.close();
	}
});

test("depth and fan-out bounds are enforced at creation", () => {
	const { db, ctx } = setup();
	try {
		let prev = "d0";
		s.createTask(db, ctx, { taskId: prev, kind: "x" });
		for (let i = 1; i <= 10; i++) {
			const id = `d${i}`;
			if (i === 8) {
				expect(() =>
					s.createTask(db, ctx, { taskId: id, kind: "x", dependsOn: [prev] }),
				).toThrow(/depth/);
				break;
			}
			s.createTask(db, ctx, { taskId: id, kind: "x", dependsOn: [prev] });
			prev = id;
		}
		s.createTask(db, ctx, { taskId: "hub", kind: "x" });
		for (let i = 0; i < 17; i++) {
			const child = `hub-${i}`;
			if (i === 16) {
				expect(() =>
					s.createTask(db, ctx, {
						taskId: child,
						kind: "x",
						dependsOn: ["hub"],
					}),
				).toThrow(/fan-out/);
				break;
			}
			s.createTask(db, ctx, { taskId: child, kind: "x", dependsOn: ["hub"] });
		}
	} finally {
		db.close();
	}
});

test("per-task deadline gates claims and unclaimed completion", () => {
	const { db, ctx } = setup();
	try {
		s.createTask(db, ctx, { taskId: "timed", kind: "implement" });
		s.createTask(db, ctx, {
			taskId: "late",
			kind: "implement",
			deadlineMs: T0 - 1,
		});
		expect(s.getTask(db, "late")?.deadlineMs).toBe(T0 - 1);
		expect(() =>
			s.claimTask(db, ctx, { taskId: "late", maxParallel: 2 }),
		).toThrow(/deadline/);
		expect(() =>
			s.completeTask(db, ctx, {
				taskId: "late",
				evidenceRef: "trace:task-late",
			}),
		).toThrow(/deadline/);
		s.createTask(db, ctx, {
			taskId: "edge",
			kind: "implement",
			deadlineMs: T0 + 1000,
		});
		s.claimTask(db, ctx, { taskId: "edge", maxParallel: 2 });
		const edgeDone = s.completeTask(
			db,
			{ ...ctx, nowMs: T0 + 5000 },
			{ taskId: "edge", evidenceRef: "trace:task-edge" },
		);
		expect(edgeDone.state).toBe("completed");
		s.claimTask(db, ctx, { taskId: "timed", maxParallel: 2 });
		expect(() =>
			s.createTask(db, ctx, {
				taskId: "bad-deadline",
				kind: "x",
				deadlineMs: -1,
			}),
		).toThrow(/deadline/);
		expect(() =>
			s.createTask(db, ctx, {
				taskId: "bad-deadline-2",
				kind: "x",
				deadlineMs: 1.5,
			}),
		).toThrow(/deadline/);
		const done = s.completeTask(db, ctx, {
			taskId: "timed",
			evidenceRef: "trace:task-timed",
		});
		expect(done.state).toBe("completed");
	} finally {
		db.close();
	}
});
