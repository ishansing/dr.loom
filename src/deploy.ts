import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import { matchPattern } from "./policy.ts";
import {
	checkNoSecretText,
	enqueueOutbox,
	getAction,
	getKillStatus,
	getOutbox,
	type OutboxRecord,
	openAction,
	type RelayPolicy,
	reconcileOutbox,
	recordFinish,
	recordVerdict,
	relayBatch,
	validateEvidenceRef,
	type WriteContext,
	writeGate,
} from "./store.ts";

export type DeployEnvironment = "staging" | "prod";
export type DeployReason = "deploy" | "promote" | "rollback";
export type DeployGate =
	| "propose"
	| "verify"
	| "authorize"
	| "execute"
	| "confirm"
	| "rollback-opened"
	| "escalated";
export type DeployGateOutcome =
	| "recorded"
	| "passed"
	| "failed"
	| "unknown"
	| "needs-human";

export const DEPLOY_MANIFEST_MAX_FILES = 256;
export const DEPLOY_MANIFEST_MAX_BYTES = 16 * 1024 * 1024;
export const DEPLOY_OUTBOX_KIND = "fixture:deploy.step";

export interface DeployManifest {
	manifestSha256: string;
	files: Record<string, string>;
	totalBytes: number;
}

export interface DeployMigrationStep {
	stepId: string;
	downStepId: string;
}

export interface DeployMigrationSpec {
	irreversible?: boolean;
	steps: DeployMigrationStep[];
}

export interface DeployGateEvent {
	id: number;
	chainActionId: string;
	gate: DeployGate;
	outcome: DeployGateOutcome;
	actor: string;
	evidenceRef: string;
	manifestSha256: string;
	createdAt: string;
}

export interface DeployChainRecord {
	actionId: string;
	runId: string;
	threadId: string;
	environment: DeployEnvironment;
	manifestSha256: string;
	reason: DeployReason;
	linkedActionId: string | null;
	targetStore: string;
	leaseWorkspace: string;
	leaseEpoch: number;
	migration: DeployMigrationSpec | null;
	why: string;
	proposer: string;
	createdAt: string;
	gates: DeployGateEvent[];
}

export interface DeployTargetStep {
	environment: DeployEnvironment;
	direction: "up" | "down";
	stepId: string;
	manifestSha256: string;
	targetStore: string;
	actionId: string;
	intentId: string;
	attemptId: string;
}

export interface DeployTargetInspection {
	healthy: boolean;
	manifestSha256: string | null;
	schemaSteps?: string[];
}

export interface DeployTargetAdapter {
	applyStep: (
		step: DeployTargetStep,
	) => Promise<{ outcome: "applied" | "unknown"; receiptRef: string }>;
	inspect: (targetStore: string) => Promise<DeployTargetInspection>;
}

export interface DeployExecuteResult {
	ok: boolean;
	state: "applied" | "unknown";
	outbox: OutboxRecord[];
}

export interface DeployConfirmResult {
	confirmed: boolean;
	rollbackOpened: boolean;
	escalated: boolean;
	defaultRollbackTarget: string | null;
	observedManifestSha256: string | null;
	chain: DeployChainRecord;
}

const HASH_RE = /^[a-f0-9]{64}$/;
const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;

function checkNonEmpty(value: string, label: string, max = 512): string {
	if (
		typeof value !== "string" ||
		value.trim().length === 0 ||
		value.length > max ||
		/[\0\r\n]/.test(value)
	)
		throw new Error(`Invalid ${label}`);
	checkNoSecretText(value, label);
	return value;
}

function checkEvidence(value: string, label: string): string {
	const ref = validateEvidenceRef(value);
	checkNoSecretText(ref, label);
	return ref;
}

function checkId(value: string, label: string): string {
	if (typeof value !== "string" || !ID_RE.test(value))
		throw new Error(`Invalid ${label}`);
	return value;
}

export function assertPinnedArtifactHash(value: string): string {
	if (typeof value !== "string" || !HASH_RE.test(value))
		throw new Error("Deploy artifact must be a pinned 64-hex SHA-256 hash");
	return value;
}

function canonicalManifestPayload(files: Record<string, string>): {
	json: string;
	sha256: string;
} {
	const entries = Object.entries(files).sort(([a], [b]) =>
		a < b ? -1 : a > b ? 1 : 0,
	);
	const json = JSON.stringify(entries);
	const sha256 = createHash("sha256").update(json, "utf8").digest("hex");
	return { json, sha256 };
}

function verifyManifest(manifest: DeployManifest): {
	manifestSha256: string;
	filesJson: string;
	totalBytes: number;
} {
	const pinned = assertPinnedArtifactHash(manifest.manifestSha256);
	if (
		!manifest.files ||
		typeof manifest.files !== "object" ||
		Array.isArray(manifest.files)
	)
		throw new Error("Invalid deploy manifest files");
	const entries = Object.entries(manifest.files);
	if (entries.length === 0 || entries.length > DEPLOY_MANIFEST_MAX_FILES)
		throw new Error("Deploy manifest file count out of bounds");
	if (
		!Number.isSafeInteger(manifest.totalBytes) ||
		manifest.totalBytes < 1 ||
		manifest.totalBytes > DEPLOY_MANIFEST_MAX_BYTES
	)
		throw new Error("Deploy manifest byte count out of bounds");
	for (const [rel, hash] of entries) {
		if (
			!rel ||
			rel.startsWith("/") ||
			rel.includes("\\") ||
			rel.split("/").some((p) => !p || p === "." || p === "..")
		)
			throw new Error(`Invalid manifest path: ${rel}`);
		assertPinnedArtifactHash(hash);
	}
	const { json, sha256 } = canonicalManifestPayload(manifest.files);
	if (sha256 !== pinned)
		throw new Error("Deploy manifest SHA-256 does not match canonical files");
	return {
		manifestSha256: pinned,
		filesJson: json,
		totalBytes: manifest.totalBytes,
	};
}

export function buildDeployManifest(rootDir: string): DeployManifest {
	const base = resolve(rootDir);
	const rootStat = lstatSync(base);
	if (rootStat.isSymbolicLink() || !rootStat.isDirectory())
		throw new Error("Deploy artifact root must be a real directory");
	const files: Record<string, string> = {};
	let count = 0;
	let totalBytes = 0;
	const walk = (abs: string, rel: string) => {
		for (const name of readdirSync(abs).sort()) {
			const childAbs = join(abs, name);
			const childRel = rel ? posix.join(rel, name) : name;
			const st = lstatSync(childAbs);
			if (st.isSymbolicLink())
				throw new Error(`Deploy artifact contains symlink: ${childRel}`);
			if (st.isDirectory()) {
				walk(childAbs, childRel);
				continue;
			}
			if (!st.isFile())
				throw new Error(`Deploy artifact contains non-file: ${childRel}`);
			count++;
			if (count > DEPLOY_MANIFEST_MAX_FILES)
				throw new Error("Deploy artifact exceeds file limit");
			totalBytes += st.size;
			if (totalBytes > DEPLOY_MANIFEST_MAX_BYTES)
				throw new Error("Deploy artifact exceeds byte limit");
			const bytes = readFileSync(childAbs);
			files[childRel] = createHash("sha256").update(bytes).digest("hex");
		}
	};
	walk(base, "");
	if (count === 0) throw new Error("Deploy artifact directory is empty");
	const { sha256 } = canonicalManifestPayload(files);
	return { manifestSha256: sha256, files, totalBytes };
}

function validateMigration(spec?: DeployMigrationSpec): string | null {
	if (!spec) return null;
	if (spec.irreversible === true)
		throw new Error(
			"Irreversible migrations require an approved backup-restore policy",
		);
	if (!Array.isArray(spec.steps) || spec.steps.length === 0)
		throw new Error("Migration spec must declare paired steps");
	const seen = new Set<string>();
	for (const step of spec.steps) {
		const up = checkId(step.stepId, "migration stepId");
		if (typeof step.downStepId !== "string" || !ID_RE.test(step.downStepId))
			throw new Error("Migration step must declare a paired down-step");
		if (up === "bundle" || step.downStepId === "bundle")
			throw new Error("Migration step ID 'bundle' is reserved");
		if (seen.has(up) || seen.has(step.downStepId) || up === step.downStepId)
			throw new Error("Duplicate or self-paired migration step ID");
		seen.add(up);
		seen.add(step.downStepId);
	}
	return JSON.stringify({ steps: spec.steps });
}

function readChain(db: Database, actionId: string): DeployChainRecord | null {
	const row = db
		.query<
			{
				actionId: string;
				runId: string;
				threadId: string;
				environment: DeployEnvironment;
				manifestSha256: string;
				reason: DeployReason;
				linkedActionId: string | null;
				targetStore: string;
				leaseWorkspace: string;
				leaseEpoch: number;
				migrationJson: string | null;
				why: string;
				proposer: string;
				createdAt: string;
			},
			[string]
		>(
			`SELECT action_id AS actionId, run_id AS runId, thread_id AS threadId,
              environment, manifest_sha256 AS manifestSha256, reason,
              linked_action_id AS linkedActionId, target_store AS targetStore,
              lease_workspace AS leaseWorkspace, lease_epoch AS leaseEpoch,
              migration_json AS migrationJson, why, proposer, created_at AS createdAt
       FROM deploy_chains WHERE action_id = ?`,
		)
		.get(actionId);
	if (!row) return null;
	const gates = db
		.query<DeployGateEvent, [string]>(
			`SELECT id, chain_action_id AS chainActionId, gate, outcome, actor,
              evidence_ref AS evidenceRef, manifest_sha256 AS manifestSha256,
              created_at AS createdAt
       FROM deploy_gate_events WHERE chain_action_id = ? ORDER BY id`,
		)
		.all(actionId);
	const migration = row.migrationJson
		? (JSON.parse(row.migrationJson) as DeployMigrationSpec)
		: null;
	return {
		actionId: row.actionId,
		runId: row.runId,
		threadId: row.threadId,
		environment: row.environment,
		manifestSha256: row.manifestSha256,
		reason: row.reason,
		linkedActionId: row.linkedActionId,
		targetStore: row.targetStore,
		leaseWorkspace: row.leaseWorkspace,
		leaseEpoch: row.leaseEpoch,
		migration,
		why: row.why,
		proposer: row.proposer,
		createdAt: row.createdAt,
		gates,
	};
}

function requireChain(db: Database, actionId: string): DeployChainRecord {
	const chain = readChain(db, actionId);
	if (!chain) throw new Error("Deploy chain not found");
	return chain;
}

function assertChainContext(chain: DeployChainRecord, ctx: WriteContext): void {
	if (
		chain.runId !== ctx.runId ||
		chain.threadId !== ctx.threadId ||
		chain.leaseWorkspace !== ctx.workspace
	)
		throw new Error("Deploy chain scope mismatch");
}

function assertNotKilled(db: Database, runId: string): void {
	if (getKillStatus(db, runId).blocked)
		throw new Error("Deploy blocked: kill switch is engaged");
}

function assertEnvGrant(
	db: Database,
	chain: DeployChainRecord,
	nowMs: number,
): void {
	const tool = `deploy:${chain.environment}`;
	const rows = db
		.query<{ pattern: string; expiresAt: number }, [string, string, string]>(
			"SELECT pattern, expires_at AS expiresAt FROM grants WHERE run_id = ? AND thread_id = ? AND tool = ?",
		)
		.all(chain.runId, chain.threadId, tool);
	const ok = rows.some(
		(row) =>
			row.expiresAt > nowMs && matchPattern(row.pattern, chain.manifestSha256),
	);
	if (!ok)
		throw new Error(
			`Deploy authorization denied: missing unexpired ${tool} grant`,
		);
}

function incidentHasEscalation(db: Database, startActionId: string): boolean {
	// Walk rollback links backward to the incident root, then BFS all rollback descendants.
	let root = startActionId;
	const seenBack = new Set<string>([root]);
	for (;;) {
		const row = db
			.query<{ reason: DeployReason; linkedActionId: string | null }, [string]>(
				"SELECT reason, linked_action_id AS linkedActionId FROM deploy_chains WHERE action_id = ?",
			)
			.get(root);
		if (!row || row.reason !== "rollback" || !row.linkedActionId) break;
		if (seenBack.has(row.linkedActionId)) break;
		seenBack.add(row.linkedActionId);
		root = row.linkedActionId;
	}
	const visited = new Set<string>([root]);
	const queue = [root];
	while (queue.length > 0) {
		const current = queue.shift()!;
		const escalated = db
			.query<{ one: number }, [string]>(
				"SELECT 1 AS one FROM deploy_gate_events WHERE chain_action_id = ? AND gate = 'escalated' LIMIT 1",
			)
			.get(current);
		if (escalated) return true;
		const children = db
			.query<{ actionId: string }, [string]>(
				"SELECT action_id AS actionId FROM deploy_chains WHERE linked_action_id = ? AND reason = 'rollback'",
			)
			.all(current);
		for (const child of children) {
			if (!visited.has(child.actionId)) {
				visited.add(child.actionId);
				queue.push(child.actionId);
			}
		}
	}
	return false;
}

function insertGateEvent(
	db: Database,
	args: {
		chainActionId: string;
		gate: DeployGate;
		outcome: DeployGateOutcome;
		actor: string;
		evidenceRef: string;
		manifestSha256: string;
	},
): void {
	db.query(
		`INSERT INTO deploy_gate_events (chain_action_id, gate, outcome, actor, evidence_ref, manifest_sha256)
     VALUES (?, ?, ?, ?, ?, ?)`,
	).run(
		args.chainActionId,
		args.gate,
		args.outcome,
		args.actor,
		args.evidenceRef,
		args.manifestSha256,
	);
}

function deployStepsFor(chain: DeployChainRecord): Array<{
	stepId: string;
	direction: "up" | "down";
}> {
	if (!chain.migration?.steps.length)
		return [{ stepId: "bundle", direction: "up" }];
	if (chain.reason === "rollback") {
		return [
			...[...chain.migration.steps].reverse().map((step) => ({
				stepId: step.downStepId,
				direction: "down" as const,
			})),
			{ stepId: "bundle", direction: "up" as const },
		];
	}
	return [
		...chain.migration.steps.map((step) => ({
			stepId: step.stepId,
			direction: "up" as const,
		})),
		{ stepId: "bundle", direction: "up" as const },
	];
}

function intentIdFor(actionId: string, stepId: string): string {
	const hex = createHash("sha256")
		.update(`${actionId}:step:${stepId}`, "utf8")
		.digest("hex");
	const variant = ((Number.parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80)
		.toString(16)
		.padStart(2, "0");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}

function stepActionIdFor(actionId: string, stepId: string): string {
	return intentIdFor(actionId, `${stepId}:action`);
}

function stepTargetFor(chain: DeployChainRecord, stepId: string): string {
	return `fixture:deploy:${chain.environment}:${chain.actionId}:${stepId}`;
}

function finishStepIfPending(
	db: Database,
	chain: DeployChainRecord,
	stepId: string,
	actor: string,
	evidenceRef: string,
): void {
	const stepActionId = stepActionIdFor(chain.actionId, stepId);
	if (
		getAction(db, {
			runId: chain.runId,
			threadId: chain.threadId,
			actionId: stepActionId,
		})?.outcome === "pending"
	) {
		recordFinish(db, {
			runId: chain.runId,
			threadId: chain.threadId,
			actionId: stepActionId,
			actor,
			outcome: "completed",
			evidenceRef,
		});
	}
}

interface DeployStepPayload {
	actionId: string;
	environment: DeployEnvironment;
	manifestSha256: string;
	targetStore: string;
	stepId: string;
	direction: "up" | "down";
}

function parseStepPayload(
	intent: OutboxRecord,
	expectedIntentId: string,
	expectedActionId: string,
): DeployStepPayload {
	if (
		intent.intentId !== expectedIntentId ||
		intent.actionId !== expectedActionId
	)
		throw new Error("Dispatched outbox intent mismatch");
	const parsed = JSON.parse(intent.payload) as DeployStepPayload;
	if (
		!parsed ||
		(parsed.environment !== "staging" && parsed.environment !== "prod") ||
		(parsed.direction !== "up" && parsed.direction !== "down") ||
		!HASH_RE.test(parsed.manifestSha256) ||
		!parsed.targetStore ||
		!parsed.stepId ||
		!parsed.actionId
	)
		throw new Error("Invalid dispatched deploy step payload");
	return parsed;
}

export function getDeployChain(
	db: Database,
	actionId: string,
): DeployChainRecord | null {
	return readChain(db, actionId);
}

export function deriveCurrentDeployHash(
	db: Database,
	environment: DeployEnvironment,
): string | null {
	const row = db
		.query<{ manifestSha256: string }, [string]>(
			`SELECT c.manifest_sha256 AS manifestSha256
       FROM deploy_chains c
       JOIN deploy_gate_events e ON e.chain_action_id = c.action_id
       WHERE c.environment = ? AND e.gate = 'confirm' AND e.outcome = 'passed'
       ORDER BY e.id DESC
       LIMIT 1`,
		)
		.get(environment);
	return row?.manifestSha256 ?? null;
}

export function proposeDeploy(
	db: Database,
	ctx: WriteContext,
	input: {
		actionId: string;
		environment: DeployEnvironment;
		manifest: DeployManifest;
		targetStore: string;
		reason: DeployReason;
		linkedActionId?: string;
		why: string;
		actor: string;
		migration?: DeployMigrationSpec;
	},
): DeployChainRecord {
	const actionId = checkId(input.actionId, "deploy actionId");
	if (input.environment !== "staging" && input.environment !== "prod")
		throw new Error("Invalid deploy environment");
	if (!["deploy", "promote", "rollback"].includes(input.reason))
		throw new Error("Invalid deploy reason");
	const targetStore = checkNonEmpty(input.targetStore, "target store", 256);
	const why = checkNonEmpty(input.why, "deploy reason text", 512);
	const actor = checkNonEmpty(input.actor, "deploy proposer", 128);
	const verified = verifyManifest(input.manifest);
	let migrationJson = validateMigration(input.migration);
	const otherEnv: DeployEnvironment =
		input.environment === "staging" ? "prod" : "staging";

	return db
		.transaction(() => {
			writeGate(db, ctx);
			assertNotKilled(db, ctx.runId);
			const overlap = db
				.query<{ one: number }, [string, string, string]>(
					`SELECT 1 AS one FROM deploy_chains
           WHERE environment = ? AND (target_store = ? OR lease_workspace = ?)
           LIMIT 1`,
				)
				.get(otherEnv, targetStore, ctx.workspace);
			if (overlap)
				throw new Error(
					"Environment separation violation: target store or lease workspace already bound to other environment",
				);

			let linkedActionId: string | null = null;
			if (input.reason === "promote") {
				if (input.environment !== "prod" || !input.linkedActionId)
					throw new Error("Promote requires prod environment and staging link");
				const prior = requireChain(db, input.linkedActionId);
				if (
					prior.environment !== "staging" ||
					prior.manifestSha256 !== verified.manifestSha256 ||
					!prior.gates.some(
						(g) => g.gate === "confirm" && g.outcome === "passed",
					)
				)
					throw new Error(
						"Promote requires a confirmed staging chain for the exact manifest hash",
					);
				linkedActionId = prior.actionId;
			} else if (input.reason === "rollback") {
				if (!input.linkedActionId)
					throw new Error("Rollback requires linked failed actionId");
				const prior = requireChain(db, input.linkedActionId);
				if (prior.environment !== input.environment)
					throw new Error("Rollback must target the same environment");
				if (incidentHasEscalation(db, prior.actionId))
					throw new Error(
						"Rollback incident is escalated (needs-human); automatic retry refused",
					);
				if (
					!prior.gates.some(
						(g) => g.gate === "confirm" && g.outcome === "failed",
					)
				)
					throw new Error("Rollback requires a failed confirm chain");
				// Bind rollback migration plan strictly to the prior failed chain's applied forward steps.
				const appliedPriorSteps = (prior.migration?.steps ?? []).filter(
					(step) =>
						getOutbox(db, intentIdFor(prior.actionId, step.stepId))?.state ===
						"applied",
				);
				if (input.migration) {
					const expected = JSON.stringify(appliedPriorSteps);
					const requested = JSON.stringify(input.migration.steps);
					if (appliedPriorSteps.length === 0 || requested !== expected)
						throw new Error(
							"Rollback migration plan must match applied steps on the failed chain",
						);
				} else if (
					appliedPriorSteps.length > 0 &&
					prior.reason !== "rollback"
				) {
					migrationJson = JSON.stringify({ steps: appliedPriorSteps });
				}
				linkedActionId = prior.actionId;
			} else if (input.linkedActionId) {
				linkedActionId = requireChain(db, input.linkedActionId).actionId;
			}

			const existingArt = db
				.query<{ filesJson: string; totalBytes: number }, [string]>(
					"SELECT files_json AS filesJson, total_bytes AS totalBytes FROM deploy_artifacts WHERE manifest_sha256 = ?",
				)
				.get(verified.manifestSha256);
			if (existingArt) {
				if (
					existingArt.filesJson !== verified.filesJson ||
					existingArt.totalBytes !== verified.totalBytes
				)
					throw new Error("Artifact hash conflict with existing manifest");
			} else {
				db.query(
					"INSERT INTO deploy_artifacts (manifest_sha256, files_json, total_bytes) VALUES (?, ?, ?)",
				).run(verified.manifestSha256, verified.filesJson, verified.totalBytes);
			}

			openAction(db, {
				runId: ctx.runId,
				threadId: ctx.threadId,
				actionId,
				action: "deploy",
				actor,
				tier: input.environment === "prod" ? "critical" : "high-risk",
				evidenceRef: `trace:deploy-sha256:${verified.manifestSha256}`,
			});
			db.query(
				`INSERT INTO deploy_chains
         (action_id, run_id, thread_id, environment, manifest_sha256, reason,
          linked_action_id, target_store, lease_workspace, lease_epoch,
          migration_json, why, proposer)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			).run(
				actionId,
				ctx.runId,
				ctx.threadId,
				input.environment,
				verified.manifestSha256,
				input.reason,
				linkedActionId,
				targetStore,
				ctx.workspace,
				ctx.epoch,
				migrationJson,
				why,
				actor,
			);
			insertGateEvent(db, {
				chainActionId: actionId,
				gate: "propose",
				outcome: "recorded",
				actor,
				evidenceRef: linkedActionId
					? `trace:link:${linkedActionId}`
					: `trace:deploy-sha256:${verified.manifestSha256}`,
				manifestSha256: verified.manifestSha256,
			});
			return requireChain(db, actionId);
		})
		.immediate();
}

export function verifyDeploy(
	db: Database,
	ctx: WriteContext,
	input: {
		actionId: string;
		actor: string;
		artifactDir: string;
		evidenceRef: string;
	},
): DeployChainRecord {
	const actor = checkNonEmpty(input.actor, "verifier actor", 128);
	const evidenceRef = checkEvidence(input.evidenceRef, "verify evidence");
	const recomputed = buildDeployManifest(input.artifactDir);
	const verified = verifyManifest(recomputed);
	return db
		.transaction(() => {
			writeGate(db, ctx);
			assertNotKilled(db, ctx.runId);
			const chain = requireChain(db, input.actionId);
			assertChainContext(chain, ctx);
			if (!chain.gates.some((g) => g.gate === "propose"))
				throw new Error("Gate 1 (propose) required before verify");
			if (chain.manifestSha256 !== verified.manifestSha256)
				throw new Error("Stale or mismatched manifest hash at verify gate");
			const stored = db
				.query<{ filesJson: string; totalBytes: number }, [string]>(
					"SELECT files_json AS filesJson, total_bytes AS totalBytes FROM deploy_artifacts WHERE manifest_sha256 = ?",
				)
				.get(chain.manifestSha256);
			if (
				!stored ||
				stored.filesJson !== verified.filesJson ||
				stored.totalBytes !== verified.totalBytes
			)
				throw new Error("Artifact bytes do not match stored manifest");
			insertGateEvent(db, {
				chainActionId: chain.actionId,
				gate: "verify",
				outcome: "passed",
				actor,
				evidenceRef,
				manifestSha256: verified.manifestSha256,
			});
			return requireChain(db, chain.actionId);
		})
		.immediate();
}

export function authorizeDeploy(
	db: Database,
	ctx: WriteContext,
	input: {
		actionId: string;
		actor: string;
		evidenceRef: string;
	},
): DeployChainRecord {
	const actor = checkNonEmpty(input.actor, "authorizer actor", 128);
	const evidenceRef = checkEvidence(input.evidenceRef, "approval evidence");
	if (!actor.startsWith("human:") || actor.trim().length <= 6)
		throw new Error("Deploy authorization requires a human actor");
	return db
		.transaction(() => {
			writeGate(db, ctx);
			assertNotKilled(db, ctx.runId);
			const chain = requireChain(db, input.actionId);
			assertChainContext(chain, ctx);
			if (
				!chain.gates.some((g) => g.gate === "verify" && g.outcome === "passed")
			)
				throw new Error("Gate 2 (verify) required before authorize");
			if (chain.environment === "prod" && actor === chain.proposer)
				throw new Error("Production self-authorization is forbidden");
			assertEnvGrant(db, chain, ctx.nowMs ?? Date.now());
			recordVerdict(db, {
				runId: chain.runId,
				threadId: chain.threadId,
				actionId: chain.actionId,
				actor,
				decision: "allowed",
				evidenceRef,
			});
			insertGateEvent(db, {
				chainActionId: chain.actionId,
				gate: "authorize",
				outcome: "passed",
				actor,
				evidenceRef,
				manifestSha256: chain.manifestSha256,
			});
			return requireChain(db, chain.actionId);
		})
		.immediate();
}

export async function executeDeploy(
	db: Database,
	ctx: WriteContext,
	input: { actionId: string },
	adapter: DeployTargetAdapter,
	policy: RelayPolicy,
): Promise<DeployExecuteResult> {
	const chain = db
		.transaction(() => {
			writeGate(db, ctx);
			assertNotKilled(db, ctx.runId);
			const current = requireChain(db, input.actionId);
			assertChainContext(current, ctx);
			if (current.leaseEpoch !== ctx.epoch)
				throw new Error("Deploy lease does not match chain binding");
			const parentAction = getAction(db, {
				runId: current.runId,
				threadId: current.threadId,
				actionId: current.actionId,
			});
			if (
				!parentAction ||
				parentAction.outcome !== "pending" ||
				current.gates.some(
					(g) => g.gate === "confirm" || g.gate === "escalated",
				)
			)
				throw new Error("Deploy chain is terminal and cannot execute");
			if (
				current.reason === "rollback" &&
				incidentHasEscalation(db, current.actionId)
			)
				throw new Error(
					"Rollback incident is escalated (needs-human); execution refused",
				);
			// Target reservation: at most one active executing (unconfirmed, non-escalated) chain per (env, targetStore).
			const competing = db
				.query<{ actionId: string }, [string, string, string]>(
					`SELECT c.action_id AS actionId
           FROM deploy_chains c
           WHERE c.environment = ? AND c.target_store = ? AND c.action_id != ?
             AND (
               EXISTS (
                 SELECT 1 FROM deploy_gate_events e
                 WHERE e.chain_action_id = c.action_id AND e.gate = 'execute'
               )
               OR EXISTS (
                 SELECT 1 FROM outbox o
                 WHERE o.run_id = c.run_id
                   AND o.kind = 'fixture:deploy.step'
                   AND o.target LIKE 'fixture:deploy:' || c.environment || ':' || c.action_id || ':%'
               )
             )
             AND NOT EXISTS (
               SELECT 1 FROM deploy_gate_events e
               WHERE e.chain_action_id = c.action_id
                 AND e.gate IN ('confirm', 'escalated')
             )
           LIMIT 1`,
				)
				.get(current.environment, current.targetStore, current.actionId);
			if (competing)
				throw new Error(
					"Target store is reserved by another active deploy chain",
				);
			const authGate = current.gates.find(
				(g) => g.gate === "authorize" && g.outcome === "passed",
			);
			if (!authGate)
				throw new Error("Gate 3 (authorize) required before execute");
			assertEnvGrant(db, current, ctx.nowMs ?? Date.now());
			for (const step of deployStepsFor(current)) {
				const intentId = intentIdFor(current.actionId, step.stepId);
				const stepActionId = stepActionIdFor(current.actionId, step.stepId);
				const existing = getOutbox(db, intentId);
				if (
					existing?.attempts.some(
						(a) => a.state === "dispatched" || a.state === "unknown",
					)
				)
					throw new Error("Target reconciliation required before retry");
				if (!existing) {
					openAction(db, {
						runId: current.runId,
						threadId: current.threadId,
						actionId: stepActionId,
						action: "deploy-step",
						actor: `agent:${ctx.owner}`,
						tier: "standard",
						evidenceRef: `trace:link:${current.actionId}`,
					});
					recordVerdict(db, {
						runId: current.runId,
						threadId: current.threadId,
						actionId: stepActionId,
						actor: authGate.actor,
						decision: "allowed",
						evidenceRef: authGate.evidenceRef,
					});
					enqueueOutbox(db, ctx, {
						intentId,
						actionId: stepActionId,
						kind: DEPLOY_OUTBOX_KIND,
						target: stepTargetFor(current, step.stepId),
						payload: JSON.stringify({
							actionId: current.actionId,
							environment: current.environment,
							manifestSha256: current.manifestSha256,
							targetStore: current.targetStore,
							stepId: step.stepId,
							direction: step.direction,
						} satisfies DeployStepPayload),
						replay: "reconcile",
					});
				}
			}
			return current;
		})
		.immediate();

	const outbox: OutboxRecord[] = [];
	for (const step of deployStepsFor(chain)) {
		const intentId = intentIdFor(chain.actionId, step.stepId);
		const stepActionId = stepActionIdFor(chain.actionId, step.stepId);
		const target = stepTargetFor(chain, step.stepId);
		const pre = getOutbox(db, intentId);
		if (pre?.state === "applied") {
			finishStepIfPending(
				db,
				chain,
				step.stepId,
				`agent:${ctx.owner}`,
				pre.attempts.at(-1)?.evidenceRef ?? `trace:intent:${intentId}`,
			);
			outbox.push(pre);
			continue;
		}
		assertNotKilled(db, chain.runId);
		if (
			chain.reason === "rollback" &&
			incidentHasEscalation(db, chain.actionId)
		)
			throw new Error(
				"Rollback incident is escalated (needs-human); execution refused",
			);
		assertEnvGrant(db, chain, ctx.nowMs ?? Date.now());
		const batch = await relayBatch(
			db,
			ctx,
			policy,
			{
				synthetic: true,
				kind: DEPLOY_OUTBOX_KIND,
				target,
				replay: "reconcile",
				execute: async (intent, attemptId) => {
					const payload = parseStepPayload(intent, intentId, stepActionId);
					const res = await adapter.applyStep({
						environment: payload.environment,
						direction: payload.direction,
						stepId: payload.stepId,
						manifestSha256: payload.manifestSha256,
						targetStore: payload.targetStore,
						actionId: payload.actionId,
						intentId: intent.intentId,
						attemptId,
					});
					const receiptRef = checkEvidence(res.receiptRef, "target receipt");
					return { outcome: res.outcome, evidenceRef: receiptRef };
				},
			},
			1,
		);
		const updated = getOutbox(db, intentId) ?? batch.results[0]!;
		outbox.push(updated);
		if (updated.state !== "applied") {
			insertGateEvent(db, {
				chainActionId: chain.actionId,
				gate: "execute",
				outcome: "unknown",
				actor: `agent:${ctx.owner}`,
				evidenceRef: `trace:intent:${intentId}`,
				manifestSha256: chain.manifestSha256,
			});
			return { ok: false, state: "unknown", outbox };
		}
		finishStepIfPending(
			db,
			chain,
			step.stepId,
			`agent:${ctx.owner}`,
			updated.attempts.at(-1)?.evidenceRef ?? `trace:intent:${intentId}`,
		);
	}
	insertGateEvent(db, {
		chainActionId: chain.actionId,
		gate: "execute",
		outcome: "passed",
		actor: `agent:${ctx.owner}`,
		evidenceRef: `trace:deploy-steps:${outbox.length}`,
		manifestSha256: chain.manifestSha256,
	});
	return { ok: true, state: "applied", outbox };
}

export function reconcileDeploy(
	db: Database,
	ctx: WriteContext,
	input: {
		actionId: string;
		intentId: string;
		attemptId: string;
		outcome: "applied" | "unknown" | "not-applied";
		actor: string;
		evidenceRef: string;
	},
): OutboxRecord {
	const evidenceRef = checkEvidence(input.evidenceRef, "reconcile evidence");
	const chain = requireChain(db, input.actionId);
	assertChainContext(chain, ctx);
	const matchedStep = deployStepsFor(chain).find(
		(step) => intentIdFor(chain.actionId, step.stepId) === input.intentId,
	);
	const intent = getOutbox(db, input.intentId);
	if (
		!matchedStep ||
		!intent ||
		intent.actionId !== stepActionIdFor(chain.actionId, matchedStep.stepId)
	)
		throw new Error("Outbox intent does not belong to deploy chain");
	const reconciled = reconcileOutbox(db, {
		intentId: input.intentId,
		attemptId: input.attemptId,
		outcome: input.outcome,
		actor: input.actor,
		evidenceRef,
	});
	if (reconciled.state === "applied") {
		finishStepIfPending(
			db,
			chain,
			matchedStep.stepId,
			input.actor,
			evidenceRef,
		);
	}
	return reconciled;
}

export async function confirmDeploy(
	db: Database,
	ctx: WriteContext,
	input: {
		actionId: string;
		actor: string;
		evidenceRef: string;
	},
	adapter: Pick<DeployTargetAdapter, "inspect">,
): Promise<DeployConfirmResult> {
	const actor = checkNonEmpty(input.actor, "confirm actor", 128);
	const evidenceRef = checkEvidence(input.evidenceRef, "confirm evidence");
	const isStepSettled = (out: OutboxRecord | null): boolean =>
		out !== null &&
		(["applied", "cancelled"].includes(out.state) ||
			(out.attempts.length > 0 &&
				out.attempts.every((a) => a.state === "not-applied")));

	const chain = db
		.transaction(() => {
			const current = requireChain(db, input.actionId);
			assertChainContext(current, ctx);
			if (!getKillStatus(db, current.runId).blocked) writeGate(db, ctx);
			if (
				!current.gates.some(
					(g) => g.gate === "authorize" && g.outcome === "passed",
				)
			)
				throw new Error("Gate 3 (authorize) required before confirm");
			const steps = deployStepsFor(current);
			for (const step of steps) {
				const out = getOutbox(db, intentIdFor(current.actionId, step.stepId));
				if (!isStepSettled(out))
					throw new Error(
						"Deploy execution has not settled; finish or reconcile execute before confirm",
					);
			}
			return current;
		})
		.immediate();

	const observed = await adapter.inspect(chain.targetStore);
	const observedHash = observed.manifestSha256
		? assertPinnedArtifactHash(observed.manifestSha256)
		: null;

	return db
		.transaction(() => {
			const latest = requireChain(db, chain.actionId);
			const killed = getKillStatus(db, latest.runId).blocked;
			if (!killed) writeGate(db, ctx);
			const steps = deployStepsFor(latest);
			const allApplied = steps.every(
				(step) =>
					getOutbox(db, intentIdFor(latest.actionId, step.stepId))?.state ===
					"applied",
			);
			const ok =
				!killed &&
				observed.healthy === true &&
				allApplied &&
				observedHash === latest.manifestSha256;
			const recordedHash = observedHash ?? latest.manifestSha256;
			if (ok) {
				insertGateEvent(db, {
					chainActionId: latest.actionId,
					gate: "confirm",
					outcome: "passed",
					actor,
					evidenceRef,
					manifestSha256: observedHash,
				});
				recordFinish(db, {
					runId: latest.runId,
					threadId: latest.threadId,
					actionId: latest.actionId,
					actor,
					outcome: "completed",
					evidenceRef,
				});
				return {
					confirmed: true,
					rollbackOpened: false,
					escalated: false,
					defaultRollbackTarget: null,
					observedManifestSha256: observedHash,
					chain: requireChain(db, latest.actionId),
				};
			}
			// Settle any pending child step actions that were reconciled not-applied / cancelled.
			for (const step of steps) {
				const out = getOutbox(db, intentIdFor(latest.actionId, step.stepId));
				if (!out || out.state === "applied") continue;
				const stepActionId = stepActionIdFor(latest.actionId, step.stepId);
				if (
					getAction(db, {
						runId: latest.runId,
						threadId: latest.threadId,
						actionId: stepActionId,
					})?.outcome === "pending"
				) {
					recordFinish(db, {
						runId: latest.runId,
						threadId: latest.threadId,
						actionId: stepActionId,
						actor,
						outcome: "interrupted",
						evidenceRef,
					});
				}
			}
			insertGateEvent(db, {
				chainActionId: latest.actionId,
				gate: "confirm",
				outcome: "failed",
				actor,
				evidenceRef,
				manifestSha256: recordedHash,
			});
			recordFinish(db, {
				runId: latest.runId,
				threadId: latest.threadId,
				actionId: latest.actionId,
				actor,
				outcome: "failed",
				evidenceRef,
			});
			if (latest.reason === "rollback") {
				insertGateEvent(db, {
					chainActionId: latest.actionId,
					gate: "escalated",
					outcome: "needs-human",
					actor,
					evidenceRef: `trace:link:${latest.actionId}`,
					manifestSha256: latest.manifestSha256,
				});
				return {
					confirmed: false,
					rollbackOpened: false,
					escalated: true,
					defaultRollbackTarget: null,
					observedManifestSha256: observedHash,
					chain: requireChain(db, latest.actionId),
				};
			}
			insertGateEvent(db, {
				chainActionId: latest.actionId,
				gate: "rollback-opened",
				outcome: "recorded",
				actor,
				evidenceRef: `trace:link:${latest.actionId}`,
				manifestSha256: latest.manifestSha256,
			});
			return {
				confirmed: false,
				rollbackOpened: true,
				escalated: false,
				defaultRollbackTarget: deriveCurrentDeployHash(db, latest.environment),
				observedManifestSha256: observedHash,
				chain: requireChain(db, latest.actionId),
			};
		})
		.immediate();
}
