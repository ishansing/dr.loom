#!/usr/bin/env bun
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
	authorizeDeploy,
	buildDeployManifest,
	confirmDeploy,
	type DeployEnvironment,
	type DeployReason,
	deriveCurrentDeployHash,
	executeDeploy,
	getDeployChain,
	proposeDeploy,
	reconcileDeploy,
	verifyDeploy,
} from "./deploy.ts";
import { createSystemdDeployAdapter } from "./deploy-systemd.ts";
import { checkFrameworkInstallation } from "./framework.ts";
import {
	createHttpsGatewayTransport,
	GATEWAY_FIXTURE_ALLOWANCE_EXPIRES_AT,
	GATEWAY_FIXTURE_MODEL,
	GATEWAY_FIXTURE_TOKEN_CAP,
	type GatewayCallResult,
	gatewayIntentPayload,
	gatewayOutboxAdapter,
	loadGatewayApiKey,
} from "./gateway.ts";
import { recoverDirectDomain } from "./runner-direct.ts";
import { getRun, getRunStatus, initRun, recordRunTransition } from "./runs.ts";
import {
	acquireWorkspaceLease,
	approveMemory,
	auditUnresolvedDomains,
	cancelOutbox,
	checkCostBudget,
	claimTask,
	completeTask,
	consolidateMemory,
	createTask,
	deFlagMemory,
	engageKill,
	enqueueOutbox,
	getBudget,
	getKillStatus,
	getOutbox,
	initSchema,
	type KillInput,
	listTasks,
	listUnresolvedOutbox,
	type MemoryClassification,
	memoryBlastRadius,
	openAction,
	openDb,
	openExistingDb,
	prepareKillReset,
	promoteMemory,
	quarantineMemory,
	type RelayPolicy,
	reconcileOutbox,
	recordVerdict,
	relayBatch,
	resetKill,
	retrieveMemory,
	setBudgetLimit,
	type TaskRole,
	type WriteContext,
	writeMemory,
} from "./store.ts";

class CliError extends Error {}
let json = process.argv.includes("--json");
let command = "loom";
const safeErrors = new Set([
	"Unsupported Loom schema; database left unchanged",
	"Store requires explicit host migration to current schema",
	"No such run; init first",
	"No such database; recovery requires an existing store",
	"No such database; command requires an existing store",
	"No such registered run; init first",
	"Run already exists; start a new run ID",
	"A phase is still running; close it first",
	"No matching running phase to close",
	"Invalid phase/status; init is reserved",
	"Invalid run input",
	"Invalid run metadata",
	"Invalid run framework metadata",
	"Invalid evidence references",
	"Invalid evidence reference; file references require @sha256:HASH",
	"Write gate denied: killed",
	"Write gate denied: invalid or expired lease",
	"Reset plan is stale",
	"Reset requires unresolved work reconciliation",
	"Kill is not engaged",
	"Re-engage legacy kill before reset",
	"Trusted human synthetic control required",
]);

async function main(): Promise<void> {
	let parsed;
	try {
		parsed = parseArgs({
			args: process.argv.slice(2),
			allowPositionals: true,
			strict: true,
			tokens: true,
			options: {
				db: { type: "string" },
				run: { type: "string" },
				thread: { type: "string" },
				workspace: { type: "string" },
				owner: { type: "string" },
				epoch: { type: "string" },
				runbook: { type: "string" },
				goal: { type: "string" },
				scale: { type: "string" },
				phase: { type: "string" },
				status: { type: "string" },
				resume: { type: "string" },
				evidence: { type: "string", multiple: true },
				"framework-root": { type: "string" },
				"skills-root": { type: "string" },
				json: { type: "boolean" },
				help: { type: "boolean" },
				scope: { type: "string" },
				actor: { type: "string" },
				reason: { type: "string" },
				synthetic: { type: "boolean" },
				snapshot: { type: "string" },
				"cleanup-evidence": { type: "string" },
				domain: { type: "string" },
				"cgroup-parent": { type: "string" },
				"controller-gone": { type: "boolean" },
				record: { type: "string" },
				classification: { type: "string" },
				body: { type: "string" },
				"approval-action": { type: "string" },
				"from-record": { type: "string" },
				"into-record": { type: "string" },
				task: { type: "string" },
				kind: { type: "string" },
				role: { type: "string" },
				"depends-on": { type: "string", multiple: true },
				"max-parallel": { type: "string" },
				estimate: { type: "string" },
				inflight: { type: "string" },
				"deadline-ms": { type: "string" },
				"max-records": { type: "string" },
				"max-bytes": { type: "string" },
				prompt: { type: "string" },
				intent: { type: "string" },
				outcome: { type: "string" },
				action: { type: "string" },
				env: { type: "string" },
				"artifact-dir": { type: "string" },
				"artifact-root": { type: "string" },
				"target-store": { type: "string" },
				"target-dir": { type: "string" },
				service: { type: "string" },
				"health-url": { type: "string" },
				"linked-action": { type: "string" },
				why: { type: "string" },
				attempt: { type: "string" },
			},
		});
	} catch {
		throw new CliError("Invalid arguments; run loom help");
	}
	const { values, positionals, tokens } = parsed;
	json = values.json === true;
	const cmd = values.help ? "help" : (positionals[0] ?? "help");
	if (
		![
			"init",
			"record",
			"status",
			"check-framework",
			"help",
			"kill",
			"audit",
			"recover",
			"memory",
			"task",
			"gateway",
			"deploy",
		].includes(cmd) ||
		positionals.length >
			(cmd === "kill" ||
			cmd === "memory" ||
			cmd === "task" ||
			cmd === "gateway" ||
			cmd === "deploy"
				? 2
				: 1)
	)
		throw new CliError("Unknown command; run loom help");
	command = cmd;
	const killOperation = positionals[1];
	if (
		cmd === "kill" &&
		!["engage", "status", "plan-reset", "reset"].includes(killOperation ?? "")
	)
		throw new CliError("kill requires engage, status, plan-reset or reset");
	const memoryOperation = positionals[1];
	if (
		cmd === "memory" &&
		![
			"retrieve",
			"write",
			"approve",
			"quarantine",
			"de-flag",
			"consolidate",
			"blast-radius",
			"promote",
		].includes(memoryOperation ?? "")
	)
		throw new CliError(
			"memory requires retrieve, write, approve, quarantine, de-flag, consolidate, blast-radius or promote",
		);
	const taskOperation = positionals[1];
	if (
		cmd === "task" &&
		!["create", "claim", "complete", "list"].includes(taskOperation ?? "")
	)
		throw new CliError("task requires create, claim, complete or list");
	const gatewayOperation = positionals[1];
	if (
		cmd === "gateway" &&
		gatewayOperation !== "check" &&
		gatewayOperation !== "call" &&
		gatewayOperation !== "reconcile" &&
		gatewayOperation !== "cancel"
	)
		throw new CliError("gateway requires check, call, reconcile or cancel");
	const deployOperation = positionals[1];
	if (
		cmd === "deploy" &&
		![
			"propose",
			"verify",
			"authorize",
			"execute",
			"confirm",
			"reconcile",
			"status",
		].includes(deployOperation ?? "")
	)
		throw new CliError(
			"deploy requires propose, verify, authorize, execute, confirm, reconcile or status",
		);
	const allowed: Record<string, readonly string[]> = {
		help: ["help", "json"],
		init: [
			"db",
			"run",
			"thread",
			"workspace",
			"owner",
			"epoch",
			"runbook",
			"goal",
			"scale",
			"framework-root",
			"skills-root",
			"json",
		],
		record: [
			"db",
			"run",
			"thread",
			"workspace",
			"owner",
			"epoch",
			"phase",
			"status",
			"resume",
			"evidence",
			"json",
		],
		status: ["db", "run", "json"],
		audit: ["db", "json"],
		recover: ["db", "domain", "cgroup-parent", "controller-gone", "json"],
		memory: [
			"db",
			"run",
			"thread",
			"workspace",
			"owner",
			"epoch",
			"scope",
			"json",
			...(memoryOperation === "write"
				? ["record", "classification", "body", "evidence"]
				: []),
			...(["approve", "quarantine", "de-flag", "promote"].includes(
				memoryOperation ?? "",
			)
				? ["record", "approval-action", "evidence"]
				: []),
			...(memoryOperation === "consolidate"
				? ["record", "from-record", "into-record", "body", "evidence"]
				: []),
			...(memoryOperation === "retrieve" ? ["max-records", "max-bytes"] : []),
			...(memoryOperation === "blast-radius" ? ["record"] : []),
		],
		task:
			taskOperation === "list"
				? ["db", "run", "json"]
				: [
						"db",
						"run",
						"thread",
						"workspace",
						"owner",
						"epoch",
						"json",
						...(taskOperation === "create"
							? ["task", "kind", "role", "depends-on", "deadline-ms"]
							: []),
						...(taskOperation === "claim"
							? ["task", "max-parallel", "actor"]
							: []),
						...(taskOperation === "complete"
							? ["task", "evidence", "actor"]
							: []),
					],
		gateway:
			gatewayOperation === "call"
				? [
						"db",
						"run",
						"thread",
						"workspace",
						"owner",
						"epoch",
						"actor",
						"prompt",
						"json",
					]
				: gatewayOperation === "cancel"
					? [
							"db",
							"run",
							"thread",
							"workspace",
							"owner",
							"epoch",
							"intent",
							"actor",
							"evidence",
							"json",
						]
					: gatewayOperation === "reconcile"
						? ["db", "intent", "outcome", "actor", "evidence", "json"]
						: [
								"db",
								"run",
								"thread",
								"workspace",
								"owner",
								"epoch",
								"estimate",
								"inflight",
								"json",
							],
		"check-framework": ["framework-root", "skills-root", "json"],
		deploy:
			deployOperation === "status"
				? ["db", "action", "env", "json"]
				: [
						"db",
						"run",
						"thread",
						"workspace",
						"owner",
						"epoch",
						"action",
						"json",
						...(deployOperation === "propose"
							? [
									"env",
									"artifact-dir",
									"target-store",
									"reason",
									"linked-action",
									"why",
									"actor",
								]
							: []),
						...(deployOperation === "verify"
							? ["artifact-dir", "actor", "evidence"]
							: []),
						...(deployOperation === "authorize" ? ["actor", "evidence"] : []),
						...(deployOperation === "execute"
							? [
									"target-store",
									"target-dir",
									"artifact-root",
									"artifact-dir",
									"service",
									"health-url",
									"deadline-ms",
								]
							: []),
						...(deployOperation === "confirm"
							? [
									"target-store",
									"target-dir",
									"artifact-root",
									"service",
									"health-url",
									"actor",
									"evidence",
								]
							: []),
						...(deployOperation === "reconcile"
							? ["intent", "attempt", "outcome", "actor", "evidence"]
							: []),
					],
		kill: [
			"db",
			"scope",
			"json",
			...(["engage", "reset"].includes(killOperation ?? "")
				? ["actor", "reason", "evidence", "synthetic"]
				: []),
			...(killOperation === "reset" ? ["snapshot", "cleanup-evidence"] : []),
		],
	};
	const seen = new Set<string>();
	for (const token of tokens) {
		if (token.kind !== "option") continue;
		if (!allowed[cmd]?.includes(token.name))
			throw new CliError(`Option --${token.name} is not valid for ${cmd}`);
		if (seen.has(token.name) && token.name !== "evidence")
			throw new CliError(`Duplicate --${token.name}; provide it once`);
		seen.add(token.name);
	}
	function required(name: keyof typeof values): string {
		const value = values[name];
		if (typeof value !== "string" || !value.trim())
			throw new CliError(`--${name} is required`);
		return value;
	}
	function context(): WriteContext {
		const epoch = required("epoch");
		if (!/^[1-9]\d*$/.test(epoch) || !Number.isSafeInteger(Number(epoch)))
			throw new CliError("--epoch requires a positive safe integer");
		return {
			runId: required("run"),
			threadId: required("thread"),
			workspace: required("workspace"),
			owner: required("owner"),
			epoch: Number(epoch),
		};
	}
	function framework() {
		const result = checkFrameworkInstallation({
			referencePath: resolve("FRAMEWORK_REF"),
			skillsRoot: required("skills-root"),
			...(values["framework-root"]
				? { frameworkRoot: values["framework-root"] }
				: {}),
		});
		if (!result.ok) throw new CliError(result.reason);
		return result;
	}
	function emit(value: unknown, summary: string): void {
		console.log(
			json
				? JSON.stringify(value)
				: summary.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "?"),
		);
	}
	function label(value: string): string {
		return value.replace(/[\u0000-\u001f\u007f]/g, "?");
	}
	if (cmd === "help") {
		emit(
			{
				commands: [
					"init",
					"record",
					"status",
					"check-framework",
					"kill",
					"audit",
					"recover",
					"memory",
					"task",
					"gateway",
					"deploy",
				],
				syntheticOnly: true,
			},
			"usage: loom <init|record|status|check-framework|kill|audit|recover|memory|task|gateway|deploy> [--json]\ninit/record require --db --run --thread --workspace --owner --epoch and a host-prepared live lease.\ninit: --runbook NAME --goal TEXT --skills-root PATH [--framework-root PATH] [--scale small|standard|greenfield|e2e]\nrecord: --phase NAME --status running|committed|failed|interrupted --resume POINT [--evidence REF ...]\nstatus: --db PATH --run ID (read-only); audit: --db PATH (read-only unresolved-domain audit); check-framework: --skills-root PATH [--framework-root PATH]\nkill <status|plan-reset|engage|reset>: --db PATH --scope global|run:ID\nengage/reset require --synthetic --actor human:ID --reason TEXT --evidence REF; reset also --snapshot HASH --cleanup-evidence REF\nrecover: --db PATH --domain ID --cgroup-parent PATH [--controller-gone] (stop-only direct-domain recovery; supervisor-attested)\ntask <create|claim|complete|list>: --db PATH [--run ID --thread ID --workspace WS --owner OWNER --epoch N] [--task ID --kind KIND --role planner|developer|reviewer|worker --depends-on ID ... | --task ID --max-parallel N [--actor A] | --task ID --evidence REF [--actor A] | (list: --run ID)]\nmemory <write|retrieve|approve|quarantine|de-flag|consolidate|blast-radius|promote>: --db PATH --run ID --thread ID --workspace WS --owner OWNER --epoch N --scope SCOPE [--record ID --classification fact|instruction-bearing --body TEXT --evidence REF | --max-records N --max-bytes N | --record ID --approval-action ID --evidence REF | --record ID --from-record ID --into-record ID --body TEXT --evidence REF]\ngateway check: --db PATH --run ID --thread ID --workspace WS --owner OWNER --epoch N --estimate N [--inflight N] (read-only reserve check)\ngateway call: --db PATH --run ID --thread ID --workspace WS --owner OWNER --epoch N --actor human:ID [--prompt TEXT] (one bounded ADR-033 fixture call; key from supervisor env/env-file, ledger DB created if absent; denied while unresolved gateway intents exist for the run)\ngateway reconcile: --db PATH --intent ID --outcome applied|unknown --actor human:ID --evidence REF (trusted human reconciliation of the latest dispatch attempt; not-applied is host-API only)\ngateway cancel: --db PATH --run ID --thread ID --workspace WS --owner OWNER --epoch N --intent ID --actor human:ID --evidence REF (trusted human abandonment of an unresolved gateway intent without replay)\ndeploy <propose|verify|authorize|execute|confirm|reconcile|status>: --db PATH (status is read-only with --action ID and/or --env staging|prod; gates require --run --thread --workspace --owner --epoch --action ID; execute/confirm require --target-store --target-dir --artifact-root --service --health-url)",
		);
		return;
	}
	if (cmd === "check-framework") {
		const result = framework();
		emit(
			result,
			`Framework ${result.version} ${result.commit}: verified ${result.skills.length} installed skills; lock sha256:${result.lockSha256}`,
		);
		return;
	}
	const dbPath = required("db");
	if (cmd === "audit") {
		if (!existsSync(dbPath)) {
			emit(
				{ domains: [], fenced: false },
				"Audit: 0 unresolved domains (database absent; no store created)",
			);
			return;
		}
		const db = openExistingDb(dbPath, true);
		try {
			const result = auditUnresolvedDomains(db);
			const lines = [
				`Audit: ${result.domains.length} unresolved domain(s)${result.fenced ? " — admission fenced" : ""}`,
			];
			for (const domain of result.domains)
				lines.push(
					`Domain ${label(domain.domainId)}: ${domain.lastKind}${domain.containerId ? "" : " (unbound)"}`,
				);
			emit(result, lines.join("\n"));
		} finally {
			db.close();
		}
		return;
	}
	if (cmd === "recover") {
		const domainId = required("domain");
		const cgroupParent = required("cgroup-parent");
		if (!existsSync(dbPath))
			throw new CliError(
				"No such database; recovery requires an existing store",
			);
		const db = openExistingDb(dbPath);
		try {
			const result = await recoverDirectDomain(db, domainId, {
				cgroupParent,
				...(values["controller-gone"] ? { controllerGone: true } : {}),
			});
			emit(
				{
					domainId,
					stopped: result.stopped,
					failure: result.failure,
					unresolved: result.domain.unresolved,
				},
				`Recovery ${label(domainId)}: stopped=${result.stopped} failure=${result.failure ?? "none"} unresolved=${result.domain.unresolved}`,
			);
		} finally {
			db.close();
		}
		return;
	}
	if (cmd === "task") {
		if (!existsSync(dbPath))
			throw new CliError(
				"No such database; command requires an existing store",
			);
		if (taskOperation === "list") {
			const runId = required("run");
			const readDb = openExistingDb(dbPath, true);
			try {
				const tasks = listTasks(readDb, runId);
				emit({ tasks }, `Tasks: ${tasks.length} in ${label(runId)}`);
			} finally {
				readDb.close();
			}
			return;
		}
		const ctx = context();
		const db = openExistingDb(dbPath);
		try {
			if (taskOperation === "create") {
				const role = values.role;
				if (
					role !== undefined &&
					role !== "planner" &&
					role !== "developer" &&
					role !== "reviewer" &&
					role !== "worker"
				)
					throw new CliError(
						"--role must be planner, developer, reviewer or worker",
					);
				const deadlineRaw = values["deadline-ms"];
				const deadlineMs =
					deadlineRaw === undefined ? undefined : Number(deadlineRaw);
				if (
					deadlineMs !== undefined &&
					(!Number.isSafeInteger(deadlineMs) || deadlineMs < 0)
				)
					throw new CliError("--deadline-ms requires a non-negative integer");
				const result = createTask(db, ctx, {
					taskId: required("task"),
					kind: required("kind"),
					...(role ? { role: role as TaskRole } : {}),
					...(values["depends-on"]?.length
						? { dependsOn: values["depends-on"] }
						: {}),
					...(deadlineMs !== undefined ? { deadlineMs } : {}),
				});
				emit(
					result,
					`Task ${label(result.taskId)}: ${result.state} (${result.role})`,
				);
			} else if (taskOperation === "claim") {
				const raw = required("max-parallel");
				const maxParallel = Number(raw);
				if (!Number.isSafeInteger(maxParallel) || maxParallel < 1)
					throw new CliError("--max-parallel requires a positive integer");
				const result = claimTask(db, ctx, {
					taskId: required("task"),
					maxParallel,
					...(values.actor ? { actor: values.actor } : {}),
				});
				emit(result, `Task ${label(result.taskId)} claimed: ${result.state}`);
			} else {
				const evidence = values.evidence?.[0];
				if (!evidence) throw new CliError("--evidence is required");
				const result = completeTask(db, ctx, {
					taskId: required("task"),
					evidenceRef: evidence,
					...(values.actor ? { actor: values.actor } : {}),
				});
				emit(result, `Task ${label(result.taskId)} completed`);
			}
		} finally {
			db.close();
		}
		return;
	}
	if (cmd === "gateway") {
		if (gatewayOperation === "call") {
			// Key first: a missing credential must not create or touch the ledger.
			const key = loadGatewayApiKey();
			if (!key)
				throw new CliError(
					"OPENROUTER_API_KEY not set: export it in the supervisor environment or fill ~/.config/loom/openrouter.env",
				);
			const actor = required("actor");
			const baseCtx = context();
			const prompt = values.prompt ?? "Reply with exactly: loom-fixture-ok";
			if (!prompt.trim()) throw new CliError("--prompt must not be empty");
			const existed = existsSync(dbPath);
			const db = existed ? openExistingDb(dbPath) : openDb(dbPath);
			try {
				if (!existed) initSchema(db);
				const nowMs = Date.now();
				const lease = acquireWorkspaceLease(db, {
					runId: baseCtx.runId,
					workspace: baseCtx.workspace,
					owner: baseCtx.owner,
					ttlMs: 600_000,
					nowMs,
				});
				if (!lease.ok) throw new CliError("Gateway lease denied");
				const ctx: WriteContext = {
					...baseCtx,
					epoch: lease.epoch,
					nowMs,
				};
				if (!getRun(db, ctx.runId))
					initRun(
						db,
						{
							runId: ctx.runId,
							runbook: "gateway-ledger",
							goal: "Persistent ADR-033 allowance ledger",
							scale: "small",
							frameworkCommit: "a".repeat(40),
							frameworkVersion: "2.1.0",
							frameworkLockSha256: "b".repeat(64),
						},
						ctx,
					);
				// Configure the recorded cap only for a fresh run; an existing
				// operator-set limit is honored, never silently overwritten.
				// Raising an existing ledger is an explicit host operation.
				if (!getBudget(db, ctx.runId, "cost-tokens"))
					setBudgetLimit(db, {
						runId: ctx.runId,
						kind: "cost-tokens",
						limit: GATEWAY_FIXTURE_TOKEN_CAP,
					});
				if (!getBudget(db, ctx.runId, "tool-calls"))
					setBudgetLimit(db, {
						runId: ctx.runId,
						kind: "tool-calls",
						limit: null,
					});
				// Persistent receipt fence: an unresolved gateway intent from
				// any earlier invocation blocks new dispatch for this run
				// until a trusted human reconciles it (gateway reconcile).
				const unresolved = listUnresolvedOutbox(db, {
					runId: ctx.runId,
				}).filter((row) => row.kind === "fixture:gateway-call");
				if (unresolved.length)
					throw new CliError(
						`Gateway call denied: ${unresolved.length} unresolved gateway intent(s); reconcile first`,
					);
				const actionId = randomUUID();
				const intentId = randomUUID();
				const callId = randomUUID();
				const body = JSON.stringify({
					model: GATEWAY_FIXTURE_MODEL,
					messages: [{ role: "user", content: prompt }],
					max_tokens: 2000,
				});
				openAction(db, {
					runId: ctx.runId,
					threadId: ctx.threadId,
					actionId,
					action: "fixture:gateway",
					actor: "agent:gateway-ledger",
					tier: "standard",
				});
				recordVerdict(db, {
					runId: ctx.runId,
					threadId: ctx.threadId,
					actionId,
					actor,
					decision: "allowed",
					evidenceRef: "approval:gateway-fixture",
				});
				const intent = {
					intentId,
					actionId,
					kind: "fixture:gateway-call",
					target: "fixture:gateway:fixture.chat",
					payload: gatewayIntentPayload({
						callId,
						operationId: "fixture.chat",
						body,
						estimateTokens: 2500,
					}),
					replay: "reconcile" as const,
				};
				db.transaction(() => enqueueOutbox(db, ctx, intent)).immediate();
				const callLog = new Map<string, GatewayCallResult>();
				const adapter = gatewayOutboxAdapter({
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
					allowanceExpiresAt: GATEWAY_FIXTURE_ALLOWANCE_EXPIRES_AT,
					transport: createHttpsGatewayTransport(() => ({
						Authorization: `Bearer ${key}`,
					})),
					callLog,
				});
				const policy: RelayPolicy = {
					defaultEffect: "deny",
					rules: [
						{
							scope: "global",
							tool: "fixture:*",
							pattern: "fixture:*",
							effect: "allow",
						},
					],
					deadlineMs: Date.now() + 60_000,
					authority: { kind: "root" },
				};
				await relayBatch(db, ctx, policy, adapter);
				const row = getOutbox(db, intentId);
				const result = callLog.get(callId);
				const budget = getBudget(db, ctx.runId, "cost-tokens");
				emit(
					{
						ok: row?.state === "applied",
						state: row?.state ?? null,
						callId,
						intentId,
						status: result?.status ?? null,
						usageTokens: result?.usageTokens ?? null,
						bodySha256: result
							? createHash("sha256").update(result.body).digest("hex")
							: null,
						costUsed: budget?.used ?? null,
						costLimit: budget?.limit ?? null,
						evidenceRef: row?.attempts[0]?.evidenceRef ?? null,
					},
					`Gateway call: state=${row?.state ?? "none"} usageTokens=${result?.usageTokens ?? "n/a"} costUsed=${budget?.used ?? "n/a"}/${budget?.limit ?? "n/a"}`,
				);
			} finally {
				db.close();
			}
			return;
		}
		if (gatewayOperation === "reconcile") {
			if (!existsSync(dbPath))
				throw new CliError(
					"No such database; command requires an existing store",
				);
			const actor = required("actor");
			if (!actor.startsWith("human:"))
				throw new CliError("Trusted human reconciliation required");
			const outcome = required("outcome");
			if (outcome === "not-applied")
				throw new CliError(
					"--outcome not-applied is a host reconciliation operation (its derived state stays pending and would fence the run); verify the gateway call log and reconcile as applied, use host reconcileOutbox + relayBatch for not-applied, or start a fresh runId",
				);
			if (!["applied", "unknown"].includes(outcome))
				throw new CliError("--outcome must be applied or unknown");
			const evidenceRef = values.evidence?.[0];
			if (!evidenceRef?.trim()) throw new CliError("--evidence is required");
			const intentId = required("intent");
			const db = openExistingDb(dbPath);
			try {
				const row = getOutbox(db, intentId);
				if (!row) throw new CliError("No such gateway intent");
				if (row.kind !== "fixture:gateway-call")
					throw new CliError(
						"Gateway reconcile targets fixture:gateway-call intents only",
					);
				const attempt = row.attempts.at(-1);
				if (!attempt)
					throw new CliError(
						"Gateway intent has no dispatch attempt to reconcile",
					);
				const reconciled = reconcileOutbox(db, {
					intentId,
					attemptId: attempt.attemptId,
					outcome: outcome as "applied" | "unknown",
					actor,
					evidenceRef,
				});
				emit(
					{ intentId, state: reconciled.state, outcome, evidenceRef },
					`Gateway intent ${label(intentId)} reconciled: ${reconciled.state}`,
				);
			} finally {
				db.close();
			}
			return;
		}
		if (gatewayOperation === "cancel") {
			if (!existsSync(dbPath))
				throw new CliError(
					"No such database; command requires an existing store",
				);
			const actor = required("actor");
			if (!actor.startsWith("human:"))
				throw new CliError("Trusted human cancellation required");
			const evidenceRef = values.evidence?.[0];
			if (!evidenceRef?.trim()) throw new CliError("--evidence is required");
			const intentId = required("intent");
			const baseCtx = context();
			const db = openExistingDb(dbPath);
			try {
				const nowMs = Date.now();
				const lease = acquireWorkspaceLease(db, {
					runId: baseCtx.runId,
					workspace: baseCtx.workspace,
					owner: baseCtx.owner,
					ttlMs: 600_000,
					nowMs,
				});
				if (!lease.ok) throw new CliError("Gateway lease denied");
				const ctx: WriteContext = {
					...baseCtx,
					epoch: lease.epoch,
					nowMs,
				};
				const existing = getOutbox(db, intentId);
				if (!existing) throw new CliError("No such gateway intent");
				if (existing.kind !== "fixture:gateway-call")
					throw new CliError(
						"Gateway cancel targets fixture:gateway-call intents only",
					);
				const cancelled = cancelOutbox(db, ctx, {
					intentId,
					actor,
					evidenceRef,
				});
				emit(
					{ intentId, state: cancelled.state, evidenceRef },
					`Gateway intent ${label(intentId)} cancelled: ${cancelled.state}`,
				);
			} finally {
				db.close();
			}
			return;
		}
		if (!existsSync(dbPath))
			throw new CliError(
				"No such database; command requires an existing store",
			);
		const ctx = context();
		const parseAmount = (name: "estimate" | "inflight", raw: string) => {
			const n = Number(raw);
			if (!Number.isSafeInteger(n) || n < 0)
				throw new CliError(`--${name} requires a non-negative integer`);
			return n;
		};
		const estimate = parseAmount("estimate", required("estimate"));
		const inFlightReserved =
			values.inflight === undefined
				? 0
				: parseAmount("inflight", values.inflight);
		const readDb = openExistingDb(dbPath, true);
		try {
			const result = checkCostBudget(readDb, ctx, {
				estimate,
				inFlightReserved,
			});
			emit(
				result,
				`Gateway budget check: ok=${result.ok} used=${result.used} limit=${result.limit ?? "unpriced(null)"} estimate=${result.estimate} inFlightReserved=${result.inFlightReserved}`,
			);
		} finally {
			readDb.close();
		}
		return;
	}
	if (cmd === "memory") {
		if (!existsSync(dbPath))
			throw new CliError(
				"No such database; command requires an existing store",
			);
		if (memoryOperation === "blast-radius") {
			const recordId = required("record");
			const readDb = openExistingDb(dbPath, true);
			try {
				const readers = memoryBlastRadius(readDb, recordId);
				emit(
					{ recordId, readers },
					`Blast radius ${label(recordId)}: ${readers.length} reader(s)`,
				);
			} finally {
				readDb.close();
			}
			return;
		}
		const ctx = context();
		const intArg = (name: "max-records" | "max-bytes") => {
			const raw = values[name];
			if (raw === undefined) return undefined;
			const n = Number(raw);
			if (!Number.isSafeInteger(n) || n < 1)
				throw new CliError(`--${name} requires a positive integer`);
			return n;
		};
		const db = openExistingDb(dbPath);
		try {
			if (
				["approve", "quarantine", "de-flag", "promote"].includes(
					memoryOperation ?? "",
				)
			) {
				const provenance = values.evidence?.[0];
				if (!provenance) throw new CliError("--evidence is required");
				const fn =
					memoryOperation === "approve"
						? approveMemory
						: memoryOperation === "quarantine"
							? quarantineMemory
							: memoryOperation === "promote"
								? promoteMemory
								: deFlagMemory;
				const result = fn(db, ctx, {
					recordId: required("record"),
					approvalActionId: required("approval-action"),
					evidenceRef: provenance,
				});
				emit(
					result,
					`Memory ${label(result.recordId)}: ${result.status} instructionBearing=${result.instructionBearing}`,
				);
			} else if (memoryOperation === "consolidate") {
				const provenance = values.evidence?.[0];
				if (!provenance) throw new CliError("--evidence is required");
				const result = consolidateMemory(db, ctx, {
					recordId: required("record"),
					fromRecordId: required("from-record"),
					intoRecordId: required("into-record"),
					body: required("body"),
					provenanceEvidenceRef: provenance,
				});
				emit(
					result,
					`Memory consolidated ${label(result.recordId)} (${result.scope}, ${result.status})`,
				);
			} else if (memoryOperation === "write") {
				const classification = required("classification");
				if (
					classification !== "fact" &&
					classification !== "instruction-bearing"
				)
					throw new CliError(
						"--classification must be fact or instruction-bearing",
					);
				const provenance = values.evidence?.[0];
				if (!provenance) throw new CliError("--evidence is required");
				const result = writeMemory(db, ctx, {
					recordId: required("record"),
					scope: required("scope"),
					classification: classification as MemoryClassification,
					body: required("body"),
					provenanceEvidenceRef: provenance,
				});
				emit(
					result,
					`Memory ${label(result.recordId)} written (${result.scope}, ${result.status})`,
				);
			} else {
				const maxRecords = intArg("max-records");
				const maxBytes = intArg("max-bytes");
				const records = retrieveMemory(db, ctx, {
					scope: required("scope"),
					...(maxRecords !== undefined ? { maxRecords } : {}),
					...(maxBytes !== undefined ? { maxBytes } : {}),
				});
				emit(
					{ records },
					`Memory: ${records.length} record(s) in ${label(required("scope"))}`,
				);
			}
		} finally {
			db.close();
		}
		return;
	}
	if (cmd === "deploy") {
		if (deployOperation === "status") {
			const actionId = values.action;
			const envRaw = values.env;
			if (!actionId && !envRaw)
				throw new CliError("deploy status requires --action and/or --env");
			if (envRaw && envRaw !== "staging" && envRaw !== "prod")
				throw new CliError("--env must be staging or prod");
			const db = openExistingDb(dbPath, true);
			try {
				const chain = actionId ? getDeployChain(db, actionId) : null;
				if (actionId && !chain) throw new CliError("Deploy chain not found");
				const currentManifestSha256 = envRaw
					? deriveCurrentDeployHash(db, envRaw as DeployEnvironment)
					: null;
				emit(
					{ chain, currentManifestSha256 },
					chain
						? `Deploy ${label(chain.actionId)}: ${chain.environment} ${chain.manifestSha256.slice(0, 12)}`
						: `Deploy ${envRaw}: current ${currentManifestSha256 ? currentManifestSha256.slice(0, 12) : "none"}`,
				);
			} finally {
				db.close();
			}
			return;
		}
		const ctx = context();
		const actionId = required("action");
		const oneEvidence = (): string => {
			const refs = values.evidence ?? [];
			if (refs.length !== 1 || !refs[0])
				throw new CliError("Provide exactly one --evidence reference");
			return refs[0];
		};
		const db = openExistingDb(dbPath);
		try {
			if (deployOperation === "propose") {
				const envRaw = required("env");
				if (envRaw !== "staging" && envRaw !== "prod")
					throw new CliError("--env must be staging or prod");
				const reasonRaw = required("reason");
				if (reasonRaw !== "deploy" && reasonRaw !== "rollback")
					throw new CliError("--reason must be deploy or rollback");
				const manifest = buildDeployManifest(required("artifact-dir"));
				const linkedActionId = values["linked-action"];
				const chain = proposeDeploy(db, ctx, {
					actionId,
					environment: envRaw as DeployEnvironment,
					manifest,
					targetStore: required("target-store"),
					reason: reasonRaw as DeployReason,
					...(linkedActionId ? { linkedActionId } : {}),
					why: required("why"),
					actor: required("actor"),
				});
				emit(
					chain,
					`Deploy proposed ${label(chain.actionId)}: ${chain.environment} ${chain.manifestSha256.slice(0, 12)}`,
				);
			} else if (deployOperation === "verify") {
				const chain = verifyDeploy(db, ctx, {
					actionId,
					actor: required("actor"),
					artifactDir: required("artifact-dir"),
					evidenceRef: oneEvidence(),
				});
				emit(
					chain,
					`Deploy verified ${label(chain.actionId)}: ${chain.manifestSha256.slice(0, 12)}`,
				);
			} else if (deployOperation === "authorize") {
				const chain = authorizeDeploy(db, ctx, {
					actionId,
					actor: required("actor"),
					evidenceRef: oneEvidence(),
				});
				emit(
					chain,
					`Deploy authorized ${label(chain.actionId)}: ${chain.environment}`,
				);
			} else if (deployOperation === "reconcile") {
				const outcome = required("outcome");
				if (
					outcome !== "applied" &&
					outcome !== "unknown" &&
					outcome !== "not-applied"
				)
					throw new CliError(
						"--outcome must be applied, unknown or not-applied",
					);
				const result = reconcileDeploy(db, ctx, {
					actionId,
					intentId: required("intent"),
					attemptId: required("attempt"),
					outcome,
					actor: required("actor"),
					evidenceRef: oneEvidence(),
				});
				emit(
					result,
					`Deploy reconciled ${label(result.intentId)}: ${result.state}`,
				);
			} else if (deployOperation === "execute") {
				const chain = getDeployChain(db, actionId);
				if (!chain) throw new CliError("Deploy chain not found");
				const targetStore = required("target-store");
				if (targetStore !== chain.targetStore)
					throw new CliError("Target store does not match deploy chain");
				const artifactDir = required("artifact-dir");
				const manifest = buildDeployManifest(artifactDir);
				if (manifest.manifestSha256 !== chain.manifestSha256)
					throw new CliError("Artifact digest does not match deploy chain");
				const adapter = createSystemdDeployAdapter({
					targetStore,
					targetDir: required("target-dir"),
					artifactRoot: required("artifact-root"),
					serviceName: required("service"),
					healthUrl: required("health-url"),
					resolveArtifactDir: (hash) => {
						if (hash !== chain.manifestSha256)
							throw new CliError("Artifact digest does not match deploy chain");
						return artifactDir;
					},
				});
				const deadlineRaw = values["deadline-ms"];
				let deadlineMs = Date.now() + 60_000;
				if (deadlineRaw !== undefined) {
					const durationMs = Number(deadlineRaw);
					if (
						!/^[1-9]\d*$/.test(deadlineRaw) ||
						!Number.isSafeInteger(durationMs)
					)
						throw new CliError(
							"--deadline-ms requires a positive integer duration in ms",
						);
					deadlineMs = Date.now() + durationMs;
					if (!Number.isSafeInteger(deadlineMs))
						throw new CliError("--deadline-ms duration overflows safe integer");
				}
				const policy: RelayPolicy = {
					defaultEffect: "deny",
					rules: [
						{
							scope: "global",
							tool: "fixture:deploy.step",
							pattern: "*",
							effect: "allow",
						},
					],
					deadlineMs,
					authority: { kind: "root" },
				};
				const result = await executeDeploy(
					db,
					ctx,
					{ actionId },
					adapter,
					policy,
				);
				emit(result, `Deploy execute ${label(actionId)}: ${result.state}`);
			} else {
				const chain = getDeployChain(db, actionId);
				if (!chain) throw new CliError("Deploy chain not found");
				const targetStore = required("target-store");
				if (targetStore !== chain.targetStore)
					throw new CliError("Target store does not match deploy chain");
				const adapter = createSystemdDeployAdapter({
					targetStore,
					targetDir: required("target-dir"),
					artifactRoot: required("artifact-root"),
					serviceName: required("service"),
					healthUrl: required("health-url"),
					resolveArtifactDir: () => {
						throw new Error("Not used during confirm");
					},
				});
				const result = await confirmDeploy(
					db,
					ctx,
					{
						actionId,
						actor: required("actor"),
						evidenceRef: oneEvidence(),
					},
					adapter,
				);
				emit(
					result,
					`Deploy confirm ${label(actionId)}: confirmed=${result.confirmed} rollbackOpened=${result.rollbackOpened} escalated=${result.escalated}`,
				);
			}
		} finally {
			db.close();
		}
		return;
	}
	if (cmd === "kill") {
		const scope = required("scope");
		if (scope !== "global" && !/^run:\S+$/.test(scope))
			throw new CliError("--scope must be global or run:ID");
		const readonly =
			killOperation === "status" || killOperation === "plan-reset";
		if (!readonly && values.synthetic !== true)
			throw new CliError(
				"Critical changes require explicit --synthetic; no production control is qualified",
			);
		const db = openExistingDb(dbPath, readonly);
		try {
			if (killOperation === "status") {
				const result = getKillStatus(
					db,
					scope === "global" ? undefined : scope.slice(4),
				);
				emit(result, `Kill ${scope}: ${result.blocked ? "BLOCKED" : "clear"}`);
			} else if (killOperation === "plan-reset") {
				const plan = prepareKillReset(db, { scope });
				emit(
					plan,
					`Reset ${scope}: ${plan.blocked ? "BLOCKED: reconcile unresolved work" : "ready for human re-verification"}; snapshot ${plan.snapshotHash}`,
				);
			} else {
				const refs = values.evidence ?? [];
				if (refs.length !== 1 || !refs[0])
					throw new CliError(
						"Critical changes require exactly one --evidence reference",
					);
				const input: KillInput = {
					scope,
					actor: required("actor"),
					reason: required("reason"),
					evidenceRef: refs[0],
					synthetic: true,
				};
				const result =
					killOperation === "engage"
						? engageKill(db, input)
						: resetKill(db, {
								...input,
								snapshotHash: required("snapshot"),
								cleanupEvidenceRef: required("cleanup-evidence"),
							});
				emit(
					result,
					`Synthetic kill ${killOperation} recorded for ${scope}; leases are never automatically re-granted`,
				);
			}
		} finally {
			db.close();
		}
		return;
	}
	const runId = required("run");
	if (cmd === "status") {
		if (!existsSync(dbPath)) {
			emit(
				{ ok: true, reason: "no runs", run: null, threads: [] },
				"No runs (database absent; no store created)",
			);
			return;
		}
		const db = openExistingDb(dbPath, true);
		try {
			const result = getRunStatus(db, runId);
			const lines = [
				`Kill: ${result.kills.blocked ? "BLOCKED" : "clear"}`,
				`Run ${label(runId)}: ${label(result.run?.runbook ?? "legacy / unregistered")}`,
			];
			for (const thread of result.threads)
				lines.push(
					`Thread ${label(thread.threadId ?? "unknown (legacy)")}: committed ${label(thread.lastCommitted?.phase ?? "none")}; current ${label(thread.latest.phase)}/${label(thread.latest.status)}; resume ${label(thread.latest.resumePoint)}`,
				);
			lines.push(
				`Awaiting human: ${result.openActions.filter((action) => ["pending", "escalated"].includes(action.decision)).length}; interrupted actions: ${result.interruptedActions.length}; unresolved outbox: ${result.outbox.length}; unresolved domains: ${result.domains.filter((domain) => domain.unresolved).length}`,
			);
			for (const lease of result.leases)
				lines.push(
					`Lease ${label(lease.workspace)}: ${label(lease.owner)} epoch ${lease.epoch}; expires ${lease.expiresAt}`,
				);
			for (const budget of result.budgets)
				lines.push(
					`Budget ${budget.kind}: ${budget.used}/${budget.limit ?? "unset"} (${budget.mode})`,
				);
			if (!result.budgets.length)
				lines.push("Budgets: none configured; no provider metering qualified");
			emit(result, lines.join("\n"));
		} finally {
			db.close();
		}
		return;
	}
	const ctx = context();
	if (!existsSync(dbPath))
		throw new CliError(
			"Host must initialize the store and acquire a lease before init/record",
		);
	if (cmd === "init") {
		const runbook = required("runbook");
		const goal = required("goal");
		const scale = values.scale ?? "standard";
		if (
			scale !== "small" &&
			scale !== "standard" &&
			scale !== "greenfield" &&
			scale !== "e2e"
		)
			throw new CliError("--scale must be small, standard, greenfield or e2e");
		const proof = framework();
		const db = openExistingDb(dbPath);
		try {
			const result = initRun(
				db,
				{
					runId,
					runbook,
					goal,
					scale,
					frameworkCommit: proof.commit,
					frameworkVersion: proof.version,
					frameworkLockSha256: proof.lockSha256,
				},
				ctx,
			);
			emit(
				result,
				`Run ${result.runId} opened (${result.runbook}, ${result.scale}); phase records are bookkeeping, not verified task completion`,
			);
		} finally {
			db.close();
		}
	} else {
		const phase = required("phase");
		const status = required("status");
		const resumePoint = required("resume");
		if (
			status !== "running" &&
			status !== "committed" &&
			status !== "failed" &&
			status !== "interrupted"
		)
			throw new CliError(
				"--status must be running, committed, failed or interrupted",
			);
		const db = openExistingDb(dbPath);
		try {
			const result = recordRunTransition(
				db,
				{ phase, status, resumePoint, evidenceRefs: values.evidence ?? [] },
				ctx,
			);
			emit(
				result,
				`Run ${runId}: ${result.phase}/${result.status}; resume ${result.resumePoint}`,
			);
		} finally {
			db.close();
		}
	}
}

const memoryErrorPrefixes = [
	"Memory write denied:",
	"Memory retrieval",
	"Memory scope mismatch",
	"Memory org",
	"Memory cross-run",
	"Memory governance",
	"Memory consolidation",
	"Memory body exceeds",
	"Memory record is",
	"Memory grant lifetime",
	"Invalid memory",
	"Task deadline passed",
	"Parallelism bound exceeded",
	"Reviewer segregation",
	"Task dependencies incomplete",
	"Task already completed",
	"Task belongs to another run",
	"No such task",
	"Task is not ready",
	"Task was claimed by another actor",
	"Task depth bound exceeded",
	"Task fan-out bound exceeded",
	"Unknown dependency task",
	"Invalid task",
	"Task cannot depend on itself",
	"Budget limit must be explicitly configured",
	"Invalid cost estimate bound",
	"Gateway call failed",
	"Gateway budget denied",
	"Gateway allowance expired",
	"Gateway lease denied",
	"Conflicting terminal observation",
	"Deploy ",
	"Gate ",
	"Target ",
	"Health URL",
	"Invalid targetStore",
	"Invalid systemd",
	"Invalid deploy",
	"Invalid artifact",
	"Source artifact",
	"Existing release",
	"Rollback ",
	"Trusted human",
	"Outbox intent",
	"targetDir",
	"artifactRoot",
	"artifactDir",
	"releasesDir",
	"releaseDir",
	"Systemd adapter",
];

try {
	await main();
} catch (error) {
	const reason =
		error instanceof CliError ||
		(error instanceof Error &&
			(safeErrors.has(error.message) ||
				memoryErrorPrefixes.some((p) => error.message.startsWith(p))))
			? error.message
			: "Operation failed; check inputs/current schema/live lease and reconcile history with trusted host APIs";
	console.error(
		json
			? JSON.stringify({ ok: false, reason })
			: `${command} denied: ${reason}`,
	);
	process.exitCode = 1;
}
