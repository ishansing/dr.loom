import { readFileSync } from "node:fs";
import { join } from "node:path";

// Lab-gated pilot harness for packet 65: N sequential full-driver
// greenfield runs via the existing greenfield-driver.ts, with host
// cgroup sampling between runs. Skips cleanly (exit 0, JSON note)
// unless LOOM_LAB_LONG_RUN=1 plus the full LOOM_LAB_DIRECT_* /
// WORKSPACE pin set is present. Pilot scope only covers the
// sequential-repeat + sampling cells of packet 65; kill/recovery
// and restore cells are separate lab harnesses by design.

const RUNS = Number(process.env.LOOM_LAB_LONG_RUN_RUNS ?? "12");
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
	required.some((name) => !process.env[name]) ||
	!Number.isSafeInteger(RUNS) ||
	RUNS < 1 ||
	RUNS > 50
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

function sample(): {
	memoryCurrent: number | null;
	pidsCurrent: number | null;
	load1: number | null;
	error?: string;
} {
	try {
		const num = (path: string) => {
			const raw = readFileSync(path, "utf8").trim();
			const n = Number(raw);
			return Number.isSafeInteger(n) ? n : null;
		};
		return {
			memoryCurrent: num("/sys/fs/cgroup/memory.current"),
			pidsCurrent: num("/sys/fs/cgroup/pids.current"),
			load1: Number(readFileSync("/proc/loadavg", "utf8").split(" ")[0]),
		};
	} catch (e) {
		return {
			memoryCurrent: null,
			pidsCurrent: null,
			load1: null,
			error: e instanceof Error ? e.message : "sample-failed",
		};
	}
}

const before = sample();
const runs: Array<Record<string, unknown>> = [];
for (let i = 0; i < RUNS; i++) {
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
	const text = child.stdout.toString().trim();
	let summary: Record<string, unknown> = { raw: text.slice(0, 200) };
	try {
		summary = JSON.parse(text.split("\n").at(-1) ?? "{}");
	} catch {}
	const ok =
		child.exitCode === 0 &&
		summary.failure === null &&
		summary.stopped === true &&
		summary.candidateShaOk === true &&
		summary.notesShaOk === true;
	runs.push({
		run: i,
		exitCode: child.exitCode,
		ok,
		failure: summary.failure ?? null,
	});
	if (!ok) break;
}
const after = sample();
const passed = runs.filter((r) => r.ok).length;
console.log(
	JSON.stringify({
		skipped: false,
		requestedRuns: RUNS,
		completedRuns: runs.length,
		passed,
		sampleBefore: before,
		sampleAfter: after,
		memoryDeltaBytes:
			before.memoryCurrent !== null && after.memoryCurrent !== null
				? after.memoryCurrent - before.memoryCurrent
				: null,
		runs,
	}),
);
if (passed !== RUNS) process.exitCode = 1;
