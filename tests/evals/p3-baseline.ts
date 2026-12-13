import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

// Repeated-run baseline for the portable goldens (not a CI gate: timings
// are environment-sensitive). Asserts stable outcomes/dispatch counts
// across reps and records median fixture duration. Cost stays explicit:
const COST = "unpriced-synthetic";

const lanes = [
	{
		name: "small",
		file: "p3-offline-golden.ts",
		outcome: "verified-fixture",
		dispatches: 1,
		interventionsPerRun: 0,
	},
	{
		name: "standard",
		file: "p3-standard-golden.ts",
		outcome: "verified-standard",
		dispatches: 2,
		interventionsPerRun: 1,
	},
	{
		name: "greenfield",
		file: "p3-greenfield-golden.ts",
		outcome: "verified-greenfield",
		dispatches: 2,
		interventionsPerRun: 1,
	},
	{
		name: "demo",
		file: "p3-product-demo.ts",
		outcome: "demo-verified",
		dispatches: 2,
		interventionsPerRun: 1,
	},
	{
		name: "demo-memory",
		file: "p3-product-demo.ts",
		args: ["--memory"],
		outcome: "demo-verified",
		dispatches: 2,
		interventionsPerRun: 1,
	},
	{
		name: "demo-tasks",
		file: "p3-product-demo.ts",
		args: ["--tasks"],
		outcome: "demo-verified",
		dispatches: 2,
		interventionsPerRun: 1,
	},
	{
		name: "demo-memory-tasks",
		file: "p3-product-demo.ts",
		args: ["--memory", "--tasks"],
		outcome: "demo-verified",
		dispatches: 2,
		interventionsPerRun: 1,
	},
	{
		name: "demo-budget-memory",
		file: "p3-product-demo.ts",
		args: ["--memory", "--budget"],
		outcome: "demo-verified",
		dispatches: 2,
		interventionsPerRun: 1,
	},
] as const;

const REPS = 3;
const summary: Record<string, unknown> = {};
for (const lane of lanes) {
	const durations: number[] = [];
	for (let rep = 0; rep < REPS; rep++) {
		const child = Bun.spawnSync(
			[
				process.execPath,
				fileURLToPath(new URL(`./${lane.file}`, import.meta.url)),
				...("args" in lane ? lane.args : []),
			],
			{ stdout: "pipe", stderr: "pipe" },
		);
		assert.equal(child.exitCode, 0, `${lane.name} rep ${rep} failed`);
		const lines = child.stdout.toString().trim().split("\n");
		const out = JSON.parse(lines[lines.length - 1]!);
		assert.equal(out.outcome, lane.outcome, `${lane.name} rep ${rep}`);
		assert.equal(out.dispatches, lane.dispatches, `${lane.name} rep ${rep}`);
		assert.equal(typeof out.durationMs, "number");
		durations.push(out.durationMs);
	}
	durations.sort((a, b) => a - b);
	summary[lane.name] = {
		outcome: lane.outcome,
		dispatchesPerRun: lane.dispatches,
		interventionsPerRun: lane.interventionsPerRun,
		failedAttempts: 0,
		durationsMs: durations,
		medianMs: durations[Math.floor(durations.length / 2)],
		cost: COST,
	};
}
console.log(JSON.stringify({ runsPerLane: REPS, cost: COST, lanes: summary }));
