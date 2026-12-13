import { expect, test } from "bun:test";
import * as s from "../src/index.ts";

const T0 = 1_700_000_000_000;

function setup() {
	const db = s.openDb();
	s.initSchema(db);
	const ctx = {
		runId: "r1",
		threadId: "main",
		workspace: "ws-r1",
		owner: "worker",
		epoch: 1,
		nowMs: T0,
	};
	expect(
		s.acquireWorkspaceLease(db, {
			runId: "r1",
			workspace: ctx.workspace,
			owner: "worker",
			ttlMs: 600_000,
			nowMs: T0,
		}),
	).toEqual({ ok: true, epoch: 1 });
	s.initRun(
		db,
		{
			runId: "r1",
			runbook: "metering-fixture",
			goal: "cost budget check tests",
			scale: "small",
			frameworkCommit: "a".repeat(40),
			frameworkVersion: "2.1.0",
			frameworkLockSha256: "b".repeat(64),
		},
		ctx,
	);
	return { db, ctx };
}

test("reserve check: unconfigured throws, null limit is explicit unpriced, over-limit denies without writing usage", () => {
	const { db, ctx } = setup();
	try {
		expect(() => s.checkCostBudget(db, ctx, { estimate: 10 })).toThrow(
			/explicitly configured/,
		);
		s.setBudgetLimit(db, { runId: "r1", kind: "cost-tokens", limit: null });
		expect(s.checkCostBudget(db, ctx, { estimate: 10 })).toEqual({
			ok: true,
			used: 0,
			limit: null,
			estimate: 10,
			inFlightReserved: 0,
		});
		s.setBudgetLimit(db, { runId: "r1", kind: "cost-tokens", limit: 100 });
		expect(s.checkCostBudget(db, ctx, { estimate: 100 }).ok).toBe(true);
		expect(
			s.checkCostBudget(db, ctx, { estimate: 60, inFlightReserved: 41 }).ok,
		).toBe(false);
		expect(
			s.checkCostBudget(db, ctx, { estimate: 60, inFlightReserved: 40 }).ok,
		).toBe(true);
		// Reserve check is read-only: no usage rows, used stays 0.
		expect(s.getBudget(db, "r1", "cost-tokens")?.used).toBe(0);
		expect(
			db.query<{ n: number }, []>("SELECT count(*) AS n FROM usage").get(),
		).toEqual({ n: 0 });
		// Settle exactly once via recordUsage; subsequent check sees usage.
		s.recordUsage(db, {
			runId: "r1",
			threadId: "main",
			kind: "cost-tokens",
			amount: 90,
			evidenceRef: "trace:cost-settle-1",
		});
		expect(s.checkCostBudget(db, ctx, { estimate: 11 }).ok).toBe(false);
		expect(s.checkCostBudget(db, ctx, { estimate: 10 }).ok).toBe(true);
		expect(() => s.checkCostBudget(db, ctx, { estimate: -1 })).toThrow(
			/estimate|bound/,
		);
	} finally {
		db.close();
	}
});
