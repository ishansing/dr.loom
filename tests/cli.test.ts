import { expect, test } from "bun:test";
import {
	appendFileSync,
	existsSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as s from "../src/index.ts";
import { recordTransitionForMigration } from "../src/store.ts";
import { fixtureEnv, frameworkFixture } from "./fixtures/framework.ts";
import { relayPolicy } from "./fixtures/relay-policy.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

test("check-framework inspects actual installed revision rather than echoing its expected pin", () => {
	const fixture = frameworkFixture();
	try {
		writeFileSync(
			join(fixture.dir, "FRAMEWORK_REF"),
			"I2P_COMMIT=1111111111111111111111111111111111111111\nI2P_VERSION=2.1.0\nI2P_PATH=framework\n",
		);
		const child = Bun.spawnSync(
			[
				process.execPath,
				cli,
				"check-framework",
				"--skills-root",
				fixture.skillsRoot,
			],
			{ cwd: fixture.dir, env: fixtureEnv, stdout: "pipe", stderr: "pipe" },
		);
		expect(child.exitCode).toBe(1);
		expect(child.stdout.toString()).toBe("");
		expect(child.stderr.toString()).toContain("framework commit mismatch");
	} finally {
		fixture.close();
	}
});

test("check-framework rejects one-byte installed skill drift even when Git pin matches", () => {
	const fixture = frameworkFixture();
	try {
		const args = [
			process.execPath,
			cli,
			"check-framework",
			"--skills-root",
			fixture.skillsRoot,
		];
		const valid = Bun.spawnSync(args, {
			cwd: fixture.dir,
			env: fixtureEnv,
			stdout: "pipe",
			stderr: "pipe",
		});
		expect(valid.exitCode).toBe(0);
		writeFileSync(
			join(fixture.skillsRoot, "fixture-skill", "SKILL.md"),
			"synthetic skill!\n",
		);
		const changed = Bun.spawnSync(args, {
			cwd: fixture.dir,
			env: fixtureEnv,
			stdout: "pipe",
			stderr: "pipe",
		});
		expect(changed.exitCode).toBe(1);
		expect(changed.stdout.toString()).toBe("");
		expect(changed.stderr.toString()).toContain("skill content mismatch");
	} finally {
		fixture.close();
	}
});

test("check-framework binds the lock to Git content rather than trusting a changed working file", () => {
	const fixture = frameworkFixture();
	try {
		appendFileSync(join(fixture.frameworkRoot, "skills.lock.json"), "\n");
		const child = Bun.spawnSync(
			[
				process.execPath,
				cli,
				"check-framework",
				"--skills-root",
				fixture.skillsRoot,
			],
			{ cwd: fixture.dir, env: fixtureEnv, stdout: "pipe", stderr: "pipe" },
		);
		expect(child.exitCode).toBe(1);
		expect(child.stderr.toString()).toContain("framework content drift");
	} finally {
		fixture.close();
	}
});

test("framework reference rejects ambiguous duplicate and unknown fields", () => {
	const fixture = frameworkFixture();
	try {
		const ref = join(fixture.dir, "FRAMEWORK_REF");
		const original = readFileSync(ref, "utf8");
		for (const extra of [
			`I2P_COMMIT=${fixture.commit}\n`,
			"UNREVIEWED_OVERRIDE=yes\n",
		]) {
			writeFileSync(ref, original + extra);
			const child = Bun.spawnSync(
				[
					process.execPath,
					cli,
					"check-framework",
					"--skills-root",
					fixture.skillsRoot,
				],
				{ cwd: fixture.dir, env: fixtureEnv, stdout: "pipe", stderr: "pipe" },
			);
			expect(child.exitCode).toBe(1);
			expect(child.stderr.toString()).toContain("invalid framework reference");
		}
	} finally {
		fixture.close();
	}
});

test("status on a missing database is informational and never creates it", () => {
	const fixture = frameworkFixture();
	try {
		const db = join(fixture.dir, "missing.sqlite");
		const child = Bun.spawnSync(
			[
				process.execPath,
				cli,
				"status",
				"--db",
				db,
				"--run",
				"absent",
				"--json",
			],
			{ cwd: fixture.dir, env: fixtureEnv, stdout: "pipe", stderr: "pipe" },
		);
		expect(child.exitCode).toBe(0);
		expect(JSON.parse(child.stdout.toString()).reason).toBe("no runs");
		expect(existsSync(db)).toBe(false);
	} finally {
		fixture.close();
	}
});

test("operator CLI opens a gated run, records running/committed phases and reads the resume bundle", () => {
	const fixture = frameworkFixture();
	const path = join(fixture.dir, "ledger.sqlite");
	const db = s.openDb(path);
	s.initSchema(db);
	s.acquireWorkspaceLease(db, {
		runId: "r1",
		workspace: "fixture:workspace",
		owner: "operator",
		ttlMs: 60000,
	});
	db.close();
	const context = [
		"--db",
		path,
		"--run",
		"r1",
		"--thread",
		"main",
		"--workspace",
		"fixture:workspace",
		"--owner",
		"operator",
		"--epoch",
		"1",
		"--json",
	];
	const invoke = (...args: string[]) =>
		Bun.spawnSync([process.execPath, cli, ...args], {
			cwd: fixture.dir,
			env: fixtureEnv,
			stdout: "pipe",
			stderr: "pipe",
		});
	try {
		const opened = invoke(
			"init",
			...context,
			"--runbook",
			"golden-small",
			"--goal",
			"Synthetic CLI flow",
			"--skills-root",
			fixture.skillsRoot,
		);
		expect(opened.exitCode).toBe(0);
		expect(JSON.parse(opened.stdout.toString()).runbook).toBe("golden-small");
		const running = invoke(
			"record",
			...context,
			"--phase",
			"implement",
			"--status",
			"running",
			"--resume",
			"work",
		);
		expect(running.exitCode).toBe(0);
		expect(JSON.parse(running.stdout.toString()).status).toBe("running");
		const closed = invoke(
			"record",
			...context,
			"--phase",
			"implement",
			"--status",
			"committed",
			"--resume",
			"review",
			"--evidence",
			"cmd:bun test",
			"--evidence",
			"trace:fixture",
		);
		expect(closed.exitCode).toBe(0);
		expect(JSON.parse(closed.stdout.toString()).evidenceRefs).toEqual([
			"cmd:bun test",
			"trace:fixture",
		]);
		const status = invoke("status", "--db", path, "--run", "r1", "--json");
		expect(status.exitCode).toBe(0);
		expect(
			JSON.parse(status.stdout.toString()).threads[0].lastCommitted.resumePoint,
		).toBe("review");
		expect(
			invoke(
				"init",
				...context,
				"--runbook",
				"golden-small",
				"--goal",
				"Again",
				"--skills-root",
				fixture.skillsRoot,
			).exitCode,
		).toBe(1);
	} finally {
		fixture.close();
	}
});

test("synthetic kill CLI requires explicit attribution and consumes only a fresh reset snapshot", () => {
	const fixture = frameworkFixture();
	const path = join(fixture.dir, "control.sqlite");
	const db = s.openDb(path);
	try {
		s.initSchema(db);
		s.acquireWorkspaceLease(db, {
			runId: "r1",
			workspace: "fixture:workspace",
			owner: "operator",
			ttlMs: 60000,
		});
		const invoke = (...args: string[]) =>
			Bun.spawnSync(
				[
					process.execPath,
					cli,
					"kill",
					...args,
					"--db",
					path,
					"--scope",
					"run:r1",
					"--json",
				],
				{ cwd: fixture.dir, env: fixtureEnv, stdout: "pipe", stderr: "pipe" },
			);
		const control = [
			"--actor",
			"human:fixture",
			"--reason",
			"Synthetic drill",
			"--evidence",
			"approval:fixture",
		];
		expect(invoke("engage", ...control).exitCode).toBe(1);
		expect(s.getKillStatus(db, "r1").blocked).toBe(false);
		const engaged = invoke("engage", ...control, "--synthetic");
		expect(engaged.exitCode).toBe(0);
		expect(JSON.parse(invoke("status").stdout.toString()).blocked).toBe(true);
		const plan = JSON.parse(invoke("plan-reset").stdout.toString());
		const stale = invoke(
			"reset",
			...control,
			"--synthetic",
			"--snapshot",
			"0".repeat(64),
			"--cleanup-evidence",
			"trace:cleanup",
		);
		expect(stale.exitCode).toBe(1);
		expect(stale.stderr.toString()).toContain("stale");
		const reset = invoke(
			"reset",
			...control,
			"--synthetic",
			"--snapshot",
			plan.snapshotHash,
			"--cleanup-evidence",
			"trace:cleanup",
		);
		expect(reset.exitCode).toBe(0);
		expect(s.getKillStatus(db, "r1").blocked).toBe(false);
		expect(db.query("SELECT expires_at AS expiry FROM leases").get()).toEqual({
			expiry: 0,
		});
	} finally {
		db.close();
		fixture.close();
	}
});

test("published offline drill runs the operator trajectory without claiming human or production qualification", () => {
	// Spawns the full 17-script drill (17 Bun subprocesses); the default
	// 5s test timeout is too tight under coverage/load.
	const child = Bun.spawnSync([process.execPath, "run", "drill"], {
		env: fixtureEnv,
		stdout: "pipe",
		stderr: "pipe",
	});
	expect(child.exitCode).toBe(0);
	const lines = child.stdout.toString().trim().split("\n");
	const result = JSON.parse(lines[0]!);
	expect(lines.slice(1).map((l) => JSON.parse(l).outcome)).toEqual([
		"verified-fixture",
		"fenced",
		"verified-fixture",
		"tamper-detected",
		"verified-standard",
		"verified-greenfield",
		"verifier-failed-closed",
		"demo-verified",
		"demo-verified",
		"demo-verified",
		"tasks-verified",
		"roles-verified",
		"demo-verified",
		"demo-verified",
		"demo-verified",
		"demo-verified",
	]);
	expect(JSON.parse(lines.at(-8)!).memoryRetrieved).toBe(true);
	expect(JSON.parse(lines.at(-7)!).budgetExhausted).toBe(true);
	expect(JSON.parse(lines.at(-1)!).consolidated).toBe(true);
	expect(JSON.parse(lines.at(-1)!).memoryRetrieved).toBe(true);
	expect(JSON.parse(lines.at(-2)!).budgetExhausted).toBe(true);
	expect(JSON.parse(lines.at(-3)!).tasksCompleted).toBe(3);
	expect(JSON.parse(lines.at(-1)!).memoryRetrieved).toBe(true);
	expect(JSON.parse(lines[3]!).takeover).toBe(true);
	expect(result.mode).toBe("synthetic");
	expect(result.attestation).toBe("automated-fixture-only");
	expect(result.events).toEqual([
		"framework-verified",
		"run-opened",
		"phase-committed",
		"awaiting-human",
		"interrupted-action",
		"kill-engaged",
		"killed-write-denied",
		"reset-planned",
		"reset-recorded",
		"stale-lease-denied",
	]);
}, 30_000);

test("strict CLI rejects duplicate, misplaced and malformed flags without leaking values or creating stores", () => {
	const fixture = frameworkFixture();
	const path = join(fixture.dir, "untouched.sqlite");
	try {
		for (const args of [
			["record", "--epoch", "1", "--epoch", "2", "--json"],
			[
				"status",
				"--db",
				path,
				"--run",
				"r1",
				"--goal",
				"synthetic-sensitive-marker",
				"--json",
			],
			["record", "--epoch", "--run", "synthetic-sensitive-marker", "--json"],
			["check-framework", "--commit", "synthetic-sensitive-marker", "--json"],
		]) {
			const child = Bun.spawnSync([process.execPath, cli, ...args], {
				cwd: fixture.dir,
				env: fixtureEnv,
				stdout: "pipe",
				stderr: "pipe",
			});
			expect(child.exitCode).toBe(1);
			expect(child.stdout.toString()).toBe("");
			expect(child.stderr.toString()).not.toContain(
				"synthetic-sensitive-marker",
			);
			expect(child.stderr.toString()).not.toContain(" at ");
		}
		expect(existsSync(path)).toBe(false);
		const human = Bun.spawnSync(
			[process.execPath, cli, "status", "--db", path, "--run", "r1"],
			{ cwd: fixture.dir, env: fixtureEnv, stdout: "pipe", stderr: "pipe" },
		);
		expect(human.stdout.toString()).toContain("No runs");
		expect(human.stdout.toString()).not.toStartWith("{");
	} finally {
		fixture.close();
	}
});

test("legacy phase text cannot inject a forged kill-status line into human orientation", () => {
	const fixture = frameworkFixture();
	const path = join(fixture.dir, "legacy.sqlite");
	const db = s.openDb(path);
	try {
		s.initSchema(db);
		recordTransitionForMigration(db, {
			runId: "legacy",
			phase: "legacy\nKill: clear",
			status: "committed",
			resumePoint: "next",
		});
		s.engageKill(db, {
			scope: "global",
			actor: "human:fixture",
			reason: "Synthetic fixture",
			evidenceRef: "approval:fixture",
			synthetic: true,
		});
		const child = Bun.spawnSync(
			[process.execPath, cli, "status", "--db", path, "--run", "legacy"],
			{ cwd: fixture.dir, env: fixtureEnv, stdout: "pipe", stderr: "pipe" },
		);
		expect(child.exitCode).toBe(0);
		expect(child.stdout.toString()).toStartWith("Kill: BLOCKED\n");
		expect(child.stdout.toString()).not.toContain("\nKill: clear");
	} finally {
		db.close();
		fixture.close();
	}
});

test("audit is read-only: absent database stays absent and extra options are rejected", () => {
	const fixture = frameworkFixture();
	try {
		const dbPath = join(fixture.dir, "absent.sqlite");
		const audit = Bun.spawnSync(
			[process.execPath, cli, "audit", "--db", dbPath, "--json"],
			{ cwd: fixture.dir, env: fixtureEnv, stdout: "pipe", stderr: "pipe" },
		);
		expect(audit.exitCode).toBe(0);
		expect(JSON.parse(audit.stdout.toString())).toEqual({
			domains: [],
			fenced: false,
		});
		expect(existsSync(dbPath)).toBe(false);
		const invalid = Bun.spawnSync(
			[process.execPath, cli, "audit", "--db", dbPath, "--run", "x"],
			{ cwd: fixture.dir, env: fixtureEnv, stdout: "pipe", stderr: "pipe" },
		);
		expect(invalid.exitCode).toBe(1);
		expect(invalid.stderr.toString()).toContain(
			"Option --run is not valid for audit",
		);
	} finally {
		fixture.close();
	}
});

test("recover refuses without controller attestation and with non-sysfs parent", () => {
	const fixture = frameworkFixture();
	try {
		const path = join(fixture.dir, "recover.sqlite");
		const db = s.openDb(path);
		s.initSchema(db);
		const now = Date.now();
		const ctx = {
			runId: "r1",
			threadId: "main",
			workspace: "fixture:workspace",
			owner: "operator",
			epoch: 1,
			nowMs: now,
		};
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
				runbook: "fixture",
				goal: "recover cli fixture",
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
				{
					scope: "global",
					tool: "runner.launch",
					pattern: "*",
					effect: "allow",
				},
			],
		};
		const domainId = "00000000-0000-4000-8000-000000000051";
		const admitted = s.admitDomain(
			db,
			ctx,
			{
				domainId,
				endpoint: "crun:///fixture/crun-state",
				config: {
					inputRoot: "/fixture/input",
					workspaceRoot: "/fixture/work",
					workerSha256: "a".repeat(64),
				},
				deadlineMs: now + 600000,
				authority: { kind: "root" },
				profileVersion: 2,
				backend: "crun",
				artifactDigest: `sha256:${"c".repeat(64)}`,
				cgroupLeaf: "loom-direct-leaf",
			},
			policy,
		);
		expect(admitted.domain).not.toBeNull();
		db.close();
		const run = (args: string[]) =>
			Bun.spawnSync([process.execPath, cli, ...args], {
				cwd: fixture.dir,
				env: fixtureEnv,
				stdout: "pipe",
				stderr: "pipe",
			});
		const noAttest = run([
			"recover",
			"--db",
			path,
			"--domain",
			domainId,
			"--cgroup-parent",
			"/sys/fs/cgroup",
			"--json",
		]);
		expect(noAttest.exitCode).toBe(0);
		expect(JSON.parse(noAttest.stdout.toString())).toEqual({
			domainId,
			stopped: false,
			failure: "interrupted",
			unresolved: true,
		});
		const badParent = run([
			"recover",
			"--db",
			path,
			"--domain",
			domainId,
			"--cgroup-parent",
			join(fixture.dir, "sysfs"),
			"--controller-gone",
			"--json",
		]);
		expect(badParent.exitCode).toBe(0);
		expect(JSON.parse(badParent.stdout.toString()).failure).toBe("backend");
		const missing = run(["recover", "--db", path, "--json"]);
		expect(missing.exitCode).toBe(1);
		expect(missing.stderr.toString()).toContain("--domain is required");
	} finally {
		fixture.close();
	}
});

test("memory CLI writes and retrieves thread memory; secret body denied", () => {
	const fixture = frameworkFixture();
	try {
		const path = join(fixture.dir, "memory.sqlite");
		const db = s.openDb(path);
		s.initSchema(db);
		const now = Date.now();
		const ctx = {
			runId: "r1",
			threadId: "main",
			workspace: "fixture:workspace",
			owner: "worker",
			epoch: 1,
			nowMs: now,
		};
		expect(
			s.acquireWorkspaceLease(db, {
				runId: "r1",
				workspace: ctx.workspace,
				owner: "worker",
				ttlMs: 600_000,
				nowMs: now,
			}),
		).toEqual({ ok: true, epoch: 1 });
		s.initRun(
			db,
			{
				runId: "r1",
				runbook: "memory-cli",
				goal: "memory cli fixture",
				scale: "small",
				frameworkCommit: "a".repeat(40),
				frameworkVersion: "2.1.0",
				frameworkLockSha256: "b".repeat(64),
			},
			ctx,
		);
		const actionId = "00000000-0000-4000-8000-000000000777";
		s.openAction(db, {
			runId: "r1",
			threadId: "main",
			actionId,
			action: "fixture:source",
			actor: "agent:fixture",
			tier: "standard",
		});
		db.close();
		const base = [
			"--db",
			path,
			"--run",
			"r1",
			"--thread",
			"main",
			"--workspace",
			"fixture:workspace",
			"--owner",
			"worker",
			"--epoch",
			"1",
		];
		const run = (args: string[]) =>
			Bun.spawnSync([process.execPath, cli, ...args], {
				cwd: fixture.dir,
				env: fixtureEnv,
				stdout: "pipe",
				stderr: "pipe",
			});
		const written = run([
			"memory",
			"write",
			...base,
			"--record",
			"cli-m1",
			"--scope",
			"thread:main",
			"--classification",
			"fact",
			"--body",
			"cli note",
			"--evidence",
			`trace:action:r1/main/${actionId}`,
			"--json",
		]);
		expect(written.exitCode).toBe(0);
		expect(JSON.parse(written.stdout.toString()).recordId).toBe("cli-m1");
		const read = run([
			"memory",
			"retrieve",
			...base,
			"--scope",
			"thread:main",
			"--json",
		]);
		expect(read.exitCode).toBe(0);
		expect(
			JSON.parse(read.stdout.toString()).records.map(
				(r: { recordId: string }) => r.recordId,
			),
		).toEqual(["cli-m1"]);
		const secret = run([
			"memory",
			"write",
			...base,
			"--record",
			"cli-m2",
			"--scope",
			"thread:main",
			"--classification",
			"fact",
			"--body",
			"token = abcdefgh12345678", // gitleaks:allow (synthetic denial-test fixture)
			"--evidence",
			`trace:action:r1/main/${actionId}`,
			"--json",
		]);
		expect(secret.exitCode).toBe(1);
		expect(secret.stderr.toString()).toContain(
			"secret-shaped (credential-assignment)",
		);
	} finally {
		fixture.close();
	}
});

test("memory CLI governance: approve then quarantine; consolidate needs consolidator lease", () => {
	const fixture = frameworkFixture();
	try {
		const path = join(fixture.dir, "memory-gov.sqlite");
		const db = s.openDb(path);
		s.initSchema(db);
		const now = Date.now();
		const ctx = {
			runId: "r1",
			threadId: "main",
			workspace: "fixture:workspace",
			owner: "worker",
			epoch: 1,
			nowMs: now,
		};
		expect(
			s.acquireWorkspaceLease(db, {
				runId: "r1",
				workspace: ctx.workspace,
				owner: "worker",
				ttlMs: 600_000,
				nowMs: now,
			}),
		).toEqual({ ok: true, epoch: 1 });
		s.initRun(
			db,
			{
				runId: "r1",
				runbook: "memory-cli-gov",
				goal: "memory governance cli",
				scale: "small",
				frameworkCommit: "a".repeat(40),
				frameworkVersion: "2.1.0",
				frameworkLockSha256: "b".repeat(64),
			},
			ctx,
		);
		const provAction = "00000000-0000-4000-8000-000000000881";
		s.openAction(db, {
			runId: "r1",
			threadId: "main",
			actionId: provAction,
			action: "fixture:source",
			actor: "agent:fixture",
			tier: "standard",
		});
		const approvalAction = "00000000-0000-4000-8000-000000000882";
		s.openAction(db, {
			runId: "r1",
			threadId: "main",
			actionId: approvalAction,
			action: "fixture:approval",
			actor: "agent:fixture",
			tier: "high-risk",
		});
		s.recordVerdict(db, {
			runId: "r1",
			threadId: "main",
			actionId: approvalAction,
			actor: "human:operator",
			decision: "allowed",
			evidenceRef: "approval:memory-cli",
		});
		const approvalAction2 = "00000000-0000-4000-8000-000000000883";
		const approvalAction3 = "00000000-0000-4000-8000-000000000884";
		for (const extra of [approvalAction2, approvalAction3]) {
			s.openAction(db, {
				runId: "r1",
				threadId: "main",
				actionId: extra,
				action: "fixture:approval",
				actor: "agent:fixture",
				tier: "high-risk",
			});
			s.recordVerdict(db, {
				runId: "r1",
				threadId: "main",
				actionId: extra,
				actor: "human:operator",
				decision: "allowed",
				evidenceRef: "approval:memory-cli",
			});
		}
		s.writeMemory(db, ctx, {
			recordId: "gov-m1",
			scope: "run:r1",
			classification: "fact",
			body: "governed fact",
			provenanceEvidenceRef: `trace:action:r1/main/${provAction}`,
		});
		db.close();
		const base = [
			"--db",
			path,
			"--run",
			"r1",
			"--thread",
			"main",
			"--workspace",
			"fixture:workspace",
			"--owner",
			"worker",
			"--epoch",
			"1",
		];
		const run = (args: string[]) =>
			Bun.spawnSync([process.execPath, cli, ...args], {
				cwd: fixture.dir,
				env: fixtureEnv,
				stdout: "pipe",
				stderr: "pipe",
			});
		const approved = run([
			"memory",
			"approve",
			...base,
			"--record",
			"gov-m1",
			"--approval-action",
			approvalAction,
			"--evidence",
			"approval:memory-cli",
			"--json",
		]);
		expect(approved.exitCode).toBe(0);
		expect(JSON.parse(approved.stdout.toString()).status).toBe("approved");
		const seen = run([
			"memory",
			"retrieve",
			...base,
			"--scope",
			"run:r1",
			"--json",
		]);
		expect(
			JSON.parse(seen.stdout.toString()).records.map(
				(r: { recordId: string }) => r.recordId,
			),
		).toEqual(["gov-m1"]);
		const quarantined = run([
			"memory",
			"quarantine",
			...base,
			"--record",
			"gov-m1",
			"--approval-action",
			approvalAction2,
			"--evidence",
			"approval:memory-cli",
			"--json",
		]);
		expect(quarantined.exitCode).toBe(0);
		expect(JSON.parse(quarantined.stdout.toString()).status).toBe(
			"quarantined",
		);
		const promoted = run([
			"memory",
			"promote",
			...base,
			"--record",
			"gov-m1",
			"--approval-action",
			approvalAction3,
			"--evidence",
			"approval:memory-cli",
			"--json",
		]);
		expect(promoted.exitCode).toBe(0);
		expect(JSON.parse(promoted.stdout.toString()).status).toBe("approved");
	} finally {
		fixture.close();
	}
});

test("memory CLI consolidate merges within scope for the consolidator lease only", () => {
	const fixture = frameworkFixture();
	try {
		const path = join(fixture.dir, "memory-consol.sqlite");
		const db = s.openDb(path);
		s.initSchema(db);
		const now = Date.now();
		const ctx = {
			runId: "r1",
			threadId: "main",
			workspace: "fixture:consol",
			owner: "consolidator",
			epoch: 1,
			nowMs: now,
		};
		expect(
			s.acquireWorkspaceLease(db, {
				runId: "r1",
				workspace: ctx.workspace,
				owner: "consolidator",
				ttlMs: 600_000,
				nowMs: now,
			}),
		).toEqual({ ok: true, epoch: 1 });
		s.initRun(
			db,
			{
				runId: "r1",
				runbook: "memory-consol",
				goal: "consolidate cli fixture",
				scale: "small",
				frameworkCommit: "a".repeat(40),
				frameworkVersion: "2.1.0",
				frameworkLockSha256: "b".repeat(64),
			},
			ctx,
		);
		const provAction = "00000000-0000-4000-8000-000000000901";
		s.openAction(db, {
			runId: "r1",
			threadId: "main",
			actionId: provAction,
			action: "fixture:source",
			actor: "agent:fixture",
			tier: "standard",
		});
		const prov = `trace:action:r1/main/${provAction}`;
		s.writeMemory(db, ctx, {
			recordId: "n-a",
			scope: "thread:main",
			classification: "fact",
			body: "note a",
			provenanceEvidenceRef: prov,
		});
		s.writeMemory(db, ctx, {
			recordId: "n-b",
			scope: "thread:main",
			classification: "fact",
			body: "note b",
			provenanceEvidenceRef: prov,
		});
		db.close();
		const run = (owner: string) =>
			Bun.spawnSync(
				[
					process.execPath,
					cli,
					"memory",
					"consolidate",
					"--db",
					path,
					"--run",
					"r1",
					"--thread",
					"main",
					"--workspace",
					"fixture:consol",
					"--owner",
					owner,
					"--epoch",
					"1",
					"--record",
					"n-merged",
					"--from-record",
					"n-b",
					"--into-record",
					"n-a",
					"--body",
					"note a\nnote b",
					"--evidence",
					prov,
					"--json",
				],
				{ cwd: fixture.dir, env: fixtureEnv, stdout: "pipe", stderr: "pipe" },
			);
		const denied = run("worker");
		expect(denied.exitCode).toBe(1);
		const merged = run("consolidator");
		expect(merged.exitCode).toBe(0);
		expect(JSON.parse(merged.stdout.toString()).recordId).toBe("n-merged");
	} finally {
		fixture.close();
	}
});

test("memory CLI blast-radius lists cross-run readers from receipts", () => {
	const fixture = frameworkFixture();
	try {
		const path = join(fixture.dir, "memory-blast.sqlite");
		const db = s.openDb(path);
		s.initSchema(db);
		const now = Date.now();
		const mkCtx = (runId: string) => ({
			runId,
			threadId: "main",
			workspace: `ws-${runId}`,
			owner: "worker",
			epoch: 1,
			nowMs: now,
		});
		for (const runId of ["r1", "r2"]) {
			const c = mkCtx(runId);
			expect(
				s.acquireWorkspaceLease(db, {
					runId,
					workspace: c.workspace,
					owner: "worker",
					ttlMs: 600_000,
					nowMs: now,
				}),
			).toEqual({ ok: true, epoch: 1 });
			s.initRun(
				db,
				{
					runId,
					runbook: "memory-blast",
					goal: "blast radius fixture",
					scale: "small",
					frameworkCommit: "a".repeat(40),
					frameworkVersion: "2.1.0",
					frameworkLockSha256: "b".repeat(64),
				},
				c,
			);
		}
		const ctx1 = mkCtx("r1");
		const ctx2 = mkCtx("r2");
		const provAction = "00000000-0000-4000-8000-000000000991";
		s.openAction(db, {
			runId: "r1",
			threadId: "main",
			actionId: provAction,
			action: "fixture:source",
			actor: "agent:fixture",
			tier: "standard",
		});
		s.createGrant(db, {
			grantId: "00000000-0000-4000-8000-000000000992",
			runId: "r1",
			threadId: "main",
			tool: "memory:write",
			pattern: "org:acme",
			expiresAt: now + 3_600_000,
			actor: "human:operator",
			evidenceRef: "approval:blast-fixture",
		});
		s.writeMemory(db, ctx1, {
			recordId: "b1",
			scope: "org:acme",
			classification: "fact",
			body: "org blast fact",
			provenanceEvidenceRef: `trace:action:r1/main/${provAction}`,
		});
		const approvalAction = "00000000-0000-4000-8000-000000000993";
		s.openAction(db, {
			runId: "r1",
			threadId: "main",
			actionId: approvalAction,
			action: "fixture:approval",
			actor: "agent:fixture",
			tier: "high-risk",
		});
		s.recordVerdict(db, {
			runId: "r1",
			threadId: "main",
			actionId: approvalAction,
			actor: "human:operator",
			decision: "allowed",
			evidenceRef: "approval:blast-fixture",
		});
		s.approveMemory(db, ctx1, {
			recordId: "b1",
			approvalActionId: approvalAction,
			evidenceRef: "approval:blast-fixture",
		});
		s.createGrant(db, {
			grantId: "00000000-0000-4000-8000-000000000994",
			runId: "r2",
			threadId: "main",
			tool: "memory:read",
			pattern: "org:acme",
			expiresAt: now + 3_600_000,
			actor: "human:operator",
			evidenceRef: "approval:blast-fixture",
		});
		expect(
			s.retrieveMemory(db, ctx2, { scope: "org:acme" }).map((r) => r.recordId),
		).toEqual(["b1"]);
		db.close();
		const blast = Bun.spawnSync(
			[
				process.execPath,
				cli,
				"memory",
				"blast-radius",
				"--db",
				path,
				"--record",
				"b1",
				"--json",
			],
			{ cwd: fixture.dir, env: fixtureEnv, stdout: "pipe", stderr: "pipe" },
		);
		expect(blast.exitCode).toBe(0);
		expect(JSON.parse(blast.stdout.toString())).toEqual({
			recordId: "b1",
			readers: [{ readerRunId: "r2", readerThreadId: "main", receiptCount: 1 }],
		});
		const absent = join(fixture.dir, "absent-blast.sqlite");
		const missing = Bun.spawnSync(
			[
				process.execPath,
				cli,
				"memory",
				"blast-radius",
				"--db",
				absent,
				"--record",
				"b1",
				"--json",
			],
			{ cwd: fixture.dir, env: fixtureEnv, stdout: "pipe", stderr: "pipe" },
		);
		expect(missing.exitCode).toBe(1);
		expect(existsSync(absent)).toBe(false);
	} finally {
		fixture.close();
	}
});

test("task CLI gates completion on dependencies and claims within bounds", () => {
	const fixture = frameworkFixture();
	try {
		const path = join(fixture.dir, "tasks-cli.sqlite");
		const db = s.openDb(path);
		s.initSchema(db);
		const now = Date.now();
		const ctx = {
			runId: "r1",
			threadId: "main",
			workspace: "fixture:tasks",
			owner: "worker",
			epoch: 1,
			nowMs: now,
		};
		expect(
			s.acquireWorkspaceLease(db, {
				runId: "r1",
				workspace: ctx.workspace,
				owner: "worker",
				ttlMs: 600_000,
				nowMs: now,
			}),
		).toEqual({ ok: true, epoch: 1 });
		s.initRun(
			db,
			{
				runId: "r1",
				runbook: "tasks-cli",
				goal: "task cli fixture",
				scale: "standard",
				frameworkCommit: "a".repeat(40),
				frameworkVersion: "2.1.0",
				frameworkLockSha256: "b".repeat(64),
			},
			ctx,
		);
		db.close();
		const base = [
			"--db",
			path,
			"--run",
			"r1",
			"--thread",
			"main",
			"--workspace",
			"fixture:tasks",
			"--owner",
			"worker",
			"--epoch",
			"1",
		];
		const run = (args: string[]) =>
			Bun.spawnSync([process.execPath, cli, ...args], {
				cwd: fixture.dir,
				env: fixtureEnv,
				stdout: "pipe",
				stderr: "pipe",
			});
		const plan = run([
			"task",
			"create",
			...base,
			"--task",
			"plan",
			"--kind",
			"plan",
			"--role",
			"planner",
			"--json",
		]);
		expect(plan.exitCode).toBe(0);
		expect(JSON.parse(plan.stdout.toString()).state).toBe("ready");
		const impl = run([
			"task",
			"create",
			...base,
			"--task",
			"impl",
			"--kind",
			"implement",
			"--role",
			"developer",
			"--depends-on",
			"plan",
			"--json",
		]);
		expect(impl.exitCode).toBe(0);
		const early = run([
			"task",
			"complete",
			...base,
			"--task",
			"impl",
			"--evidence",
			"trace:task-impl",
			"--json",
		]);
		expect(early.exitCode).toBe(1);
		const done = run([
			"task",
			"complete",
			...base,
			"--task",
			"plan",
			"--evidence",
			"trace:task-plan",
			"--json",
		]);
		expect(done.exitCode).toBe(0);
		const claimed = run([
			"task",
			"claim",
			...base,
			"--task",
			"impl",
			"--max-parallel",
			"2",
			"--json",
		]);
		expect(claimed.exitCode).toBe(0);
		expect(JSON.parse(claimed.stdout.toString()).state).toBe("running");
		const listed = run(["task", "list", "--db", path, "--run", "r1", "--json"]);
		expect(listed.exitCode).toBe(0);
		expect(
			JSON.parse(listed.stdout.toString()).tasks.map(
				(t: { taskId: string; state: string }) => [t.taskId, t.state],
			),
		).toEqual([
			["impl", "running"],
			["plan", "completed"],
		]);
		const late = run([
			"task",
			"create",
			...base,
			"--task",
			"late",
			"--kind",
			"implement",
			"--deadline-ms",
			String(Date.now() - 1000),
			"--json",
		]);
		expect(late.exitCode).toBe(0);
		const lateClaim = run([
			"task",
			"claim",
			...base,
			"--task",
			"late",
			"--max-parallel",
			"2",
			"--json",
		]);
		expect(lateClaim.exitCode).toBe(1);
		expect(lateClaim.stderr.toString()).toContain("Task deadline passed");
	} finally {
		fixture.close();
	}
});

test("gateway check CLI evaluates reserve bounds read-only", () => {
	const fixture = frameworkFixture();
	try {
		const path = join(fixture.dir, "gateway-check.sqlite");
		const db = s.openDb(path);
		s.initSchema(db);
		const now = Date.now();
		const mk = (runId: string) => ({
			runId,
			threadId: "main",
			workspace: `ws-${runId}`,
			owner: "worker",
			epoch: 1,
			nowMs: now,
		});
		for (const runId of ["r1", "r2"]) {
			const c = mk(runId);
			expect(
				s.acquireWorkspaceLease(db, {
					runId,
					workspace: c.workspace,
					owner: "worker",
					ttlMs: 600_000,
					nowMs: now,
				}),
			).toEqual({ ok: true, epoch: 1 });
			s.initRun(
				db,
				{
					runId,
					runbook: "gateway-check",
					goal: "gateway check fixture",
					scale: "small",
					frameworkCommit: "a".repeat(40),
					frameworkVersion: "2.1.0",
					frameworkLockSha256: "b".repeat(64),
				},
				c,
			);
		}
		s.setBudgetLimit(db, { runId: "r1", kind: "cost-tokens", limit: 100 });
		db.close();
		const run = (runId: string, extra: string[]) =>
			Bun.spawnSync(
				[
					process.execPath,
					cli,
					"gateway",
					"check",
					"--db",
					path,
					"--run",
					runId,
					"--thread",
					"main",
					"--workspace",
					`ws-${runId}`,
					"--owner",
					"worker",
					"--epoch",
					"1",
					...extra,
					"--json",
				],
				{ cwd: fixture.dir, env: fixtureEnv, stdout: "pipe", stderr: "pipe" },
			);
		const over = run("r1", ["--estimate", "150"]);
		expect(over.exitCode).toBe(0);
		expect(JSON.parse(over.stdout.toString())).toEqual({
			ok: false,
			used: 0,
			limit: 100,
			estimate: 150,
			inFlightReserved: 0,
		});
		const withInflight = run("r1", ["--estimate", "50", "--inflight", "60"]);
		expect(JSON.parse(withInflight.stdout.toString()).ok).toBe(false);
		const within = run("r1", ["--estimate", "50"]);
		expect(JSON.parse(within.stdout.toString()).ok).toBe(true);
		const unconfigured = run("r2", ["--estimate", "1"]);
		expect(unconfigured.exitCode).toBe(1);
		expect(unconfigured.stderr.toString()).toContain("explicitly configured");
	} finally {
		fixture.close();
	}
});

test("gateway call without a key fails before creating the ledger database", () => {
	const fixture = frameworkFixture();
	try {
		const path = join(fixture.dir, "gateway-ledger.sqlite");
		const child = Bun.spawnSync(
			[
				process.execPath,
				cli,
				"gateway",
				"call",
				"--db",
				path,
				"--run",
				"gw1",
				"--thread",
				"main",
				"--workspace",
				"fixture:gateway-ledger",
				"--owner",
				"worker",
				"--epoch",
				"1",
				"--actor",
				"human:operator",
				"--json",
			],
			{
				cwd: fixture.dir,
				env: { ...fixtureEnv, HOME: fixture.dir },
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		expect(child.exitCode).toBe(1);
		expect(child.stderr.toString()).toContain("OPENROUTER_API_KEY not set");
		expect(existsSync(path)).toBe(false);
	} finally {
		fixture.close();
	}
});

function gatewayLedgerSetup(
	path: string,
	runId: string,
	workspace: string,
	actionId: string,
	intentId: string,
	callId: string,
) {
	const db = s.openDb(path);
	s.initSchema(db);
	const ctx = {
		runId,
		threadId: "main",
		workspace,
		owner: "worker",
		epoch: 1,
		nowMs: Date.now(),
	};
	expect(
		s.acquireWorkspaceLease(db, {
			runId,
			workspace,
			owner: "worker",
			ttlMs: 600_000,
			nowMs: ctx.nowMs,
		}),
	).toEqual({ ok: true, epoch: 1 });
	s.initRun(
		db,
		{
			runId,
			runbook: "gateway-ledger",
			goal: "gateway cli fence/reconcile fixture",
			scale: "small",
			frameworkCommit: "a".repeat(40),
			frameworkVersion: "2.1.0",
			frameworkLockSha256: "b".repeat(64),
		},
		ctx,
	);
	s.setBudgetLimit(db, { runId, kind: "cost-tokens", limit: 200_000 });
	s.openAction(db, {
		runId,
		threadId: "main",
		actionId,
		action: "fixture:gateway",
		actor: "agent:fixture",
		tier: "standard",
	});
	s.recordVerdict(db, {
		runId,
		threadId: "main",
		actionId,
		actor: "human:operator",
		decision: "allowed",
		evidenceRef: "approval:gateway-fixture",
	});
	const intent: s.OutboxIntent = {
		intentId,
		actionId,
		kind: "fixture:gateway-call",
		target: "fixture:gateway:fixture.chat",
		payload: s.gatewayIntentPayload({
			callId,
			operationId: "fixture.chat",
			body: "{}",
			estimateTokens: 50,
		}),
		replay: "reconcile",
	};
	db.transaction(() => s.enqueueOutbox(db, ctx, intent)).immediate();
	return { db, ctx, intent };
}

test("gateway call is denied while an unresolved gateway intent exists for the run", () => {
	const fixture = frameworkFixture();
	try {
		const path = join(fixture.dir, "gw-fence.sqlite");
		const { db } = gatewayLedgerSetup(
			path,
			"gw1",
			"fixture:gateway-ledger",
			"00000000-0000-4000-8000-000000000901",
			"00000000-0000-4000-8000-000000000902",
			"fence-1",
		);
		db.close();
		const child = Bun.spawnSync(
			[
				process.execPath,
				cli,
				"gateway",
				"call",
				"--db",
				path,
				"--run",
				"gw1",
				"--thread",
				"main",
				"--workspace",
				"fixture:gateway-ledger",
				"--owner",
				"worker",
				"--epoch",
				"1",
				"--actor",
				"human:operator",
				"--json",
			],
			{
				cwd: fixture.dir,
				env: {
					...fixtureEnv,
					HOME: fixture.dir,
					OPENROUTER_API_KEY: "sk-or-fake-for-fence-test",
				},
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		expect(child.exitCode).toBe(1);
		expect(child.stderr.toString()).toContain("unresolved gateway intent");
		const reopened = s.openExistingDb(path, true);
		try {
			expect(s.listUnresolvedOutbox(reopened, { runId: "gw1" })).toHaveLength(
				1,
			);
			expect(s.getBudget(reopened, "gw1", "cost-tokens")?.used).toBe(0);
			// An existing operator-set limit is honored, never overwritten.
			expect(s.getBudget(reopened, "gw1", "cost-tokens")?.limit).toBe(200_000);
		} finally {
			reopened.close();
		}
	} finally {
		fixture.close();
	}
});

test("gateway reconcile applies a trusted human outcome to an unknown intent", async () => {
	const fixture = frameworkFixture();
	try {
		const path = join(fixture.dir, "gw-reconcile.sqlite");
		const { db, ctx, intent } = gatewayLedgerSetup(
			path,
			"r1",
			"ws-r1",
			"00000000-0000-4000-8000-000000000903",
			"00000000-0000-4000-8000-000000000904",
			"rec-1",
		);
		// A non-gateway intent in the same DB must be refused by kind.
		s.openAction(db, {
			runId: "r1",
			threadId: "main",
			actionId: "00000000-0000-4000-8000-000000000906",
			action: "fixture:other",
			actor: "agent:fixture",
			tier: "standard",
		});
		s.recordVerdict(db, {
			runId: "r1",
			threadId: "main",
			actionId: "00000000-0000-4000-8000-000000000906",
			actor: "human:operator",
			decision: "allowed",
			evidenceRef: "approval:gateway-fixture",
		});
		const otherIntent: s.OutboxIntent = {
			intentId: "00000000-0000-4000-8000-000000000905",
			actionId: "00000000-0000-4000-8000-000000000906",
			kind: "fixture:other",
			target: "fixture:other:thing",
			payload: "{}",
			replay: "idempotent",
		};
		db.transaction(() => s.enqueueOutbox(db, ctx, otherIntent)).immediate();
		let calls = 0;
		const base = s.gatewayOutboxAdapter({
			db,
			ctx,
			operationId: "fixture.chat",
			allowlist: [
				{
					operationId: "fixture.chat",
					host: "openrouter.ai",
					pathTemplate: "/api/v1/chat/completions",
					method: "POST",
				},
			],
			allowanceExpiresAt: ctx.nowMs + 3_600_000,
			transport: async () => {
				calls++;
				return { status: 200, body: "ok", usageTokens: 40 };
			},
		});
		const crashing: s.SyntheticOutboxAdapter = {
			...base,
			execute: async (row, attemptId) => {
				await base.execute(row, attemptId);
				throw new Error("lost ack");
			},
		};
		await s.relayBatch(db, ctx, relayPolicy(db), crashing);
		expect(s.getOutbox(db, intent.intentId)?.state).toBe("unknown");
		db.close();
		const run = (
			actor: string,
			outcome = "applied",
			intentId = intent.intentId,
		) =>
			Bun.spawnSync(
				[
					process.execPath,
					cli,
					"gateway",
					"reconcile",
					"--db",
					path,
					"--intent",
					intentId,
					"--outcome",
					outcome,
					"--actor",
					actor,
					"--evidence",
					"trace:gateway-reconcile:test",
					"--json",
				],
				{ cwd: fixture.dir, env: fixtureEnv, stdout: "pipe", stderr: "pipe" },
			);
		const forged = run("agent:fixture");
		expect(forged.exitCode).toBe(1);
		expect(forged.stderr.toString()).toContain("Trusted human");
		const wrongKind = run("human:operator", "applied", otherIntent.intentId);
		expect(wrongKind.exitCode).toBe(1);
		expect(wrongKind.stderr.toString()).toContain("fixture:gateway-call");
		// not-applied via CLI would leave the intent pending forever (its
		// derived state stays pending and fences the run); host-only path.
		const notApplied = run("human:operator", "not-applied");
		expect(notApplied.exitCode).toBe(1);
		expect(notApplied.stderr.toString()).toContain("host");
		const reconciled = run("human:operator");
		expect(reconciled.exitCode).toBe(0);
		expect(JSON.parse(reconciled.stdout.toString()).state).toBe("applied");
		const conflicting = run("human:operator", "unknown");
		expect(conflicting.exitCode).toBe(1);
		expect(conflicting.stderr.toString()).toContain(
			"Conflicting terminal observation",
		);
		expect(calls).toBe(1);
		const reopened = s.openExistingDb(path, true);
		try {
			expect(s.getOutbox(reopened, intent.intentId)?.state).toBe("applied");
		} finally {
			reopened.close();
		}
	} finally {
		fixture.close();
	}
});

test("gateway cancel abandons a pending gateway intent for a human actor only", () => {
	const fixture = frameworkFixture();
	try {
		const path = join(fixture.dir, "gw-cancel.sqlite");
		const { db, intent } = gatewayLedgerSetup(
			path,
			"gw1",
			"fixture:gateway-ledger",
			"00000000-0000-4000-8000-000000000907",
			"00000000-0000-4000-8000-000000000908",
			"cancel-1",
		);
		db.close();
		const run = (actor: string) =>
			Bun.spawnSync(
				[
					process.execPath,
					cli,
					"gateway",
					"cancel",
					"--db",
					path,
					"--run",
					"gw1",
					"--thread",
					"main",
					"--workspace",
					"fixture:gateway-ledger",
					"--owner",
					"worker",
					"--epoch",
					"1",
					"--intent",
					intent.intentId,
					"--actor",
					actor,
					"--evidence",
					"trace:gateway-cancel:test",
					"--json",
				],
				{ cwd: fixture.dir, env: fixtureEnv, stdout: "pipe", stderr: "pipe" },
			);
		const forged = run("agent:fixture");
		expect(forged.exitCode).toBe(1);
		expect(forged.stderr.toString()).toContain("Trusted human");
		const cancelled = run("human:operator");
		expect(cancelled.exitCode).toBe(0);
		expect(JSON.parse(cancelled.stdout.toString()).state).toBe("cancelled");
		const reopened = s.openExistingDb(path, true);
		try {
			expect(s.getOutbox(reopened, intent.intentId)?.state).toBe("cancelled");
			expect(s.listUnresolvedOutbox(reopened, { runId: "gw1" })).toHaveLength(
				0,
			);
		} finally {
			reopened.close();
		}
	} finally {
		fixture.close();
	}
});
