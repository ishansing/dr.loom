import { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync } from "node:fs";
import { isAbsolute, join, normalize } from "node:path";
import type {
	ActionClass,
	PolicyConfig,
	PolicyTier,
	TargetType,
} from "./policy.ts";
import {
	evaluatePolicy,
	matchPattern,
	RISK_BLOCK_AT,
	RISK_ESCALATE_AT,
	resolvePathTarget,
	scoreRisk,
} from "./policy.ts";

export type TransitionStatus =
	| "pending"
	| "running"
	| "committed"
	| "failed"
	| "interrupted";

export interface Transition {
	id: number;
	runId: string;
	phase: string;
	status: TransitionStatus;
	resumePoint: string;
	evidenceRef: string | null;
	createdAt: string;
}

export interface Lease {
	runId: string | null;
	workspace: string;
	owner: string;
	epoch: number;
	acquiredAt: string;
	expiresAt: number;
}

export interface WriteContext {
	runId: string;
	threadId: string;
	workspace: string;
	owner: string;
	epoch: number;
	nowMs?: number;
}

function checkScope(value: string): void {
	if (/\s/.test(checkedText(value, "scope key")))
		throw new Error("Invalid scope key");
}

function checkedTime(value: number): number {
	if (
		!Number.isSafeInteger(value) ||
		value < 0 ||
		value > 8_640_000_000_000_000
	)
		throw new Error("Invalid lease time");
	return value;
}

function checkEpoch(value: number): void {
	if (!Number.isSafeInteger(value) || value <= 0)
		throw new Error("Invalid lease epoch");
}

function readLease(db: Database, workspace: string): Lease | null {
	const row = db
		.query<
			Lease,
			[string]
		>(`SELECT workspace, owner, epoch, run_id AS runId, acquired_at AS acquiredAt,
    expires_at AS expiresAt FROM leases WHERE workspace = ?`)
		.get(workspace);
	if (row) {
		if (row.runId !== null) checkScope(row.runId);
		checkScope(row.owner);
		checkEpoch(row.epoch);
		checkedTime(row.expiresAt);
		if (
			typeof row.acquiredAt !== "string" ||
			!Number.isFinite(Date.parse(row.acquiredAt))
		)
			throw new Error("Invalid lease history");
	}
	return row;
}

export function isKilled(db: Database, runId: string): boolean {
	return (
		db
			.query<{ scope: string }, [string]>(
				"SELECT scope FROM kills WHERE scope = 'global' OR scope = ? LIMIT 1",
			)
			.get(`run:${runId}`) !== null
	);
}

function checkWriteContext(ctx: WriteContext): number {
	checkFields(ctx, [
		"runId",
		"threadId",
		"workspace",
		"owner",
		"epoch",
		"nowMs",
	]);
	checkScope(ctx.runId);
	checkScope(ctx.threadId);
	checkScope(ctx.owner);
	checkedText(ctx.workspace, "workspace", 4096);
	checkEpoch(ctx.epoch);
	return checkedTime(ctx.nowMs === undefined ? Date.now() : ctx.nowMs);
}

function checkLease(db: Database, ctx: WriteContext): void {
	if (!db.inTransaction)
		throw new Error("Write gate requires an active transaction");
	const now = checkWriteContext(ctx);
	const lease = readLease(db, ctx.workspace);
	if (
		!lease ||
		lease.owner !== ctx.owner ||
		lease.runId !== ctx.runId ||
		lease.epoch !== ctx.epoch ||
		lease.expiresAt <= now
	)
		throw new Error("Write gate denied: invalid or expired lease");
}

/** Trusted synchronous transaction check, not a transferable execution grant. */
export function writeGate(db: Database, ctx: WriteContext): void {
	if (!db.inTransaction)
		throw new Error("Write gate requires an active transaction");
	checkWriteContext(ctx);
	if (isKilled(db, ctx.runId)) throw new Error("Write gate denied: killed");
	checkLease(db, ctx);
}

export interface AuditEntry {
	id: number;
	runId: string;
	action: string;
	decision: "allowed" | "denied";
	outcome: "completed" | "failed" | "interrupted" | "pending";
	evidenceRef: string | null;
	createdAt: string;
}

export function openDb(path: string = ":memory:"): Database {
	const db = new Database(path, { create: true });
	try {
		prepareDb(db);
		return db;
	} catch (error) {
		db.close();
		throw error;
	}
}

export function openExistingDb(path: string, readonly = false): Database {
	const db = new Database(
		path,
		readonly ? { readonly: true } : { readwrite: true },
	);
	try {
		if (schemaKind(db) !== "current")
			throw new Error(
				"Store requires explicit host migration to current schema",
			);
		if (!readonly) prepareDb(db);
		return db;
	} catch (error) {
		db.close();
		throw error;
	}
}

const legacySql = `
    CREATE TABLE IF NOT EXISTS transitions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      phase TEXT NOT NULL,
      status TEXT NOT NULL,
      resume_point TEXT NOT NULL,
      evidence_ref TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE INDEX IF NOT EXISTS idx_transitions_run
      ON transitions (run_id, id);
    CREATE TABLE IF NOT EXISTS leases (
      workspace TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      epoch INTEGER NOT NULL,
      acquired_at TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      action TEXT NOT NULL,
      decision TEXT NOT NULL,
      outcome TEXT NOT NULL,
      evidence_ref TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
  `;

const migrationSql = `
      ALTER TABLE transitions ADD COLUMN thread_id TEXT;
      ALTER TABLE audit ADD COLUMN thread_id TEXT;
      ALTER TABLE audit ADD COLUMN action_id TEXT;
      ALTER TABLE audit ADD COLUMN actor TEXT;
      ALTER TABLE audit ADD COLUMN tier TEXT;
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
      CREATE TABLE kills (
        scope TEXT PRIMARY KEY NOT NULL CHECK (length(trim(scope)) > 0),
        engaged_at TEXT NOT NULL,
        actor TEXT NOT NULL CHECK (length(trim(actor)) > 0),
        reason TEXT NOT NULL
      );
      CREATE TABLE budgets (
        run_id TEXT NOT NULL CHECK (length(trim(run_id)) > 0),
        kind TEXT NOT NULL CHECK (kind IN ('time-ms','retries','cost-tokens','cost-minor-units','threads','tool-calls')),
        used INTEGER NOT NULL CHECK (typeof(used) = 'integer' AND used BETWEEN 0 AND 9007199254740991),
        "limit" INTEGER CHECK ("limit" IS NULL OR (typeof("limit") = 'integer' AND "limit" BETWEEN 0 AND 9007199254740991)),
        updated_at TEXT NOT NULL,
        PRIMARY KEY (run_id, kind)
      );
      CREATE TABLE usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL CHECK (length(trim(run_id)) > 0),
        thread_id TEXT NOT NULL CHECK (length(trim(thread_id)) > 0),
        kind TEXT NOT NULL CHECK (kind IN ('time-ms','retries','cost-tokens','cost-minor-units','threads','tool-calls')),
        amount INTEGER NOT NULL CHECK (typeof(amount) = 'integer' AND amount BETWEEN 0 AND 9007199254740991),
        evidence_ref TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE TABLE grants (
        grant_id TEXT PRIMARY KEY NOT NULL CHECK (length(trim(grant_id)) > 0),
        run_id TEXT NOT NULL CHECK (length(trim(run_id)) > 0),
        thread_id TEXT NOT NULL CHECK (length(trim(thread_id)) > 0),
        tool TEXT NOT NULL CHECK (length(trim(tool)) > 0),
        pattern TEXT NOT NULL CHECK (length(trim(pattern)) > 0),
        expires_at INTEGER NOT NULL CHECK (typeof(expires_at) = 'integer' AND expires_at BETWEEN 0 AND 9007199254740991)
      );
      CREATE INDEX idx_transitions_thread ON transitions (run_id, thread_id, id);
      CREATE INDEX idx_audit_action ON audit (run_id, thread_id, action_id, id);
      CREATE INDEX idx_usage_thread ON usage (run_id, thread_id, id);
      CREATE VIEW latest_transition AS
        SELECT t.* FROM transitions t
        WHERE length(trim(t.thread_id)) > 0 AND t.id = (
          SELECT max(id) FROM transitions
          WHERE run_id = t.run_id AND thread_id = t.thread_id
        );
      CREATE VIEW latest_audit AS
        SELECT a.* FROM audit a
        WHERE length(trim(a.thread_id)) > 0 AND length(trim(a.action_id)) > 0
          AND length(trim(a.actor)) > 0 AND a.tier IN ('standard','high-risk','critical')
          AND a.id = (
            SELECT max(id) FROM audit
            WHERE run_id = a.run_id AND thread_id = a.thread_id AND action_id = a.action_id
          );
      CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit BEGIN
        SELECT RAISE(ABORT, 'audit is append-only');
      END;
      CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit BEGIN
        SELECT RAISE(ABORT, 'audit is append-only');
      END;
      CREATE TRIGGER audit_no_replace BEFORE INSERT ON audit
      WHEN NEW.id != -1 AND EXISTS (SELECT 1 FROM audit WHERE id = NEW.id) BEGIN
        SELECT RAISE(ABORT, 'audit is append-only');
      END;
      CREATE TRIGGER usage_no_update BEFORE UPDATE ON usage BEGIN
        SELECT RAISE(ABORT, 'usage is append-only');
      END;
      CREATE TRIGGER usage_no_delete BEFORE DELETE ON usage BEGIN
        SELECT RAISE(ABORT, 'usage is append-only');
      END;
      CREATE TRIGGER usage_no_replace BEFORE INSERT ON usage
      WHEN NEW.id != -1 AND EXISTS (SELECT 1 FROM usage WHERE id = NEW.id) BEGIN
        SELECT RAISE(ABORT, 'usage is append-only');
      END;
`;

const outboxSql = `
  CREATE TABLE outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    intent_id TEXT NOT NULL UNIQUE,
    run_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    workspace TEXT NOT NULL,
    action_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    target TEXT NOT NULL,
    payload TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    replay TEXT NOT NULL CHECK (replay IN ('idempotent','reconcile')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE (run_id, action_id)
  );
  CREATE TABLE outbox_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    intent_id TEXT NOT NULL REFERENCES outbox(intent_id),
    attempt_id TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('dispatched','applied','unknown','not-applied')),
    owner TEXT NOT NULL,
    epoch INTEGER NOT NULL,
    actor TEXT NOT NULL,
    evidence_ref TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX idx_outbox_scope ON outbox(run_id, thread_id, workspace, id);
  CREATE INDEX idx_outbox_events ON outbox_events(intent_id, id);
  CREATE TABLE relay_cursors (
    run_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    workspace TEXT NOT NULL,
    last_id INTEGER NOT NULL REFERENCES outbox(id),
    PRIMARY KEY (run_id, thread_id, workspace)
  );
  ${["outbox", "outbox_events"]
		.map(
			(table) => `
    CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN
      SELECT RAISE(ABORT, 'outbox is append-only');
    END;
    CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN
      SELECT RAISE(ABORT, 'outbox is append-only');
    END;
    CREATE TRIGGER ${table}_no_replace BEFORE INSERT ON ${table}
    WHEN NEW.id != -1 AND EXISTS (SELECT 1 FROM ${table} WHERE id = NEW.id) BEGIN
      SELECT RAISE(ABORT, 'outbox is append-only');
    END;
  `,
		)
		.join("")}
`;

const killSql = `
  CREATE TABLE kill_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tier TEXT NOT NULL DEFAULT 'critical' CHECK (tier = 'critical'),
    operation_id TEXT NOT NULL,
    scope TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('engage','reset')),
    stage TEXT NOT NULL CHECK (stage IN ('requested','allowed','completed')),
    actor TEXT NOT NULL,
    reason TEXT NOT NULL,
    evidence_ref TEXT NOT NULL,
    cleanup_ref TEXT,
    previous_latch TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE (operation_id, stage)
  );
  ALTER TABLE leases ADD COLUMN run_id TEXT;
  ALTER TABLE kills ADD COLUMN event_id INTEGER REFERENCES kill_events(id);
  CREATE TABLE kill_denials (
    audit_id INTEGER PRIMARY KEY REFERENCES audit(id),
    kill_event_id INTEGER NOT NULL REFERENCES kill_events(id)
  );
  ${["kill_events", "kill_denials"]
		.map(
			(table) => `
    CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN
      SELECT RAISE(ABORT, 'kill history is append-only');
    END;
    CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN
      SELECT RAISE(ABORT, 'kill history is append-only');
    END;
  `,
		)
		.join("")}
  CREATE TRIGGER kill_events_no_replace BEFORE INSERT ON kill_events
  WHEN NEW.id != -1 AND EXISTS (SELECT 1 FROM kill_events WHERE id = NEW.id) BEGIN
    SELECT RAISE(ABORT, 'kill history is append-only');
  END;
  CREATE TRIGGER kill_denials_no_replace BEFORE INSERT ON kill_denials
  WHEN EXISTS (SELECT 1 FROM kill_denials WHERE audit_id = NEW.audit_id) BEGIN
    SELECT RAISE(ABORT, 'kill history is append-only');
  END;
`;

const runsSql = `
  CREATE TABLE runs (
    run_id TEXT PRIMARY KEY NOT NULL CHECK (length(trim(run_id)) > 0),
    runbook TEXT NOT NULL CHECK (length(trim(runbook)) > 0),
    goal TEXT NOT NULL CHECK (length(trim(goal)) > 0),
    scale TEXT NOT NULL CHECK (scale IN ('small','standard','greenfield','e2e')),
    framework_commit TEXT NOT NULL CHECK (length(framework_commit) = 40),
    framework_version TEXT NOT NULL CHECK (length(trim(framework_version)) > 0),
    framework_lock_sha256 TEXT NOT NULL CHECK (length(framework_lock_sha256) = 64),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE transition_evidence (
    transition_id INTEGER NOT NULL REFERENCES transitions(id),
    position INTEGER NOT NULL CHECK (position >= 0),
    evidence_ref TEXT NOT NULL CHECK (length(trim(evidence_ref)) > 0),
    PRIMARY KEY (transition_id, position),
    UNIQUE (transition_id, evidence_ref)
  );
  ${["runs", "transition_evidence"]
		.map(
			(table) => `
    CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN
      SELECT RAISE(ABORT, 'run history is append-only');
    END;
    CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN
      SELECT RAISE(ABORT, 'run history is append-only');
    END;
  `,
		)
		.join("")}
  CREATE TRIGGER runs_no_replace BEFORE INSERT ON runs
  WHEN EXISTS (SELECT 1 FROM runs WHERE run_id = NEW.run_id) BEGIN
    SELECT RAISE(ABORT, 'run history is append-only');
  END;
  CREATE TRIGGER transition_evidence_no_replace BEFORE INSERT ON transition_evidence
  WHEN EXISTS (SELECT 1 FROM transition_evidence WHERE transition_id = NEW.transition_id
    AND (position = NEW.position OR evidence_ref = NEW.evidence_ref)) BEGIN
    SELECT RAISE(ABORT, 'run history is append-only');
  END;
`;

const domainsSql = `
  CREATE TABLE domains (
    domain_id TEXT PRIMARY KEY NOT NULL CHECK (length(domain_id) = 36),
    run_id TEXT NOT NULL REFERENCES runs(run_id),
    thread_id TEXT NOT NULL,
    workspace TEXT NOT NULL,
    owner TEXT NOT NULL,
    epoch INTEGER NOT NULL CHECK (typeof(epoch) = 'integer' AND epoch BETWEEN 1 AND 9007199254740991),
    profile_version INTEGER NOT NULL CHECK (profile_version = 1),
    policy_action_id TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    config TEXT NOT NULL CHECK (length(CAST(config AS BLOB)) BETWEEN 1 AND 16384),
    config_hash TEXT NOT NULL CHECK (length(config_hash) = 64),
    deadline_ms INTEGER NOT NULL CHECK (typeof(deadline_ms) = 'integer' AND deadline_ms BETWEEN 0 AND 8640000000000000),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE domain_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    domain_id TEXT NOT NULL REFERENCES domains(domain_id),
    kind TEXT NOT NULL CHECK (kind IN ('admitted','created','started','stop-requested','quiescent','unknown','not-created')),
    container_id TEXT,
    evidence_ref TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    CHECK ((kind = 'created' AND container_id IS NOT NULL AND length(container_id) = 64) OR (kind != 'created' AND container_id IS NULL)),
    UNIQUE (domain_id, kind, evidence_ref)
  );
  CREATE INDEX idx_domains_workspace ON domains(workspace, domain_id);
  CREATE INDEX idx_domain_events ON domain_events(domain_id, id);
  CREATE UNIQUE INDEX idx_domain_binding ON domain_events(domain_id) WHERE kind = 'created';
  CREATE UNIQUE INDEX idx_domain_container ON domain_events(container_id) WHERE kind = 'created';
  ${["domains", "domain_events"]
		.map(
			(table) => `
    CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN
      SELECT RAISE(ABORT, 'domain history is append-only');
    END;
    CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN
      SELECT RAISE(ABORT, 'domain history is append-only');
    END;
  `,
		)
		.join("")}
  CREATE TRIGGER domains_no_replace BEFORE INSERT ON domains
  WHEN EXISTS (SELECT 1 FROM domains WHERE domain_id = NEW.domain_id) BEGIN
    SELECT RAISE(ABORT, 'domain history is append-only');
  END;
  CREATE TRIGGER domain_events_no_replace BEFORE INSERT ON domain_events
  WHEN NEW.id != -1 AND EXISTS (SELECT 1 FROM domain_events WHERE id = NEW.id) BEGIN
    SELECT RAISE(ABORT, 'domain history is append-only');
  END;
`;

const domainsV2Sql = `
  CREATE TABLE domains_new (
    domain_id TEXT PRIMARY KEY NOT NULL CHECK (length(domain_id) = 36),
    run_id TEXT NOT NULL REFERENCES runs(run_id),
    thread_id TEXT NOT NULL,
    workspace TEXT NOT NULL,
    owner TEXT NOT NULL,
    epoch INTEGER NOT NULL CHECK (typeof(epoch) = 'integer' AND epoch BETWEEN 1 AND 9007199254740991),
    profile_version INTEGER NOT NULL CHECK (profile_version IN (1, 2)),
    backend TEXT,
    artifact_digest TEXT,
    cgroup_leaf TEXT,
    policy_action_id TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    config TEXT NOT NULL CHECK (length(CAST(config AS BLOB)) BETWEEN 1 AND 16384),
    config_hash TEXT NOT NULL CHECK (length(config_hash) = 64),
    deadline_ms INTEGER NOT NULL CHECK (typeof(deadline_ms) = 'integer' AND deadline_ms BETWEEN 0 AND 8640000000000000),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    CHECK ((profile_version = 1 AND backend IS NULL AND artifact_digest IS NULL AND cgroup_leaf IS NULL) OR (profile_version = 2 AND backend = 'crun' AND artifact_digest IS NOT NULL AND length(artifact_digest) = 71 AND cgroup_leaf IS NOT NULL AND length(cgroup_leaf) BETWEEN 1 AND 128))
  );
  INSERT INTO domains_new (domain_id,run_id,thread_id,workspace,owner,epoch,profile_version,backend,artifact_digest,cgroup_leaf,policy_action_id,endpoint,config,config_hash,deadline_ms,created_at)
    SELECT domain_id,run_id,thread_id,workspace,owner,epoch,profile_version,NULL,NULL,NULL,policy_action_id,endpoint,config,config_hash,deadline_ms,created_at FROM domains;
  DROP TABLE domains;
  ALTER TABLE domains_new RENAME TO domains;
  CREATE INDEX idx_domains_workspace ON domains(workspace, domain_id);
  CREATE TRIGGER domains_no_update BEFORE UPDATE ON domains BEGIN
    SELECT RAISE(ABORT, 'domain history is append-only');
  END;
  CREATE TRIGGER domains_no_delete BEFORE DELETE ON domains BEGIN
    SELECT RAISE(ABORT, 'domain history is append-only');
  END;
  CREATE TRIGGER domains_no_replace BEFORE INSERT ON domains
  WHEN EXISTS (SELECT 1 FROM domains WHERE domain_id = NEW.domain_id) BEGIN
    SELECT RAISE(ABORT, 'domain history is append-only');
  END;
`;

const memorySql = `
  CREATE TABLE memory_records (
    record_id TEXT PRIMARY KEY NOT NULL CHECK (length(trim(record_id)) > 0),
    run_id TEXT NOT NULL REFERENCES runs(run_id),
    thread_id TEXT NOT NULL,
    scope_type TEXT NOT NULL CHECK (scope_type IN ('thread', 'run', 'org')),
    scope_id TEXT NOT NULL,
    classification TEXT NOT NULL CHECK (classification IN ('fact', 'instruction-bearing')),
    instruction_bearing INTEGER NOT NULL CHECK (instruction_bearing IN (0, 1)),
    body TEXT NOT NULL,
    body_hash TEXT NOT NULL CHECK (length(body_hash) = 64),
    provenance_evidence_ref TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE memory_transitions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id TEXT NOT NULL REFERENCES memory_records(record_id),
    kind TEXT NOT NULL CHECK (kind IN ('created', 'approved', 'quarantined', 'promoted-back', 'de-flagged')),
    actor TEXT NOT NULL,
    evidence_ref TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE memory_read_receipts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id TEXT NOT NULL REFERENCES memory_records(record_id),
    reader_run_id TEXT NOT NULL,
    reader_thread_id TEXT NOT NULL,
    evidence_ref TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE memory_denials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    scope_key TEXT NOT NULL,
    pattern_class TEXT NOT NULL,
    evidence_ref TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX idx_memory_scope ON memory_records(scope_type, scope_id, record_id);
  CREATE INDEX idx_memory_transitions ON memory_transitions(record_id, id);
  CREATE INDEX idx_memory_receipts ON memory_read_receipts(record_id, id);
  ${[
		"memory_records",
		"memory_transitions",
		"memory_read_receipts",
		"memory_denials",
	]
		.map(
			(table) => `
    CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN
      SELECT RAISE(ABORT, 'memory history is append-only');
    END;
    CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN
      SELECT RAISE(ABORT, 'memory history is append-only');
    END;
  `,
		)
		.join("")}
`;

const tasksSql = `
  CREATE TABLE tasks (
    task_id TEXT PRIMARY KEY NOT NULL CHECK (length(trim(task_id)) > 0),
    run_id TEXT NOT NULL REFERENCES runs(run_id),
    thread_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE task_dependencies (
    task_id TEXT NOT NULL REFERENCES tasks(task_id),
    depends_on_task_id TEXT NOT NULL REFERENCES tasks(task_id),
    PRIMARY KEY (task_id, depends_on_task_id),
    CHECK (task_id != depends_on_task_id)
  );
  CREATE TABLE task_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT NOT NULL REFERENCES tasks(task_id),
    kind TEXT NOT NULL CHECK (kind IN ('created', 'completed')),
    actor TEXT NOT NULL,
    evidence_ref TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX idx_tasks_run ON tasks(run_id, task_id);
  CREATE INDEX idx_task_events_task ON task_events(task_id, id);
  ${["tasks", "task_dependencies", "task_events"]
		.map(
			(table) => `
    CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN
      SELECT RAISE(ABORT, 'task history is append-only');
    END;
    CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN
      SELECT RAISE(ABORT, 'task history is append-only');
    END;
  `,
		)
		.join("")}
`;

const rolesSql = `
  ALTER TABLE tasks ADD COLUMN role TEXT NOT NULL DEFAULT 'worker'
    CHECK (role IN ('planner', 'developer', 'reviewer', 'worker'));
  CREATE TABLE task_claims (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT NOT NULL REFERENCES tasks(task_id),
    actor TEXT NOT NULL,
    evidence_ref TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX idx_task_claims_task ON task_claims(task_id, id);
  CREATE TRIGGER task_claims_no_update BEFORE UPDATE ON task_claims BEGIN
    SELECT RAISE(ABORT, 'task history is append-only');
  END;
  CREATE TRIGGER task_claims_no_delete BEFORE DELETE ON task_claims BEGIN
    SELECT RAISE(ABORT, 'task history is append-only');
  END;
`;

const deadlinesSql = `
  ALTER TABLE tasks ADD COLUMN deadline_ms INTEGER
    CHECK (deadline_ms IS NULL OR (typeof(deadline_ms) = 'integer' AND deadline_ms >= 0));
`;

const cancellationsSql = `
  CREATE TABLE outbox_cancellations (
    intent_id TEXT PRIMARY KEY REFERENCES outbox(intent_id),
    actor TEXT NOT NULL,
    evidence_ref TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TRIGGER outbox_cancellations_no_update BEFORE UPDATE ON outbox_cancellations BEGIN
    SELECT RAISE(ABORT, 'outbox is append-only');
  END;
  CREATE TRIGGER outbox_cancellations_no_delete BEFORE DELETE ON outbox_cancellations BEGIN
    SELECT RAISE(ABORT, 'outbox is append-only');
  END;
`;

const reconciliationsSql = `
  CREATE TABLE domain_reconciliations (
    domain_id TEXT PRIMARY KEY NOT NULL REFERENCES domains(domain_id),
    started_event_id INTEGER NOT NULL REFERENCES domain_events(id),
    recovery_event_id INTEGER NOT NULL REFERENCES domain_events(id),
    dev TEXT NOT NULL CHECK (length(dev) BETWEEN 1 AND 32 AND dev NOT GLOB '*[^0-9]*'),
    ino TEXT NOT NULL CHECK (length(ino) BETWEEN 1 AND 32 AND ino NOT GLOB '*[^0-9]*'),
    actor TEXT NOT NULL CHECK (actor LIKE 'human:%' AND length(trim(actor)) > 6),
    evidence_ref TEXT NOT NULL,
    successor_epoch INTEGER NOT NULL CHECK (typeof(successor_epoch) = 'integer' AND successor_epoch BETWEEN 2 AND 9007199254740991),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TRIGGER domain_reconciliations_no_update BEFORE UPDATE ON domain_reconciliations BEGIN
    SELECT RAISE(ABORT, 'domain history is append-only');
  END;
  CREATE TRIGGER domain_reconciliations_no_delete BEFORE DELETE ON domain_reconciliations BEGIN
    SELECT RAISE(ABORT, 'domain history is append-only');
  END;
  CREATE TRIGGER domain_reconciliations_no_replace BEFORE INSERT ON domain_reconciliations
  WHEN EXISTS (SELECT 1 FROM domain_reconciliations WHERE domain_id = NEW.domain_id) BEGIN
    SELECT RAISE(ABORT, 'domain history is append-only');
  END;
`;

const deploySql = `
  CREATE TABLE deploy_artifacts (
    manifest_sha256 TEXT PRIMARY KEY NOT NULL CHECK (length(manifest_sha256) = 64 AND manifest_sha256 NOT GLOB '*[^a-f0-9]*'),
    files_json TEXT NOT NULL,
    total_bytes INTEGER NOT NULL CHECK (typeof(total_bytes) = 'integer' AND total_bytes >= 1),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TRIGGER deploy_artifacts_no_update BEFORE UPDATE ON deploy_artifacts BEGIN
    SELECT RAISE(ABORT, 'deploy history is append-only');
  END;
  CREATE TRIGGER deploy_artifacts_no_delete BEFORE DELETE ON deploy_artifacts BEGIN
    SELECT RAISE(ABORT, 'deploy history is append-only');
  END;
  CREATE TRIGGER deploy_artifacts_no_replace BEFORE INSERT ON deploy_artifacts
  WHEN EXISTS (SELECT 1 FROM deploy_artifacts WHERE manifest_sha256 = NEW.manifest_sha256) BEGIN
    SELECT RAISE(ABORT, 'deploy history is append-only');
  END;

  CREATE TABLE deploy_chains (
    action_id TEXT PRIMARY KEY NOT NULL,
    run_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    environment TEXT NOT NULL CHECK (environment IN ('staging', 'prod')),
    manifest_sha256 TEXT NOT NULL REFERENCES deploy_artifacts(manifest_sha256),
    reason TEXT NOT NULL CHECK (reason IN ('deploy', 'promote', 'rollback')),
    linked_action_id TEXT REFERENCES deploy_chains(action_id),
    target_store TEXT NOT NULL,
    lease_workspace TEXT NOT NULL,
    lease_epoch INTEGER NOT NULL CHECK (typeof(lease_epoch) = 'integer' AND lease_epoch >= 1),
    migration_json TEXT,
    why TEXT NOT NULL,
    proposer TEXT NOT NULL CHECK (length(trim(proposer)) > 0),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    CHECK (
      reason = 'deploy'
      OR (reason IN ('promote', 'rollback') AND linked_action_id IS NOT NULL)
    )
  );
  CREATE TRIGGER deploy_chains_no_update BEFORE UPDATE ON deploy_chains BEGIN
    SELECT RAISE(ABORT, 'deploy history is append-only');
  END;
  CREATE TRIGGER deploy_chains_no_delete BEFORE DELETE ON deploy_chains BEGIN
    SELECT RAISE(ABORT, 'deploy history is append-only');
  END;
  CREATE TRIGGER deploy_chains_no_replace BEFORE INSERT ON deploy_chains
  WHEN EXISTS (SELECT 1 FROM deploy_chains WHERE action_id = NEW.action_id) BEGIN
    SELECT RAISE(ABORT, 'deploy history is append-only');
  END;

  CREATE TABLE deploy_gate_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chain_action_id TEXT NOT NULL REFERENCES deploy_chains(action_id),
    gate TEXT NOT NULL CHECK (gate IN ('propose', 'verify', 'authorize', 'execute', 'confirm', 'rollback-opened', 'escalated')),
    outcome TEXT NOT NULL CHECK (outcome IN ('recorded', 'passed', 'failed', 'unknown', 'needs-human')),
    actor TEXT NOT NULL CHECK (length(trim(actor)) > 0),
    evidence_ref TEXT NOT NULL,
    manifest_sha256 TEXT NOT NULL CHECK (length(manifest_sha256) = 64 AND manifest_sha256 NOT GLOB '*[^a-f0-9]*'),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE UNIQUE INDEX deploy_gate_single_shot
    ON deploy_gate_events(chain_action_id, gate)
    WHERE gate IN ('propose', 'verify', 'authorize', 'confirm', 'rollback-opened', 'escalated');
  CREATE TRIGGER deploy_gate_events_no_update BEFORE UPDATE ON deploy_gate_events BEGIN
    SELECT RAISE(ABORT, 'deploy history is append-only');
  END;
  CREATE TRIGGER deploy_gate_events_no_delete BEFORE DELETE ON deploy_gate_events BEGIN
    SELECT RAISE(ABORT, 'deploy history is append-only');
  END;
`;

function schemaSignature(db: Database): string {
	return JSON.stringify(
		db
			.query<{ type: string; name: string; tbl_name: string; sql: string }, []>(
				"SELECT type, name, tbl_name, sql FROM main.sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY type, name",
			)
			.all()
			.map((row) => ({
				...row,
				sql: row.sql
					.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|\s+/g, (part) =>
						/^\s/.test(part) ? " " : part,
					)
					.trim(),
			})),
	);
}

const supportedSchemas = (() => {
	const db = new Database(":memory:");
	try {
		const empty = schemaSignature(db);
		db.exec(legacySql);
		const legacy = schemaSignature(db);
		db.exec(migrationSql);
		const v2 = schemaSignature(db);
		db.exec(outboxSql);
		const v3 = schemaSignature(db);
		db.exec(killSql);
		const v4 = schemaSignature(db);
		db.exec(runsSql);
		const v5 = schemaSignature(db);
		db.exec(domainsSql);
		const v6 = schemaSignature(db);
		db.exec(domainsV2Sql);
		const v7 = schemaSignature(db);
		db.exec(memorySql);
		const v8 = schemaSignature(db);
		db.exec(tasksSql);
		const v9 = schemaSignature(db);
		db.exec(rolesSql);
		const v10 = schemaSignature(db);
		db.exec(deadlinesSql);
		const v11 = schemaSignature(db);
		db.exec(cancellationsSql);
		const v12 = schemaSignature(db);
		db.exec(reconciliationsSql);
		const v13 = schemaSignature(db);
		db.exec(deploySql);
		return {
			empty,
			legacy,
			v2,
			v3,
			v4,
			v5,
			v6,
			v7,
			v8,
			v9,
			v10,
			v11,
			v12,
			v13,
			current: schemaSignature(db),
		};
	} finally {
		db.close();
	}
})();

function schemaKind(
	db: Database,
):
	| "empty"
	| "legacy"
	| "v2"
	| "v3"
	| "v4"
	| "v5"
	| "v6"
	| "v7"
	| "v8"
	| "v9"
	| "v10"
	| "v11"
	| "v12"
	| "v13"
	| "current" {
	const version = db
		.query<{ user_version: number }, []>("PRAGMA user_version")
		.get()?.user_version;
	const signature = schemaSignature(db);
	if (version === 0 && signature === supportedSchemas.empty) return "empty";
	if (version === 0 && signature === supportedSchemas.legacy) return "legacy";
	if (
		(version === 2 && signature === supportedSchemas.v2) ||
		(version === 3 && signature === supportedSchemas.v3) ||
		(version === 4 && signature === supportedSchemas.v4) ||
		(version === 5 && signature === supportedSchemas.v5) ||
		(version === 6 && signature === supportedSchemas.v6) ||
		(version === 7 && signature === supportedSchemas.v7) ||
		(version === 8 && signature === supportedSchemas.v8) ||
		(version === 9 && signature === supportedSchemas.v9) ||
		(version === 10 && signature === supportedSchemas.v10) ||
		(version === 11 && signature === supportedSchemas.v11) ||
		(version === 12 && signature === supportedSchemas.v12) ||
		(version === 13 && signature === supportedSchemas.v13) ||
		(version === 14 && signature === supportedSchemas.current)
	) {
		const rows = db
			.query<{ version: number; applied_at: string }, []>(
				"SELECT version, applied_at FROM schema_migrations ORDER BY version",
			)
			.all();
		if (
			rows.length === version - 1 &&
			rows.every(
				(row, index) =>
					row.version === index + 2 &&
					typeof row.applied_at === "string" &&
					row.applied_at.trim(),
			)
		)
			return version === 2
				? "v2"
				: version === 3
					? "v3"
					: version === 4
						? "v4"
						: version === 5
							? "v5"
							: version === 6
								? "v6"
								: version === 7
									? "v7"
									: version === 8
										? "v8"
										: version === 9
											? "v9"
											: version === 10
												? "v10"
												: version === 11
													? "v11"
													: version === 12
														? "v12"
														: version === 13
															? "v13"
															: "current";
	}
	throw new Error("Unsupported Loom schema; database left unchanged");
}

function prepareDb(db: Database): void {
	if (db.inTransaction)
		throw new Error("Initialize Loom outside a transaction");
	schemaKind(db);
	const main = db
		.query<{ name: string; file: string }, []>("PRAGMA database_list")
		.all()
		.find((row) => row.name === "main");
	db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA foreign_keys = ON;
    PRAGMA recursive_triggers = ON;
  `);
	if (
		db.query<{ journal_mode: string }, []>("PRAGMA journal_mode").get()
			?.journal_mode !== (main?.file ? "wal" : "memory") ||
		db.query<{ synchronous: number }, []>("PRAGMA synchronous").get()
			?.synchronous !== 2 ||
		db.query<{ foreign_keys: number }, []>("PRAGMA foreign_keys").get()
			?.foreign_keys !== 1 ||
		db
			.query<{ recursive_triggers: number }, []>("PRAGMA recursive_triggers")
			.get()?.recursive_triggers !== 1
	) {
		throw new Error("SQLite durability requirements not met");
	}
}

export function initSchema(db: Database): void {
	prepareDb(db);
	// The v7 domains table rebuild drops a table referenced by domain_events;
	// foreign keys must be off during the rebuild and checked before commit.
	db.exec("PRAGMA foreign_keys = OFF");
	try {
		db.transaction(() => {
			const kind = schemaKind(db);
			if (kind === "current") return;
			if (kind === "empty") db.exec(legacySql);
			if (kind === "empty" || kind === "legacy") {
				db.exec(migrationSql);
				db.exec(`INSERT INTO schema_migrations (version, applied_at)
        VALUES (2, strftime('%Y-%m-%dT%H:%M:%fZ','now'));`);
			}
			if (["empty", "legacy", "v2"].includes(kind)) {
				db.exec(outboxSql);
				db.exec(`INSERT INTO schema_migrations (version, applied_at)
        VALUES (3, strftime('%Y-%m-%dT%H:%M:%fZ','now'));`);
			}
			if (["empty", "legacy", "v2", "v3"].includes(kind)) {
				db.exec(killSql);
				db.exec(`INSERT INTO schema_migrations (version, applied_at)
        VALUES (4, strftime('%Y-%m-%dT%H:%M:%fZ','now'));`);
			}
			if (["empty", "legacy", "v2", "v3", "v4"].includes(kind)) {
				db.exec(runsSql);
				db.exec(
					`INSERT INTO schema_migrations (version, applied_at) VALUES (5, strftime('%Y-%m-%dT%H:%M:%fZ','now'));`,
				);
			}
			if (
				!["v6", "v7", "v8", "v9", "v10", "v11", "v12", "v13"].includes(kind)
			) {
				db.exec(domainsSql);
				db.exec(`INSERT INTO schema_migrations (version, applied_at)
        VALUES (6, strftime('%Y-%m-%dT%H:%M:%fZ','now'));`);
			}
			if (!["v7", "v8", "v9", "v10", "v11", "v12", "v13"].includes(kind)) {
				db.exec(domainsV2Sql);
				db.exec(`
      INSERT INTO schema_migrations (version, applied_at)
      VALUES (7, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
    `);
			}
			if (!["v8", "v9", "v10", "v11", "v12", "v13"].includes(kind)) {
				db.exec(memorySql);
				db.exec(`
      INSERT INTO schema_migrations (version, applied_at)
      VALUES (8, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
    `);
			}
			if (!["v9", "v10", "v11", "v12", "v13"].includes(kind)) {
				db.exec(tasksSql);
				db.exec(`
      INSERT INTO schema_migrations (version, applied_at)
      VALUES (9, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
    `);
			}
			if (!["v10", "v11", "v12", "v13"].includes(kind)) {
				db.exec(rolesSql);
				db.exec(`
      INSERT INTO schema_migrations (version, applied_at)
      VALUES (10, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
    `);
			}
			if (!["v11", "v12", "v13"].includes(kind)) {
				db.exec(deadlinesSql);
				db.exec(`
      INSERT INTO schema_migrations (version, applied_at)
      VALUES (11, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
      PRAGMA user_version = 11;
    `);
			}
			if (!["v12", "v13"].includes(kind)) {
				db.exec(cancellationsSql);
				db.exec(`
      INSERT INTO schema_migrations (version, applied_at)
      VALUES (12, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
      PRAGMA user_version = 12;
    `);
			}
			if (kind !== "v13") {
				db.exec(reconciliationsSql);
				db.exec(`
      INSERT INTO schema_migrations (version, applied_at)
      VALUES (13, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
      PRAGMA user_version = 13;
    `);
			}
			db.exec(deploySql);
			db.exec(`
      INSERT INTO schema_migrations (version, applied_at)
      VALUES (14, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
      PRAGMA user_version = 14;
    `);
			const violations = db.query("PRAGMA foreign_key_check").all();
			if (violations.length > 0)
				throw new Error("Migration foreign key check failed");
		}).immediate();
	} finally {
		db.exec("PRAGMA foreign_keys = ON");
	}
}

/** Trusted legacy fixtures/migrations only; never use for native admission. */
export function recordTransitionForMigration(
	db: Database,
	t: {
		runId: string;
		phase: string;
		status: TransitionStatus;
		resumePoint: string;
		evidenceRef?: string | undefined;
	},
): Transition {
	if (!t.runId || !t.phase || !t.status || !t.resumePoint) {
		throw new Error("runId/phase/status/resumePoint are required");
	}
	const row = db
		.query<Transition, [string, string, string, string, string | null]>(
			`INSERT INTO transitions (run_id, phase, status, resume_point, evidence_ref)
       VALUES (?, ?, ?, ?, ?)
       RETURNING id, run_id AS runId, phase, status, resume_point AS resumePoint,
                 evidence_ref AS evidenceRef, created_at AS createdAt`,
		)
		.get(t.runId, t.phase, t.status, t.resumePoint, t.evidenceRef ?? null);
	if (!row) throw new Error("failed to record transition");
	return row;
}

export function recordTransition(
	db: Database,
	t: Parameters<typeof recordTransitionForMigration>[1],
	ctx: WriteContext,
): Transition & { threadId: string } {
	checkFields(t, ["runId", "phase", "status", "resumePoint", "evidenceRef"]);
	checkScope(t.runId);
	checkedText(t.phase, "phase");
	checkedText(t.resumePoint, "resume point", 4096);
	if (
		!["pending", "running", "committed", "failed", "interrupted"].includes(
			t.status,
		)
	)
		throw new Error("Invalid transition status");
	const evidenceRef = checkedEvidence(t.evidenceRef, true);
	return db
		.transaction(() => {
			writeGate(db, ctx);
			if (t.runId !== ctx.runId)
				throw new Error("Transition run does not match gate context");
			const row = db
				.query<
					Transition & { threadId: string },
					[string, string, string, string, string, string | null]
				>(
					`INSERT INTO transitions (run_id, thread_id, phase, status, resume_point, evidence_ref)
       VALUES (?, ?, ?, ?, ?, ?) RETURNING id, run_id AS runId, thread_id AS threadId, phase,
       status, resume_point AS resumePoint, evidence_ref AS evidenceRef, created_at AS createdAt`,
				)
				.get(
					t.runId,
					ctx.threadId,
					t.phase,
					t.status,
					t.resumePoint,
					evidenceRef,
				);
			if (!row) throw new Error("Failed to record transition");
			return row;
		})
		.immediate();
}

export function getLastTransition(
	db: Database,
	runId: string,
	threadId?: string,
): Transition | null {
	if (threadId !== undefined) {
		checkScope(runId);
		checkScope(threadId);
		return (
			db
				.query<Transition, [string, string]>(
					`SELECT id, run_id AS runId, phase, status, resume_point AS resumePoint,
       evidence_ref AS evidenceRef, created_at AS createdAt FROM transitions
       WHERE run_id = ? AND thread_id = ? ORDER BY id DESC LIMIT 1`,
				)
				.get(runId, threadId) ?? null
		);
	}
	return (
		db
			.query<Transition, [string]>(
				`SELECT id, run_id AS runId, phase, status, resume_point AS resumePoint,
                evidence_ref AS evidenceRef, created_at AS createdAt
         FROM transitions WHERE run_id = ? ORDER BY id DESC LIMIT 1`,
			)
			.get(runId) ?? null
	);
}

/**
 * Workspace-wide lease: at most one valid owner per workspace.
 * Same owner may renew (keeps epoch); a new owner may acquire only
 * after expiry and gets epoch = prev + 1 (fencing token).
 * shortcut: workspace-wide identity; add path-level leases only if measured contention requires it.
 */
export function acquireWorkspaceLease(
	db: Database,
	args: {
		runId: string;
		workspace: string;
		owner: string;
		ttlMs: number;
		nowMs?: number;
	},
): { ok: true; epoch: number } | { ok: false; reason: string } {
	return db
		.transaction(() => {
			let nowMs: number;
			try {
				checkFields(args, ["runId", "workspace", "owner", "ttlMs", "nowMs"]);
				checkScope(args.runId);
				checkScope(args.owner);
				checkedText(args.workspace, "workspace", 4096);
				nowMs = checkedTime(args.nowMs === undefined ? Date.now() : args.nowMs);
				if (!Number.isSafeInteger(args.ttlMs) || args.ttlMs <= 0)
					throw new Error("Invalid TTL");
				checkedTime(nowMs + args.ttlMs);
			} catch {
				return { ok: false as const, reason: "Invalid lease input" };
			}
			const { workspace, owner, ttlMs } = args;
			if (isKilled(db, args.runId))
				return { ok: false as const, reason: "Lease denied: killed" };
			const cur = readLease(db, workspace);
			if (!cur || cur.expiresAt <= nowMs) {
				const epoch = (cur?.epoch ?? 0) + 1;
				checkEpoch(epoch);
				db.query(
					`INSERT INTO leases (workspace, owner, epoch, acquired_at, expires_at, run_id)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (workspace) DO UPDATE SET
             owner = excluded.owner, epoch = excluded.epoch,
             acquired_at = excluded.acquired_at, expires_at = excluded.expires_at, run_id = excluded.run_id`,
				).run(
					workspace,
					owner,
					epoch,
					new Date(nowMs).toISOString(),
					nowMs + ttlMs,
					args.runId,
				);
				return { ok: true as const, epoch };
			}
			if (cur.owner === owner && cur.runId === args.runId) {
				db.query(
					`UPDATE leases SET expires_at = ?, acquired_at = ? WHERE workspace = ?`,
				).run(
					Math.max(cur.expiresAt, nowMs + ttlMs),
					new Date(nowMs).toISOString(),
					workspace,
				);
				return { ok: true as const, epoch: cur.epoch };
			}
			return {
				ok: false as const,
				reason: "Workspace lease held",
			};
		})
		.immediate();
}

export function releaseWorkspaceLease(
	db: Database,
	args: { workspace: string; owner: string; epoch: number; nowMs?: number },
): boolean {
	return db
		.transaction(() => {
			checkFields(args, ["workspace", "owner", "epoch", "nowMs"]);
			checkedText(args.workspace, "workspace", 4096);
			checkScope(args.owner);
			checkEpoch(args.epoch);
			const now = checkedTime(
				args.nowMs === undefined ? Date.now() : args.nowMs,
			);
			readLease(db, args.workspace);
			const res = db
				.query(
					`UPDATE leases SET expires_at = 0 WHERE workspace = ? AND owner = ? AND epoch = ? AND expires_at > ?`,
				)
				.run(args.workspace, args.owner, args.epoch, now);
			return res.changes > 0;
		})
		.immediate();
}

export function appendAudit(
	db: Database,
	e: {
		runId: string;
		action: string;
		decision: "allowed" | "denied";
		outcome: "completed" | "failed" | "interrupted" | "pending";
		evidenceRef?: string | undefined;
	},
): AuditEntry {
	if (!e.runId || !e.action) throw new Error("runId and action are required");
	const row = db
		.query<AuditEntry, [string, string, string, string, string | null]>(
			`INSERT INTO audit (run_id, action, decision, outcome, evidence_ref)
       VALUES (?, ?, ?, ?, ?)
       RETURNING id, run_id AS runId, action, decision, outcome,
                 evidence_ref AS evidenceRef, created_at AS createdAt`,
		)
		.get(e.runId, e.action, e.decision, e.outcome, e.evidenceRef ?? null);
	if (!row) throw new Error("failed to append audit entry");
	return row;
}

export type AuditDecision =
	| "pending"
	| "allowed"
	| "denied"
	| "escalated"
	| "expired";
export type AuditOutcome =
	| "pending"
	| "completed"
	| "failed"
	| "interrupted"
	| "timeout"
	| "not-executed";
export type AuditTier = "standard" | "high-risk" | "critical";

export interface ActionKey {
	runId: string;
	threadId: string;
	actionId: string;
}

export interface ActionAuditEntry extends ActionKey {
	id: number;
	action: string;
	actor: string;
	tier: AuditTier;
	decision: AuditDecision;
	outcome: AuditOutcome;
	evidenceRef: string | null;
	createdAt: string;
}

function checkedText(value: unknown, label: string, max = 256): string {
	if (
		typeof value !== "string" ||
		!value ||
		value.length > max ||
		value !== value.trim() ||
		/[\u0000-\u001f\u007f]/.test(value)
	) {
		throw new Error(`Invalid ${label}`);
	}
	return value;
}

function checkFields(value: object, allowed: readonly string[]): void {
	if (!value || typeof value !== "object")
		throw new Error("Invalid action input");
	if (Object.keys(value).some((field) => !allowed.includes(field)))
		throw new Error("Unknown action field");
}

function checkKey(key: ActionKey): void {
	if (!key || typeof key !== "object") throw new Error("Invalid action key");
	for (const value of [key.runId, key.threadId, key.actionId]) {
		if (/\s/.test(checkedText(value, "action key")))
			throw new Error("Invalid action key");
	}
	if (
		!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
			key.actionId,
		)
	) {
		throw new Error("Invalid action ID");
	}
}

function checkActor(actor: string): void {
	if (!/^(agent|human|system):\S+$/.test(checkedText(actor, "actor")))
		throw new Error("Invalid actor");
}

function checkTier(tier: AuditTier): void {
	if (!["standard", "high-risk", "critical"].includes(tier))
		throw new Error("Invalid tier");
}

export function validateEvidenceRef(value: string): string {
	const evidence = checkedEvidence(value);
	if (!evidence) throw new Error("Invalid evidence reference");
	return evidence;
}

export function hasSecretPattern(value: string): boolean {
	return SECRET_PATTERNS.some(([, re]) => re.test(value));
}

export function checkNoSecretText(value: string, label: string): void {
	if (hasSecretPattern(value))
		throw new Error(`${label} rejected: secret-shaped content`);
}

function checkedEvidence(value: unknown, optional = false): string | null {
	if (value === undefined && optional) return null;
	const evidence = checkedText(value, "evidence reference", 4096);
	if (!/^(cmd|file|session|url|trace|approval|archive):\S/.test(evidence))
		throw new Error("Invalid evidence reference");
	return evidence;
}

const actionColumns = `id, run_id AS runId, thread_id AS threadId, action_id AS actionId,
  action, actor, tier, decision, outcome, evidence_ref AS evidenceRef, created_at AS createdAt`;

function checkActionStep(
	previous: ActionAuditEntry | undefined,
	event: Omit<ActionAuditEntry, "id" | "createdAt">,
	killDenial = false,
): void {
	checkKey(event);
	checkActor(event.actor);
	checkTier(event.tier);
	checkedText(event.action, "action");
	if (previous || event.evidenceRef !== null)
		checkedEvidence(event.evidenceRef);
	if (!previous) {
		if (event.decision !== "pending" || event.outcome !== "pending")
			throw new Error("Action history must begin with a request");
		return;
	}
	if (
		event.runId !== previous.runId ||
		event.threadId !== previous.threadId ||
		event.actionId !== previous.actionId ||
		event.action !== previous.action ||
		event.tier !== previous.tier
	) {
		throw new Error("Action identity changed");
	}
	const verdict =
		previous.outcome === "pending" &&
		["pending", "escalated"].includes(previous.decision) &&
		["allowed", "denied", "escalated", "expired"].includes(event.decision) &&
		event.outcome ===
			(["denied", "expired"].includes(event.decision)
				? "not-executed"
				: "pending");
	const finish =
		previous.decision === "allowed" &&
		previous.outcome === "pending" &&
		event.decision === "allowed" &&
		["completed", "failed", "interrupted", "timeout"].includes(event.outcome);
	const cancelled =
		killDenial &&
		previous.outcome === "pending" &&
		["pending", "escalated", "allowed"].includes(previous.decision) &&
		event.decision === "denied" &&
		event.outcome === "not-executed";
	if (!verdict && !finish && !cancelled)
		throw new Error("Invalid action transition");
}

function insertActionRow(
	db: Database,
	event: Omit<ActionAuditEntry, "id" | "createdAt">,
	previous?: ActionAuditEntry,
	killEventId?: number,
): ActionAuditEntry {
	if (killEventId !== undefined) validateKillDenial(db, event, killEventId);
	checkActionStep(previous, event, killEventId !== undefined);
	const row = db
		.query<
			ActionAuditEntry,
			[
				string,
				string,
				string,
				string,
				string,
				AuditTier,
				AuditDecision,
				AuditOutcome,
				string | null,
			]
		>(
			`INSERT INTO audit (run_id, thread_id, action_id, action, actor, tier, decision, outcome, evidence_ref)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING ${actionColumns}`,
		)
		.get(
			event.runId,
			event.threadId,
			event.actionId,
			event.action,
			event.actor,
			event.tier,
			event.decision,
			event.outcome,
			event.evidenceRef,
		);
	if (!row || !Number.isSafeInteger(row.id) || row.id <= 0)
		throw new Error("Failed to record action");
	if (killEventId !== undefined) {
		const linked = db
			.query("INSERT INTO kill_denials VALUES (?, ?)")
			.run(row.id, killEventId);
		if (linked.changes !== 1)
			throw new Error("Failed to persist kill denial link");
	}
	return row;
}

// shortcut: validate full run history; use a verified indexed projection if measured run sizes make this costly.
function readActions(
	db: Database,
	runId: string,
): Map<string, ActionAuditEntry> {
	if (/\s/.test(checkedText(runId, "run ID")))
		throw new Error("Invalid run ID");
	const rows = db
		.query<ActionAuditEntry, [string]>(
			`SELECT ${actionColumns} FROM audit WHERE run_id = ? AND
     (thread_id IS NOT NULL OR action_id IS NOT NULL OR actor IS NOT NULL OR tier IS NOT NULL)
     ORDER BY id`,
		)
		.all(runId);
	const actions = new Map<string, ActionAuditEntry>();
	for (const row of rows) {
		checkedText(row.createdAt, "action timestamp");
		if (
			!Number.isSafeInteger(row.id) ||
			row.id <= 0 ||
			!Number.isFinite(Date.parse(row.createdAt))
		)
			throw new Error("Invalid action history");
		const denial = db
			.query<{ eventId: number }, [number]>(
				"SELECT kill_event_id AS eventId FROM kill_denials WHERE audit_id = ?",
			)
			.get(row.id);
		if (denial) validateKillDenial(db, row, denial.eventId);
		checkActionStep(actions.get(row.actionId), row, denial !== null);
		actions.set(row.actionId, row);
	}
	return actions;
}

export function getAction(
	db: Database,
	key: ActionKey,
): ActionAuditEntry | null {
	checkFields(key, ["runId", "threadId", "actionId"]);
	checkKey(key);
	const row = readActions(db, key.runId).get(key.actionId) ?? null;
	if (row && row.threadId !== key.threadId)
		throw new Error("Action belongs to another thread");
	return row;
}

export function listOpenActions(
	db: Database,
	args: { runId: string; threadId?: string },
): ActionAuditEntry[] {
	checkFields(args, ["runId", "threadId"]);
	if (
		args.threadId !== undefined &&
		/\s/.test(checkedText(args.threadId, "thread ID"))
	)
		throw new Error("Invalid thread ID");
	return [...readActions(db, args.runId).values()]
		.filter(
			(row) =>
				row.outcome === "pending" &&
				(args.threadId === undefined || row.threadId === args.threadId),
		)
		.sort((a, b) => a.id - b.id);
}

export function openAction(
	db: Database,
	args: ActionKey & {
		action: string;
		actor: string;
		tier: AuditTier;
		evidenceRef?: string;
	},
): ActionAuditEntry {
	checkFields(args, [
		"runId",
		"threadId",
		"actionId",
		"action",
		"actor",
		"tier",
		"evidenceRef",
	]);
	checkKey(args);
	checkedText(args.action, "action");
	checkActor(args.actor);
	checkTier(args.tier);
	const evidenceRef = checkedEvidence(args.evidenceRef, true);
	return db
		.transaction(() => {
			if (isKilled(db, args.runId))
				throw new Error("Audit request denied: killed");
			if (readActions(db, args.runId).has(args.actionId))
				throw new Error("Action already exists");
			return insertActionRow(db, {
				runId: args.runId,
				threadId: args.threadId,
				actionId: args.actionId,
				action: args.action,
				actor: args.actor,
				tier: args.tier,
				decision: "pending",
				outcome: "pending",
				evidenceRef,
			});
		})
		.immediate();
}

export function recordVerdict(
	db: Database,
	args: ActionKey & {
		actor: string;
		decision: Exclude<AuditDecision, "pending">;
		evidenceRef: string;
	},
): ActionAuditEntry {
	checkFields(args, [
		"runId",
		"threadId",
		"actionId",
		"actor",
		"decision",
		"evidenceRef",
	]);
	checkKey(args);
	checkActor(args.actor);
	if (!["allowed", "denied", "escalated", "expired"].includes(args.decision))
		throw new Error("Invalid verdict");
	const evidenceRef = checkedEvidence(args.evidenceRef);
	return db
		.transaction(() => {
			if (
				["allowed", "escalated"].includes(args.decision) &&
				isKilled(db, args.runId)
			)
				throw new Error("Audit verdict denied: killed");
			const previous = getAction(db, {
				runId: args.runId,
				threadId: args.threadId,
				actionId: args.actionId,
			});
			if (!previous) throw new Error("Action not found");
			return insertActionRow(
				db,
				{
					...previous,
					actor: args.actor,
					decision: args.decision,
					outcome: ["denied", "expired"].includes(args.decision)
						? "not-executed"
						: "pending",
					evidenceRef,
				},
				previous,
			);
		})
		.immediate();
}

export function recordFinish(
	db: Database,
	args: ActionKey & {
		actor: string;
		outcome: Exclude<AuditOutcome, "pending" | "not-executed">;
		evidenceRef: string;
	},
): ActionAuditEntry {
	checkFields(args, [
		"runId",
		"threadId",
		"actionId",
		"actor",
		"outcome",
		"evidenceRef",
	]);
	checkKey(args);
	checkActor(args.actor);
	if (!["completed", "failed", "interrupted", "timeout"].includes(args.outcome))
		throw new Error("Invalid finish outcome");
	const evidenceRef = checkedEvidence(args.evidenceRef);
	return db
		.transaction(() => {
			const previous = getAction(db, {
				runId: args.runId,
				threadId: args.threadId,
				actionId: args.actionId,
			});
			if (!previous) throw new Error("Action not found");
			return insertActionRow(
				db,
				{
					...previous,
					actor: args.actor,
					decision: "allowed",
					outcome: args.outcome,
					evidenceRef,
				},
				previous,
			);
		})
		.immediate();
}

export type BudgetKind =
	| "time-ms"
	| "retries"
	| "cost-tokens"
	| "cost-minor-units"
	| "threads"
	| "tool-calls";
export interface Budget {
	runId: string;
	kind: BudgetKind;
	used: number;
	limit: number | null;
	updatedAt: string;
}
export interface BudgetInput {
	runId: string;
	threadId: string;
	kind: BudgetKind;
	amount: number;
	evidenceRef: string;
	nowMs?: number;
}
export interface Grant {
	grantId: string;
	runId: string;
	threadId: string;
	tool: string;
	pattern: string;
	expiresAt: number;
}
export type EffectAuthority =
	| { kind: "root" }
	| { kind: "grant"; grantId: string };
export interface EffectRequest {
	context: WriteContext;
	tool: string;
	targets: readonly string[];
	targetType: TargetType;
	deadlineMs: number;
	parentDeadlineMs?: number;
	authority: EffectAuthority;
	tier: PolicyTier;
	actionClass: ActionClass;
	production: boolean;
	dataEgress: boolean;
}
export interface EffectDecision {
	decision: "allow" | "ask" | "deny";
	reason: string;
	risk: ReturnType<typeof scoreRisk>;
	auditActionId: string;
}
export interface RelayPolicy extends PolicyConfig {
	deadlineMs: number;
	parentDeadlineMs?: number;
	authority: EffectAuthority;
}

function checkAmount(value: number): void {
	if (!Number.isSafeInteger(value) || value < 0)
		throw new Error("Invalid budget amount");
}

function checkBudgetKind(kind: BudgetKind): void {
	if (
		![
			"time-ms",
			"retries",
			"cost-tokens",
			"cost-minor-units",
			"threads",
			"tool-calls",
		].includes(kind)
	)
		throw new Error("Invalid budget kind");
}

export function getBudget(
	db: Database,
	runId: string,
	kind: BudgetKind,
): Budget | null {
	return db.transaction(() => readBudget(db, runId, kind)).deferred();
}

function readBudget(
	db: Database,
	runId: string,
	kind: BudgetKind,
): Budget | null {
	checkScope(runId);
	checkBudgetKind(kind);
	const row = db
		.query<Budget, [string, string]>(
			`SELECT run_id AS runId, kind, used, "limit", updated_at AS updatedAt FROM budgets WHERE run_id=? AND kind=?`,
		)
		.get(runId, kind);
	if (row) {
		checkAmount(row.used);
		if (row.limit !== null) checkAmount(row.limit);
		if (!Number.isFinite(Date.parse(row.updatedAt)))
			throw new Error("Invalid budget history");
		const total = db
			.query<{ amount: number }, [string, string]>(
				"SELECT coalesce(sum(amount),0) AS amount FROM usage WHERE run_id=? AND kind=?",
			)
			.get(runId, kind);
		if (!total || total.amount !== row.used)
			throw new Error("Budget counter differs from usage");
	}
	return row;
}

export function setBudgetLimit(
	db: Database,
	args: { runId: string; kind: BudgetKind; limit: number | null },
): Budget {
	checkFields(args, ["runId", "kind", "limit"]);
	checkScope(args.runId);
	checkBudgetKind(args.kind);
	if (args.limit !== null) checkAmount(args.limit);
	return db
		.transaction(() => {
			getBudget(db, args.runId, args.kind);
			const result = db
				.query(
					`INSERT INTO budgets (run_id,kind,used,"limit",updated_at) VALUES (?,?,0,?,?) ON CONFLICT(run_id,kind) DO UPDATE SET "limit"=excluded."limit", updated_at=excluded.updated_at`,
				)
				.run(args.runId, args.kind, args.limit, new Date().toISOString());
			if (result.changes !== 1)
				throw new Error("Failed to persist budget limit");
			const row = getBudget(db, args.runId, args.kind);
			if (!row || row.limit !== args.limit)
				throw new Error("Failed to persist budget limit");
			return row;
		})
		.immediate();
}

function decisionAudit(
	db: Database,
	args: {
		runId: string;
		threadId: string;
		action: string;
		tier: AuditTier;
		decision: "allow" | "ask" | "deny";
		evidenceRef: string;
		actor?: string;
	},
): string {
	const actionId = randomUUID();
	const request = insertActionRow(db, {
		runId: args.runId,
		threadId: args.threadId,
		actionId,
		action: args.action,
		actor: args.actor ?? "system:policy",
		tier: args.tier,
		decision: "pending",
		outcome: "pending",
		evidenceRef: args.evidenceRef,
	});
	const verdict = insertActionRow(
		db,
		{
			...request,
			decision:
				args.decision === "allow"
					? "allowed"
					: args.decision === "ask"
						? "escalated"
						: "denied",
			outcome: args.decision === "deny" ? "not-executed" : "pending",
		},
		request,
	);
	if (args.decision === "allow")
		insertActionRow(db, { ...verdict, outcome: "completed" }, verdict);
	return actionId;
}

function budgetBreach(
	db: Database,
	args: { runId: string; threadId: string; kind: BudgetKind },
	detail: string,
): void {
	decisionAudit(db, {
		...args,
		action: "budget-breach",
		tier: "high-risk",
		decision: "deny",
		actor: "system:budget",
		evidenceRef: `trace:budget:${args.kind}:${detail}`,
	});
}

function budgetDrawState(
	db: Database,
	args: Pick<BudgetInput, "runId" | "kind" | "amount">,
) {
	const budget = getBudget(db, args.runId, args.kind);
	if (!budget) throw new Error("Budget limit must be explicitly configured");
	const used = budget.used + args.amount;
	checkAmount(used);
	return { budget, used, over: budget.limit !== null && used > budget.limit };
}

function budgetWrite(
	db: Database,
	args: BudgetInput,
	actual: boolean,
): { ok: boolean; over: boolean; budget: Budget } {
	checkFields(args, [
		"runId",
		"threadId",
		"kind",
		"amount",
		"evidenceRef",
		"nowMs",
	]);
	checkScope(args.runId);
	checkScope(args.threadId);
	checkBudgetKind(args.kind);
	checkAmount(args.amount);
	const evidence = checkedEvidence(args.evidenceRef);
	const now = checkedTime(args.nowMs ?? Date.now());
	const { budget, used, over } = budgetDrawState(db, args);
	if (over)
		budgetBreach(
			db,
			args,
			`used=${budget.used},draw=${args.amount},limit=${budget.limit}`,
		);
	if (over && !actual) return { ok: false, over, budget };
	const inserted = db
		.query(
			"INSERT INTO usage (run_id,thread_id,kind,amount,evidence_ref,created_at) VALUES (?,?,?,?,?,?)",
		)
		.run(
			args.runId,
			args.threadId,
			args.kind,
			args.amount,
			evidence,
			new Date(now).toISOString(),
		);
	const updated = db
		.query("UPDATE budgets SET used=?, updated_at=? WHERE run_id=? AND kind=?")
		.run(used, new Date(now).toISOString(), args.runId, args.kind);
	if (inserted.changes !== 1 || updated.changes !== 1)
		throw new Error("Failed to persist budget draw");
	const next = getBudget(db, args.runId, args.kind);
	if (!next || next.used !== used)
		throw new Error("Failed to persist budget draw");
	return { ok: true, over, budget: next };
}

export function drawBudget(db: Database, args: BudgetInput) {
	return db
		.transaction(() => {
			if (isKilled(db, args.runId))
				throw new Error("Budget draw denied: killed");
			return budgetWrite(db, args, false);
		})
		.immediate();
}

/** Post-spend facts remain recordable after kill and even when the cap was exceeded. */
export function recordUsage(db: Database, args: BudgetInput) {
	return db.transaction(() => budgetWrite(db, args, true)).immediate();
}

export interface CostBudgetCheck {
	ok: boolean;
	used: number;
	limit: number | null;
	estimate: number;
	inFlightReserved: number;
}

/**
 * Reserve/settle pre-call check for cost-tokens (ADR-033): read-only —
 * writes no usage row. Settle exactly once post-call via `recordUsage`
 * with the actual amount (never draw+record the same kind, which would
 * double-count). Concurrent calls on one budget must pass their in-flight
 * reserved estimates so `used + inFlightReserved + estimate` is compared
 * against the limit. Null limit = explicit unpriced, never capped.
 */
export function checkCostBudget(
	db: Database,
	ctx: WriteContext,
	args: { estimate: number; inFlightReserved?: number },
): CostBudgetCheck {
	checkFields(args, ["estimate", "inFlightReserved"]);
	checkWriteContext(ctx);
	const estimate = args.estimate;
	const inFlightReserved = args.inFlightReserved ?? 0;
	if (
		!Number.isSafeInteger(estimate) ||
		estimate < 0 ||
		!Number.isSafeInteger(inFlightReserved) ||
		inFlightReserved < 0
	)
		throw new Error("Invalid cost estimate bound");
	const budget = getBudget(db, ctx.runId, "cost-tokens");
	if (!budget) throw new Error("Budget limit must be explicitly configured");
	const ok =
		budget.limit === null ||
		budget.used + inFlightReserved + estimate <= budget.limit;
	return {
		ok,
		used: budget.used,
		limit: budget.limit,
		estimate,
		inFlightReserved,
	};
}

export function drawRetry(
	db: Database,
	args: Omit<BudgetInput, "kind" | "amount"> & { safe: true },
) {
	checkFields(args, ["runId", "threadId", "evidenceRef", "nowMs", "safe"]);
	if (args.safe !== true)
		throw new Error("Only safe transient retries may draw");
	return db
		.transaction(() => {
			checkScope(args.runId);
			checkScope(args.threadId);
			const now = checkedTime(args.nowMs ?? Date.now());
			const since = new Date(now - 60000).toISOString();
			const calls = getBudget(db, args.runId, "tool-calls");
			const budget = getBudget(db, args.runId, "retries");
			if (!calls || !budget)
				throw new Error("Retry budgets must be explicitly configured");
			const recent = db
				.query<{ amount: number }, [string, string, string]>(
					"SELECT coalesce(sum(amount),0) AS amount FROM usage WHERE run_id=? AND kind='retries' AND created_at>? AND created_at<=?",
				)
				.get(args.runId, since, new Date(now).toISOString());
			const capacity = Math.max(10, Math.floor(calls.used / 5));
			if ((recent?.amount ?? 0) >= capacity) {
				budgetBreach(db, { ...args, kind: "retries" }, "retry-exhausted");
				return { ok: false, over: true, budget };
			}
			const { safe: _, ...input } = args;
			return drawBudget(db, { ...input, kind: "retries", amount: 1 });
		})
		.immediate();
}

export function getGrant(db: Database, grantId: string): Grant | null {
	checkScope(grantId);
	const grant = db
		.query<Grant, [string]>(
			"SELECT grant_id AS grantId, run_id AS runId, thread_id AS threadId, tool, pattern, expires_at AS expiresAt FROM grants WHERE grant_id=?",
		)
		.get(grantId);
	if (grant) {
		checkScope(grant.runId);
		checkScope(grant.threadId);
		checkedText(grant.tool, "grant tool");
		checkedText(grant.pattern, "grant pattern", 4096);
		checkedTime(grant.expiresAt);
	}
	return grant;
}

export function createGrant(
	db: Database,
	args: Grant & { actor: string; evidenceRef: string },
): Grant {
	checkFields(args, [
		"grantId",
		"runId",
		"threadId",
		"tool",
		"pattern",
		"expiresAt",
		"actor",
		"evidenceRef",
	]);
	checkScope(args.grantId);
	checkScope(args.runId);
	checkScope(args.threadId);
	checkedText(args.tool, "grant tool");
	checkedText(args.pattern, "grant pattern", 4096);
	checkedTime(args.expiresAt);
	if (
		args.tool.startsWith("memory:") &&
		args.expiresAt > Date.now() + 86_400_000
	)
		throw new Error("Memory grant lifetime exceeds the 24h bound");
	checkActor(args.actor);
	if (!args.actor.startsWith("human:") && args.actor !== "system:supervisor")
		throw new Error("Grant mint requires trusted supervisor");
	const evidenceRef = checkedEvidence(args.evidenceRef);
	return db
		.transaction(() => {
			if (isKilled(db, args.runId))
				throw new Error("Grant mint denied: killed");
			const inserted = db
				.query("INSERT INTO grants VALUES (?,?,?,?,?,?)")
				.run(
					args.grantId,
					args.runId,
					args.threadId,
					args.tool,
					args.pattern,
					args.expiresAt,
				);
			if (inserted.changes !== 1) throw new Error("Failed to persist grant");
			decisionAudit(db, {
				...args,
				action: "grant:create",
				tier: "critical",
				decision: "allow",
				evidenceRef: evidenceRef ?? "trace:grant",
			});
			const grant = getGrant(db, args.grantId);
			if (
				!grant ||
				grant.runId !== args.runId ||
				grant.threadId !== args.threadId ||
				grant.pattern !== args.pattern ||
				grant.tool !== args.tool ||
				grant.expiresAt !== args.expiresAt
			)
				throw new Error("Failed to persist grant");
			return grant;
		})
		.immediate();
}

export function authorize(
	db: Database,
	args: EffectRequest,
	policy: PolicyConfig,
): EffectDecision {
	checkFields(args, [
		"context",
		"tool",
		"targets",
		"targetType",
		"deadlineMs",
		"parentDeadlineMs",
		"authority",
		"tier",
		"actionClass",
		"production",
		"dataEgress",
	]);
	checkWriteContext(args.context);
	checkedText(args.tool, "tool");
	if (
		!Array.isArray(args.targets) ||
		args.targets.length < 1 ||
		args.targets.length > 100
	)
		throw new Error("Invalid effect targets");
	for (const target of args.targets) checkedText(target, "target", 4096);
	if (
		!["path", "command", "domain", "opaque"].includes(args.targetType) ||
		!["read", "mutation", "irreversible"].includes(args.actionClass)
	)
		throw new Error("Invalid effect classification");
	checkTier(args.tier);
	if (
		typeof args.production !== "boolean" ||
		typeof args.dataEgress !== "boolean"
	)
		throw new Error("Invalid risk observables");
	checkedTime(args.deadlineMs);
	if (args.parentDeadlineMs !== undefined) checkedTime(args.parentDeadlineMs);
	checkFields(
		args.authority,
		args.authority?.kind === "root" ? ["kind"] : ["kind", "grantId"],
	);
	if (args.authority.kind !== "root" && args.authority.kind !== "grant")
		throw new Error("Invalid effect authority");
	if (args.authority.kind === "grant") checkScope(args.authority.grantId);
	return db
		.transaction(() => {
			const now = checkWriteContext(args.context);
			const ctx = { ...args.context, nowMs: now };
			const paths =
				args.targetType === "path"
					? args.targets.map((target) =>
							resolvePathTarget(ctx.workspace, target),
						)
					: [];
			const targets = paths.length
				? paths.map((p) => p.target)
				: [...args.targets];
			const digest = createHash("sha256")
				.update(JSON.stringify([args.tool, args.targetType, targets]))
				.digest("hex");
			const previous = db
				.query<{ n: number }, [string, string]>(
					"SELECT count(*) AS n FROM audit WHERE run_id=? AND action=? AND decision='allowed' AND outcome='completed'",
				)
				.get(ctx.runId, `policy:${digest}`);
			const priorDeny = db
				.query<{ n: number }, [string]>(
					"SELECT count(*) AS n FROM audit WHERE run_id=? AND action LIKE 'policy:%' AND decision='denied'",
				)
				.get(ctx.runId);
			const risk = scoreRisk({
				tier: args.tier,
				targetCount: targets.length,
				outsideWorkspace: paths.some((p) => p.outside),
				secretAdjacent: paths.some((p) => p.secretAdjacent),
				production: args.production,
				dataEgress: args.dataEgress,
				novel: !previous?.n,
				priorDeny: !!priorDeny?.n,
				irreversible: args.actionClass === "irreversible",
			});
			let decision: EffectDecision["decision"] = "allow";
			let reason = "allowed";
			if (isKilled(db, ctx.runId)) reason = "killed";
			else if (
				args.deadlineMs <= now ||
				(args.parentDeadlineMs !== undefined &&
					args.deadlineMs > args.parentDeadlineMs)
			)
				reason = "deadline";
			else if (args.authority.kind === "grant") {
				const grant = getGrant(db, args.authority.grantId);
				if (
					!grant ||
					grant.runId !== ctx.runId ||
					grant.threadId !== ctx.threadId ||
					grant.expiresAt <= now ||
					!matchPattern(grant.tool, args.tool) ||
					!targets.every((target) => matchPattern(grant.pattern, target))
				)
					reason = "grant";
			}
			if (reason !== "allowed") decision = "deny";
			else if (paths.some((p) => p.outside || p.secretAdjacent)) {
				decision = "deny";
				reason = "path";
			} else {
				for (const target of targets) {
					const result = evaluatePolicy(policy, {
						runId: ctx.runId,
						threadId: ctx.threadId,
						tool: args.tool,
						target,
						targetType: args.targetType,
					});
					if (result.effect === "deny") {
						decision = "deny";
						reason = "policy";
						break;
					}
					if (result.effect === "ask") {
						decision = "ask";
						reason = "policy";
					}
				}
				if (risk.score >= RISK_BLOCK_AT) {
					decision = "deny";
					reason = "risk-block";
				} else if (decision !== "deny" && risk.score >= RISK_ESCALATE_AT) {
					decision = "ask";
					reason = "risk-escalation";
				}
				if (
					decision === "allow" &&
					(args.targetType === "domain" || args.dataEgress)
				) {
					decision = "ask";
					reason = "egress";
				}
				if (decision === "allow") {
					for (const kind of ["cost-tokens", "cost-minor-units"] as const) {
						const budget = getBudget(db, ctx.runId, kind);
						if (
							budget &&
							budget.limit !== null &&
							budget.used >= budget.limit
						) {
							budgetBreach(
								db,
								{ runId: ctx.runId, threadId: ctx.threadId, kind },
								`used=${budget.used},limit=${budget.limit}`,
							);
							decision = "deny";
							reason = "budget";
							break;
						}
					}
				}
				if (decision === "allow") {
					const draw = {
						runId: ctx.runId,
						threadId: ctx.threadId,
						kind: "tool-calls",
						amount: 1,
					} as const;
					const state = budgetDrawState(db, draw);
					if (state.over) {
						budgetBreach(
							db,
							draw,
							`used=${state.budget.used},draw=1,limit=${state.budget.limit}`,
						);
						decision = "deny";
						reason = "budget";
					}
				}
				if (decision === "allow") {
					try {
						checkLease(db, ctx);
					} catch (error) {
						if (
							!(error instanceof Error) ||
							error.message !== "Write gate denied: invalid or expired lease"
						)
							throw error;
						decision = "deny";
						reason = "lease";
					}
					if (
						decision === "allow" &&
						!drawBudget(db, {
							runId: ctx.runId,
							threadId: ctx.threadId,
							kind: "tool-calls",
							amount: 1,
							evidenceRef: `trace:policy:${digest}`,
							nowMs: now,
						}).ok
					) {
						decision = "deny";
						reason = "budget";
					}
				}
			}
			const evidenceRef = `trace:policy:${reason}:score=${risk.score}:${JSON.stringify(risk.breakdown)}`;
			let tier =
				risk.score >= RISK_ESCALATE_AT
					? args.tier === "standard"
						? "high-risk"
						: "critical"
					: args.tier;
			if (
				(args.targetType === "domain" || args.dataEgress) &&
				tier === "standard"
			)
				tier = "high-risk";
			const auditActionId = decisionAudit(db, {
				runId: ctx.runId,
				threadId: ctx.threadId,
				action: `policy:${digest}`,
				tier,
				decision,
				evidenceRef,
			});
			return { decision, reason, risk, auditActionId };
		})
		.immediate();
}

export type OutboxReplay = "idempotent" | "reconcile";
export type OutboxObservation = "applied" | "unknown" | "not-applied";
export interface OutboxIntent {
	intentId: string;
	actionId: string;
	kind: string;
	target: string;
	payload: string;
	replay: OutboxReplay;
}
export interface OutboxAttempt {
	attemptId: string;
	owner: string;
	epoch: number;
	state: "dispatched" | OutboxObservation;
	evidenceRef: string;
}
export interface OutboxRecord extends OutboxIntent {
	id: number;
	runId: string;
	threadId: string;
	workspace: string;
	payloadHash: string;
	createdAt: string;
	state: "pending" | "dispatched" | "unknown" | "applied" | "cancelled";
	attempts: OutboxAttempt[];
}
type OutboxRow = Omit<OutboxRecord, "state" | "attempts">;
type OutboxEvent = OutboxAttempt & {
	id: number;
	actor: string;
	createdAt: string;
};

function checkFixture(value: string): void {
	if (
		typeof value !== "string" ||
		!/^fixture:[a-zA-Z0-9._:-]{1,200}$/.test(value)
	)
		throw new Error("Invalid synthetic target identity");
}

// Payload bound sized for the largest legitimate intent: a gateway
// request body up to the 128 KiB gateway cap, JSON-escaped inside the
// hash-bound intent wrapper (worst case ~2x expansion + overhead).
const OUTBOX_PAYLOAD_MAX_BYTES = 266_240;

function payloadHash(payload: string): string {
	if (
		typeof payload !== "string" ||
		Buffer.byteLength(payload) > OUTBOX_PAYLOAD_MAX_BYTES
	)
		throw new Error("Invalid outbox payload");
	try {
		JSON.parse(payload);
	} catch {
		throw new Error("Invalid outbox payload");
	}
	return createHash("sha256").update(payload).digest("hex");
}

function checkIntent(
	intent: OutboxIntent,
	scope: { runId: string; threadId: string },
): string {
	checkKey({ ...scope, actionId: intent.intentId });
	checkKey({ ...scope, actionId: intent.actionId });
	checkFixture(intent.kind);
	checkFixture(intent.target);
	if (intent.replay !== "idempotent" && intent.replay !== "reconcile")
		throw new Error("Invalid replay contract");
	return payloadHash(intent.payload);
}

const outboxColumns = `id, intent_id AS intentId, action_id AS actionId, run_id AS runId,
  thread_id AS threadId, workspace, kind, target, payload, payload_hash AS payloadHash,
  replay, created_at AS createdAt`;

export function getOutbox(db: Database, intentId: string): OutboxRecord | null {
	checkKey({ runId: "outbox", threadId: "query", actionId: intentId });
	const row = db
		.query<OutboxRow, [string]>(
			`SELECT ${outboxColumns} FROM outbox WHERE intent_id = ?`,
		)
		.get(intentId);
	if (!row) return null;
	if (
		checkIntent(row, row) !== row.payloadHash ||
		!Number.isSafeInteger(row.id) ||
		row.id <= 0 ||
		!Number.isFinite(Date.parse(row.createdAt))
	)
		throw new Error("Invalid outbox history");
	checkedText(row.workspace, "workspace", 4096);
	const attempts = new Map<string, OutboxAttempt>();
	const events = db
		.query<
			OutboxEvent,
			[string]
		>(`SELECT id, attempt_id AS attemptId, owner, epoch, state,
    actor, evidence_ref AS evidenceRef, created_at AS createdAt FROM outbox_events WHERE intent_id = ? ORDER BY id`)
		.all(intentId);
	for (const event of events) {
		checkKey({
			runId: row.runId,
			threadId: row.threadId,
			actionId: event.attemptId,
		});
		checkScope(event.owner);
		checkEpoch(event.epoch);
		checkActor(event.actor);
		checkedEvidence(event.evidenceRef);
		if (
			!Number.isSafeInteger(event.id) ||
			event.id <= 0 ||
			!Number.isFinite(Date.parse(event.createdAt))
		)
			throw new Error("Invalid outbox event");
		const previous = attempts.get(event.attemptId);
		if (event.state === "dispatched") {
			if (
				previous ||
				[...attempts.values()].some(
					(a) =>
						a.state === "applied" ||
						(row.replay === "reconcile" && a.state !== "not-applied"),
				)
			)
				throw new Error("Invalid outbox dispatch history");
		} else if (
			!previous ||
			previous.owner !== event.owner ||
			previous.epoch !== event.epoch ||
			!["dispatched", "unknown"].includes(previous.state) ||
			!["applied", "unknown", "not-applied"].includes(event.state)
		) {
			throw new Error("Invalid outbox observation history");
		}
		attempts.set(event.attemptId, {
			attemptId: event.attemptId,
			owner: event.owner,
			epoch: event.epoch,
			state: event.state,
			evidenceRef: event.evidenceRef,
		});
	}
	const values = [...attempts.values()];
	let state: OutboxRecord["state"] = values.some((a) => a.state === "applied")
		? "applied"
		: values.some((a) => a.state === "unknown")
			? "unknown"
			: values.some((a) => a.state === "dispatched")
				? "dispatched"
				: "pending";
	const denials = db
		.query<
			{ auditId: number },
			[string, string, string]
		>(`SELECT d.audit_id AS auditId FROM kill_denials d JOIN audit a ON a.id = d.audit_id
    WHERE a.run_id = ? AND a.thread_id = ? AND a.action_id = ?`)
		.all(row.runId, row.threadId, row.actionId);
	if (denials.length) {
		// The shared history reader proves terminal kill denial and absence of any outbox attempt.
		getAction(db, {
			runId: row.runId,
			threadId: row.threadId,
			actionId: row.actionId,
		});
		state = "cancelled";
	}
	if (
		state !== "applied" &&
		db
			.query<unknown, [string]>(
				"SELECT 1 FROM outbox_cancellations WHERE intent_id = ?",
			)
			.get(row.intentId)
	)
		state = "cancelled";
	return { ...row, state, attempts: values };
}

function requireOutbox(db: Database, intentId: string): OutboxRecord {
	const record = getOutbox(db, intentId);
	if (!record) throw new Error("Outbox intent not found");
	return record;
}

function checkOutboxAction(
	db: Database,
	ctx: WriteContext,
	actionId: string,
): ActionAuditEntry {
	const action = getAction(db, {
		runId: ctx.runId,
		threadId: ctx.threadId,
		actionId,
	});
	if (!action || action.decision !== "allowed" || action.outcome !== "pending")
		throw new Error("Outbox requires an allowed unresolved action");
	return action;
}

export function enqueueOutbox(
	db: Database,
	ctx: WriteContext,
	args: OutboxIntent,
): OutboxRecord {
	if (!db.inTransaction)
		throw new Error("Enqueue requires the business transaction");
	writeGate(db, ctx);
	checkFields(args, [
		"intentId",
		"actionId",
		"kind",
		"target",
		"payload",
		"replay",
	]);
	const hash = checkIntent(args, ctx);
	checkOutboxAction(db, ctx, args.actionId);
	const previous = getOutbox(db, args.intentId);
	if (previous) {
		if (
			previous.runId !== ctx.runId ||
			previous.threadId !== ctx.threadId ||
			previous.workspace !== ctx.workspace ||
			previous.actionId !== args.actionId ||
			previous.kind !== args.kind ||
			previous.target !== args.target ||
			previous.payload !== args.payload ||
			previous.replay !== args.replay
		)
			throw new Error("Intent already bound to different content");
		return previous;
	}
	db.query(`INSERT INTO outbox (intent_id, action_id, run_id, thread_id, workspace, kind, target, payload, payload_hash, replay)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
		args.intentId,
		args.actionId,
		ctx.runId,
		ctx.threadId,
		ctx.workspace,
		args.kind,
		args.target,
		args.payload,
		hash,
		args.replay,
	);
	return requireOutbox(db, args.intentId);
}

export function listUnresolvedOutbox(
	db: Database,
	args: { runId: string; threadId?: string; workspace?: string },
): OutboxRecord[] {
	checkFields(args, ["runId", "threadId", "workspace"]);
	checkScope(args.runId);
	if (args.threadId !== undefined) checkScope(args.threadId);
	if (args.workspace !== undefined)
		checkedText(args.workspace, "workspace", 4096);
	// shortcut: validate scoped intent histories; add a verified projection only when measured backlog requires it.
	return db
		.query<
			{ intentId: string },
			[string, string | null, string | null, string | null, string | null]
		>(
			`SELECT intent_id AS intentId FROM outbox WHERE run_id = ? AND (? IS NULL OR thread_id = ?)
     AND (? IS NULL OR workspace = ?) ORDER BY id`,
		)
		.all(
			args.runId,
			args.threadId ?? null,
			args.threadId ?? null,
			args.workspace ?? null,
			args.workspace ?? null,
		)
		.map((row) => requireOutbox(db, row.intentId))
		.filter((row) => row.state !== "applied" && row.state !== "cancelled");
}

function insertOutboxEvent(
	db: Database,
	intentId: string,
	attempt: OutboxAttempt,
	actor: string,
): void {
	db.query(`INSERT INTO outbox_events (intent_id, attempt_id, state, owner, epoch, actor, evidence_ref)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
		intentId,
		attempt.attemptId,
		attempt.state,
		attempt.owner,
		attempt.epoch,
		actor,
		attempt.evidenceRef,
	);
}

function observeOutbox(
	db: Database,
	args: {
		intentId: string;
		attemptId: string;
		outcome: OutboxObservation;
		actor: string;
		evidenceRef: string;
	},
): OutboxRecord {
	if (!["applied", "unknown", "not-applied"].includes(args.outcome))
		throw new Error("Invalid outbox observation");
	checkActor(args.actor);
	checkedEvidence(args.evidenceRef);
	return db
		.transaction(() => {
			const row = requireOutbox(db, args.intentId);
			const attempt = row.attempts.find((a) => a.attemptId === args.attemptId);
			if (!attempt) throw new Error("Dispatch attempt not found");
			if (["applied", "not-applied"].includes(attempt.state)) {
				if (attempt.state !== args.outcome)
					throw new Error("Conflicting terminal observation");
				return row;
			}
			insertOutboxEvent(
				db,
				row.intentId,
				{ ...attempt, state: args.outcome, evidenceRef: args.evidenceRef },
				args.actor,
			);
			return requireOutbox(db, row.intentId);
		})
		.immediate();
}

export function reconcileOutbox(
	db: Database,
	args: {
		intentId: string;
		attemptId: string;
		outcome: OutboxObservation;
		actor: string;
		evidenceRef: string;
	},
): OutboxRecord {
	checkFields(args, [
		"intentId",
		"attemptId",
		"outcome",
		"actor",
		"evidenceRef",
	]);
	checkActor(args.actor);
	if (!args.actor.startsWith("human:"))
		throw new Error("Trusted human reconciliation required");
	checkKey({
		runId: "outbox",
		threadId: "reconcile",
		actionId: args.attemptId,
	});
	return observeOutbox(db, args);
}

/**
 * Trusted-human cancellation of an unresolved intent: records that the
 * operator abandons the intent without replay. Cancellation makes no
 * claim about target state (unlike applied/not-applied reconciliation);
 * applied intents refuse. Idempotent once derived-cancelled.
 */
export function cancelOutbox(
	db: Database,
	ctx: WriteContext,
	args: { intentId: string; actor: string; evidenceRef: string },
): OutboxRecord {
	checkFields(args, ["intentId", "actor", "evidenceRef"]);
	checkActor(args.actor);
	if (!args.actor.startsWith("human:"))
		throw new Error("Trusted human cancellation required");
	if (!checkedEvidence(args.evidenceRef))
		throw new Error("Invalid evidence reference");
	const evidenceRef = args.evidenceRef;
	return db
		.transaction(() => {
			writeGate(db, ctx);
			const row = requireOutbox(db, args.intentId);
			if (
				row.runId !== ctx.runId ||
				row.threadId !== ctx.threadId ||
				row.workspace !== ctx.workspace
			)
				throw new Error("Intent does not belong to the gate context");
			if (row.attempts.some((a) => a.state === "applied"))
				throw new Error("Intent already applied; cancellation refused");
			if (row.state === "cancelled") return row;
			db.query(
				"INSERT INTO outbox_cancellations (intent_id, actor, evidence_ref) VALUES (?, ?, ?)",
			).run(row.intentId, args.actor, evidenceRef);
			return requireOutbox(db, row.intentId);
		})
		.immediate();
}

export interface SyntheticOutboxAdapter {
	synthetic: true;
	kind: string;
	target: string;
	replay: OutboxReplay;
	execute: (
		intent: OutboxRecord,
		attemptId: string,
	) => Promise<{ outcome: "applied" | "unknown"; evidenceRef: string }>;
}

function relayCursor(db: Database, ctx: WriteContext): number {
	const id =
		db
			.query<{ lastId: number }, [string, string, string]>(
				"SELECT last_id AS lastId FROM relay_cursors WHERE run_id = ? AND thread_id = ? AND workspace = ?",
			)
			.get(ctx.runId, ctx.threadId, ctx.workspace)?.lastId ?? 0;
	if (!Number.isSafeInteger(id) || id < 0)
		throw new Error("Invalid relay cursor");
	return id;
}

export async function relayBatch(
	db: Database,
	context: WriteContext,
	policy: RelayPolicy,
	adapter: SyntheticOutboxAdapter,
	limit = 10,
): Promise<{ cursor: number; results: OutboxRecord[] }> {
	if (db.inTransaction) throw new Error("Relay must run outside a transaction");
	if (!Number.isInteger(limit) || limit < 1 || limit > 100)
		throw new Error("Invalid relay limit");
	checkFields(adapter, ["synthetic", "kind", "target", "replay", "execute"]);
	if (
		adapter.synthetic !== true ||
		typeof adapter.execute !== "function" ||
		!["idempotent", "reconcile"].includes(adapter.replay)
	)
		throw new Error("Synthetic adapter required");
	checkFixture(adapter.kind);
	checkFixture(adapter.target);
	const { kind, target, replay, execute } = adapter;
	const ctx = { ...context };
	checkWriteContext(ctx);
	if (isKilled(db, ctx.runId)) throw new Error("Effect gate denied: killed");
	const pending = listUnresolvedOutbox(db, {
		runId: ctx.runId,
		threadId: ctx.threadId,
		workspace: ctx.workspace,
	})
		.filter((row) => row.kind === kind && row.target === target)
		.slice(0, limit);
	if (!pending.length) db.transaction(() => writeGate(db, ctx)).immediate();
	const results: OutboxRecord[] = [];
	for (const candidate of pending) {
		const intentId = candidate.intentId;
		const admission = db
			.transaction(() => {
				if (isKilled(db, ctx.runId))
					throw new Error("Effect gate denied: killed");
				relayCursor(db, ctx);
				const current = requireOutbox(db, intentId);
				if (current.state === "applied" || current.state === "cancelled")
					return null;
				if (current.replay !== replay)
					throw new Error("Replay contract mismatch");
				if (
					replay === "reconcile" &&
					current.attempts.some((a) => a.state !== "not-applied")
				)
					throw new Error("Target reconciliation required before replay");
				const action = checkOutboxAction(db, ctx, current.actionId);
				const authorization = authorize(
					db,
					{
						context: ctx,
						tool: current.kind,
						targets: [current.target],
						targetType: "opaque",
						deadlineMs: policy.deadlineMs,
						...(policy.parentDeadlineMs === undefined
							? {}
							: { parentDeadlineMs: policy.parentDeadlineMs }),
						authority: policy.authority,
						tier: action.tier,
						actionClass: "mutation",
						production: false,
						dataEgress: false,
					},
					policy,
				);
				if (authorization.decision !== "allow")
					return { denied: authorization };
				const attempt: OutboxAttempt = {
					attemptId: randomUUID(),
					owner: ctx.owner,
					epoch: ctx.epoch,
					state: "dispatched",
					evidenceRef: "trace:synthetic-dispatch-admitted",
				};
				insertOutboxEvent(db, intentId, attempt, "system:outbox");
				db.query(`INSERT INTO relay_cursors (run_id, thread_id, workspace, last_id) VALUES (?, ?, ?, ?)
        ON CONFLICT(run_id,thread_id,workspace) DO UPDATE SET last_id = max(last_id, excluded.last_id)`).run(
					ctx.runId,
					ctx.threadId,
					ctx.workspace,
					current.id,
				);
				return {
					row: requireOutbox(db, intentId),
					attemptId: attempt.attemptId,
				};
			})
			.immediate();
		if (!admission) continue;
		if ("denied" in admission)
			throw new Error(
				`Effect gate ${admission.denied.decision}: ${admission.denied.reason}`,
			);
		let observation: { outcome: "applied" | "unknown"; evidenceRef: string };
		try {
			observation = await execute(
				Object.freeze(admission.row),
				admission.attemptId,
			);
			checkFields(observation, ["outcome", "evidenceRef"]);
			if (
				observation.outcome !== "applied" &&
				observation.outcome !== "unknown"
			)
				throw new Error("Invalid target result");
			checkedEvidence(observation.evidenceRef);
		} catch {
			observation = {
				outcome: "unknown",
				evidenceRef: "trace:synthetic-adapter-unconfirmed",
			};
		}
		results.push(
			observeOutbox(db, {
				intentId,
				attemptId: admission.attemptId,
				outcome: observation.outcome,
				evidenceRef: observation.evidenceRef,
				actor: "system:outbox",
			}),
		);
		if (observation.outcome === "unknown") break;
	}
	return { cursor: relayCursor(db, ctx), results };
}

export interface KillInput {
	scope: string;
	actor: string;
	reason: string;
	evidenceRef: string;
	synthetic: true;
}
export interface KillLatch {
	scope: string;
	engagedAt: string;
	actor: string;
	reason: string;
	eventId: number | null;
}
interface KillEvent {
	id: number;
	tier: string;
	operationId: string;
	scope: string;
	kind: "engage" | "reset";
	stage: "requested" | "allowed" | "completed";
	actor: string;
	reason: string;
	evidenceRef: string;
	cleanupRef: string | null;
	previousLatch: string | null;
	createdAt: string;
}
const killEventColumns = `id, tier, operation_id AS operationId, scope, kind, stage, actor, reason,
  evidence_ref AS evidenceRef, cleanup_ref AS cleanupRef, previous_latch AS previousLatch, created_at AS createdAt`;

function killRun(scope: string): string | null {
	if (scope === "global") return null;
	if (typeof scope !== "string" || !scope.startsWith("run:"))
		throw new Error("Invalid kill scope");
	const runId = scope.slice(4);
	checkScope(runId);
	return runId;
}

function checkControl(args: KillInput): void {
	killRun(args.scope);
	checkActor(args.actor);
	if (!args.actor.startsWith("human:") || args.synthetic !== true)
		throw new Error("Trusted human synthetic control required");
	checkedText(args.reason, "kill reason", 4096);
	checkedEvidence(args.evidenceRef);
}

function readKillEvent(db: Database, eventId: number): KillEvent {
	if (!Number.isSafeInteger(eventId) || eventId <= 0)
		throw new Error("Invalid kill history");
	const event = db
		.query<KillEvent, [number]>(
			`SELECT ${killEventColumns} FROM kill_events WHERE id = ?`,
		)
		.get(eventId);
	if (!event) throw new Error("Kill history not found");
	const rows = db
		.query<KillEvent, [string]>(
			`SELECT ${killEventColumns} FROM kill_events WHERE operation_id = ? ORDER BY id`,
		)
		.all(event.operationId);
	checkKey({
		runId: "control",
		threadId: "history",
		actionId: event.operationId,
	});
	killRun(event.scope);
	checkActor(event.actor);
	checkedText(event.reason, "kill reason", 4096);
	checkedEvidence(event.evidenceRef);
	if (event.cleanupRef !== null) checkedEvidence(event.cleanupRef);
	const metadata = (row: KillEvent) =>
		JSON.stringify([
			row.tier,
			row.operationId,
			row.scope,
			row.kind,
			row.actor,
			row.reason,
			row.evidenceRef,
			row.cleanupRef,
			row.previousLatch,
		]);
	if (
		rows.length !== 3 ||
		rows[2]?.id !== eventId ||
		event.tier !== "critical" ||
		!event.actor.startsWith("human:") ||
		!["engage", "reset"].includes(event.kind) ||
		(event.kind === "reset" && event.cleanupRef === null) ||
		rows.some(
			(row, index) =>
				row.stage !== ["requested", "allowed", "completed"][index] ||
				metadata(row) !== metadata(event) ||
				!Number.isSafeInteger(row.id) ||
				row.id <= 0 ||
				!Number.isFinite(Date.parse(row.createdAt)),
		)
	)
		throw new Error("Invalid kill control triple");
	return event;
}

function readKillLatch(db: Database, scope: string): KillLatch | null {
	const row = db
		.query<KillLatch, [string]>(
			"SELECT scope, engaged_at AS engagedAt, actor, reason, event_id AS eventId FROM kills WHERE scope = ?",
		)
		.get(scope);
	if (row && row.eventId !== null) {
		const event = readKillEvent(db, row.eventId);
		if (
			event.kind !== "engage" ||
			event.scope !== row.scope ||
			event.actor !== row.actor ||
			event.reason !== row.reason ||
			event.createdAt !== row.engagedAt
		)
			throw new Error("Kill latch history mismatch");
	}
	return row;
}

export function getKillStatus(
	db: Database,
	runId?: string,
): { global: KillLatch | null; run: KillLatch | null; blocked: boolean } {
	if (runId !== undefined) checkScope(runId);
	return db.transaction(() => {
		const global = readKillLatch(db, "global");
		const run = runId === undefined ? null : readKillLatch(db, `run:${runId}`);
		return { global, run, blocked: global !== null || run !== null };
	})();
}

function recordKillOperation(
	db: Database,
	args: KillInput,
	kind: "engage" | "reset",
	previous: KillLatch | null,
	cleanupRef: string | null = null,
): KillEvent {
	const operationId = randomUUID();
	let completedId = 0;
	for (const stage of ["requested", "allowed", "completed"]) {
		const row = db
			.query<{ id: number }, (string | null)[]>(`INSERT INTO kill_events
      (operation_id, scope, kind, stage, actor, reason, evidence_ref, cleanup_ref, previous_latch)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
			.get(
				operationId,
				args.scope,
				kind,
				stage,
				args.actor,
				args.reason,
				args.evidenceRef,
				cleanupRef,
				previous ? JSON.stringify(previous) : null,
			);
		if (!row) throw new Error("Failed to record kill control");
		completedId = row.id;
	}
	return readKillEvent(db, completedId);
}

export function engageKill(
	db: Database,
	args: KillInput,
): {
	latch: KillLatch;
	revokedLeases: number;
	ungrantableLeases: number;
	alreadyEngaged: boolean;
} {
	if (db.inTransaction)
		throw new Error("Kill control requires no caller transaction");
	checkFields(args, ["scope", "actor", "reason", "evidenceRef", "synthetic"]);
	checkControl(args);
	const runId = killRun(args.scope);
	return db
		.transaction(() => {
			const previous = readKillLatch(db, args.scope);
			if (previous?.eventId)
				return {
					latch: previous,
					revokedLeases: 0,
					ungrantableLeases: 0,
					alreadyEngaged: true,
				};
			const event = recordKillOperation(db, args, "engage", previous);
			const actions = scopedKillActions(db, runId);
			for (const row of scopedKillOutbox(db, runId))
				requireOutbox(db, row.intentId);
			listDomains(db, runId === null ? {} : { runId });
			const leases = db
				.query<{ epoch: number }, [string | null, string | null]>(
					"SELECT epoch FROM leases WHERE ? IS NULL OR run_id = ?",
				)
				.all(runId, runId);
			const ungrantableLeases = leases.filter(
				(lease) =>
					!Number.isSafeInteger(lease.epoch) ||
					lease.epoch <= 0 ||
					lease.epoch >= Number.MAX_SAFE_INTEGER,
			).length;
			// Scope the update directly: legacy SQLite TEXT PRIMARY KEY rows may have NULL keys.
			const revoked = db
				.query(`UPDATE leases SET epoch = CASE WHEN typeof(epoch) = 'integer' AND epoch > 0 AND epoch < ? THEN epoch + 1 ELSE epoch END,
        expires_at = 0 WHERE ? IS NULL OR run_id = ?`)
				.run(Number.MAX_SAFE_INTEGER, runId, runId);
			if (revoked.changes !== leases.length)
				throw new Error("Lease revocation incomplete");
			const latched = db
				.query(`INSERT INTO kills (scope, engaged_at, actor, reason, event_id) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(scope) DO UPDATE SET engaged_at=excluded.engaged_at, actor=excluded.actor, reason=excluded.reason, event_id=excluded.event_id`)
				.run(args.scope, event.createdAt, args.actor, args.reason, event.id);
			if (latched.changes !== 1)
				throw new Error("Failed to persist kill latch");
			for (const action of actions) {
				if (
					action.outcome === "pending" &&
					!hasEffectAdmission(db, action.runId, action.actionId)
				) {
					insertActionRow(
						db,
						{
							...action,
							actor: args.actor,
							decision: "denied",
							outcome: "not-executed",
							evidenceRef: `trace:kill-event-${event.id}`,
						},
						action,
						event.id,
					);
				}
			}
			const latch = readKillLatch(db, args.scope);
			if (!latch || latch.eventId !== event.id)
				throw new Error("Failed to latch kill");
			return {
				latch,
				revokedLeases: leases.length,
				ungrantableLeases,
				alreadyEngaged: false,
			};
		})
		.immediate();
}

// Even an orphan observation refutes automatic non-execution; never filter to dispatch rows alone.
function hasEffectAdmission(
	db: Database,
	runId: string,
	actionId: string,
): boolean {
	return (
		db
			.query<
				{ id: number },
				[string, string, string, string, string, string, string]
			>(`SELECT e.id FROM outbox_events e JOIN outbox o ON o.intent_id = e.intent_id
    WHERE o.run_id = ? AND o.action_id = ?
    UNION ALL SELECT 1 FROM domains WHERE run_id=? AND domain_id=?
    UNION ALL SELECT 1 FROM deploy_gate_events WHERE chain_action_id = ? AND gate = 'execute'
    -- shortcut: target-string coupling to src/deploy.ts stepTargetFor; add parent_action_id if other child actions share this pattern.
    UNION ALL SELECT 1 FROM outbox o
      JOIN deploy_chains c ON c.run_id = o.run_id
      JOIN outbox_events e ON e.intent_id = o.intent_id
      WHERE c.run_id = ? AND c.action_id = ?
        AND o.kind = 'fixture:deploy.step'
        AND o.target LIKE 'fixture:deploy:' || c.environment || ':' || c.action_id || ':%'
    LIMIT 1`)
			.get(runId, actionId, runId, actionId, actionId, runId, actionId) !== null
	);
}

function validateKillDenial(
	db: Database,
	action: Omit<ActionAuditEntry, "id" | "createdAt">,
	eventId: number,
): void {
	const event = readKillEvent(db, eventId);
	if (
		event.kind !== "engage" ||
		(event.scope !== "global" && event.scope !== `run:${action.runId}`) ||
		action.actor !== event.actor ||
		action.evidenceRef !== `trace:kill-event-${event.id}` ||
		action.decision !== "denied" ||
		action.outcome !== "not-executed" ||
		hasEffectAdmission(db, action.runId, action.actionId)
	)
		throw new Error("Invalid kill denial proof");
}

function scopedKillActions(
	db: Database,
	runId: string | null,
): ActionAuditEntry[] {
	const runs =
		runId === null
			? db
					.query<
						{ runId: string },
						[]
					>(`SELECT DISTINCT run_id AS runId FROM audit WHERE
    thread_id IS NOT NULL OR action_id IS NOT NULL OR actor IS NOT NULL OR tier IS NOT NULL ORDER BY run_id`)
					.all()
					.map((row) => row.runId)
			: [runId];
	return runs.flatMap((run) => [...readActions(db, run).values()]);
}

function scopedKillOutbox(
	db: Database,
	runId: string | null,
): { intentId: string }[] {
	return db
		.query<{ intentId: string }, [string | null, string | null]>(
			"SELECT intent_id AS intentId FROM outbox WHERE ? IS NULL OR run_id = ? ORDER BY id",
		)
		.all(runId, runId);
}

function hasPendingActions(actions: readonly ActionAuditEntry[]): boolean {
	return actions.some((action) => action.outcome === "pending");
}

function hasUnresolvedOutboxAttempts(outbox: readonly OutboxRecord[]): boolean {
	return outbox.some((row) =>
		row.attempts.some(
			(attempt) =>
				attempt.state === "dispatched" || attempt.state === "unknown",
		),
	);
}

export interface KillResetPlan {
	scope: string;
	latchEventId: number;
	snapshotHash: string;
	blocked: boolean;
	actions: ActionAuditEntry[];
	outbox: OutboxRecord[];
	leases: Lease[];
	legacyAuditCount: number;
	legacyTransitionCount: number;
	domains: DomainRecord[];
}

function buildKillResetPlan(db: Database, scope: string): KillResetPlan {
	const runId = killRun(scope);
	const domains = listDomains(db, runId === null ? {} : { runId });
	const latch = readKillLatch(db, scope);
	if (!latch) throw new Error("Kill is not engaged");
	if (latch.eventId === null)
		throw new Error("Re-engage legacy kill before reset");
	const actions = scopedKillActions(db, runId);
	const outbox = scopedKillOutbox(db, runId).map((row) =>
		requireOutbox(db, row.intentId),
	);
	const leases = db
		.query<
			Lease,
			[string | null, string | null]
		>(`SELECT workspace, owner, epoch, run_id AS runId,
    acquired_at AS acquiredAt, expires_at AS expiresAt FROM leases WHERE ? IS NULL OR run_id = ? ORDER BY workspace`)
		.all(runId, runId);
	const latches = db
		.query<
			KillLatch,
			[string | null, string]
		>(`SELECT scope, engaged_at AS engagedAt, actor, reason, event_id AS eventId
    FROM kills WHERE ? IS NULL OR scope = 'global' OR scope = ? ORDER BY scope`)
		.all(runId, scope);
	for (const active of latches) readKillLatch(db, active.scope);
	const controls = db
		.query<
			KillEvent,
			[string | null, string]
		>(`SELECT ${killEventColumns} FROM kill_events
    WHERE ? IS NULL OR scope = 'global' OR scope = ? ORDER BY id`)
		.all(runId, scope);
	const operations = new Map<string, number>();
	for (const event of controls) operations.set(event.operationId, event.id);
	for (const id of operations.values()) readKillEvent(db, id);
	const audit = db
		.query<Record<string, unknown>, [string | null, string | null]>(
			"SELECT * FROM audit WHERE ? IS NULL OR run_id = ? ORDER BY id",
		)
		.all(runId, runId);
	const transitions = db
		.query<Record<string, unknown>, [string | null, string | null]>(
			"SELECT * FROM transitions WHERE ? IS NULL OR run_id = ? ORDER BY id",
		)
		.all(runId, runId);
	const events = db
		.query<
			Record<string, unknown>,
			[string | null, string | null]
		>(`SELECT e.* FROM outbox_events e JOIN outbox o ON o.intent_id = e.intent_id
    WHERE ? IS NULL OR o.run_id = ? ORDER BY e.id`)
		.all(runId, runId);
	const cursors = db
		.query<Record<string, unknown>, [string | null, string | null]>(
			"SELECT * FROM relay_cursors WHERE ? IS NULL OR run_id = ? ORDER BY run_id,thread_id,workspace",
		)
		.all(runId, runId);
	const snapshotHash = createHash("sha256")
		.update(
			JSON.stringify({
				scope,
				latch,
				actions,
				outbox,
				leases,
				latches,
				controls,
				audit,
				transitions,
				events,
				cursors,
				domains,
				runs: db
					.query<Record<string, unknown>, [string | null, string | null]>(
						"SELECT * FROM runs WHERE ? IS NULL OR run_id=? ORDER BY run_id",
					)
					.all(runId, runId),
				evidence: db
					.query<Record<string, unknown>, [string | null, string | null]>(
						"SELECT e.* FROM transition_evidence e JOIN transitions t ON t.id=e.transition_id WHERE ? IS NULL OR t.run_id=? ORDER BY e.transition_id,e.position",
					)
					.all(runId, runId),
			}),
		)
		.digest("hex");
	const blocked =
		domains.some((domain) => domain.unresolved) ||
		hasPendingActions(actions) ||
		hasUnresolvedOutboxAttempts(outbox);
	return {
		scope,
		latchEventId: latch.eventId,
		snapshotHash,
		blocked,
		actions,
		outbox,
		leases,
		legacyAuditCount: audit.filter(
			(row) =>
				row.thread_id === null &&
				row.action_id === null &&
				row.actor === null &&
				row.tier === null,
		).length,
		legacyTransitionCount: transitions.filter((row) => row.thread_id === null)
			.length,
		domains,
	};
}

export function prepareKillReset(
	db: Database,
	args: { scope: string },
): KillResetPlan {
	checkFields(args, ["scope"]);
	killRun(args.scope);
	return db.transaction(() => buildKillResetPlan(db, args.scope))();
}

export function resetKill(
	db: Database,
	args: KillInput & { cleanupEvidenceRef: string; snapshotHash: string },
): { scope: string; eventId: number } {
	if (db.inTransaction)
		throw new Error("Kill control requires no caller transaction");
	checkFields(args, [
		"scope",
		"actor",
		"reason",
		"evidenceRef",
		"synthetic",
		"cleanupEvidenceRef",
		"snapshotHash",
	]);
	checkControl(args);
	checkedEvidence(args.cleanupEvidenceRef);
	if (
		typeof args.snapshotHash !== "string" ||
		!/^[0-9a-f]{64}$/.test(args.snapshotHash)
	)
		throw new Error("Invalid reset snapshot");
	return db
		.transaction(() => {
			const plan = buildKillResetPlan(db, args.scope);
			if (plan.snapshotHash !== args.snapshotHash)
				throw new Error("Reset plan is stale");
			if (plan.blocked)
				throw new Error("Reset requires unresolved work reconciliation");
			const latch = readKillLatch(db, args.scope);
			const event = recordKillOperation(
				db,
				args,
				"reset",
				latch,
				args.cleanupEvidenceRef,
			);
			const removed = db
				.query("DELETE FROM kills WHERE scope = ? AND event_id = ?")
				.run(args.scope, plan.latchEventId);
			if (removed.changes !== 1)
				throw new Error("Kill latch changed during reset");
			return { scope: args.scope, eventId: event.id };
		})
		.immediate();
}

export const OFFLINE_DOMAIN_PROFILE = Object.freeze({
	version: 1,
	image:
		"oven/bun@sha256:13b43f8bb2c63f5d89c56205c4279b85620363296a00ada33ff7ad568f3688e7",
	uid: 65532,
	gid: 65532,
	cpus: 2,
	memoryMiB: 4096,
	pids: 256,
	tmpMiB: 64,
	shmMiB: 64,
	maxWallMs: 1200000,
	readyTimeoutMs: 10000,
	stopGraceMs: 2000,
	inspectTimeoutMs: 5000,
	maxFrameBytes: 4096,
	maxOutputBytes: 65536,
	network: "none",
	readOnly: true,
	capabilities: "none",
	noNewPrivileges: true,
	logging: "none",
	restart: "no",
} as const);

export const OFFLINE_DOMAIN_PROFILE_V2 = Object.freeze({
	version: 2,
	backend: "crun",
	uid: 65532,
	gid: 65532,
	cpus: 2,
	memoryMiB: 4096,
	pids: 256,
	tmpMiB: 64,
	shmMiB: 64,
	maxWallMs: 1200000,
	readyTimeoutMs: 10000,
	stopGraceMs: 2000,
	inspectTimeoutMs: 5000,
	maxFrameBytes: 4096,
	maxOutputBytes: 65536,
	network: "none",
	readOnly: true,
	capabilities: "none",
	noNewPrivileges: true,
	logging: "none",
	restart: "no",
} as const);

export type DomainProfileV2 = typeof OFFLINE_DOMAIN_PROFILE_V2 & {
	artifactDigest: string;
};

export interface DomainConfig {
	inputRoot: string;
	workspaceRoot: string;
	workerSha256: string;
}
export interface DomainLaunchInput {
	domainId: string;
	endpoint: string;
	config: DomainConfig;
	deadlineMs: number;
	authority: EffectAuthority;
	profileVersion?: number;
	backend?: string;
	artifactDigest?: string;
	cgroupLeaf?: string;
}
type DomainKind =
	| "admitted"
	| "created"
	| "started"
	| "stop-requested"
	| "quiescent"
	| "unknown"
	| "not-created";
export type DomainObservation =
	| { kind: "created"; containerId: string; evidenceRef: string }
	| { kind: Exclude<DomainKind, "admitted" | "created">; evidenceRef: string };
export interface DomainEvent {
	id: number;
	domainId: string;
	kind: DomainKind;
	containerId: string | null;
	evidenceRef: string;
	createdAt: string;
}
interface DomainRow {
	domainId: string;
	runId: string;
	threadId: string;
	workspace: string;
	owner: string;
	epoch: number;
	profileVersion: number;
	backend: string | null;
	artifactDigest: string | null;
	cgroupLeaf: string | null;
	policyActionId: string;
	endpoint: string;
	config: string;
	configHash: string;
	deadlineMs: number;
	createdAt: string;
}
export const CGROUP_MOUNT = "/sys/fs/cgroup";

export interface DomainReconciliation {
	domainId: string;
	startedEventId: number;
	recoveryEventId: number;
	dev: string;
	ino: string;
	actor: string;
	evidenceRef: string;
	successorEpoch: number;
	createdAt: string;
}
export interface DirectReconcileInput {
	domainId: string;
	cgroupParent: string;
	controllerGone?: boolean;
	actor: string;
	evidenceRef: string;
	successorOwner: string;
	successorEpoch: number;
	expectedStartedEventId?: number;
	expectedRecoveryEventId?: number;
	nowMs?: number;
	/** Test seam only (fake sysfs parents); production never sets it. */
	allowFakeParent?: boolean;
}
export interface DomainRecord extends Omit<DomainRow, "config"> {
	config: DomainConfig;
	profile: typeof OFFLINE_DOMAIN_PROFILE | DomainProfileV2;
	events: DomainEvent[];
	containerId: string | null;
	unresolved: boolean;
	reconciliation: DomainReconciliation | null;
}
const domainColumns = `domain_id AS domainId,run_id AS runId,thread_id AS threadId,workspace,owner,epoch,
 profile_version AS profileVersion,backend,artifact_digest AS artifactDigest,cgroup_leaf AS cgroupLeaf,policy_action_id AS policyActionId,endpoint,config,config_hash AS configHash,deadline_ms AS deadlineMs,created_at AS createdAt`;

function domainRootsOverlap(a: string, b: string): boolean {
	return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}
function domainConfig(config: DomainConfig): DomainConfig {
	checkFields(config, ["inputRoot", "workspaceRoot", "workerSha256"]);
	for (const path of [config.inputRoot, config.workspaceRoot]) {
		checkedText(path, "domain path", 4096);
		if (!isAbsolute(path) || normalize(path) !== path || path.endsWith("/"))
			throw new Error("Invalid domain path");
	}
	if (domainRootsOverlap(config.inputRoot, config.workspaceRoot))
		throw new Error("Domain input and writable roots overlap");
	if (
		typeof config.workerSha256 !== "string" ||
		!/^[a-f0-9]{64}$/.test(config.workerSha256)
	)
		throw new Error("Invalid worker hash");
	return {
		inputRoot: config.inputRoot,
		workspaceRoot: config.workspaceRoot,
		workerSha256: config.workerSha256,
	};
}
function domainEndpoint(endpoint: string, profileVersion = 1): void {
	checkedText(endpoint, "domain endpoint", 4096);
	const scheme = profileVersion === 2 ? "crun://" : "unix://";
	if (profileVersion !== 1 && profileVersion !== 2)
		throw new Error("Invalid domain endpoint");
	const path = endpoint.slice(7);
	if (
		!endpoint.startsWith(scheme) ||
		!isAbsolute(path) ||
		normalize(path) !== path ||
		path === "/"
	)
		throw new Error("Invalid domain endpoint");
}
function domainV2Fields(input: DomainLaunchInput): {
	backend: string;
	artifactDigest: string;
	cgroupLeaf: string;
} {
	if (input.backend !== "crun") throw new Error("Invalid domain backend");
	const artifactDigest = checkedText(
		input.artifactDigest,
		"domain artifact",
		80,
	);
	if (!/^sha256:[a-f0-9]{64}$/.test(artifactDigest))
		throw new Error("Invalid domain artifact");
	const cgroupLeaf = checkedText(input.cgroupLeaf, "domain cgroup leaf", 64);
	if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(cgroupLeaf))
		throw new Error("Invalid domain cgroup leaf");
	return { backend: "crun", artifactDigest, cgroupLeaf };
}

export {
	domainConfig as validateDomainConfig,
	domainEndpoint as validateDomainEndpoint,
};

function domainProfileFor(
	row: Pick<DomainRow, "profileVersion" | "artifactDigest">,
): DomainRecord["profile"] {
	if (row.profileVersion === 1) return OFFLINE_DOMAIN_PROFILE;
	if (row.profileVersion === 2 && typeof row.artifactDigest === "string")
		return Object.freeze({
			...OFFLINE_DOMAIN_PROFILE_V2,
			artifactDigest: row.artifactDigest,
		});
	throw new Error("Invalid domain profile");
}
function domainHash(
	row: Omit<DomainRow, "createdAt" | "configHash" | "policyActionId">,
): string {
	const profile = domainProfileFor(row);
	// v1 hash inputs are frozen byte-for-byte so existing histories verify.
	const fields =
		row.profileVersion === 1
			? [
					OFFLINE_DOMAIN_PROFILE,
					row.domainId,
					row.runId,
					row.threadId,
					row.workspace,
					row.owner,
					row.epoch,
					row.endpoint,
					row.config,
					row.deadlineMs,
				]
			: [
					profile,
					row.domainId,
					row.runId,
					row.threadId,
					row.workspace,
					row.owner,
					row.epoch,
					row.endpoint,
					row.config,
					row.deadlineMs,
					row.backend,
					row.artifactDigest,
					row.cgroupLeaf,
				];
	return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}
function checkDomainStep(
	events: readonly DomainEvent[],
	event: Pick<DomainEvent, "kind" | "containerId" | "evidenceRef">,
): void {
	checkedEvidence(event.evidenceRef);
	if (!events.length) {
		if (event.kind !== "admitted" || event.containerId !== null)
			throw new Error("Invalid domain admission history");
		return;
	}
	if (
		![
			"created",
			"started",
			"stop-requested",
			"quiescent",
			"unknown",
			"not-created",
		].includes(event.kind)
	)
		throw new Error("Invalid domain observation");
	const bound = events.find((e) => e.kind === "created");
	if (event.kind === "created") {
		if (
			bound ||
			typeof event.containerId !== "string" ||
			!/^[a-f0-9]{64}$/.test(event.containerId)
		)
			throw new Error("Invalid domain container binding");
	} else if (event.containerId !== null)
		throw new Error("Invalid domain container binding");
	if (
		(["started", "quiescent"].includes(event.kind) && !bound) ||
		(event.kind === "not-created" && bound)
	)
		throw new Error("Invalid domain observation order");
	if (
		["quiescent", "not-created"].includes(events.at(-1)!.kind) &&
		!["created", "started", "unknown"].includes(event.kind)
	)
		throw new Error("Domain already quiescent");
}
function insertDomainEvent(
	db: Database,
	domainId: string,
	kind: DomainKind,
	containerId: string | null,
	evidenceRef: string,
): void {
	const result = db
		.query(
			"INSERT INTO domain_events(domain_id,kind,container_id,evidence_ref) VALUES (?,?,?,?)",
		)
		.run(domainId, kind, containerId, evidenceRef);
	if (result.changes !== 1)
		throw new Error("Failed to persist domain observation");
}
function readDomain(db: Database, domainId: string): DomainRecord | null {
	checkKey({ runId: "domain", threadId: "domain", actionId: domainId });
	const row = db
		.query<DomainRow, [string]>(
			`SELECT ${domainColumns} FROM domains WHERE domain_id=?`,
		)
		.get(domainId);
	if (!row) return null;
	checkWriteContext({
		runId: row.runId,
		threadId: row.threadId,
		workspace: row.workspace,
		owner: row.owner,
		epoch: row.epoch,
		nowMs: 0,
	});
	if (!db.query("SELECT 1 FROM runs WHERE run_id=?").get(row.runId))
		throw new Error("Missing domain registered run");
	if (row.profileVersion !== 1 && row.profileVersion !== 2)
		throw new Error("Invalid domain history");
	domainEndpoint(row.endpoint, row.profileVersion);
	checkedTime(row.deadlineMs);
	let config: DomainConfig;
	try {
		config = domainConfig(JSON.parse(row.config));
	} catch {
		throw new Error("Invalid domain configuration history");
	}
	if (row.profileVersion === 1) {
		if (
			row.backend !== null ||
			row.artifactDigest !== null ||
			row.cgroupLeaf !== null
		)
			throw new Error("Invalid domain history");
	} else {
		try {
			domainV2Fields({
				backend: row.backend ?? undefined,
				artifactDigest: row.artifactDigest ?? undefined,
				cgroupLeaf: row.cgroupLeaf ?? undefined,
			} as DomainLaunchInput);
		} catch {
			throw new Error("Invalid domain history");
		}
	}
	if (
		JSON.stringify(config) !== row.config ||
		domainHash(row) !== row.configHash ||
		!Number.isFinite(Date.parse(row.createdAt))
	)
		throw new Error("Invalid domain history");
	const key = { runId: row.runId, threadId: row.threadId };
	const action = getAction(db, { ...key, actionId: row.domainId });
	const policy = getAction(db, { ...key, actionId: row.policyActionId });
	const policyDigest = createHash("sha256")
		.update(JSON.stringify(["runner.launch", "opaque", [row.configHash]]))
		.digest("hex");
	if (
		!action ||
		action.action !== `runner.launch:${row.configHash}` ||
		action.decision !== "allowed" ||
		action.tier !== "high-risk" ||
		!policy ||
		policy.action !== `policy:${policyDigest}` ||
		policy.decision !== "allowed" ||
		policy.outcome !== "completed"
	)
		throw new Error("Invalid domain admission audit");
	const admission = db
		.query<ActionAuditEntry, [string, string]>(
			`SELECT ${actionColumns} FROM audit WHERE run_id=? AND action_id=? ORDER BY id LIMIT 2`,
		)
		.all(row.runId, row.domainId);
	if (
		admission.length !== 2 ||
		admission[0]!.actor !== "system:supervisor" ||
		admission[0]!.evidenceRef !== `trace:domain-config:${row.configHash}` ||
		admission[1]!.actor !== "system:policy" ||
		admission[1]!.decision !== "allowed" ||
		admission[1]!.evidenceRef !== `trace:policy-audit:${row.policyActionId}` ||
		policy.id >= admission[0]!.id
	)
		throw new Error("Invalid domain admission audit");
	const events = db
		.query<DomainEvent, [string]>(
			"SELECT id,domain_id AS domainId,kind,container_id AS containerId,evidence_ref AS evidenceRef,created_at AS createdAt FROM domain_events WHERE domain_id=? ORDER BY id",
		)
		.all(domainId);
	const seen: DomainEvent[] = [];
	for (const event of events) {
		if (
			!Number.isSafeInteger(event.id) ||
			event.id <= 0 ||
			!Number.isFinite(Date.parse(event.createdAt))
		)
			throw new Error("Invalid domain event history");
		checkDomainStep(seen, event);
		seen.push(event);
	}
	if (!events.length) throw new Error("Missing domain admission history");
	if (events[0]!.evidenceRef !== `trace:domain-config:${row.configHash}`)
		throw new Error("Invalid domain admission evidence");
	const reconciliation =
		db
			.query<DomainReconciliation, [string]>(
				`SELECT domain_id AS domainId, started_event_id AS startedEventId,
         recovery_event_id AS recoveryEventId, dev, ino, actor,
         evidence_ref AS evidenceRef, successor_epoch AS successorEpoch,
         created_at AS createdAt
         FROM domain_reconciliations WHERE domain_id=?`,
			)
			.get(domainId) ?? null;
	if (reconciliation) {
		if (row.profileVersion !== 2 || row.backend !== "crun")
			throw new Error("Invalid domain reconciliation profile");
		checkActor(reconciliation.actor);
		if (!reconciliation.actor.startsWith("human:"))
			throw new Error("Invalid domain reconciliation actor");
		checkedEvidence(reconciliation.evidenceRef);
		if (
			!/^\d{1,32}$/.test(reconciliation.dev) ||
			!/^\d{1,32}$/.test(reconciliation.ino) ||
			!Number.isSafeInteger(reconciliation.successorEpoch) ||
			reconciliation.successorEpoch <= row.epoch ||
			!Number.isFinite(Date.parse(reconciliation.createdAt))
		)
			throw new Error("Invalid domain reconciliation metadata");
		const startedEvent = events.find(
			(e) => e.id === reconciliation.startedEventId,
		);
		const recoveryEvent = events.find(
			(e) => e.id === reconciliation.recoveryEventId,
		);
		if (
			!startedEvent ||
			startedEvent.kind !== "started" ||
			startedEvent.evidenceRef !==
				`trace:direct-started:leaf:${reconciliation.dev}:${reconciliation.ino}` ||
			!recoveryEvent ||
			recoveryEvent.kind !== "unknown" ||
			recoveryEvent.evidenceRef !==
				`trace:direct-recovered-stopped:leaf:${reconciliation.dev}:${reconciliation.ino}` ||
			recoveryEvent.id <= startedEvent.id
		)
			throw new Error("Invalid domain reconciliation binding");
	}
	return {
		...row,
		config,
		profile: domainProfileFor(row),
		events,
		containerId: events.find((e) => e.kind === "created")?.containerId ?? null,
		unresolved: !["quiescent", "not-created"].includes(events.at(-1)!.kind),
		reconciliation,
	};
}

export function isDomainAdmissionFenced(domain: DomainRecord): boolean {
	if (!domain.unresolved) return false;
	if (!domain.reconciliation) return true;
	return domain.events.at(-1)!.id !== domain.reconciliation.recoveryEventId;
}

function affectedWorkspaceRuns(db: Database, domain: DomainRecord): string[] {
	const runs = new Set<string>([domain.runId]);
	for (const row of db
		.query<{ runId: string | null }, [string]>(
			"SELECT run_id AS runId FROM leases WHERE workspace = ? AND run_id IS NOT NULL",
		)
		.all(domain.workspace)) {
		if (row.runId) runs.add(row.runId);
	}
	for (const row of db
		.query<{ runId: string }, [string]>(
			"SELECT DISTINCT run_id AS runId FROM outbox WHERE workspace = ?",
		)
		.all(domain.workspace)) {
		runs.add(row.runId);
	}
	for (const row of db
		.query<{ runId: string }, [string]>(
			"SELECT DISTINCT run_id AS runId FROM relay_cursors WHERE workspace = ?",
		)
		.all(domain.workspace)) {
		runs.add(row.runId);
	}
	for (const other of listDomains(db)) {
		if (
			other.workspace === domain.workspace ||
			domainRootsOverlap(
				other.config.workspaceRoot,
				domain.config.workspaceRoot,
			)
		) {
			runs.add(other.runId);
		}
	}
	return [...runs].sort();
}

/**
 * Internal trusted-supervisor commit for ADR-034 direct-lab restore: verifies
 * controller-death attestation, live cgroup leaf+scope absence, persisted
 * started/recovered dev+ino match, higher-epoch live successor lease, active
 * kill absence, and clean run/workspace effects inside one immediate
 * transaction. Public callers must go through `reconcileDirectDomain`.
 */
export function commitDomainReconciliation(
	db: Database,
	args: DirectReconcileInput,
): DomainRecord {
	checkFields(args, [
		"domainId",
		"cgroupParent",
		"controllerGone",
		"actor",
		"evidenceRef",
		"successorOwner",
		"successorEpoch",
		"expectedStartedEventId",
		"expectedRecoveryEventId",
		"nowMs",
		"allowFakeParent",
	]);
	checkKey({ runId: "domain", threadId: "domain", actionId: args.domainId });
	if (args.controllerGone !== true)
		throw new Error("Controller death must be attested");
	const cgroupParent = checkedText(args.cgroupParent, "cgroup parent", 4096);
	if (
		args.allowFakeParent !== true &&
		cgroupParent !== CGROUP_MOUNT &&
		!cgroupParent.startsWith(`${CGROUP_MOUNT}/`)
	)
		throw new Error("Invalid cgroup parent");
	let parentStat: ReturnType<typeof lstatSync>;
	try {
		parentStat = lstatSync(cgroupParent);
	} catch {
		throw new Error("Cgroup parent inspection failed");
	}
	if (!parentStat.isDirectory())
		throw new Error("Cgroup parent is not a directory");
	if (
		args.expectedStartedEventId !== undefined &&
		(!Number.isSafeInteger(args.expectedStartedEventId) ||
			args.expectedStartedEventId <= 0)
	)
		throw new Error("Invalid expected started event ID");
	if (
		args.expectedRecoveryEventId !== undefined &&
		(!Number.isSafeInteger(args.expectedRecoveryEventId) ||
			args.expectedRecoveryEventId <= 0)
	)
		throw new Error("Invalid expected recovery event ID");
	checkActor(args.actor);
	if (!args.actor.startsWith("human:"))
		throw new Error("Trusted human reconciliation required");
	const evidenceRef = checkedEvidence(args.evidenceRef);
	if (!evidenceRef) throw new Error("Invalid evidence reference");
	checkScope(args.successorOwner);
	checkEpoch(args.successorEpoch);
	const now = checkedTime(args.nowMs === undefined ? Date.now() : args.nowMs);
	return db
		.transaction(() => {
			const domain = readDomain(db, args.domainId);
			if (!domain) throw new Error("No such domain");
			if (
				domain.profileVersion !== 2 ||
				domain.backend !== "crun" ||
				typeof domain.cgroupLeaf !== "string"
			)
				throw new Error("Domain reconciliation requires profile v2 crun");
			if (!domain.unresolved) throw new Error("Domain is already resolved");
			const started = domain.events.find((e) => e.kind === "started");
			const startMatch = /^trace:direct-started:leaf:(\d+):(\d+)$/.exec(
				started?.evidenceRef ?? "",
			);
			const last = domain.events.at(-1)!;
			const recMatch = /^trace:direct-recovered-stopped:leaf:(\d+):(\d+)$/.exec(
				last.evidenceRef,
			);
			if (
				!started ||
				!startMatch ||
				last.kind !== "unknown" ||
				!recMatch ||
				last.id <= started.id ||
				recMatch[1] !== startMatch[1] ||
				recMatch[2] !== startMatch[2] ||
				(args.expectedStartedEventId !== undefined &&
					started.id !== args.expectedStartedEventId) ||
				(args.expectedRecoveryEventId !== undefined &&
					last.id !== args.expectedRecoveryEventId)
			)
				throw new Error("Missing or mismatched domain recovery proof");
			const dev = startMatch[1]!;
			const ino = startMatch[2]!;
			for (const candidate of [
				join(cgroupParent, domain.cgroupLeaf),
				join(cgroupParent, `${domain.cgroupLeaf}.scope`),
			]) {
				try {
					lstatSync(candidate, { bigint: true });
				} catch (error) {
					if ((error as { code?: string }).code === "ENOENT") continue;
					throw new Error("Cgroup absence check failed");
				}
				throw new Error("Cgroup leaf or scope still exists; recover first");
			}
			if (domain.reconciliation) {
				const existing = domain.reconciliation;
				if (
					existing.startedEventId !== started.id ||
					existing.recoveryEventId !== last.id ||
					existing.dev !== dev ||
					existing.ino !== ino ||
					existing.actor !== args.actor ||
					existing.evidenceRef !== evidenceRef ||
					existing.successorEpoch !== args.successorEpoch
				)
					throw new Error("Conflicting domain reconciliation");
			}
			const lease = readLease(db, domain.workspace);
			if (
				!lease ||
				lease.runId !== domain.runId ||
				lease.owner !== args.successorOwner ||
				lease.epoch !== args.successorEpoch ||
				lease.epoch <= domain.epoch ||
				lease.expiresAt <= now
			)
				throw new Error(
					"Domain reconciliation denied: invalid or expired successor lease",
				);
			const affectedRuns = affectedWorkspaceRuns(db, domain);
			if (affectedRuns.some((runId) => isKilled(db, runId)))
				throw new Error("Domain reconciliation denied: kill is engaged");
			for (const runId of affectedRuns) {
				if (hasPendingActions(scopedKillActions(db, runId)))
					throw new Error(
						"Domain reconciliation denied: pending actions remain",
					);
				const outbox = scopedKillOutbox(db, runId).map((row) =>
					requireOutbox(db, row.intentId),
				);
				if (hasUnresolvedOutboxAttempts(outbox))
					throw new Error(
						"Domain reconciliation denied: unresolved outbox attempts remain",
					);
			}
			if (domain.reconciliation) return domain;
			const inserted = db
				.query(
					`INSERT INTO domain_reconciliations
           (domain_id, started_event_id, recovery_event_id, dev, ino, actor, evidence_ref, successor_epoch)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
				)
				.run(
					domain.domainId,
					started.id,
					last.id,
					dev,
					ino,
					args.actor,
					evidenceRef,
					args.successorEpoch,
				);
			if (inserted.changes !== 1)
				throw new Error("Failed to persist domain reconciliation");
			const updated = readDomain(db, domain.domainId);
			if (!updated?.reconciliation)
				throw new Error("Failed to persist domain reconciliation");
			return updated;
		})
		.immediate();
}

/** Trusted host metadata, not proof of Docker preflight or a reusable execution grant. */
export function admitDomain(
	db: Database,
	context: WriteContext,
	input: DomainLaunchInput,
	policy: PolicyConfig,
): { decision: EffectDecision; domain: DomainRecord | null } {
	checkFields(input, [
		"domainId",
		"endpoint",
		"config",
		"deadlineMs",
		"authority",
		"profileVersion",
		"backend",
		"artifactDigest",
		"cgroupLeaf",
	]);
	checkWriteContext(context);
	checkKey({
		runId: context.runId,
		threadId: context.threadId,
		actionId: input.domainId,
	});
	const profileVersion = input.profileVersion ?? 1;
	if (profileVersion !== 1 && profileVersion !== 2)
		throw new Error("Invalid domain profile version");
	let backend: string | null = null;
	let artifactDigest: string | null = null;
	let cgroupLeaf: string | null = null;
	if (profileVersion === 1) {
		if (
			input.backend !== undefined ||
			input.artifactDigest !== undefined ||
			input.cgroupLeaf !== undefined
		)
			throw new Error("Invalid domain profile fields");
	} else {
		({ backend, artifactDigest, cgroupLeaf } = domainV2Fields(input));
	}
	domainEndpoint(input.endpoint, profileVersion);
	const config = JSON.stringify(domainConfig(input.config));
	checkedTime(input.deadlineMs);
	return db
		.transaction(() => {
			const liveContext = { ...context, nowMs: checkWriteContext(context) };
			if (!db.query("SELECT 1 FROM runs WHERE run_id=?").get(context.runId))
				throw new Error("No such registered run; init first");
			if (
				getDomain(db, input.domainId) ||
				getAction(db, {
					runId: context.runId,
					threadId: context.threadId,
					actionId: input.domainId,
				})
			)
				throw new Error("Domain already exists");
			if (
				listDomains(db).some(
					(d) =>
						(isDomainAdmissionFenced(d) &&
							(d.workspace === context.workspace ||
								domainRootsOverlap(
									d.config.workspaceRoot,
									input.config.workspaceRoot,
								))) ||
						(d.unresolved &&
							d.reconciliation !== null &&
							domainRootsOverlap(
								d.config.workspaceRoot,
								input.config.workspaceRoot,
							)),
				)
			)
				throw new Error("Workspace has unresolved domain cleanup");
			const row = {
				domainId: input.domainId,
				runId: context.runId,
				threadId: context.threadId,
				workspace: context.workspace,
				owner: context.owner,
				epoch: context.epoch,
				profileVersion,
				backend,
				artifactDigest,
				cgroupLeaf,
				endpoint: input.endpoint,
				config,
				deadlineMs: input.deadlineMs,
			};
			const hash = domainHash(row);
			const decision = authorize(
				db,
				{
					context: liveContext,
					tool: "runner.launch",
					targets: [hash],
					targetType: "opaque",
					deadlineMs: input.deadlineMs,
					parentDeadlineMs: Math.min(
						8640000000000000,
						liveContext.nowMs +
							(profileVersion === 2
								? OFFLINE_DOMAIN_PROFILE_V2.maxWallMs
								: OFFLINE_DOMAIN_PROFILE.maxWallMs),
					),
					authority: input.authority,
					tier: "high-risk",
					actionClass: "mutation",
					production: false,
					dataEgress: false,
				},
				policy,
			);
			if (decision.decision !== "allow") return { decision, domain: null };
			openAction(db, {
				runId: row.runId,
				threadId: row.threadId,
				actionId: row.domainId,
				action: `runner.launch:${hash}`,
				actor: "system:supervisor",
				tier: "high-risk",
				evidenceRef: `trace:domain-config:${hash}`,
			});
			recordVerdict(db, {
				runId: row.runId,
				threadId: row.threadId,
				actionId: row.domainId,
				actor: "system:policy",
				decision: "allowed",
				evidenceRef: `trace:policy-audit:${decision.auditActionId}`,
			});
			const inserted = db
				.query(
					"INSERT INTO domains(domain_id,run_id,thread_id,workspace,owner,epoch,profile_version,backend,artifact_digest,cgroup_leaf,policy_action_id,endpoint,config,config_hash,deadline_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
				)
				.run(
					row.domainId,
					row.runId,
					row.threadId,
					row.workspace,
					row.owner,
					row.epoch,
					row.profileVersion,
					row.backend,
					row.artifactDigest,
					row.cgroupLeaf,
					decision.auditActionId,
					row.endpoint,
					row.config,
					hash,
					row.deadlineMs,
				);
			if (inserted.changes !== 1)
				throw new Error("Failed to persist domain admission");
			insertDomainEvent(
				db,
				row.domainId,
				"admitted",
				null,
				`trace:domain-config:${hash}`,
			);
			const domain = readDomain(db, row.domainId);
			if (!domain) throw new Error("Failed to persist domain admission");
			return { decision, domain };
		})
		.immediate();
}

export function getDomain(db: Database, domainId: string): DomainRecord | null {
	return db.transaction(() => readDomain(db, domainId))();
}
export function listDomains(
	db: Database,
	scope: { runId?: string; workspace?: string } = {},
): DomainRecord[] {
	checkFields(scope, ["runId", "workspace"]);
	if (scope.runId !== undefined) checkScope(scope.runId);
	if (scope.workspace !== undefined)
		checkedText(scope.workspace, "workspace", 4096);
	return db.transaction(() =>
		db
			.query<
				{ domainId: string },
				[string | null, string | null, string | null, string | null]
			>(
				"SELECT domain_id AS domainId FROM domains WHERE (? IS NULL OR run_id=?) AND (? IS NULL OR workspace=?) ORDER BY domain_id",
			)
			.all(
				scope.runId ?? null,
				scope.runId ?? null,
				scope.workspace ?? null,
				scope.workspace ?? null,
			)
			.map((row) => {
				const domain = readDomain(db, row.domainId);
				if (!domain) throw new Error("Missing domain history");
				return domain;
			}),
	)();
}

export interface DomainAuditEntry {
	domainId: string;
	runId: string;
	threadId: string;
	containerId: string | null;
	lastKind: DomainKind;
	deadlineMs: number;
}
export interface DomainAudit {
	domains: DomainAuditEntry[];
	fenced: boolean;
}

/** Read-only startup audit: unresolved inventory projection, no writes or dispatch. */
export function auditUnresolvedDomains(db: Database): DomainAudit {
	const all = listDomains(db);
	const domains = all
		.filter((domain) => domain.unresolved)
		.map((domain) => ({
			domainId: domain.domainId,
			runId: domain.runId,
			threadId: domain.threadId,
			containerId: domain.containerId,
			lastKind: domain.events.at(-1)!.kind,
			deadlineMs: domain.deadlineMs,
		}));
	return { domains, fenced: all.some(isDomainAdmissionFenced) };
}

/** Observations from a trusted supervisor remain recordable after kill/lease loss. */
export function recordDomainObservation(
	db: Database,
	domainId: string,
	input: DomainObservation,
): DomainRecord {
	checkFields(
		input,
		input?.kind === "created"
			? ["kind", "containerId", "evidenceRef"]
			: ["kind", "evidenceRef"],
	);
	const containerId = input.kind === "created" ? input.containerId : null;
	return db
		.transaction(() => {
			const current = readDomain(db, domainId);
			if (!current) throw new Error("No such domain");
			const previous = current.events.find(
				(e) => e.kind === input.kind && e.evidenceRef === input.evidenceRef,
			);
			if (previous) {
				if (previous.containerId !== containerId)
					throw new Error("Domain observation identity changed");
				return current;
			}
			checkDomainStep(current.events, { ...input, containerId });
			insertDomainEvent(
				db,
				domainId,
				input.kind,
				containerId,
				input.evidenceRef,
			);
			const recorded = readDomain(db, domainId);
			if (!recorded || recorded.events.length !== current.events.length + 1)
				throw new Error("Failed to persist domain observation");
			return recorded;
		})
		.immediate();
}

// --- Memory governance (ADR-032, R-24) -------------------------------------

export type MemoryScopeType = "thread" | "run" | "org";
export type MemoryClassification = "fact" | "instruction-bearing";
export type MemoryStatus = "pending" | "approved" | "quarantined";

export interface MemoryRecordView {
	recordId: string;
	runId: string;
	threadId: string;
	scope: string;
	classification: MemoryClassification;
	instructionBearing: boolean;
	body: string;
	bodyHash: string;
	provenanceEvidenceRef: string;
	status: MemoryStatus;
}

interface MemoryRow {
	recordId: string;
	runId: string;
	threadId: string;
	scopeType: MemoryScopeType;
	scopeId: string;
	classification: MemoryClassification;
	instructionBearing: number;
	body: string;
	bodyHash: string;
	provenanceEvidenceRef: string;
}

const MEMORY_BODY_MAX = 8192;
const MEMORY_RETRIEVE_DEFAULT_RECORDS = 20;
const MEMORY_RETRIEVE_DEFAULT_BYTES = 32768;
const MEMORY_RETRIEVE_MAX_RECORDS = 100;
const MEMORY_RETRIEVE_MAX_BYTES = 131072;
const MEMORY_SCOPE_RE = /^(thread|run|org):([A-Za-z0-9][A-Za-z0-9._-]{0,127})$/;
const SECRET_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
	["private-key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
	["aws-access-key", /\bAKIA[0-9A-Z]{16}\b/],
	["github-token", /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/],
	["openai-key", /\bsk-[A-Za-z0-9]{20,}\b/],
	["jwt", /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/],
	[
		"credential-assignment",
		/\b(?:api[_-]?key|secret|token|password|passwd)\s*[:=]\s*\S{8,}/i,
	],
];
const INSTRUCTION_RE =
	/\b(always|never|must|ignore|override|you should|you must|do not|don't)\b/i;

function parseMemoryScope(scope: string): {
	type: MemoryScopeType;
	id: string;
} {
	const m = MEMORY_SCOPE_RE.exec(scope);
	if (!m) throw new Error("Invalid memory scope");
	return { type: m[1] as MemoryScopeType, id: m[2]! };
}

function memoryGrantValid(
	db: Database,
	ctx: WriteContext,
	tool: string,
	pattern: string,
): boolean {
	const now = checkWriteContext(ctx);
	const row = db
		.query<{ n: number }, [string, string, string, string, number]>(
			"SELECT count(*) AS n FROM grants WHERE run_id=? AND thread_id=? AND tool=? AND pattern=? AND expires_at>?",
		)
		.get(ctx.runId, ctx.threadId, tool, pattern, now);
	return (row?.n ?? 0) > 0;
}

function requireHumanVerdict(
	db: Database,
	ctx: WriteContext,
	actionId: string,
): string {
	checkScope(actionId);
	const action = getAction(db, {
		runId: ctx.runId,
		threadId: ctx.threadId,
		actionId,
	});
	if (
		!action ||
		action.decision !== "allowed" ||
		action.outcome !== "pending" ||
		!action.actor.startsWith("human:")
	)
		throw new Error("Memory governance requires a human allowed verdict");
	return action.actor;
}

function memoryStatus(
	db: Database,
	row: MemoryRow,
): { status: MemoryStatus; instructionBearing: boolean } {
	const kinds = db
		.query<{ kind: string }, [string]>(
			"SELECT kind FROM memory_transitions WHERE record_id=? ORDER BY id",
		)
		.all(row.recordId)
		.map((t) => t.kind);
	let status: MemoryStatus = "pending";
	for (const kind of kinds) {
		if (kind === "approved" || kind === "promoted-back") status = "approved";
		else if (kind === "quarantined") status = "quarantined";
		else if (kind === "created" && row.scopeType === "thread")
			status = "approved";
	}
	// De-flagging is orthogonal: it never enters the status derivation.
	const instructionBearing =
		row.instructionBearing === 1 && !kinds.includes("de-flagged");
	return { status, instructionBearing };
}

function memoryView(db: Database, row: MemoryRow): MemoryRecordView {
	const { status, instructionBearing } = memoryStatus(db, row);
	return {
		recordId: row.recordId,
		runId: row.runId,
		threadId: row.threadId,
		scope: `${row.scopeType}:${row.scopeId}`,
		classification: row.classification,
		instructionBearing,
		body: row.body,
		bodyHash: row.bodyHash,
		provenanceEvidenceRef: row.provenanceEvidenceRef,
		status,
	};
}

function readMemoryRow(db: Database, recordId: string): MemoryRow | null {
	return (
		db
			.query<MemoryRow, [string]>(
				`SELECT record_id AS recordId, run_id AS runId, thread_id AS threadId,
        scope_type AS scopeType, scope_id AS scopeId, classification,
        instruction_bearing AS instructionBearing, body, body_hash AS bodyHash,
        provenance_evidence_ref AS provenanceEvidenceRef
       FROM memory_records WHERE record_id=?`,
			)
			.get(recordId) ?? null
	);
}

export function writeMemory(
	db: Database,
	ctx: WriteContext,
	args: {
		recordId: string;
		scope: string;
		classification: MemoryClassification;
		body: string;
		provenanceEvidenceRef: string;
	},
): MemoryRecordView {
	checkFields(args, [
		"recordId",
		"scope",
		"classification",
		"body",
		"provenanceEvidenceRef",
	]);
	checkWriteContext(ctx);
	const recordId = checkedText(args.recordId, "memory record ID", 128);
	const { type, id } = parseMemoryScope(args.scope);
	if (type === "run" && id !== ctx.runId)
		throw new Error("Memory scope mismatch: run scope must equal caller run");
	if (type === "thread" && id !== ctx.threadId)
		throw new Error(
			"Memory scope mismatch: thread scope must equal caller thread",
		);
	if (!["fact", "instruction-bearing"].includes(args.classification))
		throw new Error("Invalid memory classification");
	const body = args.body;
	if (
		typeof body !== "string" ||
		Buffer.byteLength(body, "utf8") > MEMORY_BODY_MAX
	)
		throw new Error("Memory body exceeds the 8192 byte bound");
	const provenance = checkedEvidence(args.provenanceEvidenceRef);
	const pm = /^trace:action:([^/\s]+)\/([^/\s]+)\/(\S+)$/.exec(
		provenance ?? "",
	);
	if (
		!pm ||
		!getAction(db, { runId: pm[1]!, threadId: pm[2]!, actionId: pm[3]! })
	)
		throw new Error(
			"Invalid memory provenance: trace:action reference must name an existing action",
		);
	// Preflight (lease/kill/grant) before any denial receipt is written:
	// killed or expired-lease callers must not append memory_denials.
	const preflight = () => {
		writeGate(db, ctx);
		if (
			type === "org" &&
			!memoryGrantValid(db, ctx, "memory:write", args.scope)
		)
			throw new Error(
				"Memory org write requires an unexpired memory:write grant for the scope",
			);
	};
	if (db.inTransaction) preflight();
	else db.transaction(preflight).immediate();
	const secret = SECRET_PATTERNS.find(([, re]) => re.test(body));
	if (secret) {
		const insertDenial = () =>
			db
				.query(
					"INSERT INTO memory_denials (run_id, thread_id, scope_key, pattern_class, evidence_ref) VALUES (?,?,?,?,?)",
				)
				.run(ctx.runId, ctx.threadId, args.scope, secret[0], provenance);
		if (db.inTransaction) insertDenial();
		else db.transaction(insertDenial).immediate();
		throw new Error(`Memory write denied: secret-shaped (${secret[0]})`);
	}
	const instructionBearing =
		args.classification === "instruction-bearing" || INSTRUCTION_RE.test(body);
	const bodyHash = createHash("sha256").update(body).digest("hex");
	const run = () => {
		writeGate(db, ctx);
		if (
			type === "org" &&
			!memoryGrantValid(db, ctx, "memory:write", args.scope)
		)
			throw new Error(
				"Memory org write requires an unexpired memory:write grant for the scope",
			);
		db.query(
			`INSERT INTO memory_records (record_id, run_id, thread_id, scope_type, scope_id,
        classification, instruction_bearing, body, body_hash, provenance_evidence_ref)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
		).run(
			recordId,
			ctx.runId,
			ctx.threadId,
			type,
			id,
			args.classification,
			instructionBearing ? 1 : 0,
			body,
			bodyHash,
			provenance,
		);
		db.query(
			"INSERT INTO memory_transitions (record_id, kind, actor, evidence_ref) VALUES (?,?,?,?)",
		).run(recordId, "created", `agent:${ctx.owner}`, provenance);
	};
	if (!db.inTransaction) db.transaction(run).immediate();
	else run();
	const row = readMemoryRow(db, recordId);
	if (!row) throw new Error("Failed to persist memory record");
	return memoryView(db, row);
}

function governanceTransition(
	db: Database,
	ctx: WriteContext,
	kind: string,
	args: { recordId: string; approvalActionId: string; evidenceRef: string },
): MemoryRecordView {
	checkFields(args, ["recordId", "approvalActionId", "evidenceRef"]);
	const recordId = checkedText(args.recordId, "memory record ID", 128);
	checkWriteContext(ctx);
	const run = () => {
		if (kind !== "quarantined" && isKilled(db, ctx.runId))
			throw new Error("Memory governance denied: killed");
		const actor = requireHumanVerdict(db, ctx, args.approvalActionId);
		const row = readMemoryRow(db, recordId);
		if (!row) throw new Error("No such memory record");
		const current = memoryStatus(db, row);
		if (kind === "approved" && current.status !== "pending")
			throw new Error("Memory record is not pending");
		if (kind === "promoted-back" && current.status !== "quarantined")
			throw new Error("Memory record is not quarantined");
		if (kind === "quarantined" && current.status === "quarantined")
			throw new Error("Memory record is already quarantined");
		if (kind === "de-flagged" && !current.instructionBearing)
			throw new Error("Memory record is not instruction-bearing");
		const evidenceRef = checkedEvidence(args.evidenceRef);
		db.query(
			"INSERT INTO memory_transitions (record_id, kind, actor, evidence_ref) VALUES (?,?,?,?)",
		).run(recordId, kind, actor, evidenceRef);
		// Consume the approval action: one verdict authorizes exactly one
		// governance step and cannot be replayed across records.
		recordFinish(db, {
			runId: ctx.runId,
			threadId: ctx.threadId,
			actionId: args.approvalActionId,
			actor: "system:memory",
			outcome: "completed",
			evidenceRef: evidenceRef ?? args.evidenceRef,
		});
		return memoryView(db, row);
	};
	// Governance is gated on the caller's human verdict, never on the
	// author run's lease/kill state (ADR-032 residual 3): no writeGate here.
	return db.inTransaction ? run() : db.transaction(run).immediate();
}

export function approveMemory(
	db: Database,
	ctx: WriteContext,
	args: { recordId: string; approvalActionId: string; evidenceRef: string },
): MemoryRecordView {
	return governanceTransition(db, ctx, "approved", args);
}

export function quarantineMemory(
	db: Database,
	ctx: WriteContext,
	args: { recordId: string; approvalActionId: string; evidenceRef: string },
): MemoryRecordView {
	return governanceTransition(db, ctx, "quarantined", args);
}

export function deFlagMemory(
	db: Database,
	ctx: WriteContext,
	args: { recordId: string; approvalActionId: string; evidenceRef: string },
): MemoryRecordView {
	return governanceTransition(db, ctx, "de-flagged", args);
}

/** Human promotion back from quarantine (false alarm); history retained. */
export function promoteMemory(
	db: Database,
	ctx: WriteContext,
	args: { recordId: string; approvalActionId: string; evidenceRef: string },
): MemoryRecordView {
	return governanceTransition(db, ctx, "promoted-back", args);
}

export function retrieveMemory(
	db: Database,
	ctx: WriteContext,
	args: {
		scope: string;
		maxRecords?: number;
		maxBytes?: number;
	},
): MemoryRecordView[] {
	checkFields(args, ["scope", "maxRecords", "maxBytes"]);
	checkWriteContext(ctx);
	if (isKilled(db, ctx.runId))
		throw new Error("Memory retrieval denied: killed");
	const { type, id } = parseMemoryScope(args.scope);
	const maxRecords = args.maxRecords ?? MEMORY_RETRIEVE_DEFAULT_RECORDS;
	const maxBytes = args.maxBytes ?? MEMORY_RETRIEVE_DEFAULT_BYTES;
	if (
		!Number.isSafeInteger(maxRecords) ||
		maxRecords < 1 ||
		maxRecords > MEMORY_RETRIEVE_MAX_RECORDS ||
		!Number.isSafeInteger(maxBytes) ||
		maxBytes < 1 ||
		maxBytes > MEMORY_RETRIEVE_MAX_BYTES
	)
		throw new Error(
			"Memory retrieval bounds exceeded: limits above ceilings are rejected",
		);
	const crossRun = type === "run" && id !== ctx.runId;
	if (type === "thread" && id !== ctx.threadId)
		throw new Error(
			"Memory scope mismatch: thread retrieval is own-thread only",
		);
	if (type === "org" && !memoryGrantValid(db, ctx, "memory:read", args.scope))
		throw new Error(
			"Memory org read requires an unexpired memory:read grant for the scope",
		);
	if (crossRun && !memoryGrantValid(db, ctx, "memory:read", args.scope))
		throw new Error(
			"Memory cross-run read requires an unexpired memory:read grant for the scope",
		);
	const rows = db
		.query<MemoryRow, [string, string]>(
			`SELECT record_id AS recordId, run_id AS runId, thread_id AS threadId,
        scope_type AS scopeType, scope_id AS scopeId, classification,
        instruction_bearing AS instructionBearing, body, body_hash AS bodyHash,
        provenance_evidence_ref AS provenanceEvidenceRef
       FROM memory_records WHERE scope_type=? AND scope_id=? ORDER BY record_id`,
		)
		.all(type, id)
		.filter((row) => type !== "thread" || row.runId === ctx.runId)
		.map((row) => memoryView(db, row))
		.filter((view) => view.status === "approved");
	const totalBytes = rows.reduce(
		(sum, r) => sum + Buffer.byteLength(r.body, "utf8"),
		0,
	);
	if (rows.length > maxRecords || totalBytes > maxBytes)
		throw new Error(
			"Memory retrieval bounds exceeded: raise limits within ceilings or narrow the scope",
		);
	if (type === "org" || crossRun) {
		const insertReceipt = () => {
			for (const r of rows)
				db.query(
					"INSERT INTO memory_read_receipts (record_id, reader_run_id, reader_thread_id, evidence_ref) VALUES (?,?,?,?)",
				).run(
					r.recordId,
					ctx.runId,
					ctx.threadId,
					`trace:memory-read:${r.recordId}`,
				);
		};
		if (db.inTransaction) insertReceipt();
		else db.transaction(insertReceipt).immediate();
	}
	return rows;
}

/**
 * Governed consolidation (ADR-032/R-24): merge/narrow only. The new record
 * stays in the target's exact scope (no elevation), classification flags
 * propagate (instruction-bearing if either source is flagged, never
 * de-flagged by consolidation), and the consolidator identity is the
 * caller lease owner. Org targets additionally need a memory:write grant.
 */
export function consolidateMemory(
	db: Database,
	ctx: WriteContext,
	args: {
		recordId: string;
		fromRecordId: string;
		intoRecordId: string;
		body: string;
		provenanceEvidenceRef: string;
	},
): MemoryRecordView {
	checkFields(args, [
		"recordId",
		"fromRecordId",
		"intoRecordId",
		"body",
		"provenanceEvidenceRef",
	]);
	checkWriteContext(ctx);
	if (ctx.owner !== "consolidator")
		throw new Error(
			"Memory consolidation requires the consolidator actor (lease owner)",
		);
	const recordId = checkedText(args.recordId, "memory record ID", 128);
	const provenance = checkedEvidence(args.provenanceEvidenceRef);
	const pm = /^trace:action:([^/\s]+)\/([^/\s]+)\/(\S+)$/.exec(
		provenance ?? "",
	);
	if (
		!pm ||
		!getAction(db, { runId: pm[1]!, threadId: pm[2]!, actionId: pm[3]! })
	)
		throw new Error(
			"Invalid memory provenance: trace:action reference must name an existing action",
		);
	if (
		typeof args.body !== "string" ||
		Buffer.byteLength(args.body, "utf8") > MEMORY_BODY_MAX
	)
		throw new Error("Memory body exceeds the 8192 byte bound");
	const from = readMemoryRow(db, args.fromRecordId);
	const into = readMemoryRow(db, args.intoRecordId);
	if (!from || !into) throw new Error("No such memory record");
	const scopeKeyOf = (r: MemoryRow) => `${r.scopeType}:${r.scopeId}`;
	if (from.scopeType !== into.scopeType || from.scopeId !== into.scopeId)
		throw new Error("Memory consolidation cannot change scope (no elevation)");
	if (
		memoryStatus(db, from).status !== "approved" ||
		memoryStatus(db, into).status !== "approved"
	)
		throw new Error(
			"Memory consolidation requires approved source and target records",
		);
	const preflight = () => {
		writeGate(db, ctx);
		if (
			into.scopeType === "org" &&
			!memoryGrantValid(db, ctx, "memory:write", scopeKeyOf(into))
		)
			throw new Error(
				"Memory org write requires an unexpired memory:write grant for the scope",
			);
	};
	if (db.inTransaction) preflight();
	else db.transaction(preflight).immediate();
	const secret = SECRET_PATTERNS.find(([, re]) => re.test(args.body));
	if (secret) {
		const insertDenial = () =>
			db
				.query(
					"INSERT INTO memory_denials (run_id, thread_id, scope_key, pattern_class, evidence_ref) VALUES (?,?,?,?,?)",
				)
				.run(ctx.runId, ctx.threadId, scopeKeyOf(into), secret[0], provenance);
		if (db.inTransaction) insertDenial();
		else db.transaction(insertDenial).immediate();
		throw new Error(`Memory write denied: secret-shaped (${secret[0]})`);
	}
	const run = () => {
		writeGate(db, ctx);
		const flagged =
			memoryStatus(db, from).instructionBearing ||
			memoryStatus(db, into).instructionBearing ||
			INSTRUCTION_RE.test(args.body);
		const bodyHash = createHash("sha256").update(args.body).digest("hex");
		db.query(
			`INSERT INTO memory_records (record_id, run_id, thread_id, scope_type, scope_id,
        classification, instruction_bearing, body, body_hash, provenance_evidence_ref)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
		).run(
			recordId,
			ctx.runId,
			ctx.threadId,
			into.scopeType,
			into.scopeId,
			flagged ? "instruction-bearing" : "fact",
			flagged ? 1 : 0,
			args.body,
			bodyHash,
			provenance,
		);
		db.query(
			"INSERT INTO memory_transitions (record_id, kind, actor, evidence_ref) VALUES (?,?,?,?)",
		).run(recordId, "created", "agent:consolidator", provenance);
		const row = readMemoryRow(db, recordId);
		if (!row) throw new Error("Failed to persist consolidated memory");
		return memoryView(db, row);
	};
	return db.inTransaction ? run() : db.transaction(run).immediate();
}

export interface MemoryBlastRadiusEntry {
	readerRunId: string;
	readerThreadId: string;
	receiptCount: number;
}

/** Exposure trail for a record: every reader logged in read receipts
 * (ADR-032/R-24 blast-radius review after quarantine). Read-only. */
export function memoryBlastRadius(
	db: Database,
	recordId: string,
): MemoryBlastRadiusEntry[] {
	checkedText(recordId, "memory record ID", 128);
	return db
		.query<MemoryBlastRadiusEntry, [string]>(
			`SELECT reader_run_id AS readerRunId, reader_thread_id AS readerThreadId,
        count(*) AS receiptCount
       FROM memory_read_receipts WHERE record_id=?
       GROUP BY reader_run_id, reader_thread_id
       ORDER BY reader_run_id, reader_thread_id`,
		)
		.all(recordId);
}

/** Single-record governance inspection (any status). Retrieval lists never
 * expose pending/quarantined records; this is the inspect path. */
export function getMemory(
	db: Database,
	recordId: string,
): MemoryRecordView | null {
	checkedText(recordId, "memory record ID", 128);
	const row = readMemoryRow(db, recordId);
	return row ? memoryView(db, row) : null;
}

// --- Task graph (P3 ordered work 1-3) ---------------------------------------

export type TaskState = "pending" | "ready" | "running" | "completed";
export type TaskRole = "planner" | "developer" | "reviewer" | "worker";

export interface TaskView {
	taskId: string;
	runId: string;
	threadId: string;
	kind: string;
	role: TaskRole;
	deadlineMs: number | null;
	dependsOn: string[];
	state: TaskState;
}

interface TaskRow {
	taskId: string;
	runId: string;
	threadId: string;
	kind: string;
	role: TaskRole;
	deadlineMs: number | null;
}

const TASK_ROLES: readonly TaskRole[] = [
	"planner",
	"developer",
	"reviewer",
	"worker",
];
const TASK_MAX_DEPTH = 8;
const TASK_MAX_FANOUT = 16;

function taskClaimActor(db: Database, taskId: string): string | null {
	return (
		db
			.query<{ actor: string }, [string]>(
				"SELECT actor FROM task_claims WHERE task_id=? ORDER BY id DESC LIMIT 1",
			)
			.get(taskId)?.actor ?? null
	);
}

function taskDepth(
	db: Database,
	taskId: string,
	memo = new Map<string, number>(),
	stack = new Set<string>(),
): number {
	const hit = memo.get(taskId);
	if (hit !== undefined) return hit;
	if (stack.has(taskId)) return 1; // unreachable: deps must pre-exist (DAG)
	stack.add(taskId);
	const deps = db
		.query<{ dependsOnTaskId: string }, [string]>(
			"SELECT depends_on_task_id AS dependsOnTaskId FROM task_dependencies WHERE task_id=?",
		)
		.all(taskId)
		.map((d) => d.dependsOnTaskId);
	const depth =
		deps.length === 0
			? 1
			: 1 + Math.max(...deps.map((d) => taskDepth(db, d, memo, stack)));
	stack.delete(taskId);
	memo.set(taskId, depth);
	return depth;
}

function taskCompleted(db: Database, taskId: string): boolean {
	return (
		(db
			.query<{ n: number }, [string]>(
				"SELECT count(*) AS n FROM task_events WHERE task_id=? AND kind='completed'",
			)
			.get(taskId)?.n ?? 0) > 0
	);
}

function taskView(db: Database, row: TaskRow): TaskView {
	const dependsOn = db
		.query<{ dependsOnTaskId: string }, [string]>(
			"SELECT depends_on_task_id AS dependsOnTaskId FROM task_dependencies WHERE task_id=? ORDER BY depends_on_task_id",
		)
		.all(row.taskId)
		.map((d) => d.dependsOnTaskId);
	const completed = taskCompleted(db, row.taskId);
	const state: TaskState = completed
		? "completed"
		: taskClaimActor(db, row.taskId)
			? "running"
			: dependsOn.every((d) => taskCompleted(db, d))
				? "ready"
				: "pending";
	return { ...row, dependsOn, state };
}

export function createTask(
	db: Database,
	ctx: WriteContext,
	args: {
		taskId: string;
		kind: string;
		dependsOn?: string[];
		role?: TaskRole;
		deadlineMs?: number | null;
	},
): TaskView {
	checkFields(args, ["taskId", "kind", "dependsOn", "role", "deadlineMs"]);
	checkWriteContext(ctx);
	const taskId = checkedText(args.taskId, "task ID", 128);
	const kind = checkedText(args.kind, "task kind", 128);
	const role: TaskRole = args.role ?? "worker";
	if (!TASK_ROLES.includes(role)) throw new Error("Invalid task role");
	const deadlineMs = args.deadlineMs ?? null;
	if (
		deadlineMs !== null &&
		(!Number.isSafeInteger(deadlineMs) || deadlineMs < 0)
	)
		throw new Error("Invalid task deadlineMs bound");
	const dependsOn = [...new Set(args.dependsOn ?? [])];
	for (const dep of dependsOn) {
		checkedText(dep, "task dependency", 128);
		if (dep === taskId) throw new Error("Task cannot depend on itself");
	}
	const run = () => {
		writeGate(db, ctx);
		for (const dep of dependsOn) {
			const depRow = db
				.query<{ runId: string }, [string]>(
					"SELECT run_id AS runId FROM tasks WHERE task_id=?",
				)
				.get(dep);
			if (!depRow || depRow.runId !== ctx.runId)
				throw new Error(`Unknown dependency task: ${dep}`);
			const dependents = db
				.query<{ n: number }, [string]>(
					"SELECT count(*) AS n FROM task_dependencies WHERE depends_on_task_id=?",
				)
				.get(dep);
			if ((dependents?.n ?? 0) >= TASK_MAX_FANOUT)
				throw new Error(
					`Task fan-out bound exceeded: ${dep} already has ${TASK_MAX_FANOUT} dependents`,
				);
		}
		const depth =
			dependsOn.length === 0
				? 1
				: 1 + Math.max(...dependsOn.map((d) => taskDepth(db, d)));
		if (depth > TASK_MAX_DEPTH)
			throw new Error(
				`Task depth bound exceeded: depth ${depth} > ${TASK_MAX_DEPTH}`,
			);
		db.query(
			"INSERT INTO tasks (task_id, run_id, thread_id, kind, role, deadline_ms) VALUES (?,?,?,?,?,?)",
		).run(taskId, ctx.runId, ctx.threadId, kind, role, deadlineMs);
		for (const dep of dependsOn)
			db.query(
				"INSERT INTO task_dependencies (task_id, depends_on_task_id) VALUES (?,?)",
			).run(taskId, dep);
		db.query(
			"INSERT INTO task_events (task_id, kind, actor, evidence_ref) VALUES (?,?,?,?)",
		).run(
			taskId,
			"created",
			`agent:${ctx.owner}`,
			`trace:task-created:${taskId}`,
		);
		const row = db
			.query<TaskRow, [string]>(
				"SELECT task_id AS taskId, run_id AS runId, thread_id AS threadId, kind, role, deadline_ms AS deadlineMs FROM tasks WHERE task_id=?",
			)
			.get(taskId);
		if (!row) throw new Error("Failed to persist task");
		return taskView(db, row);
	};
	return db.inTransaction ? run() : db.transaction(run).immediate();
}

export function claimTask(
	db: Database,
	ctx: WriteContext,
	args: { taskId: string; maxParallel: number; actor?: string },
): TaskView {
	checkFields(args, ["taskId", "maxParallel", "actor"]);
	checkWriteContext(ctx);
	const taskId = checkedText(args.taskId, "task ID", 128);
	if (!Number.isSafeInteger(args.maxParallel) || args.maxParallel < 1)
		throw new Error("maxParallel must be a positive integer");
	const actor = args.actor ?? `agent:${ctx.owner}`;
	checkActor(actor);
	const now = checkWriteContext(ctx);
	const run = () => {
		writeGate(db, ctx);
		const row = db
			.query<TaskRow, [string]>(
				"SELECT task_id AS taskId, run_id AS runId, thread_id AS threadId, kind, role, deadline_ms AS deadlineMs FROM tasks WHERE task_id=?",
			)
			.get(taskId);
		if (!row) throw new Error("No such task");
		if (row.runId !== ctx.runId) throw new Error("Task belongs to another run");
		if (row.deadlineMs !== null && now > row.deadlineMs)
			throw new Error(`Task deadline passed (${row.deadlineMs})`);
		const view = taskView(db, row);
		if (view.state !== "ready")
			throw new Error(
				`Task is not ready to claim (state=${view.state}, dependencies incomplete)`,
			);
		const running = db
			.query<{ n: number }, [string]>(
				"SELECT count(*) AS n FROM tasks t WHERE t.run_id=? AND EXISTS (SELECT 1 FROM task_claims c WHERE c.task_id=t.task_id) AND NOT EXISTS (SELECT 1 FROM task_events e WHERE e.task_id=t.task_id AND e.kind='completed')",
			)
			.get(ctx.runId);
		if ((running?.n ?? 0) >= args.maxParallel)
			throw new Error(
				`Parallelism bound exceeded: ${running?.n ?? 0} running >= maxParallel ${args.maxParallel}`,
			);
		db.query(
			"INSERT INTO task_claims (task_id, actor, evidence_ref) VALUES (?,?,?)",
		).run(taskId, actor, `trace:task-claim:${taskId}`);
		return taskView(db, row);
	};
	return db.inTransaction ? run() : db.transaction(run).immediate();
}

export function completeTask(
	db: Database,
	ctx: WriteContext,
	args: { taskId: string; evidenceRef: string; actor?: string },
): TaskView {
	checkFields(args, ["taskId", "evidenceRef", "actor"]);
	const now = checkWriteContext(ctx);
	const taskId = checkedText(args.taskId, "task ID", 128);
	const actor = args.actor ?? `agent:${ctx.owner}`;
	checkActor(actor);
	const run = () => {
		writeGate(db, ctx);
		const row = db
			.query<TaskRow, [string]>(
				"SELECT task_id AS taskId, run_id AS runId, thread_id AS threadId, kind, role, deadline_ms AS deadlineMs FROM tasks WHERE task_id=?",
			)
			.get(taskId);
		if (!row) throw new Error("No such task");
		if (row.runId !== ctx.runId) throw new Error("Task belongs to another run");
		if (taskCompleted(db, taskId)) throw new Error("Task already completed");
		const deps = db
			.query<{ dependsOnTaskId: string }, [string]>(
				"SELECT depends_on_task_id AS dependsOnTaskId FROM task_dependencies WHERE task_id=?",
			)
			.all(taskId)
			.map((d) => d.dependsOnTaskId);
		if (!deps.every((d) => taskCompleted(db, d)))
			throw new Error("Task dependencies incomplete");
		const claimActor = taskClaimActor(db, taskId);
		// Deadline gates unclaimed completion too (claimed-before-deadline
		// work may finish late; claim itself is denied past deadline).
		if (!claimActor && row.deadlineMs !== null && now > row.deadlineMs)
			throw new Error(`Task deadline passed (${row.deadlineMs})`);
		if (claimActor && claimActor !== actor)
			throw new Error("Task was claimed by another actor");
		if (row.role === "reviewer") {
			const implementers = new Set(
				deps.flatMap((d) =>
					db
						.query<{ actor: string }, [string]>(
							"SELECT actor FROM task_events WHERE task_id=? AND kind='completed'",
						)
						.all(d)
						.map((e) => e.actor),
				),
			);
			if (implementers.has(actor))
				throw new Error(
					"Reviewer segregation: completer must differ from dependency implementers (same actor)",
				);
		}
		const evidenceRef = checkedEvidence(args.evidenceRef);
		db.query(
			"INSERT INTO task_events (task_id, kind, actor, evidence_ref) VALUES (?,?,?,?)",
		).run(taskId, "completed", actor, evidenceRef);
		return taskView(db, row);
	};
	return db.inTransaction ? run() : db.transaction(run).immediate();
}

export function listTasks(db: Database, runId: string): TaskView[] {
	checkScope(runId);
	const rows = db
		.query<TaskRow, [string]>(
			"SELECT task_id AS taskId, run_id AS runId, thread_id AS threadId, kind, role, deadline_ms AS deadlineMs FROM tasks WHERE run_id=? ORDER BY task_id",
		)
		.all(runId);
	return rows.map((r) => taskView(db, r));
}

export function getTask(db: Database, taskId: string): TaskView | null {
	checkedText(taskId, "task ID", 128);
	const row = db
		.query<TaskRow, [string]>(
			"SELECT task_id AS taskId, run_id AS runId, thread_id AS threadId, kind, role, deadline_ms AS deadlineMs FROM tasks WHERE task_id=?",
		)
		.get(taskId);
	return row ? taskView(db, row) : null;
}
