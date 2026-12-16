import { createHash } from "node:crypto";
import { readFileSync, readSync, writeFileSync, writeSync } from "node:fs";

// Fake direct-domain worker for portable driver tests: raw JSON lines on
// stdio (no Docker stream header). Modes via FAKE_WORKER_MODE.
const mode = process.env.FAKE_WORKER_MODE ?? "happy";
if (mode === "exit64") process.exit(64);
if (mode === "bad-protocol") {
	writeSync(1, "garbage\n");
	setInterval(() => {}, 1000);
} else if (mode === "scalar-json") {
	writeSync(1, "123\n");
	setInterval(() => {}, 1000);
} else if (mode === "oversize-line") {
	writeSync(1, `${"x".repeat(70_000)}\n`);
	setInterval(() => {}, 1000);
} else if (mode === "oversize-frame") {
	writeSync(1, "x".repeat(70_000));
	setInterval(() => {}, 1000);
} else if (mode === "unknown-msg") {
	writeSync(
		1,
		'{"version":1,"type":"ready","seq":1}\n{"version":1,"type":"bogus"}\n',
	);
	setInterval(() => {}, 1000);
} else if (mode === "never-ready") {
	setInterval(() => {}, 1000);
} else {
	writeSync(1, '{"version":1,"type":"ready","seq":1}\n');
	const chunk = Buffer.alloc(4096);
	const buf = Buffer.alloc(8192);
	let used = 0;
	let seqCounter = 1;
	let awaitingGateway = false;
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
			if (cmd.type === "gateway-result" && awaitingGateway) {
				if (cmd.outcome !== "applied") process.exit(65);
				// Artifact must be readable in-domain, not merely present.
				JSON.parse(readFileSync("gateway-response-domain-call-1.json", "utf8"));
				awaitingGateway = false;
				const content = "loom synthetic candidate\n";
				writeFileSync("candidate.txt", content, { flag: "wx", mode: 0o640 });
				writeSync(
					1,
					JSON.stringify({
						version: 1,
						type: "candidate-proposed",
						seq: ++seqCounter,
						path: "candidate.txt",
						sha256: createHash("sha256").update(content).digest("hex"),
					}) + "\n",
				);
				continue;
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
			if (mode === "gateway" || mode === "gateway-big") {
				const prompt =
					mode === "gateway-big"
						? "x".repeat(100_000)
						: "Reply with exactly: loom-fixture-ok";
				const body = JSON.stringify({
					model: "meta/muse-ember-1.1:free",
					messages: [{ role: "user", content: prompt }],
					max_tokens: 2000,
				});
				const bytes = Buffer.from(body, "utf8");
				const chunks = Math.ceil(bytes.length / 2048);
				const lines: string[] = [];
				for (let index = 0; index < chunks; index++) {
					lines.push(
						JSON.stringify({
							version: 1,
							type: "gateway-chunk",
							seq: ++seqCounter,
							callId: "domain-call-1",
							index,
							data: bytes
								.subarray(index * 2048, (index + 1) * 2048)
								.toString("base64"),
						}) + "\n",
					);
				}
				lines.push(
					JSON.stringify({
						version: 1,
						type: "gateway-request",
						seq: ++seqCounter,
						callId: "domain-call-1",
						operationId: "fixture.chat",
						chunks,
						totalBytes: bytes.length,
						requestHash: createHash("sha256").update(bytes).digest("hex"),
					}) + "\n",
				);
				// gateway-big flushes every frame in one write (>64KiB in a
				// single supervisor read) to exercise reader accounting.
				if (mode === "gateway-big") writeSync(1, lines.join(""));
				else for (const line of lines) writeSync(1, line);
				awaitingGateway = true;
				continue;
			}
			const content = "loom synthetic candidate\n";
			writeFileSync("candidate.txt", content, { flag: "wx", mode: 0o640 });
			writeSync(
				1,
				JSON.stringify({
					version: 1,
					type: "candidate-proposed",
					seq: ++seqCounter,
					path: "candidate.txt",
					sha256: createHash("sha256").update(content).digest("hex"),
				}) + "\n",
			);
		}
	}
}
