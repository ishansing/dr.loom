import { expect, test } from "bun:test";
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as s from "../src/index.ts";

const T0 = 1_700_000_000_000;

function setup(limit: number | null = 100) {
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
			runbook: "gateway-fixture",
			goal: "gateway tests",
			scale: "small",
			frameworkCommit: "a".repeat(40),
			frameworkVersion: "2.1.0",
			frameworkLockSha256: "b".repeat(64),
		},
		ctx,
	);
	s.setBudgetLimit(db, { runId: "r1", kind: "cost-tokens", limit });
	return { db, ctx };
}

const allowlist = [
	{
		operationId: "fixture.echo",
		host: "provider.invalid",
		pathTemplate: "/v1/echo",
		method: "POST",
	},
];
const request = {
	callId: "call-1",
	operationId: "fixture.echo",
	body: '{"hello":"world"}',
	estimateTokens: 50,
};
const NOT_CALLED = () => {
	throw new Error("transport must not be called");
};

test("happy path settles actual usage exactly once", async () => {
	const { db, ctx } = setup();
	try {
		let calls = 0;
		const res = await s.executeGatewayCall(db, ctx, {
			allowlist,
			allowanceExpiresAt: T0 + 3_600_000,
			request,
			transport: async () => {
				calls++;
				return { status: 200, body: "ok", usageTokens: 40 };
			},
		});
		expect(res).toEqual({
			callId: "call-1",
			status: 200,
			body: "ok",
			usageTokens: 40,
		});
		expect(calls).toBe(1);
		expect(s.getBudget(db, "r1", "cost-tokens")?.used).toBe(40);
	} finally {
		db.close();
	}
});

test("denials before transport write no usage: unknown op, expired allowance, over-budget, killed", async () => {
	const { db, ctx } = setup();
	try {
		await expect(
			s.executeGatewayCall(db, ctx, {
				allowlist,
				allowanceExpiresAt: T0 + 3_600_000,
				request: { ...request, operationId: "nope" },
				transport: NOT_CALLED,
			}),
		).rejects.toThrow(/allowlist/);
		await expect(
			s.executeGatewayCall(db, ctx, {
				allowlist,
				allowanceExpiresAt: T0 - 1,
				request,
				transport: NOT_CALLED,
			}),
		).rejects.toThrow(/allowance/);
		await expect(
			s.executeGatewayCall(db, ctx, {
				allowlist,
				allowanceExpiresAt: T0 + 3_600_000,
				request: { ...request, estimateTokens: 101 },
				transport: NOT_CALLED,
			}),
		).rejects.toThrow(/budget/);
		s.engageKill(db, {
			scope: "run:r1",
			actor: "human:operator",
			reason: "fixture kill",
			evidenceRef: "approval:gateway-fixture",
			synthetic: true,
		});
		await expect(
			s.executeGatewayCall(db, ctx, {
				allowlist,
				allowanceExpiresAt: T0 + 3_600_000,
				request,
				transport: NOT_CALLED,
			}),
		).rejects.toThrow(/killed/);
		expect(s.getBudget(db, "r1", "cost-tokens")?.used).toBe(0);
	} finally {
		db.close();
	}
});

test("transport errors are scrubbed and settle at estimate; oversized responses rejected", async () => {
	const { db, ctx } = setup();
	try {
		await expect(
			s.executeGatewayCall(db, ctx, {
				allowlist,
				allowanceExpiresAt: T0 + 3_600_000,
				request,
				transport: async () => {
					throw new Error("upstream said secret=hunter2");
				},
			}),
		).rejects.toThrow(/transport-error/);
		expect(s.getBudget(db, "r1", "cost-tokens")?.used).toBe(50);
		await expect(
			s.executeGatewayCall(db, ctx, {
				allowlist: [
					{
						operationId: "fixture.echo",
						host: "provider.invalid",
						pathTemplate: "/v1/echo",
						method: "POST",
						maxResponseBytes: 4,
					},
				],
				allowanceExpiresAt: T0 + 3_600_000,
				request: { ...request, callId: "call-2" },
				transport: async () => ({
					status: 200,
					body: "12345",
					usageTokens: 1,
				}),
			}),
		).rejects.toThrow(/response-too-large/);
	} finally {
		db.close();
	}
});

test("concurrent calls reserve in-flight estimates against one budget", async () => {
	const { db, ctx } = setup();
	try {
		let release!: () => void;
		const gate = new Promise<void>((r) => {
			release = r;
		});
		const first = s.executeGatewayCall(db, ctx, {
			allowlist,
			allowanceExpiresAt: T0 + 3_600_000,
			request: { ...request, estimateTokens: 60 },
			transport: async () => {
				await gate;
				return { status: 200, body: "ok", usageTokens: 60 };
			},
		});
		await expect(
			s.executeGatewayCall(db, ctx, {
				allowlist,
				allowanceExpiresAt: T0 + 3_600_000,
				request: { ...request, callId: "call-2", estimateTokens: 60 },
				transport: NOT_CALLED,
			}),
		).rejects.toThrow(/budget/);
		release();
		const res = await first;
		expect(res.usageTokens).toBe(60);
		expect(s.getBudget(db, "r1", "cost-tokens")?.used).toBe(60);
	} finally {
		db.close();
	}
});

test("request byte cap enforced before transport", async () => {
	const { db, ctx } = setup();
	try {
		await expect(
			s.executeGatewayCall(db, ctx, {
				allowlist,
				allowanceExpiresAt: T0 + 3_600_000,
				request: {
					...request,
					body: "x".repeat(s.GATEWAY_REQUEST_MAX_BYTES + 1),
				},
				transport: NOT_CALLED,
			}),
		).rejects.toThrow(/request-too-large|bound/);
		expect(s.getBudget(db, "r1", "cost-tokens")?.used).toBe(0);
	} finally {
		db.close();
	}
});

test("https transport enforces streaming response cap; execute maps it scrubbed", async () => {
	const chunked = () =>
		new Response(
			new ReadableStream({
				start(controller) {
					controller.enqueue(new TextEncoder().encode("12345"));
					controller.close();
				},
			}),
			{ status: 200 },
		);
	const transport = s.createHttpsGatewayTransport(() => ({}), (async () =>
		chunked()) as unknown as typeof fetch);
	await expect(
		transport({
			host: "provider.invalid",
			path: "/v1/echo",
			method: "POST",
			body: "{}",
			timeoutMs: 1000,
			maxResponseBytes: 4,
		}),
	).rejects.toThrow(/response-too-large/);
	const { db, ctx } = setup();
	try {
		await expect(
			s.executeGatewayCall(db, ctx, {
				allowlist: [
					{
						operationId: "fixture.echo",
						host: "provider.invalid",
						pathTemplate: "/v1/echo",
						method: "POST",
						maxResponseBytes: 4,
					},
				],
				allowanceExpiresAt: T0 + 3_600_000,
				request,
				transport,
			}),
		).rejects.toThrow(/response-too-large/);
		expect(s.getBudget(db, "r1", "cost-tokens")?.used).toBe(50);
	} finally {
		db.close();
	}
});

test("executeGatewayCall does not keep the process alive past a fast transport", () => {
	const startedAt = Date.now();
	const child = Bun.spawnSync(
		[
			process.execPath,
			"--eval",
			`
			import * as s from ${JSON.stringify(import.meta.dir + "/../src/index.ts")};
			const db = s.openDb(); s.initSchema(db);
			const ctx = { runId: "r1", threadId: "main", workspace: "ws-r1", owner: "worker", epoch: 1, nowMs: 1700000000000 };
			s.acquireWorkspaceLease(db, { runId: "r1", workspace: "ws-r1", owner: "worker", ttlMs: 600000, nowMs: 1700000000000 });
			s.initRun(db, { runId: "r1", runbook: "gateway-fixture", goal: "timer test", scale: "small", frameworkCommit: "a".repeat(40), frameworkVersion: "2.1.0", frameworkLockSha256: "b".repeat(64) }, ctx);
			s.setBudgetLimit(db, { runId: "r1", kind: "cost-tokens", limit: 100 });
			await s.executeGatewayCall(db, ctx, {
				allowlist: [{ operationId: "fixture.echo", host: "provider.invalid", pathTemplate: "/v1/echo", method: "POST" }],
				allowanceExpiresAt: 1700003600000,
				timeoutMs: 3000,
				request: { callId: "call-timer", operationId: "fixture.echo", body: "{}", estimateTokens: 10 },
				transport: async () => ({ status: 200, body: "ok", usageTokens: 5 }),
			});
			console.log("gateway-timer-ok");
		`,
		],
		{ env: {}, stdout: "pipe", stderr: "pipe" },
	);
	expect(child.exitCode).toBe(0);
	expect(child.stdout.toString()).toContain("gateway-timer-ok");
	expect(Date.now() - startedAt).toBeLessThan(2500);
});

test("metering failure on the success path withholds the result", async () => {
	const { db, ctx } = setup();
	try {
		await expect(
			s.executeGatewayCall(db, ctx, {
				allowlist,
				allowanceExpiresAt: T0 + 3_600_000,
				request,
				transport: async () => {
					db.exec("DROP TABLE usage");
					return { status: 200, body: "ok", usageTokens: 40 };
				},
			}),
		).rejects.toThrow(/metering/);
	} finally {
		db.close();
	}
});

test("invalid usageTokens on a 200 response is rejected and settles the estimate", async () => {
	for (const bad of [0, -1, 1.5, Number.NaN]) {
		const { db, ctx } = setup();
		try {
			await expect(
				s.executeGatewayCall(db, ctx, {
					allowlist,
					allowanceExpiresAt: T0 + 3_600_000,
					request,
					transport: async () => ({
						status: 200,
						body: "ok",
						usageTokens: bad,
					}),
				}),
			).rejects.toThrow(/metering/);
			expect(s.getBudget(db, "r1", "cost-tokens")?.used).toBe(50);
		} finally {
			db.close();
		}
	}
});

test("http error status settles actual usage and throws scrubbed status", async () => {
	const { db, ctx } = setup();
	try {
		await expect(
			s.executeGatewayCall(db, ctx, {
				allowlist,
				allowanceExpiresAt: T0 + 3_600_000,
				request,
				transport: async () => ({
					status: 500,
					body: "provider exploded",
					usageTokens: 40,
				}),
			}),
		).rejects.toThrow(/http-500/);
		expect(s.getBudget(db, "r1", "cost-tokens")?.used).toBe(40);
	} finally {
		db.close();
	}
});

test("transport timeout settles the estimate and throws scrubbed timeout", async () => {
	const { db, ctx } = setup();
	try {
		await expect(
			s.executeGatewayCall(db, ctx, {
				allowlist,
				allowanceExpiresAt: T0 + 3_600_000,
				timeoutMs: 50,
				request,
				transport: () => new Promise(() => {}),
			}),
		).rejects.toThrow(/timeout/);
		expect(s.getBudget(db, "r1", "cost-tokens")?.used).toBe(50);
	} finally {
		db.close();
	}
});

test("in-flight reservations are scoped per database, not globally per runId", async () => {
	const a = setup();
	const b = setup();
	let release = () => {};
	const gate = new Promise<void>((r) => {
		release = r;
	});
	try {
		const first = s.executeGatewayCall(a.db, a.ctx, {
			allowlist,
			allowanceExpiresAt: T0 + 3_600_000,
			request: { ...request, estimateTokens: 60 },
			transport: async () => {
				await gate;
				return { status: 200, body: "ok", usageTokens: 60 };
			},
		});
		const second = await s.executeGatewayCall(b.db, b.ctx, {
			allowlist,
			allowanceExpiresAt: T0 + 3_600_000,
			request: { ...request, callId: "call-other-db", estimateTokens: 60 },
			transport: async () => ({ status: 200, body: "ok", usageTokens: 10 }),
		});
		expect(second.usageTokens).toBe(10);
		release();
		expect((await first).usageTokens).toBe(60);
	} finally {
		release();
		a.db.close();
		b.db.close();
	}
});

test("https transport sends credentials, forbids redirects, and parses usage without global fetch", async () => {
	let seenUrl = "";
	let seenInit: RequestInit | undefined;
	const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
		seenUrl = String(url);
		seenInit = init;
		return new Response(JSON.stringify({ usage: { total_tokens: 7 } }), {
			status: 200,
		});
	}) as unknown as typeof fetch;
	const transport = s.createHttpsGatewayTransport(
		() => ({ Authorization: "Bearer test-key" }),
		fakeFetch,
	);
	const res = await transport({
		host: "provider.invalid",
		path: "/v1/echo",
		method: "POST",
		body: "{}",
		timeoutMs: 1000,
	});
	expect(seenUrl).toBe("https://provider.invalid/v1/echo");
	expect(seenInit?.redirect).toBe("error");
	expect((seenInit?.headers as Record<string, string>).Authorization).toBe(
		"Bearer test-key",
	);
	expect(res).toEqual({
		status: 200,
		body: JSON.stringify({ usage: { total_tokens: 7 } }),
		usageTokens: 7,
	});
	const emptyTransport = s.createHttpsGatewayTransport(
		() => ({}),
		(async () =>
			new Response(null, { status: 204 })) as unknown as typeof fetch,
	);
	const empty = await emptyTransport({
		host: "provider.invalid",
		path: "/v1/echo",
		method: "POST",
		body: "{}",
		timeoutMs: 1000,
	});
	expect(empty.status).toBe(204);
	expect(empty.body).toBe("");
	expect(empty.usageTokens).toBeUndefined();
});

function homeWithEnvFile(contents: string, mode = 0o600): string {
	const dir = mkdtempSync(join(tmpdir(), "loom-key-"));
	mkdirSync(join(dir, ".config", "loom"), { recursive: true });
	const path = join(dir, ".config", "loom", "openrouter.env");
	writeFileSync(path, contents);
	chmodSync(path, mode);
	return dir;
}

test("loadGatewayApiKey prefers env, parses the env file, and refuses loose permissions", () => {
	const homes: string[] = [];
	try {
		const withFile = homeWithEnvFile("OPENROUTER_API_KEY=file-key\n");
		homes.push(withFile);
		expect(
			s.loadGatewayApiKey({ OPENROUTER_API_KEY: "env-key" }, withFile),
		).toBe("env-key");
		expect(s.loadGatewayApiKey({}, withFile)).toBe("file-key");
		// Backup fallbacks: env before file, primary always wins.
		const withBackup = homeWithEnvFile(
			"OPENROUTER_API_KEY=primary-file\nOPENROUTER_API_KEY_BACKUP=backup-file\n",
		);
		homes.push(withBackup);
		expect(s.loadGatewayApiKey({}, withBackup)).toBe("primary-file");
		expect(
			s.loadGatewayApiKey(
				{ OPENROUTER_API_KEY_BACKUP: "backup-env" },
				withBackup,
			),
		).toBe("primary-file");
		const backupOnly = homeWithEnvFile(
			"OPENROUTER_API_KEY_BACKUP=backup-file\n",
		);
		homes.push(backupOnly);
		expect(
			s.loadGatewayApiKey(
				{ OPENROUTER_API_KEY_BACKUP: "backup-env" },
				backupOnly,
			),
		).toBe("backup-env");
		expect(s.loadGatewayApiKey({}, backupOnly)).toBe("backup-file");
		const exported = homeWithEnvFile(
			'export OPENROUTER_API_KEY="quoted-key"\n',
		);
		homes.push(exported);
		expect(s.loadGatewayApiKey({}, exported)).toBe("quoted-key");
		const loose = homeWithEnvFile("OPENROUTER_API_KEY=file-key\n", 0o644);
		homes.push(loose);
		expect(s.loadGatewayApiKey({}, loose)).toBeUndefined();
		const empty = mkdtempSync(join(tmpdir(), "loom-key-empty-"));
		homes.push(empty);
		expect(s.loadGatewayApiKey({}, empty)).toBeUndefined();
	} finally {
		for (const home of homes) rmSync(home, { recursive: true, force: true });
	}
});
