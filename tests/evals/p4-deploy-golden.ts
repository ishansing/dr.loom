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
		const target: s.DeployTargetAdapter = {
			applyStep: async (step) => ({
				outcome: "applied",
				receiptRef: `trace:receipt:${step.stepId}`,
			}),
		};
		const m1 = s.buildDeployManifest(v1.dir);
		const m2 = s.buildDeployManifest(v2.dir);
		const runFull = async (
			ctx: s.WriteContext,
			args: Parameters<typeof s.proposeDeploy>[2],
			healthy: boolean,
			approver: string,
		) => {
			s.proposeDeploy(db, ctx, args);
			s.verifyDeploy(db, ctx, {
				actionId: args.actionId,
				actor: "system:verifier",
				verifiedManifestSha256: args.manifest.manifestSha256,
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
				target,
				policy,
			);
			assert(exec.ok, "execute failed");
			return s.confirmDeploy(db, ctx, {
				actionId: args.actionId,
				actor: "system:health",
				healthy,
				observedManifestSha256: args.manifest.manifestSha256,
				evidenceRef: `trace:health:${args.actionId}`,
			});
		};

		const stgV1 = "00000000-0000-4000-8000-000000001001";
		const prodV1 = "00000000-0000-4000-8000-000000001002";
		const stgV2 = "00000000-0000-4000-8000-000000001003";
		const stgRb = "00000000-0000-4000-8000-000000001004";

		assert(
			(
				await runFull(
					stagingCtx,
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
		const failed = await runFull(
			stagingCtx,
			{
				actionId: stgV2,
				environment: "staging",
				manifest: m2,
				targetStore: "store:staging",
				reason: "deploy",
				why: "golden failing v2",
				actor: "agent:builder",
			},
			false,
			"human:ops",
		);
		assert(
			!failed.confirmed &&
				failed.rollbackOpened &&
				failed.defaultRollbackTarget === m1.manifestSha256,
			"failed confirm must open rollback targeting m1",
		);
		const escalated = await runFull(
			stagingCtx,
			{
				actionId: stgRb,
				environment: "staging",
				manifest: m1,
				targetStore: "store:staging",
				reason: "rollback",
				linkedActionId: stgV2,
				why: "golden rollback",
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
