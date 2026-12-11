-- Fixed v6 delta; apply after schema-v2.sql through schema-v5.sql.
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
CREATE TRIGGER domains_no_update BEFORE UPDATE ON domains BEGIN
  SELECT RAISE(ABORT, 'domain history is append-only');
END;
CREATE TRIGGER domains_no_delete BEFORE DELETE ON domains BEGIN
  SELECT RAISE(ABORT, 'domain history is append-only');
END;
CREATE TRIGGER domain_events_no_update BEFORE UPDATE ON domain_events BEGIN
  SELECT RAISE(ABORT, 'domain history is append-only');
END;
CREATE TRIGGER domain_events_no_delete BEFORE DELETE ON domain_events BEGIN
  SELECT RAISE(ABORT, 'domain history is append-only');
END;
CREATE TRIGGER domains_no_replace BEFORE INSERT ON domains
WHEN EXISTS (SELECT 1 FROM domains WHERE domain_id = NEW.domain_id) BEGIN
  SELECT RAISE(ABORT, 'domain history is append-only');
END;
CREATE TRIGGER domain_events_no_replace BEFORE INSERT ON domain_events
WHEN NEW.id != -1 AND EXISTS (SELECT 1 FROM domain_events WHERE id = NEW.id) BEGIN
  SELECT RAISE(ABORT, 'domain history is append-only');
END;
INSERT INTO schema_migrations VALUES (6, '2026-10-25T00:00:00Z');
PRAGMA user_version = 6;
