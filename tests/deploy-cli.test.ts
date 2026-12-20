import { expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as s from "../src/index.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

function runCli(args: string[]) {
	const child = Bun.spawnSync([process.execPath, cli, ...args], {
		stdout: "pipe",
		stderr: "pipe",
		env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: tmpdir() },
	});
	return {
		exitCode: child.exitCode ?? 1,
		stdout: child.stdout.toString(),
		stderr: child.stderr.toString(),
	};
}

function makeFixture() {
	const root = mkdtempSync(join(tmpdir(), "loom-deploy-cli-"));
	const dbPath = join(root, "loom.db");
	const targetDir = join(root, "target");
	const artifactRoot = join(root, "artifacts");
	const v1Dir = join(artifactRoot, "v1");
	mkdirSync(targetDir, { recursive: true });
	mkdirSync(join(v1Dir, "app"), { recursive: true });
	writeFileSync(join(v1Dir, "app", "index.js"), "export const v=1;\n");
	const db = s.openDb(dbPath);
	try {
		s.initSchema(db);
		const now = Date.now();
		s.acquireWorkspaceLease(db, {
			runId: "deploy-cli-run",
			workspace: "/fixture/deploy-cli",
			owner: "supervisor",
			ttlMs: 120_000,
			nowMs: now,
		});
		s.initRun(
			db,
			{
				runId: "deploy-cli-run",
				runbook: "fixture",
				goal: "loom deploy CLI test",
				scale: "small",
				frameworkCommit: "a".repeat(40),
				frameworkVersion: "2.1.0",
				frameworkLockSha256: "b".repeat(64),
			},
			{
				runId: "deploy-cli-run",
				threadId: "staging",
				workspace: "/fixture/deploy-cli",
				owner: "supervisor",
				epoch: 1,
				nowMs: now,
			},
		);
		s.setBudgetLimit(db, {
			runId: "deploy-cli-run",
			kind: "tool-calls",
			limit: 20,
		});
		s.createGrant(db, {
			grantId: "deploy-cli-grant",
			runId: "deploy-cli-run",
			threadId: "staging",
			tool: "deploy:staging",
			pattern: "*",
			expiresAt: now + 120_000,
			actor: "human:admin",
			evidenceRef: "approval:deploy-cli-grant",
		});
	} finally {
		db.close();
	}
	const ctxArgs = [
		"--db",
		dbPath,
		"--run",
		"deploy-cli-run",
		"--thread",
		"staging",
		"--workspace",
		"/fixture/deploy-cli",
		"--owner",
		"supervisor",
		"--epoch",
		"1",
	];
	return {
		root,
		dbPath,
		targetDir,
		artifactRoot,
		v1Dir,
		ctxArgs,
		cleanup: () => rmSync(root, { recursive: true, force: true }),
	};
}

test("loom deploy help, subcommand validation, and missing DB refusal", () => {
	const help = runCli(["help", "--json"]);
	expect(help.exitCode).toBe(0);
	expect(JSON.parse(help.stdout).commands).toContain("deploy");

	const badSub = runCli(["deploy", "bogus", "--json"]);
	expect(badSub.exitCode).toBe(1);
	expect(JSON.parse(badSub.stderr).ok).toBe(false);

	const missingDb = join(tmpdir(), `loom-missing-${Date.now()}.db`);
	const st = runCli([
		"deploy",
		"status",
		"--db",
		missingDb,
		"--env",
		"staging",
		"--json",
	]);
	expect(st.exitCode).toBe(1);
	expect(existsSync(missingDb)).toBe(false);
});

test("loom deploy drives propose -> verify -> authorize -> execute(unknown) -> reconcile -> confirm and status read-only", () => {
	const f = makeFixture();
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: () => new Response("ok"),
	});
	try {
		const actionId = "00000000-0000-4000-8000-000000004001";
		const url = `http://127.0.0.1:${server.port}/health`;
		const m1 = s.buildDeployManifest(f.v1Dir);

		// Propose.
		const proposed = runCli([
			"deploy",
			"propose",
			...f.ctxArgs,
			"--action",
			actionId,
			"--env",
			"staging",
			"--artifact-dir",
			f.v1Dir,
			"--target-store",
			"store:staging",
			"--reason",
			"deploy",
			"--why",
			"cli test deploy",
			"--actor",
			"agent:builder",
			"--json",
		]);
		expect(proposed.exitCode).toBe(0);
		expect(JSON.parse(proposed.stdout).manifestSha256).toBe(m1.manifestSha256);

		// Duplicate flag rejected.
		const dup = runCli([
			"deploy",
			"status",
			"--db",
			f.dbPath,
			"--env",
			"staging",
			"--env",
			"prod",
			"--json",
		]);
		expect(dup.exitCode).toBe(1);

		// Execute before verify/authorize fails.
		const unauthExec = runCli([
			"deploy",
			"execute",
			...f.ctxArgs,
			"--action",
			actionId,
			"--target-store",
			"store:staging",
			"--target-dir",
			f.targetDir,
			"--artifact-root",
			f.artifactRoot,
			"--artifact-dir",
			f.v1Dir,
			"--service",
			"loom-nonexistent-cli-unit.service",
			"--health-url",
			url,
			"--json",
		]);
		expect(unauthExec.exitCode).toBe(1);

		// Verify.
		const verified = runCli([
			"deploy",
			"verify",
			...f.ctxArgs,
			"--action",
			actionId,
			"--artifact-dir",
			f.v1Dir,
			"--actor",
			"system:verifier",
			"--evidence",
			"trace:verify:cli-4001",
			"--json",
		]);
		expect(verified.exitCode).toBe(0);

		// Non-human authorize refused.
		const badAuth = runCli([
			"deploy",
			"authorize",
			...f.ctxArgs,
			"--action",
			actionId,
			"--actor",
			"agent:builder",
			"--evidence",
			"approval:cli-4001",
			"--json",
		]);
		expect(badAuth.exitCode).toBe(1);

		// Human authorize.
		const authed = runCli([
			"deploy",
			"authorize",
			...f.ctxArgs,
			"--action",
			actionId,
			"--actor",
			"human:ops",
			"--evidence",
			"approval:cli-4001",
			"--json",
		]);
		expect(authed.exitCode).toBe(0);

		// Config refusals: https:// healthUrl and symlinked targetDir and wrong targetStore.
		const httpsRefused = runCli([
			"deploy",
			"execute",
			...f.ctxArgs,
			"--action",
			actionId,
			"--target-store",
			"store:staging",
			"--target-dir",
			f.targetDir,
			"--artifact-root",
			f.artifactRoot,
			"--artifact-dir",
			f.v1Dir,
			"--service",
			"loom-nonexistent-cli-unit.service",
			"--health-url",
			"https://127.0.0.1:9999/health",
			"--json",
		]);
		expect(httpsRefused.exitCode).toBe(1);

		const linkDir = join(f.root, "target-link");
		symlinkSync(f.targetDir, linkDir);
		const linkRefused = runCli([
			"deploy",
			"execute",
			...f.ctxArgs,
			"--action",
			actionId,
			"--target-store",
			"store:staging",
			"--target-dir",
			linkDir,
			"--artifact-root",
			f.artifactRoot,
			"--artifact-dir",
			f.v1Dir,
			"--service",
			"loom-nonexistent-cli-unit.service",
			"--health-url",
			url,
			"--json",
		]);
		expect(linkRefused.exitCode).toBe(1);

		const storeRefused = runCli([
			"deploy",
			"execute",
			...f.ctxArgs,
			"--action",
			actionId,
			"--target-store",
			"store:wrong",
			"--target-dir",
			f.targetDir,
			"--artifact-root",
			f.artifactRoot,
			"--artifact-dir",
			f.v1Dir,
			"--service",
			"loom-nonexistent-cli-unit.service",
			"--health-url",
			url,
			"--json",
		]);
		expect(storeRefused.exitCode).toBe(1);

		// Execute against nonexistent systemd unit with explicit numeric duration -> outcome unknown.
		const exec = runCli([
			"deploy",
			"execute",
			...f.ctxArgs,
			"--action",
			actionId,
			"--target-store",
			"store:staging",
			"--target-dir",
			f.targetDir,
			"--artifact-root",
			f.artifactRoot,
			"--artifact-dir",
			f.v1Dir,
			"--service",
			"loom-nonexistent-cli-unit.service",
			"--health-url",
			url,
			"--deadline-ms",
			"30000",
			"--json",
		]);
		expect(exec.exitCode).toBe(0);
		const execJson = JSON.parse(exec.stdout);
		expect(execJson.ok).toBe(false);
		expect(execJson.state).toBe("unknown");
		const intent = execJson.outbox[0];
		const attempt = intent.attempts.at(-1);

		// Confirm before reconcile fails.
		const earlyConfirm = runCli([
			"deploy",
			"confirm",
			...f.ctxArgs,
			"--action",
			actionId,
			"--target-store",
			"store:staging",
			"--target-dir",
			f.targetDir,
			"--artifact-root",
			f.artifactRoot,
			"--service",
			"loom-nonexistent-cli-unit.service",
			"--health-url",
			url,
			"--actor",
			"system:health",
			"--evidence",
			"trace:health:cli-4001",
			"--json",
		]);
		expect(earlyConfirm.exitCode).toBe(1);

		// Reconcile as human not-applied.
		const rec = runCli([
			"deploy",
			"reconcile",
			...f.ctxArgs,
			"--action",
			actionId,
			"--intent",
			intent.intentId,
			"--attempt",
			attempt.attemptId,
			"--outcome",
			"not-applied",
			"--actor",
			"human:ops",
			"--evidence",
			"trace:reconcile:cli-4001",
			"--json",
		]);
		expect(rec.exitCode).toBe(0);

		// Confirm now settles failure and opens rollback.
		const confirmed = runCli([
			"deploy",
			"confirm",
			...f.ctxArgs,
			"--action",
			actionId,
			"--target-store",
			"store:staging",
			"--target-dir",
			f.targetDir,
			"--artifact-root",
			f.artifactRoot,
			"--service",
			"loom-nonexistent-cli-unit.service",
			"--health-url",
			url,
			"--actor",
			"system:health",
			"--evidence",
			"trace:health:cli-4001",
			"--json",
		]);
		expect(confirmed.exitCode).toBe(0);
		const confirmedJson = JSON.parse(confirmed.stdout);
		expect(confirmedJson.confirmed).toBe(false);
		expect(confirmedJson.rollbackOpened).toBe(true);

		// Status read-only by --action and by --env.
		const stAction = runCli([
			"deploy",
			"status",
			"--db",
			f.dbPath,
			"--action",
			actionId,
			"--json",
		]);
		expect(stAction.exitCode).toBe(0);
		expect(JSON.parse(stAction.stdout).chain.manifestSha256).toBe(
			m1.manifestSha256,
		);

		const stEnv = runCli([
			"deploy",
			"status",
			"--db",
			f.dbPath,
			"--env",
			"staging",
			"--json",
		]);
		expect(stEnv.exitCode).toBe(0);
		expect(JSON.parse(stEnv.stdout).currentManifestSha256).toBeNull();
	} finally {
		server.stop(true);
		f.cleanup();
	}
}, 15_000);

test("loom deploy validates flags, rejects digest mismatch and missing chains, and formats plain output", () => {
	const f = makeFixture();
	const v2Dir = join(f.artifactRoot, "v2");
	mkdirSync(join(v2Dir, "app"), { recursive: true });
	writeFileSync(join(v2Dir, "app", "index.js"), "export const v=2;\n");
	try {
		const actionId = "00000000-0000-4000-8000-000000004101";

		// status requires --action and/or --env, and valid --env.
		expect(
			runCli(["deploy", "status", "--db", f.dbPath, "--json"]).exitCode,
		).toBe(1);
		expect(
			runCli(["deploy", "status", "--db", f.dbPath, "--env", "qa", "--json"])
				.exitCode,
		).toBe(1);
		expect(
			runCli([
				"deploy",
				"status",
				"--db",
				f.dbPath,
				"--action",
				actionId,
				"--json",
			]).exitCode,
		).toBe(1);

		// propose rejects invalid --env and --reason.
		expect(
			runCli([
				"deploy",
				"propose",
				...f.ctxArgs,
				"--action",
				actionId,
				"--env",
				"qa",
				"--artifact-dir",
				f.v1Dir,
				"--target-store",
				"store:staging",
				"--reason",
				"deploy",
				"--why",
				"bad env",
				"--actor",
				"agent:builder",
				"--json",
			]).exitCode,
		).toBe(1);
		expect(
			runCli([
				"deploy",
				"propose",
				...f.ctxArgs,
				"--action",
				actionId,
				"--env",
				"staging",
				"--artifact-dir",
				f.v1Dir,
				"--target-store",
				"store:staging",
				"--reason",
				"hotfix",
				"--why",
				"bad reason",
				"--actor",
				"agent:builder",
				"--json",
			]).exitCode,
		).toBe(1);

		// Plain (non-JSON) propose output and status summary work without leaking host paths.
		const plain = runCli([
			"deploy",
			"propose",
			...f.ctxArgs,
			"--action",
			actionId,
			"--env",
			"staging",
			"--artifact-dir",
			f.v1Dir,
			"--target-store",
			"store:staging",
			"--reason",
			"deploy",
			"--why",
			"plain summary",
			"--actor",
			"agent:builder",
		]);
		expect(plain.exitCode).toBe(0);
		expect(plain.stdout).toContain(`Deploy proposed ${actionId}: staging `);
		expect(plain.stdout).not.toContain(f.root);

		// execute rejects mismatched artifact digest and invalid --deadline-ms.
		const mismatch = runCli([
			"deploy",
			"execute",
			...f.ctxArgs,
			"--action",
			actionId,
			"--target-store",
			"store:staging",
			"--target-dir",
			f.targetDir,
			"--artifact-root",
			f.artifactRoot,
			"--artifact-dir",
			v2Dir,
			"--service",
			"loom-nonexistent-cli-unit.service",
			"--health-url",
			"http://127.0.0.1:9999/health",
			"--json",
		]);
		expect(mismatch.exitCode).toBe(1);
		expect(JSON.parse(mismatch.stderr).reason).toMatch(/digest/i);

		const badDeadline = runCli([
			"deploy",
			"execute",
			...f.ctxArgs,
			"--action",
			actionId,
			"--target-store",
			"store:staging",
			"--target-dir",
			f.targetDir,
			"--artifact-root",
			f.artifactRoot,
			"--artifact-dir",
			f.v1Dir,
			"--service",
			"loom-nonexistent-cli-unit.service",
			"--health-url",
			"http://127.0.0.1:9999/health",
			"--deadline-ms",
			"not-a-number",
			"--json",
		]);
		expect(badDeadline.exitCode).toBe(1);

		// reconcile rejects invalid --outcome and missing --evidence.
		expect(
			runCli([
				"deploy",
				"reconcile",
				...f.ctxArgs,
				"--action",
				actionId,
				"--intent",
				"00000000-0000-4000-8000-000000004199",
				"--attempt",
				"00000000-0000-4000-8000-000000004198",
				"--outcome",
				"maybe",
				"--actor",
				"human:ops",
				"--evidence",
				"trace:rec:4101",
				"--json",
			]).exitCode,
		).toBe(1);
		expect(
			runCli([
				"deploy",
				"authorize",
				...f.ctxArgs,
				"--action",
				actionId,
				"--actor",
				"human:ops",
				"--json",
			]).exitCode,
		).toBe(1);

		// confirm rejects wrong target store without exposing host paths.
		const badStore = runCli([
			"deploy",
			"confirm",
			...f.ctxArgs,
			"--action",
			actionId,
			"--target-store",
			"store:wrong",
			"--target-dir",
			f.targetDir,
			"--artifact-root",
			f.artifactRoot,
			"--service",
			"loom-nonexistent-cli-unit.service",
			"--health-url",
			"http://127.0.0.1:9999/health",
			"--actor",
			"system:health",
			"--evidence",
			"trace:health:4101",
			"--json",
		]);
		expect(badStore.exitCode).toBe(1);
		expect(badStore.stderr).not.toContain(f.root);
	} finally {
		f.cleanup();
	}
}, 15_000);
