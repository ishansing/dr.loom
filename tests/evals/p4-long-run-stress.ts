import { createHash, randomUUID } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import * as s from "../../src/index.ts";
import { runDirectDomain } from "../../src/runner-direct.ts";

// Lab-gated packet-65 production-profile stress cell (SPEC activation,
// staged execution): (a) heartbeat domain held to its deadline must fail
// closed as "deadline" with anchored stop; (b) stepped allocation toward
// the 4096 MiB cap must record a failure class with the host surviving.
// A greenfield successor must pass after each cell. Skips cleanly without
// LOOM_LAB_LONG_RUN=1 + full LOOM_LAB_DIRECT_* pins. The deadline cell
// defaults to the profile maxWallMs (1,200,000); override with
// LOOM_LAB_STRESS_DEADLINE_MS for scaled smokes (recorded in the summary).

const required = [
	"LOOM_LAB_DIRECT_ROOTFS",
	"LOOM_LAB_DIRECT_SECCOMP",
	"LOOM_LAB_DIRECT_STATE",
	"LOOM_LAB_WORKSPACE_MOUNT",
	"LOOM_LAB_WORKSPACE_IMAGE",
	"LOOM_LAB_DIRECT_ROOTFS_SHA256",
	"LOOM_LAB_DIRECT_SECCOMP_SHA256",
] as const;

if (
	process.env.LOOM_LAB_LONG_RUN !== "1" ||
	required.some((name) => !process.env[name])
) {
	console.log(
		JSON.stringify({
			skipped: true,
			reason:
				"set LOOM_LAB_LONG_RUN=1 plus full LOOM_LAB_DIRECT_*/WORKSPACE pins; no domain launched",
		}),
	);
	process.exit(0);
}

const DEADLINE_MS = Number(
	process.env.LOOM_LAB_STRESS_DEADLINE_MS ?? "1200000",
);
if (
	!Number.isSafeInteger(DEADLINE_MS) ||
	DEADLINE_MS < 1000 ||
	DEADLINE_MS > 1200000
)
	throw new Error("LOOM_LAB_STRESS_DEADLINE_MS must be 1000..1200000");

// 4096 MiB domain cap + 2048 MiB host reserve (SPEC stress packet).
const MIN_MEM_AVAILABLE_MIB = 6144;

const stateBase = process.env.LOOM_LAB_DIRECT_STATE!;
const stateDir = join(stateBase, `stress-${randomUUID()}`);
mkdirSync(stateDir, { mode: 0o700 });
const uid = process.getuid!();
const cgroupParent = `/sys/fs/cgroup/user.slice/user-${uid}.slice/user@${uid}.service/app.slice`;
const username = userInfo().username;
const subuidLine = readFileSync("/etc/subuid", "utf8")
	.split("\n")
	.find(
		(line) => line.startsWith(`${username}:`) || line.startsWith(`${uid}:`),
	);
const subuidBase = Number(subuidLine?.split(":")[1]);
if (!Number.isSafeInteger(subuidBase) || subuidBase <= 0)
	throw new Error("Missing subordinate UID mapping");
const workerUid = subuidBase + 65532 - 1;

function memAvailableMiB(): number {
	const line = readFileSync("/proc/meminfo", "utf8")
		.split("\n")
		.find((l) => l.startsWith("MemAvailable:"));
	const kib = Number(line?.split(/\s+/)[1]);
	if (!Number.isSafeInteger(kib)) throw new Error("MemAvailable unreadable");
	return Math.floor(kib / 1024);
}

function guardHostMemory(phase: string): number {
	const available = memAvailableMiB();
	if (available < MIN_MEM_AVAILABLE_MIB)
		throw new Error(
			`Host MemAvailable ${available} MiB below ${MIN_MEM_AVAILABLE_MIB} MiB guard (${phase})`,
		);
	return available;
}

const PREAMBLE = `
import { appendFileSync, readSync, writeSync } from "node:fs";
process.on("SIGTERM", () => {});
const NL = String.fromCharCode(10);
writeSync(1, JSON.stringify({ version: 1, type: "ready", seq: 1 }) + NL);
const byte = Buffer.alloc(1);
let frame = "";
while (frame.length < 8192) {
  if (readSync(0, byte, 0, 1, null) !== 1) process.exit(64);
  if (byte[0] === 10) break;
  frame += byte.toString("latin1");
}
if (JSON.parse(frame).type !== "start") process.exit(64);
`;

const DEADLINE_WORKER = `${PREAMBLE}
let steps = 0;
setInterval(() => appendFileSync("heartbeat.log", String(++steps) + NL), 100);
`;

const MEMORY_WORKER = `${PREAMBLE}
const held = [];
setInterval(() => {
  const buf = Buffer.alloc(256 * 1024 * 1024, 0x61);
  held.push(buf);
  appendFileSync("heartbeat.log", String(held.length) + NL);
}, 200);
`;

function acl(args: string[]): void {
	const child = Bun.spawnSync(["/usr/bin/setfacl", ...args], {
		stdout: "pipe",
		stderr: "pipe",
	});
	if (child.exitCode !== 0)
		throw new Error(`setfacl failed: ${args.join(" ")}`);
}

function makeWorkspace(): string {
	const root = mkdtempSync(
		join(process.env.LOOM_LAB_WORKSPACE_MOUNT!, "work-"),
	);
	acl(["-m", `u:${workerUid}:rwx`, root]);
	acl(["-d", "-m", `u:${uid}:r--,m::r--`, root]);
	return root;
}

function pin(v: string): string {
	return v.startsWith("sha256:") ? v.slice(7) : v;
}

type Cell = {
	mode: "deadline" | "memory";
	failure: string | null;
	stopped: boolean;
	durationMs: number;
	heartbeatSteps: number;
};

function heartbeatSteps(workspaceRoot: string): number {
	const path = join(workspaceRoot, "heartbeat.log");
	if (!existsSync(path)) return 0;
	const steps = readFileSync(path, "utf8")
		.split("\n")
		.map((line) => Number(line.trim()))
		.filter((n) => Number.isSafeInteger(n) && n > 0);
	return steps.length ? Math.max(...steps) : 0;
}

function leftoverScopeCount(): number | null {
	try {
		return readdirSync(cgroupParent).filter((name) =>
			name.startsWith("loom-direct-"),
		).length;
	} catch {
		return null;
	}
}

async function runCell(
	mode: Cell["mode"],
	worker: string,
	deadlineMs: number,
): Promise<Cell> {
	const cellDir = join(stateDir, mode);
	mkdirSync(cellDir, { mode: 0o700 });
	const inputRoot = join(cellDir, "input");
	mkdirSync(inputRoot, { recursive: true });
	writeFileSync(join(inputRoot, "worker.ts"), worker, { mode: 0o600 });
	acl(["--set", `u::rwx,u:${workerUid}:r-x,g::---,m::r-x,o::---`, inputRoot]);
	acl([
		"--set",
		`u::rw-,u:${workerUid}:r--,g::---,m::r--,o::---`,
		join(inputRoot, "worker.ts"),
	]);
	const runId = `stress-${mode}-${randomUUID()}`;
	const db = s.openDb(join(cellDir, "cell.sqlite"));
	s.initSchema(db);
	const ctx = {
		runId,
		threadId: "main",
		workspace: `/fixture/stress-${runId}`,
		owner: "supervisor",
		epoch: 1,
		nowMs: Date.now(),
	};
	const lease = s.acquireWorkspaceLease(db, {
		runId,
		workspace: ctx.workspace,
		owner: ctx.owner,
		ttlMs: Math.max(600000, deadlineMs + 120000),
		nowMs: ctx.nowMs,
	});
	if (!lease.ok) throw new Error(`${mode} lease failed`);
	s.initRun(
		db,
		{
			runId,
			runbook: "long-run-stress-cell",
			goal: `production-profile stress: ${mode}`,
			scale: "small",
			frameworkCommit: "a".repeat(40),
			frameworkVersion: "2.1.0",
			frameworkLockSha256: "b".repeat(64),
		},
		ctx,
	);
	s.setBudgetLimit(db, { runId, kind: "tool-calls", limit: 10 });
	const started = Date.now();
	const workspaceRoot = makeWorkspace();
	try {
		const result = await runDirectDomain(
			db,
			ctx,
			{
				domainId: randomUUID(),
				endpoint: `crun://${join(cellDir, "endpoint")}`,
				config: {
					inputRoot,
					workspaceRoot,
					workerSha256: createHash("sha256").update(worker).digest("hex"),
				},
				deadlineMs: started + deadlineMs,
				authority: { kind: "root" as const },
				profileVersion: 2 as const,
				backend: "crun" as const,
				artifactDigest: `sha256:${process.env.LOOM_LAB_DIRECT_ROOTFS_SHA256}`,
				cgroupLeaf: `loom-direct-${randomUUID().slice(0, 8)}`,
			},
			{
				defaultEffect: "deny",
				rules: [
					{
						scope: "global",
						tool: "runner.launch",
						pattern: "*",
						effect: "allow",
					},
				],
			},
			{
				artifactRootfs: process.env.LOOM_LAB_DIRECT_ROOTFS!,
				cgroupParent,
				seccompProfile: JSON.parse(
					readFileSync(process.env.LOOM_LAB_DIRECT_SECCOMP!, "utf8"),
				),
				seccompSha256: pin(process.env.LOOM_LAB_DIRECT_SECCOMP_SHA256!),
				hostUid: uid,
				subuidBase,
				stateRoot: join(cellDir, "driver-state"),
				workspaceMount: process.env.LOOM_LAB_WORKSPACE_MOUNT!,
				workspaceImage: process.env.LOOM_LAB_WORKSPACE_IMAGE!,
				...(process.env.LOOM_LAB_CGROUP_MANAGER === "systemd"
					? { cgroupManager: "systemd" as const }
					: {}),
			},
		);
		return {
			mode,
			failure: result.failure,
			stopped: result.stopped,
			durationMs: Date.now() - started,
			heartbeatSteps: heartbeatSteps(workspaceRoot),
		};
	} finally {
		db.close();
	}
}

function successor(): { ok: boolean; failure: string | null } {
	const child = Bun.spawnSync(
		[
			process.execPath,
			join(
				import.meta.dir,
				"../../research/pi/probes/p3-crash-golden/greenfield-driver.ts",
			),
		],
		{
			env: { ...process.env },
			stdout: "pipe",
			stderr: "pipe",
			timeout: 300_000,
		},
	);
	let summary: Record<string, unknown> = {};
	try {
		summary = JSON.parse(
			child.stdout.toString().trim().split("\n").at(-1) ?? "{}",
		);
	} catch {}
	return {
		ok:
			child.exitCode === 0 &&
			summary.failure === null &&
			summary.stopped === true &&
			summary.candidateShaOk === true &&
			summary.notesShaOk === true,
		failure: typeof summary.failure === "string" ? summary.failure : null,
	};
}

const memBefore = guardHostMemory("start");
const deadlineCell = await runCell("deadline", DEADLINE_WORKER, DEADLINE_MS);
const deadlineOk = deadlineCell.failure === "deadline" && deadlineCell.stopped;
const afterDeadline = successor();
const leftoverAfterDeadline = leftoverScopeCount();

guardHostMemory("memory cell");
const memoryCell = await runCell("memory", MEMORY_WORKER, 600000);
// Require allocation-step heartbeats: an immediate startup failure must
// not satisfy the memory cell without proving allocation pressure.
const memoryOk =
	memoryCell.failure !== null &&
	memoryCell.stopped &&
	memoryCell.heartbeatSteps >= 2;
const afterMemory = successor();
const leftoverAfterMemory = leftoverScopeCount();

const memAfter = memAvailableMiB();
const ok =
	deadlineOk &&
	memoryOk &&
	afterDeadline.ok &&
	afterMemory.ok &&
	leftoverAfterDeadline === 0 &&
	leftoverAfterMemory === 0;
console.log(
	JSON.stringify({
		ok,
		deadlineMsConfigured: DEADLINE_MS,
		memAvailableMiB: { before: memBefore, after: memAfter },
		cells: [deadlineCell, memoryCell],
		successors: { afterDeadline, afterMemory },
		leftoverScopes: {
			afterDeadline: leftoverAfterDeadline,
			afterMemory: leftoverAfterMemory,
		},
	}),
);
if (!ok) process.exitCode = 1;
