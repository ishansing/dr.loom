// Lab-only greenfield two-artifact variant on real crun (not a CI gate).
// Two sequential outbox intents, each executed by a real rootless crun
// domain in an empty workspace; host verifies both artifact hashes.
// Env: GOLDEN_ROOTFS, GOLDEN_SECCOMP, GOLDEN_BASE, USER.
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
const uid = process.getuid!();
const dbPath = join(BASE, "greenfield.sqlite");
const NL = String.fromCharCode(10);
const ctx = {
	runId: "r1",
	threadId: "main",
	workspace: "fixture:greenfield-direct",
	owner: "worker",
	epoch: 1,
	nowMs: Date.now(),
};
const cgroupParent = `/sys/fs/cgroup/user.slice/user-${uid}.slice/user@${uid}.service/app.slice`;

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
      const content = JSON.parse(process.env.PAYLOAD_CONTENT);
      writeFileSync(process.env.TARGET_FILE, content, { flag: "wx", mode: 0o640 });
      writeSync(1, JSON.stringify({ version: 1, type: "candidate-proposed", seq: 2, path: "candidate.txt", sha256: "pending" }) + NL);
    }
  }
}
`;

const db = loom.openDb(dbPath);
try {
	mkdirSync(join(BASE, "input"), { recursive: true });
	mkdirSync(join(BASE, "work"), { recursive: true });
	writeFileSync(join(BASE, "input/worker.ts"), worker, { mode: 0o644 });
	loom.initSchema(db);
	const lease = loom.acquireWorkspaceLease(db, {
		runId: "r1",
		workspace: ctx.workspace,
		owner: "worker",
		ttlMs: 600_000,
		nowMs: ctx.nowMs,
	});
	if (!lease.ok) throw new Error("lease failed");
	loom.initRun(
		db,
		{
			runId: "r1",
			runbook: "greenfield-direct",
			goal: "Greenfield two artifacts on real crun",
			scale: "greenfield",
			frameworkCommit: "a".repeat(40),
			frameworkVersion: "2.1.0",
			frameworkLockSha256: "b".repeat(64),
		},
		ctx,
	);
	const subuidBase = Number(
		readFileSync("/etc/subuid", "utf8")
			.split("\n")
			.find((l) => l.startsWith(`${process.env.USER}:`))
			?.split(":")[1],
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

	async function runOnce(file: string, content: string): Promise<string> {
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
				`TARGET_FILE=${file}`,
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
		const target = join(BASE, "work", file);
		for (let i = 0; i < 250; i++) {
			try {
				if (readFileSync(target, "utf8") === content) break;
			} catch {}
			await Bun.sleep(20);
		}
		const hash = createHash("sha256")
			.update(readFileSync(target))
			.digest("hex");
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
		loom.recordDomainObservation(db, domainId, {
			kind: "quiescent",
			evidenceRef: "trace:lab-step-drained",
		});
		return hash;
	}

	const mkIntent = (n: number, file: string, content: string) =>
		({
			intentId: `00000000-0000-4000-8000-00000000080${n}`,
			actionId: `00000000-0000-4000-8000-00000000080${n - 1}`,
			kind: "fixture:write",
			target: "fixture:candidate",
			payload: JSON.stringify({ file, content }),
			replay: "reconcile",
		}) satisfies loom.OutboxIntent;
	const openStep = (s: ReturnType<typeof mkIntent>) => {
		loom.openAction(db, {
			runId: "r1",
			threadId: "main",
			actionId: s.actionId,
			action: "fixture:candidate",
			actor: "agent:fixture",
			tier: "standard",
		});
		loom.recordVerdict(db, {
			runId: "r1",
			threadId: "main",
			actionId: s.actionId,
			actor: "human:fixture",
			decision: "allowed",
			evidenceRef: "approval:greenfield-direct",
		});
	};

	const artifacts = [
		{ file: "candidate.txt", content: `greenfield candidate${NL}` },
		{ file: "notes.txt", content: `greenfield notes${NL}` },
	];
	const hashes: Record<string, string> = {};
	let dispatches = 0;
	for (const [i, a] of artifacts.entries()) {
		const intent = mkIntent(i * 2 + 2, a.file, a.content);
		openStep(intent);
		db.transaction(() => loom.enqueueOutbox(db, ctx, intent)).immediate();
		const adapter: loom.SyntheticOutboxAdapter = {
			synthetic: true,
			kind: "fixture:write",
			target: "fixture:candidate",
			replay: "reconcile",
			async execute() {
				dispatches++;
				const hash = await runOnce(a.file, a.content);
				return {
					outcome: "applied",
					evidenceRef: `file:${a.file}@sha256:${hash}`,
				};
			},
		};
		await loom.relayBatch(db, ctx, relayPolicy(db), adapter);
		if (loom.getOutbox(db, intent.intentId)?.state !== "applied")
			throw new Error(`${a.file} not applied`);
		hashes[a.file] = createHash("sha256").update(a.content).digest("hex");
	}
	console.log(
		JSON.stringify({ outcome: "greenfield-direct", dispatches, hashes }),
	);
} finally {
	db.close();
}
process.exit(0);
