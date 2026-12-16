import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as s from "../src/index.ts";
import {
	buildDirectBundleConfig,
	canonicalJsonSha256,
	type DirectProcess,
	directRootfsManifest,
	reconcileDirectDomain,
	recoverDirectDomain,
	runDirectDomain,
} from "../src/runner-direct.ts";

const ctx = {
	runId: "direct-run",
	threadId: "main",
	workspace: "/fixture/project",
	owner: "supervisor",
	epoch: 1,
	nowMs: 1000,
};
const v2Input = {
	domainId: "00000000-0000-4000-8000-000000000051",
	endpoint: "crun:///fixture/crun-state",
	config: {
		inputRoot: "/fixture/input",
		workspaceRoot: "/fixture/work",
		workerSha256: "a".repeat(64),
	},
	deadlineMs: 10000,
	authority: { kind: "root" as const },
	profileVersion: 2,
	backend: "crun",
	artifactDigest: `sha256:${"c".repeat(64)}`,
	cgroupLeaf: "loom-direct-leaf",
};
const policy: s.PolicyConfig = {
	defaultEffect: "deny",
	rules: [
		{ scope: "global", tool: "runner.launch", pattern: "*", effect: "allow" },
	],
};
const seccomp = {
	defaultAction: "SCMP_ACT_ERRNO",
	defaultErrnoRet: 1,
	architectures: ["SCMP_ARCH_X86_64"],
	syscalls: [{ names: ["clone3"], action: "SCMP_ACT_ERRNO", errnoRet: 38 }],
};
const options = {
	artifactRootfs: "/fixture/rootfs",
	cgroupParent:
		"/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/app.slice",
	seccompProfile: seccomp,
	hostUid: 1000,
	subuidBase: 100000,
};

function ready() {
	const db = s.openDb();
	s.initSchema(db);
	s.acquireWorkspaceLease(db, {
		runId: ctx.runId,
		workspace: ctx.workspace,
		owner: ctx.owner,
		ttlMs: 60000,
		nowMs: 1000,
	});
	s.initRun(
		db,
		{
			runId: ctx.runId,
			runbook: "fixture",
			goal: "Synthetic direct domain",
			scale: "small",
			frameworkCommit: "a".repeat(40),
			frameworkVersion: "2.1.0",
			frameworkLockSha256: "b".repeat(64),
		},
		ctx,
	);
	s.setBudgetLimit(db, { runId: ctx.runId, kind: "tool-calls", limit: 10 });
	return db;
}

test("bundle builder emits exact OCI config for an admitted v2 domain", () => {
	const db = ready();
	try {
		const admitted = s.admitDomain(db, ctx, v2Input, policy);
		const domain = admitted.domain!;
		const cfg = buildDirectBundleConfig(domain, options) as Record<string, any>;
		expect(cfg.ociVersion).toBe("1.2.1");
		expect(cfg.root).toEqual({ path: "/fixture/rootfs", readonly: true });
		expect(cfg.process.terminal).toBe(false);
		expect(cfg.process.user).toEqual({ uid: 65532, gid: 65532 });
		expect(cfg.process.args).toEqual([
			"/usr/local/bin/bun",
			"--no-env-file",
			"/input/worker.ts",
		]);
		expect(cfg.process.cwd).toBe("/workspace");
		expect(cfg.process.env).toEqual([
			"PATH=/usr/local/bin:/usr/bin:/bin",
			"HOME=/tmp",
		]);
		expect(cfg.process.capabilities.bounding).toEqual([]);
		expect(cfg.process.noNewPrivileges).toBe(true);
		const mounts = Object.fromEntries(
			cfg.mounts.map((m: { destination: string }) => [m.destination, m]),
		);
		expect(mounts["/input"]).toMatchObject({
			type: "bind",
			source: "/fixture/input",
			options: ["bind", "ro", "rprivate"],
		});
		expect(mounts["/workspace"]).toMatchObject({
			type: "bind",
			source: "/fixture/work",
			options: ["bind", "rprivate"],
		});
		expect(mounts["/tmp"].options).toContain("mode=1777");
		expect(mounts["/proc"].type).toBe("proc");
		const linux = cfg.linux;
		expect(linux.uidMappings).toEqual([
			{ containerID: 0, hostID: 1000, size: 1 },
			{ containerID: 65532, hostID: 165531, size: 1 },
		]);
		expect(linux.gidMappings).toEqual(linux.uidMappings);
		expect(linux.namespaces.map((n: { type: string }) => n.type)).toEqual([
			"pid",
			"network",
			"mount",
			"ipc",
			"uts",
			"user",
			"cgroup",
		]);
		expect(linux.resources).toEqual({
			memory: { limit: 4294967296, swap: 4294967296 },
			cpu: { quota: 200000, period: 100000 },
			pids: { limit: 256 },
		});
		expect(linux.cgroupsPath).toBe(
			"/user.slice/user-1000.slice/user@1000.service/app.slice/loom-direct-leaf",
		);
		expect(linux.seccomp).toEqual(seccomp);
		expect(linux.maskedPaths).toContain("/proc/kcore");
		expect(linux.readonlyPaths).toContain("/proc/sys");
		expect(linux.rootfsPropagation).toBe("private");
	} finally {
		db.close();
	}
});

test("bundle builder emits slice cgroupsPath for the systemd cgroup manager", () => {
	const db = ready();
	try {
		const domain = s.admitDomain(db, ctx, v2Input, policy).domain!;
		const cfg = buildDirectBundleConfig(domain, {
			...options,
			cgroupManager: "systemd",
		}) as Record<string, any>;
		// systemd-manager crun derives the transient scope from the
		// parent slice name (Ubuntu hosts where cgroupfs procs writes
		// to a user-created leaf are denied).
		expect(cfg.linux.cgroupsPath).toBe("app.slice:loom-direct-leaf");
		expect(() =>
			buildDirectBundleConfig(domain, {
				...options,
				cgroupManager: "systemd",
				cgroupParent: "/sys/fs/cgroup/user.slice/user-1000.slice/app",
			}),
		).toThrow();
	} finally {
		db.close();
	}
});

test("bundle builder rejects v1 domains and invalid options", () => {
	const db = ready();
	try {
		const v1 = s.admitDomain(
			db,
			ctx,
			{
				domainId: "00000000-0000-4000-8000-000000000052",
				endpoint: "unix:///fixture/docker.sock",
				config: v2Input.config,
				deadlineMs: 10000,
				authority: { kind: "root" },
			},
			policy,
		).domain!;
		expect(() => buildDirectBundleConfig(v1, options)).toThrow();
	} finally {
		db.close();
	}
	const db2 = ready();
	try {
		const domain = s.admitDomain(db2, ctx, v2Input, policy).domain!;
		expect(() =>
			buildDirectBundleConfig(domain, {
				...options,
				artifactRootfs: "relative/rootfs",
			}),
		).toThrow();
		expect(() =>
			buildDirectBundleConfig(domain, {
				...options,
				cgroupParent: "relative/sysfs",
			}),
		).toThrow();
		expect(() =>
			buildDirectBundleConfig({ ...domain, cgroupLeaf: "../escape" }, options),
		).toThrow();
		expect(() =>
			buildDirectBundleConfig(domain, {
				...options,
				seccompProfile: null,
			}),
		).toThrow();
		expect(() =>
			buildDirectBundleConfig(domain, { ...options, hostUid: -1 }),
		).toThrow();
	} finally {
		db2.close();
	}
});

function directFixture() {
	const base = mkdtempSync(join(tmpdir(), "loom-direct-test-"));
	const inputRoot = join(base, "input");
	const workspaceRoot = join(base, "work");
	const cgroupParent = join(base, "sysfs");
	const stateRoot = join(base, "state");
	const artifactRootfs = join(base, "rootfs");
	for (const dir of [inputRoot, workspaceRoot, cgroupParent, artifactRootfs])
		mkdirSync(dir, { mode: 0o700 });
	const workerBytes = readFileSync(
		new URL("./fixtures/direct-worker.ts", import.meta.url),
	);
	writeFileSync(join(inputRoot, "worker.ts"), workerBytes, { mode: 0o600 });
	const leaf = join(cgroupParent, "loom-direct-leaf");
	const input = {
		...v2Input,
		deadlineMs: Date.now() + 120000,
		artifactDigest: `sha256:${directRootfsManifest(artifactRootfs)}`,
		config: {
			inputRoot,
			workspaceRoot,
			workerSha256: createHash("sha256").update(workerBytes).digest("hex"),
		},
	};
	const spawnState = { called: false };
	const fakeSpawn = (mode: string) => () => {
		spawnState.called = true;
		if (mode !== "no-leaf") {
			mkdirSync(leaf, { recursive: true });
			writeFileSync(join(leaf, "cgroup.events"), "populated 1\nfrozen 0\n");
			writeFileSync(join(leaf, "cgroup.kill"), "");
		}
		const proc = Bun.spawn(
			[
				process.execPath,
				new URL("./fixtures/direct-worker.ts", import.meta.url).pathname,
			],
			{
				stdin: "pipe",
				stdout: "pipe",
				stderr: "pipe",
				cwd: workspaceRoot,
				env: {
					PATH: process.env.PATH ?? "/usr/bin:/bin",
					FAKE_WORKER_MODE: mode,
				},
			},
		);
		let acted = false;
		const act = () => {
			if (acted) return;
			acted = true;
			clearInterval(watcher);
			let killed = false;
			try {
				killed = readFileSync(join(leaf, "cgroup.kill"), "utf8").trim() === "1";
			} catch {}
			if (killed && mode === "recreate-leaf") {
				rmSync(leaf, { recursive: true, force: true });
				mkdirSync(leaf, { recursive: true });
				writeFileSync(join(leaf, "cgroup.kill"), "");
			}
			if (mode === "moved-leaf") {
				// Pathname gone but generation alive elsewhere (moved, not
				// removed) with malformed events: ambiguous, must not drain.
				try {
					writeFileSync(
						join(leaf, "cgroup.events"),
						"populated 0\npopulated 1\n",
					);
				} catch {}
				renameSync(leaf, `${leaf}-moved`);
				return;
			}
			if (mode === "vanish-leaf") {
				// Simulate crun removing the cgroup on exit: events become
				// unreadable (dup lines) and the pathname disappears.
				try {
					writeFileSync(
						join(leaf, "cgroup.events"),
						"populated 0\npopulated 1\n",
					);
				} catch {}
				rmSync(leaf, { recursive: true, force: true });
				return;
			}
			try {
				const events =
					mode === "dup-populated"
						? "populated 0\npopulated 1\nfrozen 0\n"
						: mode === "bad-populated"
							? "populated 2\nfrozen 0\n"
							: mode === "missing-populated"
								? "frozen 0\n"
								: "populated 0\nfrozen 0\n";
				writeFileSync(join(leaf, "cgroup.events"), events);
			} catch {}
		};
		const watcher = setInterval(() => {
			try {
				if (readFileSync(join(leaf, "cgroup.kill"), "utf8").trim() === "1") {
					proc.kill("SIGKILL");
					act();
				}
			} catch {}
		}, 20);
		void proc.exited.then(act);
		return proc as unknown as DirectProcess;
	};
	const readyReal = (dbPath?: string) => {
		const now = Date.now();
		const realCtx = { ...ctx, nowMs: now };
		const db = dbPath ? s.openDb(dbPath) : s.openDb();
		s.initSchema(db);
		s.acquireWorkspaceLease(db, {
			runId: ctx.runId,
			workspace: ctx.workspace,
			owner: ctx.owner,
			ttlMs: 60000,
			nowMs: now,
		});
		s.initRun(
			db,
			{
				runId: ctx.runId,
				runbook: "fixture",
				goal: "Synthetic direct domain",
				scale: "small",
				frameworkCommit: "a".repeat(40),
				frameworkVersion: "2.1.0",
				frameworkLockSha256: "b".repeat(64),
			},
			realCtx,
		);
		s.setBudgetLimit(db, { runId: ctx.runId, kind: "tool-calls", limit: 10 });
		s.setBudgetLimit(db, {
			runId: ctx.runId,
			kind: "cost-tokens",
			limit: 1_000_000,
		});
		return { db, realCtx };
	};
	const run = (mode: string, extra: Record<string, unknown> = {}) => {
		const { db, realCtx } = readyReal();
		return runDirectDomain(db, realCtx, input, policy, {
			artifactRootfs,
			cgroupParent,
			seccompProfile: seccomp,
			seccompSha256: canonicalJsonSha256(seccomp),
			hostUid: 1000,
			subuidBase: 100000,
			stateRoot,
			spawnProcess: fakeSpawn(mode),
			timeouts: {
				readyTimeoutMs: 1500,
				stopGraceMs: 800,
				leafEmptyTimeoutMs: 400,
			},
			...extra,
		}).finally(() => {
			db.close();
		});
	};
	const runPersistent = async (mode: string) => {
		const dbPath = join(base, "persist.sqlite");
		const { db, realCtx } = readyReal(dbPath);
		try {
			const result = await runDirectDomain(db, realCtx, input, policy, {
				artifactRootfs,
				cgroupParent,
				seccompProfile: seccomp,
				seccompSha256: canonicalJsonSha256(seccomp),
				hostUid: 1000,
				subuidBase: 100000,
				stateRoot,
				spawnProcess: fakeSpawn(mode),
				timeouts: {
					readyTimeoutMs: 1500,
					stopGraceMs: 800,
					leafEmptyTimeoutMs: 400,
				},
			});
			return { result, dbPath };
		} finally {
			db.close();
		}
	};
	const runBudget = async (
		mode: string,
		limit: number | null,
		preDraws: number,
	) => {
		const { db, realCtx } = readyReal();
		try {
			if (limit !== null)
				s.setBudgetLimit(db, {
					runId: realCtx.runId,
					kind: "tool-calls",
					limit,
				});
			else
				db.query(
					"DELETE FROM budgets WHERE run_id = ? AND kind = 'tool-calls'",
				).run(realCtx.runId);
			for (let i = 0; i < preDraws; i++)
				s.drawBudget(db, {
					runId: realCtx.runId,
					threadId: "main",
					kind: "tool-calls",
					amount: 1,
					evidenceRef: "trace:budget-preload",
				});
			const result = await runDirectDomain(db, realCtx, input, policy, {
				artifactRootfs,
				cgroupParent,
				seccompProfile: seccomp,
				seccompSha256: canonicalJsonSha256(seccomp),
				hostUid: 1000,
				subuidBase: 100000,
				stateRoot,
				spawnProcess: fakeSpawn(mode),
				timeouts: {
					readyTimeoutMs: 1500,
					stopGraceMs: 800,
					leafEmptyTimeoutMs: 400,
				},
			});
			return {
				result,
				domains: s.listDomains(db).length,
				toolUsed: s.getBudget(db, realCtx.runId, "tool-calls")?.used ?? null,
				error: null as string | null,
			};
		} catch (e) {
			return {
				result: null,
				domains: s.listDomains(db).length,
				toolUsed: s.getBudget(db, realCtx.runId, "tool-calls")?.used ?? null,
				error: String(e),
			};
		} finally {
			db.close();
		}
	};
	const runTimed = async () => {
		const { db, realCtx } = readyReal();
		try {
			s.setBudgetLimit(db, {
				runId: realCtx.runId,
				kind: "time-ms",
				limit: 600_000,
			});
			const result = await runDirectDomain(db, realCtx, input, policy, {
				artifactRootfs,
				cgroupParent,
				seccompProfile: seccomp,
				seccompSha256: canonicalJsonSha256(seccomp),
				hostUid: 1000,
				subuidBase: 100000,
				stateRoot,
				spawnProcess: fakeSpawn("happy"),
				timeouts: {
					readyTimeoutMs: 1500,
					stopGraceMs: 800,
					leafEmptyTimeoutMs: 400,
				},
			});
			return {
				result,
				timeUsed: s.getBudget(db, realCtx.runId, "time-ms")?.used ?? null,
				toolUsed: s.getBudget(db, realCtx.runId, "tool-calls")?.used ?? null,
			};
		} finally {
			db.close();
		}
	};
	const runTimedCorrupt = async () => {
		const { db, realCtx } = readyReal();
		try {
			s.setBudgetLimit(db, {
				runId: realCtx.runId,
				kind: "time-ms",
				limit: 600_000,
			});
			const inner = fakeSpawn("happy");
			const result = await runDirectDomain(db, realCtx, input, policy, {
				artifactRootfs,
				cgroupParent,
				seccompProfile: seccomp,
				seccompSha256: canonicalJsonSha256(seccomp),
				hostUid: 1000,
				subuidBase: 100000,
				stateRoot,
				spawnProcess: (_argv, _init) => {
					db.query(
						"UPDATE budgets SET used = 999999 WHERE run_id = ? AND kind = 'time-ms'",
					).run(realCtx.runId);
					return inner();
				},
				timeouts: {
					readyTimeoutMs: 1500,
					stopGraceMs: 800,
					leafEmptyTimeoutMs: 400,
				},
			});
			return result;
		} finally {
			db.close();
		}
	};
	const runGateway = async (mode = "gateway", hang = false) => {
		const { db, realCtx } = readyReal();
		let transportCalls = 0;
		let sawAbort = false;
		try {
			const result = await runDirectDomain(
				db,
				realCtx,
				hang ? { ...input, deadlineMs: Date.now() + 2500 } : input,
				policy,
				{
					artifactRootfs,
					cgroupParent,
					seccompProfile: seccomp,
					seccompSha256: canonicalJsonSha256(seccomp),
					hostUid: 1000,
					subuidBase: 100000,
					stateRoot,
					spawnProcess: fakeSpawn(mode),
					timeouts: {
						readyTimeoutMs: 1500,
						stopGraceMs: 800,
						leafEmptyTimeoutMs: 400,
					},
					gateway: {
						transport: hang
							? (req) =>
									new Promise((_resolve, reject) => {
										transportCalls++;
										req.signal?.addEventListener("abort", () => {
											sawAbort = true;
											reject(new Error("transport aborted"));
										});
									})
							: async () => {
									transportCalls++;
									return {
										status: 200,
										body: '{"echo":"ok"}',
										usageTokens: 40,
									};
								},
						allowlist: [
							{
								operationId: "fixture.chat",
								host: "openrouter.ai",
								pathTemplate: "/api/v1/chat/completions",
								method: "POST",
							},
						],
						estimates: { "fixture.chat": 2500 },
						allowanceExpiresAt: Date.now() + 3_600_000,
						approver: "human:operator",
						supervisorActor: "agent:gateway-channel",
					},
				},
			);
			return {
				result,
				transportCalls,
				sawAbort,
				costUsed: s.getBudget(db, realCtx.runId, "cost-tokens")?.used ?? null,
			};
		} finally {
			db.close();
		}
	};
	const runSystemd = async () => {
		const { db, realCtx } = readyReal();
		let capturedArgv: string[] = [];
		let capturedEnv: Record<string, string> = {};
		const inner = fakeSpawn("happy");
		const systemdParent = join(cgroupParent, "app.slice");
		mkdirSync(systemdParent, { recursive: true });
		try {
			const result = await runDirectDomain(db, realCtx, input, policy, {
				artifactRootfs,
				cgroupParent: systemdParent,
				seccompProfile: seccomp,
				seccompSha256: canonicalJsonSha256(seccomp),
				hostUid: 1000,
				subuidBase: 100000,
				stateRoot,
				spawnProcess: (argv, init) => {
					capturedArgv = [...argv];
					capturedEnv = { ...init.env };
					// Pre-create candidate leaf/scope dirs so anchoring succeeds
					// regardless of naming path; argv/env carry the assertions.
					for (const name of [
						"loom-direct-leaf",
						"loom-direct-leaf.scope",
						"app.slice.scope",
					]) {
						const dir = join(systemdParent, name);
						mkdirSync(dir, { recursive: true });
						writeFileSync(
							join(dir, "cgroup.events"),
							"populated 0\nfrozen 0\n",
						);
						writeFileSync(join(dir, "cgroup.kill"), "");
					}
					return inner();
				},
				timeouts: {
					readyTimeoutMs: 1500,
					stopGraceMs: 800,
					leafEmptyTimeoutMs: 400,
				},
				cgroupManager: "systemd",
			});
			return { result, capturedArgv, capturedEnv };
		} finally {
			db.close();
		}
	};
	const cleanup = () => rmSync(base, { recursive: true, force: true });
	return {
		base,
		workspaceRoot,
		input,
		readyReal,
		fakeSpawn,
		run,
		runPersistent,
		runBudget,
		runTimed,
		runTimedCorrupt,
		runGateway,
		runSystemd,
		cleanup,
		spawnState,
	};
}

test("direct gateway channel: worker call applies, settles, delivers artifact, candidate flows", async () => {
	const f = directFixture();
	try {
		const { result, transportCalls, costUsed } = await f.runGateway();
		expect(result.failure).toBeNull();
		expect(result.stopped).toBe(true);
		expect(result.candidate).not.toBeNull();
		expect(transportCalls).toBe(1);
		expect(costUsed).toBe(40);
		expect(
			readFileSync(
				join(f.workspaceRoot, "gateway-response-domain-call-1.json"),
				"utf8",
			),
		).toBe('{"echo":"ok"}');
	} finally {
		f.cleanup();
	}
});

test("direct gateway channel: >64KiB single-flush chunk stream within envelope applies", async () => {
	const f = directFixture();
	try {
		const { result, transportCalls, costUsed } =
			await f.runGateway("gateway-big");
		expect(result.failure).toBeNull();
		expect(result.candidate).not.toBeNull();
		expect(transportCalls).toBe(1);
		expect(costUsed).toBe(40);
	} finally {
		f.cleanup();
	}
});

test("direct gateway channel: deadline aborts and drains the in-flight call before returning", async () => {
	const f = directFixture();
	try {
		const { result, transportCalls, sawAbort, costUsed } = await f.runGateway(
			"gateway",
			true,
		);
		expect(result.failure).toBe("deadline");
		expect(result.stopped).toBe(true);
		expect(transportCalls).toBe(1);
		expect(sawAbort).toBe(true);
		// Estimate settle landed before runDirectDomain returned (drained).
		expect(costUsed).toBe(2500);
	} finally {
		f.cleanup();
	}
}, 30_000);

test("direct systemd cgroup manager: spawn argv/env and scope anchoring", async () => {
	const f = directFixture();
	try {
		const { result, capturedArgv, capturedEnv } = await f.runSystemd();
		expect(result.failure).toBeNull();
		expect(result.candidate).not.toBeNull();
		expect(capturedArgv).toContain("--cgroup-manager=systemd");
		expect(capturedEnv.XDG_RUNTIME_DIR).toBe("/run/user/1000");
		expect(capturedEnv.DBUS_SESSION_BUS_ADDRESS).toBe(
			"unix:path=/run/user/1000/bus",
		);
	} finally {
		f.cleanup();
	}
});

test("direct systemd mode rejects a non-slice cgroup parent in preflight", async () => {
	const f = directFixture();
	try {
		await expect(
			f.run("happy", {
				cgroupManager: "systemd",
				cgroupParent: join(f.base, "sysfs"),
			}),
		).rejects.toThrow("preflight");
	} finally {
		f.cleanup();
	}
});

test("direct recovery falls back to the systemd scope generation", async () => {
	const f = directFixture();
	const { result, dbPath } = await f.runPersistent("happy");
	const leaf = join(f.base, "sysfs/loom-direct-leaf");
	const scope = join(f.base, "sysfs/loom-direct-leaf.scope");
	renameSync(leaf, scope);
	writeFileSync(join(scope, "cgroup.events"), "populated 1\nfrozen 0\n");
	writeFileSync(join(scope, "cgroup.kill"), "");
	const watcher = setInterval(() => {
		try {
			if (readFileSync(join(scope, "cgroup.kill"), "utf8").trim() === "1") {
				writeFileSync(join(scope, "cgroup.events"), "populated 0\nfrozen 0\n");
				clearInterval(watcher);
			}
		} catch {}
	}, 20);
	const db = s.openDb(dbPath);
	try {
		const recovered = await recoverDirectDomain(db, result.domain!.domainId, {
			cgroupParent: join(f.base, "sysfs"),
			allowFakeParent: true,
			timeoutMs: 2000,
			controllerGone: true,
		});
		expect(recovered.stopped).toBe(true);
		expect(recovered.failure).toBeNull();
	} finally {
		clearInterval(watcher);
		db.close();
	}
	f.cleanup();
});

test("direct driver happy path: candidate, stopped, unqualified unknown recorded", async () => {
	const f = directFixture();
	const result = await f.run("happy");
	expect(result.failure).toBeNull();
	expect(result.stopped).toBe(true);
	expect(result.candidate?.sha256).toBe(
		createHash("sha256")
			.update(readFileSync(join(f.workspaceRoot, "candidate.txt")))
			.digest("hex"),
	);
	expect(result.domain!.events.map((e) => e.kind)).toEqual([
		"admitted",
		"created",
		"started",
		"stop-requested",
		"stop-requested",
		"unknown",
	]);
	expect(
		readFileSync(join(f.base, "sysfs/loom-direct-leaf/cgroup.events"), "utf8"),
	).toContain("populated 0");
	f.cleanup();
});

test("direct driver recreated leaf never counts as stopped", async () => {
	const f = directFixture();
	const result = await f.run("recreate-leaf");
	expect(result.stopped).toBe(false);
	expect(result.failure).toBe("cleanup");
	f.cleanup();
});

test("direct driver missing leaf never counts as stopped (anchor mandatory)", async () => {
	const f = directFixture();
	const result = await f.run("no-leaf");
	expect(result.stopped).toBe(false);
	expect(result.failure).toBe("cleanup");
	expect(result.candidate).toBeNull();
	f.cleanup();
});

test("direct driver pre-existing leaf fails closed before spawn", async () => {
	const f = directFixture();
	mkdirSync(join(f.base, "sysfs/loom-direct-leaf"), { recursive: true });
	writeFileSync(
		join(f.base, "sysfs/loom-direct-leaf/cgroup.events"),
		"populated 1\nfrozen 0\n",
	);
	const result = await f.run("happy");
	expect(result.stopped).toBe(false);
	expect(result.failure).toBe("cleanup");
	expect(result.candidate).toBeNull();
	expect(f.spawnState.called).toBe(false);
	expect(
		readFileSync(join(f.base, "sysfs/loom-direct-leaf/cgroup.events"), "utf8"),
	).toBe("populated 1\nfrozen 0\n");
	expect(existsSync(join(f.base, "sysfs/loom-direct-leaf/cgroup.kill"))).toBe(
		false,
	);
	f.cleanup();
});

test("direct driver duplicate populated lines never read as empty", async () => {
	const f = directFixture();
	const result = await f.run("dup-populated");
	expect(result.stopped).toBe(false);
	expect(result.failure).toBe("cleanup");
	f.cleanup();
});

test("direct driver malformed populated value never reads as empty", async () => {
	const f = directFixture();
	const result = await f.run("bad-populated");
	expect(result.stopped).toBe(false);
	expect(result.failure).toBe("cleanup");
	f.cleanup();
});

test("direct driver missing populated line never reads as empty", async () => {
	const f = directFixture();
	const result = await f.run("missing-populated");
	expect(result.stopped).toBe(false);
	expect(result.failure).toBe("cleanup");
	f.cleanup();
});

test("direct driver persists leaf identity in started evidence", async () => {
	const f = directFixture();
	const { result } = await f.runPersistent("happy");
	const started = result.domain!.events.find((e) => e.kind === "started")!;
	expect(started.evidenceRef).toMatch(/^trace:direct-started:leaf:\d+:\d+$/);
	f.cleanup();
});

test("direct recovery drains populated leaf only on identity match", async () => {
	const f = directFixture();
	const { result, dbPath } = await f.runPersistent("happy");
	const leaf = join(f.base, "sysfs/loom-direct-leaf");
	writeFileSync(join(leaf, "cgroup.events"), "populated 1\nfrozen 0\n");
	writeFileSync(join(leaf, "cgroup.kill"), "");
	const watcher = setInterval(() => {
		try {
			if (readFileSync(join(leaf, "cgroup.kill"), "utf8").trim() === "1") {
				writeFileSync(join(leaf, "cgroup.events"), "populated 0\nfrozen 0\n");
				clearInterval(watcher);
			}
		} catch {}
	}, 20);
	const db = s.openDb(dbPath);
	try {
		const recovered = await recoverDirectDomain(db, result.domain!.domainId, {
			cgroupParent: join(f.base, "sysfs"),
			allowFakeParent: true,
			timeoutMs: 2000,
			controllerGone: true,
		});
		expect(recovered.stopped).toBe(true);
		expect(recovered.failure).toBeNull();
		expect(recovered.domain!.unresolved).toBe(true);
		const startedRef = recovered.domain!.events.find(
			(e) => e.kind === "started",
		)!.evidenceRef!;
		const leafId = startedRef.replace("trace:direct-started:", "");
		expect(recovered.domain!.events.at(-1)!.evidenceRef).toBe(
			`trace:direct-recovered-stopped:${leafId}`,
		);
	} finally {
		clearInterval(watcher);
		db.close();
	}
	f.cleanup();
});

test("direct recovery accepts anchored generation removed after kill", async () => {
	const f = directFixture();
	const { result, dbPath } = await f.runPersistent("happy");
	const leaf = join(f.base, "sysfs/loom-direct-leaf");
	writeFileSync(join(leaf, "cgroup.events"), "populated 1\nfrozen 0\n");
	writeFileSync(join(leaf, "cgroup.kill"), "");
	const watcher = setInterval(() => {
		try {
			if (readFileSync(join(leaf, "cgroup.kill"), "utf8").trim() === "1") {
				writeFileSync(
					join(leaf, "cgroup.events"),
					"populated 0\npopulated 1\n",
				);
				rmSync(leaf, { recursive: true, force: true });
				clearInterval(watcher);
			}
		} catch {}
	}, 20);
	const db = s.openDb(dbPath);
	try {
		const recovered = await recoverDirectDomain(db, result.domain!.domainId, {
			cgroupParent: join(f.base, "sysfs"),
			allowFakeParent: true,
			timeoutMs: 2000,
			controllerGone: true,
		});
		expect(recovered.stopped).toBe(true);
		expect(recovered.failure).toBeNull();
	} finally {
		clearInterval(watcher);
		db.close();
	}
	f.cleanup();
});

test("direct recovery refuses mismatched or missing leaf without touching it", async () => {
	const f = directFixture();
	const { result, dbPath } = await f.runPersistent("happy");
	const leaf = join(f.base, "sysfs/loom-direct-leaf");
	rmSync(leaf, { recursive: true, force: true });
	mkdirSync(leaf, { recursive: true });
	writeFileSync(join(leaf, "cgroup.events"), "populated 1\nfrozen 0\n");
	writeFileSync(join(leaf, "cgroup.kill"), "");
	const db = s.openDb(dbPath);
	try {
		const refused = await recoverDirectDomain(db, result.domain!.domainId, {
			cgroupParent: join(f.base, "sysfs"),
			allowFakeParent: true,
			timeoutMs: 400,
			controllerGone: true,
		});
		expect(refused.stopped).toBe(false);
		expect(refused.failure).toBe("cleanup");
		expect(readFileSync(join(leaf, "cgroup.kill"), "utf8")).toBe("");
		rmSync(leaf, { recursive: true, force: true });
		const missing = await recoverDirectDomain(db, result.domain!.domainId, {
			cgroupParent: join(f.base, "sysfs"),
			allowFakeParent: true,
			timeoutMs: 400,
			controllerGone: true,
		});
		expect(missing.stopped).toBe(false);
		expect(missing.failure).toBe("cleanup");
	} finally {
		db.close();
	}
	f.cleanup();
});

test("direct driver moved leaf never counts as drained", async () => {
	const f = directFixture();
	const result = await f.run("moved-leaf");
	expect(result.stopped).toBe(false);
	expect(result.failure).toBe("cleanup");
	f.cleanup();
});

test("direct recovery refuses while controller may be live", async () => {
	const f = directFixture();
	const { result, dbPath } = await f.runPersistent("happy");
	const leaf = join(f.base, "sysfs/loom-direct-leaf");
	writeFileSync(join(leaf, "cgroup.kill"), "");
	const db = s.openDb(dbPath);
	try {
		const refused = await recoverDirectDomain(db, result.domain!.domainId, {
			cgroupParent: join(f.base, "sysfs"),
			allowFakeParent: true,
			timeoutMs: 400,
		});
		expect(refused.stopped).toBe(false);
		expect(refused.failure).toBe("interrupted");
		expect(readFileSync(join(leaf, "cgroup.kill"), "utf8")).toBe("");
	} finally {
		db.close();
	}
	f.cleanup();
});

test("direct recovery refuses non-sysfs parent without the fake seam", async () => {
	const f = directFixture();
	const { result, dbPath } = await f.runPersistent("happy");
	const leaf = join(f.base, "sysfs/loom-direct-leaf");
	writeFileSync(join(leaf, "cgroup.kill"), "");
	const db = s.openDb(dbPath);
	try {
		const refused = await recoverDirectDomain(db, result.domain!.domainId, {
			cgroupParent: join(f.base, "sysfs"),
			timeoutMs: 400,
			controllerGone: true,
		});
		expect(refused.stopped).toBe(false);
		expect(refused.failure).toBe("backend");
		expect(readFileSync(join(leaf, "cgroup.kill"), "utf8")).toBe("");
	} finally {
		db.close();
	}
	f.cleanup();
});

test("direct driver anchored leaf removed by runtime counts as drained", async () => {
	const f = directFixture();
	const result = await f.run("vanish-leaf");
	expect(result.stopped).toBe(true);
	expect(result.failure).toBeNull();
	f.cleanup();
});

test("direct driver refuses launch when tool-calls budget is exhausted or unconfigured", async () => {
	const f = directFixture();
	const exhausted = await f.runBudget("happy", 1, 1);
	expect(exhausted.error).toContain("budget");
	expect(exhausted.domains).toBe(0);
	// Over-limit draw itself does not increment (no burn on denial draw).
	expect(exhausted.toolUsed).toBe(1);
	const unconfigured = await f.runBudget("happy", null, 0);
	expect(unconfigured.error).toContain("budget");
	expect(unconfigured.domains).toBe(0);
	const okRun = await f.runBudget("happy", 3, 1);
	expect(okRun.error).toBeNull();
	expect(okRun.result?.failure).toBeNull();
	expect(okRun.result?.domain).not.toBeNull();
	expect(okRun.result?.candidate).not.toBeNull();
	expect(okRun.result?.stopped).toBe(true);
	expect(okRun.toolUsed).toBe(3);
	f.cleanup();
});

test("direct driver records time-ms actuals after launch when configured", async () => {
	const f = directFixture();
	const { result, timeUsed, toolUsed } = await f.runTimed();
	expect(result.failure).toBeNull();
	expect(result.stopped).toBe(true);
	expect(timeUsed).toBeGreaterThan(0);
	// Admission authorize draw + explicit launch meter draw.
	expect(toolUsed).toBe(2);
	f.cleanup();
});

test("direct driver metering failure withholds the candidate", async () => {
	const f = directFixture();
	const result = await f.runTimedCorrupt();
	expect(result.failure).toBe("backend");
	expect(result.candidate).toBeNull();
	f.cleanup();
});

test("direct driver worker early exit is a worker failure, still stopped", async () => {
	const f = directFixture();
	const result = await f.run("exit64");
	expect(result.failure).toBe("worker");
	expect(result.candidate).toBeNull();
	expect(result.stopped).toBe(true);
});

test("direct driver ready timeout kills the process and leaf", async () => {
	const f = directFixture();
	const result = await f.run("never-ready");
	expect(result.failure).toBe("ready");
	expect(result.stopped).toBe(true);
});

test("direct driver rejects v1 input and bad preflight before admission", async () => {
	const f = directFixture();
	const db = ready();
	try {
		await expect(
			runDirectDomain(
				db,
				ctx,
				{
					domainId: "00000000-0000-4000-8000-000000000053",
					endpoint: "unix:///fixture/docker.sock",
					config: f.input.config,
					deadlineMs: Date.now() + 60000,
					authority: { kind: "root" },
				},
				policy,
				{
					artifactRootfs: join(f.base, "rootfs"),
					cgroupParent: join(f.base, "sysfs"),
					seccompProfile: seccomp,
					hostUid: 1000,
					subuidBase: 100000,
					stateRoot: join(f.base, "state"),
				},
			),
		).rejects.toThrow("backend");
		expect(s.listDomains(db)).toEqual([]);
	} finally {
		db.close();
	}
	const db2 = ready();
	try {
		await expect(
			runDirectDomain(db2, ctx, f.input, policy, {
				artifactRootfs: join(f.base, "missing-rootfs"),
				cgroupParent: join(f.base, "sysfs"),
				seccompProfile: seccomp,
				hostUid: 1000,
				subuidBase: 100000,
				stateRoot: join(f.base, "state"),
			}),
		).rejects.toThrow("preflight");
		expect(s.listDomains(db2)).toEqual([]);
	} finally {
		db2.close();
		f.cleanup();
	}
});

test("direct driver real mode requires ext4 workspace proof before admission", async () => {
	const f = directFixture();
	const uid = process.getuid?.() ?? 1000;
	const base = {
		artifactRootfs: join(f.base, "rootfs"),
		cgroupParent: `/sys/fs/cgroup/user.slice/user-${uid}.slice/user@${uid}.service/app.slice`,
		seccompProfile: seccomp,
		hostUid: 1000,
		subuidBase: 100000,
		stateRoot: join(f.base, "state"),
	};
	const db = ready();
	try {
		await expect(
			runDirectDomain(db, ctx, f.input, policy, base),
		).rejects.toThrow("preflight");
		expect(s.listDomains(db)).toEqual([]);
	} finally {
		db.close();
	}
	const db2 = ready();
	try {
		await expect(
			runDirectDomain(db2, ctx, f.input, policy, {
				...base,
				workspaceMount: join(f.base, "sysfs"),
				workspaceImage: join(f.base, "rootfs"),
			}),
		).rejects.toThrow("preflight");
		expect(s.listDomains(db2)).toEqual([]);
	} finally {
		db2.close();
		f.cleanup();
	}
});

test("direct driver rejects tampered rootfs and wrong seccomp pin preflight", async () => {
	const f = directFixture();
	try {
		const evil = join(f.base, "rootfs", "evil");
		writeFileSync(evil, "x");
		await expect(f.run("happy")).rejects.toThrow("preflight");
		await expect(f.run("happy", { artifactRootfs: evil })).rejects.toThrow(
			"preflight",
		);
	} finally {
		f.cleanup();
	}
	const g = directFixture();
	try {
		const notDir = join(g.base, "not-dir");
		writeFileSync(notDir, "x");
		await expect(g.run("happy", { cgroupParent: notDir })).rejects.toThrow(
			"preflight",
		);
		await expect(
			g.run("happy", { timeouts: { readyTimeoutMs: -1 } }),
		).rejects.toThrow("preflight");
		await expect(
			g.run("happy", { seccompSha256: `sha256:${"0".repeat(64)}` }),
		).rejects.toThrow("preflight");
	} finally {
		g.cleanup();
	}
});

test("direct driver bad protocol fails closed", async () => {
	for (const mode of [
		"bad-protocol",
		"scalar-json",
		"oversize-line",
		"oversize-frame",
		"unknown-msg",
	]) {
		const f = directFixture();
		try {
			const result = await f.run(mode);
			expect(result.failure).toBe("protocol");
			expect(result.stopped).toBe(true);
		} finally {
			f.cleanup();
		}
	}
});

test("direct driver fails closed when spawn throws or lease drops before ready", async () => {
	const f = directFixture();
	try {
		const spawnErr = await f.run("happy", {
			spawnProcess: () => {
				throw new Error("spawn boom");
			},
		});
		expect(spawnErr.failure).toBe("create");
		expect(spawnErr.stopped).toBe(false);
	} finally {
		f.cleanup();
	}
	const g = directFixture();
	try {
		const { db, realCtx } = g.readyReal();
		const inner = g.fakeSpawn("never-ready");
		try {
			const dropped = await runDirectDomain(
				db,
				realCtx,
				{ ...g.input, domainId: crypto.randomUUID() },
				policy,
				{
					artifactRootfs: join(g.base, "rootfs"),
					cgroupParent: join(g.base, "sysfs"),
					seccompProfile: seccomp,
					seccompSha256: canonicalJsonSha256(seccomp),
					hostUid: 1000,
					subuidBase: 100000,
					stateRoot: join(g.base, "state"),
					spawnProcess: () => {
						setTimeout(() => {
							s.releaseWorkspaceLease(db, {
								workspace: realCtx.workspace,
								owner: realCtx.owner,
								epoch: realCtx.epoch,
								nowMs: Date.now(),
							});
						}, 20);
						return inner();
					},
					timeouts: {
						readyTimeoutMs: 1500,
						stopGraceMs: 800,
						leafEmptyTimeoutMs: 400,
					},
				},
			);
			expect(dropped.failure).toBe("interrupted");
			expect(dropped.stopped).toBe(true);
		} finally {
			db.close();
		}
	} finally {
		g.cleanup();
	}
});

test("direct restore requires cgroup absence, valid proof, clean run/workspace state, and preserves dirty workspace", async () => {
	const f = directFixture();
	try {
		const { result, dbPath } = await f.runPersistent("happy");
		const domainId = result.domain!.domainId;
		const leaf = join(f.base, "sysfs/loom-direct-leaf");
		writeFileSync(join(leaf, "cgroup.events"), "populated 1\nfrozen 0\n");
		writeFileSync(join(leaf, "cgroup.kill"), "");
		const watcher = setInterval(() => {
			try {
				if (readFileSync(join(leaf, "cgroup.kill"), "utf8").trim() === "1") {
					writeFileSync(join(leaf, "cgroup.events"), "populated 0\nfrozen 0\n");
					clearInterval(watcher);
				}
			} catch {}
		}, 20);
		const db = s.openExistingDb(dbPath);
		try {
			const recovered = await recoverDirectDomain(db, domainId, {
				cgroupParent: join(f.base, "sysfs"),
				allowFakeParent: true,
				timeoutMs: 2000,
				controllerGone: true,
			});
			clearInterval(watcher);
			expect(recovered.stopped).toBe(true);

			// Hand off lease to successor epoch 2.
			const domain = recovered.domain;
			expect(
				s.releaseWorkspaceLease(db, {
					workspace: domain.workspace,
					owner: domain.owner,
					epoch: domain.epoch,
				}),
			).toBe(true);
			const lease = s.acquireWorkspaceLease(db, {
				runId: domain.runId,
				workspace: domain.workspace,
				owner: "restore-operator",
				ttlMs: 60_000,
			});
			expect(lease.ok).toBe(true);
			if (!lease.ok) throw new Error("Expected successor lease");
			expect(lease.epoch).toBe(2);

			const baseReconcile = {
				cgroupParent: join(f.base, "sysfs"),
				allowFakeParent: true,
				controllerGone: true,
				actor: "human:operator",
				evidenceRef: "approval:restore-1",
				successorOwner: "restore-operator",
				successorEpoch: 2,
			};
			const reconcileDirect = (
				overrides: Partial<s.DirectReconcileOptions> = {},
			) =>
				reconcileDirectDomain(db, domainId, { ...baseReconcile, ...overrides });

			// Leaf still exists -> must refuse and keep fence in place.
			expect(() => reconcileDirect()).toThrow(/exists/);
			expect(s.auditUnresolvedDomains(db).fenced).toBe(true);

			// Recreated scope path -> must refuse.
			rmSync(leaf, { recursive: true, force: true });
			const scope = `${leaf}.scope`;
			mkdirSync(scope, { recursive: true });
			expect(() => reconcileDirect()).toThrow(/exists/);
			rmSync(scope, { recursive: true, force: true });

			// Inspection error on cgroupParent (unreadable / missing) -> refuses.
			expect(() =>
				reconcileDirect({ cgroupParent: join(f.base, "missing-sysfs") }),
			).toThrow(/inspection/);
			const blockedParent = join(f.base, "blocked-sysfs");
			mkdirSync(blockedParent, { mode: 0o700 });
			chmodSync(blockedParent, 0o000);
			try {
				if (process.geteuid?.() !== 0) {
					expect(() =>
						reconcileDirect({ cgroupParent: blockedParent }),
					).toThrow(/absence/);
				}
			} finally {
				chmodSync(blockedParent, 0o700);
			}

			// Non-sysfs parent without allowFakeParent -> refuses.
			expect(() => reconcileDirect({ allowFakeParent: false })).toThrow(
				/cgroup parent/,
			);

			// Missing controller attestation -> must refuse.
			expect(() => reconcileDirect({ controllerGone: false })).toThrow(
				/Controller death/,
			);

			// Clean absence -> reconciles while keeping last event unknown.
			const reconciled = reconcileDirect();
			expect(reconciled.events.at(-1)?.kind).toBe("unknown");
			expect(reconciled.unresolved).toBe(true);
			expect(reconciled.reconciliation).toMatchObject({
				domainId,
				actor: "human:operator",
				successorEpoch: 2,
			});
			expect(s.auditUnresolvedDomains(db).fenced).toBe(false);

			// Competing disposition with different actor/evidence rejected.
			expect(() =>
				reconcileDirect({
					actor: "human:other",
					evidenceRef: "approval:restore-2",
				}),
			).toThrow(/Conflicting/);

			// Reusing dirty workspaceRoot is rejected, while fresh empty workspaceRoot2 succeeds end-to-end.
			const dirtyReuse = {
				...f.input,
				domainId: crypto.randomUUID(),
				cgroupLeaf: "loom-direct-leaf-2",
			};
			await expect(
				runDirectDomain(
					db,
					{
						runId: domain.runId,
						threadId: domain.threadId,
						workspace: domain.workspace,
						owner: "restore-operator",
						epoch: 2,
					},
					dirtyReuse,
					policy,
					{
						artifactRootfs: join(f.base, "rootfs"),
						cgroupParent: join(f.base, "sysfs"),
						seccompProfile: seccomp,
						seccompSha256: canonicalJsonSha256(seccomp),
						hostUid: 1000,
						subuidBase: 100000,
						stateRoot: join(f.base, "state2"),
						spawnProcess: () => {
							throw new Error("should not spawn");
						},
					},
				),
			).rejects.toThrow("preflight");

			const freshWork = join(f.base, "work-successor");
			mkdirSync(freshWork, { mode: 0o700 });
			const succLeaf = join(f.base, "sysfs/loom-direct-leaf-succ");
			const succInput = {
				...f.input,
				domainId: crypto.randomUUID(),
				cgroupLeaf: "loom-direct-leaf-succ",
				config: {
					...f.input.config,
					workspaceRoot: freshWork,
				},
			};
			const succRes = await runDirectDomain(
				db,
				{
					runId: domain.runId,
					threadId: domain.threadId,
					workspace: domain.workspace,
					owner: "restore-operator",
					epoch: 2,
				},
				succInput,
				policy,
				{
					artifactRootfs: join(f.base, "rootfs"),
					cgroupParent: join(f.base, "sysfs"),
					seccompProfile: seccomp,
					seccompSha256: canonicalJsonSha256(seccomp),
					hostUid: 1000,
					subuidBase: 100000,
					stateRoot: join(f.base, "state2"),
					timeouts: {
						readyTimeoutMs: 1500,
						stopGraceMs: 800,
						leafEmptyTimeoutMs: 400,
					},
					spawnProcess: () => {
						mkdirSync(succLeaf, { recursive: true });
						writeFileSync(
							join(succLeaf, "cgroup.events"),
							"populated 1\nfrozen 0\n",
						);
						writeFileSync(join(succLeaf, "cgroup.kill"), "");
						const proc = Bun.spawn(
							[
								process.execPath,
								new URL("./fixtures/direct-worker.ts", import.meta.url)
									.pathname,
							],
							{
								stdin: "pipe",
								stdout: "pipe",
								stderr: "pipe",
								cwd: freshWork,
								env: {
									PATH: process.env.PATH ?? "/usr/bin:/bin",
									FAKE_WORKER_MODE: "happy",
								},
							},
						);
						const w = setInterval(() => {
							try {
								if (
									readFileSync(join(succLeaf, "cgroup.kill"), "utf8").trim() ===
									"1"
								) {
									writeFileSync(
										join(succLeaf, "cgroup.events"),
										"populated 0\nfrozen 0\n",
									);
									clearInterval(w);
								}
							} catch {}
						}, 20);
						return proc as unknown as DirectProcess;
					},
				},
			);
			expect(succRes.failure).toBeNull();
			expect(succRes.stopped).toBe(true);
			expect(succRes.candidate?.sha256).toBe(
				createHash("sha256")
					.update(readFileSync(join(freshWork, "candidate.txt")))
					.digest("hex"),
			);
			// Original domain history and dirty workspace evidence remain intact.
			expect(s.getDomain(db, domainId)?.events).toEqual(
				recovered.domain.events,
			);
			expect(existsSync(join(f.workspaceRoot, "candidate.txt"))).toBe(true);
		} finally {
			clearInterval(watcher);
			db.close();
		}
	} finally {
		f.cleanup();
	}
});

test("reconcileDirectDomain refuses unqualified non-recovered unknown observation", async () => {
	const f = directFixture();
	try {
		const { result, dbPath } = await f.runPersistent("happy");
		const domainId = result.domain!.domainId;
		const db = s.openExistingDb(dbPath);
		try {
			const domain = result.domain!;
			s.releaseWorkspaceLease(db, {
				workspace: domain.workspace,
				owner: domain.owner,
				epoch: domain.epoch,
			});
			s.acquireWorkspaceLease(db, {
				runId: domain.runId,
				workspace: domain.workspace,
				owner: "restore-operator",
				ttlMs: 60_000,
			});
			expect(() =>
				reconcileDirectDomain(db, domainId, {
					cgroupParent: join(f.base, "sysfs"),
					allowFakeParent: true,
					controllerGone: true,
					actor: "human:operator",
					evidenceRef: "approval:unqualified",
					successorOwner: "restore-operator",
					successorEpoch: 2,
				}),
			).toThrow(/recovery proof/);
		} finally {
			db.close();
		}
	} finally {
		f.cleanup();
	}
});

test("recoverDirectDomain fails closed on missing, v1, fake parent, and still-populated leaves", async () => {
	const f = directFixture();
	try {
		const { result, dbPath } = await f.runPersistent("happy");
		const domainId = result.domain!.domainId;
		const leaf = join(f.base, "sysfs/loom-direct-leaf");
		writeFileSync(join(leaf, "cgroup.events"), "populated 1\nfrozen 0\n");
		writeFileSync(join(leaf, "cgroup.kill"), "");
		const db = s.openExistingDb(dbPath);
		try {
			await expect(
				recoverDirectDomain(db, crypto.randomUUID(), {
					cgroupParent: join(f.base, "sysfs"),
					allowFakeParent: true,
					controllerGone: true,
				}),
			).rejects.toThrow("backend");
			const badParent = await recoverDirectDomain(db, domainId, {
				cgroupParent: join(f.base, "sysfs"),
				controllerGone: true,
			});
			expect(badParent.stopped).toBe(false);
			expect(badParent.failure).toBe("backend");
			const stillPopulated = await recoverDirectDomain(db, domainId, {
				cgroupParent: join(f.base, "sysfs"),
				allowFakeParent: true,
				controllerGone: true,
				timeoutMs: 30,
			});
			expect(stillPopulated.stopped).toBe(false);
			expect(stillPopulated.failure).toBe("cleanup");
			const v1Id = "00000000-0000-4000-8000-000000000052";
			const v1Db = ready();
			try {
				s.admitDomain(
					v1Db,
					ctx,
					{
						domainId: v1Id,
						endpoint: "unix:///fixture/docker-sock",
						config: v2Input.config,
						deadlineMs: 10000,
						authority: { kind: "root" },
					},
					policy,
				);
				const v1Res = await recoverDirectDomain(v1Db, v1Id, {
					cgroupParent: join(f.base, "sysfs"),
					allowFakeParent: true,
					controllerGone: true,
				});
				expect(v1Res.stopped).toBe(false);
				expect(v1Res.failure).toBe("backend");
			} finally {
				v1Db.close();
			}
		} finally {
			db.close();
		}
	} finally {
		f.cleanup();
	}
});
