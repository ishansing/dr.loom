// Lab-only physical-crash variant of the P3 offline golden (not a CI gate).
// Phase 1 (--phase1): enqueue intent; adapter execute() runs a real rootless
// crun domain whose worker writes candidate.txt; after the candidate lands
// and is hash-verified host-side, the process SIGKILLs itself mid-dispatch.
// Phase 2 (--phase2): a fresh process reopens the store, prints intent
// state/attempts, and attempts relay — a second dispatch must not happen
// without evidence-backed reconciliation. Cleanup of the orphaned container
// (leaf kill + crun delete) is printed as CRASH_INFO for the operator shell.
//
// Env: GOLDEN_ROOTFS, GOLDEN_SECCOMP, GOLDEN_BASE, USER (for subuid lookup).
import { createHash, randomUUID } from "node:crypto";
import {
	constants,
	mkdirSync,
	openSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import * as loom from "../../../../src/index.ts";
import { buildDirectBundleConfig } from "../../../../src/runner-direct.ts";
import { relayPolicy } from "../../../../tests/fixtures/relay-policy.ts";

const ROOTFS = process.env.GOLDEN_ROOTFS!;
const SECCOMP = process.env.GOLDEN_SECCOMP!;
const BASE = process.env.GOLDEN_BASE!;
const PHASE2 = process.argv.includes("--phase2");
const uid = process.getuid!();
const dbPath = join(BASE, "golden.sqlite");
const intent = {
	intentId: "00000000-0000-4000-8000-000000000302",
	actionId: "00000000-0000-4000-8000-000000000301",
	kind: "fixture:write",
	target: "fixture:candidate",
	payload: "{}",
	replay: "reconcile",
} satisfies loom.OutboxIntent;
const ctx = {
	runId: "r1",
	threadId: "main",
	workspace: "fixture:golden-direct",
	owner: "worker",
	epoch: 1,
	nowMs: Date.now(),
};
const cgroupParent = `/sys/fs/cgroup/user.slice/user-${uid}.slice/user@${uid}.service/app.slice`;

let db = PHASE2 ? loom.openExistingDb(dbPath) : loom.openDb(dbPath);
try {
	if (!PHASE2) {
		mkdirSync(join(BASE, "input"), { recursive: true });
		mkdirSync(join(BASE, "work"), { recursive: true });
		loom.initSchema(db);
		const lease = loom.acquireWorkspaceLease(db, {
			runId: "r1",
			workspace: ctx.workspace,
			owner: "worker",
			ttlMs: 600000,
			nowMs: ctx.nowMs,
		});
		if (!lease.ok) throw new Error("lease failed");
		loom.initRun(
			db,
			{
				runId: "r1",
				runbook: "small-offline-golden-direct",
				goal: "Real-crun crash golden",
				scale: "small",
				frameworkCommit: "a".repeat(40),
				frameworkVersion: "2.1.0",
				frameworkLockSha256: "b".repeat(64),
			},
			ctx,
		);
		const key = {
			runId: "r1",
			threadId: "main",
			actionId: intent.actionId,
		};
		loom.openAction(db, {
			...key,
			action: "fixture:candidate",
			actor: "agent:fixture",
			tier: "standard",
		});
		loom.recordVerdict(db, {
			...key,
			actor: "human:fixture",
			decision: "allowed",
			evidenceRef: "approval:offline-golden-direct",
		});
		db.transaction(() => loom.enqueueOutbox(db, ctx, intent)).immediate();
	}

	const subuidBase = Number(
		readFileSync("/etc/subuid", "utf8")
			.split("\n")
			.find((l) => l.startsWith(`${process.env.USER}:`))
			?.split(":")[1],
	);
	if (!PHASE2) {
		const subHost = subuidBase + 65531;
		for (const args of [
			["-m", `u:${subHost}:rwx`, join(BASE, "work")],
			["-d", "-m", `u:${uid}:r--,m::r--`, join(BASE, "work")],
		]) {
			const r = Bun.spawnSync(["/usr/bin/setfacl", ...args], {
				stdout: "pipe",
				stderr: "pipe",
			});
			if (r.exitCode !== 0)
				throw new Error(`setfacl failed: ${r.stderr.toString()}`);
		}
	}

	const NL = String.fromCharCode(10);
	const worker = `
import { readSync, writeFileSync, writeSync } from "node:fs";
process.on("SIGTERM", () => {});
const NL = String.fromCharCode(10);
writeSync(1, JSON.stringify({ version: 1, type: "ready", seq: 1 }) + NL);
const chunk = Buffer.alloc(4096);
const buf = Buffer.alloc(8192);
let used = 0;
while (true) {
  const size = readSync(0, chunk, 0, chunk.length, null);
  if (!size) { const u = Date.now() + 3600000; while (Date.now() < u) {} }
  for (let i = 0; i < size; i++) {
    const byte = chunk[i]; buf[used++] = byte;
    if (byte !== 10) continue;
    const line = buf.subarray(0, used - 1).toString(); used = 0;
    let cmd; try { cmd = JSON.parse(line); } catch { continue; }
    if (cmd.type === "start") {
      writeFileSync("candidate.txt", "Verified offline candidate" + NL, { flag: "wx", mode: 0o640 });
    }
  }
}
`;
	if (!PHASE2)
		writeFileSync(join(BASE, "input/worker.ts"), worker, { mode: 0o644 });

	let dispatches = 0;
	async function runOnce(info: Record<string, string>): Promise<string> {
		const domainId = randomUUID();
		const leaf = `loom-golden-${domainId.slice(0, 8)}`;
		const containerId = createHash("sha256").update(domainId).digest("hex");
		Object.assign(info, {
			leaf,
			containerId,
			crunState: join(BASE, "crun-state"),
		});
		const admitted = loom.admitDomain(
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
		);
		if (!admitted.domain) throw new Error("admission refused");
		const cfg = buildDirectBundleConfig(admitted.domain, {
			artifactRootfs: ROOTFS,
			cgroupParent,
			seccompProfile: JSON.parse(readFileSync(SECCOMP, "utf8")),
			hostUid: uid,
			subuidBase,
		}) as Record<string, unknown>;
		mkdirSync(join(BASE, "bundle"), { recursive: true });
		mkdirSync(join(BASE, "crun-state"), { recursive: true });
		writeFileSync(join(BASE, "bundle/config.json"), JSON.stringify(cfg));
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
				stdin: "pipe",
				stdout: "pipe",
				stderr: "pipe",
				env: { PATH: "/usr/local/bin:/usr/bin:/bin" },
			},
		);
		const leafDir = join(cgroupParent, leaf);
		for (let i = 0; i < 250; i++) {
			try {
				openSync(leafDir, constants.O_RDONLY);
				break;
			} catch {
				await Bun.sleep(20);
			}
		}
		let ready = false;
		const reader = proc.stdout!.getReader();
		const dec = new TextDecoder();
		void (async () => {
			try {
				for (;;) {
					const { done, value } = await reader.read();
					if (done) return;
					if (dec.decode(value, { stream: true }).includes('"ready"'))
						ready = true;
				}
			} catch {}
		})();
		void (async () => {
			const er = proc.stderr!.getReader();
			try {
				for (;;) {
					const { done, value } = await er.read();
					if (done) return;
					process.stderr.write(`[worker] ${dec.decode(value)}`);
				}
			} catch {}
		})();
		for (let i = 0; i < 250 && !ready; i++) await Bun.sleep(20);
		if (!ready) throw new Error("worker not ready");
		proc.stdin.write(JSON.stringify({ version: 1, type: "start" }) + "\n");
		const cand = join(BASE, "work/candidate.txt");
		for (let i = 0; i < 250; i++) {
			try {
				readFileSync(cand);
				break;
			} catch {
				await Bun.sleep(20);
			}
		}
		const hash = createHash("sha256").update(readFileSync(cand)).digest("hex");
		console.log(`CRASH_INFO ${JSON.stringify(info)}`);
		try {
			writeFileSync(join(leafDir, "cgroup.kill"), "1");
		} catch {}
		await Promise.race([proc.exited, Bun.sleep(3000)]);
		try {
			proc.kill("SIGKILL");
		} catch {}
		Bun.spawnSync(
			[
				"crun",
				"--root",
				join(BASE, "crun-state"),
				"delete",
				"--force",
				containerId,
			],
			{ stdout: "ignore", stderr: "ignore" },
		);
		return hash;
	}

	const adapter: loom.SyntheticOutboxAdapter = {
		synthetic: true,
		kind: intent.kind,
		target: intent.target,
		replay: intent.replay,
		async execute() {
			dispatches++;
			const info: Record<string, string> = {};
			const hash = await runOnce(info);
			if (!PHASE2) {
				// Physical crash: die mid-dispatch, after the effect landed
				// but before relay can record the outcome.
				console.log(`CRASH_HASH ${hash}`);
				process.kill(process.pid, "SIGKILL");
			}
			return {
				outcome: "applied" as const,
				evidenceRef: `file:candidate.txt@sha256:${hash}`,
			};
		},
	};

	if (PHASE2) {
		const row = loom.getOutbox(db, intent.intentId);
		console.log(
			JSON.stringify({
				phase2State: row?.state,
				attempts: row?.attempts.length,
			}),
		);
		try {
			await loom.relayBatch(db, ctx, relayPolicy(db), adapter);
			console.log(JSON.stringify({ outcome: "phase2-relayed", dispatches }));
		} catch (e) {
			console.log(
				JSON.stringify({
					outcome: "phase2-fenced",
					dispatches,
					reason: String(e).includes("reconciliation")
						? "reconciliation"
						: String(e),
				}),
			);
		}
	} else {
		await loom.relayBatch(db, ctx, relayPolicy(db), adapter);
		console.log(JSON.stringify({ outcome: "unexpected-survival" }));
	}
} finally {
	try {
		db.close();
	} catch {}
}
