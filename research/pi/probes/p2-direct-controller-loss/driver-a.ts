// Step-2 controller-loss spike, driver process A (lab only, see report57).
// Admits a v2 direct domain, builds the bundle, spawns `crun run`, records
// the cgroup leaf identity (dev+ino) to $SPIKE_BASE/identity.json, then
// sleeps. The harness kills A (and optionally the crun client) with SIGKILL;
// recover.py then re-establishes generation identity cross-process.
// Requires: SPIKE_ROOTFS, SPIKE_SECCOMP, SPIKE_BASE (private dirs).
import { createHash, randomUUID } from "node:crypto";
import {
	constants,
	fstatSync,
	mkdirSync,
	openSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import * as s from "../../../../src/index.ts";
import { buildDirectBundleConfig } from "../../../../src/runner-direct.ts";

const ROOTFS = process.env.SPIKE_ROOTFS!;
const SECCOMP = process.env.SPIKE_SECCOMP!;
const BASE = process.env.SPIKE_BASE!;
const uid = process.getuid!();
mkdirSync(join(BASE, "input"), { recursive: true });
mkdirSync(join(BASE, "work"), { recursive: true });
const worker = `
process.on("SIGTERM", () => {});
const { spawn } = require("node:child_process");
spawn(process.execPath, ["-e", "process.on('SIGTERM',()=>{}); setInterval(()=>{},1000)"], { stdio: "ignore", detached: true }).unref();
process.stdout.write("spike-init-ready\\n");
setInterval(() => {}, 1000);
`;
writeFileSync(join(BASE, "input/spike-worker.ts"), worker, { mode: 0o644 });
const ctx = {
	runId: `spike-${randomUUID()}`,
	threadId: "main",
	workspace: "/fixture/project",
	owner: "supervisor",
	epoch: 1,
	nowMs: Date.now(),
};
const db = s.openDb(join(BASE, "loom.sqlite"));
s.initSchema(db);
s.acquireWorkspaceLease(db, {
	runId: ctx.runId,
	workspace: ctx.workspace,
	owner: ctx.owner,
	ttlMs: 600000,
	nowMs: ctx.nowMs,
});
s.initRun(
	db,
	{
		runId: ctx.runId,
		runbook: "spike2",
		goal: "controller-loss spike",
		scale: "small",
		frameworkCommit: "a".repeat(40),
		frameworkVersion: "2.1.0",
		frameworkLockSha256: "b".repeat(64),
	},
	ctx,
);
s.setBudgetLimit(db, { runId: ctx.runId, kind: "tool-calls", limit: 10 });
const policy: s.PolicyConfig = {
	defaultEffect: "deny",
	rules: [
		{ scope: "global", tool: "runner.launch", pattern: "*", effect: "allow" },
	],
};
const subuidBase = Number(
	readFileSync("/etc/subuid", "utf8")
		.split("\n")
		.find((l: string) => l.startsWith(`${process.env.USER}:`))
		?.split(":")[1],
);
const domainId = randomUUID();
const leaf = `loom-spike-${domainId.slice(0, 8)}`;
const admitted = s.admitDomain(
	db,
	ctx,
	{
		domainId,
		endpoint: `crun://${join(BASE, "endpoint")}`,
		config: {
			inputRoot: join(BASE, "input"),
			workspaceRoot: join(BASE, "work"),
			workerSha256: createHash("sha256").update(worker).digest("hex"),
		},
		deadlineMs: Date.now() + 600000,
		authority: { kind: "root" },
		profileVersion: 2,
		backend: "crun",
		artifactDigest: `sha256:${"0".repeat(64)}`,
		cgroupLeaf: leaf,
	},
	policy,
);
if (!admitted.domain) throw new Error("admission refused");
const cgroupParent = `/sys/fs/cgroup/user.slice/user-${uid}.slice/user@${uid}.service/app.slice`;
const cfg = buildDirectBundleConfig(admitted.domain, {
	artifactRootfs: ROOTFS,
	cgroupParent,
	seccompProfile: JSON.parse(readFileSync(SECCOMP, "utf8")),
	hostUid: uid,
	subuidBase,
}) as Record<string, any>;
cfg.process.args = [
	"/usr/local/bin/bun",
	"--no-env-file",
	"/input/spike-worker.ts",
];
mkdirSync(join(BASE, "bundle"), { recursive: true });
mkdirSync(join(BASE, "crun-state"), { recursive: true });
writeFileSync(join(BASE, "bundle/config.json"), JSON.stringify(cfg));
const containerId = createHash("sha256").update(domainId).digest("hex");
const proc = Bun.spawn(
	[
		"crun",
		"--root",
		join(BASE, "crun-state"),
		"run",
		"--bundle",
		join(BASE, "bundle"),
		containerId,
	],
	{
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
		env: { PATH: "/usr/local/bin:/usr/bin:/bin" },
	},
);
const leafDir = join(cgroupParent, leaf);
let identity: Record<string, unknown> | null = null;
for (let i = 0; i < 250 && !identity; i++) {
	try {
		const fd = openSync(
			leafDir,
			constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
		);
		const st = fstatSync(fd, { bigint: true });
		identity = {
			leafDir,
			dev: String(st.dev),
			ino: String(st.ino),
			containerId,
			crunState: join(BASE, "crun-state"),
			clientPid: proc.pid,
		};
	} catch {
		await Bun.sleep(20);
	}
}
if (!identity) throw new Error("leaf never appeared");
writeFileSync(join(BASE, "identity.json"), JSON.stringify(identity, null, 1));
console.log(`SPIKE_READY ${JSON.stringify(identity)}`);
await Bun.sleep(3600_000);
