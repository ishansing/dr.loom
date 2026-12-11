import { expect, test } from "bun:test";
import * as s from "../src/index.ts";
import { buildDirectBundleConfig } from "../src/runner-direct.ts";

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
				cgroupParent: "/etc/cgroup",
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
