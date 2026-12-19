import { expect, test } from "bun:test";
import {
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readlinkSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSystemdDeployAdapter } from "../src/deploy-systemd.ts";
import * as s from "../src/index.ts";

function makeDir(prefix: string, files: Record<string, string> = {}) {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	for (const [rel, body] of Object.entries(files)) {
		const full = join(dir, rel);
		mkdirSync(join(full, ".."), { recursive: true });
		writeFileSync(full, body, { mode: 0o640 });
	}
	return dir;
}

function makeFixture() {
	const targetDir = makeDir("loom-sysd-target-");
	const v1Dir = makeDir("loom-sysd-v1-", {
		"app/index.js": "export const v=1;",
	});
	const v2Dir = makeDir("loom-sysd-v2-", {
		"app/index.js": "export const v=2;",
	});
	const badDir = makeDir("loom-sysd-bad-", { "app/index.js": "evil" });
	const calls: string[] = [];
	const state = {
		restartExit: 0,
		active: true,
		healthy: true,
	};
	const runCommand = (argv: string[]) => {
		calls.push(argv.join(" "));
		if (argv.includes("restart")) return state.restartExit;
		if (argv.includes("is-active")) return state.active ? 0 : 3;
		return 1;
	};
	const probe = async () => state.healthy;
	const cleanup = () => {
		for (const d of [targetDir, v1Dir, v2Dir, badDir])
			rmSync(d, { recursive: true, force: true });
	};
	return {
		targetDir,
		v1Dir,
		v2Dir,
		badDir,
		calls,
		state,
		runCommand,
		probe,
		cleanup,
	};
}

test("systemd adapter validates config boundaries (serviceName, healthUrl, targetDir symlink)", () => {
	const f = makeFixture();
	try {
		expect(() =>
			createSystemdDeployAdapter({
				targetStore: "store:staging",
				targetDir: f.targetDir,
				serviceName: "loom;rm -rf /",
				resolveArtifactDir: () => f.v1Dir,
			}),
		).toThrow(/service/i);
		expect(() =>
			createSystemdDeployAdapter({
				targetStore: "store:staging",
				targetDir: f.targetDir,
				serviceName: "loom-staging.service",
				healthUrl: "http://example.com/health",
				resolveArtifactDir: () => f.v1Dir,
			}),
		).toThrow(/loopback/i);
		const linkPath = `${f.targetDir}-link`;
		symlinkSync(f.targetDir, linkPath);
		try {
			expect(() =>
				createSystemdDeployAdapter({
					targetStore: "store:staging",
					targetDir: linkPath,
					serviceName: "loom-staging.service",
					resolveArtifactDir: () => f.v1Dir,
				}),
			).toThrow(/symlink/i);
		} finally {
			rmSync(linkPath, { force: true });
		}
	} finally {
		f.cleanup();
	}
});

test("systemd adapter stages immutably, swaps atomically, rejects tamper/store mismatch, and reports unknown on restart failure", async () => {
	const f = makeFixture();
	try {
		const m1 = s.buildDeployManifest(f.v1Dir);
		const adapter = createSystemdDeployAdapter({
			targetStore: "store:staging",
			targetDir: f.targetDir,
			serviceName: "loom-staging.service",
			healthUrl: "http://127.0.0.1:9999/health",
			resolveArtifactDir: () => f.v1Dir,
			runCommand: f.runCommand,
			probe: f.probe,
		});

		// Wrong targetStore rejected.
		await expect(
			adapter.applyStep({
				environment: "staging",
				direction: "up",
				stepId: "bundle",
				manifestSha256: m1.manifestSha256,
				targetStore: "store:prod",
				actionId: "00000000-0000-4000-8000-000000000701",
				intentId: "00000000-0000-4000-8000-000000000702",
				attemptId: "00000000-0000-4000-8000-000000000703",
			}),
		).rejects.toThrow(/store/i);

		// Non-bundle migration step rejected explicitly.
		await expect(
			adapter.applyStep({
				environment: "staging",
				direction: "up",
				stepId: "sql-up-1",
				manifestSha256: m1.manifestSha256,
				targetStore: "store:staging",
				actionId: "00000000-0000-4000-8000-000000000701",
				intentId: "00000000-0000-4000-8000-000000000702",
				attemptId: "00000000-0000-4000-8000-000000000703",
			}),
		).rejects.toThrow(/bundle/i);

		// Valid apply stages releases/<sha>, swaps current symlink, restarts service.
		const res = await adapter.applyStep({
			environment: "staging",
			direction: "up",
			stepId: "bundle",
			manifestSha256: m1.manifestSha256,
			targetStore: "store:staging",
			actionId: "00000000-0000-4000-8000-000000000701",
			intentId: "00000000-0000-4000-8000-000000000702",
			attemptId: "00000000-0000-4000-8000-000000000703",
		});
		expect(res.outcome).toBe("applied");
		expect(res.receiptRef).toMatch(
			new RegExp(
				`^trace:systemd:loom-staging\\.service:${m1.manifestSha256.slice(0, 12)}$`,
			),
		);
		const currentLink = join(f.targetDir, "current");
		expect(lstatSync(currentLink).isSymbolicLink()).toBe(true);
		expect(readlinkSync(currentLink)).toBe(
			join(f.targetDir, "releases", m1.manifestSha256),
		);
		expect(f.calls).toContain("systemctl --user restart loom-staging.service");

		// Live inspect re-hashes current release.
		expect(await adapter.inspect("store:staging")).toEqual({
			healthy: true,
			manifestSha256: m1.manifestSha256,
		});
		f.state.active = false;
		expect((await adapter.inspect("store:staging")).healthy).toBe(false);
		f.state.active = true;
		f.state.healthy = false;
		expect((await adapter.inspect("store:staging")).healthy).toBe(false);
		f.state.healthy = true;

		// Restart failure reports outcome "unknown", never "applied".
		f.state.restartExit = 1;
		const unknown = await adapter.applyStep({
			environment: "staging",
			direction: "up",
			stepId: "bundle",
			manifestSha256: m1.manifestSha256,
			targetStore: "store:staging",
			actionId: "00000000-0000-4000-8000-000000000701",
			intentId: "00000000-0000-4000-8000-000000000702",
			attemptId: "00000000-0000-4000-8000-000000000704",
		});
		expect(unknown.outcome).toBe("unknown");
		f.state.restartExit = 0;

		// Tampered existing release directory fails closed.
		writeFileSync(
			join(f.targetDir, "releases", m1.manifestSha256, "app/index.js"),
			"TAMPERED",
		);
		await expect(adapter.inspect("store:staging")).rejects.toThrow();
		await expect(
			adapter.applyStep({
				environment: "staging",
				direction: "up",
				stepId: "bundle",
				manifestSha256: m1.manifestSha256,
				targetStore: "store:staging",
				actionId: "00000000-0000-4000-8000-000000000701",
				intentId: "00000000-0000-4000-8000-000000000702",
				attemptId: "00000000-0000-4000-8000-000000000705",
			}),
		).rejects.toThrow(/mismatch|tamper|conflict/i);

		// Escaped symlink returns manifestSha256: null, healthy: false.
		rmSync(currentLink, { force: true });
		symlinkSync(f.badDir, currentLink);
		expect(await adapter.inspect("store:staging")).toEqual({
			healthy: false,
			manifestSha256: null,
		});
	} finally {
		f.cleanup();
	}
});

test("systemd adapter executes full R-19 deploy -> failing v2 -> rollback restoring live v1", async () => {
	const f = makeFixture();
	const db = s.openDb();
	try {
		s.initSchema(db);
		const now = Date.now();
		const m1 = s.buildDeployManifest(f.v1Dir);
		const m2 = s.buildDeployManifest(f.v2Dir);
		const dirs = new Map([
			[m1.manifestSha256, f.v1Dir],
			[m2.manifestSha256, f.v2Dir],
		]);
		const adapter = createSystemdDeployAdapter({
			targetStore: "store:staging",
			targetDir: f.targetDir,
			serviceName: "loom-staging.service",
			healthUrl: "http://127.0.0.1:9999/health",
			resolveArtifactDir: (hash) => {
				const dir = dirs.get(hash);
				if (!dir) throw new Error("Unknown artifact hash");
				return dir;
			},
			runCommand: f.runCommand,
			probe: f.probe,
		});
		const ctx: s.WriteContext = {
			runId: "sysd-run",
			threadId: "staging",
			workspace: "/fixture/sysd-staging",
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
				goal: "Systemd staging adapter E2E",
				scale: "small",
				frameworkCommit: "a".repeat(40),
				frameworkVersion: "2.1.0",
				frameworkLockSha256: "b".repeat(64),
			},
			ctx,
		);
		s.setBudgetLimit(db, { runId: ctx.runId, kind: "tool-calls", limit: 20 });
		s.createGrant(db, {
			grantId: "sysd-grant",
			runId: ctx.runId,
			threadId: ctx.threadId,
			tool: "deploy:staging",
			pattern: "*",
			expiresAt: now + 120_000,
			actor: "human:admin",
			evidenceRef: "approval:sysd-grant",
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
		const run = async (
			actionId: string,
			manifest: s.DeployManifest,
			artifactDir: string,
			reason: s.DeployReason,
			healthyAfter: boolean,
			linkedActionId?: string,
		) => {
			s.proposeDeploy(db, ctx, {
				actionId,
				environment: "staging",
				manifest,
				targetStore: "store:staging",
				reason,
				...(linkedActionId ? { linkedActionId } : {}),
				why: `sysd ${reason}`,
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
			expect(exec.ok).toBe(true);
			f.state.healthy = healthyAfter;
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
		const c1 = await run(
			"00000000-0000-4000-8000-000000000801",
			m1,
			f.v1Dir,
			"deploy",
			true,
		);
		expect(c1.confirmed).toBe(true);
		const c2 = await run(
			"00000000-0000-4000-8000-000000000802",
			m2,
			f.v2Dir,
			"deploy",
			false,
		);
		expect(c2.rollbackOpened).toBe(true);
		expect(c2.defaultRollbackTarget).toBe(m1.manifestSha256);
		const rb = await run(
			"00000000-0000-4000-8000-000000000803",
			m1,
			f.v1Dir,
			"rollback",
			true,
			"00000000-0000-4000-8000-000000000802",
		);
		expect(rb.confirmed).toBe(true);
		expect(rb.observedManifestSha256).toBe(m1.manifestSha256);
		expect(s.deriveCurrentDeployHash(db, "staging")).toBe(m1.manifestSha256);
		expect(readlinkSync(join(f.targetDir, "current"))).toBe(
			join(f.targetDir, "releases", m1.manifestSha256),
		);
	} finally {
		db.close();
		f.cleanup();
	}
});

test("systemd adapter covers default probe, default command, and remaining edge validations", async () => {
	const f = makeFixture();
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: () => new Response("ok"),
	});
	try {
		const m1 = s.buildDeployManifest(f.v1Dir);
		const url = `http://127.0.0.1:${server.port}/health`;
		expect(() =>
			createSystemdDeployAdapter({
				targetStore: "  ",
				targetDir: f.targetDir,
				serviceName: "loom-staging.service",
				resolveArtifactDir: () => f.v1Dir,
			}),
		).toThrow(/targetStore/);
		expect(() =>
			createSystemdDeployAdapter({
				targetStore: "store:staging",
				targetDir: "relative/dir",
				serviceName: "loom-staging.service",
				resolveArtifactDir: () => f.v1Dir,
			}),
		).toThrow(/absolute/);
		expect(() =>
			createSystemdDeployAdapter({
				targetStore: "store:staging",
				targetDir: f.targetDir,
				serviceName: "loom-staging.service",
				healthUrl: "not-a-url",
				resolveArtifactDir: () => f.v1Dir,
			}),
		).toThrow(/health URL/i);
		const parentLink = `${f.targetDir}-plink`;
		symlinkSync(f.targetDir, parentLink);
		try {
			const nested = join(parentLink, "sub");
			mkdirSync(nested, { recursive: true });
			expect(() =>
				createSystemdDeployAdapter({
					targetStore: "store:staging",
					targetDir: nested,
					serviceName: "loom-staging.service",
					resolveArtifactDir: () => f.v1Dir,
				}),
			).toThrow(/symlink/);
		} finally {
			rmSync(parentLink, { force: true });
		}

		// Default probe + default runCommand (nonexistent unit -> inactive -> healthy: false).
		const liveAdapter = createSystemdDeployAdapter({
			targetStore: "store:staging",
			targetDir: f.targetDir,
			serviceName: "loom-nonexistent-unit-check.service",
			healthUrl: url,
			resolveArtifactDir: () => f.badDir,
			healthTimeoutMs: 500,
		});
		// Missing current symlink.
		expect(await liveAdapter.inspect("store:staging")).toEqual({
			healthy: false,
			manifestSha256: null,
		});
		// Source digest mismatch rejected before staging.
		await expect(
			liveAdapter.applyStep({
				environment: "staging",
				direction: "up",
				stepId: "bundle",
				manifestSha256: m1.manifestSha256,
				targetStore: "store:staging",
				actionId: "00000000-0000-4000-8000-000000000901",
				intentId: "00000000-0000-4000-8000-000000000902",
				attemptId: "00000000-0000-4000-8000-000000000903",
			}),
		).rejects.toThrow(/digest mismatch/i);
		// Non-symlink current path.
		const currentLink = join(f.targetDir, "current");
		writeFileSync(currentLink, "not-a-link");
		expect(await liveAdapter.inspect("store:staging")).toEqual({
			healthy: false,
			manifestSha256: null,
		});
		rmSync(currentLink, { force: true });
		// Symlink inside releases/ with non-64-hex leaf name.
		const badLeaf = join(f.targetDir, "releases", "not-a-hash");
		mkdirSync(badLeaf, { recursive: true });
		symlinkSync(badLeaf, currentLink);
		expect(await liveAdapter.inspect("store:staging")).toEqual({
			healthy: false,
			manifestSha256: null,
		});
		rmSync(currentLink, { force: true });
		// Valid release exercises default runCommand + defaultProbe (healthy: false since unit inactive).
		const okAdapter = createSystemdDeployAdapter({
			targetStore: "store:staging",
			targetDir: f.targetDir,
			serviceName: "loom-nonexistent-unit-check.service",
			healthUrl: url,
			resolveArtifactDir: () => f.v1Dir,
			healthTimeoutMs: 500,
		});
		const unk = await okAdapter.applyStep({
			environment: "staging",
			direction: "up",
			stepId: "bundle",
			manifestSha256: m1.manifestSha256,
			targetStore: "store:staging",
			actionId: "00000000-0000-4000-8000-000000000901",
			intentId: "00000000-0000-4000-8000-000000000902",
			attemptId: "00000000-0000-4000-8000-000000000904",
		});
		expect(unk.outcome).toBe("unknown");
		const insp = await okAdapter.inspect("store:staging");
		expect(insp.manifestSha256).toBe(m1.manifestSha256);
		expect(insp.healthy).toBe(false);
		// Closed port exercises defaultProbe catch -> false.
		server.stop(true);
		const activeStub = createSystemdDeployAdapter({
			targetStore: "store:staging",
			targetDir: f.targetDir,
			serviceName: "loom-staging.service",
			healthUrl: url,
			resolveArtifactDir: () => f.v1Dir,
			runCommand: () => 0,
			healthTimeoutMs: 500,
		});
		expect((await activeStub.inspect("store:staging")).healthy).toBe(false);
	} finally {
		server.stop(true);
		f.cleanup();
	}
});
