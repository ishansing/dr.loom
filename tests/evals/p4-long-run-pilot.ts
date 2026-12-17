import { readFileSync } from "node:fs";
import { join } from "node:path";

// Lab-gated pilot harness for packet 65: N sequential full-driver
// greenfield runs via the existing greenfield-driver.ts, with host
// cgroup sampling between runs. Skips cleanly (exit 0, JSON note)
// unless LOOM_LAB_LONG_RUN=1 plus the full LOOM_LAB_DIRECT_* /
// WORKSPACE pin set is present. --with-crash replaces one run
// with supervisor-crash recovery. Restore remains a separate rehearsal.

const RUNS = Number(process.env.LOOM_LAB_LONG_RUN_RUNS ?? "12");
const withCrash = process.argv.includes("--with-crash");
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

if (withCrash && RUNS !== 12)
	throw new Error("--with-crash requires exactly 12 runs (packet 65)");

const CGROUP_CANDIDATES = [
	"/sys/fs/cgroup",
	`/sys/fs/cgroup/user.slice/user-${process.getuid?.() ?? 1000}.slice/user@${process.getuid?.() ?? 1000}.service`,
];

function sample(): {
	memoryCurrent: number | null;
	pidsCurrent: number | null;
	load1: number | null;
	cgroupRoot: string | null;
	error?: string;
} {
	const errors: string[] = [];
	for (const root of CGROUP_CANDIDATES) {
		try {
			const num = (name: string) => {
				const n = Number(readFileSync(`${root}/${name}`, "utf8").trim());
				return Number.isSafeInteger(n) ? n : null;
			};
			const memoryCurrent = num("memory.current");
			if (memoryCurrent !== null)
				return {
					memoryCurrent,
					pidsCurrent: num("pids.current"),
					load1: Number(readFileSync("/proc/loadavg", "utf8").split(" ")[0]),
					cgroupRoot: root,
				};
		} catch (e) {
			errors.push(e instanceof Error ? e.message : "sample-failed");
		}
	}
	return {
		memoryCurrent: null,
		pidsCurrent: null,
		load1: null,
		cgroupRoot: null,
		error: errors.join("; "),
	};
}

const before = sample();
const runs: Array<Record<string, unknown>> = [];
for (let i = 0; i < RUNS; i++) {
	const crash = withCrash && i === Math.floor(RUNS / 2);
	const child = Bun.spawnSync(
		[
			process.execPath,
			join(
				import.meta.dir,
				crash
					? "p4-long-run-crash.ts"
					: "../../research/pi/probes/p3-crash-golden/greenfield-driver.ts",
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
		(crash
			? summary.ok === true
			: summary.failure === null &&
				summary.stopped === true &&
				summary.candidateShaOk === true &&
				summary.notesShaOk === true);
	runs.push({
		run: i,
		lane: crash ? "crash-recovery" : "greenfield",
		exitCode: child.exitCode,
		ok,
		failure: summary.recoveredFailure ?? summary.failure ?? null,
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
