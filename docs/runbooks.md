# Loom Operator Runbooks

Operational procedures for the single-tenant, self-hosted Loom control plane
and its **bundle-only `systemd --user` staging profile** (G4 closed
2026-12-27 at `5d1fe24`). **No production authority is implied** by these
runbooks; a production-like pilot requires separate explicit owner
authorization.

Never place credentials, raw `.env` values, private keys, internal IPs, or
hostnames into command logs, PRs, issues, or repo files.

## 1. Runtime pins and verification

| Component | Pinned version | Location / check |
| --- | --- | --- |
| Control plane & CI | **Bun `1.5.0`** | `.github/workflows/ci.yml` (`bun-version: 1.5.0`), `bun --version` |
| Isolated worker rootfs | **Bun `1.4.4`** | Pinned rootfs `0cdf75fb…` (`/usr/local/bin/bun`); **do not** bump `tests/fixtures/runner-access-worker.ts` or `tests/evals/runner-domain.ts` until the rootfs is rebuilt and re-pinned. |
| Secret scanner | **gitleaks `8.30.1`** | Checksum-verified binary under `/tmp/opencode/gitleaks-8.30.1/gitleaks` |
| Vulnerability scanner | **Trivy `0.77.0`** | Staging VM lab cache (`/mnt/loom-data/loom-lab/trivy/trivy`) |

Standard verification gate order:

```bash
bun run fmt && bun run lint
bun run check
bun test --coverage
bun run drill
bun tests/evals/p4-deploy-golden.ts
bun tests/evals/p4-staging-deploy.ts   # skips cleanly without LOOM_LAB_STAGING=1
bun audit
/tmp/opencode/gitleaks-8.30.1/gitleaks dir . --no-banner --redact
/tmp/opencode/gitleaks-8.30.1/gitleaks git . --no-banner --redact
git diff --check
```

## 2. Database backup, restore, and read-only inspection

- Never run `loom status`, `loom audit`, or `loom deploy status` expecting it
  to create a missing DB; `openExistingDb` refuses missing stores.
- Before any schema upgrade or manual maintenance, take a consistent SQLite
  backup (WAL checkpointed / offline copy) to a separate path and record its
  SHA-256.
- Restore only into a **separate disposable path** first and verify with
  `loom audit --db <copy> --json` and `loom status --db <copy> --run <id> --json`
  before pointing any operator workflow at it.
- Runtime SQLite schema migrations are forward-only; rollback from an aborted
  or failed upgrade uses the verified backup copy.

## 3. Kill, audit, and reset

```bash
loom audit --db <db> --json
loom kill status --db <db> --scope run:<id> --json
loom kill engage --db <db> --scope run:<id> --synthetic \
  --actor human:<id> --reason "<why>" --evidence trace:<ref> --json
loom kill plan-reset --db <db> --scope run:<id> --json
```

`kill reset` requires the exact `--snapshot <hash>` returned by `plan-reset`,
`--cleanup-evidence <ref>`, and zero unresolved actions/outbox intents. If
`plan-reset` reports `blocked: true`, reconcile every unresolved domain/intent
first; never clear kill state blindly.

## 4. Controlled deployment, rollback, and reconciliation (`loom deploy`)

All five R-19 gates require an existing DB, a live workspace lease matching
`--run/--thread/--workspace/--owner/--epoch`, and a scoped `deploy:<env>`
grant. Gate 3 (`authorize`) requires a `human:` actor (distinct from proposer
on `prod`).

1. **Propose:** `loom deploy propose --db <db> <ctx> --action <uuid> --env staging --artifact-dir <dir> --target-store <store> --reason deploy --why "<why>" --actor <actor> --json`
2. **Verify:** `loom deploy verify --db <db> <ctx> --action <uuid> --artifact-dir <dir> --actor system:verifier --evidence trace:verify:<id> --json`
3. **Authorize:** `loom deploy authorize --db <db> <ctx> --action <uuid> --actor human:<id> --evidence approval:<id> --json`
4. **Execute:** `loom deploy execute --db <db> <ctx> --action <uuid> --target-store <store> --target-dir <real-dir> --artifact-root <real-root> --artifact-dir <dir> --service <unit.service> --health-url http://127.0.0.1:<port>/health --deadline-ms 30000 --json`
   - `--deadline-ms` is a **positive duration in milliseconds** added to `Date.now()`.
   - `--health-url` must be `http://` loopback only (`127.0.0.1`, `::1`, or `[::1]`).
   - `target-dir`, `artifact-root`, `releases/`, and `releases/<sha>` must be real directories with no symlink components.
5. **Confirm:** `loom deploy confirm --db <db> <ctx> --action <uuid> --target-store <store> --target-dir <real-dir> --artifact-root <real-root> --service <unit.service> --health-url http://127.0.0.1:<port>/health --actor system:health --evidence trace:health:<id> --json`
6. **Inspect status (read-only):** `loom deploy status --db <db> --env staging --json` or `--action <uuid>`.

### Failure & recovery (R-004: symlink-before-restart)

`createSystemdDeployAdapter.applyStep` atomically flips `<target-dir>/current`
to the new staged release **before** running `systemctl --user restart <unit>`.

- If `restart` exits non-zero, `execute` returns `state: "unknown"` — **do not
  assume `current` still points to the prior release.**
- `confirm` refuses to run until every step intent is settled.
- Inspect the live unit (`systemctl --user status <unit>`) and symlink target
  (`readlink -f <target-dir>/current`), then reconcile explicitly as a `human:`
  actor:
  ```bash
  loom deploy reconcile --db <db> <ctx> --action <uuid> \
    --intent <intent-uuid> --attempt <attempt-uuid> \
    --outcome applied|unknown|not-applied \
    --actor human:<id> --evidence trace:reconcile:<id> --json
  ```
- Run `loom deploy confirm` to settle the failure and open rollback (if the
  prior release is healthy), or escalate if rollback also fails
  (`escalated: true`, `needs-human` incident-wide retry fence).
- **Double-failed rollback stops retries.** Do not force a third automated
  rollback; investigate the target host manually and open a new operator-led
  recovery plan.

## 5. Recurring maintenance schedule

| Item | Cadence / next date | Action |
| --- | --- | --- |
| Trivy `0.77.0` DB & rootfs `0cdf75fb…` rescan | Daily / before `NextUpdate` (`2026-12-30T07:14:17Z` for DB `bfbb0142…`) | Download DB + rescan into a fresh `/mnt/loom-data/loom-lab/wp1scan<N>` dir under `env -i`; diff severities/fixable count vs prior scan; update `SPEC.md`, `decisions.md`, and `research/pi/67-p5-g5-evidence-map.md`. |
| Named HIGH CVE exception review | **`2027-01-11`** | Re-evaluate unfixed HIGH exceptions including reclassified `CVE-2026-146838` (`libc-bin`/`libc6` `2.36-9+deb12u15`). |
| OpenRouter fixture allowance | **`2027-01-08T00:00:00Z`** | Owner decision to extend or retire `GATEWAY_FIXTURE_ALLOWANCE_EXPIRES_AT` (`src/gateway.ts`, `decisions.md`). |
| Rootfs / Bun alignment | On next rootfs rebuild | Rebuild pinned rootfs `0cdf75fb…` with updated Debian/Bun pins, re-run full lab qualification + Trivy baseline, and only then bump `runner-access-worker.ts` / `runner-domain.ts`. |

## 6. Deferred pre-pilot / P5 backlog (tracked from G4 review)

- **R-003 (remaining):** add `--reason promote` to `loom deploy propose` and remove unused `--artifact-root` requirement from `loom deploy confirm` if needed before a pilot.
- **R-004 (remaining):** keep `fixture:` / `synthetic: true` outbox labels until a separately authorized production-qualified deploy profile exists.
- **R-005 (remaining):** add optional `targetStore` filtering to `deriveCurrentDeployHash` if an environment ever hosts multiple target stores.
- **Option C:** app SQLite migration / backup-restore target adapter remains deferred until a target ships app schema migrations alongside bundles.

## 7. Read-only dashboard, retention, and troubleshooting

### Local operator dashboard (`loom dashboard`)

```bash
loom dashboard --db <db> [--host 127.0.0.1] [--port 0] [--json]
```

- Opens SQLite **read-only** per request (zero write authority; never creates
  a missing DB). Serves `/` (HTML), `/api/snapshot` (JSON), and `/healthz` for
  `GET`/`HEAD` only (`405` with `Allow: GET, HEAD` otherwise).
- Binds and accepts `Host` headers **only** for `127.0.0.1`, `::1`, or `[::1]`
  (DNS-rebinding protection). **`localhost` is intentionally rejected with
  `403 Forbidden host`.**
- Raw `outbox[].payload`, `leases[].workspace`, and `domains` host paths are
  redacted in `/api/snapshot` (ADR-036). Malformed `kills` `run:*` rows
  containing whitespace remain visible in the Runs list so engaged kill latches
  are never hidden; selecting them returns `400 Invalid run ID`.

### Retention, archival, and deletion policy

- SQLite ledger history tables (`audit`, `usage`, `outbox`, `outbox_events`,
  `outbox_cancellations`, `kill_events`, `kill_denials`, `runs`,
  `transition_evidence`, `domains`, `domain_events`, `domain_reconciliations`,
  `memory_*`, `tasks`, `task_dependencies`, `task_events`, `task_claims`,
  `deploy_artifacts`, `deploy_chains`, `deploy_gate_events`) are **trigger-enforced append-only** (`BEFORE UPDATE` /
  `BEFORE DELETE` abort). `transitions` is **application-enforced** append-only
  (no DB triggers in schema `v14`). Never truncate or rewrite rows in place to
  hide failures or satisfy a cleanup deadline.
- Credentials and `.env` values are **not** persisted in ledger tables, deploy
  manifests, or dashboard responses. Note that `loom gateway call`
  (`fixture:gateway-call`) persists its JSON request body (including user
  `prompt`) inside `outbox.payload`; the read-only dashboard `/api/snapshot`
  explicitly omits raw `outbox[].payload`, `leases[].workspace`, and `domains`
  host paths, and validates loopback `Host` headers.
- Keep verified backups and release evidence hashes outside the runtime DB
  directory. Archival copies preserve SHA-256 digests so historical evidence
  stays verifiable; deletion applies only to disposable scratch/temp paths
  after unresolved actions and domains are reconciled.

### Failed upgrade rollback

- Runtime SQLite schema migrations are forward-only (`v2` → `v14`).
- If an upgrade fails or reports a schema mismatch, **stop mutating the live
  DB**, preserve it for diagnosis, restore the pre-upgrade checkpointed backup
  copy (matching its recorded SHA-256) into a **separate target path**, and
  verify with `loom audit --db <copy> --json` and `loom dashboard` before
  switching operators over.

### Quick troubleshooting

| Symptom | Cause | Action |
| --- | --- | --- |
| `loom dashboard` returns `403 Forbidden host` | Non-loopback, missing, duplicate, or `localhost` `Host` header | Connect via `http://127.0.0.1:<port>` or `http://[::1]:<port>` directly. |
| `loom dashboard` returns `500 Read-only query failed` | Unexpected SQLite query error on an open store | Check `loom audit --db <db> --json`, SQLite schema version (`v14`), and host disk health. |
| `loom dashboard` returns `503` without path | Missing, unreadable, or corrupt DB | Check file permissions/disk space; never expect read-only commands to create a store. Restore from backup if corrupt. |
| Mutating write throws on read-only FS / disk full | Storage pressure or `0o444` DB | Admission fails closed safely; free space / fix ownership and inspect `loom audit` before resuming. |
| Write rejected after operator disconnect | Workspace lease expired (`ttlMs`) | Acquire a fresh higher-epoch lease and confirm `loom kill status` + pending actions before continuing. |
| `confirm` refuses after `restart` failure | Unsettled step intent (R-004) | Inspect unit + `readlink -f <target-dir>/current`, run `loom deploy reconcile` as `human:`, then `confirm`. |
