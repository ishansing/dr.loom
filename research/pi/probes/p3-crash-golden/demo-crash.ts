// Lab-only two-step crash variant of the P3 product demo (not a CI gate).
// Phase 1 (--phase1): step 1 applies normally on real crun; step 2's worker
// appends part 2 and the adapter process is SIGKILLed mid-dispatch (after
// the effect, before outcome/cleanup) — container left orphaned.
// Phase 2 (--phase2, fresh process): host verifies artifact bytes, drains
// the orphaned leaf, deletes the crun container, then reconciles the
// in-flight attempt as a human operator with the verified hash evidence.
//
// Env: GOLDEN_ROOTFS, GOLDEN_SECCOMP, GOLDEN_BASE, USER.
// Phase 2 reads CRASH_INFO (printed by phase 1) from env.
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
const dbPath = join(BASE, "demo.sqlite");
const NL = String.fromCharCode(10);
const PART1 = "demo step one\n";
const PART2 = "step two\n";
const ctx = {
	runId: "r1",
	threadId: "main",
	workspace: "fixture:demo-direct",
	owner: "worker",
	epoch: 1,
	nowMs: Date.now(),
};
const cgroupParent = `/sys/fs/cgroup/user.slice/user-${uid}.slice/user@${uid}.service/app.slice`;
const mkIntent = (n: number, content: string) =>
	({
		intentId: `00000000-0000-4000-8000-00000000070${n}`,
		actionId: `00000000-0000-4000-8000-00000000070${n - 1}`,
		kind: "fixture:write",
		target: "fixture:candidate",
		payload: JSON.stringify({ content }),
		replay: "reconcile",
	}) satisfies loom.OutboxIntent;
const step1 = mkIntent(2, PART1);
const step2 = mkIntent(4, PART2);

const worker = `
import { appendFileSync, readSync, writeFileSync, writeSync } from "node:fs";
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
      const content = JSON.parse(process.env.PAYLOAD_CONTENT);
      writeFileSync("candidate.txt", content, { flag: "a", mode: 0o640 });
      writeSync(1, JSON.stringify({ version: 1, type: "candidate-proposed", seq: 2, path: "candidate.txt", sha256: "pending" }) + NL);
    }
  }
}
`;

let db = PHASE2 ? loom.openExistingDb(dbPath) : loom.openDb(dbPath);
try {
	const subuidBase = Number(
		readFileSync("/etc/subuid", "utf8")
			.split("\n")
			.find((l) => l.startsWith(`${process.env.USER}:`))
			?.split(":")[1],
	);
	if (!PHASE2) {
		mkdirSync(join(BASE, "input"), { recursive: true });
		mkdirSync(join(BASE, "work"), { recursive: true });
		writeFileSync(join(BASE, "input/worker.ts"), worker, { mode: 0o644 });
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
				runbook: "product-demo-direct",
				goal: "Crash demo on real crun",
				scale: "standard",
				frameworkCommit: "a".repeat(40),
				frameworkVersion: "2.1.0",
				frameworkLockSha256: "b".repeat(64),
			},
			ctx,
		);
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
	const openStep = (s: typeof step1) => {
		const key = {
			runId: "r1",
			threadId: "main",
			actionId: s.actionId,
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
			evidenceRef: "approval:product-demo-direct",
		});
	};

	async function runOnce(content: string, crash: boolean) {
		const domainId = randomUUID();
		const leaf = `loom-golden-${domainId.slice(0, 8)}`;
		const containerId = createHash("sha256").update(domainId).digest("hex");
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
		loom.recordDomainObservation(db, domainId, {
			kind: "created",
			containerId,
			evidenceRef: "trace:lab-created",
		});
		const cfg = buildDirectBundleConfig(admitted.domain, {
			artifactRootfs: ROOTFS,
			cgroupParent,
			seccompProfile: JSON.parse(readFileSync(SECCOMP, "utf8")),
			hostUid: uid,
			subuidBase,
		}) as Record<string, unknown>;
		cfg.process = {
			...(cfg.process as Record<string, unknown>),
			env: [
				"PATH=/usr/local/bin:/usr/bin:/bin",
				"HOME=/tmp",
				`PAYLOAD_CONTENT=${JSON.stringify(content)}`,
			],
		};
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
				stderr: "ignore",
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
		for (let i = 0; i < 250 && !ready; i++) await Bun.sleep(20);
		if (!ready) throw new Error("worker not ready");
		proc.stdin.write(JSON.stringify({ version: 1, type: "start" }) + "\n");
		const cand = join(BASE, "work/candidate.txt");
		const expected = content === PART1 ? PART1 : PART1 + PART2;
		for (let i = 0; i < 250; i++) {
			try {
				if (readFileSync(cand, "utf8") === expected) break;
			} catch {}
			await Bun.sleep(20);
		}
		const hash = createHash("sha256").update(readFileSync(cand)).digest("hex");
		if (crash) {
			console.log(
				`CRASH_INFO ${JSON.stringify({ leaf, containerId, crunState: join(BASE, "crun-state"), hash })}`,
			);
			process.kill(process.pid, "SIGKILL");
		}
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
		// Terminal observation releases the workspace fence for the next
		// step (raw-crun lab harness; full driver records unknown instead).
		loom.recordDomainObservation(db, domainId, {
			kind: "quiescent",
			evidenceRef: "trace:lab-step-drained",
		});
		return hash;
	}

	const mkAdapter = (crash: boolean): loom.SyntheticOutboxAdapter => ({
		synthetic: true,
		kind: "fixture:write",
		target: "fixture:candidate",
		replay: "reconcile",
		async execute(row) {
			const { content } = JSON.parse(row.payload) as { content: string };
			let hash: string;
			try {
				hash = await runOnce(content, crash);
			} catch (e) {
				console.log("RUNONCE_ERROR", String(e));
				throw e;
			}
			return {
				outcome: "applied",
				evidenceRef: `file:candidate.txt@sha256:${hash}`,
			};
		},
	});

	if (!PHASE2) {
		openStep(step1);
		db.transaction(() => loom.enqueueOutbox(db, ctx, step1)).immediate();
		await loom.relayBatch(db, ctx, relayPolicy(db), mkAdapter(false));
		if (loom.getOutbox(db, step1.intentId)?.state !== "applied")
			throw new Error("step1 not applied");
		openStep(step2);
		db.transaction(() => loom.enqueueOutbox(db, ctx, step2)).immediate();
		await loom.relayBatch(db, ctx, relayPolicy(db), mkAdapter(true));
		console.log(JSON.stringify({ outcome: "unexpected-survival" }));
	} else {
		const info = JSON.parse(process.env.CRASH_INFO!);
		const cand = join(BASE, "work/candidate.txt");
		const bytes = readFileSync(cand, "utf8");
		const hash = createHash("sha256").update(bytes).digest("hex");
		const leafDir = join(cgroupParent, info.leaf);
		try {
			writeFileSync(join(leafDir, "cgroup.kill"), "1");
		} catch {}
		Bun.spawnSync(
			["crun", "--root", info.crunState, "delete", "--force", info.containerId],
			{ stdout: "ignore", stderr: "ignore" },
		);
		const row = loom.getOutbox(db, step2.intentId);
		const attemptId = row?.attempts[0]?.attemptId;
		if (!attemptId) throw new Error("missing attempt");
		const reconciled =
			bytes === PART1 + PART2 && hash === info.hash
				? loom.reconcileOutbox(db, {
						intentId: step2.intentId,
						attemptId,
						actor: "human:operator",
						outcome: "applied",
						evidenceRef: `file:candidate.txt@sha256:${hash}`,
					})
				: null;
		console.log(
			JSON.stringify({
				outcome: reconciled ? "demo-crash-reconciled" : "mismatch",
				beforeState: row?.state,
				afterState: reconciled?.state ?? null,
				hash,
				leafExists: (() => {
					try {
						readFileSync(join(leafDir, "cgroup.events"));
						return true;
					} catch {
						return false;
					}
				})(),
			}),
		);
	}
} finally {
	try {
		db.close();
	} catch {}
}
process.exit(0);
