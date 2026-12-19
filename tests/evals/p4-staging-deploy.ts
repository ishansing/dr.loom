import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as s from "../../src/index.ts";

// Lab-gated Slice 2 staging E2E rehearsal for createSystemdDeployAdapter.
// Skips cleanly without LOOM_LAB_STAGING=1 + LOOM_LAB_STAGING_DIR +
// LOOM_LAB_STAGING_SERVICE + LOOM_LAB_STAGING_HEALTH_URL.

const required = [
	"LOOM_LAB_STAGING_DIR",
	"LOOM_LAB_STAGING_SERVICE",
	"LOOM_LAB_STAGING_HEALTH_URL",
] as const;

if (
	process.env.LOOM_LAB_STAGING !== "1" ||
	required.some((name) => !process.env[name])
) {
	console.log(
		JSON.stringify({
			skipped: true,
			reason:
				"set LOOM_LAB_STAGING=1 plus LOOM_LAB_STAGING_{DIR,SERVICE,HEALTH_URL}; no service restarted",
		}),
	);
	process.exit(0);
}

function assert(cond: unknown, msg: string): asserts cond {
	if (!cond) throw new Error(msg);
}

async function main() {
	const targetDir = process.env.LOOM_LAB_STAGING_DIR!;
	const serviceName = process.env.LOOM_LAB_STAGING_SERVICE!;
	const healthUrl = process.env.LOOM_LAB_STAGING_HEALTH_URL!;
	const port = new URL(healthUrl).port || "18080";
	const artifactRoot = mkdtempSync(join(tmpdir(), "loom-stage-artifacts-"));
	const v1Dir = join(artifactRoot, "v1");
	const v2Dir = join(artifactRoot, "v2");
	mkdirSync(join(v1Dir, "app"), { recursive: true });
	mkdirSync(join(v2Dir, "app"), { recursive: true });
	writeFileSync(
		join(v1Dir, "app", "server.js"),
		`const server = Bun.serve({ port: ${port}, hostname: "127.0.0.1", fetch: () => new Response("v1-ok") });\nprocess.on("SIGTERM", () => server.stop());\n`,
	);
	writeFileSync(
		join(v2Dir, "app", "server.js"),
		`const server = Bun.serve({ port: ${port}, hostname: "127.0.0.1", fetch: () => new Response("v2-fail", { status: 500 }) });\nprocess.on("SIGTERM", () => server.stop());\n`,
	);

	const db = s.openDb();
	try {
		s.initSchema(db);
		const now = Date.now();
		const m1 = s.buildDeployManifest(v1Dir);
		const m2 = s.buildDeployManifest(v2Dir);
		const dirs = new Map([
			[m1.manifestSha256, v1Dir],
			[m2.manifestSha256, v2Dir],
		]);
		const adapter = s.createSystemdDeployAdapter({
			targetStore: "store:vm-staging",
			targetDir,
			artifactRoot,
			serviceName,
			healthUrl,
			resolveArtifactDir: (hash) => {
				const dir = dirs.get(hash);
				if (!dir) throw new Error("Unknown artifact hash");
				return dir;
			},
		});
		const ctx: s.WriteContext = {
			runId: "p4-staging-systemd",
			threadId: "staging",
			workspace: "/fixture/vm-staging",
			owner: "supervisor",
			epoch: 1,
			nowMs: now,
		};
		s.acquireWorkspaceLease(db, {
			runId: ctx.runId,
			workspace: ctx.workspace,
			owner: ctx.owner,
			ttlMs: 120_000,
			nowMs: now,
		});
		s.initRun(
			db,
			{
				runId: ctx.runId,
				runbook: "fixture",
				goal: "P4 Slice 2 systemd staging deploy/rollback",
				scale: "small",
				frameworkCommit: "a".repeat(40),
				frameworkVersion: "2.1.0",
				frameworkLockSha256: "b".repeat(64),
			},
			ctx,
		);
		s.setBudgetLimit(db, { runId: ctx.runId, kind: "tool-calls", limit: 20 });
		s.createGrant(db, {
			grantId: "vm-staging-grant",
			runId: ctx.runId,
			threadId: ctx.threadId,
			tool: "deploy:staging",
			pattern: "*",
			expiresAt: now + 120_000,
			actor: "human:admin",
			evidenceRef: "approval:vm-staging-grant",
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
		const step = async (
			actionId: string,
			manifest: s.DeployManifest,
			artifactDir: string,
			reason: s.DeployReason,
			linkedActionId?: string,
		) => {
			s.proposeDeploy(db, ctx, {
				actionId,
				environment: "staging",
				manifest,
				targetStore: "store:vm-staging",
				reason,
				...(linkedActionId ? { linkedActionId } : {}),
				why: `vm staging ${reason}`,
				actor: "agent:builder",
			});
			s.verifyDeploy(db, ctx, {
				actionId,
				actor: "system:verifier",
				artifactDir,
				evidenceRef: `trace:verify:${actionId}`,
			});
			s.authorizeDeploy(db, ctx, {
				actionId,
				actor: "human:ops",
				evidenceRef: `approval:${actionId}`,
			});
			const exec = await s.executeDeploy(
				db,
				ctx,
				{ actionId },
				adapter,
				policy,
			);
			assert(exec.ok, `execute failed for ${reason}`);
			await new Promise((r) => setTimeout(r, 400));
			return s.confirmDeploy(
				db,
				ctx,
				{
					actionId,
					actor: "system:health",
					evidenceRef: `trace:health:${actionId}`,
				},
				adapter,
			);
		};
		const c1 = await step(
			"00000000-0000-4000-8000-000000002001",
			m1,
			v1Dir,
			"deploy",
		);
		assert(c1.confirmed, "v1 confirm must pass");
		const c2 = await step(
			"00000000-0000-4000-8000-000000002002",
			m2,
			v2Dir,
			"deploy",
		);
		assert(
			!c2.confirmed && c2.rollbackOpened,
			"unhealthy v2 must open rollback",
		);
		const rb = await step(
			"00000000-0000-4000-8000-000000002003",
			m1,
			v1Dir,
			"rollback",
			"00000000-0000-4000-8000-000000002002",
		);
		assert(
			rb.confirmed && rb.observedManifestSha256 === m1.manifestSha256,
			"rollback must restore healthy v1",
		);
		console.log(
			JSON.stringify({
				outcome: "p4-staging-systemd-verified",
				v1Sha: m1.manifestSha256.slice(0, 12),
				v2Sha: m2.manifestSha256.slice(0, 12),
				restored: true,
			}),
		);
	} finally {
		db.close();
		rmSync(artifactRoot, { recursive: true, force: true });
	}
}

await main();
