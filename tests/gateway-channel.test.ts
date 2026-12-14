import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as s from "../src/index.ts";

const T0 = 1_700_000_000_000;
const BODY = JSON.stringify({
	model: "meta/muse-ember-1.1:free",
	messages: [{ role: "user", content: "Reply with exactly: loom-fixture-ok" }],
	max_tokens: 2000,
});

function setup(limit = 100_000) {
	const db = s.openDb();
	s.initSchema(db);
	const ctx = {
		runId: "r1",
		threadId: "main",
		workspace: "ws-r1",
		owner: "worker",
		epoch: 1,
		nowMs: T0,
	};
	expect(
		s.acquireWorkspaceLease(db, {
			runId: "r1",
			workspace: ctx.workspace,
			owner: "worker",
			ttlMs: 600_000,
			nowMs: T0,
		}),
	).toEqual({ ok: true, epoch: 1 });
	s.initRun(
		db,
		{
			runId: "r1",
			runbook: "gateway-channel",
			goal: "gateway channel tests",
			scale: "small",
			frameworkCommit: "a".repeat(40),
			frameworkVersion: "2.1.0",
			frameworkLockSha256: "b".repeat(64),
		},
		ctx,
	);
	s.setBudgetLimit(db, { runId: "r1", kind: "cost-tokens", limit });
	s.setBudgetLimit(db, { runId: "r1", kind: "tool-calls", limit: null });
	return { db, ctx };
}

function makeChannel(db: ReturnType<typeof s.openDb>, ctx: s.WriteContext) {
	const delivered = new Map<string, string>();
	let calls = 0;
	let transportImpl: s.GatewayTransport = async () => {
		calls++;
		return { status: 200, body: '{"echo":"ok"}', usageTokens: 40 };
	};
	const channel = s.createGatewayChannel({
		db,
		ctx,
		allowlist: [
			{
				operationId: "fixture.chat",
				host: "openrouter.ai",
				pathTemplate: "/api/v1/chat/completions",
				method: "POST",
			},
		],
		estimates: { "fixture.chat": 2500 },
		allowanceExpiresAt: T0 + 3_600_000,
		approver: "human:operator",
		supervisorActor: "agent:gateway-channel",
		transport: (req) => transportImpl(req),
		deliverResponse: (callId, body) => {
			delivered.set(callId, body);
			return {
				artifact: `gateway-response-${callId}.json`,
				sha256: createHash("sha256").update(body).digest("hex"),
			};
		},
	});
	return {
		channel,
		delivered,
		calls: () => calls,
		setTransport: (t: s.GatewayTransport) => {
			transportImpl = async (req) => {
				calls++;
				return t(req);
			};
		},
	};
}

async function drive(
	channel: ReturnType<typeof s.createGatewayChannel>,
	callId: string,
	operationId: string,
	body: string,
) {
	const frames = s.gatewayRequestFrames(callId, operationId, body, 2);
	for (const frame of frames) {
		if (frame.type === "gateway-chunk") {
			expect(channel.handleChunk(frame)).toBeNull();
		} else {
			return channel.handleRequest(frame);
		}
	}
	throw new Error("no head frame");
}

test("encoder chunks bodies into sequenced frames with a hash-bound head", () => {
	expect(() => s.gatewayRequestFrames("c1", "fixture.chat", "", 2)).toThrow();
	const long = "x".repeat(5000);
	const frames = s.gatewayRequestFrames("c1", "fixture.chat", long, 10);
	expect(frames.map((f) => f.seq)).toEqual([10, 11, 12, 13]);
	const head = frames.at(-1);
	if (!head || head.type !== "gateway-request") throw new Error("no head");
	expect(head.chunks).toBe(3);
	expect(head.totalBytes).toBe(5000);
	expect(head.requestHash).toBe(
		createHash("sha256").update(long).digest("hex"),
	);
	for (const frame of frames.slice(0, -1)) {
		if (frame.type !== "gateway-chunk") throw new Error("expected chunk");
		expect(Buffer.from(frame.data, "base64").length).toBeLessThanOrEqual(2048);
	}
});

test("happy path applies through the outbox, settles once, and delivers the artifact", async () => {
	const { db, ctx } = setup();
	try {
		const { channel, delivered, calls } = makeChannel(db, ctx);
		const result = await drive(channel, "call-1", "fixture.chat", BODY);
		expect(result).toEqual({
			version: 1,
			type: "gateway-result",
			callId: "call-1",
			outcome: "applied",
			evidenceRef: "trace:gateway-call:call-1",
			artifact: "gateway-response-call-1.json",
			sha256: createHash("sha256").update('{"echo":"ok"}').digest("hex"),
			usageTokens: 40,
		});
		expect(calls()).toBe(1);
		expect(delivered.get("call-1")).toBe('{"echo":"ok"}');
		expect(s.getBudget(db, "r1", "cost-tokens")?.used).toBe(40);
		expect(s.listUnresolvedOutbox(db, { runId: "r1" })).toHaveLength(0);
	} finally {
		db.close();
	}
});

test("unknown operation is denied before any action, intent, or transport", async () => {
	const { db, ctx } = setup();
	try {
		const { channel, calls } = makeChannel(db, ctx);
		const result = await drive(channel, "call-2", "fixture.nope", BODY);
		expect(result.outcome).toBe("denied");
		if (result.outcome === "denied")
			expect(result.reason).toBe("unknown-operation");
		expect(calls()).toBe(0);
		expect(s.listUnresolvedOutbox(db, { runId: "r1" })).toHaveLength(0);
		expect(s.getBudget(db, "r1", "cost-tokens")?.used).toBe(0);
	} finally {
		db.close();
	}
});

test("hash mismatch and missing chunks are denied without transport", async () => {
	const { db, ctx } = setup();
	try {
		const { channel, calls } = makeChannel(db, ctx);
		const frames = s.gatewayRequestFrames("call-3", "fixture.chat", BODY, 2);
		for (const frame of frames) {
			if (frame.type === "gateway-chunk") channel.handleChunk(frame);
			else {
				const tampered = { ...frame, requestHash: "0".repeat(64) };
				const result = await channel.handleRequest(tampered);
				expect(result.outcome).toBe("denied");
				if (result.outcome === "denied")
					expect(result.reason).toBe("hash-mismatch");
			}
		}
		const longBody = "y".repeat(5000);
		const longFrames = s.gatewayRequestFrames(
			"call-4",
			"fixture.chat",
			longBody,
			2,
		);
		channel.handleChunk(longFrames[0] as s.GatewayChunkFrame);
		const head = longFrames.at(-1) as s.GatewayRequestFrame;
		const missing = await channel.handleRequest(head);
		expect(missing.outcome).toBe("denied");
		if (missing.outcome === "denied")
			expect(missing.reason).toBe("missing-chunks");
		expect(calls()).toBe(0);
	} finally {
		db.close();
	}
});

test("over-budget reserve check denies before dispatch", async () => {
	const { db, ctx } = setup(10);
	try {
		const { channel, calls } = makeChannel(db, ctx);
		const result = await drive(channel, "call-5", "fixture.chat", BODY);
		expect(result.outcome).toBe("denied");
		if (result.outcome === "denied")
			expect(result.reason).toBe("budget-denied");
		expect(calls()).toBe(0);
		expect(s.listUnresolvedOutbox(db, { runId: "r1" })).toHaveLength(0);
	} finally {
		db.close();
	}
});

test("a second call while one is in flight is denied busy", async () => {
	const { db, ctx } = setup();
	try {
		const { channel, setTransport } = makeChannel(db, ctx);
		let release = () => {};
		const gate = new Promise<void>((r) => {
			release = r;
		});
		setTransport(async () => {
			await gate;
			return { status: 200, body: "ok", usageTokens: 40 };
		});
		const frames1 = s.gatewayRequestFrames("call-6", "fixture.chat", BODY, 2);
		for (const f of frames1)
			if (f.type === "gateway-chunk") channel.handleChunk(f);
		const first = channel.handleRequest(
			frames1.at(-1) as s.GatewayRequestFrame,
		);
		const frames2 = s.gatewayRequestFrames("call-7", "fixture.chat", BODY, 2);
		const busy = channel.handleChunk(frames2[0] as s.GatewayChunkFrame);
		expect(busy?.outcome).toBe("denied");
		if (busy?.outcome === "denied") expect(busy.reason).toBe("busy");
		release();
		expect((await first).outcome).toBe("applied");
	} finally {
		db.close();
	}
});

test("transport failure surfaces a scrubbed failed result and fences the intent unknown", async () => {
	const { db, ctx } = setup();
	try {
		const { channel, delivered, setTransport } = makeChannel(db, ctx);
		setTransport(async () => ({
			status: 500,
			body: "provider exploded",
			usageTokens: 40,
		}));
		const result = await drive(channel, "call-8", "fixture.chat", BODY);
		expect(result.outcome).toBe("failed");
		if (result.outcome === "failed")
			expect(result.reason).toBe("gateway-error");
		expect(delivered.size).toBe(0);
		const unresolved = s.listUnresolvedOutbox(db, { runId: "r1" });
		expect(unresolved).toHaveLength(1);
		expect(unresolved[0]?.state).toBe("unknown");
	} finally {
		db.close();
	}
});

test("reused callId after completion is denied duplicate without redispatch", async () => {
	const { db, ctx } = setup();
	try {
		const { channel, calls } = makeChannel(db, ctx);
		expect(
			(await drive(channel, "call-dup", "fixture.chat", BODY)).outcome,
		).toBe("applied");
		const frames = s.gatewayRequestFrames("call-dup", "fixture.chat", BODY, 2);
		const firstChunk = frames[0] as s.GatewayChunkFrame;
		const denied = channel.handleChunk(firstChunk);
		expect(denied?.outcome).toBe("denied");
		if (denied?.outcome === "denied")
			expect(denied.reason).toBe("duplicate-call");
		expect(calls()).toBe(1);
		expect(s.getBudget(db, "r1", "cost-tokens")?.used).toBe(40);
		expect(s.listUnresolvedOutbox(db, { runId: "r1" })).toHaveLength(0);
	} finally {
		db.close();
	}
});

test("unresolved intent fences new calls before action or intent creation", async () => {
	const { db, ctx } = setup();
	try {
		const { channel, calls, setTransport } = makeChannel(db, ctx);
		setTransport(async () => ({
			status: 500,
			body: "provider exploded",
			usageTokens: 40,
		}));
		expect(
			(await drive(channel, "call-fail", "fixture.chat", BODY)).outcome,
		).toBe("failed");
		const result = await drive(channel, "call-next", "fixture.chat", BODY);
		expect(result.outcome).toBe("denied");
		if (result.outcome === "denied")
			expect(result.reason).toBe("unresolved-intent");
		expect(calls()).toBe(1);
		expect(s.listUnresolvedOutbox(db, { runId: "r1" })).toHaveLength(1);
		expect(s.getBudget(db, "r1", "cost-tokens")?.used).toBe(40);
	} finally {
		db.close();
	}
});

test("abortInFlight aborts the in-flight transport signal", async () => {
	const { db, ctx } = setup();
	try {
		const { channel, setTransport } = makeChannel(db, ctx);
		let seenSignal: AbortSignal | undefined;
		setTransport(
			(req) =>
				new Promise((_resolve, reject) => {
					seenSignal = req.signal;
					req.signal?.addEventListener("abort", () =>
						reject(new Error("transport aborted")),
					);
				}),
		);
		const frames = s.gatewayRequestFrames(
			"call-abort",
			"fixture.chat",
			BODY,
			2,
		);
		for (const f of frames)
			if (f.type === "gateway-chunk") channel.handleChunk(f);
		const pending = channel.handleRequest(
			frames.at(-1) as s.GatewayRequestFrame,
		);
		channel.abortInFlight();
		expect(seenSignal?.aborted).toBe(true);
		expect((await pending).outcome).toBe("failed");
	} finally {
		db.close();
	}
});

test("deliverWorkspaceResponse writes, reuses same-body, and refuses mismatched redelivery", () => {
	const dir = mkdtempSync(join(tmpdir(), "loom-artifact-"));
	try {
		const first = s.deliverWorkspaceResponse(dir, "call-1", '{"echo":"ok"}');
		expect(first).toEqual({
			artifact: "gateway-response-call-1.json",
			sha256: createHash("sha256").update('{"echo":"ok"}').digest("hex"),
		});
		expect(readFileSync(join(dir, first.artifact), "utf8")).toBe(
			'{"echo":"ok"}',
		);
		expect(s.deliverWorkspaceResponse(dir, "call-1", '{"echo":"ok"}')).toEqual(
			first,
		);
		expect(() =>
			s.deliverWorkspaceResponse(dir, "call-1", '{"echo":"different"}'),
		).toThrow();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("deliverWorkspaceResponse grants ACL read to configured uids", () => {
	if (!existsSync("/usr/bin/setfacl")) return;
	const dir = mkdtempSync(join(tmpdir(), "loom-artifact-acl-"));
	try {
		s.deliverWorkspaceResponse(dir, "call-acl", "body", ["165531"]);
		const acl = Bun.spawnSync(
			["/usr/bin/getfacl", "-p", join(dir, "gateway-response-call-acl.json")],
			{
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		expect(acl.exitCode).toBe(0);
		expect(acl.stdout.toString()).toContain("user:165531:r--");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
