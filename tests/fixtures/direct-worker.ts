import { createHash } from "node:crypto";
import { readSync, writeFileSync, writeSync } from "node:fs";

// Fake direct-domain worker for portable driver tests: raw JSON lines on
// stdio (no Docker stream header). Modes via FAKE_WORKER_MODE.
const mode = process.env.FAKE_WORKER_MODE ?? "happy";
if (mode === "exit64") process.exit(64);
if (mode === "bad-protocol") {
	writeSync(1, "garbage\n");
	setInterval(() => {}, 1000);
} else if (mode === "never-ready") {
	setInterval(() => {}, 1000);
} else {
	writeSync(1, '{"version":1,"type":"ready","seq":1}\n');
	const chunk = Buffer.alloc(4096);
	const buf = Buffer.alloc(8192);
	let used = 0;
	let started = false;
	let heartbeat: ReturnType<typeof Bun.spawn> | null = null;
	while (true) {
		const size = readSync(0, chunk, 0, chunk.length, null);
		if (!size) process.exit(64);
		for (let i = 0; i < size; i++) {
			const byte = chunk[i]!;
			buf[used++] = byte;
			if (byte !== 10) continue;
			const cmd = JSON.parse(
				new TextDecoder().decode(buf.subarray(0, used - 1)),
			);
			used = 0;
			if (cmd.type === "stop") {
				heartbeat?.kill("SIGKILL");
				process.exit(0);
			}
			if (cmd.type !== "start" || started) process.exit(64);
			started = true;
			heartbeat = Bun.spawn(
				[
					process.execPath,
					"-e",
					'const fs=require("node:fs");process.on("SIGTERM",()=>{});setInterval(()=>fs.appendFileSync("heartbeat.log","x"),50);',
				],
				{ stdin: "ignore", stdout: "ignore", stderr: "ignore" },
			);
			const content = "loom synthetic candidate\n";
			writeFileSync("candidate.txt", content, { flag: "wx", mode: 0o640 });
			writeSync(
				1,
				JSON.stringify({
					version: 1,
					type: "candidate-proposed",
					seq: 2,
					path: "candidate.txt",
					sha256: createHash("sha256").update(content).digest("hex"),
				}) + "\n",
			);
		}
	}
}
