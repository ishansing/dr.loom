// Lab-gated direct-driver eval. Requires explicit LOOM_LAB_DIRECT_* env:
//   LOOM_LAB_DIRECT_ROOTFS   verified artifact rootfs (dir)
//   LOOM_LAB_DIRECT_SECCOMP  adapted OCI seccomp profile JSON file
//   LOOM_LAB_DIRECT_STATE    private throwaway state dir (created if absent)
//   LOOM_LAB_WORKSPACE_MOUNT mounted ext4 workspace (loop image)
//   LOOM_LAB_WORKSPACE_IMAGE 2 GiB workspace image file backing the mount
//   LOOM_LAB_DIRECT_ROOTFS_SHA256 expected rootfs manifest hash (64-hex)
//   LOOM_LAB_DIRECT_SECCOMP_SHA256 expected canonical seccomp hash (64-hex)
// Optional: LOOM_LAB_KEEP=1 keeps state on success for inspection.
import { createHash, randomUUID } from "node:crypto";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import * as s from "../../../../src/index.ts";
import { runDirectDomain } from "../../../../src/runner-direct.ts";

const rootfs = process.env.LOOM_LAB_DIRECT_ROOTFS;
const seccompPath = process.env.LOOM_LAB_DIRECT_SECCOMP;
const stateBase = process.env.LOOM_LAB_DIRECT_STATE;
const workspaceMount = process.env.LOOM_LAB_WORKSPACE_MOUNT;
const workspaceImage = process.env.LOOM_LAB_WORKSPACE_IMAGE;
const pin = (v: string | undefined) =>
	v?.startsWith("sha256:") ? v.slice(7) : v;
const expectedRootfsSha = pin(process.env.LOOM_LAB_DIRECT_ROOTFS_SHA256);
const expectedSeccompSha = pin(process.env.LOOM_LAB_DIRECT_SECCOMP_SHA256);
if (
	!rootfs ||
	!seccompPath ||
	!stateBase ||
	!workspaceMount ||
	!workspaceImage ||
	!expectedRootfsSha ||
	!/^[a-f0-9]{64}$/.test(expectedRootfsSha) ||
	!expectedSeccompSha ||
	!/^[a-f0-9]{64}$/.test(expectedSeccompSha)
)
	throw new Error(
		"Explicit LOOM_LAB_DIRECT_*/WORKSPACE env incl. ROOTFS/SECCOMP SHA256 pins required (lab eval only)",
	);

const uid = process.getuid!();
const state = mkdtempSync(join(stateBase, "direct-"));
let keep = process.env.LOOM_LAB_KEEP === "1";
try {
	mkdirSync(state, { recursive: true });
	const inputRoot = join(state, "input");
	const workspaceRoot = mkdtempSync(join(workspaceMount, "work-"));
	mkdirSync(inputRoot, { mode: 0o755 });
	const workerBytes = Buffer.from(`
import { createHash } from "node:crypto";
import { readSync, writeFileSync, writeSync } from "node:fs";
process.on("SIGTERM", () => {});
const NL = String.fromCharCode(10);
writeSync(1, JSON.stringify({ version: 1, type: "ready", seq: 1 }) + NL);
const chunk = Buffer.alloc(4096);
const buf = Buffer.alloc(8192);
let used = 0;
let started = false;
while (true) {
  const size = readSync(0, chunk, 0, chunk.length, null);
  if (!size) process.exit(64);
  for (let i = 0; i < size; i++) {
    const byte = chunk[i];
    buf[used++] = byte;
    if (byte !== 10) continue;
    const line = buf.subarray(0, used - 1).toString();
    used = 0;
    let cmd;
    try { cmd = JSON.parse(line); } catch { process.exit(64); }
    if (cmd.type === "stop") process.exit(0);
    if (cmd.type !== "start" || started) process.exit(64);
    started = true;
    const content = "greenfield candidate" + NL;
    writeFileSync("candidate.txt", content, { flag: "wx", mode: 0o640 });
    writeFileSync("notes.txt", "greenfield notes" + NL, { flag: "wx", mode: 0o640 });
    const sha256 = createHash("sha256").update(content).digest("hex");
    writeSync(1, JSON.stringify({ version: 1, type: "candidate-proposed", seq: 2, path: "candidate.txt", sha256 }) + NL);
  }
}
`);
	writeFileSync(join(inputRoot, "worker.ts"), workerBytes, { mode: 0o644 });
	const subuidLine = readFileSync("/etc/subuid", "utf8")
		.split("\n")
		.find((l) => l.startsWith(`${process.env.USER}:`));
	const subuidBase = Number(subuidLine?.split(":")[1]);
	if (!Number.isSafeInteger(subuidBase))
		throw new Error("No subordinate uid range for operator");
	const subordinateHostId = subuidBase + 65532 - 1;
	for (const args of [["-m", `u:${subordinateHostId}:rwx`, workspaceRoot]]) {
		const child = Bun.spawnSync(["/usr/bin/setfacl", ...args], {
			env: {},
			stdout: "pipe",
			stderr: "pipe",
		});
		if (child.exitCode !== 0) throw new Error("ACL provisioning failed");
	}
	const aclDefault = Bun.spawnSync(
		["/usr/bin/setfacl", "-d", "-m", `u:${uid}:r--,m::r--`, workspaceRoot],
		{ env: {}, stdout: "pipe", stderr: "pipe" },
	);
	if (aclDefault.exitCode !== 0)
		throw new Error("Default ACL provisioning failed");

	const now = Date.now();
	const ctx = {
		runId: `direct-${randomUUID()}`,
		threadId: "main",
		workspace: "/fixture/project",
		owner: "supervisor",
		epoch: 1,
		nowMs: now,
	};
	const db = s.openDb(join(state, "loom.sqlite"));
	s.initSchema(db);
	s.acquireWorkspaceLease(db, {
		runId: ctx.runId,
		workspace: ctx.workspace,
		owner: ctx.owner,
		ttlMs: 600000,
		nowMs: now,
	});
	s.initRun(
		db,
		{
			runId: ctx.runId,
			runbook: "direct-eval",
			goal: "Lab-gated direct driver eval",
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
	const cgroupParent = `/sys/fs/cgroup/user.slice/user-${uid}.slice/user@${uid}.service/app.slice`;
	let result: Awaited<ReturnType<typeof runDirectDomain>>;
	try {
		result = await runDirectDomain(
			db,
			ctx,
			{
				domainId: randomUUID(),
				endpoint: `crun://${join(state, "crun-endpoint")}`,
				config: {
					inputRoot,
					workspaceRoot,
					workerSha256: createHash("sha256").update(workerBytes).digest("hex"),
				},
				deadlineMs: now + 120000,
				authority: { kind: "root" },
				profileVersion: 2,
				backend: "crun",
				artifactDigest: `sha256:${expectedRootfsSha}`,
				cgroupLeaf: `loom-direct-${randomUUID().slice(0, 8)}`,
			},
			policy,
			{
				artifactRootfs: rootfs,
				cgroupParent,
				seccompProfile: JSON.parse(readFileSync(seccompPath, "utf8")),
				seccompSha256: expectedSeccompSha,
				hostUid: uid,
				subuidBase,
				stateRoot: join(state, "driver-state"),
				workspaceMount,
				workspaceImage,
				...(process.env.LOOM_LAB_CGROUP_MANAGER === "systemd"
					? { cgroupManager: "systemd" as const }
					: {}),
			},
		);
	} catch (error) {
		console.log(JSON.stringify({ blocked: String(error) }));
		throw error;
	}
	const candidatePath = join(workspaceRoot, "candidate.txt");
	let candidateStat: ReturnType<typeof statSync> | null = null;
	try {
		candidateStat = statSync(candidatePath);
	} catch {}
	const summary = {
		failure: result.failure,
		stopped: result.stopped,
		candidateShaOk:
			candidateStat !== null &&
			result.candidate?.sha256 ===
				createHash("sha256").update(readFileSync(candidatePath)).digest("hex"),
		candidateUid: candidateStat?.uid ?? null,
		candidateGid: candidateStat?.gid ?? null,
		events: result.domain?.events.map((e) => e.kind),
	};
	let notesShaOk = false;
	try {
		const notesBytes = readFileSync(join(workspaceRoot, "notes.txt"));
		notesShaOk =
			createHash("sha256").update(notesBytes).digest("hex") ===
			createHash("sha256").update("greenfield notes\n").digest("hex");
	} catch {}
	console.log(JSON.stringify({ ...summary, notesShaOk }));
	db.close();
	if (
		result.failure !== null ||
		!result.stopped ||
		!summary.candidateShaOk ||
		!notesShaOk
	) {
		keep = true;
		process.exitCode = 1;
	}
} finally {
	if (!keep) rmSync(state, { recursive: true, force: true });
}
