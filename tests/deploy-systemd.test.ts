import { expect, spyOn, test } from "bun:test";
import * as nodeFs from "node:fs";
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
	const artifactRoot = makeDir("loom-sysd-artifacts-");
	const v1Dir = makeDir("loom-sysd-v1-", {
		"app/index.js": "export const v=1;",
	});
	const v2Dir = makeDir("loom-sysd-v2-", {
		"app/index.js": "export const v=2;",
	});
	const badDir = makeDir("loom-sysd-bad-", { "app/index.js": "evil" });
	const writeInRoot = (name: string, files: Record<string, string>) => {
		const dir = join(artifactRoot, name);
		mkdirSync(dir, { recursive: true });
		for (const [rel, body] of Object.entries(files)) {
			const full = join(dir, rel);
			mkdirSync(join(full, ".."), { recursive: true });
			writeFileSync(full, body, { mode: 0o640 });
		}
		return dir;
	};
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
		for (const d of [targetDir, artifactRoot, v1Dir, v2Dir, badDir])
			rmSync(d, { recursive: true, force: true });
	};
	return {
		targetDir,
		artifactRoot,
		v1Dir: writeInRoot("v1", { "app/index.js": "export const v=1;" }),
		v2Dir: writeInRoot("v2", { "app/index.js": "export const v=2;" }),
		outsideDir: v1Dir,
		badDir: writeInRoot("bad", { "app/index.js": "evil" }),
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
				artifactRoot: f.artifactRoot,
				serviceName: "loom;rm -rf /",
				healthUrl: "http://127.0.0.1:9999/health",
				resolveArtifactDir: () => f.v1Dir,
			}),
		).toThrow(/service/i);
		expect(() =>
			createSystemdDeployAdapter({
				targetStore: "store:staging",
				targetDir: f.targetDir,
				artifactRoot: f.artifactRoot,
				serviceName: "loom-staging.service",
				healthUrl: "http://example.com/health",
				resolveArtifactDir: () => f.v1Dir,
			}),
		).toThrow(/loopback/i);
		expect(() =>
			createSystemdDeployAdapter({
				targetStore: "store:staging",
				targetDir: f.targetDir,
				artifactRoot: f.artifactRoot,
				serviceName: "loom-staging.service",
				healthUrl: "https://127.0.0.1:9999/health",
				resolveArtifactDir: () => f.v1Dir,
			}),
		).toThrow(/http/i);
		const linkPath = `${f.targetDir}-link`;
		symlinkSync(f.targetDir, linkPath);
		try {
			expect(() =>
				createSystemdDeployAdapter({
					targetStore: "store:staging",
					targetDir: linkPath,
					artifactRoot: f.artifactRoot,
					serviceName: "loom-staging.service",
					healthUrl: "http://127.0.0.1:9999/health",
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
			artifactRoot: f.artifactRoot,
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

		// Tampered existing release directory: inspect reports drift as unhealthy
		// with the measured digest (never throwing), while applyStep fails closed.
		writeFileSync(
			join(f.targetDir, "releases", m1.manifestSha256, "app/index.js"),
			"TAMPERED",
		);
		const drifted = s.buildDeployManifest(
			join(f.targetDir, "releases", m1.manifestSha256),
		);
		expect(await adapter.inspect("store:staging")).toEqual({
			healthy: false,
			manifestSha256: drifted.manifestSha256,
		});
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
			artifactRoot: f.artifactRoot,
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
				artifactRoot: f.artifactRoot,
				serviceName: "loom-staging.service",
				healthUrl: url,
				resolveArtifactDir: () => f.v1Dir,
			}),
		).toThrow(/targetStore/);
		expect(() =>
			createSystemdDeployAdapter({
				targetStore: "store:staging",
				targetDir: "relative/dir",
				artifactRoot: f.artifactRoot,
				serviceName: "loom-staging.service",
				healthUrl: url,
				resolveArtifactDir: () => f.v1Dir,
			}),
		).toThrow(/absolute/);
		expect(() =>
			createSystemdDeployAdapter({
				targetStore: "store:staging",
				targetDir: f.targetDir,
				artifactRoot: f.artifactRoot,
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
					artifactRoot: f.artifactRoot,
					serviceName: "loom-staging.service",
					healthUrl: url,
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
			artifactRoot: f.artifactRoot,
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
			artifactRoot: f.artifactRoot,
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
		// Closed port exercises defaultProbe catch -> false; hanging server hits abort timer.
		server.stop(true);
		const activeStub = createSystemdDeployAdapter({
			targetStore: "store:staging",
			targetDir: f.targetDir,
			artifactRoot: f.artifactRoot,
			serviceName: "loom-staging.service",
			healthUrl: url,
			resolveArtifactDir: () => f.v1Dir,
			runCommand: () => 0,
			healthTimeoutMs: 500,
		});
		expect((await activeStub.inspect("store:staging")).healthy).toBe(false);
		const slowServer = Bun.serve({
			port: 0,
			hostname: "127.0.0.1",
			fetch: async () => {
				await Bun.sleep(200);
				return new Response("late");
			},
		});
		try {
			const timeoutStub = createSystemdDeployAdapter({
				targetStore: "store:staging",
				targetDir: f.targetDir,
				artifactRoot: f.artifactRoot,
				serviceName: "loom-staging.service",
				healthUrl: `http://127.0.0.1:${slowServer.port}/health`,
				resolveArtifactDir: () => f.v1Dir,
				runCommand: () => 0,
				healthTimeoutMs: 25,
			});
			expect((await timeoutStub.inspect("store:staging")).healthy).toBe(false);
		} finally {
			slowServer.stop(true);
		}
	} finally {
		server.stop(true);
		f.cleanup();
	}
});

test("systemd adapter enforces release containment, artifactRoot, probe requirement, fsync durability, and live-drift rollback", async () => {
	const f = makeFixture();
	const outsideTarget = makeDir("loom-sysd-outside-");
	const db = s.openDb();
	try {
		s.initSchema(db);
		const now = Date.now();
		const m1 = s.buildDeployManifest(f.v1Dir);
		const m2 = s.buildDeployManifest(f.v2Dir);

		// Omitting both healthUrl and probe must fail closed.
		expect(() =>
			createSystemdDeployAdapter({
				targetStore: "store:staging",
				targetDir: f.targetDir,
				artifactRoot: f.artifactRoot,
				serviceName: "loom-staging.service",
				resolveArtifactDir: () => f.v1Dir,
			}),
		).toThrow(/healthUrl|probe/i);

		// artifactRoot escape rejected before staging.
		const outsideAdapter = createSystemdDeployAdapter({
			targetStore: "store:staging",
			targetDir: f.targetDir,
			artifactRoot: f.artifactRoot,
			serviceName: "loom-staging.service",
			resolveArtifactDir: () => f.outsideDir,
			runCommand: f.runCommand,
			probe: f.probe,
		});
		await expect(
			outsideAdapter.applyStep({
				environment: "staging",
				direction: "up",
				stepId: "bundle",
				manifestSha256: m1.manifestSha256,
				targetStore: "store:staging",
				actionId: "00000000-0000-4000-8000-000000001001",
				intentId: "00000000-0000-4000-8000-000000001002",
				attemptId: "00000000-0000-4000-8000-000000001003",
			}),
		).rejects.toThrow(/escapes allowed root/i);

		// Symlinked releases/ directory rejected on applyStep and fails closed on inspect.
		const releasesLink = join(f.targetDir, "releases");
		rmSync(releasesLink, { recursive: true, force: true });
		symlinkSync(outsideTarget, releasesLink);
		let probeCalls = 0;
		const dirs = new Map([
			[m1.manifestSha256, f.v1Dir],
			[m2.manifestSha256, f.v2Dir],
		]);
		const adapter = createSystemdDeployAdapter({
			targetStore: "store:staging",
			targetDir: f.targetDir,
			artifactRoot: f.artifactRoot,
			serviceName: "loom-staging.service",
			resolveArtifactDir: (hash) => {
				const dir = dirs.get(hash);
				if (!dir) throw new Error("Unknown artifact hash");
				return dir;
			},
			runCommand: f.runCommand,
			probe: async () => {
				probeCalls += 1;
				return f.state.healthy;
			},
		});
		await expect(
			adapter.applyStep({
				environment: "staging",
				direction: "up",
				stepId: "bundle",
				manifestSha256: m1.manifestSha256,
				targetStore: "store:staging",
				actionId: "00000000-0000-4000-8000-000000001001",
				intentId: "00000000-0000-4000-8000-000000001002",
				attemptId: "00000000-0000-4000-8000-000000001004",
			}),
		).rejects.toThrow(/symlink|contain/i);
		const escapedDir = join(outsideTarget, m1.manifestSha256);
		mkdirSync(escapedDir, { recursive: true });
		symlinkSync(escapedDir, join(f.targetDir, "current"));
		expect(await adapter.inspect("store:staging")).toEqual({
			healthy: false,
			manifestSha256: null,
		});
		rmSync(join(f.targetDir, "current"), { force: true });
		rmSync(releasesLink, { force: true });

		// Symlinked releases/<sha> entry rejected on applyStep and fails closed on inspect.
		mkdirSync(releasesLink, { recursive: true, mode: 0o750 });
		const leafLink = join(releasesLink, m1.manifestSha256);
		symlinkSync(f.v1Dir, leafLink);
		symlinkSync(leafLink, join(f.targetDir, "current"));
		await expect(
			adapter.applyStep({
				environment: "staging",
				direction: "up",
				stepId: "bundle",
				manifestSha256: m1.manifestSha256,
				targetStore: "store:staging",
				actionId: "00000000-0000-4000-8000-000000001001",
				intentId: "00000000-0000-4000-8000-000000001002",
				attemptId: "00000000-0000-4000-8000-000000001005",
			}),
		).rejects.toThrow(/symlink|contain/i);
		expect(await adapter.inspect("store:staging")).toEqual({
			healthy: false,
			manifestSha256: null,
		});
		rmSync(join(f.targetDir, "current"), { force: true });
		rmSync(leafLink, { force: true });

		// Omitting healthUrl with injected probe still calls probe during inspect,
		// and applyStep fsyncs staged files, staged dirs, releasesDir, and targetDir.
		const fsyncSpy = spyOn(nodeFs, "fsyncSync");
		const applyRes = await adapter.applyStep({
			environment: "staging",
			direction: "up",
			stepId: "bundle",
			manifestSha256: m1.manifestSha256,
			targetStore: "store:staging",
			actionId: "00000000-0000-4000-8000-000000001001",
			intentId: "00000000-0000-4000-8000-000000001002",
			attemptId: "00000000-0000-4000-8000-000000001006",
		});
		const fsyncCalls = fsyncSpy.mock.calls.length;
		fsyncSpy.mockRestore();
		expect(applyRes.outcome).toBe("applied");
		expect(fsyncCalls).toBeGreaterThanOrEqual(5);
		const beforeProbes = probeCalls;
		expect((await adapter.inspect("store:staging")).healthy).toBe(true);
		expect(probeCalls).toBe(beforeProbes + 1);

		// fsync failure during staging cleans up tmp dir and fails closed.
		const failStageSpy = spyOn(nodeFs, "fsyncSync").mockImplementationOnce(
			() => {
				throw new Error("simulated fsync EIO");
			},
		);
		try {
			await expect(
				adapter.applyStep({
					environment: "staging",
					direction: "up",
					stepId: "bundle",
					manifestSha256: m2.manifestSha256,
					targetStore: "store:staging",
					actionId: "00000000-0000-4000-8000-000000001001",
					intentId: "00000000-0000-4000-8000-000000001002",
					attemptId: "00000000-0000-4000-8000-000000001007",
				}),
			).rejects.toThrow(/fsync EIO/);
		} finally {
			failStageSpy.mockRestore();
		}
		expect(
			nodeFs
				.readdirSync(releasesLink)
				.filter((name) => name.startsWith(".tmp-")),
		).toEqual([]);

		// fsync failure after current symlink rename cleans up any temp link and throws
		// so the relay records unknown and inspect reveals the published release.
		const failSwapSpy = spyOn(nodeFs, "fsyncSync").mockImplementationOnce(
			() => {
				throw new Error("simulated swap fsync EIO");
			},
		);
		try {
			await expect(
				adapter.applyStep({
					environment: "staging",
					direction: "up",
					stepId: "bundle",
					manifestSha256: m1.manifestSha256,
					targetStore: "store:staging",
					actionId: "00000000-0000-4000-8000-000000001001",
					intentId: "00000000-0000-4000-8000-000000001002",
					attemptId: "00000000-0000-4000-8000-000000001008",
				}),
			).rejects.toThrow(/swap fsync EIO/);
		} finally {
			failSwapSpy.mockRestore();
		}
		expect(
			nodeFs
				.readdirSync(f.targetDir)
				.filter((name) => name.startsWith(".current-")),
		).toEqual([]);

		// Five-gate workflow: live release digest drift records confirm failure with
		// measured digest and opens rollback instead of throwing.
		const ctx: s.WriteContext = {
			runId: "sysd-drift-run",
			threadId: "staging",
			workspace: "/fixture/sysd-drift",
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
				goal: "Systemd live drift recovery",
				scale: "small",
				frameworkCommit: "a".repeat(40),
				frameworkVersion: "2.1.0",
				frameworkLockSha256: "b".repeat(64),
			},
			ctx,
		);
		s.setBudgetLimit(db, { runId: ctx.runId, kind: "tool-calls", limit: 20 });
		s.createGrant(db, {
			grantId: "sysd-drift-grant",
			runId: ctx.runId,
			threadId: ctx.threadId,
			tool: "deploy:staging",
			pattern: "*",
			expiresAt: now + 120_000,
			actor: "human:admin",
			evidenceRef: "approval:sysd-drift-grant",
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
			mutateAfterExec?: () => string,
			linkedActionId?: string,
		) => {
			s.proposeDeploy(db, ctx, {
				actionId,
				environment: "staging",
				manifest,
				targetStore: "store:staging",
				reason,
				...(linkedActionId ? { linkedActionId } : {}),
				why: `drift ${reason}`,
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
			const expectedDrift = mutateAfterExec?.() ?? null;
			const res = await s.confirmDeploy(
				db,
				ctx,
				{
					actionId,
					actor: "system:health",
					evidenceRef: `trace:health:${actionId}`,
				},
				adapter,
			);
			return { res, expectedDrift };
		};
		const d1 = await step(
			"00000000-0000-4000-8000-000000001101",
			m1,
			f.v1Dir,
			"deploy",
		);
		expect(d1.res.confirmed).toBe(true);
		const d2 = await step(
			"00000000-0000-4000-8000-000000001102",
			m2,
			f.v2Dir,
			"deploy",
			() => {
				const liveV2 = join(f.targetDir, "releases", m2.manifestSha256);
				writeFileSync(join(liveV2, "app/index.js"), "DRIFTED");
				return s.buildDeployManifest(liveV2).manifestSha256;
			},
		);
		expect(d2.res.confirmed).toBe(false);
		expect(d2.res.rollbackOpened).toBe(true);
		expect(d2.res.observedManifestSha256).toBe(d2.expectedDrift);
		expect(d2.res.defaultRollbackTarget).toBe(m1.manifestSha256);
		const rb = await step(
			"00000000-0000-4000-8000-000000001103",
			m1,
			f.v1Dir,
			"rollback",
			undefined,
			"00000000-0000-4000-8000-000000001102",
		);
		expect(rb.res.confirmed).toBe(true);
		expect(rb.res.observedManifestSha256).toBe(m1.manifestSha256);
	} finally {
		db.close();
		rmSync(outsideTarget, { recursive: true, force: true });
		f.cleanup();
	}
});

test("systemd adapter G4 negative drills: double-failed rollback escalation and restart-failure reconciliation", async () => {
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
			artifactRoot: f.artifactRoot,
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
		const setupRun = (runId: string, grantId: string): s.WriteContext => {
			const ctx: s.WriteContext = {
				runId,
				threadId: "staging",
				workspace: `/fixture/${runId}`,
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
					goal: "Systemd G4 negative drill",
					scale: "small",
					frameworkCommit: "a".repeat(40),
					frameworkVersion: "2.1.0",
					frameworkLockSha256: "b".repeat(64),
				},
				ctx,
			);
			s.setBudgetLimit(db, { runId: ctx.runId, kind: "tool-calls", limit: 30 });
			s.createGrant(db, {
				grantId,
				runId: ctx.runId,
				threadId: ctx.threadId,
				tool: "deploy:staging",
				pattern: "*",
				expiresAt: now + 120_000,
				actor: "human:admin",
				evidenceRef: `approval:${grantId}`,
			});
			return ctx;
		};
		const prepare = (
			ctx: s.WriteContext,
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
				targetStore: "store:staging",
				reason,
				...(linkedActionId ? { linkedActionId } : {}),
				why: `g4 ${reason}`,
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
		};

		// Drill 1: Double-failed rollback escalates to needs-human and fences sibling retry.
		const ctx1 = setupRun("sysd-g4-double-fail", "sysd-g4-grant-1");
		prepare(
			ctx1,
			"00000000-0000-4000-8000-000000003001",
			m1,
			f.v1Dir,
			"deploy",
		);
		expect(
			(
				await s.executeDeploy(
					db,
					ctx1,
					{ actionId: "00000000-0000-4000-8000-000000003001" },
					adapter,
					policy,
				)
			).ok,
		).toBe(true);
		expect(
			(
				await s.confirmDeploy(
					db,
					ctx1,
					{
						actionId: "00000000-0000-4000-8000-000000003001",
						actor: "system:health",
						evidenceRef: "trace:health:3001",
					},
					adapter,
				)
			).confirmed,
		).toBe(true);

		prepare(
			ctx1,
			"00000000-0000-4000-8000-000000003002",
			m2,
			f.v2Dir,
			"deploy",
		);
		expect(
			(
				await s.executeDeploy(
					db,
					ctx1,
					{ actionId: "00000000-0000-4000-8000-000000003002" },
					adapter,
					policy,
				)
			).ok,
		).toBe(true);
		f.state.healthy = false;
		const failV2 = await s.confirmDeploy(
			db,
			ctx1,
			{
				actionId: "00000000-0000-4000-8000-000000003002",
				actor: "system:health",
				evidenceRef: "trace:health:3002",
			},
			adapter,
		);
		expect(failV2.rollbackOpened).toBe(true);

		prepare(
			ctx1,
			"00000000-0000-4000-8000-000000003003",
			m1,
			f.v1Dir,
			"rollback",
			"00000000-0000-4000-8000-000000003002",
		);
		prepare(
			ctx1,
			"00000000-0000-4000-8000-000000003004",
			m1,
			f.v1Dir,
			"rollback",
			"00000000-0000-4000-8000-000000003002",
		);
		expect(
			(
				await s.executeDeploy(
					db,
					ctx1,
					{ actionId: "00000000-0000-4000-8000-000000003003" },
					adapter,
					policy,
				)
			).ok,
		).toBe(true);
		const failRb = await s.confirmDeploy(
			db,
			ctx1,
			{
				actionId: "00000000-0000-4000-8000-000000003003",
				actor: "system:health",
				evidenceRef: "trace:health:3003",
			},
			adapter,
		);
		expect(failRb.confirmed).toBe(false);
		expect(failRb.escalated).toBe(true);
		expect(failRb.rollbackOpened).toBe(false);
		expect(
			failRb.chain.gates.some(
				(g) => g.gate === "escalated" && g.outcome === "needs-human",
			),
		).toBe(true);
		await expect(
			s.executeDeploy(
				db,
				ctx1,
				{ actionId: "00000000-0000-4000-8000-000000003004" },
				adapter,
				policy,
			),
		).rejects.toThrow(/escalated/i);

		// Drill 2: Restart failure returns unknown, blocks confirm until reconciled,
		// then settles cleanly as not-applied and recovers on rollback.
		const ctx2 = setupRun("sysd-g4-restart-fail", "sysd-g4-grant-2");
		f.state.healthy = true;
		f.state.restartExit = 1;
		prepare(
			ctx2,
			"00000000-0000-4000-8000-000000003101",
			m2,
			f.v2Dir,
			"deploy",
		);
		const unkExec = await s.executeDeploy(
			db,
			ctx2,
			{ actionId: "00000000-0000-4000-8000-000000003101" },
			adapter,
			policy,
		);
		expect(unkExec.ok).toBe(false);
		expect(unkExec.state).toBe("unknown");
		await expect(
			s.confirmDeploy(
				db,
				ctx2,
				{
					actionId: "00000000-0000-4000-8000-000000003101",
					actor: "system:health",
					evidenceRef: "trace:health:3101",
				},
				adapter,
			),
		).rejects.toThrow(/not settled/i);
		const intent = unkExec.outbox[0]!;
		const attempt = intent.attempts.at(-1)!;
		const reconciled = s.reconcileDeploy(db, ctx2, {
			actionId: "00000000-0000-4000-8000-000000003101",
			intentId: intent.intentId,
			attemptId: attempt.attemptId,
			outcome: "not-applied",
			actor: "human:ops",
			evidenceRef: "trace:reconcile:3101",
		});
		expect(reconciled.attempts.at(-1)?.state).toBe("not-applied");
		const settled = await s.confirmDeploy(
			db,
			ctx2,
			{
				actionId: "00000000-0000-4000-8000-000000003101",
				actor: "system:health",
				evidenceRef: "trace:health:3101",
			},
			adapter,
		);
		expect(settled.confirmed).toBe(false);
		expect(settled.rollbackOpened).toBe(true);
		f.state.restartExit = 0;
		prepare(
			ctx2,
			"00000000-0000-4000-8000-000000003102",
			m1,
			f.v1Dir,
			"rollback",
			"00000000-0000-4000-8000-000000003101",
		);
		expect(
			(
				await s.executeDeploy(
					db,
					ctx2,
					{ actionId: "00000000-0000-4000-8000-000000003102" },
					adapter,
					policy,
				)
			).ok,
		).toBe(true);
		const recovered = await s.confirmDeploy(
			db,
			ctx2,
			{
				actionId: "00000000-0000-4000-8000-000000003102",
				actor: "system:health",
				evidenceRef: "trace:health:3102",
			},
			adapter,
		);
		expect(recovered.confirmed).toBe(true);
		expect(recovered.observedManifestSha256).toBe(m1.manifestSha256);
	} finally {
		db.close();
		f.cleanup();
	}
});
