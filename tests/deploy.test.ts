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
	for (const ctx of [stagingCtx, prodCtx]) {
		s.acquireWorkspaceLease(db, {
			runId: ctx.runId,
			workspace: ctx.workspace,
			owner: ctx.owner,
			ttlMs: 120_000,
			nowMs: now,
		});
	}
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
		expiresAt = now + 120_000,
	) =>
		s.createGrant(db, {
			grantId: `grant-${env}-${Math.random().toString(36).slice(2, 10)}`,
			runId: ctx.runId,
			threadId: ctx.threadId,
			tool: `deploy:${env}`,
			pattern,
			expiresAt,
			actor: "human:admin",
			evidenceRef: `approval:grant:${env}`,
		});
	return { db, stagingCtx, prodCtx, relayPolicy, now, grantEnv };
}

interface StoreState {
	manifestSha256: string | null;
	healthy: boolean;
	schemaSteps: string[];
}

function fakeTarget(): DeployTargetAdapter & {
	applied: string[];
	setHealthy: (store: string, healthy: boolean) => void;
	state: (store: string) => StoreState;
} {
	const applied: string[] = [];
	const stores = new Map<string, StoreState>();
	const get = (store: string): StoreState => {
		let state = stores.get(store);
		if (!state) {
			state = { manifestSha256: null, healthy: true, schemaSteps: [] };
			stores.set(store, state);
		}
		return state;
	};
	return {
		applied,
		state: get,
		setHealthy: (store, healthy) => {
			get(store).healthy = healthy;
		},
		applyStep: async (step) => {
			applied.push(
				`${step.targetStore}:${step.environment}:${step.direction}:${step.stepId}`,
			);
			const st = get(step.targetStore);
			if (step.stepId === "bundle") st.manifestSha256 = step.manifestSha256;
			else if (step.direction === "up") st.schemaSteps.push(step.stepId);
			else st.schemaSteps.pop();
			return {
				outcome: "applied",
				receiptRef: `trace:receipt:${step.stepId}:ok`,
			};
		},
		inspect: async (targetStore) => {
			const st = get(targetStore);
			return {
				healthy: st.healthy,
				manifestSha256: st.manifestSha256,
				schemaSteps: [...st.schemaSteps],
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

test("five-gate staging deploy -> promote prod enforces separation, byte re-verify, and human-only auth", async () => {
	const art = makeArtifact({ "app/server.js": "console.log('v1');" });
	const other = makeArtifact({ "app/server.js": "console.log('tampered');" });
	const f = setup();
	const target = fakeTarget();
	try {
		const manifest = buildDeployManifest(art.dir);
		f.grantEnv(f.stagingCtx, "staging", manifest.manifestSha256);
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
		expect(() =>
			authorizeDeploy(f.db, f.stagingCtx, {
				actionId: ID.stg1,
				actor: "human:ops",
				evidenceRef: "approval:stg-1",
			}),
		).toThrow(/verify/);
		// Tampered artifact dir fails verify re-hash.
		expect(() =>
			verifyDeploy(f.db, f.stagingCtx, {
				actionId: ID.stg1,
				actor: "system:verifier",
				artifactDir: other.dir,
				evidenceRef: "trace:verify:bad",
			}),
		).toThrow(/hash/);
		verifyDeploy(f.db, f.stagingCtx, {
			actionId: ID.stg1,
			actor: "system:verifier",
			artifactDir: art.dir,
			evidenceRef: `trace:verify:${manifest.manifestSha256}`,
		});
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
		const execRes = await executeDeploy(
			f.db,
			f.stagingCtx,
			{ actionId: ID.stg1 },
			target,
			f.relayPolicy,
		);
		expect(execRes.ok).toBe(true);
		expect(execRes.state).toBe("applied");
		const conf = await confirmDeploy(
			f.db,
			f.stagingCtx,
			{
				actionId: ID.stg1,
				actor: "system:health",
				evidenceRef: "trace:health:stg-ok",
			},
			target,
		);
		expect(conf.confirmed).toBe(true);
		expect(conf.observedManifestSha256).toBe(manifest.manifestSha256);
		expect(deriveCurrentDeployHash(f.db, "staging")).toBe(
			manifest.manifestSha256,
		);
		expect(deriveCurrentDeployHash(f.db, "prod")).toBeNull();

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
			artifactDir: art.dir,
			evidenceRef: "trace:verify:prod-v1",
		});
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
		const prodConf = await confirmDeploy(
			f.db,
			f.prodCtx,
			{
				actionId: ID.prod1,
				actor: "system:health",
				evidenceRef: "trace:health:prod-ok",
			},
			target,
		);
		expect(prodConf.confirmed).toBe(true);
		expect(deriveCurrentDeployHash(f.db, "prod")).toBe(manifest.manifestSha256);
		expect(s.listOpenActions(f.db, { runId: f.stagingCtx.runId })).toEqual([]);
	} finally {
		f.db.close();
		art.cleanup();
		other.cleanup();
	}
});

test("migrations, timeout reconciliation, rollback bundle+schema restore, and double-failed escalation", async () => {
	const v1 = makeArtifact({ "app.js": "v1" });
	const v2 = makeArtifact({ "app.js": "v2" });
	const f = setup();
	const target = fakeTarget();
	try {
		const m1 = buildDeployManifest(v1.dir);
		const m2 = buildDeployManifest(v2.dir);
		f.grantEnv(f.stagingCtx, "staging");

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
			artifactDir: v1.dir,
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
		await confirmDeploy(
			f.db,
			f.stagingCtx,
			{
				actionId: ID.v1,
				actor: "system:health",
				evidenceRef: "trace:health:v1",
			},
			target,
		);
		expect(target.state("store:staging").schemaSteps).toEqual(["up-1", "up-2"]);

		// v2 times out on transport -> unknown, no blind dup, reconcile resolves, live inspect fails.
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
			artifactDir: v2.dir,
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
			inspect: target.inspect,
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

		target.setHealthy("store:staging", false);
		const failConf = await confirmDeploy(
			f.db,
			f.stagingCtx,
			{
				actionId: ID.v2,
				actor: "system:health",
				evidenceRef: "trace:health:v2-fail",
			},
			target,
		);
		expect(failConf.confirmed).toBe(false);
		expect(failConf.rollbackOpened).toBe(true);
		expect(failConf.escalated).toBe(false);
		expect(failConf.defaultRollbackTarget).toBe(m1.manifestSha256);

		// First rollback restores confirmed m1 bundle (v2 had no migrations).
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
		});
		verifyDeploy(f.db, f.stagingCtx, {
			actionId: ID.rb1,
			actor: "system:verifier",
			artifactDir: v1.dir,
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
		expect(target.applied).toEqual(["store:staging:staging:up:bundle"]);
		expect(target.state("store:staging").manifestSha256).toBe(
			m1.manifestSha256,
		);

		// Target still unhealthy -> double-failed rollback escalates and fences original ID.v2 too!
		const rbFail = await confirmDeploy(
			f.db,
			f.stagingCtx,
			{
				actionId: ID.rb1,
				actor: "system:health",
				evidenceRef: "trace:health:rb-1-fail",
			},
			target,
		);
		expect(rbFail.confirmed).toBe(false);
		expect(rbFail.escalated).toBe(true);
		expect(rbFail.rollbackOpened).toBe(false);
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
		expect(() =>
			proposeDeploy(f.db, f.stagingCtx, {
				actionId: "00000000-0000-4000-8000-000000000207",
				environment: "staging",
				manifest: m1,
				targetStore: "store:staging",
				reason: "rollback",
				linkedActionId: ID.v2,
				why: "bypass escalation via original failure",
				actor: "human:ops",
			}),
		).toThrow(/escalated/i);
	} finally {
		f.db.close();
		v1.cleanup();
		v2.cleanup();
	}
});

test("schema v14 is append-only, preserves v13 data, rolls back migration fault, and active kill blocks deploy", () => {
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
				artifactDir: art.dir,
				evidenceRef: "trace:verify:blocked",
			}),
		).toThrow(/kill/i);

		// Genuine v14 migration fault rollback + clean retry.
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
	} finally {
		f.db.close();
		art.cleanup();
	}
});

test("review blockers: cross-intent isolation, grant thread & dispatch recheck, confirm-before-settle, terminal execute, kill after dispatch, restart pending child, and evidence validation", async () => {
	const v1 = makeArtifact({ "app.js": "v1" });
	const v2 = makeArtifact({ "app.js": "v2" });
	try {
		const m1 = buildDeployManifest(v1.dir);
		const m2 = buildDeployManifest(v2.dir);

		// Bad evidence ref + cross-thread grant + confirm before settle.
		const f = setup();
		const target = fakeTarget();
		try {
			const a1 = "00000000-0000-4000-8000-000000000501";
			const otherThreadCtx: s.WriteContext = {
				...f.stagingCtx,
				threadId: "other-thread",
			};
			f.grantEnv(otherThreadCtx, "staging", m1.manifestSha256);
			proposeDeploy(f.db, f.stagingCtx, {
				actionId: a1,
				environment: "staging",
				manifest: m1,
				targetStore: "store:staging",
				reason: "deploy",
				why: "regression checks",
				actor: "agent:builder",
			});
			expect(() =>
				verifyDeploy(f.db, f.stagingCtx, {
					actionId: a1,
					actor: "system:verifier",
					artifactDir: v1.dir,
					evidenceRef: "not-a-valid-ref",
				}),
			).toThrow(/evidence/i);
			verifyDeploy(f.db, f.stagingCtx, {
				actionId: a1,
				actor: "system:verifier",
				artifactDir: v1.dir,
				evidenceRef: "trace:verify:a1",
			});
			expect(() =>
				authorizeDeploy(f.db, otherThreadCtx, {
					actionId: a1,
					actor: "human:ops",
					evidenceRef: "approval:cross",
				}),
			).toThrow(/scope mismatch/i);
			expect(() =>
				authorizeDeploy(f.db, f.stagingCtx, {
					actionId: a1,
					actor: "human:ops",
					evidenceRef: "approval:no-grant",
				}),
			).toThrow(/deploy:staging/);
			// Expiring grant before executeDeploy must block dispatch.
			f.grantEnv(f.stagingCtx, "staging", m1.manifestSha256, f.now + 1000);
			authorizeDeploy(f.db, f.stagingCtx, {
				actionId: a1,
				actor: "human:ops",
				evidenceRef: "approval:a1",
			});
			await expect(
				executeDeploy(
					f.db,
					{ ...f.stagingCtx, nowMs: f.now + 5000 },
					{ actionId: a1 },
					target,
					f.relayPolicy,
				),
			).rejects.toThrow(/deploy:staging/);
			await expect(
				confirmDeploy(
					f.db,
					f.stagingCtx,
					{
						actionId: a1,
						actor: "system:health",
						evidenceRef: "trace:health:early",
					},
					target,
				),
			).rejects.toThrow(/settled/i);
		} finally {
			f.db.close();
		}

		// Two chains: pending intent on aOld must NOT be picked up by aNew; execute after terminal fails.
		const f2 = setup();
		const target2 = fakeTarget();
		try {
			f2.grantEnv(f2.stagingCtx, "staging");
			const aOld = "00000000-0000-4000-8000-000000000503";
			const aNew = "00000000-0000-4000-8000-000000000504";
			for (const [id, m, dir, store] of [
				[aOld, m1, v1.dir, "store:staging-old"],
				[aNew, m2, v2.dir, "store:staging-new"],
			] as const) {
				proposeDeploy(f2.db, f2.stagingCtx, {
					actionId: id,
					environment: "staging",
					manifest: m,
					targetStore: store,
					reason: "deploy",
					why: `chain ${id}`,
					actor: "agent:builder",
				});
				verifyDeploy(f2.db, f2.stagingCtx, {
					actionId: id,
					actor: "system:verifier",
					artifactDir: dir,
					evidenceRef: `trace:verify:${id}`,
				});
				authorizeDeploy(f2.db, f2.stagingCtx, {
					actionId: id,
					actor: "human:ops",
					evidenceRef: `approval:${id}`,
				});
			}
			const seen: string[] = [];
			const spy: DeployTargetAdapter = {
				applyStep: async (step) => {
					seen.push(
						`${step.actionId}:${step.manifestSha256}:${step.targetStore}`,
					);
					return target2.applyStep(step);
				},
				inspect: target2.inspect,
			};
			await expect(
				executeDeploy(f2.db, f2.stagingCtx, { actionId: aOld }, spy, {
					...f2.relayPolicy,
					rules: [],
				}),
			).rejects.toThrow();
			const execNew = await executeDeploy(
				f2.db,
				f2.stagingCtx,
				{ actionId: aNew },
				spy,
				f2.relayPolicy,
			);
			expect(execNew.ok).toBe(true);
			expect(seen).toEqual([`${aNew}:${m2.manifestSha256}:store:staging-new`]);
			await confirmDeploy(
				f2.db,
				f2.stagingCtx,
				{
					actionId: aNew,
					actor: "system:health",
					evidenceRef: "trace:health:aNew",
				},
				spy,
			);
			await expect(
				executeDeploy(
					f2.db,
					f2.stagingCtx,
					{ actionId: aNew },
					spy,
					f2.relayPolicy,
				),
			).rejects.toThrow(/terminal/i);
		} finally {
			f2.db.close();
		}

		// Kill after child dispatched must NOT mark parent deploy not-executed.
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
				artifactDir: v1.dir,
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
					inspect: fakeTarget().inspect,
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
			expect(
				s.getAction(f3.db, {
					runId: f3.stagingCtx.runId,
					threadId: f3.stagingCtx.threadId,
					actionId: aKill,
				})?.outcome,
			).not.toBe("not-executed");
		} finally {
			f3.db.close();
		}

		// Restart with applied child whose audit action is still pending finishes it cleanly.
		const f4 = setup();
		const target4 = fakeTarget();
		try {
			f4.grantEnv(f4.stagingCtx, "staging");
			const aRestart = "00000000-0000-4000-8000-000000000509";
			proposeDeploy(f4.db, f4.stagingCtx, {
				actionId: aRestart,
				environment: "staging",
				manifest: m1,
				targetStore: "store:staging",
				reason: "deploy",
				why: "restart finish child",
				actor: "agent:builder",
				migration: { steps: [{ stepId: "m-r1", downStepId: "d-r1" }] },
			});
			verifyDeploy(f4.db, f4.stagingCtx, {
				actionId: aRestart,
				actor: "system:verifier",
				artifactDir: v1.dir,
				evidenceRef: "trace:verify:restart",
			});
			authorizeDeploy(f4.db, f4.stagingCtx, {
				actionId: aRestart,
				actor: "human:ops",
				evidenceRef: "approval:restart",
			});
			let stepCount = 0;
			const flaky: DeployTargetAdapter = {
				applyStep: async (step) => {
					stepCount++;
					if (stepCount === 2) throw new Error("crash before bundle");
					return target4.applyStep(step);
				},
				inspect: target4.inspect,
			};
			const partial = await executeDeploy(
				f4.db,
				f4.stagingCtx,
				{ actionId: aRestart },
				flaky,
				f4.relayPolicy,
			);
			expect(partial.ok).toBe(false);
			// Simulate crash between outbox applied event and finishStepIfPending on step 1.
			const step1 = partial.outbox[0]!;
			f4.db.exec("DROP TRIGGER audit_no_delete");
			f4.db
				.query(
					"DELETE FROM audit WHERE action_id = ? AND outcome = 'completed'",
				)
				.run(step1.actionId);
			expect(
				s.getAction(f4.db, {
					runId: f4.stagingCtx.runId,
					threadId: f4.stagingCtx.threadId,
					actionId: step1.actionId,
				})?.outcome,
			).toBe("pending");
			const bundleIntent = partial.outbox[1]!;
			reconcileDeploy(f4.db, f4.stagingCtx, {
				actionId: aRestart,
				intentId: bundleIntent.intentId,
				attemptId: bundleIntent.attempts[0]!.attemptId,
				outcome: "not-applied",
				actor: "human:ops",
				evidenceRef: "trace:receipt:bundle-not-applied",
			});
			const resumed = await executeDeploy(
				f4.db,
				f4.stagingCtx,
				{ actionId: aRestart },
				target4,
				f4.relayPolicy,
			);
			expect(resumed.ok).toBe(true);
			expect(
				s.getAction(f4.db, {
					runId: f4.stagingCtx.runId,
					threadId: f4.stagingCtx.threadId,
					actionId: step1.actionId,
				})?.outcome,
			).toBe("completed");
		} finally {
			f4.db.close();
		}
	} finally {
		v1.cleanup();
		v2.cleanup();
	}
});

test("round-2 blockers: reserved bundle step, confirm-order hash, not-applied settlement under kill, target reservation, dispatch-time escalation, and bound rollback plan", async () => {
	const v1 = makeArtifact({ "app.js": "v1" });
	const v2 = makeArtifact({ "app.js": "v2" });
	try {
		const m1 = buildDeployManifest(v1.dir);
		const m2 = buildDeployManifest(v2.dir);

		// 1. Migration step named "bundle" must be rejected.
		const f1 = setup();
		try {
			expect(() =>
				proposeDeploy(f1.db, f1.stagingCtx, {
					actionId: "00000000-0000-4000-8000-000000000601",
					environment: "staging",
					manifest: m1,
					targetStore: "store:staging",
					reason: "deploy",
					why: "reserved bundle name",
					actor: "agent:builder",
					migration: { steps: [{ stepId: "up-b", downStepId: "bundle" }] },
				}),
			).toThrow(/reserved/i);
		} finally {
			f1.db.close();
		}

		// 2. deriveCurrentDeployHash orders by confirm event, not propose order.
		const f2 = setup();
		const target2 = fakeTarget();
		try {
			f2.grantEnv(f2.stagingCtx, "staging");
			const earlier = "00000000-0000-4000-8000-000000000602";
			const later = "00000000-0000-4000-8000-000000000603";
			for (const [id, m, dir, store] of [
				[earlier, m1, v1.dir, "store:stg-a"],
				[later, m2, v2.dir, "store:stg-b"],
			] as const) {
				proposeDeploy(f2.db, f2.stagingCtx, {
					actionId: id,
					environment: "staging",
					manifest: m,
					targetStore: store,
					reason: "deploy",
					why: `order ${id}`,
					actor: "agent:builder",
				});
				verifyDeploy(f2.db, f2.stagingCtx, {
					actionId: id,
					actor: "system:verifier",
					artifactDir: dir,
					evidenceRef: `trace:verify:${id}`,
				});
				authorizeDeploy(f2.db, f2.stagingCtx, {
					actionId: id,
					actor: "human:ops",
					evidenceRef: `approval:${id}`,
				});
				await executeDeploy(
					f2.db,
					f2.stagingCtx,
					{ actionId: id },
					target2,
					f2.relayPolicy,
				);
			}
			// Confirm later-proposed FIRST, then earlier-proposed SECOND -> earlier wins.
			await confirmDeploy(
				f2.db,
				f2.stagingCtx,
				{
					actionId: later,
					actor: "system:health",
					evidenceRef: "trace:health:later",
				},
				target2,
			);
			await confirmDeploy(
				f2.db,
				f2.stagingCtx,
				{
					actionId: earlier,
					actor: "system:health",
					evidenceRef: "trace:health:earlier",
				},
				target2,
			);
			expect(deriveCurrentDeployHash(f2.db, "staging")).toBe(m1.manifestSha256);
		} finally {
			f2.db.close();
		}

		// 3. Target reservation blocks interleaving two chains on the same (env, targetStore).
		const f3 = setup();
		const target3 = fakeTarget();
		try {
			f3.grantEnv(f3.stagingCtx, "staging");
			const c1 = "00000000-0000-4000-8000-000000000604";
			const c2 = "00000000-0000-4000-8000-000000000605";
			for (const [id, m, dir] of [
				[c1, m1, v1.dir],
				[c2, m2, v2.dir],
			] as const) {
				proposeDeploy(f3.db, f3.stagingCtx, {
					actionId: id,
					environment: "staging",
					manifest: m,
					targetStore: "store:shared",
					reason: "deploy",
					why: `reserve ${id}`,
					actor: "agent:builder",
				});
				verifyDeploy(f3.db, f3.stagingCtx, {
					actionId: id,
					actor: "system:verifier",
					artifactDir: dir,
					evidenceRef: `trace:verify:${id}`,
				});
				authorizeDeploy(f3.db, f3.stagingCtx, {
					actionId: id,
					actor: "human:ops",
					evidenceRef: `approval:${id}`,
				});
			}
			await executeDeploy(
				f3.db,
				f3.stagingCtx,
				{ actionId: c1 },
				target3,
				f3.relayPolicy,
			);
			await expect(
				executeDeploy(
					f3.db,
					f3.stagingCtx,
					{ actionId: c2 },
					target3,
					f3.relayPolicy,
				),
			).rejects.toThrow(/reserv|active/i);
		} finally {
			f3.db.close();
		}

		// 4. not-applied reconciliation + confirm under kill finishes child & unblocks kill-reset.
		const f4 = setup();
		const target4 = fakeTarget();
		try {
			f4.grantEnv(f4.stagingCtx, "staging");
			const kId = "00000000-0000-4000-8000-000000000606";
			proposeDeploy(f4.db, f4.stagingCtx, {
				actionId: kId,
				environment: "staging",
				manifest: m1,
				targetStore: "store:kill",
				reason: "deploy",
				why: "kill settle test",
				actor: "agent:builder",
			});
			verifyDeploy(f4.db, f4.stagingCtx, {
				actionId: kId,
				actor: "system:verifier",
				artifactDir: v1.dir,
				evidenceRef: "trace:verify:kId",
			});
			authorizeDeploy(f4.db, f4.stagingCtx, {
				actionId: kId,
				actor: "human:ops",
				evidenceRef: "approval:kId",
			});
			const res = await executeDeploy(
				f4.db,
				f4.stagingCtx,
				{ actionId: kId },
				{
					applyStep: async () => {
						throw new Error("timeout");
					},
					inspect: target4.inspect,
				},
				f4.relayPolicy,
			);
			s.engageKill(f4.db, {
				scope: `run:${f4.stagingCtx.runId}`,
				actor: "human:ops",
				reason: "halt",
				evidenceRef: "trace:kill:halt",
				synthetic: true,
			});
			const intent = res.outbox[0]!;
			reconcileDeploy(f4.db, f4.stagingCtx, {
				actionId: kId,
				intentId: intent.intentId,
				attemptId: intent.attempts[0]!.attemptId,
				outcome: "not-applied",
				actor: "human:ops",
				evidenceRef: "trace:receipt:not-applied",
			});
			const settled = await confirmDeploy(
				f4.db,
				f4.stagingCtx,
				{
					actionId: kId,
					actor: "human:ops",
					evidenceRef: "trace:health:killed-settle",
				},
				target4,
			);
			expect(settled.confirmed).toBe(false);
			expect(s.listOpenActions(f4.db, { runId: f4.stagingCtx.runId })).toEqual(
				[],
			);
			const plan = s.prepareKillReset(f4.db, {
				scope: `run:${f4.stagingCtx.runId}`,
			});
			expect(plan.blocked).toBe(false);
		} finally {
			f4.db.close();
		}

		// 5. Sibling rollback proposed BEFORE escalation cannot dispatch AFTER escalation.
		const f5 = setup();
		const target5 = fakeTarget();
		try {
			f5.grantEnv(f5.stagingCtx, "staging");
			const base = "00000000-0000-4000-8000-000000000607";
			const rbA = "00000000-0000-4000-8000-000000000608";
			const rbB = "00000000-0000-4000-8000-000000000609";
			proposeDeploy(f5.db, f5.stagingCtx, {
				actionId: base,
				environment: "staging",
				manifest: m1,
				targetStore: "store:sib",
				reason: "deploy",
				why: "base fail",
				actor: "agent:builder",
			});
			verifyDeploy(f5.db, f5.stagingCtx, {
				actionId: base,
				actor: "system:verifier",
				artifactDir: v1.dir,
				evidenceRef: "trace:verify:base",
			});
			authorizeDeploy(f5.db, f5.stagingCtx, {
				actionId: base,
				actor: "human:ops",
				evidenceRef: "approval:base",
			});
			await executeDeploy(
				f5.db,
				f5.stagingCtx,
				{ actionId: base },
				target5,
				f5.relayPolicy,
			);
			target5.setHealthy("store:sib", false);
			await confirmDeploy(
				f5.db,
				f5.stagingCtx,
				{
					actionId: base,
					actor: "system:health",
					evidenceRef: "trace:health:base-fail",
				},
				target5,
			);
			// Propose TWO sibling rollbacks before either fails.
			for (const id of [rbA, rbB]) {
				proposeDeploy(f5.db, f5.stagingCtx, {
					actionId: id,
					environment: "staging",
					manifest: m1,
					targetStore: "store:sib",
					reason: "rollback",
					linkedActionId: base,
					why: `sibling ${id}`,
					actor: "human:ops",
				});
				verifyDeploy(f5.db, f5.stagingCtx, {
					actionId: id,
					actor: "system:verifier",
					artifactDir: v1.dir,
					evidenceRef: `trace:verify:${id}`,
				});
				authorizeDeploy(f5.db, f5.stagingCtx, {
					actionId: id,
					actor: "human:ops",
					evidenceRef: `approval:${id}`,
				});
			}
			await executeDeploy(
				f5.db,
				f5.stagingCtx,
				{ actionId: rbA },
				target5,
				f5.relayPolicy,
			);
			await confirmDeploy(
				f5.db,
				f5.stagingCtx,
				{
					actionId: rbA,
					actor: "system:health",
					evidenceRef: "trace:health:rbA-fail",
				},
				target5,
			);
			await expect(
				executeDeploy(
					f5.db,
					f5.stagingCtx,
					{ actionId: rbB },
					target5,
					f5.relayPolicy,
				),
			).rejects.toThrow(/escalated/i);
		} finally {
			f5.db.close();
		}

		// 6. Rollback cannot invent unapplied migration down-steps not applied on linked failed chain.
		const f6 = setup();
		const target6 = fakeTarget();
		try {
			f6.grantEnv(f6.stagingCtx, "staging");
			const base2 = "00000000-0000-4000-8000-000000000610";
			proposeDeploy(f6.db, f6.stagingCtx, {
				actionId: base2,
				environment: "staging",
				manifest: m1,
				targetStore: "store:bind",
				reason: "deploy",
				why: "no mig",
				actor: "agent:builder",
			});
			verifyDeploy(f6.db, f6.stagingCtx, {
				actionId: base2,
				actor: "system:verifier",
				artifactDir: v1.dir,
				evidenceRef: "trace:verify:base2",
			});
			authorizeDeploy(f6.db, f6.stagingCtx, {
				actionId: base2,
				actor: "human:ops",
				evidenceRef: "approval:base2",
			});
			await executeDeploy(
				f6.db,
				f6.stagingCtx,
				{ actionId: base2 },
				target6,
				f6.relayPolicy,
			);
			target6.setHealthy("store:bind", false);
			await confirmDeploy(
				f6.db,
				f6.stagingCtx,
				{
					actionId: base2,
					actor: "system:health",
					evidenceRef: "trace:health:base2-fail",
				},
				target6,
			);
			expect(() =>
				proposeDeploy(f6.db, f6.stagingCtx, {
					actionId: "00000000-0000-4000-8000-000000000611",
					environment: "staging",
					manifest: m1,
					targetStore: "store:bind",
					reason: "rollback",
					linkedActionId: base2,
					why: "invented mig",
					actor: "human:ops",
					migration: { steps: [{ stepId: "up-x", downStepId: "down-x" }] },
				}),
			).toThrow(/rollback.*migration|applied/i);

			// Applied migration on failed chain is auto-derived for rollback (down-steps + bundle).
			const baseMig = "00000000-0000-4000-8000-000000000612";
			const rbAuto = "00000000-0000-4000-8000-000000000613";
			target6.setHealthy("store:bind-mig", true);
			proposeDeploy(f6.db, f6.stagingCtx, {
				actionId: baseMig,
				environment: "staging",
				manifest: m2,
				targetStore: "store:bind-mig",
				reason: "deploy",
				why: "mig fail",
				actor: "agent:builder",
				migration: { steps: [{ stepId: "up-m1", downStepId: "down-m1" }] },
			});
			verifyDeploy(f6.db, f6.stagingCtx, {
				actionId: baseMig,
				actor: "system:verifier",
				artifactDir: v2.dir,
				evidenceRef: "trace:verify:baseMig",
			});
			authorizeDeploy(f6.db, f6.stagingCtx, {
				actionId: baseMig,
				actor: "human:ops",
				evidenceRef: "approval:baseMig",
			});
			await executeDeploy(
				f6.db,
				f6.stagingCtx,
				{ actionId: baseMig },
				target6,
				f6.relayPolicy,
			);
			target6.setHealthy("store:bind-mig", false);
			await confirmDeploy(
				f6.db,
				f6.stagingCtx,
				{
					actionId: baseMig,
					actor: "system:health",
					evidenceRef: "trace:health:baseMig-fail",
				},
				target6,
			);
			target6.applied.length = 0;
			proposeDeploy(f6.db, f6.stagingCtx, {
				actionId: rbAuto,
				environment: "staging",
				manifest: m1,
				targetStore: "store:bind-mig",
				reason: "rollback",
				linkedActionId: baseMig,
				why: "auto-derived rollback",
				actor: "human:ops",
			});
			verifyDeploy(f6.db, f6.stagingCtx, {
				actionId: rbAuto,
				actor: "system:verifier",
				artifactDir: v1.dir,
				evidenceRef: "trace:verify:rbAuto",
			});
			authorizeDeploy(f6.db, f6.stagingCtx, {
				actionId: rbAuto,
				actor: "human:ops",
				evidenceRef: "approval:rbAuto",
			});
			await executeDeploy(
				f6.db,
				f6.stagingCtx,
				{ actionId: rbAuto },
				target6,
				f6.relayPolicy,
			);
			expect(target6.applied).toEqual([
				"store:bind-mig:staging:down:down-m1",
				"store:bind-mig:staging:up:bundle",
			]);
			expect(target6.state("store:bind-mig").schemaSteps).toEqual([]);
			expect(target6.state("store:bind-mig").manifestSha256).toBe(
				m1.manifestSha256,
			);
		} finally {
			f6.db.close();
		}
	} finally {
		v1.cleanup();
		v2.cleanup();
	}
});
