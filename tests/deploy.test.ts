import { expect, test } from "bun:test";
import {
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	assertPinnedArtifactHash,
	authorizeDeploy,
	buildDeployManifest,
	confirmDeploy,
	type DeployTargetAdapter,
	deriveCurrentDeployHash,
	executeDeploy,
	proposeDeploy,
	reconcileDeploy,
	verifyDeploy,
} from "../src/deploy.ts";
import * as s from "../src/index.ts";

function makeArtifact(files: Record<string, string>) {
	const dir = mkdtempSync(join(tmpdir(), "loom-deploy-art-"));
	for (const [rel, body] of Object.entries(files)) {
		const full = join(dir, rel);
		mkdirSync(join(full, ".."), { recursive: true });
		writeFileSync(full, body, { mode: 0o640 });
	}
	return {
		dir,
		cleanup: () => rmSync(dir, { recursive: true, force: true }),
	};
}

function setup() {
	const now = Date.now();
	const db = s.openDb();
	s.initSchema(db);
	const stagingCtx: s.WriteContext = {
		runId: "deploy-run",
		threadId: "staging-thread",
		workspace: "/fixture/deploy-staging",
		owner: "deployer",
		epoch: 1,
		nowMs: now,
	};
	const prodCtx: s.WriteContext = {
		runId: "deploy-run",
		threadId: "prod-thread",
		workspace: "/fixture/deploy-prod",
		owner: "deployer",
		epoch: 1,
		nowMs: now,
	};
	s.acquireWorkspaceLease(db, {
		runId: stagingCtx.runId,
		workspace: stagingCtx.workspace,
		owner: stagingCtx.owner,
		ttlMs: 120_000,
		nowMs: now,
	});
	s.acquireWorkspaceLease(db, {
		runId: prodCtx.runId,
		workspace: prodCtx.workspace,
		owner: prodCtx.owner,
		ttlMs: 120_000,
		nowMs: now,
	});
	s.initRun(
		db,
		{
			runId: stagingCtx.runId,
			runbook: "fixture",
			goal: "P4 controlled delivery test",
			scale: "small",
			frameworkCommit: "a".repeat(40),
			frameworkVersion: "2.1.0",
			frameworkLockSha256: "b".repeat(64),
		},
		stagingCtx,
	);
	s.setBudgetLimit(db, {
		runId: stagingCtx.runId,
		kind: "tool-calls",
		limit: 50,
	});
	s.setBudgetLimit(db, {
		runId: stagingCtx.runId,
		kind: "retries",
		limit: 10,
	});
	const relayPolicy: s.RelayPolicy = {
		defaultEffect: "deny",
		rules: [
			{
				scope: "global",
				tool: "fixture:deploy.step",
				pattern: "*",
				effect: "allow",
			},
		],
		deadlineMs: now + 120_000,
		authority: { kind: "root" },
	};
	const grantEnv = (
		ctx: s.WriteContext,
		env: "staging" | "prod",
		pattern = "*",
	) =>
		s.createGrant(db, {
			grantId: `grant-${env}-${Math.random().toString(36).slice(2, 10)}`,
			runId: ctx.runId,
			threadId: ctx.threadId,
			tool: `deploy:${env}`,
			pattern,
			expiresAt: now + 120_000,
			actor: "human:admin",
			evidenceRef: `approval:grant:${env}`,
		});
	return { db, stagingCtx, prodCtx, relayPolicy, now, grantEnv };
}

function fakeTarget(): DeployTargetAdapter & { applied: string[] } {
	const applied: string[] = [];
	return {
		applied,
		applyStep: async (step) => {
			applied.push(`${step.environment}:${step.direction}:${step.stepId}`);
			return {
				outcome: "applied",
				receiptRef: `trace:receipt:${step.stepId}:ok`,
			};
		},
	};
}

const ID = {
	stg1: "00000000-0000-4000-8000-000000000101",
	prodBad: "00000000-0000-4000-8000-000000000102",
	prod1: "00000000-0000-4000-8000-000000000103",
	migBad: "00000000-0000-4000-8000-000000000201",
	migIrrev: "00000000-0000-4000-8000-000000000202",
	v1: "00000000-0000-4000-8000-000000000203",
	v2: "00000000-0000-4000-8000-000000000204",
	rb1: "00000000-0000-4000-8000-000000000205",
	rb2: "00000000-0000-4000-8000-000000000206",
	lock: "00000000-0000-4000-8000-000000000301",
} as const;

test("manifest builder hashes sorted files deterministically and rejects tags/symlinks/empty", () => {
	const a1 = makeArtifact({ "b.txt": "two", "a.txt": "one" });
	const a2 = makeArtifact({ "a.txt": "one", "b.txt": "two" });
	const empty = makeArtifact({});
	const sym = makeArtifact({ "ok.txt": "ok" });
	try {
		const m1 = buildDeployManifest(a1.dir);
		const m2 = buildDeployManifest(a2.dir);
		expect(m1.manifestSha256).toBe(m2.manifestSha256);
		expect(m1.manifestSha256).toMatch(/^[a-f0-9]{64}$/);
		expect(m1.totalBytes).toBe(6);
		expect(() => assertPinnedArtifactHash("latest")).toThrow(/pinned/);
		expect(() => assertPinnedArtifactHash("v1.0.0")).toThrow(/pinned/);
		expect(() =>
			assertPinnedArtifactHash(`sha256:${m1.manifestSha256}`),
		).toThrow(/pinned/);
		expect(() => buildDeployManifest(empty.dir)).toThrow(/empty/);
		symlinkSync(join(sym.dir, "ok.txt"), join(sym.dir, "link.txt"));
		expect(() => buildDeployManifest(sym.dir)).toThrow(/symlink/);
	} finally {
		a1.cleanup();
		a2.cleanup();
		empty.cleanup();
		sym.cleanup();
	}
});

test("five-gate staging deploy -> promote prod enforces separation and human-only auth", async () => {
	const art = makeArtifact({ "app/server.js": "console.log('v1');" });
	const f = setup();
	const target = fakeTarget();
	try {
		const manifest = buildDeployManifest(art.dir);
		f.grantEnv(f.stagingCtx, "staging", manifest.manifestSha256);
		// Gate 1: propose staging
		const stg = proposeDeploy(f.db, f.stagingCtx, {
			actionId: ID.stg1,
			environment: "staging",
			manifest,
			targetStore: "store:staging",
			reason: "deploy",
			why: "initial staging deploy",
			actor: "agent:builder",
		});
		expect(stg.gates.map((g) => g.gate)).toEqual(["propose"]);
		// Skipping Gate 2 fails closed.
		expect(() =>
			authorizeDeploy(f.db, f.stagingCtx, {
				actionId: ID.stg1,
				actor: "human:ops",
				evidenceRef: "approval:stg-1",
			}),
		).toThrow(/verify/);
		// Gate 2: mismatched hash fails closed.
		expect(() =>
			verifyDeploy(f.db, f.stagingCtx, {
				actionId: ID.stg1,
				actor: "system:verifier",
				verifiedManifestSha256: "f".repeat(64),
				evidenceRef: "trace:verify:bad",
			}),
		).toThrow(/hash/);
		verifyDeploy(f.db, f.stagingCtx, {
			actionId: ID.stg1,
			actor: "system:verifier",
			verifiedManifestSha256: manifest.manifestSha256,
			evidenceRef: `trace:verify:${manifest.manifestSha256}`,
		});
		// Gate 3: non-human denied on staging too (Option 2A).
		expect(() =>
			authorizeDeploy(f.db, f.stagingCtx, {
				actionId: ID.stg1,
				actor: "agent:policy-bot",
				evidenceRef: "approval:auto",
			}),
		).toThrow(/human/);
		authorizeDeploy(f.db, f.stagingCtx, {
			actionId: ID.stg1,
			actor: "human:ops",
			evidenceRef: "approval:stg-1",
		});
		// Gate 4: execute
		const execRes = await executeDeploy(
			f.db,
			f.stagingCtx,
			{ actionId: ID.stg1 },
			target,
			f.relayPolicy,
		);
		expect(execRes.ok).toBe(true);
		expect(execRes.state).toBe("applied");
		// Gate 5: confirm
		const conf = confirmDeploy(f.db, f.stagingCtx, {
			actionId: ID.stg1,
			actor: "system:health",
			healthy: true,
			observedManifestSha256: manifest.manifestSha256,
			evidenceRef: "trace:health:stg-ok",
		});
		expect(conf.confirmed).toBe(true);
		expect(deriveCurrentDeployHash(f.db, "staging")).toBe(
			manifest.manifestSha256,
		);
		expect(deriveCurrentDeployHash(f.db, "prod")).toBeNull();

		// Prod reusing staging target_store or lease workspace rejected.
		expect(() =>
			proposeDeploy(f.db, f.prodCtx, {
				actionId: ID.prodBad,
				environment: "prod",
				manifest,
				targetStore: "store:staging",
				reason: "promote",
				linkedActionId: ID.stg1,
				why: "promote v1",
				actor: "human:alice",
			}),
		).toThrow(/separation/);

		// Promote staging -> prod with separate store/lease/grant.
		f.grantEnv(f.prodCtx, "prod", manifest.manifestSha256);
		proposeDeploy(f.db, f.prodCtx, {
			actionId: ID.prod1,
			environment: "prod",
			manifest,
			targetStore: "store:prod",
			reason: "promote",
			linkedActionId: ID.stg1,
			why: "promote verified staging v1",
			actor: "human:alice",
		});
		verifyDeploy(f.db, f.prodCtx, {
			actionId: ID.prod1,
			actor: "system:verifier",
			verifiedManifestSha256: manifest.manifestSha256,
			evidenceRef: "trace:verify:prod-v1",
		});
		// Self-authorization at prod denied.
		expect(() =>
			authorizeDeploy(f.db, f.prodCtx, {
				actionId: ID.prod1,
				actor: "human:alice",
				evidenceRef: "approval:self",
			}),
		).toThrow(/self-authorization/);
		authorizeDeploy(f.db, f.prodCtx, {
			actionId: ID.prod1,
			actor: "human:bob",
			evidenceRef: "approval:prod-1",
		});
		const prodExec = await executeDeploy(
			f.db,
			f.prodCtx,
			{ actionId: ID.prod1 },
			target,
			f.relayPolicy,
		);
		expect(prodExec.ok).toBe(true);
		const prodConf = confirmDeploy(f.db, f.prodCtx, {
			actionId: ID.prod1,
			actor: "system:health",
			healthy: true,
			observedManifestSha256: manifest.manifestSha256,
			evidenceRef: "trace:health:prod-ok",
		});
		expect(prodConf.confirmed).toBe(true);
		expect(deriveCurrentDeployHash(f.db, "prod")).toBe(manifest.manifestSha256);
		expect(s.listOpenActions(f.db, { runId: f.stagingCtx.runId })).toEqual([]);
	} finally {
		f.db.close();
		art.cleanup();
	}
});

test("migrations reject missing down-step and irreversible; timeout reconciles without blind dup; double-failed rollback escalates", async () => {
	const v1 = makeArtifact({ "app.js": "v1" });
	const v2 = makeArtifact({ "app.js": "v2" });
	const f = setup();
	const target = fakeTarget();
	try {
		const m1 = buildDeployManifest(v1.dir);
		const m2 = buildDeployManifest(v2.dir);
		f.grantEnv(f.stagingCtx, "staging");

		// Missing down-step rejected at Gate 1.
		expect(() =>
			proposeDeploy(f.db, f.stagingCtx, {
				actionId: ID.migBad,
				environment: "staging",
				manifest: m1,
				targetStore: "store:staging",
				reason: "deploy",
				why: "bad mig",
				actor: "agent:builder",
				migration: { steps: [{ stepId: "m-up-1", downStepId: "" }] },
			}),
		).toThrow(/down-step/);

		// Irreversible migration refused by default.
		expect(() =>
			proposeDeploy(f.db, f.stagingCtx, {
				actionId: ID.migIrrev,
				environment: "staging",
				manifest: m1,
				targetStore: "store:staging",
				reason: "deploy",
				why: "irrev",
				actor: "agent:builder",
				migration: { irreversible: true, steps: [] },
			}),
		).toThrow(/irreversible/i);

		// Baseline v1 completed + confirmed.
		proposeDeploy(f.db, f.stagingCtx, {
			actionId: ID.v1,
			environment: "staging",
			manifest: m1,
			targetStore: "store:staging",
			reason: "deploy",
			why: "baseline v1",
			actor: "agent:builder",
			migration: {
				steps: [
					{ stepId: "up-1", downStepId: "down-1" },
					{ stepId: "up-2", downStepId: "down-2" },
				],
			},
		});
		verifyDeploy(f.db, f.stagingCtx, {
			actionId: ID.v1,
			actor: "system:verifier",
			verifiedManifestSha256: m1.manifestSha256,
			evidenceRef: "trace:verify:v1",
		});
		authorizeDeploy(f.db, f.stagingCtx, {
			actionId: ID.v1,
			actor: "human:ops",
			evidenceRef: "approval:v1",
		});
		expect(
			(
				await executeDeploy(
					f.db,
					f.stagingCtx,
					{ actionId: ID.v1 },
					target,
					f.relayPolicy,
				)
			).ok,
		).toBe(true);
		confirmDeploy(f.db, f.stagingCtx, {
			actionId: ID.v1,
			actor: "system:health",
			healthy: true,
			observedManifestSha256: m1.manifestSha256,
			evidenceRef: "trace:health:v1",
		});

		// v2 times out on transport -> unknown, no blind duplicate, reconcile resolves.
		proposeDeploy(f.db, f.stagingCtx, {
			actionId: ID.v2,
			environment: "staging",
			manifest: m2,
			targetStore: "store:staging",
			reason: "deploy",
			why: "roll out v2",
			actor: "agent:builder",
		});
		verifyDeploy(f.db, f.stagingCtx, {
			actionId: ID.v2,
			actor: "system:verifier",
			verifiedManifestSha256: m2.manifestSha256,
			evidenceRef: "trace:verify:v2",
		});
		authorizeDeploy(f.db, f.stagingCtx, {
			actionId: ID.v2,
			actor: "human:ops",
			evidenceRef: "approval:v2",
		});
		let calls = 0;
		const timeoutTarget: DeployTargetAdapter = {
			applyStep: async () => {
				calls++;
				throw new Error("transport timeout");
			},
		};
		const firstTry = await executeDeploy(
			f.db,
			f.stagingCtx,
			{ actionId: ID.v2 },
			timeoutTarget,
			f.relayPolicy,
		);
		expect(firstTry.ok).toBe(false);
		expect(firstTry.state).toBe("unknown");
		expect(calls).toBe(1);
		// Retry without reconciliation blocked (no blind duplicate!).
		await expect(
			executeDeploy(
				f.db,
				f.stagingCtx,
				{ actionId: ID.v2 },
				target,
				f.relayPolicy,
			),
		).rejects.toThrow(/reconcil/i);
		const intent = firstTry.outbox[0]!;
		const rec = reconcileDeploy(f.db, f.stagingCtx, {
			actionId: ID.v2,
			intentId: intent.intentId,
			attemptId: intent.attempts[0]!.attemptId,
			outcome: "applied",
			actor: "human:ops",
			evidenceRef: "trace:receipt:v2-late-ack",
		});
		expect(rec.state).toBe("applied");

		// v2 confirm fails -> rollback-opened automatically, default target is m1.
		const failConf = confirmDeploy(f.db, f.stagingCtx, {
			actionId: ID.v2,
			actor: "system:health",
			healthy: false,
			observedManifestSha256: m2.manifestSha256,
			evidenceRef: "trace:health:v2-fail",
		});
		expect(failConf.confirmed).toBe(false);
		expect(failConf.rollbackOpened).toBe(true);
		expect(failConf.escalated).toBe(false);
		expect(failConf.defaultRollbackTarget).toBe(m1.manifestSha256);

		// First rollback traverses gates 1-5 and runs paired down-steps in reverse order.
		target.applied.length = 0;
		proposeDeploy(f.db, f.stagingCtx, {
			actionId: ID.rb1,
			environment: "staging",
			manifest: m1,
			targetStore: "store:staging",
			reason: "rollback",
			linkedActionId: ID.v2,
			why: "restore confirmed v1",
			actor: "human:ops",
			migration: {
				steps: [
					{ stepId: "up-1", downStepId: "down-1" },
					{ stepId: "up-2", downStepId: "down-2" },
				],
			},
		});
		verifyDeploy(f.db, f.stagingCtx, {
			actionId: ID.rb1,
			actor: "system:verifier",
			verifiedManifestSha256: m1.manifestSha256,
			evidenceRef: "trace:verify:rb-1",
		});
		authorizeDeploy(f.db, f.stagingCtx, {
			actionId: ID.rb1,
			actor: "human:ops",
			evidenceRef: "approval:rb-1",
		});
		expect(
			(
				await executeDeploy(
					f.db,
					f.stagingCtx,
					{ actionId: ID.rb1 },
					target,
					f.relayPolicy,
				)
			).ok,
		).toBe(true);
		expect(target.applied).toEqual([
			"staging:down:down-2",
			"staging:down:down-1",
		]);
		// Rollback confirm ALSO fails -> double-failed restore escalates to needs-human!
		const rbFail = confirmDeploy(f.db, f.stagingCtx, {
			actionId: ID.rb1,
			actor: "system:health",
			healthy: false,
			observedManifestSha256: m1.manifestSha256,
			evidenceRef: "trace:health:rb-1-fail",
		});
		expect(rbFail.confirmed).toBe(false);
		expect(rbFail.escalated).toBe(true);
		expect(rbFail.rollbackOpened).toBe(false);

		// Automatic third attempt chained onto the escalated rollback is refused.
		expect(() =>
			proposeDeploy(f.db, f.stagingCtx, {
				actionId: ID.rb2,
				environment: "staging",
				manifest: m1,
				targetStore: "store:staging",
				reason: "rollback",
				linkedActionId: ID.rb1,
				why: "auto third try",
				actor: "agent:builder",
			}),
		).toThrow(/escalated/i);
	} finally {
		f.db.close();
		v1.cleanup();
		v2.cleanup();
	}
});

test("schema v14 is append-only, preserves v13 data on migration, and active kill blocks deploy", () => {
	const art = makeArtifact({ "a.txt": "ok" });
	const f = setup();
	try {
		expect(f.db.query("PRAGMA user_version").get()).toEqual({
			user_version: 14,
		});
		const manifest = buildDeployManifest(art.dir);
		f.grantEnv(f.stagingCtx, "staging");
		proposeDeploy(f.db, f.stagingCtx, {
			actionId: ID.lock,
			environment: "staging",
			manifest,
			targetStore: "store:staging",
			reason: "deploy",
			why: "immutability check",
			actor: "agent:builder",
		});
		expect(() =>
			f.db.exec("UPDATE deploy_artifacts SET total_bytes = 999"),
		).toThrow(/append-only/);
		expect(() =>
			f.db.exec(`DELETE FROM deploy_chains WHERE action_id = '${ID.lock}'`),
		).toThrow(/append-only/);
		expect(() =>
			f.db.exec(
				`UPDATE deploy_gate_events SET outcome = 'passed' WHERE chain_action_id = '${ID.lock}'`,
			),
		).toThrow(/append-only/);
		expect(() =>
			f.db.exec(
				`INSERT OR REPLACE INTO deploy_artifacts (manifest_sha256, files_json, total_bytes) VALUES ('${manifest.manifestSha256}', '[]', 1)`,
			),
		).toThrow(/append-only/);
		expect(() =>
			f.db.exec(
				`INSERT OR REPLACE INTO deploy_chains (action_id, run_id, thread_id, environment, manifest_sha256, reason, target_store, lease_workspace, lease_epoch, why, proposer) VALUES ('${ID.lock}', 'deploy-run', 'staging-thread', 'staging', '${manifest.manifestSha256}', 'deploy', 'store:staging', '/fixture/deploy-staging', 1, 'tamper', 'agent:evil')`,
			),
		).toThrow(/append-only/);
		expect(() =>
			reconcileDeploy(f.db, f.stagingCtx, {
				actionId: ID.lock,
				intentId: "00000000-0000-4000-8000-000000009999",
				attemptId: "00000000-0000-4000-8000-000000009998",
				outcome: "applied",
				actor: "human:ops",
				evidenceRef: "trace:bad-intent",
			}),
		).toThrow(/does not belong/);
		// Engage kill -> blocks verify/authorize/propose.
		s.engageKill(f.db, {
			scope: `run:${f.stagingCtx.runId}`,
			actor: "human:ops",
			reason: "stop bleeding",
			evidenceRef: "trace:kill:test",
			synthetic: true,
		});
		expect(() =>
			verifyDeploy(f.db, f.stagingCtx, {
				actionId: ID.lock,
				actor: "system:verifier",
				verifiedManifestSha256: manifest.manifestSha256,
				evidenceRef: "trace:verify:blocked",
			}),
		).toThrow(/kill/i);
	} finally {
		f.db.close();
		art.cleanup();
	}
});

test("v13 database migrates cleanly to v14 preserving existing runs and prod rejects staging grant", () => {
	const art = makeArtifact({ "index.js": "export const ok = true;" });
	const f = setup();
	try {
		f.db.exec("DROP TABLE deploy_gate_events");
		f.db.exec("DROP TABLE deploy_chains");
		f.db.exec("DROP TABLE deploy_artifacts");
		f.db.exec("DELETE FROM schema_migrations WHERE version = 14");
		f.db.exec("PRAGMA user_version = 13");
		s.initSchema(f.db);
		expect(f.db.query("PRAGMA user_version").get()).toEqual({
			user_version: 14,
		});
		expect(s.getRun(f.db, f.stagingCtx.runId)?.runId).toBe(f.stagingCtx.runId);

		// Staging grant must never satisfy prod Gate 3 authorization.
		const manifest = buildDeployManifest(art.dir);
		f.grantEnv(f.stagingCtx, "staging", manifest.manifestSha256);
		proposeDeploy(f.db, f.prodCtx, {
			actionId: "00000000-0000-4000-8000-000000000401",
			environment: "prod",
			manifest,
			targetStore: "store:prod",
			reason: "deploy",
			why: "direct prod without prod grant",
			actor: "human:alice",
		});
		verifyDeploy(f.db, f.prodCtx, {
			actionId: "00000000-0000-4000-8000-000000000401",
			actor: "system:verifier",
			verifiedManifestSha256: manifest.manifestSha256,
			evidenceRef: "trace:verify:prod-nogrant",
		});
		expect(() =>
			authorizeDeploy(f.db, f.prodCtx, {
				actionId: "00000000-0000-4000-8000-000000000401",
				actor: "human:bob",
				evidenceRef: "approval:prod-nogrant",
			}),
		).toThrow(/deploy:prod/);
	} finally {
		f.db.close();
		art.cleanup();
	}
});

test("review regressions: cross-intent dispatch, cross-thread grant, confirm-before-settle, terminal execute, kill classification, pending applied child, incident escalation, bad evidence, and v14 migration fault", async () => {
	const v1 = makeArtifact({ "app.js": "v1" });
	const v2 = makeArtifact({ "app.js": "v2" });
	const f = setup();
	try {
		const m1 = buildDeployManifest(v1.dir);
		const m2 = buildDeployManifest(v2.dir);

		// 1. v14 migration fault leaves DB cleanly at v13, then retries cleanly to v14.
		{
			const mdb = s.openDb();
			try {
				s.initSchema(mdb);
				mdb.exec("DROP TABLE deploy_gate_events");
				mdb.exec("DROP TABLE deploy_chains");
				mdb.exec("DROP TABLE deploy_artifacts");
				mdb.exec("DELETE FROM schema_migrations WHERE version = 14");
				mdb.exec("PRAGMA user_version = 13");
				mdb.exec("VACUUM");
				const before = mdb
					.query("SELECT * FROM sqlite_schema ORDER BY name")
					.all();
				const pages = mdb
					.query<{ page_count: number }, []>("PRAGMA page_count")
					.get()!.page_count;
				mdb.exec(`PRAGMA max_page_count=${pages}`);
				expect(() => s.initSchema(mdb)).toThrow();
				expect(mdb.query("PRAGMA user_version").get()).toEqual({
					user_version: 13,
				});
				expect(
					mdb.query("SELECT * FROM sqlite_schema ORDER BY name").all(),
				).toEqual(before);
				mdb.exec("PRAGMA max_page_count=10000");
				s.initSchema(mdb);
				expect(mdb.query("PRAGMA user_version").get()).toEqual({
					user_version: 14,
				});
			} finally {
				mdb.close();
			}
		}

		// 2. Reject invalid evidence_ref format at verify gate.
		f.grantEnv(f.stagingCtx, "staging");
		const aBadEv = "00000000-0000-4000-8000-000000000501";
		proposeDeploy(f.db, f.stagingCtx, {
			actionId: aBadEv,
			environment: "staging",
			manifest: m1,
			targetStore: "store:staging",
			reason: "deploy",
			why: "bad evidence check",
			actor: "agent:builder",
		});
		expect(() =>
			verifyDeploy(f.db, f.stagingCtx, {
				actionId: aBadEv,
				actor: "system:verifier",
				verifiedManifestSha256: m1.manifestSha256,
				evidenceRef: "not-a-valid-ref",
			}),
		).toThrow(/evidence/i);

		// 3. Cross-thread grant cannot authorize chain from staging-thread.
		const aCross = "00000000-0000-4000-8000-000000000502";
		const otherThreadCtx: s.WriteContext = {
			...f.stagingCtx,
			threadId: "other-thread",
		};
		f.grantEnv(otherThreadCtx, "staging", m1.manifestSha256);
		proposeDeploy(f.db, f.stagingCtx, {
			actionId: aCross,
			environment: "staging",
			manifest: m1,
			targetStore: "store:staging",
			reason: "deploy",
			why: "cross thread check",
			actor: "agent:builder",
		});
		verifyDeploy(f.db, f.stagingCtx, {
			actionId: aCross,
			actor: "system:verifier",
			verifiedManifestSha256: m1.manifestSha256,
			evidenceRef: "trace:verify:cross",
		});
		expect(() =>
			authorizeDeploy(f.db, otherThreadCtx, {
				actionId: aCross,
				actor: "human:ops",
				evidenceRef: "approval:cross",
			}),
		).toThrow(/thread|mismatch|grant/i);

		// 4. Confirm before execution settles must throw (not close failed & open rollback).
		authorizeDeploy(f.db, f.stagingCtx, {
			actionId: aCross,
			actor: "human:ops",
			evidenceRef: "approval:aCross",
		});
		expect(() =>
			confirmDeploy(f.db, f.stagingCtx, {
				actionId: aCross,
				actor: "system:health",
				healthy: false,
				observedManifestSha256: m1.manifestSha256,
				evidenceRef: "trace:health:early",
			}),
		).toThrow(/settled|execute/i);

		// 5. Two chains on staging: unresolved intent on chain A must NOT be dispatched/credited by chain B.
		const aOld = "00000000-0000-4000-8000-000000000503";
		const aNew = "00000000-0000-4000-8000-000000000504";
		const f2 = setup();
		try {
			f2.grantEnv(f2.stagingCtx, "staging");
			for (const [id, m] of [
				[aOld, m1],
				[aNew, m2],
			] as const) {
				proposeDeploy(f2.db, f2.stagingCtx, {
					actionId: id,
					environment: "staging",
					manifest: m,
					targetStore: "store:staging",
					reason: "deploy",
					why: `chain ${id}`,
					actor: "agent:builder",
				});
				verifyDeploy(f2.db, f2.stagingCtx, {
					actionId: id,
					actor: "system:verifier",
					verifiedManifestSha256: m.manifestSha256,
					evidenceRef: `trace:verify:${id}`,
				});
				authorizeDeploy(f2.db, f2.stagingCtx, {
					actionId: id,
					actor: "human:ops",
					evidenceRef: `approval:${id}`,
				});
			}
			// Enqueue aOld's pending intent via a fail-on-second-step or direct pre-enqueue.
			const seen: string[] = [];
			const recTarget: DeployTargetAdapter = {
				applyStep: async (step) => {
					seen.push(`${step.actionId}:${step.manifestSha256}`);
					return { outcome: "applied", receiptRef: `trace:ok:${step.stepId}` };
				},
			};
			// First leave aOld pending by throwing on authorization/policy? Easier: engage+skip no, just call executeDeploy on aOld with an adapter that throws -> unknown, OR test via policy deny after enqueue.
			await expect(
				executeDeploy(f2.db, f2.stagingCtx, { actionId: aOld }, recTarget, {
					...f2.relayPolicy,
					rules: [],
				}),
			).rejects.toThrow();
			// Now aOld has a PENDING outbox intent; executing aNew must only apply aNew's hash & actionId!
			const execNew = await executeDeploy(
				f2.db,
				f2.stagingCtx,
				{ actionId: aNew },
				recTarget,
				f2.relayPolicy,
			);
			expect(execNew.ok).toBe(true);
			expect(seen).toEqual([`${aNew}:${m2.manifestSha256}`]);

			// Calling executeDeploy again after confirm closes aNew must throw.
			confirmDeploy(f2.db, f2.stagingCtx, {
				actionId: aNew,
				actor: "system:health",
				healthy: true,
				observedManifestSha256: m2.manifestSha256,
				evidenceRef: "trace:health:aNew",
			});
			await expect(
				executeDeploy(
					f2.db,
					f2.stagingCtx,
					{ actionId: aNew },
					recTarget,
					f2.relayPolicy,
				),
			).rejects.toThrow(/terminal|completed|pending/i);
		} finally {
			f2.db.close();
		}

		// 6. Kill after child dispatched must NOT classify parent deploy as not-executed.
		const f3 = setup();
		try {
			f3.grantEnv(f3.stagingCtx, "staging");
			const aKill = "00000000-0000-4000-8000-000000000505";
			proposeDeploy(f3.db, f3.stagingCtx, {
				actionId: aKill,
				environment: "staging",
				manifest: m1,
				targetStore: "store:staging",
				reason: "deploy",
				why: "kill mid dispatch",
				actor: "agent:builder",
			});
			verifyDeploy(f3.db, f3.stagingCtx, {
				actionId: aKill,
				actor: "system:verifier",
				verifiedManifestSha256: m1.manifestSha256,
				evidenceRef: "trace:verify:kill",
			});
			authorizeDeploy(f3.db, f3.stagingCtx, {
				actionId: aKill,
				actor: "human:ops",
				evidenceRef: "approval:kill",
			});
			await executeDeploy(
				f3.db,
				f3.stagingCtx,
				{ actionId: aKill },
				{
					applyStep: async () => {
						throw new Error("timeout");
					},
				},
				f3.relayPolicy,
			);
			s.engageKill(f3.db, {
				scope: `run:${f3.stagingCtx.runId}`,
				actor: "human:ops",
				reason: "abort",
				evidenceRef: "trace:kill:mid",
				synthetic: true,
			});
			const parentAction = s.getAction(f3.db, {
				runId: f3.stagingCtx.runId,
				threadId: f3.stagingCtx.threadId,
				actionId: aKill,
			});
			expect(parentAction?.outcome).not.toBe("not-executed");
		} finally {
			f3.db.close();
		}

		// 7. Rollback includes bundle restore AND escalation fences the original failed chain too.
		const f4 = setup();
		try {
			f4.grantEnv(f4.stagingCtx, "staging");
			const baseId = "00000000-0000-4000-8000-000000000506";
			const rbId = "00000000-0000-4000-8000-000000000507";
			const applied: string[] = [];
			const rec: DeployTargetAdapter = {
				applyStep: async (step) => {
					applied.push(`${step.direction}:${step.stepId}`);
					return { outcome: "applied", receiptRef: `trace:ok:${step.stepId}` };
				},
			};
			for (const [id, reason, linked, healthy] of [
				[baseId, "deploy", undefined, false],
				[rbId, "rollback", baseId, false],
			] as const) {
				proposeDeploy(f4.db, f4.stagingCtx, {
					actionId: id,
					environment: "staging",
					manifest: m1,
					targetStore: "store:staging",
					reason,
					...(linked ? { linkedActionId: linked } : {}),
					why: `case ${id}`,
					actor: "human:ops",
					migration: { steps: [{ stepId: "up-1", downStepId: "down-1" }] },
				});
				verifyDeploy(f4.db, f4.stagingCtx, {
					actionId: id,
					actor: "system:verifier",
					verifiedManifestSha256: m1.manifestSha256,
					evidenceRef: `trace:verify:${id}`,
				});
				authorizeDeploy(f4.db, f4.stagingCtx, {
					actionId: id,
					actor: "human:ops",
					evidenceRef: `approval:${id}`,
				});
				applied.length = 0;
				await executeDeploy(
					f4.db,
					f4.stagingCtx,
					{ actionId: id },
					rec,
					f4.relayPolicy,
				);
				if (reason === "rollback") {
					expect(applied).toEqual(["down:down-1", "up:bundle"]);
				}
				confirmDeploy(f4.db, f4.stagingCtx, {
					actionId: id,
					actor: "system:health",
					healthy,
					observedManifestSha256: m1.manifestSha256,
					evidenceRef: `trace:health:${id}`,
				});
			}
			// Escalation on rbId must ALSO fence a new rollback linked to the ORIGINAL baseId!
			expect(() =>
				proposeDeploy(f4.db, f4.stagingCtx, {
					actionId: "00000000-0000-4000-8000-000000000508",
					environment: "staging",
					manifest: m1,
					targetStore: "store:staging",
					reason: "rollback",
					linkedActionId: baseId,
					why: "bypass escalation via original chain",
					actor: "human:ops",
				}),
			).toThrow(/escalated/i);
		} finally {
			f4.db.close();
		}
	} finally {
		f.db.close();
		v1.cleanup();
		v2.cleanup();
	}
});
