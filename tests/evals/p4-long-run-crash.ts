import { createHash, randomUUID } from "node:crypto";
import {
	closeSync,
	constants,
	copyFileSync,
	existsSync,
	fstatSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	readFileSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import * as s from "../../src/index.ts";
import {
	DirectLaunchError,
	reconcileDirectDomain,
	recoverDirectDomain,
	runDirectDomain,
} from "../../src/runner-direct.ts";

// Lab-gated packet-65 crash cell: a child process runs one direct
// domain whose worker heartbeats and never proposes; the parent
// SIGKILLs the child mid-run (supervisor death), then a fresh
// recovery call (stop-only, controllerGone attested by the parent
// having killed it) must drain the anchored scope. Skips cleanly
// without LOOM_LAB_LONG_RUN=1 + full LOOM_LAB_DIRECT_* pins.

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

const CHILD = process.argv.includes("--child");
const RESTORE_CHILD = process.argv.includes("--restore-child");
const checkRestoreFence = process.argv.includes("--restore-fence");
const checkRestore = process.argv.includes("--restore");
if (checkRestoreFence && checkRestore)
	throw new Error("--restore and --restore-fence are mutually exclusive");
const stateBase = process.env.LOOM_LAB_DIRECT_STATE!;
const uid = process.getuid!();
const cgroupParent = `/sys/fs/cgroup/user.slice/user-${uid}.slice/user@${uid}.service/app.slice`;
const runId =
	CHILD || RESTORE_CHILD
		? process.env.LOOM_CRASH_RUN_ID!
		: `crash-${randomUUID()}`;
const stateDir = join(stateBase, runId);
const dbPath = join(stateDir, "cell.sqlite");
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

const WORKER = `
import { appendFileSync, readSync, writeSync } from "node:fs";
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
// Once started, stay alive independently of supervisor stdin EOF.
setInterval(() => appendFileSync("heartbeat.log", "x"), 50);
`;

const SUCCESSOR_WORKER = `
import { createHash } from "node:crypto";
import { readSync, writeFileSync, writeSync } from "node:fs";
const NL = String.fromCharCode(10);
writeSync(1, JSON.stringify({ version: 1, type: "ready", seq: 1 }) + NL);
const byte = Buffer.alloc(1);
const readFrame = () => {
  let frame = "";
  while (frame.length < 8192) {
    if (readSync(0, byte, 0, 1, null) !== 1) process.exit(64);
    if (byte[0] === 10) return JSON.parse(frame);
    frame += byte.toString("latin1");
  }
  process.exit(64);
};
if (readFrame().type !== "start") process.exit(64);
const content = "loom restored successor candidate\\n";
writeFileSync("candidate.txt", content, { flag: "wx", mode: 0o640 });
writeSync(1, JSON.stringify({
  version: 1,
  type: "candidate-proposed",
  seq: 2,
  path: "candidate.txt",
  sha256: createHash("sha256").update(content).digest("hex"),
}) + NL);
if (readFrame().type === "stop") process.exit(0);
process.exit(64);
`;

type CrashDomainInput = {
	stateDir: string;
	domainId: string;
	leaf: string;
	workspaceRoot: string;
	worker: string;
};

function buildInput({
	stateDir,
	domainId,
	leaf,
	workspaceRoot,
	worker,
}: CrashDomainInput) {
	mkdirSync(join(stateDir, "input"), { recursive: true });
	writeFileSync(join(stateDir, "input", "worker.ts"), worker, { mode: 0o600 });
	for (const args of [
		[
			"--set",
			`u::rwx,u:${workerUid}:r-x,g::---,m::r-x,o::---`,
			join(stateDir, "input"),
		],
		[
			"--set",
			`u::rw-,u:${workerUid}:r--,g::---,m::r--,o::---`,
			join(stateDir, "input", "worker.ts"),
		],
	]) {
		const child = Bun.spawnSync(["/usr/bin/setfacl", ...args], {
			stdout: "inherit",
			stderr: "inherit",
		});
		if (child.exitCode !== 0) throw new Error("input ACL provisioning failed");
	}
	return {
		domainId,
		endpoint: `crun://${join(stateDir, "endpoint")}`,
		config: {
			inputRoot: join(stateDir, "input"),
			workspaceRoot,
			workerSha256: createHash("sha256").update(worker).digest("hex"),
		},
		deadlineMs: Date.now() + 180000,
		authority: { kind: "root" as const },
		profileVersion: 2 as const,
		backend: "crun" as const,
		artifactDigest: `sha256:${process.env.LOOM_LAB_DIRECT_ROOTFS_SHA256}`,
		cgroupLeaf: leaf,
	};
}

async function runChild(): Promise<void> {
	const db = s.openDb(dbPath);
	s.initSchema(db);
	const ctx = {
		runId: process.env.LOOM_CRASH_RUN_ID!,
		threadId: "main",
		workspace: `/fixture/crash-${process.env.LOOM_CRASH_RUN_ID ?? "parent"}`,
		owner: "supervisor",
		epoch: 1,
		nowMs: Date.now(),
	};
	const lease = s.acquireWorkspaceLease(db, {
		runId: ctx.runId,
		workspace: ctx.workspace,
		owner: ctx.owner,
		ttlMs: 600000,
		nowMs: ctx.nowMs,
	});
	if (!lease.ok) throw new Error("lease failed");
	s.initRun(
		db,
		{
			runId: ctx.runId,
			runbook: "long-run-crash-cell",
			goal: "supervisor kill recovery cell",
			scale: "small",
			frameworkCommit: "a".repeat(40),
			frameworkVersion: "2.1.0",
			frameworkLockSha256: "b".repeat(64),
		},
		ctx,
	);
	s.setBudgetLimit(db, { runId: ctx.runId, kind: "tool-calls", limit: 10 });
	const result = await launch(
		db,
		ctx,
		buildInput({
			stateDir,
			domainId: process.env.LOOM_CRASH_DOMAIN_ID!,
			leaf: process.env.LOOM_CRASH_LEAF!,
			workspaceRoot: process.env.LOOM_CRASH_WORKSPACE!,
			worker: WORKER,
		}),
	);
	console.log(
		JSON.stringify({
			childDone: true,
			failure: result.failure,
			stopped: result.stopped,
		}),
	);
	db.close();
}

function launch(
	db: ReturnType<typeof s.openDb>,
	ctx: Parameters<typeof runDirectDomain>[1],
	input: Parameters<typeof runDirectDomain>[2],
) {
	return runDirectDomain(
		db,
		ctx,
		input,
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
			stateRoot: join(stateDir, "driver-state"),
			workspaceMount: process.env.LOOM_LAB_WORKSPACE_MOUNT!,
			workspaceImage: process.env.LOOM_LAB_WORKSPACE_IMAGE!,
			...(process.env.LOOM_LAB_CGROUP_MANAGER === "systemd"
				? { cgroupManager: "systemd" as const }
				: {}),
		},
	);
}

function pin(v: string): string {
	return v.startsWith("sha256:") ? v.slice(7) : v;
}

function provisionWorkspaceDir(): string {
	const dir = mkdtempSync(join(process.env.LOOM_LAB_WORKSPACE_MOUNT!, "work-"));
	const acl = Bun.spawnSync([
		"/usr/bin/setfacl",
		"-m",
		`u:${workerUid}:rwx`,
		dir,
	]);
	if (acl.exitCode !== 0) throw new Error("Workspace ACL provisioning failed");
	const aclDefault = Bun.spawnSync(
		["/usr/bin/setfacl", "-d", "-m", `u:${uid}:r--,m::r--`, dir],
		{ stdout: "pipe", stderr: "pipe" },
	);
	if (aclDefault.exitCode !== 0)
		throw new Error("Default ACL provisioning failed");
	return dir;
}

async function runRestoreChild(): Promise<void> {
	const domainId = process.env.LOOM_CRASH_DOMAIN_ID!;
	const dirtyWorkspaceRoot = process.env.LOOM_CRASH_WORKSPACE!;
	const successorWorkspaceRoot = process.env.LOOM_SUCCESSOR_WORKSPACE!;
	const workspace = `/fixture/crash-${runId}`;
	const dirtyHeartbeat = join(dirtyWorkspaceRoot, "heartbeat.log");
	const dirtyCandidate = join(dirtyWorkspaceRoot, "candidate.txt");
	if (!existsSync(dirtyHeartbeat) || existsSync(dirtyCandidate))
		throw new Error("Dirty workspace evidence missing before restore");
	const heartbeatBefore = readFileSync(dirtyHeartbeat);
	const db = s.openExistingDb(dbPath);
	try {
		const beforeDomain = s.getDomain(db, domainId);
		if (
			!beforeDomain ||
			!beforeDomain.unresolved ||
			beforeDomain.events.at(-1)?.kind !== "unknown"
		)
			throw new Error("Interrupted domain missing or not in unknown state");
		const args = {
			workspace,
			runId,
			owner: "restore-operator",
			ttlMs: 600000,
		};
		if (s.acquireWorkspaceLease(db, args).ok)
			throw new Error("Successor acquired the lease before handoff");
		if (
			!s.releaseWorkspaceLease(db, {
				workspace,
				owner: "supervisor",
				epoch: 1,
			})
		)
			throw new Error("Recovered supervisor lease was not released");
		const lease = s.acquireWorkspaceLease(db, args);
		if (!lease.ok || lease.epoch !== 2)
			throw new Error("Successor lease not acquired");

		const startedEventId = beforeDomain.events.find(
			(e) => e.kind === "started",
		)?.id;
		const recoveryEventId = beforeDomain.events.at(-1)?.id;
		const reconciled = reconcileDirectDomain(db, domainId, {
			cgroupParent,
			controllerGone: true,
			actor: "human:restore-operator",
			evidenceRef: "approval:p4-lab-restore",
			successorOwner: args.owner,
			successorEpoch: lease.epoch,
			...(startedEventId !== undefined
				? { expectedStartedEventId: startedEventId }
				: {}),
			...(recoveryEventId !== undefined
				? { expectedRecoveryEventId: recoveryEventId }
				: {}),
		});
		if (
			!reconciled.unresolved ||
			reconciled.events.at(-1)?.kind !== "unknown" ||
			JSON.stringify(reconciled.events) !==
				JSON.stringify(beforeDomain.events) ||
			s.auditUnresolvedDomains(db).fenced
		)
			throw new Error("Reconciliation altered events or left fence active");

		const successorId = randomUUID();
		const successor = buildInput({
			stateDir: join(stateDir, "successor"),
			domainId: successorId,
			leaf: `loom-direct-${randomUUID().slice(0, 8)}`,
			workspaceRoot: successorWorkspaceRoot,
			worker: SUCCESSOR_WORKER,
		});
		const result = await launch(
			db,
			{
				workspace,
				runId,
				owner: args.owner,
				threadId: "main",
				epoch: lease.epoch,
				nowMs: Date.now(),
			},
			successor,
		);
		const succCandidatePath = join(successorWorkspaceRoot, "candidate.txt");
		const expectedSha = createHash("sha256")
			.update(readFileSync(succCandidatePath))
			.digest("hex");
		const afterDomain = s.getDomain(db, domainId);
		if (
			result.failure !== null ||
			!result.stopped ||
			result.candidate?.sha256 !== expectedSha ||
			!afterDomain ||
			JSON.stringify(afterDomain.events) !==
				JSON.stringify(beforeDomain.events) ||
			!afterDomain.reconciliation ||
			existsSync(dirtyCandidate) ||
			Buffer.compare(readFileSync(dirtyHeartbeat), heartbeatBefore) !== 0
		)
			throw new Error("Restore verification failed");

		console.log(
			JSON.stringify({
				restored: true,
				epoch: lease.epoch,
				successorStopped: result.stopped,
				successorFailure: result.failure,
				candidateShaOk: true,
				originalEventsIntact: true,
				dirtyWorkspaceIntact: true,
			}),
		);
	} finally {
		db.close();
	}
}

if (CHILD) {
	await runChild();
	process.exit(0);
}
if (RESTORE_CHILD) {
	await runRestoreChild();
	process.exit(0);
}

// Parent: spawn child, wait for heartbeat, SIGKILL child, recover.
mkdirSync(stateDir, { mode: 0o700 });
const domainId = randomUUID();
const leaf = `loom-direct-${randomUUID().slice(0, 8)}`;
const workspaceRoot = provisionWorkspaceDir();

const childLogPath = join(stateDir, "child.log");
const childLogFile = openSync(childLogPath, "w");
const childProc = Bun.spawn([process.execPath, import.meta.path, "--child"], {
	env: {
		...Object.fromEntries(required.map((name) => [name, process.env[name]])),
		LOOM_LAB_LONG_RUN: "1",
		LOOM_LAB_CGROUP_MANAGER: process.env.LOOM_LAB_CGROUP_MANAGER,
		PATH: process.env.PATH,
		HOME: process.env.HOME,
		USER: username,
		XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR,
		DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
		LOOM_CRASH_RUN_ID: runId,
		LOOM_CRASH_DOMAIN_ID: domainId,
		LOOM_CRASH_LEAF: leaf,
		LOOM_CRASH_WORKSPACE: workspaceRoot,
	},
	stdout: childLogFile,
	stderr: childLogFile,
	stdin: "ignore",
});

const scopeDir = join(cgroupParent, `${leaf}.scope`);
const leafDir = join(cgroupParent, leaf);
const anchorDir =
	process.env.LOOM_LAB_CGROUP_MANAGER === "systemd" ? scopeDir : leafDir;
let anchorFd: number | undefined;
try {
	const heartbeat = join(workspaceRoot, "heartbeat.log");
	const waitDeadline = Date.now() + 120000;
	while (!existsSync(heartbeat)) {
		if (childProc.exitCode !== null || childProc.signalCode !== null)
			throw new Error("Supervisor exited before heartbeat");
		if (Date.now() >= waitDeadline) throw new Error("Heartbeat timeout");
		await Bun.sleep(100);
	}
	anchorFd = openSync(
		anchorDir,
		constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
	);
	const { dev, ino } = fstatSync(anchorFd, { bigint: true });
	const events = `/proc/self/fd/${anchorFd}/cgroup.events`;
	if (!/^populated 1$/m.test(readFileSync(events, "utf8")))
		throw new Error("Expected a populated cgroup before SIGKILL");
	childProc.kill("SIGKILL");
	const childExit = await childProc.exited;
	if (childExit !== 137) throw new Error(`Expected SIGKILL, got ${childExit}`);
	if (!/^populated 1$/m.test(readFileSync(events, "utf8")))
		throw new Error("Expected the anchored generation to survive SIGKILL");

	const db = s.openExistingDb(dbPath);
	try {
		const recovered = await recoverDirectDomain(db, domainId, {
			cgroupParent,
			timeoutMs: 15000,
			controllerGone: true,
		});
		const recorded = recovered.domain.events.some(
			(event) =>
				event.kind === "unknown" &&
				event.evidenceRef ===
					`trace:direct-recovered-stopped:leaf:${dev}:${ino}`,
		);
		const deadline = Date.now() + 5000;
		while (
			(existsSync(scopeDir) || existsSync(leafDir)) &&
			Date.now() < deadline
		)
			await Bun.sleep(25);
		const removed = !existsSync(scopeDir) && !existsSync(leafDir);
		let ok =
			recovered.stopped && recovered.failure === null && recorded && removed;
		if (ok && checkRestoreFence) {
			const workspace = `/fixture/crash-${runId}`;
			const args = {
				workspace,
				runId,
				owner: "restore-operator",
				ttlMs: 600000,
			};
			if (s.acquireWorkspaceLease(db, args).ok)
				throw new Error("Successor acquired the lease before handoff");
			if (
				!s.releaseWorkspaceLease(db, {
					workspace,
					owner: "supervisor",
					epoch: 1,
				})
			)
				throw new Error("Recovered supervisor lease was not released");
			const lease = s.acquireWorkspaceLease(db, args);
			if (!lease.ok || lease.epoch !== 2)
				throw new Error("Successor lease not acquired");
			const candidate = join(workspaceRoot, "candidate.txt");
			if (existsSync(candidate))
				throw new Error("Interrupted domain wrote a candidate");
			const heartbeat = join(workspaceRoot, "heartbeat.log");
			copyFileSync(
				heartbeat,
				join(stateDir, "interrupted-heartbeat.log"),
				constants.COPYFILE_EXCL,
			);
			unlinkSync(heartbeat);
			const worker = WORKER.replace(
				'setInterval(() => appendFileSync("heartbeat.log", "x"), 50);',
				"process.exit(64);",
			);
			const successor = buildInput({
				stateDir: join(stateDir, "successor"),
				domainId: randomUUID(),
				leaf: `loom-direct-${randomUUID().slice(0, 8)}`,
				workspaceRoot,
				worker,
			});
			try {
				await launch(
					db,
					{
						workspace,
						runId,
						owner: args.owner,
						threadId: "main",
						epoch: lease.epoch,
						nowMs: Date.now(),
					},
					successor,
				);
				throw new Error("Successor launch bypassed the recovery fence");
			} catch (error) {
				if (!(error instanceof DirectLaunchError) || error.code !== "admission")
					throw error;
			}
			if (
				!recovered.domain.unresolved ||
				s.getDomain(db, successor.domainId) !== null ||
				existsSync(candidate) ||
				JSON.stringify(s.getDomain(db, domainId)) !==
					JSON.stringify(recovered.domain)
			)
				throw new Error("Recovery fence evidence changed");
			console.log(
				JSON.stringify({
					restored: false,
					successorBlocked: "admission",
					epoch: lease.epoch,
					originalEvidencePreserved: true,
				}),
			);
		} else if (ok && checkRestore) {
			db.close();
			const successorWorkspaceRoot = provisionWorkspaceDir();
			const restoreChild = Bun.spawnSync(
				[process.execPath, import.meta.path, "--restore-child"],
				{
					env: {
						...Object.fromEntries(
							required.map((name) => [name, process.env[name]]),
						),
						LOOM_LAB_LONG_RUN: "1",
						LOOM_LAB_CGROUP_MANAGER: process.env.LOOM_LAB_CGROUP_MANAGER,
						PATH: process.env.PATH,
						HOME: process.env.HOME,
						USER: username,
						XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR,
						DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
						LOOM_CRASH_RUN_ID: runId,
						LOOM_CRASH_DOMAIN_ID: domainId,
						LOOM_CRASH_WORKSPACE: workspaceRoot,
						LOOM_SUCCESSOR_WORKSPACE: successorWorkspaceRoot,
					},
					stdout: "pipe",
					stderr: "pipe",
					timeout: 300_000,
				},
			);
			if (restoreChild.exitCode !== 0) {
				throw new Error(
					`Restore child failed (${restoreChild.exitCode}): ${restoreChild.stderr.toString()}`,
				);
			}
			const restoreSummary = JSON.parse(
				restoreChild.stdout.toString().trim().split("\n").at(-1) ?? "{}",
			);
			ok = ok && restoreSummary.restored === true;
			console.log(JSON.stringify(restoreSummary));
		}
		console.log(
			JSON.stringify({
				ok,
				childExit,
				recorded,
				removed,
				recoveredStopped: recovered.stopped,
				recoveredFailure: recovered.failure,
			}),
		);
		if (!ok) process.exitCode = 1;
	} finally {
		db.close();
	}
} finally {
	if (anchorFd !== undefined) closeSync(anchorFd);
	closeSync(childLogFile);
	if (childProc.exitCode === null && childProc.signalCode === null) {
		// Before fault injection, let the driver tear down on its own deadline.
		await childProc.exited;
	}
}
