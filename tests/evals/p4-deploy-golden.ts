import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as s from "../../src/index.ts";

function makeBundle(content: string) {
	const dir = mkdtempSync(join(tmpdir(), "loom-deploy-golden-"));
	mkdirSync(join(dir, "app"), { recursive: true });
	writeFileSync(join(dir, "app", "index.js"), content, { mode: 0o640 });
	return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function assert(cond: unknown, msg: string): asserts cond {
	if (!cond) throw new Error(msg);
}

interface StoreState {
	manifestSha256: string | null;
	healthy: boolean;
	schemaSteps: string[];
}

function createStatefulTarget() {
	const stores = new Map<string, StoreState>();
	const get = (store: string): StoreState => {
		let state = stores.get(store);
		if (!state) {
			state = { manifestSha256: null, healthy: true, schemaSteps: [] };
			stores.set(store, state);
		}
		return state;
	};
	const adapter: s.DeployTargetAdapter = {
		applyStep: async (step) => {
			const state = get(step.targetStore);
			if (step.stepId === "bundle") {
				state.manifestSha256 = step.manifestSha256;
			} else if (step.direction === "up") {
				state.schemaSteps.push(step.stepId);
			} else {
				state.schemaSteps.pop();
			}
			return {
				outcome: "applied",
				receiptRef: `trace:receipt:${step.targetStore}:${step.stepId}`,
			};
		},
		inspect: async (targetStore) => {
			const state = get(targetStore);
			return {
				healthy: state.healthy,
				manifestSha256: state.manifestSha256,
				schemaSteps: [...state.schemaSteps],
			};
		},
	};
	return {
		adapter,
		setHealthy: (store: string, healthy: boolean) => {
			get(store).healthy = healthy;
		},
		state: (store: string) => get(store),
	};
}

async function main() {
	const v1 = makeBundle("export const version = 1;\n");
	const v2 = makeBundle("export const version = 2;\n");
	const db = s.openDb();
	try {
		s.initSchema(db);
		const now = Date.now();
		const stagingCtx: s.WriteContext = {
			runId: "p4-deploy-golden",
			threadId: "staging",
			workspace: "/fixture/golden-staging",
			owner: "supervisor",
			epoch: 1,
			nowMs: now,
		};
		const prodCtx: s.WriteContext = {
			runId: "p4-deploy-golden",
			threadId: "prod",
			workspace: "/fixture/golden-prod",
			owner: "supervisor",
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
				goal: "P4 synthetic deploy golden",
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
		const policy: s.RelayPolicy = {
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
		for (const [ctx, env] of [
			[stagingCtx, "staging"],
			[prodCtx, "prod"],
		] as const) {
			s.createGrant(db, {
				grantId: `golden-${env}`,
				runId: ctx.runId,
				threadId: ctx.threadId,
				tool: `deploy:${env}`,
				pattern: "*",
				expiresAt: now + 120_000,
				actor: "human:admin",
				evidenceRef: `approval:golden-${env}`,
			});
		}
		const target = createStatefulTarget();
		const m1 = s.buildDeployManifest(v1.dir);
		const m2 = s.buildDeployManifest(v2.dir);
		const runFull = async (
			ctx: s.WriteContext,
			artifactDir: string,
			args: Parameters<typeof s.proposeDeploy>[2],
			targetHealthyAfterApply: boolean,
			approver: string,
		) => {
			s.proposeDeploy(db, ctx, args);
			s.verifyDeploy(db, ctx, {
				actionId: args.actionId,
				actor: "system:verifier",
				artifactDir,
				evidenceRef: `trace:verify:${args.actionId}`,
			});
			s.authorizeDeploy(db, ctx, {
				actionId: args.actionId,
				actor: approver,
				evidenceRef: `approval:${args.actionId}`,
			});
			const exec = await s.executeDeploy(
				db,
				ctx,
				{ actionId: args.actionId },
				target.adapter,
				policy,
			);
			assert(exec.ok, "execute failed");
			target.setHealthy(args.targetStore, targetHealthyAfterApply);
			return s.confirmDeploy(
				db,
				ctx,
				{
					actionId: args.actionId,
					actor: "system:health",
					evidenceRef: `trace:health:${args.actionId}`,
				},
				target.adapter,
			);
		};

		const stgV1 = "00000000-0000-4000-8000-000000001001";
		const prodV1 = "00000000-0000-4000-8000-000000001002";
		const stgV2 = "00000000-0000-4000-8000-000000001003";
		const stgRbOk = "00000000-0000-4000-8000-000000001004";
		const stgV2b = "00000000-0000-4000-8000-000000001005";
		const stgRbFail = "00000000-0000-4000-8000-000000001006";

		assert(
			(
				await runFull(
					stagingCtx,
					v1.dir,
					{
						actionId: stgV1,
						environment: "staging",
						manifest: m1,
						targetStore: "store:staging",
						reason: "deploy",
						why: "golden staging v1",
						actor: "agent:builder",
					},
					true,
					"human:ops",
				)
			).confirmed,
			"staging v1 confirm",
		);
		assert(
			(
				await runFull(
					prodCtx,
					v1.dir,
					{
						actionId: prodV1,
						environment: "prod",
						manifest: m1,
						targetStore: "store:prod",
						reason: "promote",
						linkedActionId: stgV1,
						why: "golden promote v1",
						actor: "human:alice",
					},
					true,
					"human:bob",
				)
			).confirmed,
			"prod v1 promote",
		);
		// v2 deploys with migration and fails live health probe -> opens rollback.
		const failed = await runFull(
			stagingCtx,
			v2.dir,
			{
				actionId: stgV2,
				environment: "staging",
				manifest: m2,
				targetStore: "store:staging",
				reason: "deploy",
				why: "golden failing v2",
				actor: "agent:builder",
				migration: { steps: [{ stepId: "mig-v2", downStepId: "down-v2" }] },
			},
			false,
			"human:ops",
		);
		assert(
			!failed.confirmed &&
				failed.rollbackOpened &&
				failed.observedManifestSha256 === m2.manifestSha256 &&
				failed.defaultRollbackTarget === m1.manifestSha256,
			"failed confirm must observe m2 and open rollback targeting m1",
		);
		// Successful rollback restores BOTH schema and prior v1 bundle.
		const rbOk = await runFull(
			stagingCtx,
			v1.dir,
			{
				actionId: stgRbOk,
				environment: "staging",
				manifest: m1,
				targetStore: "store:staging",
				reason: "rollback",
				linkedActionId: stgV2,
				why: "restore confirmed v1 and revert schema",
				actor: "human:ops",
				migration: { steps: [{ stepId: "mig-v2", downStepId: "down-v2" }] },
			},
			true,
			"human:ops",
		);
		assert(
			rbOk.confirmed &&
				rbOk.observedManifestSha256 === m1.manifestSha256 &&
				target.state("store:staging").manifestSha256 === m1.manifestSha256 &&
				target.state("store:staging").schemaSteps.length === 0,
			"successful rollback must restore prior bundle and schema",
		);
		// Second incident: failed deploy + failed rollback -> escalates to needs-human.
		const failed2 = await runFull(
			stagingCtx,
			v2.dir,
			{
				actionId: stgV2b,
				environment: "staging",
				manifest: m2,
				targetStore: "store:staging",
				reason: "deploy",
				why: "golden failing v2b",
				actor: "agent:builder",
			},
			false,
			"human:ops",
		);
		assert(failed2.rollbackOpened, "second failure opens rollback");
		const escalated = await runFull(
			stagingCtx,
			v1.dir,
			{
				actionId: stgRbFail,
				environment: "staging",
				manifest: m1,
				targetStore: "store:staging",
				reason: "rollback",
				linkedActionId: stgV2b,
				why: "golden failing rollback",
				actor: "human:ops",
			},
			false,
			"human:ops",
		);
		assert(escalated.escalated && !escalated.rollbackOpened, "must escalate");
		assert(
			s.listOpenActions(db, { runId: stagingCtx.runId }).length === 0,
			"no open actions",
		);
		console.log(
			JSON.stringify({
				outcome: "p4-deploy-verified",
				stagingHash: s.deriveCurrentDeployHash(db, "staging")?.slice(0, 12),
				prodHash: s.deriveCurrentDeployHash(db, "prod")?.slice(0, 12),
				restoredSchemaSteps: target.state("store:staging").schemaSteps.length,
				escalated: true,
			}),
		);
	} finally {
		db.close();
		v1.cleanup();
		v2.cleanup();
	}
}

await main();
