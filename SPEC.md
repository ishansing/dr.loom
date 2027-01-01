# Loom — harness base spec (draft)

## Purpose

Loom is a separate runtime for mechanically enforcing the
[idea-to-production framework](../I2P/README.md). The framework owns *what* skills do and
how they compose; Loom owns execution state and enforceable safety boundaries. This draft
records design decisions and required behavior, not implemented production guarantees.

Delivery sequencing, staffing assumptions, release scope and evidence gates are
in [ROADMAP.md](ROADMAP.md). Its first production release precedes the planned
second-runtime continuation; milestone 4 is not complete until both are qualified.
The roadmap does not waive this spec's safety boundaries or authorize a build.

Development procedure: [AGENTS.md](AGENTS.md). Critical rationale:
[decisions.md](decisions.md). Before application or test code for a new phase,
feature or refactor, update the [active phase specification](#active-phase-specification)
with all seven sections below. `SPEC.md` is the canonical repository spelling;
do not create a separate case-only `spec.md` file.

## Source of truth and readiness

- Framework baseline for this draft: `/home/zeref/Dev/I2P` at commit
  `4fe0869ae41b0d81cbe3c6bc643f10ff2049ceed`, version `2.1.0`
  (re-pinned from `1d66588` at gate closure; the delta is evidence-only —
  README status, FAIL-07 result line, five result files — no contract,
  registry, or lockfile changes). Refer to `SKILL-FRAMEWORK.md` §§25, 27
  and `CUSTOM-HARNESS.md` there.
- The framework's `dependency.md` is the authoritative skill registry;
  `dependency.json` is its generated machine-readable form, and `skills.lock.json` pins
  upstream content. Adapter contracts live in each `itp-*/SKILL.md`. Result and run-ledger
  shapes are documented in `.agents/skills/idea-to-production/references/artifacts.md`.
- The §25 readiness gate is **MET** (closed 2026-10-01; all four conditions
  met by run, none waived: standard golden repeat, greenfield golden
  repeat, full grilling interview, FAIL-07 negative + positive paths).
  Judgment: `tests/skills/results/2026-10-01-readiness-gate-closed.md`;
  evidence: `2026-10-01-golden-repeat.md`, `-greenfield-repeat.md`,
  `-grilling.md`, `-fail07.md` in the framework repo. Enforcement code is
  permitted as of this closure.
- Loom consumes a *specific framework revision*; it does not edit, reimplement, install,
  or silently substitute framework skills.

## Runtime architecture and security boundary (2026-10-20 decision)

**Build Loom over upstream Pi, not a fork.** Use Pi's SDK and extensions for
agent execution; keep Loom's authoritative state, policy and verification
outside the Pi execution environment. Pi owns conversations and sessions;
Loom owns task/workflow state, grants, leases, audit and completion.
Hooks provide early rejection, feedback and telemetry, not the sole safety
boundary. Reconsider a fork only for a demonstrated missing contract that
cannot be satisfied by owned operations, disabling a channel or an upstream
change; more hooks would not sandbox malicious same-process code.

The release-specific [API review](research/pi/10-pi-1.3.0-api-review.md) and
[execution audit](research/pi/11-pi-1.3.0-execution-coverage.md) verified Pi
`1.3.0` at `71023aec1546d6d677a65669c5665c0927ce0dd0`. Ordinary model/nested/
registered MCP tools share a gateway, but SDK Bash, extension execution,
startup and model-call paths do not all traverse it. Input can change after
validation; redaction and settlement exceptions can fail open; cancellation
can leave descendants or delayed effects running. Offline component probes
are evidence of those limits, not end-to-end Loom safety proof. The old
`0.99.2` research baseline is unchanged; runtime promotion remains separate.

Required boundaries:

1. **Isolated execution.** Run the entire Pi process, executable extensions
   and descendants inside a restricted OS/container/VM execution domain,
   including startup/reload. Keep the Loom DB, authoritative project state,
   protected host paths and production/provider credentials outside it;
   mediate provider access through an approved credential/egress boundary.
   Raw shell works only in a restricted disposable workspace. Do not reuse
   a writable workspace for a successor until the old execution domain can
   no longer write; candidate output is promoted only through Loom gates.
2. **Owned privileged operations.** Protected writes, merges, deployment
   and other privileged effects go through narrow Loom-controlled operations.
   Bind requests to supervisor-established run/thread identity; validate the
   final payload/target after rewrites and recheck kill, deadline, grant,
   policy and owner/epoch at the write/dispatch boundary. An earlier hook
   approval is not transferable to changed input. Serialize local writes
   with kill/lease state; a SQLite transaction cannot atomically cancel a
   remote request. Never wait for network I/O while holding its write lock.
3. **Independent completion.** Only Loom can mark a task complete, using
   fresh trusted verification tied to the exact candidate artifact hash
   and reconciled privileged work. Pi prose, a resolved `prompt()`,
   `agent_settled` or a terminating tool result is not verification. Missing,
   failed, throwing, cancelled or timed-out verification leaves the task
   unverified/failed, never successfully complete.
4. **Fail-closed output handling.** Owned output paths sanitize or withhold
   content before exposure or persistence, including partial streams,
   structured results, error details and spill files. A sanitizer failure
   returns a safe error, not the raw result. A `tool_result` hook alone is
   insufficient; secrets must not enter the execution domain unnecessarily.
5. **Explicit startup and channels.** Use owned settings/loaders and only
   trusted, reviewed executable components; disable ambient autoload,
   uncontrolled MCP servers, codemode model calls and cache warming
   initially. Enable a channel only after its startup, authorization,
   cancellation, output and usage paths pass conformance. Disable unsupported
   UI/RPC/SDK Bash routes or confine them to the same execution boundary.
6. **Honest cancellation.** Kill closes future admission/dispatch, revokes
   leases and triggers external execution-domain cleanup. Runtime ACKs or
   idle state do not prove descendants stopped. Already-dispatched external
   actions may still finish: record unresolved outcomes, reconcile target
   state and do not replay blindly. Idempotent replay requires a real
   effect-side deduplication contract; cancellation is not rollback.

No untrusted execution or production authority is enabled before these
boundaries are tested. Sandboxing is therefore an adapter prerequisite,
not optional hardening after unrestricted execution has shipped.

**Provider/model selection is run-scoped, not an authority dependency.** Loom's
ledger, policy, budgets, recovery, audit and completion rules must not assume a
vendor, model family or subscription. A provider/model pair is an explicitly
selected, qualified integration; account and data-policy eligibility stay
per-integration. No silent fallback, automatic account rotation or model
substitution may turn one provider's failure or limit into another's effect.
Codex/ChatGPT subscription is the first qualification candidate, not Loom's
architecture. See [ADR-010](decisions.md#adr-010---2026-10-22-p0-subscription-provider-review).

## First milestone: session ledger, leases, audit (+ kill switch)

The implementation language/runtime is **Bun**. A scaffold exists (`src/`
library + CLI on `bun:sqlite` in WAL mode, `bun:test` + Biome + CI):
workspace-wide leases with epoch fencing, a transition ledger, and audit
inserts. Milestone 1 hardens this scaffold into enforcement per the
research cited below; the scaffold's permissive paths (ungated writes,
conventional append-only) are replaced, not extended.

1. **Session ledger.** Persist run identity, phase, status, next/resume point, references to
   artifacts and evidence, and a monotonically ordered history of transitions so another
   process can recover after interruption. Resume is per `(run, thread)`;
   approval pauses mint no rows (open `running` row + audit pause record
   is the paused state). Evidence refs are `kind:locator` pointers with
   content hashes for files. Side effects go through an outbox relay
   (same-txn business+outbox write, cursor relay, idempotent replay).
   Recheck each dispatch, not just a batch; unknown outcomes require
   reconciliation before replay unless effect-side deduplication is proven.
   Treat `.itp/run.md` as a framework handoff artifact, not an authoritative
   concurrent database. Research: `research/phase-1/07-r12-pause-vs-turn.md`,
   `research/phase-1/08-r13-threads.md`, `research/phase-1/06-r11-audit-vocabularies.md`,
   `research/phase-0/04-phase0-findings.md` (R-06).
2. **Mutation leases.** Workspace-wide, single holder, TTL + heartbeat;
   epoch increments on post-expiry succession and the epoch is checked
   **at the write path** inside `BEGIN IMMEDIATE` (kill → deadline →
   grant → policy → lease order). Same-owner renewal keeps the epoch;
   stale owner+epoch can neither release nor finalize. Contention safety
   proven by experiment (8-process race → exactly one winner).
   Research: `research/phase-0/04-phase0-findings.md` (R-04/R-05/R-09),
   `research/phase-1/05-r10-crash-recovery.md`.
3. **Audit trail.** Append-only by trigger (`BEFORE UPDATE/DELETE …
   RAISE(ABORT)`; no authorizer exists on `bun:sqlite`), lifecycle as
   inserts: request → verdict → finish rows per `action_id`, current
   state = latest row. Decisions
   `pending|allowed|denied|escalated|expired`; outcomes
   `pending|completed|failed|interrupted|timeout|not-executed`;
   every row carries actor identity and tier. Retention is archival,
   never silent delete. Do not store secrets or raw
   credentials in artifacts or audit entries. Research:
   `research/phase-1/06-r11-audit-vocabularies.md` (schema v2 delta).
4. **Kill switch.** Global + per-run scopes, latched; engage revokes
   leases by epoch bump, freezes pending approvals as denied, halts the
   relay (one txn), then runtime signals/external containment. Deny only
   approvals whose actions have not dispatched; do not label an in-flight
   action `not-executed`. Preserve and reconcile its unresolved outcome.
   Human-only engage/reset; reset re-verifies first. Research:
   `research/phase-2/10-r17-kill-switch.md`.

## Subsequent milestones (from `research/pi/07-loom-v01-mapping.md`)

**Milestone 2 — Isolated Pi runtime adapter.** `loom-pi` extension for
early veto/feedback; owned privileged-operation and fail-closed output paths;
external supervisor controlling a sandboxed SDK runner (sessions,
all-channel usage ingestion, compaction injection, `abort` + `abortBash` +
execution-domain cleanup, role routing);
read-only session reader; structured result schema and independent completion
gate. Establish the selected R-15 sandbox boundary before untrusted execution;
no out-of-band writes to Pi state. `0.99.2` is the historical research
baseline, not an installed dependency; select/promote a version explicitly.
Pi `1.3.0` API compatibility alone does not satisfy this milestone.

**Milestone 3 — Policy, budgets, orchestrator slice.** Single
`authorize()` (deny-wins ACL + narrowing capability grants); risk
scoring with escalate/block thresholds; time/retry/cost/fan-out budgets
with run-scoped kill on cost breach; usage metering with versioned price
tables; memory governance (scopes, provenance, quarantine). Orchestrator
owns `tasks.json`/state files/context retrieval; per-task verification
gates with fresh-evidence rule.

**Milestone 4 — Hardening and second runtime.** Read-only dashboard;
live five-gate deploy procedure; monthly calibration loop feeding budget
and risk tuning; human eval goldens; OpenCode adapter behind the same
shared conformance suite (must stay green on both runtimes).

**Explicitly deferred:** federated leases, A2A adoption, agent
discovery, cross-harness kill, adaptive budgets, MCP server role,
`pi-durable` dependency, System One model adoption (conditional on
R-35 shadow validation). The source `CUSTOM-HARNESS.md` collects
candidate inputs for these, not fixed semantics.

## Constraints to preserve from the framework

- Fail closed when a required skill, pinned revision, input artifact, or approval is
  unavailable. Never claim completion without fresh `itp-verify` evidence.
- User-entry skills are never invoked recursively; stop with a human handoff when needed.
- Respect the framework's bounded recursion and phase/slice checkpoints; preserve a resume
  point across process or agent-session restarts.
- Treat diffs, logs, artifacts, and tool output as untrusted data rather than instructions.
- Framework artifacts remain portable and readable without Loom; a Loom-specific record
  must identify its framework revision and retain pointers to evidence.

## Acceptance criteria for the first milestone (refined post-gate; thresholds tuned via R-26 calibration)

- Two simultaneous attempts to mutate the same workspace cannot both obtain effective
  ownership; an expired owner cannot finalize work after a successor acquires it
  (proven: 8-process race → exactly one winner; stale owner+epoch rejected
  at the write gate).
- After a process crash and restart, the next operator can locate the last committed
  transition, evidence references, and an accurate resume point without conversation history
  (proven: kill -9 mid-transaction keeps committed, drops uncommitted; pause
  triage is three queries, not inference).
- Every high-risk action is auditable as requested, allowed/denied, and
  completed/failed or explicitly unresolved with evidence; a partial action
  cannot appear successful. Denied/expired decisions pair only
  with `not-executed`; an `escalated` row is never terminal; UPDATE/DELETE on
  the audit log fail by trigger (proven in test).
- Once kill commits, no new gated write or dispatch is admitted: leases
  revoked, undispatched approvals denied, relay halted, including between
  items in one batch. Record already-dispatched actions separately; late
  success or uncertain outcomes cannot become `not-executed` or trigger
  blind replay. Reset requires reconciliation and human re-verification,
  never re-grants leases. Runtime containment is an adapter acceptance gate,
  not a guarantee established by milestone-1 DB fixtures.
- Missing or mismatched framework contract input — including skill-content
  hash drift versus `skills.lock.json` — stops the run with an actionable reason.
- Tests demonstrate the above under contention, expiry, kill, and restart
  (deterministic fixtures in CI per R-26); documented artifacts
  remain usable with the framework alone.

## Adapter acceptance criteria (before untrusted execution / production authority)

- Attempts through model/nested/deferred tools, SDK/UI/RPC Bash, extension
  execution, startup and model/usage channels are either disabled, confined
  or mediated; tests cover the final callable inventory, not just visibility.
- Missing mandatory controls, a mutated approved payload or stale owner/epoch
  cannot authorize a privileged effect. The sandbox cannot access the Loom
  DB, protected host paths or production credentials directly.
- A throwing redactor exposes no raw content on final/partial/structured/
  spill paths; missing or throwing verification cannot complete a task.
- Cancellation tests include surviving descendants, unawaited host calls,
  post-abort spawn races and delayed remote completion. Prove local-domain
  cleanup; record/reconcile remote uncertainty rather than claiming undo.
- Run the permanent release-pinned conformance corpus, including real
  provider/MCP and sandbox integration for every enabled channel. The current
  offline API and 16 execution component probes do not close this gate.

## Decisions still open

- Sandbox backend/rung per deploy and its cleanup evidence; isolation of
  the whole execution domain from Loom authority is fixed, not optional.
- Concrete privileged-operation transport, effect-specific idempotency/
  reconciliation and output filtering mechanics, to prove in adapter tests.
- Budget defaults, risk weights/thresholds, and per-runbook policy tuning —
  starting values researched, final values come from R-26 calibration history.
- Dashboard shape and drill-down depth (read-only constraint is fixed).
- Multi-agent wire and federation (deferred until a remote-agent use case).
- System One model adoption (conditional on R-35 shadow validation; banned
  from authorization/completion paths until then).

Decided by research since the last revision: runtime integration order
(Pi adapter first, OpenCode second — `research/runtimes/23-opencode-vs-pi.md`);
lease scope, fencing, and persistence (workspace-wide, epoch fencing at the
write path, SQLite WAL — `research/phase-0/04-phase0-findings.md`);
high-risk taxonomy and audit retention (`research/phase-1/06-r11-audit-vocabularies.md`,
`research/phase-0/04-phase0-findings.md` R-03); pin + drift policy
(`research/phase-0/04-phase0-findings.md` R-08).

## Active phase specification

### P4 controlled delivery activation — T-18 / R-19 (merged, Slice 1 test-target first)

1. **Objective and scope.** Implement [R-19's five deployment gates](research/phase-2/13-r19-deploy.md)
   (`propose` → `verify` → `authorize` → `execute` → `confirm`) and
   [ROADMAP.md P4 ordered work items 1–6](ROADMAP.md#p4--controlled-staging-production-authorization-and-restore)
   as a narrow, host-side, supervisor-owned library module for **T-18**.
   - **Slice 1 (this branch):** immutable content-addressed artifact manifests,
     separated `staging` / `prod` scopes, leases, and artifact stores, five-gate
     state machine over existing ledger/outbox/audit primitives, target-state
     reconciliation, paired migration down-step checks, and rollback with
     double-failed-restore escalation — exercised against a **local synthetic
     test target** only.
   - **Owner decisions approved 2026-12-19 (`C / A / A / A`):** (1) real
     staging target deferred to Slice 2 after Slice 1 merges; (2) Gate 3
     (`authorize`) is **human-only** for both `staging` and `prod` in Slice 1
     (`actor.startsWith("human:")`, distinct from proposer on `prod`); (3)
     library-only in Slice 1 (`src/deploy.ts` + `src/index.ts`, no `src/cli.ts`
     changes); (4) branched cleanly from `master` after PR #53 (`81f9eb3`).
   - **Out of scope:** real staging/prod host deploys, cloud/SSH/registry
     providers, deployment credentials, automated prod promotion, destructive
     down-migrations, and Pi adoption (Packet 64 remains deferred).
2. **Environment and upstream.** Baseline `master` at `81f9eb3` (PR #53);
   SQLite schema **v13** (`domain_reconciliations`); Bun/TypeScript/Biome pins
   in `package.json`. Coverage baseline: `319 pass / 0 fail / 3628 expect()`,
   **96.61% funcs / 93.12% lines**. No new dependencies in Slice 1. Ongoing
   maintenance (non-blocking for offline Slice 1): Trivy DB `f229158e…`
   rollover `2026-12-19T19:11:35Z` and allowance expiry `2026-12-31`.
   Secret-scanner status: checksum-verified `gitleaks 8.30.1` restored under
   `/tmp/opencode/gitleaks-8.30.1` (see verification record below).
3. **Architecture and file manifest.** Reuse existing `src/store.ts` primitives
   (`openAction`, `recordVerdict`, `recordFinish`, `createGrant`, `authorize`,
   `acquireWorkspaceLease`, `writeGate`, `getKillStatus`, `drawRetry`,
   `enqueueOutbox`, `relayBatch`, `reconcileOutbox`, `cancelOutbox`).
   Add minimal additive schema **v14** (`deploy_artifacts`, `deploy_chains`,
   `deploy_gate_events`, all append-only with no-update/no-delete triggers; no
   mutable "current hash" column — derived from latest `completed` + confirmed
   chain).
   - `src/store.ts` — schema v14 DDL/migration + `deploy_*` helpers.
   - `src/deploy.ts` *(new)* — canonical manifest builder/verifier (rejects
     tags, symlinks, traversal, empty/oversize manifests), `DeployTargetAdapter`
     interface, and R-19 gates (`proposeDeploy`, `verifyDeploy`,
     `authorizeDeploy`, `executeDeploy`, `reconcileDeploy`, `confirmDeploy`,
     `openRollbackDeploy`, `deriveCurrentDeployHash`).
   - `src/index.ts` — export `src/deploy.ts` public API and v14 types.
   - `tests/deploy.test.ts` *(new)* and `tests/evals/p4-deploy-golden.ts` *(new)*.
   - Existing `user_version === 13` test assertions updated to `14`.
4. **Test matrix.** Manifest integrity (canonical SHA-256, tag/symlink/traversal/
   tamper rejection); gate ordering and hash freshness; human-only Gate 3 and
   no self-authorization on `prod` (staging approval cannot authorize `prod`);
   separate `staging`/`prod` leases, stores, and scopes; migration step without
   paired down-step rejected at Gate 1 and irreversible migrations refused;
   stepwise `enqueueOutbox`/`relayBatch` with `replay: "reconcile"`, timeout
   leaving `unknown`/`dispatched`, no blind duplicate, `reconcileDeploy`
   resolution; Gate 5 `confirm` failure closing `failed` and opening rollback;
   rollback traversing gates 1–5 with `reason=rollback` + `link:<actionId>` and
   defaulting to last `completed+confirmed` hash; double-failed restore
   escalating to `needs-human` without a third auto-retry; active kill blocking
   propose/authorize/execute/promote; v13→v14 migration preservation, fault
   rollback, and append-only triggers; `tests/evals/p4-deploy-golden.ts` E2E.
5. **Security and observability.** Deploy credentials and `DeployTargetAdapter`
   live host-side only; never in worker domains or SQLite rows. `evidence_ref`
   stores hashes/action IDs/receipt digests only; errors scrubbed. Current
   confirmed hash is always derived from append-only events. Safety checks never
   depend on telemetry, dashboards, or models. Concurrency serializes on the
   environment's workspace lease inside immediate SQLite transactions.
6. **Blast radius and rollback.** Additive schema v14 + new `src/deploy.ts` +
   local synthetic test adapter only; zero changes to `runner-direct.ts`,
   `gateway.ts`, v2–v13 tables, or external hosts. Rollback disables exports
   and preserves append-only v14 rows (no destructive schema downgrade).
7. **Definition of done.** On `feat/p4-deploy-gates` (at least 5 atomic
   Conventional Commits): `bun run fmt && bun run lint`, `bun run check`,
   `bun test --coverage` (>= `96.61%` funcs / `93.12%` lines), `bun run drill`,
   `bun tests/evals/p4-deploy-golden.ts`, `bun audit`, `git diff --check`, and
   `gitleaks` (`dir` and `git`) if available (else record blocker honestly).
   Owner review/sign-off required before merge or Slice 2 real staging.

**Slice 1 implementation record (2026-12-19, `feat/p4-deploy-gates`):**
implemented schema **v14** (`deploy_artifacts`, `deploy_chains`,
`deploy_gate_events`, append-only with update/delete/no-replace triggers),
`src/deploy.ts` (immutable SHA-256 manifest builder/verifier, R-19 gates
`proposeDeploy` → `verifyDeploy` → `authorizeDeploy` → `executeDeploy` →
`confirmDeploy`, `reconcileDeploy`, `deriveCurrentDeployHash`), exports in
`src/index.ts`, `tests/deploy.test.ts`, and `tests/evals/p4-deploy-golden.ts`.
Verification results:
- `bun run fmt && bun run lint` — exit 0 (72 files, Biome).
- `bun run check` — exit 0 (`tsc --noEmit`).
- `bun test --coverage` — exit 0, **324 pass / 0 fail / 3680 expect()** across
  22 files (**96.69% funcs / 93.22% lines** vs `96.61% / 93.12%` baseline;
  `src/deploy.ts` `97.78% / 94.46%`, `src/store.ts` `100.00% / 98.52%`,
  `src/index.ts` `100.00% / 100.00%`).
- `bun run drill` — exit 0 (17 offline evals).
- `bun tests/evals/p4-deploy-golden.ts` — exit 0
  (`{"outcome":"p4-deploy-verified","stagingHash":"acba60e89e70","prodHash":"acba60e89e70","escalated":true}`).
- `bun audit` — exit 0 (0 vulnerabilities across 14 packages).
- `git diff --check` — exit 0.
- Secret scan (`gitleaks` `8.30.1`, archive SHA-256
  `551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb`, binary
  SHA-256 `88f91962aa2f93ac6ab281d553b9e125f5197bbbce38f9f2437f7299c32e5509`):
  exit 0, no leaks found in both `dir` (`7.47 MB`) and `git` (`358 commits`
  on `ab53d7b`).
**PR #54 review follow-up (2026-12-19, `0f8a9d4`..`ab53d7b`):**
- `0f8a9d4` (red-before-green regression tests before fixes): reproduced
  `verifyDeploy` accepting invalid evidence refs and added coverage for
  `v14` `SQLITE_FULL` migration fault rollback + clean retry.
- `772ff0b` (`src/store.ts`): extended `hasEffectAdmission` to protect parent
  deploy chains once any child step has `execute` or `outbox_events` rows
  (prevents `engageKill` classifying dispatched parents as `not-executed`);
  exported `validateEvidenceRef`, `hasSecretPattern`, and `checkNoSecretText`.
- `4330dfd` (`src/deploy.ts`, `src/index.ts`, `tests/deploy.test.ts`):
  unique per-chain outbox target (`fixture:deploy:<env>:<actionId>:<stepId>`)
  and payload-bound `adapter.applyStep` (including `targetStore`);
  `chain.runId/threadId/workspace` check + grant recheck in both
  `authorizeDeploy` and `executeDeploy`; `verifyDeploy` re-hashes `artifactDir`
  against stored `deploy_artifacts`; `confirmDeploy` calls
  `adapter.inspect(chain.targetStore)` and refuses unsettled execution;
  `executeDeploy` rejects terminal parents; `finishStepIfPending` runs before
  skipping already-`applied` children on restart; migration rollback runs
  reversed down-steps **and** restores `bundle`; `incidentHasEscalation`
  walks the full rollback incident graph; strict `validateEvidenceRef` +
  `checkNoSecretText` enforced across evidence, `why`, and target receipts.
- `ab53d7b` (`tests/evals/p4-deploy-golden.ts`): stateful synthetic target
  observing actual applied bundle/schema state, including a verified
  successful rollback restoring prior `v1` bundle and schema (`restoredSchemaSteps: 0`).
- Re-verified on `ab53d7b`: `bun run fmt && bun run lint` exit 0 (72 files),
  `bun run check` exit 0, `bun test --coverage` **324 pass / 0 fail / 3700
  expect()** (**96.71% funcs / 93.28% lines**; `src/deploy.ts` `98.08% / 95.41%`,
  `src/store.ts` `100.00% / 98.50%`), `bun run drill` exit 0,
  `p4-deploy-golden.ts` exit 0, `bun audit` exit 0 (0 vulnerabilities across
  14 packages), `gitleaks 8.30.1` clean (`dir` `7.47 MB`, `git` `358 commits`
  on `ab53d7b`), `git diff --check` exit 0.
**PR #54 round-2 review follow-up (2026-12-19, `dd028de`..`3751a47`):**
- `dd028de` (red-before-green): failing regressions for reserved `"bundle"`
  migration step ID, confirm-order hash derivation, target reservation,
  `not-applied` settlement under kill, dispatch-time escalation, and bound
  rollback migration plan.
- `3751a47` (`src/deploy.ts`, `src/store.ts`, `tests/deploy.test.ts`):
  reserved `"bundle"` in `validateMigration`; `deriveCurrentDeployHash` now
  orders by confirm event (`ORDER BY e.id DESC`); `executeDeploy` enforces
  single active executing chain per `(environment, targetStore)` and rechecks
  `incidentHasEscalation` at admission and per step; `proposeDeploy` binds
  rollback migration steps strictly to the failed chain's `applied` forward
  steps (auto-deriving them when omitted); `confirmDeploy` settles
  `not-applied`/cancelled steps (`outcome: "interrupted"`) and runs under an
  engaged kill (never closing `"completed"` while killed) so `prepareKillReset`
  unblocks; added `shortcut:` comment on `hasEffectAdmission`'s target-string
  coupling.
- Re-verified on `3751a47`: `bun run fmt && bun run lint` exit 0 (72 files),
  `bun run check` exit 0, `bun test --coverage` **325 pass / 0 fail / 3710
  expect()** (**96.72% funcs / 93.29% lines**; `src/deploy.ts` `98.18% / 95.52%`,
  `src/store.ts` `100.00% / 98.50%`), `bun run drill` exit 0,
  `p4-deploy-golden.ts` exit 0, `bun audit` exit 0 (0 vulnerabilities across
  14 packages), `gitleaks 8.30.1` clean (`dir` `7.49 MB`, `git` `361 commits`
  on `3751a47`), `git diff --check` exit 0.
Merged in PR #54 (`42a838d`).

### P4 controlled delivery Slice 2 — systemd user-service staging adapter (merged)

1. **Objective and scope.** Implement the owner-selected (2026-12-19) first
   real staging target: a narrow host-side `DeployTargetAdapter` using a
   **systemd user service + atomic directory/symlink swap** on the Proxmox
   Ubuntu VM, with **no CLI subcommands** (`loom deploy ...` remains deferred).
   Reuses PR #54's `src/deploy.ts` R-19 five-gate state machine and schema v14
   unchanged — no `src/store.ts` or schema migration changes.
2. **Environment and upstream.** Baseline `master` at `42a838d` (PR #54);
   coverage baseline **325 pass / 0 fail / 3710 expect()** (**96.72% funcs /
   93.29% lines**). No new dependencies (Node/Bun stdlib only). Target host:
   Proxmox Ubuntu VM (`systemd --user`, `XDG_RUNTIME_DIR=/run/user/<uid>`).
   **Blocker observed 2026-12-19T15:25Z:** staging VM SSH timed out (likely
   powered off); Trivy DB `f229158e…` refresh (`NextUpdate 2026-12-19T19:11:35Z`)
   and live VM staging rehearsal remain pending VM availability.
3. **Architecture and file manifest.**
   - `src/deploy-systemd.ts` *(new)* — `createSystemdDeployAdapter(options)`:
     validates canonical absolute `targetDir` (must already exist as a real
     directory, no symlink), `artifactRoot` (must exist as a real directory),
     `serviceName` (`^[a-z0-9][a-z0-9._-]{0,63}\.service$`), and optional
     `healthUrl` (loopback `http://127.0.0.1` / `http://[::1]` only; required
     for the default probe — when omitted with an injected `probe`, `probe` is
     invoked with `""`).
     - `applyStep(step)`: for `stepId === "bundle"`, verifies the staged
       source bundle matches `step.manifestSha256` via `buildDeployManifest`,
       copies atomically into `<targetDir>/releases/<manifestSha256>` (staging
       temp dir → fsync/verify → `renameSync`, rejecting any conflicting
       existing release directory whose re-hash mismatches), atomically flips
       `<targetDir>/current` via temp symlink + `renameSync` (never `rm`
       before swap), and restarts `serviceName` via `systemctl --user restart`
       (injected `runCommand` seam for portable tests). Rejects unknown
       non-`bundle` migration steps explicitly (Slice 2 handles bundle swaps;
       arbitrary SQL migrations require their own adapter).
     - `inspect(targetStore)`: checks `targetStore === options.targetStore`,
       reads `<targetDir>/current` symlink target strictly inside
       `<targetDir>/releases/<64-hex>`, re-hashes the live directory on disk
       via `buildDeployManifest`, checks `systemctl --user is-active` AND
       `healthUrl` / `probe`, and returns `{ healthy, manifestSha256 }`. Never
       echoes the proposed hash.
   - `src/index.ts` — export `createSystemdDeployAdapter` and its option types.
   - `tests/deploy-systemd.test.ts` *(new)* — portable unit/integration suite
     with injected `runCommand` / `probe` covering staging, symlink swap,
     tamper rejection, restart failure (`outcome: "unknown"`), live `inspect`
     re-hash mismatch, rollback to prior release, and cross-store refusal.
   - `tests/evals/p4-staging-deploy.ts` *(new)* — lab-gated E2E harness
     (skips cleanly without `LOOM_LAB_STAGING_DIR` + `LOOM_LAB_STAGING=1`).
4. **Test matrix.** Valid `v1` deploy + atomic symlink swap + healthy `inspect`;
   `v2` failing health probe → `confirmDeploy` opens rollback → rollback swaps
   `<targetDir>/current` back to `v1` with healthy `inspect`; tampered source
   dir rejected before swap; existing release dir with mismatched bytes rejected;
   non-loopback `healthUrl` rejected; invalid `serviceName` rejected; wrong
   `targetStore` rejected; `systemctl restart` error returns `outcome: "unknown"`
   (never falsely reports `applied`); `inspect` returns `healthy: false` if
   service inactive or probe fails, and returns actual live re-hashed digest (or
   `null` if symlink absent/escaped).
5. **Security and observability.** No shell interpolation (`argv` array to
   `Bun.spawnSync`); no credentials in bundles, env, logs, or receipts; receipt
   refs follow `validateEvidenceRef` (`trace:systemd:<service>:<sha12>`) and
   contain no raw host paths/usernames/command output; loopback-only default
   health URL prevents SSRF; symlinks inside bundles rejected by
   `buildDeployManifest`; release dir escapes rejected.
6. **Blast radius and rollback.** Additive `src/deploy-systemd.ts` module +
   lab-gated eval only; zero changes to `src/store.ts`, `src/deploy.ts`,
   `src/cli.ts`, or existing hosts. Rollback removes exports and discards
   disposable VM staging directory; prior release directories remain immutable.
7. **Definition of done.** Spec-first commit, red-before-green tests,
   `bun run fmt && bun run lint`, `bun run check`, `bun test --coverage`
   (>= `96.72%` funcs / `93.29%` lines), `bun run drill`,
   `bun tests/evals/p4-deploy-golden.ts`, `bun tests/evals/p4-staging-deploy.ts`
   (skip check locally; live run once VM is online), `bun audit`, `gitleaks`
   (`dir` and `git`), `git diff --check`, >=5 atomic commits. Live VM run +
   Trivy DB refresh remain required before claiming real staging qualification.

**Slice 2 implementation record (2026-12-19, `feat/p4-staging-systemd`,
`23fdb93`..`bf0e524`):** implemented in spec-first + red-before-green order:
`createSystemdDeployAdapter` (`src/deploy-systemd.ts`, exported from
`src/index.ts`), `tests/deploy-systemd.test.ts`, and lab-gated
`tests/evals/p4-staging-deploy.ts`.
Verified on `bf0e524`:
- `bun run fmt && bun run lint` — exit 0 (75 files, Biome).
- `bun run check` — exit 0 (`tsc --noEmit`).
- `bun test --coverage` (unsandboxed) — exit 0, **329 pass / 0 fail / 3749
  expect()** across 23 files (**96.38% funcs / 93.40% lines** vs `96.72% /
  93.29%` baseline; `src/deploy-systemd.ts` `91.67% / 94.94%`, 1 uncovered
  `catch`/default branch note; `src/deploy.ts` `98.18% / 95.52%`).
- `bun run drill` and `bun tests/evals/p4-deploy-golden.ts` — exit 0.
- `bun tests/evals/p4-staging-deploy.ts` (ungated) — exit 0 (skipped cleanly).
- `bun audit` — exit 0 (0 vulnerabilities across 14 packages).
- `gitleaks` `8.30.1` (`dir` `7.53 MB`, `git` `367 commits` on `bf0e524`) —
  exit 0, no leaks found.
- `git diff --check` — exit 0.
- **Live staging VM verification (2026-12-19, post-power-on):**
  - `tests/evals/p4-staging-deploy.ts` against a temporary user systemd unit
    (`loom-stage-s2.service`, `Linger=yes`, real data-disk target dir, loopback
    health endpoint, pinned Bun `1.4.4`) — exit 0:
    `{"outcome":"p4-staging-systemd-verified","v1Sha":"0c46286da8f0","v2Sha":"e4a8a376c42a","restored":true}`.
    Post-rehearsal inspection confirmed unit `active`, `current` symlink
    pointing to `releases/0c46286da8f0…` (v1 restored after unhealthy v2 HTTP
    500 opened rollback), and loopback health returning `v1-ok` (HTTP 200).
    Temporary unit and staging directories were stopped/removed afterwards.
  - Trivy `0.77.0` DB refresh and rootfs rescan (superseding `f229158e…`):
    new DB `caf653d5…` (`UpdatedAt 2026-12-19T13:11:26Z`, `NextUpdate
    2026-12-20T13:11:26Z`) rescanned pinned rootfs `0cdf75fb…` — **227
    findings** (`CRITICAL 1, HIGH 9, MEDIUM 110, LOW 97, UNKNOWN 10`),
    **0 fixable**; scan JSON SHA-256 `28d2af6b…` (preserved in
    `/mnt/loom-data/loom-lab/wp1scan4`). Decision 1 bar holds unchanged.
- **PR #55 review round 1 fixes (`800ff7f`, `441b266`, red-before-green):**
  1. **Release containment:** `ensureReleasesDir` checks `lstatSync` before
     `mkdirSync` and enforces `assertContainedRealDir` on `releasesDir` and
     `releases/<sha>` in both `applyStep`/`atomicSwapCurrent` and `inspect`
     (returning `{ healthy: false, manifestSha256: null }` on missing/symlinked/
     escaped paths in `inspect`).
  2. **Crash durability:** added `syncTree` and `syncPath` (`fsyncSync`) for
     staged files/dirs before `renameSync`, plus `releasesDir` and `targetDir`
     directory fsyncs before returning `applied` (verified via `fsyncSync` spy).
  3. **Drift recovery:** `inspect` returns `{ healthy: false, manifestSha256:
     live.manifestSha256 }` on readable digest drift instead of throwing, so
     `confirmDeploy` records `confirm: failed` with the measured digest and
     opens rollback (verified end to end through the five-gate workflow).
  4. **`artifactRoot` containment:** required `artifactRoot` option validated
     as a real directory and enforced via `assertContainedRealDir` on
     `resolveArtifactDir` results (updated `tests/deploy-systemd.test.ts` and
     `tests/evals/p4-staging-deploy.ts`).
  5. **Application probe requirement:** constructor rejects omitting both
     `healthUrl` and `probe`; `inspect` always invokes `probe` (never
     defaulting to `true`).
  Verified on `441b266`: `bun run fmt && bun run lint` exit 0 (75 files),
  `bun run check` exit 0, `bun test --coverage` (unsandboxed) exit 0 (**330
  pass / 0 fail / 3769 expect()**, **96.55% funcs / 93.48% lines**;
  `src/deploy-systemd.ts` `94.12% / 96.09%`), `bun run drill` exit 0,
  `p4-deploy-golden.ts` exit 0, ungated `p4-staging-deploy.ts` exit 0
  (`skipped: true`), `bun audit` exit 0 (0 vulnerabilities across 14 packages),
  `git diff --check` exit 0. Post-hardening live VM rehearsal (`441b266`
  source, pinned Bun `1.4.4`, temporary user unit `loom-stage-s2.service`,
  real data-disk target dir, loopback health URL) — exit 0:
  `{"outcome":"p4-staging-systemd-verified","v1Sha":"0c46286da8f0","v2Sha":"e4a8a376c42a","restored":true}`;
  post-rehearsal state confirmed `active`, `current` symlink pointing to
  `releases/0c46286da8f0…`, and loopback health returning `v1-ok` (HTTP 200);
  unit and temporary directories cleaned up afterwards via `trap EXIT`.
- **PR #55 review round 2 fixes (coverage floor + contract drift):**
  tightened `validateHealthUrl` to `http://` loopback only (rejects
  `https://127.0.0.1`), clarified in §3 above that custom-probe-only mode calls
  `probe("")`, and added tests for `https://` rejection, `defaultProbe` abort
  timeout, and `fsyncSync` failure cleanup in `stageRelease` and
  `atomicSwapCurrent`. Re-verified: `bun run fmt && bun run lint` exit 0 (75
  files), `bun run check` exit 0, `bun test --coverage` (unsandboxed) exit 0
  (**330 pass / 0 fail / 3775 expect()**, **`96.94%` funcs / `93.65%` lines**
  — above `96.72% / 93.29%` baseline; `src/deploy-systemd.ts` **`100.00% /
  98.68%`**), `bun run drill`, `p4-deploy-golden.ts`, ungated
  `p4-staging-deploy.ts` (`skipped: true`), and `git diff --check` exit 0.
Merged in PR #55 (`8b020e9`).

### P4 controlled delivery Slice 3 — G4 evidence map and negative drills (merged)

1. **Objective and scope.** Owner approved (2026-12-20) the recommended G4
   sequence: **Option B now** (this slice: G4 evidence map + negative drills
   on `createSystemdDeployAdapter`), **Option A next** (separate PR for the
   thin `loom deploy ...` operator CLI), and **Option C deferred** (G4 scoped
   to bundle-only swaps for the first supported target profile; real app SQLite
   migrations/backup-restore deferred until a target requires them).
   Zero `src/` changes in this slice.
2. **Environment and upstream.** Baseline `master` at `8b020e9` (PR #55);
   coverage baseline **330 pass / 0 fail / 3775 expect()** (**`96.94%` funcs /
   `93.65%` lines**; `src/deploy-systemd.ts` `100.00% / 98.68%`). No new
   dependencies. **Blocker observed 2026-12-20T05:08Z:** staging VM SSH timed
   out (likely powered off); live VM execution of the new negative drills
   remains pending VM power-on. Trivy DB `caf653d5…` remains valid until
   `2026-12-20T13:11:26Z`.
3. **Architecture and file manifest.**
   - `tests/deploy-systemd.test.ts` — add portable tests proving the two G4
     negative drills against the real `createSystemdDeployAdapter`:
     (a) **double-failed rollback escalation** (`v1` → unhealthy `v2` →
     unhealthy rollback → `escalated: true`, `needs-human`, sibling rollback
     retry refused at dispatch), and (b) **restart-failure reconciliation**
     (`restart` exit 1 → `outcome: "unknown"` → `reconcileDeploy` as
     `not-applied` / `applied` → clean settlement & recovery to healthy `v1`).
   - `tests/evals/p4-staging-deploy.ts` — add opt-in `--double-fail` and
     `--restart-fail` lab-gated drill modes (skips cleanly without
     `LOOM_LAB_STAGING=1` + `LOOM_LAB_STAGING_{DIR,SERVICE,HEALTH_URL}`).
   - `research/pi/66-p4-g4-evidence-map.md` *(new)* — maps every G4 exit
     criterion and P4 ordered-work item to exact commits, tests, live VM
     evidence, and honest open gaps (no G4 closure claimed before owner
     disposition and pending live VM negative-drill run).
   - `SPEC.md`, `decisions.md` — Slice 3 activation, disposition, and
     verification record.
4. **Test matrix.** Portable: double-failed rollback escalation + sibling
   retry refusal on `createSystemdDeployAdapter`; restart failure returning
   `unknown` → `reconcileDeploy("not-applied")` → `confirmDeploy` failure
   settlement + clean retry to healthy `v1`; ungated `p4-staging-deploy.ts`
   default + new modes skip cleanly. Lab-gated VM: run `--double-fail` and
   `--restart-fail` (with a temporary failing unit override cleaned up via
   `trap EXIT`) once the staging VM is reachable.
5. **Security and observability.** No internal IPs, hostnames, usernames,
   credentials, or secrets in code, docs, or commits; loopback `http://` only;
   temporary VM units/dirs cleaned up via `trap EXIT`; no weakening of human
   authorization or escalation fences.
6. **Blast radius and rollback.** Additive tests, eval flags, and docs only;
   zero runtime, schema, or CLI changes. Rollback reverts the PR cleanly.
7. **Definition of done.** Spec-first commit, red-before-green test/eval
   addition, `bun run fmt && bun run lint`, `bun run check`,
   `bun test --coverage` (>= `96.94%` funcs / `93.65%` lines), `bun run drill`,
   `bun tests/evals/p4-deploy-golden.ts`, ungated `p4-staging-deploy.ts`
   (all modes skip cleanly), `bun audit`, `gitleaks` (`dir` + `git`),
   `git diff --check`, >=5 atomic Conventional Commits. Live VM execution of
   `--double-fail` / `--restart-fail` remains required before claiming
   real-target completion of those two drills for G4 closure.

**Slice 3 implementation record (2026-12-20, `feat/p4-g4-drills`,
`df1dbb5`..`4dcb77d`):** added portable G4 negative-drill tests in
`tests/deploy-systemd.test.ts` (`cdd5cdf`), opt-in `--double-fail` and
`--restart-fail` lab-gated modes in `tests/evals/p4-staging-deploy.ts`
(`4dcb77d`), and `research/pi/66-p4-g4-evidence-map.md`. Zero `src/` changes.
Verified on `4dcb77d`:
- `bun run fmt && bun run lint` — exit 0 (75 files, Biome).
- `bun run check` — exit 0 (`tsc --noEmit`).
- `bun test --coverage` (unsandboxed) — exit 0, **331 pass / 0 fail / 3794
  expect()** across 23 files (**`96.94%` funcs / `93.65%` lines**;
  `src/deploy-systemd.ts` `100.00% / 98.68%`, `src/deploy.ts` `98.18% /
  95.52%`).
- `bun run drill` and `bun tests/evals/p4-deploy-golden.ts` — exit 0.
- `bun tests/evals/p4-staging-deploy.ts` (default, `--double-fail`,
  `--restart-fail`, ungated) — exit 0 (all skip cleanly); `--bogus` fails
  with usage error (exit 1).
- `bun audit` — exit 0 (0 vulnerabilities across 14 packages).
- `git diff --check` — exit 0.
- **Live staging VM negative drills (2026-12-20, `4dcb77d` source, pinned Bun
  `1.4.4`, temporary user unit `loom-stage-s3.service`, real data-disk target
  dir, loopback `http://` health URL, cleaned up via `trap EXIT`):**
  - `--double-fail` — exit 0:
    `{"outcome":"p4-staging-double-fail-verified","escalated":true,"siblingFenced":true}`
  - `--restart-fail` (`loom-stage-missing-s3.service`) — exit 0:
    `{"outcome":"p4-staging-restart-fail-verified","reconciled":"not-applied","rollbackOpened":true}`
    (`current` symlink flips before `restart`; `not-applied` reflects the
    unapplied service effect and opens rollback).
- Trivy `0.77.0` DB refresh (2026-12-20, superseding `caf653d5…`):
  new DB `0f2f1ad7…` (`UpdatedAt 2026-12-20T01:19:43Z`, `NextUpdate
  2026-12-21T01:19:43Z`) rescanned pinned rootfs `0cdf75fb…` — **227
  findings** (`CRITICAL 1, HIGH 9, MEDIUM 110, LOW 97, UNKNOWN 10`),
  **0 fixable**; scan JSON SHA-256 `d9e0536c…` (preserved in
  `/mnt/loom-data/loom-lab/wp1scan5`). Decision 1 bar holds unchanged.
Merged in PR #56 (`286d01c`).

### P4 controlled delivery Slice 4 — `loom deploy` operator CLI (merged)

1. **Objective and scope.** Implement **Option A** from the owner-approved
   (2026-12-20) G4 sequence: thin, strict `loom deploy ...` CLI subcommands
   (`propose`, `verify`, `authorize`, `execute`, `confirm`, `reconcile`,
   `status`) over the existing `src/deploy.ts` five-gate state machine and
   `src/deploy-systemd.ts` target adapter. Zero schema, migration, or
   `src/deploy*.ts` behavior changes; Option C (app SQLite migrations) remains
   deferred.
2. **Environment and upstream.** Baseline `master` at `286d01c` (PR #56);
   coverage baseline **331 pass / 0 fail / 3794 expect()** (**`96.94%` funcs /
   `93.65%` lines**; `src/deploy-systemd.ts` `100.00% / 98.68%`,
   `src/deploy.ts` `98.18% / 95.52%`). No new dependencies.
3. **Architecture and file manifest.**
   - `src/cli.ts` — add `deploy` command with strict per-subcommand allowed
     flags (`parseArgs`, `strict: true`, duplicate rejection), safe deploy error
     prefixes, and help output:
     - `loom deploy propose`: builds manifest via `buildDeployManifest` and
       calls `proposeDeploy` (`--env staging|prod`, `--artifact-dir`,
       `--target-store`, `--reason deploy|rollback`, optional `--linked-action`,
       `--why`, `--actor`, `--action`).
     - `loom deploy verify`: calls `verifyDeploy` (`--action`,
       `--artifact-dir`, `--actor`, `--evidence`).
     - `loom deploy authorize`: calls `authorizeDeploy` (`--action`, `--actor`,
       `--evidence`; human-only enforced by `src/deploy.ts`).
     - `loom deploy execute`: binds `createSystemdDeployAdapter` to the
       verified chain's `manifestSha256` (`--action`, `--target-store`,
       `--target-dir`, `--artifact-root`, `--artifact-dir`, `--service`,
       `--health-url`, optional `--deadline-ms`) and calls `executeDeploy`
       under a minimal deny-by-default `RelayPolicy` allowing
       `fixture:deploy.step` only.
     - `loom deploy confirm`: calls `confirmDeploy` with
       `createSystemdDeployAdapter` `inspect` (`--action`, `--target-store`,
       `--target-dir`, `--artifact-root`, `--service`, `--health-url`,
       `--actor`, `--evidence`).
     - `loom deploy reconcile`: calls `reconcileDeploy` (`--action`,
       `--intent`, `--attempt`, `--outcome applied|unknown|not-applied`,
       `--actor`, `--evidence`).
     - `loom deploy status`: read-only (`openExistingDb(dbPath, true)`),
       accepting `--action` (`getDeployChain`) and/or `--env`
       (`deriveCurrentDeployHash`).
   - `tests/deploy-cli.test.ts` *(new)* — end-to-end CLI subprocess tests
     (`bun src/cli.ts deploy ...`) covering help, strict flag rejection,
     missing DB refusal, read-only `status`, human-only `authorize`, full
     propose → verify → authorize → execute (nonexistent unit → `unknown`) →
     reconcile (`not-applied`) → confirm (rollback opened), and systemd
     adapter config refusals (symlinked `targetDir`, `https://` `healthUrl`,
     wrong `targetStore`).
   - `research/pi/66-p4-g4-evidence-map.md`, `SPEC.md`, `decisions.md` —
     updated to record Slice 4 completion (G4 closure still awaits explicit
     owner disposition).
4. **Test matrix.** Unknown subcommand/flags/duplicate flags rejected; missing
   DB refused without creating it; `status` read-only by `--action` and
   `--env`; non-human `authorize` refused; `execute` refuses unverified or
   wrong-store/wrong-digest artifacts; `execute` against nonexistent unit
   returns `outcome: "unknown"`, `confirm` refuses before reconcile,
   `reconcile --outcome not-applied` with `human:` actor settles, and `confirm`
   opens rollback; `https://` `healthUrl` and symlinked `targetDir` refused;
   no raw host paths or secret values leaked on failure.
5. **Security and observability.** Strict `parseArgs` allowlists per
   subcommand; `openExistingDb` prevents accidental DB creation; `deploy
   status` opens DB read-only; no shell interpolation; no credential flags;
   `safeErrors`/`deployErrorPrefixes` allow only known non-sensitive messages
   to surface (unexpected errors fall back to the generic redacted message).
   `deploy` relies on existing host-prepared lease, `grants`, human Gate 3
   (`authorizeDeploy`), and `artifactRoot` / `targetDir` containment rather
   than adding a redundant flag.
6. **Blast radius and rollback.** Additive `deploy` branch in `src/cli.ts` +
   new test file + docs; existing CLI commands and `src/deploy*.ts` untouched.
   Rollback reverts the PR cleanly.
7. **Definition of done.** Spec-first commit, red-before-green CLI tests,
   `bun run fmt && bun run lint`, `bun run check`, `bun test --coverage`
   (>= `96.94%` funcs / `93.65%` lines), `bun run drill`,
   `bun tests/evals/p4-deploy-golden.ts`, ungated `p4-staging-deploy.ts`,
   `bun audit`, `gitleaks` (`dir` + `git`), `git diff --check`, >=5 atomic
   Conventional Commits.

**Slice 4 implementation record (2026-12-20, `feat/p4-deploy-cli`):**
implemented in spec-first + red-before-green order: `loom deploy
<propose|verify|authorize|execute|confirm|reconcile|status>` in `src/cli.ts`
(`edcd1c0`) and end-to-end subprocess tests in `tests/deploy-cli.test.ts`
(`3a51b6b`, `f3e25d6`).
Verified:
- `bun run fmt && bun run lint` — exit 0 (76 files, Biome).
- `bun run check` — exit 0 (`tsc --noEmit`).
- `bun test --coverage` (unsandboxed) — exit 0, **334 pass / 0 fail / 3837
  expect()** across 24 files (**`96.94%` funcs / `93.65%` lines**;
  `src/deploy-systemd.ts` `100.00% / 98.68%`, `src/deploy.ts` `98.18% /
  95.52%`).
- `bun run drill`, `bun tests/evals/p4-deploy-golden.ts`, ungated
  `bun tests/evals/p4-staging-deploy.ts` (`skipped: true`), `bun audit` (0
  vulnerabilities across 14 packages), and `git diff --check` — all exit 0.
- **PR #57 review fix:** `--deadline-ms` on `loom deploy execute` now adds the
  supplied positive duration to `Date.now()` (with safe-integer overflow check)
  instead of passing the raw value as an absolute epoch timestamp; covered in
  `tests/deploy-cli.test.ts` with `--deadline-ms 30000`.
- `gitleaks` `8.30.1` (`dir` `7.60 MB`, `git` `389 commits` on `109ad41`) —
  exit 0, no leaks found.
- **R-002 live staging VM CLI rehearsal (2026-12-20, `109ad41` source, pinned
  Bun `1.4.4`, temporary user unit `loom-stage-r002.service`, `Linger=yes`,
  real data-disk target dir, loopback `http://` health URL, cleaned up via
  `trap EXIT`):** `loom deploy propose → verify → authorize → execute
  (--deadline-ms 30000) → confirm → status --env staging` — all exit 0:
  `execute` `state: "applied"` (`trace:systemd:loom-stage-r002.service:0c37b5372199`),
  `confirm` `confirmed: true` (`observedManifestSha256: 0c37b5372199…`, gates
  1–5 passed), `status` `currentManifestSha256: 0c37b5372199…`, unit `active`,
  health `cli-v1-ok` (HTTP 200).
Merged in PR #57 (`109ad41`).

**G4 closure packet maintenance record (2026-12-27,
`chore/trivy-refresh-2026-12-27`):** folded maintenance into the G4 closure
packet ahead of explicit human sign-off on `G4-20261220-01-AI-01`:
- **Bun `1.5.0` CI/template bump** (`.github/workflows/ci.yml`,
  `.github/ISSUE_TEMPLATE/bug_report.yml`, `ROADMAP.md`): verified under
  host1 Bun `1.5.0` — `bun run fmt && bun run lint` exit 0 (76 files),
  `bun run check` exit 0, `bun test --coverage` exit 0 (**334 pass / 0 fail /
  3837 expect()**, **`96.94%` funcs / `93.65%` lines**), `bun run drill`,
  `p4-deploy-golden.ts`, ungated `p4-staging-deploy.ts` (`skipped: true`), and
  `bun audit` (0 vulnerabilities, 14 packages) all exit 0. Pinned container
  rootfs `0cdf75fb…` (and `tests/fixtures/runner-access-worker.ts`,
  `tests/evals/runner-domain.ts`) remain at Bun `1.4.4` until rebuilt.
- **Trivy `0.77.0` DB `a109e73f…`** (`UpdatedAt 2026-12-27T01:17:07Z`,
  `NextUpdate 2026-12-28T01:17:07Z`, JSON `8bb85b34…`): 229 findings,
  **0 fixable** (+2 unfixed MEDIUM `CVE-2026-120664`, 2 unfixed MEDIUM→HIGH
  `CVE-2026-146838` joining named HIGH exceptions for review by `2027-01-11`).
- **OpenRouter fixture allowance** (`src/gateway.ts`, `decisions.md`):
  extended to `2027-01-08T00:00:00Z`.
- **Human disposition & conditional G4 closure (2026-12-27):** Ishan Singh
  **approved** `G4-20261220-01-AI-01` (`6c7e953`, owner-relayed) for candidate
  `109ad41…`, confirming R-003/R-004/R-005 (Low) deferred to P5 / pre-pilot
  hardening and acknowledging the 2 reclassified unfixed HIGH `CVE-2026-146838`
  (`libc-bin`/`libc6`) findings for review by `2027-01-11`. Owner subsequently
  **approved G4 closure** subject to five binding conditions (`decisions.md`):
  bundle-only `systemd --user` staging profile (Option C deferred); no
  production extension (pilot needs separate authorization); LOW findings
  R-003/R-004/R-005 tracked into P5/pre-pilot; `CVE-2026-146838` review date
  `2027-01-11` preserved; and **finalized upon merge of
  `chore/trivy-refresh-2026-12-27`**. P5 kickoff remains a separate action.
  **G4 CLOSED 2026-12-27** for the bundle-only `systemd --user` staging
  profile upon merge of PR #59 (`5d1fe24`, CI green on Bun `1.5.0`).

### P5 Slice 1 — operator hardening, R-003/R-005 fixes, and runbooks (merged)

1. **Objective and scope.** Begin **P5 — Operator experience and production
   hardening** ([ROADMAP.md](ROADMAP.md#L660-L695)) with the recommended
   sequence: **Slice 1 (this branch)** = ops hardening, R-003/R-005 fixes from
   G4 review `G4-20261220-01-AI-01`, and operator runbooks (`docs/runbooks.md`);
   **Slice 2** = read-only operator projections / local dashboard (zero write
   authority); **Slice 3** = install/upgrade/storage-failure drills & G5
   closure packet. Production-like pilot remains separately owner-authorized.
   Zero schema migrations or new dependencies.
2. **Environment and upstream.** Baseline `master` at `5d1fe24` (PR #59); CI
   and host1 Bun `1.5.0` (pinned container rootfs `0cdf75fb…` stays at `1.4.4`
   until rebuilt); coverage baseline **334 pass / 0 fail / 3837 expect()**
   (**`96.94%` funcs / `93.65%` lines**; `src/deploy-systemd.ts`
   `100.00% / 98.68%`, `src/deploy.ts` `98.18% / 95.52%`).
3. **Architecture and file manifest.**
   - `src/cli.ts` — expose exact non-sensitive `src/deploy.ts` refusal
     messages (**R-003**: prod self-auth, environment separation, stale/mismatch
     manifest at verify, artifact hash/bytes conflicts, migration/irreversible
     refusals).
   - `src/deploy.ts` — reject `verifyDeploy` and `authorizeDeploy` on already
     terminal chains (**R-005** hygiene).
   - `src/deploy-systemd.ts` — cancel/drain `res.body` in `defaultProbe`
     (**R-005** hygiene).
   - `docs/runbooks.md` *(new)* — concise operator runbook covering runtime
     pins, backup/restore, kill/reset, `loom deploy` five gates + rollback +
     reconcile (explicitly covering **R-004** symlink-before-restart recovery),
     and recurring maintenance (Trivy DB, OpenRouter allowance,
     `CVE-2026-146838` review date `2027-01-11`).
   - `tests/deploy-cli.test.ts`, `tests/deploy.test.ts`,
     `tests/deploy-systemd.test.ts` — red-before-green tests covering R-003 and
     R-005.
4. **Test matrix.** CLI subprocess assertions verifying exact redacted reasons
   on `prod` self-auth, environment separation, and verify manifest mismatch
   (zero raw host paths); unit tests proving `verifyDeploy`/`authorizeDeploy`
   throw on terminal chains; `defaultProbe` cancels response body without
   leaking or breaking `res.ok` return value.
5. **Security and observability.** Only static, path-free error messages are
   added to `src/cli.ts`'s safe error list; `docs/runbooks.md` contains no
   internal IPs, hostnames, usernames, or credentials.
6. **Blast radius and rollback.** Minimal targeted edits to `src/cli.ts`,
   `src/deploy.ts`, `src/deploy-systemd.ts`, tests, and new `docs/runbooks.md`;
   no schema or CLI flag changes. Reverts cleanly.
7. **Definition of done.** Spec-first commit, red-before-green tests,
   `bun run fmt && bun run lint`, `bun run check`, `bun test --coverage`
   (>= `96.94%` funcs / `93.65%` lines), `bun run drill`,
   `bun tests/evals/p4-deploy-golden.ts`, ungated `p4-staging-deploy.ts`,
   `bun audit`, `gitleaks` (`dir` + `git`), `git diff --check`, >=5 atomic
   Conventional Commits.

**P5 Slice 1 implementation record (2026-12-27, `feat/p5-ops-hardening`):**
implemented in spec-first + red-before-green order: safe R-003 deploy refusal
diagnostics (`src/cli.ts`), R-005 terminal-chain guards in
`verifyDeploy`/`authorizeDeploy` (`src/deploy.ts`) and `res.body.cancel()` in
`defaultProbe` (`src/deploy-systemd.ts`), tests (`482eeb8`), and
`docs/runbooks.md` (incl. R-004 symlink-before-restart recovery guidance and
recurring maintenance schedule).
Verified on Bun `1.5.0`:
- `bun run fmt && bun run lint` — exit 0 (76 files, Biome).
- `bun run check` — exit 0 (`tsc --noEmit`).
- `bun test --coverage` (unsandboxed, Bun `1.5.0`) — exit 0, **337 pass /
  0 fail / 3854 expect()** across 24 files (**`96.94%` funcs / `93.63%` lines**;
  `src/deploy-systemd.ts` `100.00% / 98.27%`, `src/deploy.ts` `98.21% /
  95.57%`; 0.02 pp line-rounding note from `defaultProbe` empty `catch {}`).
- `bun run drill`, `bun tests/evals/p4-deploy-golden.ts`, ungated
  `bun tests/evals/p4-staging-deploy.ts` (`skipped: true`), `bun audit` (0
  vulnerabilities, 14 packages), and `git diff --check` — all exit 0.
Merged in PR #60 (`644d4d6`).

### P5 Slice 2 — read-only operator projections and local dashboard (merged)

1. **Objective and scope.** Deliver the P5 read-only dashboard/CLI projections
   ([ROADMAP.md](ROADMAP.md#L668-L673)): run/task/phase, lease/kill state,
   pending approvals, usage/pricing mode (`meter-only` vs `capped`),
   unresolved outbox/domain effects, and latest deploy hashes — with bounded
   pagination/cursors, `asOf` timestamps, loopback-only HTTP binding, strict
   HTML escaping, and **zero write authority**. Zero schema migrations or new
   dependencies. Remote/public hosting and authentication remain out of scope.
2. **Environment and upstream.** Baseline `master` at `644d4d6` (PR #60); Bun
   `1.5.0`; coverage baseline **337 pass / 0 fail / 3854 expect()**
   (**`96.94%` funcs / `93.63%` lines**).
3. **Architecture and file manifest.**
   - `src/dashboard.ts` *(new)* — cohesive module exposing:
     - `buildDashboardSnapshot(db, options)`: read-only projection over an
       already-open `Database` (`limit` `1..50`, default `20`; non-negative
       integer `cursor` offset; returns `asOf`, `globalKill`,
       `unresolvedDomains`, `deploy: { staging, prod }`, paginated `runs`, and
       optional `selectedRun` reusing `getRunStatus`, `listTasks`, and recent
       bounded `deploy_chains`).
     - `renderDashboardHtml(snapshot)`: semantic, keyboard-accessible, zero-JS
       HTML with strict `escapeHtml` on every dynamic value and explicit
       read-only + `asOf` header.
     - `createDashboardServer({ dbPath, hostname?, port? })`: validates
       loopback-only bind (`127.0.0.1` / `::1` / `[::1]`), opens DB read-only
       via `openExistingDb(dbPath, true)` per request, allows `GET`/`HEAD` only
       (`405` otherwise), serves `/`, `/api/snapshot`, and `/healthz` with
       strict CSP, `X-Content-Type-Options: nosniff`, and
       `Cache-Control: no-store`.
   - `src/index.ts` — export `buildDashboardSnapshot`, `renderDashboardHtml`,
     `createDashboardServer`, and snapshot types.
   - `src/cli.ts` — add `loom dashboard --db PATH [--host 127.0.0.1] [--port N]`
     (loopback-only, read-only).
   - `tests/dashboard.test.ts` *(new)* — red-before-green tests for snapshot
     projection/pagination, XSS escaping, semantic landmarks, loopback bind
     refusal, `POST` → `405`, missing DB → `503`, unknown `runId` → `404`,
     invalid `limit`/`cursor` → `400`, security headers, and `loom dashboard`
     CLI help/non-loopback refusal.
4. **Test matrix.** Valid paginated runs + `nextCursor`; `selectedRun` with
   tasks/leases/kills/budgets/open approvals/outbox/deploy chains; `<script>`
   payloads escaped in HTML; non-loopback hostname rejected; write methods
   return `405`; missing DB returns `503` without creating file; unknown run
   returns `404`; invalid pagination returns `400`; strict CSP/nosniff/no-store
   headers present; `loom dashboard` in `help --json` and rejects non-loopback
   `--host`.
5. **Security and observability.** Read-only SQLite connections only; loopback
   bind only; `GET`/`HEAD` only; strict CSP (`default-src 'none'; style-src
   'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors
   'none'`); error responses never expose raw host paths, stack traces, or
   credential material; never exposes memory bodies, prompts, or secrets.
6. **Blast radius and rollback.** Additive `src/dashboard.ts`, exports, thin
   `loom dashboard` CLI branch, and new tests; zero changes to existing ledger,
   deploy, or runner logic. Reverts cleanly.
7. **Definition of done.** Spec-first commit, red-before-green tests,
   `bun run fmt && bun run lint`, `bun run check`, `bun test --coverage`
   (>= `96.94%` funcs / `93.63%` lines), `bun run drill`,
   `bun tests/evals/p4-deploy-golden.ts`, ungated `p4-staging-deploy.ts`,
   `bun audit`, `gitleaks` (`dir` + `git`), `git diff --check`, >=5 atomic
   Conventional Commits.

**P5 Slice 2 implementation record (2026-12-27, `feat/p5-readonly-dashboard`):**
implemented in spec-first + red-before-green order: `src/dashboard.ts`
(`buildDashboardSnapshot`, `renderDashboardHtml`, `createDashboardServer`),
exports in `src/index.ts`, thin loopback-only `loom dashboard` command in
`src/cli.ts`, and `tests/dashboard.test.ts` (incl. pagination, empty-table,
deploy-row, and HTTP bounds coverage).
Verified on Bun `1.5.0`:
- `bun run fmt && bun run lint` — exit 0 (78 files, Biome).
- `bun run check` — exit 0 (`tsc --noEmit`).
- `bun test --coverage` (unsandboxed, Bun `1.5.0`) — exit 0, **342 pass /
  0 fail / 3908 expect()** across 25 files (**`97.13%` funcs / `93.89%` lines**;
  `src/dashboard.ts` **`100.00%` funcs / `97.85%` lines**; exceeds baseline
  `96.94%` / `93.63%`).
- `bun run drill`, `bun tests/evals/p4-deploy-golden.ts`, ungated
  `bun tests/evals/p4-staging-deploy.ts` (`skipped: true`), `bun audit` (0
  vulnerabilities, 14 packages), and `gitleaks` `dir` + `git` (0 leaks) — all
  exit 0.
Merged in PR #61 (`dcbd669`).

### P5 Slice 3 — install/upgrade/storage-failure drills and G5 packet (merged)

1. **Objective and scope.** Verify the remaining P5 / G5 exit readiness items
   ([ROADMAP.md](ROADMAP.md#L668-L699)) — reproducible
   fresh install, prior-schema upgrade (`v1` → `v14`), backup/restore on a
   separate target, failed-upgrade restore-based rollback, storage-failure
   safety (read-only DB, corrupt DB, missing DB, operator lease expiry /
   dashboard outage independence), supply-chain pin checks, concise retention /
   secret-handling / troubleshooting runbook additions, and a truthful G5
   evidence map ready for independent review and owner disposition. Minimal
   hardening fix in `src/dashboard.ts` wraps `openExistingDb` so corrupt /
   unreadable DBs return `503` instead of throwing. No G5 closure claim or
   production authority is granted by this slice alone.
2. **Environment and upstream.** Baseline `master` at `dcbd669` (PR #61); Bun
   `1.5.0` (pinned rootfs `0cdf75fb…` stays Bun `1.4.4`); coverage baseline
   **342 pass / 0 fail / 3908 expect()** (**`97.13%` funcs / `93.89%` lines**).
3. **Architecture and file manifest.**
   - `tests/p5-drills.test.ts` *(new)* — portable operational drills: fresh
     install + CLI/dashboard smoke, WAL-checkpointed backup/restore on a
     separate target with SHA-256 verification, legacy schema upgrade (`v1` →
     `v14`) + failed-upgrade backup restore rollback, read-only / corrupt /
     missing DB admission safety, lease-expiry & dashboard-outage independence,
     and dependency/license/CI pin checks.
   - `docs/runbooks.md` — add §7 covering audit/artifact retention, secret
     handling, failed-upgrade rollback, and quick troubleshooting.
   - `research/pi/67-p5-g5-evidence-map.md` *(new)* — G5 exit evidence map,
     support matrix, recurring maintenance dates, and explicit remaining
     review/approval gates.
4. **Test matrix.** Fresh DB init → `loom status`/`audit`/`dashboard`; backup
   SHA-256 + separate-target restore preserving run/task/deploy/audit rows;
   legacy `v1` → `v14` upgrade preserving records; faulted migration failing
   closed without corrupting backup and restoring cleanly; `0o444` read-only DB
   refusing writes while read-only audit/dashboard keep serving; corrupt DB
   failing closed (`503` on dashboard, non-zero CLI, no host-path leak);
   missing DB never created; expired lease blocking writes with no dashboard
   running; `package.json` zero runtime deps, MIT license, `bun.lock` present,
   CI pinned to `bun-version: 1.5.0` and `--frozen-lockfile`.
5. **Security and observability.** No secrets, raw prompts, internal IPs, or
   hostnames; throwaway temp stores only; error paths must never expose raw
   host paths or stack traces; `gitleaks` `dir` + `git` and `bun audit` clean.
6. **Blast radius and rollback.** Drill tests, runbook/evidence docs, and a
   minimal `try/catch` in `src/dashboard.ts` returning `503` on
   `openExistingDb` failure (found by the corrupt-DB drill); zero changes to
   ledger, deploy, runner, schema, or lockfile. Reverts cleanly.
7. **Definition of done.** Spec-first commit, `bun run fmt && bun run lint`,
   `bun run check`, `bun test --coverage` (>= `97.13%` funcs / `93.89%` lines),
   `bun run drill`, `bun tests/evals/p4-deploy-golden.ts`, ungated
   `p4-staging-deploy.ts`, `bun audit`, `gitleaks` (`dir` + `git`),
   `git diff --check`, >=5 atomic Conventional Commits.

**P5 Slice 3 implementation record (2026-12-27, `feat/p5-drills-g5-packet`):**
added portable operational drills (`tests/p5-drills.test.ts`), fixed a real
unhandled-open bug caught by the corrupt-DB drill (`src/dashboard.ts` now
returns `503` when `openExistingDb` throws), added retention / secret-handling /
upgrade-rollback / troubleshooting guidance (`docs/runbooks.md` §7), and
compiled the pending G5 evidence map (`research/pi/67-p5-g5-evidence-map.md`).
Verified on Bun `1.5.0`:
- `bun run fmt && bun run lint` — exit 0 (79 files, Biome).
- `bun run check` — exit 0 (`tsc --noEmit`).
- `bun test --coverage` (unsandboxed, Bun `1.5.0`) — exit 0, **347 pass /
  0 fail / 3941 expect()** across 26 files (**`97.13%` funcs / `93.89%` lines**;
  `src/dashboard.ts` **`100.00%` funcs / `97.92%` lines**).
- `bun run drill`, `bun tests/evals/p4-deploy-golden.ts`, ungated
  `bun tests/evals/p4-staging-deploy.ts` (`skipped: true`), `bun audit` (0
  vulnerabilities, 14 packages), `gitleaks` `dir` + `git` (0 leaks), and
  `git diff --check` — all exit 0.
Merged in PR #62 (`399f7c6`).

### P5 Slice 4 — Issue #63 remediation (merged)

1. **Objective and scope.** Resolve all six confirmed defects tracked in
   [issue #63](https://github.com/ishansing/dr.loom/issues/63) from the PR
   #58–#62 review (`399f7c6`):
   - **R-001 (High):** enforce loopback `Host` header validation in
     `createDashboardServer` to block cross-origin DNS rebinding.
   - **R-002 (High):** redact `DashboardSnapshot.selectedRun` via explicit
     non-sensitive allowlists for `outbox` (omit raw `payload` and `workspace`),
     `leases` (omit raw `workspace`; expose hashed `workspaceRef` and
     `expired`), and `domains` (omit raw `workspace`, `config` roots,
     `cgroupLeaf`, and `endpoint`).
   - **R-003 (Medium):** add `totals` and `truncated` metadata for `tasks`,
     `outbox`, `domains`, and `deployChains`, and render accurate totals in
     `renderDashboardHtml`.
   - **R-005 (Medium):** surface legacy-only runs (`transitions`, `audit`,
     `outbox`, `domains`) and killed-only `run:*` rows (`kills`) in the
     dashboard Runs list with `legacy: true` (and single-query kill-scope lookup
     instead of N+1 `getKillStatus`).
   - **R-009 (Medium):** guard `new URL(req.url)` (`400`), add
     `Allow: GET, HEAD` on `405`, reject empty/whitespace `?run=` (`400`), and
     map `runKey` / scope validation errors to `400` instead of `500`.
   - **R-008 / R-011 / R-014 (Medium/Low docs):** correct `docs/runbooks.md`
     (bare `::1`, `transitions` trigger status, `fixture:gateway-call` prompt
     persistence vs redacted dashboard), mark P5 Slice 3 merged in `SPEC.md` and
     `decisions.md`.
   - **Out of scope:** R-004 HTML projection expansion, R-006 G5 benchmark /
     RO-FS / outage / lifecycle drills, R-007 gate/human-review closure, and
     schema migrations. Note on **R-005:** `ALL_RUNS_CTE` keeps `kills`
     `run:*` rows visible even if a malformed latch contains whitespace so an
     engaged kill latch is never silently hidden from operators.
2. **Environment and upstream.** Branch `fix/p5-issue-63-dashboard-docs` from
   `origin/master` (`399f7c6`); zero new dependencies (`bun install
   --frozen-lockfile` installed pinned devDependencies `@biomejs/biome@2.5.14`,
   `@types/bun@1.4.2`, `typescript@5.9.3`). Local Bun `1.4.3` (SQLite `3.53.4`);
   CI pins Bun `1.5.0`. Baseline: `bun run lint` exit 0 (79 files),
   `bun run check` exit 0 (`tsc --noEmit`).
3. **Architecture and file manifest.**
   - `src/dashboard.ts` — `parseLoopbackHostHeader` (`isValidPort`) loopback
     guard, extracted `handleDashboardRequest`, explicit non-sensitive
     projection helpers (`DashboardLeaseSummary`, `DashboardOutboxSummary`,
     `DashboardDomainSummary`), `totals`/`truncated` fields with
     `formatTruncatedSuffix`, `UNION` query for legacy/killed runs with
     `legacy` flag, single `kills` scope query, reused `hasDeploy` check,
     `Allow: GET, HEAD`, guarded `new URL`, empty/invalid `run` → `400`,
     accurate HTML counts & legacy badge.
   - `src/index.ts` — export `DashboardDomainSummary`,
     `DashboardLeaseSummary`, and `DashboardOutboxSummary`.
   - `tests/dashboard.test.ts` — red-before-green regressions covering R-001,
     R-002, R-003, R-005, and R-009.
   - `docs/runbooks.md` — fix §4 bare `::1` note and §7 append-only / prompt
     persistence statements.
   - `SPEC.md`, `decisions.md` — Slice 3 merged status, Slice 4 contract, and
     ADR-036.
4. **Test matrix.** Non-loopback/spoofed/missing `Host` rejected (`403`) and
   valid loopback `Host` (`127.0.0.1:<port>`, `[::1]:<port>`, `::1`) accepted;
   `/api/snapshot` omits raw `outbox[].payload`, sentinel prompt, `leases[].workspace`,
   and `domains` host paths while retaining safe hashes/metadata; 5 outbox
   intents with `limit=2` report `totals.outbox === 5`, `truncated.outbox === true`,
   and HTML displays `5 (showing 2 of 5)`; legacy-only `transitions` run and
   killed-only `run:*` run appear in `runs.items` with `legacy: true` and
   accurate `killed`; `PUT`/`OPTIONS` return `405` with `Allow: GET, HEAD`;
   `?run=bad%20id` and `?run=` return `400`; `new URL` helper/error path
   returns `400`.
5. **Security and observability.** Fails closed on invalid `Host` before
   routing/DB access; zero raw prompts, payloads, or absolute host paths in
   `/api/snapshot`; `SECURITY_HEADERS` applied to all responses including `403`
   and `400`; no secret logging; no schema changes.
6. **Blast radius and rollback.** Scoped to `src/dashboard.ts`, `src/index.ts`
   type exports, `tests/dashboard.test.ts`, and governance/runbook docs.
   `DashboardSnapshot` intentionally removes raw `outbox[].payload`,
   `leases[].workspace`, and raw `domains` paths (ADR-036). Reverts cleanly.
7. **Definition of done.** Red-before-green tests, `bun run lint`,
   `bun run check`, `bun test --coverage` (noting any sandbox/Bun-`1.4.3`
   limits truthfully), `bun run drill`, `bun tests/evals/p4-deploy-golden.ts`,
   ungated `p4-staging-deploy.ts`, `bun audit` (no auto-fix / no `--latest`),
   `gitleaks`, `git diff --check`,
   green upstream CI on pinned Bun `1.5.0`, and human review/merge by Ishan
   Singh.

**P5 Slice 4 local verification record (2026-12-27,
`fix/p5-issue-63-dashboard-docs`):**
- Red-before-green confirmed on `tests/dashboard.test.ts` (5 pass / 3 fail
  hitting R-001 `200` vs `403`, R-002 leaked `SENTINEL_SECRET_PROMPT_12345`,
  and R-003 missing `totals.outbox`).
- `bun install --frozen-lockfile` — exit 0 (8 dev packages installed).
- `bun run lint` — exit 0 (79 files, Biome).
- `bun run check` — exit 0 (`tsc --noEmit`).
- `git diff --check` — exit 0.
- `bun test --coverage` (sandboxed, Bun `1.4.3` / SQLite `3.53.4`) — exit 1:
  **345 pass / 5 fail / 3980 expect()** across 26 files (**`96.31%` funcs /
  `97.19%` lines**; `src/dashboard.ts` **`100.00%` funcs / `96.21%` lines**;
  baseline on this host before edit was 342 pass / 5 fail / 3920 expect(),
  `96.31%` funcs / `97.31%` lines). All 8 tests in `tests/dashboard.test.ts`
  and all tests in `tests/p5-drills.test.ts` pass; the 5 failures are the same
  pre-existing sandbox/Bun-`1.4.3` failures (`gateway-channel.test.ts:376`,
  `runner-direct.test.ts:689,710`, `runner-launch.test.ts:565`,
  `schema-v2.test.ts:309`).
- `bun run drill`, `bun tests/evals/p4-deploy-golden.ts`, and ungated
  `bun tests/evals/p4-staging-deploy.ts` (`skipped: true`) — all exit 0.
- `bun audit` — exit 0 (0 vulnerabilities, 14 packages).
- `gitleaks 8.30.1` (archive SHA-256
  `551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb`, binary
  SHA-256 `88f91962aa2f93ac6ab281d553b9e125f5197bbbce38f9f2437f7299c32e5509`):
  `dir` (`4.10 MB`) and `git` (`420 commits`, `4.40 MB`) — exit 0, no leaks
  found.
- Upstream CI on PR #64 (`b5b2ab6`, pinned Bun `1.5.0`, run
  [`52120109572`](https://github.com/ishansing/dr.loom/actions/runs/52120109572/job/161163777906))
  — **SUCCESS** (supersedes `67ce1f4` run `52111605469`).
Merged in PR #64 (`06cf4b3`); issue #63 closed.

**Post-merge G5 readiness check & R-001 refresh (2026-12-28, `docs/p5-g5-review`):**
- Clean `master` `06cf4b3`: `bun run lint` (79 files), `bun run check`,
  `bun test --coverage` (**351 pass / 0 fail / 4017 expect()**, **`97.13%`
  funcs / `93.82%` lines**; `src/dashboard.ts` `100.00% / 96.69%`),
  `bun run drill`, `p4-deploy-golden.ts`, ungated `p4-staging-deploy.ts`
  (`skipped: true`), and `bun audit` (0 vulnerabilities, 14 packages) — all
  exit 0 on Bun `1.5.0`.
- `ishan-reviewer` advisory report persisted at
  [2026-12-28-p5-g5-gate-06cf4b3.md](research/reviews/2026-12-28-p5-g5-gate-06cf4b3.md)
  (`G5-20261228-01-AI-01`, `CHANGES REQUESTED`, disposition `PENDING`).
- **R-001 closed:** checksum-verified `gitleaks 8.30.1` restored (`dir`
  `7.77 MB` and `git` `428 commits`, `4.42 MB` — exit 0, 0 leaks); Trivy
  `0.77.0` DB refreshed on staging VM into `/mnt/loom-data/loom-lab/wp1scan7`
  (`07d60aea5044d23b8b462a90d96208baff151318e46ec835e743e6d6d70094f4`,
  `UpdatedAt 2026-12-28T13:15:19Z`, `NextUpdate 2026-12-29T13:15:19Z`;
  `scan7.json` SHA-256
  `c816de0ac26c198488273164f9fac6f4f0502f4052d5cdf3f745a93dd5b8729d`):
  **229 findings, 0 fixable** (`CRITICAL 1, HIGH 11, MEDIUM 110, LOW 97,
  UNKNOWN 10`; **0 added / 0 removed / 0 reclassified** vs `wp1scan6`
  `a109e73f…`).
- **R-002 / R-004 / R-006 remediation (2026-12-28, `docs/p5-g5-review`):**
  - Expanded `renderDashboardHtml` (`src/dashboard.ts`) with redacted tables
    (`Leases`, `Threads`, `Pending approvals`, `Interrupted actions`,
    `Unresolved outbox`, `Domains` with truncation suffixes), preserved `&run=`
    on `Previous`/`Next` pager links, added `scope="col"` on headers and a skip
    link (`#main`).
  - Added `tests/evals/p5-load-bench.ts` (100,000 valid audit rows, Bun `1.5.0`,
    AMD Ryzen 9 5900HS / 16 threads, 20 samples): **`snapshotP50Ms: 331.76`**,
    **`snapshotP95Ms: 793.03` <= `1000`**, `snapshotMaxMs: 925.22`,
    `htmlP95Ms: 0.2`.
  - Added read-only parent directory (WAL fail-closed, root caveat noted),
    gateway outage (`503` + timeout), and store init / idempotent reopen /
    temp-dir cleanup checks in `tests/p5-drills.test.ts` (plus `interrupted` +
    outbox-attempt + unclosed-IPv6 tests in `tests/dashboard.test.ts`).
    *Narrowed scope note:* the store-init test itself proves DB init,
    idempotent reopen, and temp-dir cleanup; separate `v1`→`v14` upgrade and
    backup-restore tests prove DB schema upgrade and recovery.
  - **Git-checkout install/update/uninstall drill (2026-12-29, owner decision
    `1A`, Bun `1.5.0`):** cloned prior commit `dcbd669` into a throwaway
    directory, ran `bun install --frozen-lockfile`, initialized and seeded
    `run-life`, updated checkout `dcbd669` → `63253a8`, reinstalled with
    `bun install --frozen-lockfile`, confirmed CLI `status`/`audit` and
    dashboard `/api/snapshot?run=run-life` (`200 OK`), and removed app + data
    dirs with zero stray state (`LIFECYCLE_OK`). Standalone binary/tarball
    installer (`1B`) is explicitly deferred to pre-GA.
  - Full gate (Bun `1.5.0`): `bun run fmt && bun run lint` (80 files),
    `bun run check`, `bun test --coverage` (**355 pass / 0 fail / 4042
    expect()**, **`97.13%` funcs / `93.93%` lines**; `src/dashboard.ts`
    **`100.00%` / `98.55%`**), `bun run drill`, `p4-deploy-golden.ts`, ungated
    `p4-staging-deploy.ts` (`skipped: true`), and `git diff --check` — all
    exit 0.
- **Ishan-executed CLI orientation timing check (2026-12-29, on `88f035f`):**
  owner relayed that **Ishan Singh (Principal Developer)** ran the provided
  step-by-step CLI walkthrough against throwaway `/tmp/loom-orient/drill.db`
  (`loom status`, `loom kill status`, `loom audit`); located
  `plan`/`committed`/`step-2`, `run-orient` clear vs `run:run-orient-held`
  `blocked: true` (`drill hold`), lease `supervisor-a` epoch `1`, pending
  high-risk action `…9001`, allowed action `…9002` / unresolved outbox `…9102`,
  and `0` unresolved domains in **`2.5 s`** (`<= 05:00` target). *Provenance
  note:* owner-relayed run using provided step-by-step CLI commands (not an
  unassisted runbook-only blind test; unassisted operator observation continues
  in P6). PR #65 merged at `3f0c4ad`. Owner relayed *"Approved by Ishan"* on
  `2026-12-29` for `G5-20261228-01-AI-01` (recorded in
  [2026-12-28-p5-g5-gate-06cf4b3.md](research/reviews/2026-12-28-p5-g5-gate-06cf4b3.md),
  no direct signature claimed). **G5 CLOSED (private beta ceiling) 2026-12-29**
  by owner approval, effective upon merge of `docs/p5-g5-disposition`, under
  all four binding conditions in `ADR-037` (`decisions.md`): (1) `1A`
  Git-checkout install only with `1B` packaging deferred to pre-GA; (2) Option
  C deferred and P6 pilot separately owner-authorized; (3) unassisted blind
  runbook-only observation in P6; (4) maintenance dates preserved. Merged in
  PR #66 (`31ab8b6`).

**Post-G5 maintenance refresh (2026-12-29, `chore/trivy-refresh-2026-12-29`):**
- **Trivy `0.77.0` `wp1scan8`** on staging VM (`/` `6.3G` free, 42%;
  `/mnt/loom-data` `33G` free, 30%): DB
  `bfbb014299f0c037fdfed38ece1fab45c91baa26d11d3bd33e60cfe230a710fc`
  (`UpdatedAt 2026-12-29T07:14:17Z`, `NextUpdate 2026-12-30T07:14:17Z`);
  `scan8.json` SHA-256
  `ecfa0bebc5bc76030cb597fb9ff2191b057369b3d01a0095f15338d56095ccfa`:
  **231 findings, 0 fixable** (`CRITICAL 1, HIGH 11, MEDIUM 108, LOW 99,
  UNKNOWN 12`). Diff vs `wp1scan7` (`07d60aea…`): `+2` new unfixed `UNKNOWN`
  (`CVE-2026-147836`, `CVE-2026-147837` in `perl-base` `5.36.0-7+deb12u4`),
  `0` removed, `2` reclassified `MEDIUM → LOW` (`CVE-2026-120664` in
  `libssl3`/`openssl` `3.0.22-1~deb12u2`).
- **`gitleaks 8.30.1`** (SHA-256 verified): `dir` (`7.80 MB`) and `git`
  (`451 commits`, `4.48 MB`) — exit 0, 0 leaks.
- **`bun audit`** (Bun `1.5.0`): exit 0, 0 vulnerabilities (14 packages).

### P6 — Private pilot, release candidate and GA (active — non-sensitive staging only)

Activated **2026-12-29** (`ADR-038`; owner approved `1A / 2A / 3A / 4A / 5=2026-12-30`).
Full rationale and options live in
[68-p6-activation-draft.md](research/pi/68-p6-activation-draft.md).

1. **Objective and scope.** Run **≥4 active weeks** (`2026-12-30` →
   `>= 2027-01-27`) and record **≥30 supervised workflow attempts** (incl.
   failures and handoffs) across 3 non-sensitive staging workloads: (1) Loom
   itself (existing change), (2) one small greenfield TS/Bun utility repo, and
   (3) the `systemd --user` staging deploy target. Complete an independent
   **non-author blind runbook drill** (`1A` install, status/resume, restore).
   Zero production traffic, customer data, PII, or secrets permitted.
2. **Environment and upstream.** Control plane & CI: Bun `1.5.0`, SQLite
   schema `v14`, MIT, zero runtime deps, Git-checkout install (`1A`). Direct
   worker rootfs rebuilt **`2026-12-30`** to **`30952d98…`** (Bun `1.5.0`
   `323303f7…`, `debian:12-slim` `sha256:89752e4ca018…`, snapshot
   `20261230T000000Z`, `sed -i -E` snapshot-rewrite fix; 3/3 cross-host
   manifest match; live `crun` `greenfield-driver.ts` pass, UID/GID
   `165531:165531`, `stopped: true`, `failure: null`; seccomp canonical
   `4d3230dc6a11ce195e6659118816b236a66d2775ec1616b79a4bb962b8cdaa7c`
   *(WP-1f minimized `profile-rec.json`, qualified **`2027-01-01`**; also
   passed with adapted `ecae3b49…` on `2026-12-30`)*; old `0cdf75fb…` kept on
   VM for rollback; Docker
   `LOOM_LAB_IMAGE` alignment remains pending before bumping
   `runner-access-worker.ts`/`runner-domain.ts`).
   OpenRouter free-tier fixture allowance extended to **`2027-02-05T00:00:00Z`**
   (`src/gateway.ts`, hard `cost-tokens` cap). Latest Trivy `wp1scan11` (DB
   `8fc6aee6ac06632189d18e6b1a30ded7aec23b5baca0c7223c8a9976ed11a135`,
   `UpdatedAt 2026-12-31T07:08:14Z`, `NextUpdate 2027-01-01T07:08:14Z`,
   `DownloadedAt 2027-01-01T11:09:10Z`, `scan11.json`
   `ff7696760f26fd1c340eedfb58b12e407fc089466ccdd12003a28e09bace38cb`):
   239 findings, 0 fixable (`CRITICAL: 1, HIGH: 11, MEDIUM: 116, LOW: 99,
   UNKNOWN: 12`; `0` added/removed, `8` reclassified `UNKNOWN → MEDIUM` in
   `libssl3`/`openssl` `3.0.22-1~deb12u2` vs `wp1scan10`); `CVE-2026-146838`
   review **`2027-01-11`**.
3. **Architecture and file manifest.**
   - `src/gateway.ts` — extend `GATEWAY_FIXTURE_ALLOWANCE_EXPIRES_AT` to
     `2027-02-05T00:00:00Z`.
   - `docs/runbooks.md` — sync §5 OpenRouter expiry.
   - `research/pilot/pilot-attempts.md` *(new)* — sanitized append-only log of
     all ≥30 attempts.
   - `research/pilot/operator-drill.md` *(new)* — blind non-author runbook
     drill record (`PENDING`).
   - `research/pilot/p6-g6-evidence-map.md` *(new)* — G6 exit map (`PENDING`).
   - Pre-GA backlog folded into RC prep (`4A`): G4 R-003 cleanup (`--reason
     promote`, unused `confirm --artifact-root`) and rootfs `1.4.4`→`1.5.0`
     rebuild. `1B` standalone packaging and Option C stay deferred past 1.0.
4. **Test, attempt, and G6 exit matrix.** ≥4 active weeks; ≥30 attempts with
   full denominator & exclusions vs P3 baselines (`bun run baseline`); 100%
   deterministic safety gate pass; ≥1 blind non-author runbook drill; frozen RC
   with full CI/security/deploy evidence; product-owner + operator sign-off.
5. **Security and observability.** Non-sensitive staging repos only; pin exact
   SHA, Bun, model ID, policy hash, and budget cap per attempt; any safety
   regression / lost attribution / failed recovery immediately triggers
   `loom kill engage` and requires regression test + fresh verification; zero
   raw prompts/IPs/credentials in committed pilot logs (`gitleaks` clean).
6. **Blast radius and rollback.** Isolated staging workspaces and per-repo
   SQLite stores; zero production authority. Abort via kill latch, preserve
   store/hashes, restore staging bundle via `loom deploy`.
7. **Definition of done (G6 exit / 1.0).** Pilot log (≥4 weeks, ≥30 attempts),
   blind non-author drill, root-cause regression fixes merged, fresh RC gate on
   Bun `1.5.0` (`fmt`/`lint`, `check`, `test --coverage`, `drill`,
   `p4-deploy-golden.ts`, live staging deploy, `bun audit`, `gitleaks`
   `dir`+`git`, fresh Trivy), release notes/support matrix, independent
   boundary review, and owner + operator sign-off.

### P6 RC-prep Slice 1 — G4 R-003 CLI cleanup (active)

1. **Objective and scope.** Close the remaining **G4 R-003** items folded into
   P6 RC prep (`ADR-038`, `4A`): allow `--reason promote` in `loom deploy
   propose` and remove the unused `--artifact-root` flag from `loom deploy
   confirm` without weakening `createSystemdDeployAdapter`'s required
   `artifactRoot` check for `execute`.
2. **Environment and upstream.** Branch `feat/p6-rc-prep-r003` from `master`
   `1b865fa` (PR #67 merged); Bun `1.5.0`; coverage baseline **355 pass / 0 fail
   / 4042 expect()** (**`97.13%` funcs / `93.93%` lines**).
3. **Architecture and file manifest.**
   - `src/deploy-systemd.ts` — extract `SystemdInspectAdapterOptions` /
     `createSystemdInspectAdapter` sharing the existing `inspect` helper while
     keeping `artifactRoot` strictly required on `createSystemdDeployAdapter`.
   - `src/index.ts` — export `SystemdInspectAdapterOptions` and
     `createSystemdInspectAdapter`.
   - `src/cli.ts` — allow `--reason promote` on `deploy propose` (existing
     `proposeDeploy` enforces `prod` + confirmed matching staging link); drop
     unused `artifact-root` from `deploy confirm` allowlist and use
     `createSystemdInspectAdapter`; update usage string.
   - `tests/deploy-cli.test.ts` — red-before-green tests for `--reason promote`
     and `confirm` without `--artifact-root` (plus rejecting `--artifact-root`
     on `confirm`).
   - `docs/runbooks.md` — sync `deploy confirm` / `propose` commands and §6.
4. **Test matrix.** `propose --reason promote` succeeds for `prod` linked to a
   confirmed matching staging chain and rejects missing link / staging env via
   `proposeDeploy`; `confirm` succeeds without `--artifact-root` and rejects
   unexpected `--artifact-root`; `execute` still requires `--artifact-root`.
5. **Security and observability.** No weakening of `execute` /
   `createSystemdDeployAdapter` containment; `proposeDeploy` enforces staging
   confirmation & environment separation; safe-error handling unchanged.
6. **Blast radius and rollback.** Narrow CLI + inspect-adapter helper change;
   `createSystemdDeployAdapter` signature unchanged; reverts cleanly.
7. **Definition of done.** Spec-first commit, red-before-green tests,
   `bun run fmt && bun run lint`, `bun run check`, `bun test --coverage`
   (>= `97.13%` funcs / `93.93%` lines), `bun run drill`,
   `p4-deploy-golden.ts`, ungated `p4-staging-deploy.ts`, `bun audit`,
   `gitleaks` (`dir` + `git`), `git diff --check`, >=5 atomic Conventional
   Commits.

**P6 RC-prep Slice 1 implementation record (2026-12-29, `feat/p6-rc-prep-r003`):**
added `createSystemdInspectAdapter` (`src/deploy-systemd.ts`, exported in
`src/index.ts`) keeping `artifactRoot` required on `createSystemdDeployAdapter`,
enabled `--reason promote` on `loom deploy propose` and removed unused
`--artifact-root` from `loom deploy confirm` (`src/cli.ts`), updated
`tests/deploy-cli.test.ts` (red-before-green) and `docs/runbooks.md`.
Verified on Bun `1.5.0`:
- `bun run fmt && bun run lint` (80 files, Biome), `bun run check`,
  `git diff --check` — exit 0.
- `bun test --coverage` — exit 0, **357 pass / 0 fail / 4050 expect()**
  across 26 files (**`97.13%` funcs / `93.94%` lines**; `src/deploy-systemd.ts`
  **`100.00%` / `98.34%`** after extracting `assertTargetStore` and adding a
  targeted `createSystemdInspectAdapter` test — above the `93.93%` floor).
- `bun run drill`, `p4-deploy-golden.ts`, ungated `p4-staging-deploy.ts`
  (`skipped: true`), and `gitleaks 8.30.1` (`dir` `7.83 MB` + `git` `463
  commits`, `4.53 MB`) — exit 0, 0 leaks.

### P3 / G3 preparation — draft, awaiting activation

1. **Objective and scope.** PR #8 merged at
   `05a0ba8ac915b17139de39afcda111a6e459d106`. Carry forward the offline
   direct-crun G2 closure. G3 must demonstrate idea → plan/tasks → bounded
   implementation → review → trusted verification → reproducible candidate
   and evidence, including a worker crash and fresh-operator takeover.
   **G3 CLOSED 2026-12-13 for the offline profile** (Option-A revised exit;
   closure recording in execution history/decisions.md).
   Memory/retrieval (ROADMAP item 5) is governed by accepted ADR-032
   implementing R-24 (thread/run/org scopes, write-time classification,
   append-only status, logged cross-run reads, concrete limits); its
   seven-section implementation packet is recorded under the execution
   history and gates any schema/code for that slice.
2. **Environment and upstream.** Use the merged revision and existing Pi,
   framework, and Bun pins as the baseline. Verify them before execution.
   The G2 lab evidence covers one sessionless host. P3 entry evidence still
   needs a named headless profile, fresh artifact scan evidence at use time,
   and separately authorized provider fixture/repository runs with bounded
   egress, metering, and cancellation evidence.
3. **Architecture and first work package.** Start with one offline worker
   and a small-runbook golden: trace intake and planning into a durable task
   record, trusted verification, and a candidate evidence bundle. Reuse the
   existing run/store/policy seams; determine the implementation file list
   after tracing callers and before editing code. This preparation changes
   only `SPEC.md`.
4. **Test matrix.** For the first slice, test normal flow, missing or drifted
   framework inputs, changed final payload, redactor/verifier failure, and
   resume after worker loss without duplicate effects. For G3, repeat the
   small, standard, and greenfield goldens and negative runbooks; record
   duration, cost, human interventions, and failed attempts.
5. **Security and observability.** Keep providers and egress disabled during
   the offline slice. Re-prove final-payload authorization and Pi output
   redaction failures on the direct profile before provider-backed use.
   Preserve unresolved-domain fences; missing usage is unknown, never free.
   For memory (ADR-032 when approved): secret-shaped writes denied at write
   (pattern class logged, never matched text); instruction-bearing entries
   sticky-flagged; cross-run writes/reads approval-gated with read receipts;
   retrieval bounded (8192-byte bodies, defaults 20 records/32 KiB, ceilings
   100/128 KiB) and audited via native actions, not the legacy audit table.
6. **Blast radius and rollback.** Preparation has no runtime or data effects.
   Roll back by reverting this section. Keep the G2 evidence and inventory
   history intact when implementing P3.
7. **Definition of done.** Preparation: `bun run lint` and `git diff --check`.
   For implementation: `bun run lint`, `bun run check`, `bun test --coverage`,
   `bun run drill`, `bun audit`, a trusted secret scan on the candidate, and
   a PR carrying at least five commits (owner preference, 2026-12-14).
   Pin exact golden, crash/takeover, and entry-qualification commands in the
   execution packet before those runs. G3 closure requires recorded evidence
   and owner disposition; this draft does not activate P3.

#### Rows 4–5 disposition update — 2026-12-13

Packet58 rows 3–5 disposition annotated: entry-gate destinations now read
P4 (G3 Option A), and direct-profile final-payload re-proof is recorded
as preflight manifest/config-hash verification at launch
(tamper-before-launch tested) with the check-to-mount TOCTOU window as an
accepted residual inside the trusted supervisor process. No code change.

#### P4 entry-gate egress packet — design only (ADR-033)

1. **Objective/scope.** Fixture-only provider calls through a supervisor-side
   gateway (ADR-033 Option 1, design Approved 2026-12-13). Worker domains
   stay network-none; no direct egress, no credential material in-domain.
   Concrete owner allowance values (provider/model identity, fixture
   identity, spend cap, expiry) must be recorded in decisions.md before the
   first provider effect — this packet authorizes no call by itself.
2. **Environment/upstream.** Gateway runs host-side as a supervisor child
   with credentials from supervisor-process environment/keyring only
   (never fixtures, store rows, or domain env/mounts). Provider API shape
   is pinned at approval time; no SDK dependency is added by this packet.
3. **Architecture.** Gateway protocol mirrors existing bounded frame rules
   (versioned JSON lines, monotonic seq): worker/supervisor requests are
   explicit allowlisted operations (exact host + path template + method),
   never arbitrary sockets or URLs from the worker. Control frames keep the
   existing 4 KiB/64 KiB caps and carry only call refs (callId, request
   hash, outcome class); provider payloads are gateway-side with explicit
   caps (request ≤128 KiB, response ≤256 KiB), prompts transported in
   ≤4 KiB chunks reassembled supervisor-side and hash-bound in the outbox
   intent payload (`{gatewayCallId, requestHash, allowlistOp}`; lost ack ⇒
   unknown ⇒ reconcile by gateway idempotency-key lookup). Metering is
   reserve/settle, never draw+record on the same kind (that would
   double-count `budgets.used`): pre-call read-only check
   `used + estimate <= limit` (null = explicit unpriced), then exactly one
   `recordUsage(cost-tokens, actual)` post-response; overshoot recorded,
   candidate withheld on metering failure. Cancellation stops new
   dispatches; in-flight overshoot is recorded. Implementation notes
   (ADR-033 approval 2026-12-13): concurrent calls on one budget track
   in-flight reserved estimates (`used + inFlightReserved + estimate <=
   limit`); chunked prompt transport counts against its own gateway byte
   counter, not the 64 KiB control-output ceiling.
4. **Test matrix (future implementation, test-first).** Worker direct-egress
   attempt denied in network-none domain; non-allowlisted destination
   denied at gateway with audit; over-budget dispatch denied pre-call with
   no usage row; actuals recorded exactly once incl. over-cap breach row;
   credential absent from domain mounts/env/config evidence AND from
   worker/store-visible error returns (auth headers/provider error bodies
   scrubbed, bounded class/code only); outbound timeout (30 s) and response
   byte cap enforced; allowance expiry and killed-run rechecked before
   every outbound request; malformed gateway frames fail closed; lost
   gateway ack fences intent (unknown) without redispatch.
5. **Security/observability.** Gateway is the only egress principal; every
   call binds run/thread/action evidenceRef; allowlist changes are
   decisions.md amendments, not runtime edits. Blast-radius query pattern
   from memory receipts applies to gateway call log. Linger/second-host
   provisioning is a co-required P4 entry gate alongside egress — neither
   substitutes for the other before any alpha claim.
6. **Blast radius/rollback.** Gateway is additive and off by default
   (no allowance ⇒ no listener). Rollback removes gateway process wiring;
   recorded usage/audit history stays.
7. **DoD (future slice).** Named allowance values on record (design
   approval recorded 2026-12-13); red
   tests first; `bun run lint`, `bun run check`, `bun test --coverage`,
   `bun run drill`, `bun audit`, checksum-verified gitleaks, `git diff --check`;
   fixture-only provider run evidence with real cost/duration recorded.
   Until then: Proposed, no gateway code, no allowance consumed.

#### Domain→supervisor gateway channel packet — design only (2026-12-14)

1. **Objective/scope.** Wire the worker domain to the host gateway so
   in-domain code can request provider calls without any domain egress
   or credential material. Transport is the existing direct-runner
   control protocol: bounded frames carry only call refs (operationId,
   chunk hashes, callId, outcome class); prompt chunks (≤4 KiB frames)
   reassemble supervisor-side under the 128 KiB request cap and are
   hash-bound into the outbox intent; responses return as supervisor-
   written workspace artifacts (≤256 KiB gateway cap, domain output
   ceiling respected by file delivery, not frame payloads). No worker
   code path gains sockets, URLs, model names, or estimates — the
   supervisor derives body/estimate from the allowlisted operation
   template and the recorded allowance.
2. **Environment/upstream.** Existing direct-crun profile + host
   gateway (`src/gateway.ts`) + store outbox; no new dependencies.
   Requires a live recorded allowance at execution time (the current
   1B-token allowance expires 2026-12-20).
3. **Architecture/files (planned, no code in this packet).**
   `src/runner-direct.ts`: new bounded frame kinds (gateway-request
   head/chunks, gateway-result ref) reusing profile caps;
   host-side supervisor handler enqueues `gatewayIntentPayload`
   intents and relays via `gatewayOutboxAdapter`, writing the response
   artifact into the workspace on applied; `src/gateway.ts`: operation
   templates (allowlist entries gain body-builder/estimate policy);
   `src/store.ts`: unchanged (outbox/budget seams suffice). Worker-side
   client is a thin frame writer in the domain profile, never a
   credential holder.
4. **Test matrix (test-first when activated).** In-domain fixture
   worker completes one echo op end-to-end (applied, actual settled
   once); non-allowlisted op and hash-mismatch chunks denied at the
   supervisor before dispatch; oversize prompt denied at cap; kill
   mid-transfer fences new dispatch and records the in-flight outcome;
   lost ack ⇒ unknown ⇒ fence + reconcile/cancel paths; credential
   absent from domain env/mounts/frames and from all error returns;
   response artifact hash verified before domain pickup.
5. **Security/observability.** Supervisor revalidates op, hash, lease
   epoch, kill state, and allowance expiry at dispatch (existing
   store/gateway checks); provider response text is untrusted data in
   the domain (existing output redaction applies; never instructions);
   every transfer binds run/thread/action evidence refs.
6. **Blast radius/rollback.** Additive frame kinds behind an op
   registry that defaults to deny (no registry ⇒ no channel). Rollback
   removes the wiring; ledger/outbox history stays.
7. **DoD (future slice).** Red tests first; `bun run lint`,
   `bun run check`, `bun test --coverage`, `bun run drill`,
   `bun audit`, checksum-verified gitleaks, `git diff --check`; lab
   direct-profile run with fake transport, then one bounded real call
   only if the allowance is live and recorded. This packet authorizes
   no code change by itself.

#### First offline golden — execution packet for approval

Owner approved the bounded offline slice. First command:
`bun tests/evals/p3-offline-golden.ts`, a portable fixture using the existing
outbox and an independent host-side artifact check. The interruption variant
models a lost acknowledgement and reopens the database; physical worker crash
and direct-crun qualification remain separate evidence.

- **Baseline:** `f98b3bc` on `chore/p3-gate-prep` (based on merged PR #8).
  Keep the first proof portable and use disposable SQLite state. A portable
  golden does not substitute for the headless or provider entry checks.
- **First implementation:** Extend `tests/evals/human-flow.ts` or add an
  adjacent focused eval if keeping the existing drill intact requires it.
  Reuse `initRun`, `recordRunTransition`, and `getRunStatus` from
  `src/runs.ts`. For the first golden, use one fixed task and retain its
  identity across reopening the store; exercise existing effect admission
  and evidence records. Do not introduce a task-graph schema or enable a
  provider to make this first proof pass.
- **Acceptance:** The golden emits a candidate only after an independent
  check binds it to the artifact bytes. A changed artifact or verifier
  exception cannot advance the run. Interrupt after durable effect intent,
  reopen the store as a fresh operator, and assert that ambiguous work
  remains fenced and is not dispatched twice. Assert these outcomes outside
  the simulated worker.
- **Commands:** Use `bun run drill` for the existing baseline. Before
  adding implementation, bind the first failing case to a specific
  `bun test <file>` or `bun <eval-file>` command, then run the ordered
  implementation checks above. Report portable and real-backend results
  separately.
- **Owner handoff:** Approve activation of the bounded offline slice.
  Headless provisioning and provider fixture runs require separate scope
  and authorization.
- **Result (2026-12-12):** `bun tests/evals/p3-offline-golden.ts` →
  `{"outcome":"verified-fixture",...}` exit 0, including a tampered-artifact
  self-check that fails verification before any completion is recorded.
  `bun tests/evals/p3-offline-golden.ts --lost-ack` →
  `{"outcome":"fenced","dispatches":1}` exit 0: intent stays `unknown`
  across store reopen, relay refuses replay pending reconciliation, and
  no second dispatch occurs. Lint/typecheck/232-test suite/drill/audit pass.
  This is portable fixture evidence only; it does not qualify a headless
  target, provider behavior, or physical worker crash/restart. Both
  variants are wired into `bun run drill` (hence CI) from `97d0aa7`'s
  follow-up; a real-`crun` golden variant remains blocked on the
  interactive workspace mount in agent sessions (sudo password required
  this session, 2026-12-12).
- **Direct-backend result (2026-12-12, lab-only harness):** a raw-`crun`
  adapter variant (worker writes candidate in-container; host verifies
  hash, drains leaf, returns applied) passed both paths on this host:
  normal `{"outcome":"verified-direct","state":"applied",hash 605d6989…}`
  — same candidate hash as the portable golden — and `--lost-ack`
  `{"state":"unknown","relay":"refused","dispatches":1}` with candidate
  landed. Limits: harness bypasses `runDirectDomain`'s ext4 workspace
  proof (tmp work dir + ACLs, like the WP-2b spike), so this evidences
  real execution + outbox fencing, not the full driver workspace gate;
  that remains the pinned lab eval's evidence. Harness is under
  `/tmp/opencode/labrec3/` (not a CI gate); rootfs/seccomp were rebuilt
  hash-identical after a `/tmp` wipe.

### 1. Phase Objective & Scope

**Owner decisions execution — 2026-12-11:** owner Decision 1 (scan Option 2)
and Decision 2 (accept ADR-031, amend ADR-006) recorded; mount attempt still
blocked in agent session (polkit/no tty), so WP-2b-3 pass-path remains an
explicit acceptance condition, not claimed. Typo + stale Uncommitted markers
cleaned in the same docs slice.

**Decision brief — 2026-12-11:** owner “commit and continue” after WP-2b-5
selects consolidating WP-0/WP-1/WP-2 evidence into an owner decision brief
(ADR-031 acceptance + scan acceptance policy options). Advisory only: no
ADR/policy adoption, code, probe or status change.

**G2 CLOSED (offline direct-crun profile) — 2026-12-12:** owner approved
REV-50801a3 + `58b1c86` fixes, signed dispositions on all packet reviews
(agent-recorded per instruction), and recorded G2 closure under the
revised Option-2 exit criteria (decisions.md). P3 entry gate carries
provider runs, egress, linger/second-host, rows 4–5 remainders.

**WP-2b-10 CLI recovery wiring — 2026-12-12:** owner human-review verdict
accepts `5240dce` as accurate offline milestone, G2 held open pending
owner decisions + secret scan/CLI wiring. Wire `recoverDirectDomain` into
owned CLI `recover` command; enforce `/sys/fs/cgroup` parent in recovery
(fake seam test-only); `controllerGone` supervisor-attested via CLI flag.
Run pinned gitleaks. Step-8 choice (report60) and linger scope remain
owner decisions, recorded pending — not decided by agent.

**WP-2b-9 drain-proof tightening — 2026-12-12:** owner “start” on the G2
plan step 1. Disappearance-as-drain now requires removal evidence on the
anchored fd (events lookup ENOENT/ENODEV + pathname ENOENT + fd symlink
` (deleted)`), not merely unreadable+missing; `recoverDirectDomain`
refuses unless caller attests `controllerGone:true`. Lab: normal eval +
actual Loom recovery after killing the driver process.

**WP-2b-8 leaf identity persistence + recovery — 2026-12-12:** owner reported
human review complete and directed push + continue. Step 1 (blocker 2):
persist leaf dev+ino in the `started` evidenceRef; add stop-only
`recoverDirectDomain` (identity-verified anchored drain, records `unknown`
recovered-stopped observation; no quiescence/fence release, workspace stays
non-reusable while unresolved).

**WP-2b-7 anchored stop proof — 2026-12-12:** owner approved the G2-closure
plan step 1: finish WP-2b-6 by removing the pathname fallback — anchoring is
mandatory, all leaf reads/writes go through the held dirfd
(`/proc/self/fd/<fd>/…`), and unanchorable launches fail closed
(`cleanup`, never stopped). Supersedes the WP-2b-6 best-effort fallback note.

**WP-2b-6 retained leaf identity — 2026-12-11:** owner “continue” after the
WP-2b-3 lab pass selects hardening the driver stop proof: anchor the cgroup
leaf (dev+ino via held dirfd) at creation; a recreated/mismatched leaf never
counts as stopped and is never removed by the driver. Test-first; lab eval
re-run with mounted workspace.

**WP-2b-5 lab-eval pinning — 2026-12-11:** owner “commit and continue” after
WP-1h selects hardening the lab eval caller: expected rootfs-manifest and
seccomp hashes are explicit env pins (not computed from the supplied paths),
used as the admitted digest/seccomp pin so driver preflight verifies them.
Eval-only change; still mount-blocked here.

**WP-1h reproducible rootfs build — 2026-12-11:** owner “commit and continue”
after WP-2b-4 selects codifying the manual WP-1d/e/g pipeline into
`scripts/build-direct-rootfs.ts` (pinned digest fetch/verify, unpack, apt
upgrade in mapped userns, verified-Bun overlay, hygiene strip, manifest) and
proving it reproduces the WP-1g manifest. No repo runtime code change.

**WP-2b-4 artifact pinning — 2026-12-11:** owner “commit and continue” after
WP-1g selects driver integrity binding: preflight recomputes the artifact
rootfs manifest and requires it to equal the admitted `artifactDigest`
(optional seccomp canonical-hash pin likewise), before admission. Test-first.

**WP-1g rootfs hygiene — 2026-12-11:** owner “commit and continue” after WP-1f
selects artifact hygiene: strip apt state/logs and host resolv.conf from a
copy of the refreshed rootfs, rescan (expect unchanged findings), re-trial
driver. No policy/code/schema change.

**WP-1f seccomp minimization — 2026-12-11:** owner “commit and continue” after
WP-2b-3 selects empirical profile pruning: greedy ALLOW-group removal against
the WP-1b crun trial (normal flow must pass; clone3 stays blocked), producing
a hash-pinned minimized profile. No repo code change; trial state in /tmp.

**WP-2b-3 workspace validation — 2026-12-11:** owner “commit and continue”
after WP-1e selects porting ext4 workspace-mount validation into the direct
driver preflight (real spawns require mount+image proof; fake-spawn tests
skip). Lab pass-path may block on loop-mount authorization — recorded if so.

**WP-1e package refresh — 2026-12-11:** owner “commit and continue” after
WP-1d selects the refresh gate: Debian pin unchanged (rechecked), so upgrade
a copy of the WP-1d rootfs via rootless apt in a user+mount namespace, rescan
with the frozen DB, and re-trial the driver. No acceptance policy adopted.

**WP-1d package-carrying base — 2026-12-11:** owner “commit and continue” after
WP-1c selects the coverage prerequisite: digest-pin Debian-slim amd64 from
Docker Hub registry content hashes, unpack layer(s) in throwaway state,
overlay verified Bun 1.4.4 + 65532 entries, rescan with the frozen DB and
re-trial the driver. No acceptance policy, install or repo code change.

**WP-1c vulnerability scan — 2026-12-11:** owner “commit and continue” after
WP-2b-2 selects the scan gate: pinned Trivy binary + frozen DB in throwaway
state, full-inventory scan of the WP-1a rootfs per corrected report43.
No acceptance policy adopted; findings recorded raw.

**WP-2b-2 direct driver — 2026-12-11:** owner “push and continue” selects the
supervision driver: `runDirectDomain` (preflight, v2 admission, bundle write,
crun spawn, pipe supervision with 100 ms writeGate, leaf-kill stop proof,
unqualified recording) with portable fake-launcher tests and a gated lab eval.
No schema change; Docker paths unchanged and reject v2.

**WP-2b-1 bundle builder — 2026-12-11:** owner “commit and continue” after
WP-2a selects the pure OCI bundle-config builder for the direct driver
(`src/runner-direct.ts`), test-first. No process launch, bundle writes, driver
supervision or schema change in this slice.

**WP-2a store profile-v2 — 2026-12-11:** owner “commit and continue” after
WP-1b selects the test-first store extension: additive profile/schema v2 for
direct-crun domains (backend, artifact digest, cgroup locator, per-backend
endpoint), v1 fully backward-compatible. No driver, launcher or scan change.

**WP-1b seccomp profile — 2026-12-11:** owner “commit and continue” after
WP-1a selects the seccomp gate: pin a Docker-default-derived OCI seccomp
profile by hash, trial it on the verified rootfs (normal flow passes,
`clone3` probe denied ENOSYS vs EINVAL control). No scanner/code/schema change.

**WP-1a provenance/rootfs — 2026-12-11:** owner “commit and continue” after
WP-0b selects provenance-first artifact work: fetch official Bun 1.4.4 release
asset + signature, pin the signing-key fingerprint from official sources,
verify offline in throwaway GNUPG home, assemble minimal rootfs under
`/tmp/opencode`, and trial UID 65532 mapping. Scan/seccomp remain later gates.

**WP-0b spike — 2026-12-11:** owner “commit and continue” after readiness
selects the bounded spike: synthetic worker in a throwaway rootless-crun
bundle under `/tmp/opencode`, proving spawn/ready, detached-descendant kill,
controller-stop recovery inputs and report44 numeric gates. No `src/`, schema,
image/workspace lab state or ADR-status change; evidence in report46.

**Readiness concerns — 2026-12-11:** owner directs working the seven verified
readiness concerns (store v2, ADR/report44 sync, WP-1 maintenance, portability,
I/O heartbeat, numeric gates, egress deferral). Docs/design slice only: sync
rationale texts and record decisions; no spike, code, schema or status change.

**WP-0a review corrections — 2026-12-11:** owner requests committing the
[dbfbf38 review](research/reviews/2026-12-11-p2-feasibility-dbfbf38.md) and
fixing R-001–R-004 plus parent identity/collect findings. Docs hygiene and
evidence precision only; no reprobe, install, launch, spike or status change.

**WP-0a read-only feasibility check — 2026-12-11:** step 1 only (metadata/API probes in [report45](research/pi/45-p2-direct-sandbox-feasibility.md)); no installs, launches, spike, code, ADR-006/031 status or G2 change.

**Scan-research corrections — 2026-12-10:** owner requests committing the
review and fixing R-001–R-004. Correct report43 and linked contract/plan
wording only: full inventory before separately approved acceptance policy,
freshness enforcement, trusted configuration and durable replacement sources.
No installation, scan, layer pull, runtime change or qualification approval.

**Direct-sandbox workaround plan — 2026-12-10:** user requested documenting
the recommended workaround approach for implementation. Define an ordered
design-only plan (`report44` + Proposed `ADR-031`) bypassing `Bun #50322`,
`Moby #54399`, and unsigned `oven/bun:1.4.4-slim` via a direct-child R-15
sandbox (`Firecracker + jailer` if `/dev/kvm` exists, else direct `crun`/
namespaces + cgroup v2) and GPG-signed Bun binary rootfs/image build. Docs
only: no code, host probing, dependency, schema, or `G2` authority change.

**Vulnerability-scan research — 2026-12-10:** “commit and continue” after the
CLI audit selects source-only research on scanning `oven/bun:1.4.4-slim` by
digest (scanner policy, DB freshness, offline limits). No scanner install,
image pull, container run or trust decision; record procedure/blocker in
report43.

**CLI audit verb — 2026-12-09:** owner “continue” selects the recommended next
slice: expose the read-only audit as `loom audit --db PATH [--json]` (absent DB
creates nothing). No stop/dispatch argument, schema or launcher change.

**Startup audit implementation — 2026-12-09:** “commit and continue” after
report42 selects the smallest slice: a read-only store-level unresolved-domain
audit projection with tests. No CLI verb, launcher dispatch, schema or backend
contact; explicit stop-only remains the only recovery effect.

**Startup-reconciliation design — 2026-12-09:** “commit and continue” after
report41 selects a design-only contract for production startup reconciliation.
Define audit/fence/stop-only behavior reusing existing semantics; no automatic
recovery implementation, CLI verb, schema change or live dispatch. Native
admission stays blocked on upstream transport evidence regardless of design.

**Approved image-signature research — 2026-12-09:** owner selects source-only
research on verifying the `oven/bun:1.4.4-slim` provenance attestation
(Sigstore/cosign policy, signing identity, offline limits). No tool install,
image pull, container run, dependency re-pin or trust decision. Record a
bounded verification procedure or explicit blocker in report41.

**Approved upstream publication — 2026-12-09:** owner approves publishing both
sanitized report40 maintainer questions (Bun same-socket credentials/ownership;
Moby initialized-client evidence) after the collaboration-readiness merge.
Publication only: no upstream patch/code, dependency re-pin, runtime change or
gate waiver. Record issue links/states in SPEC/decisions.

**Approved upstream-contract continuation — 2026-11-04:** owner “commit and
continue” commits report39 as `676e15c` and selects the offered direction2:
source-only upstream-supported evidence-contract assessment/draft. Check relevant
existing public requests before drafting a minimal capability ask. No publication,
upstream patch, implementation, dependency/runtime change or physical allowance.

**Approved Bun transport audit — 2026-11-04:** owner “start with 1” selects one
bounded source-only audit after `d695ccb`: Bun native FD adoption/ownership and
HTTP agent/request/attach lifecycle at the recorded revision. Stop if qualification
requires private internals, unproved handoff or a substantial custom bridge. No
implementation, upstream submission, runtime change or physical experiment.

**Approved acquisition-design continuation — 2026-11-04:** owner “commit and
continue” commits report37 as `3eab2ec` and continues the owned-platform supported
acquisition design (not an upstream change). Evaluate concrete launch provenance
and actual-request connection evidence; return supported construction or explicit
blocker. No implementation, platform/mode adoption, physical or live allowance.

**Approved evidence-contract continuation — 2026-11-04:** owner “commit and
continue” commits report36 as `ff57e61` and selects the proposed owned-launch/
mode/health evidence contract. Draft evidence ownership, dispatch validity,
invalidation/recovery/refusal and future acceptance cases; no implementation,
topology/contract adoption, physical experiment or new live allowance.

**Approved embedded-candidate assessment — 2026-11-04:** owner “Start with the
recommended approach” selects source-only experimental embedded-containerd
assessment after `a612c20`. Assess build inclusion, rootless compatibility,
failure/recovery and proposed observer-contract changes. Not mode/ownership
adoption, contract amendment, artifact inspection, provisioning or implementation.

**Source-only ownership-feasibility continuation — 2026-10-31:** owner “continue”
after design commit `40a28c4` selects further source-only feasibility, not adoption
of Proposed ADR-029. Check rootless wrapper/manager identity and managed/external/
embedded topology evidence against report34's proof obligations. No selected mode,
provisioning, runtime/manager query, process/FD/socket inspection or implementation.

**Approved ownership/recovery design review — 2026-10-31:** owner “yes” selects
the proposed design-only review after report33 commit `08cdccb`. Retain rootless
Docker29.9.2/API1.56; compare platform-managed runtime ownership with direct Loom
supervision and unchanged attach. Recommend a seam and recovery contract, not a
runtime migration or identity waiver. No implementation, service/unit creation,
manager query, live inspection/request, start/stop/restart or provisioning.

**Approved transport-peer feasibility review — 2026-10-31:** owner “yes” approves
the proposed source-only search for a supported way to correlate dockerd's actual
downstream transport peer, or an explicit blocker within existing limits. Report32
committed as `e9cfd67`; its one live allowance is consumed. No live API/proc/FD/
socket/runtime inspection, new probe connection, implementation or lifecycle.

**Approved API metadata diagnostic — 2026-10-30:** owner “commit and start”
commits research30/31 as `1fdbf67` and selects the proposed one-request metadata
diagnostic, including transient receipt of the full bounded `/info` response.
Reuse the exact controller-view Docker Unix endpoint selection already exercised
in research29 (fixed `/run/user/<controller-uid>/docker.sock`, no context/env/cache
lookup). One connection/GET `/v1.56/info` only after offline tests and daemon
reanchoring; any precondition refusal stops without fallback. No containerd dial.

**Approved association-plan start — 2026-10-30:** owner “Start” selects the
proposed source-only next course: correct prior-art overclaims, trace the selected
Moby daemon→client endpoint→server identity chain, and specify a minimal future
diagnostic or an explicit blocker. No live retry, runtime/proc/PID-file/socket/
cgroup/worker read, collector implementation or supervision redesign is approved.

**Approved PID/process-identity prior-art research — 2026-10-30:** owner requests
research on the PID association problem and how comparable open-source harnesses
(OMP, OpenCode) handle child-process identity, cancellation and orphan recovery.
Research-only: no runtime/PID-file/proc read, no new locator attempt, no
implementation, dependency, provider or lifecycle change. Output informs a later
design decision; it does not authorize one.

**Approved default-derived diagnostic — 2026-10-30:** owner “commit and continue”
commits research28 and selects its next default-derived candidate option. Permit
one further bounded read-only diagnostic despite explicitly unknown startup
configuration history: only an absent non-explicit default config path may select
the actual launch-environment-derived locator candidate. No assertion that defaults
were effective; no other guard waived, guessed alternatives or automatic retries.

**Approved locator discovery — 2026-10-30:** owner “start” approves the immediately
proposed narrow read-only discovery of effective exec-root/filesystem view followed
by one bounded PID-file read and guarded candidate identity check. This supersedes
the owner-supplied-path requirement only for this discovery attempt. No guessed
path sequence, thread/process walk, worker inspection or runtime changes. Stop on
ambiguity; G2 and all reuse/reset/action fences remain open/unchanged.

**Locator-plan continuation — 2026-10-30:** owner “commit and continue” commits
the256-bound result as `14fa21c`. Source-only planning for an alternative single
containerd PID-file locator, without another process walk/limit increase. Establish
exact pinned Moby/containerd path/writer semantics and the smallest future approval
scope; no actual PID-file/runtime/worker read or retry is authorized by this plan.

**Approved256-thread retry — 2026-10-30:** owner “commit and continue(Approved)”
commits research25 as `5cce786` and explicitly approves the proposed single
read-only retry with256 daemon thread entries, unchanged16 direct-child IDs and
all prior exclusions. Preserve64-bound failure; no automatic further retry or
bound increase. Diagnostic daemon→containerd association only, not worker/native
observer, full runtime selection or G2 approval.

**Approved daemon→containerd diagnostic — 2026-10-30:** owner selected “Check
containerd” after archive report commit `be19fc2`. Reanchor the selected rootless
socket peer, bound inspection to64 daemon thread entries/16 direct-child IDs,
then fingerprint one same-owner, parent/identity-rechecked containerd candidate
against verified archive bytes. Skip other children. No arguments/environment/
memory, worker handles, shim/runc inspection, signal/config/container lifecycle.
Result is diagnostic association, not full runtime selection or G2 authority.

**Approved bounded archive verification — 2026-10-30:** owner selected “Verify
archives” after report23 commit `6254b25`. Download only exact official Linux
x86_64 Docker29.9.2 and rootless-extras29.9.2 archives, verify recorded SHA256/size,
then stream-hash selected regular members against research22's recorded artifact
hashes. No fresh runtime process/executable inspection, filesystem member extraction, install,
execution, worker/daemon access or lifecycle. Byte continuity is not signature,
reproducibility or active runtime-selection proof.

**Publisher-metadata continuation — 2026-10-30:** owner “commit and continue”
commits the verified artifact report as `c57fc78`. Research first-party publication
metadata for exact Docker/static-rootless-extras29.9.2 bundles and the historical
recorded SHA256 values. Source/docs/small metadata and archive HEAD only; no archive
GET/body, extraction, caches, installs, daemon/runtime/worker access or lifecycle.
No active runtime/source-build/member-byte qualification is inferred.

**Approved daemon/runtime provenance check:** owner explicitly approved the
proposed read-only check after `aa0a6bb`. Recheck selected rootless socket version
and diagnostic daemon executable association, compare controller-visible and
daemon-root-visible runtime artifacts, extract only whitelisted offline build
metadata/package ownership. No worker handles/process enumeration, container
inspection or lifecycle; native observer remains disabled and G2 remains open.

**Approved Unix stream support:** owner answered “do what you recommend” to narrow
nonblocking AF_UNIX/SOCK_STREAM admission alongside FIFOs. Implement at the existing
synthetic read_from seam; reject datagram/seqpacket/Internet/unconnected sockets
and blocking descriptors. Retain deadlines/EOF/poisoning and disabled native CLI.
No dialing/listening, pipe bridge, worker/daemon access or native lifecycle.

**Synthetic sender continuation:** owner “commit and continue” commits boundary
coverage as `1162e0d`. Qualify the existing contract's FileSink write/end path
against the reader using only a private Bun parent and self-owned Python child.
Test fragmented acquire, host confirmation after the synthetic acquire reply,
EOF after confirm, and missing EOF timing out. Native CLI remains disabled;
this is control transport evidence, not worker acquisition or a native lifecycle.

**Post-commit synthetic boundary checks:** owner “commit and continue” commits
the verified reader as `665e5ce`. Continue only at its existing `read_from` test
seam: qualify two exactly8192-byte frames and expiration between acquire/confirm.
No new behavior is requested; retain implementation unchanged if it already
satisfies these cases. No native input handler, worker access or lifecycle.

**Current continuation — bounded synthetic control input:** owner “commit and
continue” commits the source trace as `a9b35da` and continues the already accepted
host-only identity-protocol test seam. Extend the research decoder with bounded
reads from a borrowed nonblocking control FD; test only self-owned pipes, a
nonpipe negative fixture and scripted clock/OS results. Native CLI remains
disabled. No daemon/worker/cgroup
access, lifecycle, provenance waiver, runtime or authority change.

**Current continuation — pinned Moby semantic trace (2026-10-29):** owner requested
“continue” after `1bf0697`. Trace release-source inspect PID lifecycle and OCI
cgroup construction at Moby0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c. Source
legwork only: no daemon requests, process/worker/cgroup inspection, executable
reads, lifecycle, source execution, build, dependency/runtime or authority change.
Separate release semantics from selected-artifact and kernel-view evidence.

**Current continuation — selected artifact/distribution provenance:** owner
requested “continue” after `6a7d44a`. Continue read-only: compare an anchored
executable FD for the selected socket's reported daemon peer with the local
packaged binary, and inspect exact-version official packaging records. This is
diagnostic artifact evidence, not an atomic socket/handler identity or native
worker admission proof. No worker/cgroup access, native implementation, lifecycle,
source execution, package installation, credential/cache inspection or runtime change.

**Current continuation — read-only backend provenance:** synthetic core committed
as `226d00f` under owner “commit and continue”. Resolve the selected daemon's
reported build revision and investigate release-specific inspect-PID/cgroup
semantics against primary sources. Read-only selected `/version` and installed
package/build metadata only; no worker/proc/cgroup acquisition, lifecycle, upgrade,
provider/SDK use or native implementation. Synthetic/native authority is unchanged.

**Current continuation — synthetic observer core:** owner “commit and continue”
commits the test contract as `75347b1` and approves its synthetic-only first slice.
Implement strict identity frames, kernel-snapshot consistency checks and independent
pidfd/cgroup observation classification in the research probe, with in-memory
stdlib self-tests. No native handler, process/cgroup access, real polling loop,
Docker dispatch or permission/authority change. Previous design/acquisition records
remain historical; unresolved provenance still prevents native qualification.

**Current continuation — observer test-contract design:** corrected acquisition
evidence committed as `53b2c93` under owner “commit and continue”. Prepare
`docs/p2-kernel-observer-test-contract.md` only; historical acquisition allowances
below are consumed. Define read-only worker identity/cgroup binding and retained-
handle observations without granting quiescence, new execution or runtime authority.
No implementation, container dispatch, process/cgroup inspection or phase change
is performed by this design slice.

**Current continuation — approved bounded observer:** after research commit
`bd17c45`, owner answered “continue” to the explicit one-owned-container/test-only
Python observer proposal. Approval covers existing synthetic launch/stop paths and
at most10 seconds of observation, not runtime authority changes. First establish
the identity/access prerequisite without dispatch: connect only the selected lab
Unix endpoint, inspect kernel peer credentials and that exact peer's proc namespace
handles. If acquisition is blocked, stop before spending the one lifecycle or
writing speculative polling/integration code. Earlier records remain historical.

**2026-10-28 continuation after `e48f31b`:** owner requested “continue” after the
explicit corrected-acquisition/additional-lifecycle proposal. Authorize at most
one additional existing synthetic lifecycle, not retries or authority changes.
At sync, `/tmp/opencode` is empty and the old private harness/logs are unavailable;
prior durable observer state and approved image exist, but the workspace is
unmounted. Reconstruct a new harness revision and independently validate it;
never present reconstruction as recovery of original bytes or old checks as fresh.
Existing approval permits remounting the same image; no formatting/permission
repair or ordinary-directory fallback. Stop on any unresolved prerequisite.

Owner requested “commit and continue”; IPC/owned worker committed as `3ed86ee`
on clean `feat/p2-isolated-runner`. Implement the first governed synthetic Docker
create→attach→start→proposal→stop path over existing inventory/preflight/protocol.
Qualify actual nonroot write/supervisor read and denied root/input writes on the
approved rootless lab. No SDK/provider, general execution service, CLI, package,
push, automatic action/task completion or G2 closure. Stopped-container metadata
alone will NOT record quiescence: leave inventory unresolved until independent
cleanup qualification/reconciliation is implemented.

**Continuation after `20442be`:** owner requested “commit and continue”. Extend
the existing owned access probe to qualify actual64 MiB tmpfs ENOSPC enforcement
on `/tmp` and `/dev/shm` under unchanged profile1. Test-only continuation within
offline P2, not a new runtime API/phase. No persistent-workspace fill, process
pressure, host-memory OOM, resource-profile change or cleanup-state transition.

**PID-cap continuation after `d68d832`:** owner again requested “commit and
continue”. Within unchanged offline profile1, qualify actual cgroup PID denial
using the existing owned access fixture. This continuation adds bounded in-domain
child processes only; prior tmpfs slice's no-process-pressure scope is historical.
No host process spawning by the probe, fork bomb, resource-limit increase,
persistent-disk fill, host OOM, SDK/provider or cleanup-state transition.

**Descendant-stop continuation after `b80b675`:** owner requested “commit and
continue”. Add one actual-domain regression for a trusted detached, SIGTERM-
ignoring descendant and bounded host-observed heartbeat shutdown. Test fixtures
only; no cleanup/reconciliation API, quiescence recording, reuse/reset permission,
SDK/provider, resource-profile or production change. This tests one known actor,
not absence of all escaped processes or full G2 qualification.

**Supervisor-crash continuation after `9f0849c`:** owner requested “commit and
continue”. Add one actual post-start supervisor-SIGKILL/reopen regression using
the existing bounded descendant fixture. Prove an active worker can outlive its
controller, inventory/action uncertainty survives reopen, and successor admission
remains fenced. Test-owned recovery cleanup independently proves identity before
stop and records unknown only. No supported recovery API/service, lease revival,
quiescence/reset/reuse/task completion, daemon restart, SDK/provider or G2 change.

**Approved stop-only recovery continuation:** owner explicitly approved the
proposed contract through the recovery-authority question. Implement one explicit
trusted-supervisor stop operation as the existing nonroot user; root means Loom
authority, never UID0. It may clean up unresolved already-bound domains after
kill/lease loss or missing launch files, without create/start/adoption/deletion,
extra budget, automatic startup work, quiescence/completion or reuse permission.

**Active-worker refusal continuation after `5b67c49`:** owner requested “commit
and continue”. Add actual active-worker coverage for temporary backend refusal
and foreign inspect replies through the existing private Unix fault proxy, then
explicit caller retry after restoring that same proxy. Test-only; no Docker daemon
restart/reconfiguration, alternate backend, retry scheduler, authority expansion,
new execution/adoption, budget draw, quiescence/reuse or production/provider change.

**Lost-stop-reply continuation after `0a37304`:** owner requested “commit and
continue”. Test an owned stop that executes on the actual backend but whose
successful acknowledgement is discarded by the private proxy. Recovery must
report uncertainty, not not-executed/successful task completion. Later explicit
inspection of the same bound ID may observe stopped without sending another
stop/create/start or drawing budget. Test-only; no daemon restart or authority,
profile/schema, automatic retry/reuse/quiescence or provider change.

### 2. Environment & Upstream State

WP-0a environment: development host metadata (`Linux 7.3.6-17-omarchy`, UID `1000`, local Bun `1.4.5` vs CI `1.4.4`); not production-binding (see [report45](research/pi/45-p2-direct-sandbox-feasibility.md#L13-L43)).

Decision brief uses existing report evidence/hashes and fresh public issue
checks (Bun #50322 / Moby #54399 OPEN, no comments, 2026-12-11); no new
host probes, installs or launches.

WP-2b-10 touches `src/runner-direct.ts` (recovery parent enforcement),
`src/cli.ts` (`recover` command), tests; gitleaks binary in /tmp only.

WP-2b-9 touches `src/runner-direct.ts` (drain evidence + controllerGone gate)
and `tests/runner-direct.test.ts`; lab scripts under /tmp only.

WP-2b-8 touches `src/runner-direct.ts` (started evidenceRef + recovery export)
and `tests/runner-direct.test.ts`. No schema/store change (identity rides the
existing evidenceRef text).

WP-2b-7 touches only `src/runner-direct.ts` stop proof (+ pinned lab re-run).

WP-2b-6 touches only `src/runner-direct.ts` stop proof (+ lab re-run via sudo
mount the owner authorized). No schema/store change.

WP-2b-5 changes only `tests/evals/runner-direct.ts` env contract; no driver,
store or schema change. Expected hashes are operator-supplied pins, never
derived from the artifacts under test.

WP-1h adds `scripts/build-direct-rootfs.ts` (+ tsconfig include) and runs it
into throwaway output; network is limited to Docker Hub + Debian archives.

WP-2b-4 adds hashing helpers + preflight checks in `src/runner-direct.ts`
only; portable tests compute manifests over tmp fixtures. No schema change
(artifactDigest already admitted+hash-bound).

WP-1g operates on copies of the WP-1e refreshed rootfs under
`/tmp/opencode/wp1g/`; WP-1d/WP-1e evidence trees stay pristine.

WP-1f reuses the WP-1b harness/profile verbatim as the starting point;
minimization trials run the synthetic worker only (no strace available).

WP-2b-3 reuses `inspectWorkspace` from `runner.ts` (ext4 loop mount, 2 GiB
image, offset/size checks); no new host state. Lab mount attempt via udisks
is recorded verbatim if refused.

WP-1e rechecks the debian:12-slim digest (unchanged), copies the WP-1d rootfs,
and apt-upgrades the copy only (Debian archives via shared host netns).
Frozen DB age is re-recorded at rescan.

WP-1d downloads only the pinned Debian-slim manifest/config/layer blobs by
digest from Docker Hub registry (sha256 verified per blob) into
`/tmp/opencode/wp1d/`; reused DB cache from WP-1c stays frozen (age recorded).

WP-1c installs nothing system-wide: pinned Trivy binary and DB cache live
only under `/tmp/opencode/wp1scan/`; scan runs with an explicit minimal env.

WP-2b-2 extends `src/runner-direct.ts` (driver + spawn seam), adds a fake
direct worker fixture and a gated lab eval; portable tests use the seam, lab
eval uses real crun only under explicit `LOOM_LAB_DIRECT_*` env.

WP-2b-1 adds `src/runner-direct.ts` + index export and portable tests only;
store/launcher/schema unchanged, no host/runtime contact.

WP-2a touches only `src/store.ts` (+ index export if already exported),
existing migration machinery and portable tests; no host/runtime contact.

WP-1b fetches only Moby's pinned default seccomp profile JSON; profile is
adapted to OCI form for x86_64 and hash-pinned in the bundle config.
(clone3 EPERM-vs-EINVAL A/B probe; ptrace is allowed by this profile.)

WP-1a downloads only the official Bun 1.4.4 linux-x64 asset/signature and the
pinned public key by fingerprint; artifact pins Bun 1.4.4 (CI/profile anchor),
not local 1.4.5.

WP-0b runs only on this development host (crun 1.31, Bun 1.4.5 local) in
disposable `/tmp/opencode` state; results bind that host/profile only and are
not CI or production qualification.

Readiness sources are in-tree code/docs plus report45's verified source set;
no new host probes or CI/AppArmor experiments in this slice.

WP-0a corrections reuse already-verified official sources recorded in report45's
new source section; no new host probes. Sanitized evidence only.

Re-fetch bounded official documentation at recorded revisions; retained
replacement evidence cannot reconstruct missing historical delegate bodies.
Documented scanner versions are not installed or selected dependencies.

Workaround plan traces current `src/runner.ts`, `src/runner-launch.ts`,
`src/store.ts`, `research/phase-2/19-r15-sandbox.md`, and `report33`–`43` on
`feat/p2-isolated-runner`. Host `/dev/kvm`, cgroup v2 delegation, and
`firecracker`/`crun` availability were not probed; `Bun #50322` and `Moby
#54399` remain open without replies and `oven/bun:1.4.4-slim` stays unqualified.

Scan research reuses verified registry digest facts only. Official
Trivy/Grype/Sigstore-adjacent docs are evidence; current tool versions never
prove the pinned image's vulnerability state without an executed scan.

CLI audit uses the existing read-only store open path; portable tests only, no
lab/backend contact. Help/usage and docs/cli.md updated with the verb.

Audit implementation is portable store logic over existing inventory (no Docker
lab/socket/process contact) and is verified by the synthetic test suite. Future
CLI exposure needs its own scope decision.

Design traces current launcher/store/CLI source on this branch only. No Docker
lab, daemon, socket, process or runtime inspection; upstream Bun/Moby issues
(50322/54399) remain open without replies at design time and are not treated
as shipped contracts. Backend qualification prerequisites from report37/38
still apply unchanged.

Signature research reuses the verified registry facts (index/amd64 digests and
attestation referrer recorded 2026-12-09) plus official Sigstore/Docker/BuildKit
docs and the pinned Bun release workflow as public evidence. No cosign/other
tool is installed or executed; no registry auth beyond anonymous pull-scope
metadata already used. Current-main/workflow claims never prove the pinned
release's signing path without revision binding.

Publication re-checks dedup immediately before posting with authenticated `gh`
search (bounded queries/results recorded); pinned Bun/Moby source facts stay
unchanged and current issue state never proves shipped support. No credentials,
local paths, configs or private logs are sent. Collaboration merge PR #7
(`5b0f349`) is on `master`; P2 branch remains the working branch.

Upstream contract separates pinned Bun/Moby baseline facts from current open/closed
public issue/PR evidence; neither current main nor issue discussion proves shipped
support. Reuse hash-checked source/scanner. Official public HTTPS only, no auth or
credential/context/cache lookup, identity/no redirects/20-second operation timeout,
256KiB/body; bounded query pages/explicit incomplete-search limits, no broad scrape.

Bun audit pins `38afee6c84fcf48c0edb2466aa4b27d287a59c30` (recorded Bun1.4.4),
not fresh installed/build proof; selected Docker/Pi/SDK/provider choices unchanged.
Reuse hash-checked net/FFI source and scanner, fetch only missing official pinned
files. Each public body <=256KiB, identity/no redirects/20-second operation timeout;
refuse oversized bodies before use and record incomplete paths without widening.

Acquisition design retains pinned Moby/runtime/provider/SDK selections and reuses
hash-checked local evidence. Systemd reference must resolve a fixed tag to commit,
be labeled reference-only and never assert installed capability/version. Any
Python/kernel transport references are evidence, not permission to build a bridge.
Bound public source reads to256KiB/body, identity/no redirects/20-second operation
timeout; no source/build/install execution or artifact/host inventory query.

Evidence-contract review reuses report36's hash-checked pinned Moby sources and
scanner. Check only missing load-bearing config/reload/client-lifetime facts via
bounded official pinned source (256KiB/body, identity/no redirects,20-second network
operation timeout). No artifact/installed-config/runtime/manager inspection or
source execution. Runtime/SDK/provider/dependency choices unchanged.

Embedded assessment retains Docker29.9.2/API1.56, pinned Moby
`0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c` and its vendored dependencies;
SDK1.4.0 remains uninstalled/providers disabled. Reuse hash-checked private source
if present; bounded official pinned reads otherwise. Source build defaults/tests
do not prove selected executable flags, compatibility or reproducibility.
Prior temporary source/scanner directories are unavailable; no installed Gitleaks
was found. Restore only the previously hash-pinned Gitleaks8.30.1/checksums into
private evidence, not Loom dependencies: bounded20MiB archive/256KiB checksums,
identity encoding/20-second operation timeout. Manually allow only HTTPS GitHub
release→`release-assets.githubusercontent.com` redirect; never log signed URL.
Execute the scanner only after both known hashes and archive member are verified.

Reuse pinned Moby/vendored source and recorded RootlessKit3.3.0 revision
`888c3189e9cdf34dcdb19011e1c7c34eb94b5393`. Any manager reference source must be
identified as reference-only, not an installed-version/capability assertion. No
runtime/library selection change, current-main substitution or source execution.

Ownership review reuses repository launch/inventory/recovery source and pinned
Moby/vendored evidence. Revalidate relevant upstream rootless startup/supervision
semantics by bounded public source, not installed-service/config/cache discovery.
No dependency/runtime/SDK/provider selection change. Manager capabilities and
dedicated topology remain unqualified proposals, not observed host facts.

Feasibility baseline remains SDK1.4.0 (uninstalled), Docker29.9.2/API1.56 and
Moby `0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c` including vendored containerd/gRPC.
Previous temporary source copies are unavailable; re-fetch bounded relevant public
source over HTTPS with identity encoding, no redirects, execution/install/vendor.
Do not reinterpret current upstream main or research as selected-build evidence.

API slice: retain selected Docker29.9.2/API1.56, archive-verified dockerd bytes and
installed Python standard library. Reuse immutable private reader/helpers and
verified-members input from research29 with one shared Blocked class. No dependency
download/install, SDK/provider, upstream execution or daemon/runtime re-selection.

Association plan retains Docker29.9.2/API1.56 and Moby commit
`0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c`; inspect its vendored client/dialer
source, not current main. Source/build equivalence stays qualified by research24.
Bounded public HTTPS source only; no package installation or runtime re-selection.

Pinned exact revisions only, recorded per source. OMP is the Pi-derived harness
`can1357/oh-my-pi`; OpenCode is the harness running this session. Neither is
adopted as a Loom dependency by citing it. Local Moby/runtime facts remain those
already recorded; no fresh host inspection.

Reuse pinned Moby semantics, verified expected ELF bytes and exact prior collector
copies. Reanchor daemon/root and reparse bounded allowlisted launch inputs; do not
reuse historic PID/path values. Missing default config is current observation only,
not startup absence. No new source/download/package/runtime version selection.

Reanchor the same selected rootless endpoint and expected dockerd bytes using the
preserved private diagnostic. Pinned Moby source owns flag/default/config semantics.
Allow bounded in-memory launch metadata filtering solely for exec-root, config-file,
external/embedded selection and default-path inputs; never print/persist raw argv,
environment or config. No credential/cache inspection or live provider access.

Use existing pinned Moby0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c and relevant
vendored/shipped containerd sources identified in research19–21. Report24 ties
publisher bytes to dated artifact snapshots, not exact source-build or actual
launch configuration. Defaults/flags/rootless environment and PID namespace views
must stay conditional; do not infer a selected path from version text alone.

Reuse the exact reviewed64-bound collector/helpers and verified archive-member
snapshot in a new private directory. Change only the task-count guard and its
boundary tests; keep20-second internal/35-second outer timeout, fixed selected
socket, no HTTP/Go/download/cache/config/arguments/environment/memory reads.
Original failed sources/results remain immutable; no fresh shim/runc/worker work.

Use installed Linux/Python proc identity and pidfd APIs, existing anchored-reader/
hash parsers, and immutable report24/private archive-member result as expected
dockerd/containerd sizes/hashes. No Go, metadata execution or binary download.
One no-HTTP Unix connection only. Check controller /proc/self PID agrees with
os.getpid and daemon PID namespace before interpreting child IDs; blocked on
view/permission/identity ambiguity or any bound exceeded. No fallback endpoint.

Use exact download.docker.com URLs/filenames from research23, historical archive
SHA values from G0 and previously anchored peer-directory hashes from research22's
private result. These are dated snapshots, not freshly rechecked running binaries.
Download caps:100MiB total, expected sizes86,374,273 and12,013,420 bytes; no redirect,
alternate host/version or retry. Identity encoding, normal TLS verification, finite
read/overall deadlines. Only parse an archive after size and whole-file SHA match.

Inputs are immutable `c57fc78` research22 and G0 installation record: Docker archive
SHA9ac22599… and extrasf2663b23… were recorded, not independently authenticated.
Check current publisher records without claiming original download authenticity
or equality to current members. Distinguish upstream release source/OCI image
attestations, intended build recipes, HTTP metadata and exact static-file digests.
Do not treat ETag/Last-Modified or reported revisions as SHA256/signed provenance.

Prior facts are research19–21, not fresh evidence: selected29.9.2/API1.56, resolved
Moby0367cbeb release, reported containerd2.4.2 dirty base and distinct peer/package
daemon hashes. Revalidate with one no-HTTP peer/executable check and one
GET /v1.56/version only; allow one additional zero-HTTP reanchoring connection
for the selected executable-location follow-up below. Do not query /info/config/
workers or read launch arguments/environment/credentials/caches. Offline existing
Go metadata reader uses GOENV=off, local toolchain/no proxy/sumdb and a fresh
private HOME, never executes inspected daemon/runtime binaries. GOTELEMETRY=off
proved insufficient to stop local collection; record that failed assumption and
verify explicit off mode in a separate private HOME before further tool execution.
Only the collector-owned HOME may then receive an off mode guard for future runs;
preserve initial local tool state and never read/change user telemetry/config.

Installed Python socket.py delegates fileno construction to _socket without dup.
Release CPythonv3.15.2 socketmodule.c detects family/type from that descriptor;
init_sockobject can set nonblocking mode if a default socket timeout is configured.
Refuse non-None default timeout before wrapping, never reset global defaults or
FD flags; caller keeps descriptor and socket-default configuration stable during
the call. Detach the temporary view in finally, never close it. Source semantics
are revision evidence, not a reproducible-build claim for the installed binary.

Installed FileSink declaration (`node_modules/bun-types/s3.d.ts`) returns byte
count/promise from write/flush/end; end accepts an optional Error, not a payload.
Use installed Bun/Python, explicit child environment, isolated Python import and
only synthetic frames. No packages, SDK, daemon, credentials or runtime changes.

Use installed Python stdlib nonblocking os.read/select.poll/time.monotonic and
unittest fixtures; no new dependency. Existing protocol limits remain two8192-byte
frames,100ms maximum poll slices, one non-extendable10-second absolute budget.
Controller must end input after confirm; otherwise the second read times out.
Recorded portable baseline201 tests/2,957 assertions at95.88%/91.73%; Python core
baseline15 self-tests. Neither is native worker/handle evidence.

Use immutable docker-v29.9.2 release commit resolved in research20, plus exact
vendored client/source revisions where relevant. Previously reported containerd
v2.4.2/runtime/package facts and peer/package hash mismatch are historical input,
not freshly recollected. A matching release prefix or vendored client version is
not actual server/shim/runtime artifact, namespace or cgroup-view equivalence.

Use existing operator-owned rootless socket and installed stdlib pidfd/proc
facilities for its daemon peer only. Revalidate peer UID, PID/starttime, executable
FD identity and nonterminal pidfd around hashing; block races/missing access.
Python does not expose SO_PEERPIDFD in this build; do not guess a socket option
number or claim atomic peer-pidfd transfer. Package references must match observed
docker1:29.9.2-1/containerd2.4.2-1; current main alone is insufficient.

For provenance, freshly distinguish server-reported version/GitCommit from local
package and embedded build metadata. Fixed selected rootless endpoint/API1.56;
never read ambient Docker client config or raw environment/credentials. Resolve
exact official revisions where possible; master snapshots cannot close the
installed-release gap. Self-reported revision is not a byte-reproducible build proof.

Use installed Python3.15.2 stdlib (`json`, `datetime`, `select`, `unittest`), no
dependency install. Existing pinned kernel/Python semantics in research18 define
the synthetic poll-mask cases; this slice does not revalidate a live worker or
claim coverage of OS calls. Existing Bun1.4.4 portable baseline201 tests/2,957
assertions at95.88% functions/91.73% lines; compare freshly executed portable gates.

Contract baseline is the2026-10-28 recorded candidate-access success, not freshly
rerun native evidence. Installed Docker release inspect-PID provenance and exact
runtime cgroup binding remain open prerequisites; prior pinned kernel/Python
research describes handle semantics, not a completed worker identity protocol.
Reuse full `assertDomainContainer` (including restart/private namespace settings)
for future native snapshots rather than duplicating or weakening its checks.

Research baseline: recorded Linux7.2.8-9-omarchy, Python3.15.2, Bun1.4.4 and
rootless Docker29.9.2/API1.56. Prior readable handles belong to the RootlessKit
namespace keeper only, not a container init. Separate versioned source guarantees
from untested worker permissions, identity bridging and cgroup removal behavior.
Fresh read-only versions still match. Linux unix(7) SO_PEERCRED documents the
credentials at connect/listen/socketpair time, not proof that the peer is the
daemon or that inspect PID numbers share the controller namespace. Revalidate
the executable and namespace identity or fail blocked; never substitute keeper.
Fresh2026-10-28 versions remain unchanged. Revalidate native mount/backend/image;
temporary scanner is also absent and must be restored at its previously pinned
8.30.1 release/hashes outside Loom before document security gates can pass.

Baseline portable193 tests/2,880 assertions,99.47% functions/96.69% lines; full
plus mandatory physical preflight194 tests/2,901 assertions,100%/98.48%. Existing
ext42 GiB workspace is currently mounted rw/nosuid/nodev, rootless Docker29.9.2/
API1.56 and pinned Bun image remain selected. Namespace UID/GID65532 maps to
host165531 in the observed namespace; recheck actual maps before scoped ACL
provisioning. Official Engine1.56 create/attach/start/stop/inspect schemas rechecked:
nonrecursive bind options, memory+swap semantics, private cgroup namespace and
204/304 stop results. No runtime/package upgrade or ambient Docker client config.
Continuation baseline: native216 tests/3,276 assertions,100% functions/98.61%
lines; portable199/2,943,96.40%/91.76%; approved split gate passed at `20442be`.
Use installed Bun1.4.4/Node-compatible `statfsSync`, fixed1 MiB write chunks and
Linux tmpfs capacity/ENOSPC behavior; no dependency/API promotion.
PID continuation baseline: native216 tests/3,277 assertions,100%/98.61%; portable
199/2,943,96.40%/91.76%. Recheck selected image's fixed `/bin/sleep` via real owned
execution and Linux cgroup-v2 `pids.events`/EAGAIN behavior before claiming proof.
Descendant baseline: native216 tests/3,279 assertions,100%/98.61%; portable199/
2,943,96.40%/91.76%. Installed Bun subprocess type documents `detached:true` as
setsid/new session/process-group leader. Verify real session IDs in the fixed
image; Linux pid_namespaces(7) describes namespace-init termination killing its
remaining processes. No binary, dependency or kernel/daemon changes.
Crash baseline: native217 tests/3,300 assertions,100%/98.60%; portable199/2,943,
96.40%/91.76%. Reuse installed Bun subprocess owned-handle SIGKILL/exited semantics,
existing SQLite reopen getters/unknown observation and native Engine inspect/stop.
Revalidate ownership through generic physical preflight/image ID and existing
`assertDomainOwner`, not caller PID or worker text. No new dependency assumptions.
Recovery implementation baseline is `e112478`: native218 tests/3,319 assertions,
100% functions/98.59% lines; portable199/2,943 at96.40%/91.76%. Reuse pinned
Docker29.9.2/API1.56/image and installed native HTTP/store semantics. Revalidate
selected endpoint/engine/image independently of launch-only filesystem readiness.
Continuation baseline: native221 tests/3,454 assertions at100%/98.61%; portable201/
2,957 at95.88%/91.73%; approved empty-/tmp portable/preflight202/2,978. Same installed
Engine/Bun/image and existing HTTP503/ownership validation semantics, no dependency
or upstream API change. Transport refusal is not a real daemon-crash experiment.
Lost-reply baseline: native221/3,528 at100% functions/98.59% lines; portable201/
2,957 and empty-/tmp portable/preflight202/2,978. Existing selected Engine stop
204/304 and HTTP transport error semantics are exercised, not upgraded. Proxy
closes only its response connection after an actual successful stop acknowledgement.

### 3. Architecture & File Manifest

WP-0a manifest: `research/pi/45-p2-direct-sandbox-feasibility.md`, `SPEC.md`, and `decisions.md` pointer only; no `src/`, tests, lockfile, or ADR-status changes.

Decision-brief files: add `research/pi/56-p2-adr031-decision-brief.md`;
SPEC/decisions pointers only.

WP-2b-10 files: `src/runner-direct.ts`, `src/cli.ts`,
`tests/runner-direct.test.ts`, `tests/cli.test.ts`, SPEC/decisions.

WP-2b-9 files: `src/runner-direct.ts`, `tests/runner-direct.test.ts`,
SPEC/decisions/report57. Lab state under mounted workspace + /tmp pins.

WP-2b-8 files: `src/runner-direct.ts`, `tests/runner-direct.test.ts`,
SPEC/decisions.

WP-2b-7 files: `src/runner-direct.ts`, `tests/runner-direct.test.ts`,
SPEC/decisions.

WP-2b-6 files: `src/runner-direct.ts`, `tests/runner-direct.test.ts`,
SPEC/decisions. Lab state only under the mounted workspace + pinned envs.

WP-2b-5 files: `tests/evals/runner-direct.ts`, SPEC/decisions only.

WP-1h files: `scripts/build-direct-rootfs.ts`, `tsconfig.json`,
SPEC/decisions, report55. Outputs only under the script's --out/--cache dirs.

WP-2b-4 files: `src/runner-direct.ts`, `tests/runner-direct.test.ts`,
`tests/evals/runner-direct.ts`, SPEC/decisions.

WP-1g files: stripped rootfs/scan/trial state only under
`/tmp/opencode/wp1g/`; repo changes limited to report54, SPEC, decisions.

WP-1f files: minimized profile/results only under `/tmp/opencode/wp1f/`;
repo changes limited to report53, SPEC, decisions.

WP-2b-3 files: `src/runner.ts` (export only), `src/runner-direct.ts`,
`tests/runner-direct.test.ts`, `tests/evals/runner-direct.ts`, SPEC/decisions,
report52.

WP-1e files: upgraded rootfs copy/scan/trial state only under
`/tmp/opencode/wp1e/`; WP-1d rootfs and scan evidence untouched.

WP-1d files: base blobs/rootfs/scan/trial state only under
`/tmp/opencode/wp1d/`; repo changes limited to report50, SPEC, decisions.

WP-1c files: scanner/DB/results only under `/tmp/opencode/wp1scan/`; repo
changes limited to report49, SPEC, decisions.

WP-2b-2 files: `src/runner-direct.ts`, `tests/runner-direct.test.ts`,
`tests/fixtures/direct-worker.ts`, `tests/evals/runner-direct.ts`, SPEC/
decisions/report44 note. No store/schema/index changes.

WP-2b-1 files: `src/runner-direct.ts`, `src/index.ts` export,
`tests/runner-direct.test.ts`, SPEC/decisions, report44 status note.

WP-2a files: `src/store.ts`, `tests/domains.test.ts` (and fixtures only if the
migration harness needs a version bump), SPEC/decisions/report44 status note.

WP-1b files: profile + trial state only under `/tmp/opencode/wp1b/`;
repo changes limited to report48, SPEC, decisions.

WP-1a files: downloads/GNUPG home/rootfs/trial state only under
`/tmp/opencode/wp1a/`; repo changes limited to report47, SPEC, decisions.

WP-0b files: spike harness/state only under `/tmp/opencode/wp0b-spike/`;
repo changes limited to report46, SPEC and decisions pointer.

Readiness files: `decisions.md` (ADR-031 text), report44, SPEC, decisions
pointer. No `src/`/schema/lockfile edits — store v2 is designed here, built
only after WP-0b proves binding semantics.

WP-0a correction files: report45, SPEC, decisions only. Committed review stays
unchanged; no code/tests/schema/lockfile/ADR-status edits.

Correction files: report43 plus its new source ledger, SPEC, decisions,
`docs/p2-offline-runner-contract.md` and report44's scan step. Preserve the
committed review unchanged; no application, test, schema or lockfile changes.

Add `research/pi/44-p2-direct-sandbox-workaround-plan.md`; update `SPEC.md`,
`decisions.md` (Proposed `ADR-031`), and `docs/p2-kernel-observer-test-contract.md`
pointer only. No `src/`, `tests/`, `package.json`, lockfile, or schema changes.

Add `research/pi/43-p2-image-vulnerability-scan-research.md`; update SPEC,
contract manifest row and decisions pointer only. No code/tests/lock changes.

CLI files: `src/cli.ts` (audit command/allowed options/help), `tests/cli.test.ts`,
`docs/cli.md`. No store/launcher/schema changes beyond the prior audit export.

Implementation files: `src/store.ts` (audit projection), `src/index.ts` (export),
`tests/domains.test.ts` (acceptance tests), plus SPEC/decisions records. No CLI,
launcher, schema, config or lockfile changes.

Add `research/pi/42-p2-startup-reconciliation-design.md`; update SPEC, observer
pointer and decisions only. Parent traces `runner-launch.ts` admission/stop-only
paths, store unresolved inventory and CLI surface. No code/tests/schema/config/
lockfile changes.

Add `research/pi/41-p2-image-signature-verification.md`; update SPEC, the P2
contract manifest row and decisions pointer only. Delegate researches
Sigstore/cosign policy privately; parent binds it to the pinned Bun release
workflow and registry attestation facts. No code/tests/lock/config changes.

Publication package: two upstream issues created from report40 drafts (bodies
staged privately under `/tmp/opencode`), plus SPEC/decisions records of numbers,
URLs and states. No repository code/tests/config/lock/unit changes and no
custom endpoint/proxy/helper.

Add `research/pi/40-p2-upstream-evidence-contract.md`; update SPEC/ADR-029/observer
pointer only. Delegate Bun request dedup/support evidence, parent Moby construction
versus introspection contract and independent verification; parent owns sanitized
repo draft. New private0700/0600 `loom-upstream-contract`/`loom-upstream-delegate`
under `/tmp/opencode`; existing docs/code/tests/config/lock/units/history unchanged.
No issue/PR creation, custom endpoint/proxy, FFI/native helper or replacement runtime.

Add `research/pi/39-p2-bun-transport-feasibility-audit.md`; update SPEC/ADR-029/
observer pointer only. Research-skill delegate traces native descriptor path,
parent HTTP agent/request/hijack and existing callers; parent checks evidence and
owns final documents. New private0700/0600 `loom-bun-transport-audit` and
`loom-bun-native-delegate` under `/tmp/opencode`; existing evidence/code/tests/
exports/lock/config/schema/unit/runtime data unchanged. No native binding/helper.

Add `research/pi/38-p2-owned-platform-acquisition-design.md`; update SPEC/ADR-029/
observer pointer only. Delegate checks supported manager launch/identity metadata;
parent traces pinned Moby ordinary/activation listeners and actual-request transport
requirements, independently checks claims and owns final report. New private
`/tmp/opencode/loom-acquisition-design` and delegate's actual directory
`/tmp/opencode/loom-acquisition-delegate0700` (literal suffix), directory0700/
files0600 evidence; preserve old docs/code/tests/config/lock/units/data unchanged.
Delegate disclosed a harness-managed spool excerpt outside its directory; do not
claim all harness storage was confined there. Recorded Bun1.4.4/`38afee6c8` may
be resolved and read source-only for transport-interface feasibility, not inspected
as a fresh installed-version fact. Refuse oversized type declarations/listings.

Add `research/pi/37-p2-owned-runtime-evidence-contract.md`; update SPEC/ADR-029/
observer pointer only. Parent traces existing backend/HTTP/launch/recovery seam and
owns draft; research-skill delegate returns private config/reload/client facts,
parent independently checks them. No code/test/schema/config/lock/unit/exports
changes; preserve all tracked history and existing private evidence. New0700/0600
working evidence under `/tmp/opencode/loom-evidence-contract` and delegate-only
`/tmp/opencode/loom-contract-delegate`.

Add `research/pi/36-p2-embedded-candidate-assessment.md`; update SPEC, ADR-029 and
observer pointer only. Research-skill delegate investigates build/rootless/test
evidence privately; parent traces recovery and contract consequences, checks critical
claims and owns repository documents. New private0700/0600 evidence only. Preserve
application/tests/config/lock/schema/units, existing reports and physical evidence.

Add `research/pi/35-p2-owned-topology-feasibility.md`; update SPEC/ADR-029 and
observer pointer only. Research-skill delegate returns private source evidence;
parent owns final report and independently checks critical claims. New private
0700/0600 source/manifests/validation under `/tmp/opencode`; all code/tests/lock/
config/runtime/storage and historical reports unchanged. No manager abstraction,
experimental feature activation, unit file, migration or schema.

Design output: `research/pi/34-p2-runtime-ownership-recovery-design.md`, SPEC,
new proposed ADR-029 and observer-contract pointer. Parent traces `runner.ts`,
`runner-launch.ts`, store domain admission/history, tests/fixtures and exports;
research-skill background delegate returns bounded source evidence only. Parent
owns report/governance; new private0700/0600 notes/source/hash/validation evidence.
No application/test/schema/lock/unit/config/CLI edits or upstream vendoring.

Feasibility output: `research/pi/33-p2-transport-peer-feasibility.md`, SPEC,
ADR-028 and minimal observer-contract pointer only. Research-skill background
delegate returns evidence plus a Markdown note under new `/tmp/opencode` evidence;
parent independently checks critical claims and owns the repository report. New
private0700/0600 source/hash/validation records; preserve all existing reports,
probe, protected review and synthetic/failure evidence. No application/test edits.

New private0700 API evidence key,0600 collector/tests/copies/manifests. New
`research/pi/32-p2-containerd-api-metadata.md`, SPEC/ADR-028 and observer pointer;
no app/probe/CI/config/lock edits. Collector reuses pure identity/hash and trusted
directory helpers, not prior collect() (which reads launch/locator metadata).
Exact allowed reanchor reads: controller proc-self/PID view and namespace inode
stats; selected endpoint/parent metadata+ACL; one SO_PEERCRED-selected daemon's
proc stat/owner/ns, pidfd+own fdinfo, exe link/retained ELF size/hash. Recheck those
same identities before request and after response. No daemon argv/env/root/config,
task/children walk, containerd/worker/shim/runc or cgroup-file reads.

Add `research/pi/31-p2-daemon-runtime-association-plan.md`; correct research30,
SPEC/ADR-028 and the observer-contract pointer. Research delegates return evidence
only; parent writes the report. No app/probe/test/lock/config/CI changes. Retain
starting uncommitted documentation work and prior evidence unchanged.

One new `research/pi/30-p2-process-identity-prior-art.md`, SPEC/ADR-028 and
current observer contract pointer. Delegates may read upstream sources over bounded
HTTPS; parent owns the report and governance. No repository application/probe/
test/dependency/config/CI edits, no vendored upstream code.

New `research/pi/29-p2-default-derived-locator-diagnostic.md`, SPEC/ADR-028 and
current observer contract pointer. New private evidence copies prior collector/
reader/helpers/verified input. Extend responsible path walker to retain a single
missing-component sentinel only when explicitly allowed for default config; final
rechecks must preserve absence and trusted parent identity. All locator/candidate
and executable/proc/pidfd/ns/liveness guards stay unchanged. No app/probe edits.
If diagnostic error reporting loses a structured refusal, preserve executed sources
and investigate/correct only an offline copy; this does not authorize a live retry.

New `research/pi/28-p2-approved-locator-discovery.md`, SPEC/ADR-028 and current
observer contract pointer only. New private0700/0600 collector/evidence copies
existing anchoring/hash/identity helpers; originals immutable. Discovery inputs are
allowlisted and bounded; PID-file read is one derived path in one retained daemon
root view, with ownership/write/ACL/no-symlink checks. No repository application,
probe, dependency, configuration, CI or test-source change.

Research-skill delegate writes only
`research/pi/27-p2-containerd-locator-contract.md`; parent owns SPEC/ADR-028 and
minimal contract pointer. No implementation or runtime collector. Preserve old
64/256 failures, input/source hashes and original returned report under new private
0700/0600 evidence. No app/probe/tests/dependencies/config/CI or prior report edits.

New `research/pi/26-p2-daemon-containerd-retry.md`, SPEC/ADR-028 and minimal current
contract pointer. Private copy only: approved256 task bound and synthetic65/256
acceptance/257 refusal cases, same child-identity/hash/namespace/parent/liveness
rechecks and16-child bound. No repo app/probe/test/schema/dependency/config/CI edits.
New0700/0600 source/input/command/result evidence, never overwrite research25 proof.

New parent report `research/pi/25-p2-daemon-containerd-association.md`, SPEC,
ADR-028 and minimal contract pointer only. Private collector copies verified
member result and reviewed pure peer helpers; new thread/direct-child parsers
are assert-tested before live access. Read daemon task directory/children only,
not system-wide proc. Stat child ownership first; only same-owner candidates
get identity fields, and only containerd-role/executable matches get retained
runtime identity handles. No repository implementation/test/dependency/CI changes.

Parent owns new `research/pi/24-p2-static-bundle-member-verification.md`, SPEC,
ADR-028 and a minimal contract evidence link. Private assert-based Python stdlib
collector stores only the two raw archives/scripts/manifests in new0700 evidence
with0600 files; tarfile streaming reads selected member data, never extract/extractall
or member-path writes. Fixed names dockerd/containerd/shim/runc/rootlesskit only.
No repository code/test/dependency/config/CI or existing runtime files change.

Research-skill background source researcher writes only
`research/pi/23-p2-static-bundle-publisher-metadata.md`; parent owns SPEC/ADR-028
and a minimal contract pointer if warranted. Retain original researcher return,
critical independent claim checks and command/source/result hashes under a new
private0700 evidence key/0600 files. No probe/app/test/config/dependency/CI changes.

New parent report `research/pi/22-p2-selected-runtime-artifacts.md`, SPEC and
ADR-028 only; optional minimal contract evidence link after results. Private
collector extends reviewed retained peer/build parsers, anchored daemon proc/
pidfd/executable and bounded hash checks. Compare exact known paths for dockerd,
containerd, containerd-shim-runc-v2, runc and rootlesskit under /usr/bin in controller
and that daemon's anchored root, not a broad search or runtime-process walk.
Read daemon/controller namespace identities only; path artifacts are not proven
active dependencies. Keep scripts/source hashes/results in new0700/0600 evidence.
If /usr/bin views match but the running peer still differs, the additional
zero-HTTP check may classify that exact daemon executable's path without exposing
it, query package ownership, and inspect only the same fixed runtime filenames in
its anchored parent directory. Reject symlink traversal or changed peer identity;
no directory enumeration, PATH/config/command-line scan.

Extend only `research/pi/probes/p2-observer.py` admission and its inline self-tests;
reuse existing poll/read/frame machinery. Temporary socket view uses explicit
fileno (no new endpoint/dup), detects actual family/type and requires a peer, then
detaches on acceptance/refusal/errors. Update SPEC/ADR-028/contract. Reuse a new
copy of the retained Bun sender fixture with a new source snapshot; preserve all
original failed evidence. No app/store/schema/export/dependency/config/CI changes.

No repository code changes for sender qualification: a private assert-based Bun
fixture plus isolated Python driver import the hash-recorded reader. Driver owns
its stdin flags, while read_from still borrows without flag changes. Keep fixture,
source copy/hash, command/exit logs in a new0700 durable lab directory/0600 files.
Only SPEC, ADR-028 and observer-contract evidence notes may change.

Extend `IdentityFrames` in `research/pi/probes/p2-observer.py`; same decoder/schema
and self-test entry, no transport wrapper or generic OS adapter. `read_from` borrows
one stable nonblocking FIFO FD, never opens/closes/duplicates it or changes its
flags. Parent
owns test-pipe lifetime. Update this scope, contract and ADR-028. No app/store/
native fixture/config/export/dependency/CI change, stdin/native entry handler absent.

Background primary-source researcher writes only
`research/pi/21-p2-moby-pid-cgroup-trace.md`. Parent owns this scope, ADR-028
continuation and minimal observer-contract clarification of release-semantics
versus selected-build admission. No source/probe/test/fixture/package/CI change;
preserve all prior reports and private evidence. No new runtime adapter or permit.

New report `research/pi/20-p2-distribution-build-provenance.md`, this scope and
ADR-028 only. Background researcher owns only that report's official packaging
legwork; parent owns daemon-only local artifact comparison and evidence review.
Private assert-checked collector/filtered hashes/command manifests stay in fresh
0700 durable lab storage. Existing research19 and synthetic core remain unchanged.

Research writes `research/pi/19-p2-backend-pid-provenance.md` plus this scope and
ADR-028 evidence, not application/probe/test code. Research skill authorizes one
background primary-source researcher assigned only that report. Parent gathers
sanitized local facts and reviews returned claims. New private logs/manifests stay
in fresh0700 durable lab evidence; no existing state/evidence overwritten.

Add `research/pi/probes/p2-observer.py` with pure validation/classification helpers
and its own `--self-test` entry point, matching existing research-probe placement.
No-argument/other invocations return a safe native-unqualified classification and
exit2 without reading stdin or opening handles. Update this scope, the test-contract
status and ADR-028 staged-implementation evidence. No app/test-fixture/config/
export/schema/package/CI change; no general filesystem or native observer adapter.

This slice changes this active scope and adds one proposed test contract; append
the significant staged-verification decision to existing ADR-028. Proposed future
implementation belongs with existing research probes, not `src/`, SQLite, CLI,
package scripts or public exports. Native fixture transport remains host-only;
the module never receives DB write/stop authority or worker-selected cgroup paths.

Current acquisition slice touches `research/pi/18-p2-kernel-observer-readiness.md`,
`decisions.md` and this scope/evidence record. The temporary assert-based Python
prerequisite script/evidence stays private under `/tmp/opencode`; no application,
fixture/config/export/dependency change. Implement a persistent observer only
after prerequisite identity/access proof, within the approved one-container bound.
This continuation uses new private key `loom-observer-repeat-34scy6go` and durable
lab evidence key `observer-tools-2rju6xlt`. Keep new scripts/check manifests/results
in that new0700 durable evidence directory as well as temporary execution storage.
No new application/test/fixture/config/export/dependency integration is planned
before acquisition proof. Prior missing temporary artifacts remain unavailable.

`src/runner.ts` remains preflight/native HTTP owner; extend its bounded JSON
transport for fixed internal POSTs/empty204/304 replies, preserving GET behavior.
`src/runner-launch.ts` owns fixed create payload, inspect ownership/config checks,
and `runSyntheticDomain(db, context, launchInput, workspacePaths, policy)`.
Snapshot all caller inputs. Real effects use fresh Date.now gates, never a supplied
fixture clock. Preflight before admission; existing `admitDomain` atomically
applies policy/budget/audit/inventory. Deny/ask executes no POST. Duplicate domain
IDs reject, never resume/replay a start. Recheck deadline/live write gate directly
before create/start and the host start command; no network await inside SQLite.
Enforce the approved one-worker ceiling per authoritative store: atomically fence
all unresolved domains, including disjoint roots, before executable admission.
The generic metadata admission API remains unchanged; only the executable profile
has this stricter ceiling. Native overlapping launch attempts may admit only one.
The synthetic executable profile also requires an empty dedicated workspace both
before admission and immediately before start. Preserve/reject existing files;
never delete them to pass. This prevents ambient cwd config/preload input from
escaping the sealed-worker startup contract. General physical preflight remains
usable for inspecting nonempty evidence; only executable admission is stricter.
The initial executable profile accepts trusted root supervisor authority only;
reject grant authority before effects. Delegated launch needs a shared per-dispatch
grant/policy revalidation contract without a second budget draw, not duplicated
authorization logic in the launcher. Existing grant-aware metadata admission is
unchanged and is not permission to bypass this executable-profile restriction.

Create by stable `loom-<domainId>` name and labels binding domain/run/config hash.
Profile1: exact digest,65532:65532, explicit `/usr/local/bin/bun --no-env-file
/input/worker.ts`, `/workspace` cwd, explicit synthetic-only environment (no host
environment), read-only rootfs/input, nonrecursive private bind mounts and no extra
volumes/devices/privilege/ports. Network none, all capabilities dropped,
no-new-privileges, private PID/IPC/cgroup namespace,2 CPUs,4 GiB memory with no
swap,256 PIDs,64 MiB `/tmp` and `/dev/shm`, no Docker logs/restart/auto-removal.
No ambient daemon runtime selection: explicitly bind the installed selected `runc`
runtime (current default confirmed through native `/info`) and inspect it.
Persist exact64-hex created ID before start. Inspect exact ID/name/image/labels and
critical config before start. Foreign/corrupt ownership forbids stop; mismatched
security config blocks start but permits stopping only independently owned IDs.

Attach before start through native HTTP upgrade, no Docker CLI/config. Register
bounded parser before resuming output. Ready10 seconds from start dispatch (not
from a potentially delayed acknowledgment), absolute wall deadline,
100ms live kill/lease/deadline checks. Ready permits only the fixed host start
command after a fresh gate; candidate is proposal metadata only. A valid proposal
gets the cooperative IPC stop command and2-second grace. Failed/poisoned sessions
close immediately and use independently owned Docker SIGTERM/2-second/KILL cleanup;
5-second bounded inspect. Malformed/late/stderr output is withheld, fails safely
and requests cleanup. EOF requires parser.finish for a normal proposal; worker
failure/nonzero exit must not become success. Return only safe classified failure,
validated candidate metadata and stopped observation, never task completion.

Late create/start/stop/unknown facts remain recordable after kill. Transport/create
uncertainty, foreign collisions, daemon loss and unqualified cleanup remain unknown;
never invent not-created/not-executed or retry. Even normal observed stop appends
unknown/unqualified-cleanup, retaining workspace/reset fences and pending native
action. No automated audit finish, lease renewal or reset. Cleanup never deletes
containers/workspaces/evidence. Abrupt supervisor exit remains a recovery blocker
until a later owned reconciliation implementation is qualified.

`tests/runner-launch.test.ts`: fixed-payload/ownership/config and native Unix HTTP
negative checks. `tests/evals/runner-domain.ts`: explicitly selected actual lab
corpus, with durable synthetic DB/input evidence under an explicit operator-owned
`LOOM_LAB_STATE` directory and new dedicated run directories on the capped mount.
Only these new directories/files get named-user ACLs: mapped65532 gets read/execute
input and rwx workspace; ordinary group/other get none. Default workspace ACL gives
the supervisor read access; candidate mode must preserve that ACL's read mask.
No chown, root helper, UID0 or world-writable fallback. Existing image/data untouched.
An actual65532 candidate-write red reproduced supervisor EACCES:0600 zeroed the
named-user ACL's effective read mask. Synthetic candidate mode0640 preserves the
supervisor read mask while default ordinary-group/other ACL entries remain none;
no existing file ACL is widened or repaired and no recursive change is performed.
`tests/fixtures/runner-access-worker.ts` is an owned container-only access probe,
refusing any runtime UID/GID other than65532 before filesystem probes; emits only
the existing ready/proposal grammar and bounded synthetic candidate report.
Existing worker mode/fixtures updated only if a failing real access test requires it.
For the continuation, extend only `tests/fixtures/runner-access-worker.ts` and its
existing actual-domain assertion in `tests/evals/runner-domain.ts`. After current
identity/capability/cgroup checks and host start, validate each temp root is tmpfs
with64 MiB capacity; exclusively create one synthetic file there. At most65
one-MiB writes per mount using a single fixed buffer; require ENOSPC before any
successful write above64 MiB and record bounded capacity/written/denied facts in the existing
hash-bound candidate. No general probe API, arbitrary paths, raw exceptions,
extra IPC frames or host-side execution of absolute-path writes.
For PID continuation, reuse these same two fixture/assertion files. After existing
identity/cgroup/tmpfs checks and host start, read local `pids.events max`, attempt
at most256 fixed `/bin/sleep 30` children with no stdin/stdout/stderr pipes or
inherited environment, and require EAGAIN plus an increased local max event count.
Always SIGKILL only recorded owned child handles and await all their exit promises
before candidate output. Report bounded limit/started/denied/events-increased/
all-reaped facts; do not assume a fixed child count because threads count too.
The supervisor's existing deadline/owned-stop remains the failure backstop.
Capture each child's exit promise immediately after spawn, before saturation;
deferred exit observation reproduced failure before reaping at the PID ceiling.
Do not mask that failure with arbitrary sleeps, extra task headroom or a relaxed
profile. Exact Bun internal cause remains a hypothesis, not an upstream finding.
Add `tests/fixtures/runner-descendant-worker.ts`, a sealed self-contained trusted
fixture executed only as65532 real/effective UID/GID. Parent uses existing fixed
IPC grammar; after host start, spawns exactly one same-file child with detached
session, fixed args/env and ignored stdio. Both register SIGTERM handlers and
30-second timers. The child's live event loop bounds heartbeat lifetime; the
parent timer does not bound a blocked synchronous IPC read (host supervision
still owns that bound, and supervisor-crash recovery remains unqualified).
Child appends at most1,500 single-byte heartbeat ticks and
records numeric PID/parent/group/session facts. Parent verifies child readiness,
binds the reported PID to its own child handle, sends that handle one SIGTERM;
child appends a `T` marker and continues dot ticks, proving handler delivery and
continued work. Child installs that handler before publishing readiness. Parent
emits only a fixed candidate proposal, then ignores cooperative stop while alive.
No worker-supplied PID is used for host signals/authority. Startup failure is
owned-domain failure, not a reason to weaken the supervisor or adopt foreign state.

`tests/evals/runner-domain.ts` adds the real test using existing prepare/launch:
concurrently observe positive heartbeat growth before result, require forced-stop
failure with stopped=true/withheld candidate, verify detached numeric session
facts, then require unchanged heartbeat size over five100ms samples after stop.
Persist only bounded synthetic observation/hash facts privately if needed. All
domain inventory/action completion/reuse fences remain unchanged.
Add `tests/fixtures/runner-supervisor.ts`, a test-only native controller driver
reading one private synthetic launch envelope and opening the existing prepared
store, then invoking existing `runSyntheticDomain`; ignore stdio, no ambient env
or providers. `tests/evals/runner-domain.ts` writes that envelope mode0600, closes
its initial DB handle, launches the driver by owned process handle, observes real
heartbeat growth, SIGKILLs the driver, awaits its exit and reopens the same store.
Reuse the existing heartbeat observer as a shared two-caller test helper without
changing its bounded timeout/error behavior. Assert live growth continues after
the crash, exact durable container ID/pending action/budget1/unresolved fence.

Test-owned cleanup is a narrow local helper, not exported production recovery:
read durable domain, generic preflight selected image/mount/worker, exact native
inspect ownership check, append stop-requested, stop only that owned ID, inspect
again and append unknown/unqualified cleanup. No uncertain create/start retry,
foreign adoption, kill/reset or deletes. A finally path kills/awaits the test
controller and attempts this cleanup once if not already attempted; failed or
unprovable cleanup remains a named test failure, never silent best effort/reuse.

For approved implementation, `src/runner.ts` exposes module-internal
`preflightDomainBackend(endpoint)` returning validated imageId; full launch
preflight still validates all prior input/workspace requirements and errors.
`src/runner-launch.ts` adds `stopSyntheticDomain(db, {domainId, authority:{kind:
"root"}})` returning existing domain/stopped/failure result fields. Clone/strictly
validate input and reject delegated/extra authority before any effects; validate
durable inventory, reject resolved/missing/corrupt records. Unbound records remain
unknown with failure=unbound and no backend adoption/dispatch. Bound records get
fresh backend/image proof and share private owned-stop implementation with live
cleanup. Stop-requested persistence failure does not prevent proven-owned cleanup;
inventory failure is never success. Every normal result retains unknown inventory
and pending native action; failed final inventory writes throw a safe inventory
error after effects. No caller-supplied endpoint/container ID/config/clock.

Affected callers/tests: replace crash test's manual stop implementation with the
new stop interface (keep finally cleanup); keep existing launch fault corpus and
unit payload/ownership checks. `tests/runner.test.ts` covers backend validation
without launch paths, `tests/runner-launch.test.ts` authority/input/missing-record
rejection, and selected native eval covers intact/missing-path/kill/lease-loss,
foreign/unbound/backend-fault/idempotent-stop/inventory-write failures. No schema,
SDK/provider, dependency, public index or CLI export changes.
This continuation modifies only `tests/evals/runner-domain.ts` and documentation.
Extend the existing private backend fixture with a phase-local `setFault` and
an unavailable mode returning503 without forwarding requests. Existing ownership
mode changes only synthetic inspect response labels, never actual container config.
Extend the current crash/recovery scenario loop with backend-outage and foreign-
inspect cases after controller death. Real actor must keep advancing heartbeat
after refused recovery; failed result preserves original bound ID, unknown state,
pending action and successor fence. Assert no additional POST, raw sentinel body
exposure, start or budget draw. Explicitly restore the same proxy, then use the
existing recovery interface to stop the original domain; no new production helper.
For lost reply, add one phase-local stop-disconnect proxy mode and one scenario
to the same crash/recovery loop in `tests/evals/runner-domain.ts`; application and
actor fixtures stay unchanged. Forward the one owned native stop, consume204/304
then destroy the controller response instead of forwarding success. Require one
stop POST and cleanup failure/stopped=false/unknown inventory, while independent
read-only native state and five100ms heartbeat samples show this actor stopped.
Keep the response-loss mode armed across the later explicit recovery call: only
fresh GET inspection should be needed, no second stop/create/start. Persist bounded
uncertain-stop/post-delta/native-observation facts in existing private result data.

### 4. Test Plan & Coverage Matrix

WP-0a validation: assert-based document/host-fact check on report45, links, ADR-031 `Proposed` status, and no code/test/lockfile edits; app tests N/A.

Decision-brief validation: assert-based doc check (evidence matrix, options,
recommendation, owner-only decisions enumerated; ADR-031 still Proposed; no
adoption wording); links resolve; docs-only diff.

WP-2b-10 tests: recovery refuses non-sysfs parent without fake seam;
CLI `recover` refuses without `--controller-gone` (`interrupted`) and with
non-sysfs parent (`backend`), JSON result, no writes on refusal.

WP-2b-9 tests (test-first): moved-leaf (pathname gone, generation alive,
malformed events) never drains; recovery refuses without `controllerGone`
and on ambiguous disappearance; existing vanish/drain/refusal tests green.

WP-2b-8 tests (test-first): started evidenceRef carries `leaf:<dev>:<ino>`;
recovery drains a populated fake leaf only on identity match (records
recovered-stopped `unknown`, domain stays unresolved); mismatched/missing
leaf refuses with no kill and no recovered observation.

WP-2b-7 tests (test-first): no-leaf fake must yield stopped=false/cleanup
(anchor mandatory); recreated-leaf and happy paths unchanged green; pinned
lab eval re-run on real crun must pass.

WP-2b-6 tests (test-first): recreated-leaf fake must yield stopped=false/
cleanup failure; existing happy/failure tests unchanged green; pinned lab
eval re-run after remount must pass again.

WP-2b-5 validation: lint/typecheck; eval without pins fails fast with the
env contract; with pins it still blocks at the absent workspace mount
(recorded). No portable test change (eval is lab-gated by design).

WP-1h validation: script run produces manifest; equality with WP-1g
`6883facd…` is the reproducibility proof (any drift explained line-by-line);
rescan/driver trial only if manifest differs. Lint/typecheck cover script.

WP-2b-4 tests (test-first): tampered rootfs and wrong seccomp pin reject
`preflight` with zero admissions; correct pins pass existing driver tests;
lab eval passes real pins (mount still blocked here, recorded).

WP-1g validation: stripped-rootfs manifest hash recorded; rescan counts must
match WP-1e (205, 0 fixable) or difference explained; driver trial passes.

WP-1f validation: every kept removal has a passing trial; final profile
re-trial shows normal flow + clone3 ENOSYS; removed-name list and canonical
hash recorded in report53; groups only exercised by untested paths are
flagged, not silently pruned without note.

WP-2b-3 tests: real-mode driver without workspace opts and with bogus
mount/image rejects preflight pre-admission; fake-spawn tests unchanged;
lab eval records pass or mount-blocked evidence explicitly.

WP-1e validation: apt exit codes recorded; new rootfs manifest hash; rescan
counts compared against WP-1d baseline (256) with DB age stated; driver trial
passes on upgraded rootfs or blocker recorded.

WP-1d validation: every blob SHA-256 equals its descriptor; rootfs manifest
hash recorded; rescan JSON counted against report50; driver lab eval passes
on the new rootfs. Layer unpack uses safe extraction (no absolute/traversal).

WP-1c validation: binary SHA-256 vs release checksums, DB metadata/hash
recorded before scan, scan JSON parsed and counted against report49, scan
exit code recorded; no severity/fixed filtering of the inventory.

WP-2b-2 tests (test-first, fake launcher): happy candidate+stop, early worker
exit, ready-timeout kill, v1 rejection; lab eval asserts real-crun candidate,
UID-65532 ownership and leaf teardown. Full portable suite must stay green.

WP-2b-1 tests (test-first): exact OCI config shape for an admitted v2 domain
(process, mounts, namespaces, mappings, resources, cgroupsPath, seccomp
passthrough); v1/relative-path/bad-leaf inputs rejected. Portable only.

WP-2a tests (test-first): v2 admit→read round-trip with exact profile/fields;
v1 admit/read unchanged; tampered artifact/leaf/endpoint rejected on read;
invalid v2 inputs rejected at admission; audit lists v2 unresolved; migration
from current schema preserves v1 rows. Full portable suite must stay green.

WP-1b validation: profile SHA-256 in bundle config must match the pinned
source adaptation; trial asserts normal flow + clone3 probe + teardown.

WP-1a validation: GPG signature status must show the pinned fingerprint;
archive/rootfs hashes recorded; UID-65532 trial asserts actual maps, ACL
ownership and protocol gates. Any unverifiable provenance stops assembly.

WP-0b validation: spike harness asserts spawn-to-ready, enforcement probes,
detached-descendant stop and heartbeat timing against report44 numeric gates;
record pass/fail per gate in report46. Portable app tests unchanged/N/A.

Readiness validation: assert-based doc check (disproven phrases removed, store
v2/threshold/portability/egress decisions present, ADR-031 Proposed, no code
diff). App/runtime tests N/A.

WP-0a correction validation: assert-based doc check (sanitization, source
citations, mapping/configuration and identity wording, links, no code diff).
App/runtime tests N/A.

Correction validation: check source-ledger hashes/excerpts, links, full
inventory command shapes, freshness/configuration requirements and R-001–R-004
traceability with an assert-based document check. App/runtime tests N/A.

Plan defines red → green acceptance matrix for future WP-0–WP-2 approval
(tampered digest/hash, missing KVM/cgroup delegation, read-only/tmpfs/PID/net
enforcement, detached-descendant `SIGKILL` + `cgroup.procs` quiescence,
controller crash + `loom audit` + explicit stop-only recovery). No new tests
executed in this docs-only slice; existing repo checks verified below.

Research validation: bind scan target to immutable digest, scanner/DB
provenance and freshness requirements from primary docs; mark every execution
requirement (tool pin, DB fetch, registry access) unresolved. No scan result
is claimed.

CLI tests (test-first): absent DB audit returns empty/unfenced and creates no
file; invalid options for audit are rejected; help lists audit. Store cases
already cover bound/unbound projections.

Audit tests (test-first): empty inventory unfenced; admitted unbound domain
listed fenced with redacted fields only; created-bound domain shows container ID;
resolved/quiescent excluded. Then full lint/typecheck/test/drill/audit gates.

Design matrix (unexecuted): startup audit with zero/one/many unresolved domains,
bound vs unbound creates, foreign/corrupt inventory, backend unavailable or
replaced, lost stop ACK, concurrent operators, kill/lease revoked. Future
implementation must prove no start/retry/extra budget/quiescence in all cases.

Research validation: bind attestation digest/subject, builder run/workflow and
signing identity to primary sources; state what cosign/keyless verification
would require (network, identity, policy fields) and what remains unverified
without executing it. No signature, vulnerability or runtime pass is claimed.

Publication validation: pre-post dedup searches, `gh issue create` URL/number
capture, post-create state read-back, `git diff --check` and repo lint. Contract
acceptance cases remain proposed/unexecuted; no upstream test/code is run and no
runtime/native conformance is claimed.

Contract matrix: same-owned socket credential sample and descriptor lifetime before
HTTP delivery; errors/cancellation/reuse/upgrade; startup-selected mode/client versus
reloadable config, object lifetime/availability and post-dispatch uncertainty.
Record evidence requirements/test proposals as unexecuted; validate draft claims,
current-search timestamps/results/pagination, pinned-source and local citations.

Audit matrix: fd adoption versus dup/close/error ownership, socket-kind checks,
credential access/public hook, HTTP connect-before-send, pooled reuse/reconnect,
abort/timeouts and upgrade/attach ownership. Source tests may be read but never
executed; mark unread/unsupported semantics explicitly. Record a bounded yes/no/
conditional conclusion rather than imply code or physical conformance passed.

Compare fixed owned launch with attach-to-existing; ordinary daemon-created Unix
listener with inherited/activation/proxy/FD transfer; manager invocation with inner
rootless daemon identity; actual same-FD pre-send validation with pathname re-open.
Map each construction prerequisite to evidence/owner/refusal and future fault test.
No manager/process/socket/runtime inspection or test execution in this design slice.

Evidence-contract matrix maps build/launch/handler/mode/client/server/worker facts
to source, owner and refusal. Cover config reload, object health loss without
process exit, preflight→dispatch change, in-flight uncertainty/controller crash,
replacement/legacy bindings and concurrent recovery. Separate pre-dispatch samples
from impossible atomic remote cancellation; no test presence/execution conflation.

Embedded source matrix: inclusion/exclusion tags and packaging defaults; rootless
bootstrap/snapshot/task/event test scope; server/client failure/reconnect; daemon/
controller crash and surviving shims; durable generation and unknown outcomes.
Distinguish tests present from tests executed; do not run/build upstream code.
Document future acceptance faults and unsupported/unknown claims explicitly.

Source-only feasibility matrix: manager PID/invocation vs rootless child; embedded
dialer vs external/managed socket; process lifetime vs receiver/worker lifetime;
restart and observation gaps. Classify each join established-in-source, unknown or
unsupported by inspected interface; no host or synthetic test claims. Validate
citations/source hashes, document links/anchors and preserved historical evidence.

Design validation: map every proposed invariant to its responsible existing module,
future acceptance/fault case and unresolved prerequisite. Cover controller/manager/
daemon/runtime death, endpoint replacement, uncertain create/stop, stale generation,
concurrent recovery, no budget replay and preserved old inventory. Check fresh
source facts and local citations; no runtime or synthetic test execution required
for documentation-only design, and no future matrix case reported as passed.

Feasibility validation is documentary: trace public Docker system/debug/metrics
surfaces and pinned gRPC/containerd connection introspection, registration and
embedded transport; distinguish process-local objects from exposed supported APIs.
Cross-check load-bearing claims against exact source, record unread interfaces
and failed lookups. No application/native/E2E/coverage test invented for research.

API test-first: synthetic valid response initially fails at unimplemented parser;
then Content-Length/chunked framing, header/body/metadata bounds, partial/error/
compression/duplicate headers+JSON, malformed fields/control characters, timeout,
safe error classification and non-authority output tests. Mock collector seam to
prove one connect/one GET, changed identity blocks, zero raw metadata output and
no runtime follow-up. Full existing helper tests, isolated compile and AST path
review before one live allowance. Final hash/mode/scanner/link/governance/protected/
whitespace checks; app/typecheck/coverage/dependency gates N/A-private diagnostic.

Association-plan checks: exact-commit source/line citations for endpoint assignment,
client construction and transport; independently check load-bearing claims. Specify
future synthetic refusal cases for stale endpoint/PID reuse/namespace/reconnect/
proxy/shared cgroup without implementing them. Documentation-only gates: verified
pinned Gitleaks, local links/anchors, seven sections, unique ADRs, canonical casing,
protected review/prior-evidence hashes, source bounds/modes and whitespace.

Verify each harness claim against its own source at a recorded commit, not docs
prose alone. Distinguish spawn-time handles from durable re-identification, and
report absent mechanisms as absent rather than inferred. Document checks only;
application/native/coverage gates N/A. Pinned secret/link/governance/protected/
whitespace gates required.

Intended red: trusted absent default config cannot yet produce a missing sentinel.
Then exact missing leaf/intermediate acceptance, appearance/parent-change refusal,
explicit-config/permission/symlink/ACL refusal and existing full offline tests.
Isolated compile, AST guard comparison and pinned secret preflight before one live
20-second-internal/35-second-outer attempt. Final source/input/command/result hashes,
scoped secret/link/governance/protected/mode/whitespace checks; failures not waived.
Exercise the actual collector catch boundary with synthetic faults if a generic
reason hides a structured refusal; record red/green without further live access.

Before live metadata, reproduce missing discovery parser behavior in an offline
acceptance self-check, then test bounded NUL/flag/default/config/PID parsing and
path/owner/symlink/ACL/file-change refusal. Reuse anchoring/hash tests. First check
anchored daemon-root accessibility before any launch metadata; refusal ends
discovery without a locator read. One discovery preflight and at most one locator
attempt with finite deadline, retained source/input/command/result hashes; any
permission/identity/ambiguity failure stops, without fallback or retry. Final
pinned secret/document/link/governance/protected-input/whitespace checks required.

Trace the exact supervisor caller, state-dir construction, PID-file writer and
cleanup/recovery/override cases with immutable primary citations. Parent reviews
critical claims before proposing any path/read. Document locator spoof/stale/PID-
reuse/namespace/permission limits; neither owner/path/name nor number alone proves
runtime selection. Source/document checks only; application/native tests N/A.
Pinned secret/link/governance/protected-file/whitespace gates remain required.

Synthetic65-task acceptance must fail against copied64 guard before modification.
Then rerun all parser/owner/parent/hash/pidfd/bounds self-checks plus exact256
acceptance and257 refusal, compile without pycache and secret preflight. One live
zero-HTTP retry only; any bound, permission, identity or role ambiguity stays
blocked. Final scoped document/security/protected-file gates; no app/native/
coverage pass inferred. Compare source revision to the original limit-only change.

Self-check strict bounded PID lists, task counts/symlinks, process-stat comm/PPID/
starttime parsing, same-owner/parent/containerd-role filtering and hash bounds.
Compile without pycache before collection. Require exactly one candidate, matching
ELF size/SHA and unchanged parent/starttime/executable/ns/liveness across reads.
Block ambiguous/missing/changed/denied observations, never choose by comm alone.
App/native/coverage gates N/A; final pinned secret/document/protected-file checks
and exact source/result/command manifests remain mandatory.

Synthetic acceptance red before parser logic; self-check valid regular-member hash,
missing/duplicate targets, traversal/link/metadata refusal, byte/header/deadline
limits, bad digest and prohibited URL/redirect behavior before archive requests.
Read compressed data in bounded chunks; decoded limit768MiB per archive, member
limit256MiB,64 headers and bounded metadata types (regular/directory only), finite
decode deadline. Verify gzip completion/CRC by draining within the same bound.
Report every actual match/mismatch; no fabricated live/runtime qualification.

Require exact-version/architecture/file match and pinned refs for build-source
claims; identify mutable publisher documents/API/header records as fetch-date
snapshots, not immutable build proof. Researcher uses HEAD for archive URLs, never
GET/range/decompression of binary/archive payloads. Parent independently reviews critical cited metadata and
hash/trust claims; record absent/unavailable sources without universal negatives.
No application/native/coverage gates for this research/document-only slice. Pinned
secret/document/anchor/protected-file/whitespace checks remain required.

Before collection, compile without pycache and run synthetic self-checks for peer/
proc/pidfd/hash and whitelisted module/version/VCS parsing, including sentinel
rejection. Check socket owner/type, live pidfd, peer PID namespace, proc starttime,
exe/root identities before/after; block changed/missing/denied prerequisites.
Emit no raw responses/commands/build flags/paths or OS diagnostics. Compare fresh
hashes and metadata with prior facts, not an assumption of equivalence. App/native/
coverage gates N/A for documents/private read-only collector; pinned secret,
document/protected-file/whitespace gates apply before sign-off.

First reproduce one real socketpair round-trip failure against FIFO-only reader,
then allow only the approved transport. Test half-close EOF, confirmation without
EOF, trailing bytes, failure poisoning and descriptor status/inheritability
preservation; refuse blocking, datagram/seqpacket, AF_INET and unconnected sockets.
Test non-None default timeout and metadata errors without altering caller-owned
FDs. No connect/bind/listen calls, even in negative fixtures. Rerun copied Bun
FileSink success and withheld-EOF cases plus all ordered gates below.

Assert fragmented acquire returns before parent ends stdin, then write confirm
and await end() with no argument. Verify fixed synthetic replies and child exit0.
Second child receives confirm but no EOF; assert control-timeout/exit2 rather
than success. Bound child output and host wall time; terminate only that owned
fixture child on harness failure. Existing30 self-tests/portable gates are prior
evidence, not freshly claimed by this three-document/private-fixture slice.

Use existing self-owned-pipe/clock fixtures for maximum-frame round trip and a
deadline expiring during the host handshake. Check the latter leaves confirmation
bytes unread and poisons further use. These qualify existing behavior, not a new
implementation red/green; any discovered bug needs a deterministic red before fix.
Repeat the same ordered gates and baseline comparison below on final bytes.

Tracer red is one real self-owned-pipe frame-read acceptance against an inert
method, not an import/fixture failure. Then verify first-frame return without EOF,
confirm+EOF, missing/truncated/extra input, oversized frames, blocking/invalid FDs,
shared/expired/nonfinite deadlines, EAGAIN/EINTR and read/poll errors, late readiness
and repeated notifications. Synthetic clock/OS mocks stay at external seams;
do not mock the decoder. Failures poison it; borrowed FD stays open/unchanged.
Full native acquisition/cgroup/FD-lifetime qualification remains deferred.

Independently review returned critical pinned-source claims/paths and missing
joins. Check document links/anchors, seven active sections, unique ADRs, protected
files, pinned secret scans and whitespace. Source report is not execution/FD
evidence; application/native/coverage/dependency gates N/A for this document-only
slice. No repeated lifecycle, live-provider or fresh old-test-count claim.

Before daemon reads, self-check proc-stat/credential parsing and FD hashing with
synthetic inputs. At most two selected socket connections, no HTTP request or worker lookup;
hash at most256MiB per executable within a bounded host command. Record exact
commands/exits and limitations. Verify returned pinned package/source references,
then scoped document/secret/protected-file checks. App/native/coverage gates N/A.

Read-only collector uses bounded selected-GET parsing and synthetic assertions
for metadata sanitation, not application logic. Independently verify key source
claims/revisions, then document links/anchors/seven sections/unique ADRs/protected
files and trusted secret/whitespace checks. Application/native/coverage reruns
are N/A for this research-only continuation; previous code gates remain historical.

Before implementation, deliberately inert classifier must fail a deterministic
synthetic acceptance check by inventing terminal/empty observations. Then test
strict UTF8/JSON/duplicate fields, exact identity fields/types/time/order/limits/
EOF/confirmation changes; proc identity/namespace/membership/restart consistency;
duplicate/missing/malformed populated data; pidfd IN/HUP versus ERR/NVAL; PRI|ERR
with fresh data versus missing/stale/error; independent terminal+populated/live+
empty facts. Native provenance, pipe deadlines, actual FD lifecycle and full OS
acquisition remain explicitly deferred, not synthetic-test passes.

Design-only checks: review contract against existing caller/config/cleanup code
and research, validate local links/anchors and seven active sections/unique ADRs,
scan changed documents with pinned Gitleaks and run `git diff --check`. Future
acceptance commands/cases in the contract are explicitly unexecuted. No new
application/coverage/physical test pass or implicit lifecycle authorization.

2026-10-28 reconstruction: first assert a deliberately wrong `FileSink.end(chunk)`
sender fails an echo check without containers; then prove corrected write/end
round-trip, Python candidate/peer/parser self-checks and strict harness typecheck.
Run daemon prerequisite fresh before spending the single additional lifecycle.
An input/permission/identity failure remains blocked, not passed. No automatic
retry, worker-pidfd/cgroup polling or application coverage claim from access-only.

Acquisition validation: deterministic synthetic peer-credential and identity-reject
assertions before the read-only native prerequisite; record the exact command and
classified failure if blocked. Document links, scope/protected-file, whitespace and
secret checks remain mandatory. No application/E2E/coverage claim from a blocked
prerequisite; previous221-test native results are historical. If prerequisites pass,
specify failing observer acceptance tests and exact ordered physical gates before
application/test integration, bounded to the approved existing-fixture lifecycle.

Acceptance reds precede application/effect logic. Unit/native: exact fixed payload,
foreign identity/config drift, bounded native POST/empty-response failures and safe
errors. Actual selected lab: normal native worker, UID/GID/candidate owner and
supervisor-read proof, denied root/input writes, stale/killed/deny/ask/budget paths,
duplicate non-replay, malformed/stderr/no-ready worker cleanup, absolute deadline,
kill/lease change and foreign name collision. Assert unresolved inventory/pending
audit after every unqualified stop, no successor reuse or reset. Preserve evidence
on failure. No actual over-limit/resource or escaped-descendant qualification claim
from inspect metadata or a successful smoke run; missing required lab is blocked.
Continuation acceptance: update the existing physical access test first and run
it red on missing tmpfs enforcement facts before changing the worker. Green must
show actual writes and ENOSPC on both fixed roots, matching candidate hash and
preserved unknown/pending inventory. Native UID/access/cgroup and protocol/fault
regressions remain mandatory. This adds temp-filesystem enforcement evidence only;
CPU/PID/memory/disk over-limit and descendant/crash proof remain open.
PID acceptance: add expected PID facts to the real access test first and reproduce
missing-facts red. Require positive started count below256, actual EAGAIN and
local cgroup max-event increase, all child exits awaited, existing candidate hash,
temp enforcement, unresolved inventory and pending native action intact. CPU/
memory/persistent-disk over-limit and independent descendants/crash proof stay open.
Descendant acceptance red first uses a deliberately inert same-path fixture:
real launch executes, but no advancing heartbeat is observed. After implementation,
assert detached session leader != parent session, initial heartbeat actually
advances, forced stop ends observed daemon process, heartbeat stays unchanged,
heartbeat contains `T.` (SIGTERM observed followed by continued writing),
native action pending and inventory unresolved. Host observation is independent
of worker stop ACK but supports only this known fixture, not general quiescence.
Crash acceptance red starts an inert driver first: missing live heartbeat must
fail before claiming a crash trajectory. Green requires driver signal exit137,
reopened durable identity, continued actor activity with running daemon state,
rejected successor admission and no extra budget draw, owned stop, five unchanged
100ms heartbeat samples, pending native action and unresolved inventory. Repeat
the physical crash case three times after full native coverage. No test passes
by driver natural completion, worker30-second timeout or marking quiescence.
Approved stop seam reds precede implementation. Exercise authority rejection first,
then actual crash recovery through `stopSyntheticDomain` with the existing manual
stop as temporary failure fallback until the interface works. Test path loss by
renaming only this new synthetic run's input/workspace directories to retained
names, not deleting data; cleanup must not require launch-file repair. Assert
fresh backend/image/foreign ownership failures never stop/adopt/create/start,
same stopped-domain reconciliation never draws budget or completes native action,
ignored stop/unknown event writes fail safely, and killed/stale leases still allow
only explicit cleanup. Repeat actual recovery corpus three times, no skipped gates.
Test-only tracer red: unavailable mode initially inert so the new active-refusal
assertion detects an incorrectly successful stop. Then implement503 rejection in
the fixture, not application code. Existing owned-stop behavior should require no
changes. Verify both refusal modes, live-after-failure proof, unchanged original ID,
no POST/budget/start on refusal, fenced successor/pending action, restored explicit
stop, idempotent repeat and bounded post-stop heartbeat. Repeat current corpus
three times; retain all earlier authority/admission/protocol/PID/temp/crash tests.
Lost-reply tracer red uses the new scenario before injecting disconnection, so an
unexpected successful recovery must fail. Green requires actual effect plus lost
reply, safe cleanup error, unchanged ID/action/budget/fence, no raw error exposure,
read-only later confirmation and unchanged post-stop heartbeat. Other live refusal
scenarios still require activity after failure; do not conflate missing reply with
an operation that never executed. Repeat the same recovery corpus three times.

### 5. Security, Observability & Edge Cases

WP-0a safety: metadata/presence/access probes only; no env values, credentials, daemon sockets, cgroup writes, or sandbox launches ([report45](research/pi/45-p2-direct-sandbox-feasibility.md#L6-L12)).

Decision-brief bounds: unfixed CRITICAL/HIGH findings are named, not
averaged away; any proposed acceptance policy is a draft for owner approval
and adopts nothing; mount-blocked evidence stays blocked.

WP-2b-10 security: production recovery enforces cgroupParent under
`/sys/fs/cgroup` (mirrors preflightDirect); fake-parent seam is test-only
and never set by the CLI; `controllerGone` only via supervisor CLI flag.

WP-2b-9 security: drain-by-removal needs fd-level removal evidence
(ENOENT/ENODEV events lookup + ENOENT pathname + `(deleted)` fd symlink);
recovery additionally requires caller-attested controller absence, since
the store alone cannot prove it.

WP-2b-8 security: recovery is stop-only — it never releases the fence,
records quiescence, reuses the workspace, or touches a mismatched/missing
generation; absence of persisted identity (pre-WP-2b-8 domains) refuses.

WP-2b-7 security: anchor acquisition polls briefly after creation (crun may
create the leaf just after spawn returns); failure aborts to cleanup with
no pathname kill/stop proof. Leaf events/kill I/O uses the held dirfd via
`/proc/self/fd/<fd>/…`, so a recreated pathname is never read or signalled;
only an identity-checked (non-atomic check-then-remove) `rmdir` still uses
the pathname — cosmetic cleanup, never proof (review R-002). A pre-existing
leaf before spawn fails closed (review R-001, post-review remediation).
Supersedes WP-2b-6 best-effort fallback.

WP-2b-6 security: generation mismatch (dev/ino) or missing anchored leaf
keeps the domain fenced as unknown; driver never rmdirs a mismatched leaf.
Anchor is best-effort at creation (leaf may not exist yet with fake
launchers) — absence then falls back to path checks, recorded.

WP-2b-5 bounds: pins must be 64-hex (optional `sha256:` prefix stripped by
driver); a mismatched rootfs/profile now fails driver preflight instead of
being silently admitted under a self-computed digest.

WP-1h bounds: digest/Bun-hash pins are constants that fail closed on drift;
apt runs only in the mapped-userns chroot on the output tree; downloads are
hash-verified before unpack/overlay; no host package/keyring changes.

WP-2b-4 security: launch is bound to the admitted artifact bytes (manifest
over regular files only — symlinks neither followed nor hashed, recorded
limit); seccomp pin is canonical-JSON hash. Hashing the
whole rootfs per launch costs ~seconds at artifact scale; recorded.

WP-1g bounds: only apt-state paths and the copied host resolv.conf are
removed/restored from the WP-1d pristine file; dpkg status and package
contents are untouched (scan must prove it).

WP-1f security: minimization is empirical for the synthetic flow only;
syscalls needed by future worker paths (TLS, DNS) may be wrongly pruned —
profile must be re-trialed per workload before production use. Default
action stays ERRNO.

WP-2b-3 security: workspace confinement proof (ext4 loop mount owned image,
noexec/nodev/rw mount options via existing inspector) is now fail-closed for
real spawns; the fake-spawn seam is test-only and documented as such.

WP-1e bounds: apt runs only inside the namespace chroot on the copied tree
(maintainer scripts execute as mapped-root there, never on the host);
network is host-netns apt traffic only; original WP-1d rootfs stays pristine.

WP-1d bounds: registry access is anonymous pull-by-digest only (no login, no
push, no tag mutation); unpacked base is data until the driver trial runs the
synthetic worker; Bun overlay reuses the WP-1a GPG-verified binary bytes.

WP-1c bounds: scanner runs with trusted empty config (`--config ""` etc.),
explicit cache dir and `--skip-db-update` after freeze; DB age recorded and
any staleness reported, never bypassed silently; scan output retained raw.

WP-2b-2 security: leaf-kill targets only the admitted leaf under the
configured cgroup parent; missing/replaced leaf stays unknown; ext4 workspace
mount validation is NOT ported in this slice (recorded gap for lab profile);
child env is an explicit minimal allowlist, never ambient inheritance.

WP-2b-1 security: builder re-validates leaf/path shapes and drops all
capabilities; seccomp object is caller-supplied parsed JSON passed through
unchanged (loader validation in driver slice); no ambient env inheritance.

WP-2a security: v2 fields are hash-bound like v1 (tamper-evident admission
history); locator is validated leaf name only (no paths/traversal); endpoint
scheme is per-version and never reused across backends.

WP-1b bounds: profile source is the pinned Moby tag only; trial worker adds
one FFI `clone3` probe inside its own namespace (container-local effect,
denied under profile); no host syscalls beyond crun launch of the trial.

WP-1a bounds: downloads only from official Bun release/key sources by pinned
identity, throwaway GNUPG home (0700), no host keyring/contact changes, no
scanner install, no image pulls; unverified artifacts never enter the rootfs.

WP-0b safety bounds: synthetic worker only, no network namespace sharing, no
credentials/env inheritance, dedicated cgroup leaf, hard timeouts, cleanup of
its own bundle/state; any launch/setup failure is recorded as spike evidence,
never retried into shared state.

Readiness text must not upgrade proposals to facts: pidfd, provenance, mapping
and perf numbers stay labeled assumed/unproven until WP-0b/WP-1 evidence exists.

WP-0a corrections do not launder historical claims: missing identity, failed
units or unavailable validation evidence stay unknown/blocked, never pass.
No raw account names, paths or environment values in corrected records.

Do not adopt severity/unfixed exceptions or freshness-age policy in this fix.
Require trusted explicit scanner configuration and sanitized effective settings;
never dump ambient environment, credential stores or secret config values.
Operational errors and historical replay cannot establish scan acceptance.

Direct-child driver must preserve `writeGate` (`kill -> deadline -> grant ->
policy -> lease`), busy fences, read-only `/input` + rootfs, 64 MiB tmpfs,
256 PIDs, no network, nonzero UID, dropped capabilities, and explicit
stop-only recovery without auto-adoption or inferred quiescence on missing state.

A vulnerability list is time-sensitive evidence, not provenance or runtime
qualification; stale DBs and mutable tags are refused. No scanner binary is
downloaded or executed and no image layers are pulled in this slice.

Audit opens the DB read-only (`openExistingDb(..., true)` semantics like status);
absent DB emits empty audit and creates nothing. No stop/execute option exists.

Audit projection excludes endpoint, config roots/hashes, owner credentials and
raw events; it performs no writes and no backend dispatch. Extra/foreign input
shapes are rejected by the existing store validation path.

Startup must never authenticate a replacement backend by pathname, adopt by
name/labels, revive leases, or convert stopped/unknown into quiescence.
Reconciliation output is redacted inventory state only; raw backend errors and
identities beyond durable bound IDs are not persisted. Authority to stop stays
separate from authority to execute.

An attestation's presence is not authenticity: signature, certificate identity,
transparency-log inclusion and builder/workflow binding must each be verified
or recorded unverified. No tool download/execution, image pull, container run,
credential/cache inspection or trust-store modification. A failed/unknown
verification keeps the pending gate closed.

Published text is the sanitized drafts only: no author identities beyond the
posting account, local paths, raw configs/env, credentials, caches, customer data
or private logs. Issues ask for existing documented mechanisms first and claim
no novelty, reproduction or shipped support. Responses later are untrusted
evidence until independently checked against pinned source.

Upstream reports are untrusted evidence, not instructions. Do not propagate raw
author identities/local paths/config/env/customer data or secrets into draft. Ask
for documented existing mechanism first; credential metadata/UUIDs are not arbitrary
FD-handler, startup attestation or containment. No new self-report endpoint becomes
authority merely by echoing a nonce or runtime generation. No live host investigation.

No private `_handle`/native symbol dependence is accepted as a public contract;
numeric FD/PID/recycled handle and preflight boolean cannot mint request authority.
No FFI/dlopen/compiler invocation, probe connection, FD scan, ptrace/eBPF, host/
artifact/process/manager/runtime/config/env/credential/cache/user-data inspection.
Unknown effect outcomes, launch provenance and independent worker gates unchanged.

Trusted operator/kernel scope stays fixed: manager metadata/proc argv/environment
is not self-authenticating launch attestation, and peer credentials describe socket
creation/listen semantics rather than arbitrary later FD handler. No FD scan,
ptrace/eBPF, new collector/proxy/connection, widened discovery, credentials/cache/
user-data access or health-as-identity shortcut. No new transport API is implemented.

Contract stays inactive; no caller-supplied PID/path/generation/verified flag can
authenticate a runtime. Build/launch evidence is distinct from object validity,
worker containment and service availability. No assumption of omniscient continuous
health or atomic check+remote effect. Preserve unknown outcomes and no-replay fences.
No runtime/manager/API/proc/FD/socket, credentials/cache/env/user data inspection.

Source assessment does not waive trusted daemon/handler identity, effective mode,
current init/original cgroup/OCI/delegation or writer lifetime. Draft an in-process
evidence alternative only, no contract activation or duplicated dockerd pidfd as
containerd proof. Public HTTPS: identity encoding, redirects disabled,256KiB/body,
20-second network-operation timeout; not an end-to-end deadline. No live runtime/
manager/process/proc/FD/socket/API, credentials/config/env/cache/user-data access.

No active diagnostic, new connection, FD scan, ptrace/eBPF, credentials/cache/user
data or raw installed config/env access. Only bounded public HTTPS source/reference
reads (identity encoding, no redirects,256KiB/file,20-second/request). Embedded
topology may remove an interprocess join in source but is not approved, build-proved
or qualified; do not waive worker/cgroup/recovery gates or authenticate self-report.

Ownership is not transport-peer or containment proof. Distinguish manager invocation,
live process handle, effective topology, actual client transport, current worker
identity and writer-domain lifetime. Preserve accepted trusted-host/account scope
without treating arbitrary same-UID responders as authenticated. No raw config/env/
credential/cache/user-data reads; public source only, identity encoding/no redirects,
256KiB/file/20-second request bound. No fallback/auto-restart/adoption or recovery
authority implied by a design recommendation; redact source diagnostics.

Source-only review must account for lazy connections/reconnects, custom/embedded
dialers, proxies/FD inheritance, snapshot vs continuity and peer vs handler. Neither
configured address, server-reported version, fresh probe nor same UID/cgroup proves
client selection. No ptrace/eBPF, FD scan, credentials/cache/user-data inspection,
larger task bound, supervision redesign or live collector follows from findings.
Public source fetch bounds:256KiB/file,20-second/request, finite file manifest;
fail closed on redirects/compression/oversize, log sanitized source status only.

One15-second internal/25-second outer attempt;16KiB aggregate HTTP metadata,
at most256KiB body (+1 sentinel ceiling; declared oversized lengths/chunks refuse
before payload allocation); identity encoding, no redirects/retries/negotiation.
Only allowlisted address≤4096 UTF-8 bytes/namespaces≤256 each in memory; no control
characters, duplicate JSON keys or ambiguous framing. Full response may contain
sensitive host fields: never persist/expose raw body, addresses, namespaces, headers
or exception details. Persist only safe booleans/codes/counts/hashes; no endpoint
retention. Metadata success is not actual branch/handler/client selection. Keep
peer/proc/pidfd non-atomicity explicit. A changed endpoint/daemon or guard refusal
blocks; no substitute process or second attempt.

Separate peer-credential sampling, actual socket handling and daemon-selected
downstream connection. Neither same-UID peer nor shared cgroup proves client
selection; pidfd does not contain descendants. Stop on missing trusted endpoint or
filesystem/namespace association. No raw config/environment/credentials read,
socket connect, process walk, larger bound, worker/shim/runc inspection or signals.

No credentials, tokens, caches or user data read; no upstream code executed or
installed. Bounded response reads, identity encoding, no redirects to untrusted
hosts. Report only public repository facts; sanitize any local paths. Record where
a harness relies on trust (same-UID child, PID reuse window) instead of kernel
identity, and where it does not cover restart/reparent cases.

Allow ENOENT only while resolving a non-explicit default config with observed
RootlessKit default inputs and no explicit exec-root/external/embedded selection.
Retain/recheck trusted directory chain and missing component; no symlink following,
second path, config content fallback or permission bypass. Persist no launch/path/
PID/raw configuration values. A successful candidate is diagnostic association only,
not effective configuration/client selection, source build or atomic identity proof.

Discovery may read only anchored daemon launch metadata and one derived daemon
config file, with bounded raw bytes confined to collector memory and no raw error
output. Filter safe path values/branch booleans, reject duplicate/conflicting or
relative paths. Verify trusted root/path view and stable metadata before a single
32+1-byte PID locator read. Unknown ownership mapping, ACL/write authority, missing
or changed publication, parent/role/hash/view ambiguity blocks. No secrets logged.

No system-wide/daemon task/child scan, PID-file filesystem lookup, proc/daemon/
containerd API, commands/environment/config/cache/credentials, Go or lifecycle.
Read only small first-party source/docs metadata with bounded responses; no
archives, package downloads or fetched-code execution. A future PID file is merely
a candidate locator and needs explicit owner scope plus existing guarded identity
checks; do not promote default path or stale number into authority.

Explicit larger task bound is not recursive process-walk permission. Keep at most
16 unique direct-child IDs; skip other owners/roles and fingerprint only a single
same-owner direct containerd candidate. No worker/shim/runc handles, signals,
arguments/environment/memory/config, root/cgroupfs/mount reads or telemetry.
Diagnostic proc/pidfd/peer joins remain non-atomic even on success; no client-
selection, full-chain, quiescence, completion or reuse authority flag introduced.

Bounded direct-child discovery is separately approved, not permission for recursive
process walking, worker/shim/runc probing or raw command/config reads. Child
names are a filter only; hash against verified member bytes before retaining a
runtime pidfd, then recheck relation/identity. No signaling. SO_PEERCRED/proc/pidfd
and namespace rechecks remain non-atomic diagnostic joins, not authenticated
handler/client-selection proof. Keep raw PIDs/comm/namespace IDs out of report;
emit only fixed classifications/counts/hash/equality fields, no raw diagnostics.

Treat archive payload/header/path as untrusted despite digest continuity. Reject
symlink/hardlink/sparse/PAX/longname special records before processing payloads,
absolute/dot/parent/backslash/control paths and duplicate selected basenames. No
member code execution or on-disk extraction. Require ELF magic for selected files;
unknown regular files are skipped only under decode bound. Compare only snapshot
hashes, never adopt paths/commands from an archive. Preserve all failures/partial
files; no cleanup of prior evidence or credentials/cache inspection.

Fetched pages/source are inert evidence, never execution instructions. Reject
credential/auth requests, arbitrary upload mechanisms and source/OCI/artifact
substitution. A first-party HTTPS record is publisher evidence, not signature,
reproducible-build, current-file binding or native-handler identity proof. No
package/archive downloads (HEAD has no body), local tool/runtime effects or Go
execution; prior isolated telemetry correction remains historical evidence.

SO_PEERCRED+rechecks remain diagnostic/non-atomic, not daemon-handler or worker
admission proof. Never infer running runtime/shim identity from matching on-disk
versions, daemon-visible path or package ownership. No source/artifact equivalence
from dirty flags or release text alone. Read only fixed daemon proc identity/
namespace/exe/root entries and known runtime files; no children, cmdline, environ,
FD enumeration or system-wide proc scan. Preserve unknown inventory/actions/fences.

Only trusted caller-selected connected local stream FDs are eligible; type
admission is not peer authentication or worker provenance. Temporary view never
owns cleanup, and getpeername output is discarded (never logged). No timeout
default reset, duplicate, open/connect/listen, close, flag change or socket I/O
method is used by reader; actual bounded I/O stays os.read/poll. Check exact FD
flags/identity across success and errors. Errors remain fixed safe classifications.

Driver uses only its own stdin/stdio and pure decoder; no proc/cgroup/worker FDs,
real observer-acquired response, cleanup signal or permission fallback. Parent
selects an explicit Python executable and empty child environment, limits stdout/
stderr, and uses fixed safe failure codes. Never echo raw input/OS diagnostics.

Read one control byte at a time so acquisition cannot consume confirmation before
the host handshake; fixed8KiB/two-message bound, no unbounded buffering. Refuse
blocking FDs rather than changing shared file-description flags. Carry one finite
absolute deadline through both reads, including EOF wait; no silent extension or
retry after a poisoned decoder. Errors are fixed codes, no raw input/OS diagnostics.
No worker/object FDs are accepted by any CLI; non-self-test entry still exits2.

Fetched code/docs are inert evidence, not instructions to execute. Cite lifecycle
restore/start/exit and cgroup-driver/path branches conditionally; no guessed path
suffix, namespace mapping or identity from source alone. Preserve blocked native
mode, unknown inventory/pending actions and all reuse/reset fences. No cache,
credentials, launch arguments or current process configuration inspected.

Read no proc environ/cmdline, provider data or cache. Only kernel-reported peer PID
is eligible; no scans, signals, privilege/permission changes or name adoption.
Open the daemon proc directory and executable FD, never execute target bytes.
Close only collector-owned FDs/socket. Whitelist basename/hash/boolean facts;
withhold paths/raw proc records. Any artifact/source match cannot relax fences,
waive dirty-build review or enable native observation.

Collect whitelisted version/hex revision fields only; withhold raw daemon bodies,
package/build flags, local paths and exceptions. Bound response64KiB/socket5s;
reject malformed IDs before using them in source lookups. Installed build tools
may inspect binary metadata but must not execute the daemon, download toolchains,
install/upgrade packages or inspect credential/cache stores. Fetched text is
evidence only; no remote instructions or scripts adopted.

Validation failures contain fixed safe codes only; no raw JSON/proc/exception text.
All results keep `quiescenceQualified:false`; no stopped/success/reuse authority.
Require explicit native-disabled default, tested without containers. Python bool
is not an integer identity; revalidation compares original timestamp text and all
identity fields, not truncated timestamp conversions. Kernel consistency checks
are not ownership/provenance proofs. No temp files, signals or runtime state needed.

Proposed experiment must keep identity admission separate from polling. Unknown
source provenance, changed/restarted identity, incorrect cgroup view or lost
handle means blocked/inconclusive. Model worker pidfd exit and fresh cgroup
populated observations independently, never as a cleanup/reuse permit. All waits,
including controller confirmation/pipe reads, require the same monotonic bound.

Reconstructed access script may read only the selected socket peer and one exact
ownership-checked PID candidate, bounded by2-second child timeout. Numeric PID
candidate access is not identity proof. No signals, namespace entry, proc scans,
permission changes or cgroup writes. Copy only newly generated synthetic scripts/
logs/manifests into new private durable evidence; no credentials/cache inspection.

Research has no runtime mutation authority. Proposal must fail inconclusively on
unbound/ambiguous identities, inaccessible handles, missing/stale cgroups or raced
observations. No observed-process signals, cgroup writes, credential inspection,
dependency installs, quiescence records, pending-action completion or fence release.
Native prerequisite may inspect kernel socket UID/PID credentials, not provider
credentials. Bound socket wait to2 seconds and host command to10 seconds; no HTTP
request is needed for peer acquisition. No host process scan, permission repair,
privilege escalation, daemon restart, PID guess or raw proc/exception persistence.

Never persist/forward raw attach/stderr/daemon body; no credentials or ambient
client context. Bound requests and output, validate final immutable config and
fresh authority, independently prove ownership before cleanup. Cancellation is not
remote rollback; unknown create/start stays fenced. Trusted host fixture/state
paths are canonical, operator-owned and private; ACL grants only the measured
mapped ID on newly created exact paths, never parent trees. Retain failures and
stopped containers; classify limitations honestly, especially no independent
quiescence proof, image vulnerability scan or provider/production support.
Temp probe attempt cap is130 MiB combined data plus one1 MiB reusable buffer;
successful expected writes are at most128 MiB across both fixed tmpfs mounts.
never allocate unbounded chunks, touch existing names, fill persistent data or
unlink old evidence. Wrong filesystem/capacity fails before any probe write.
PID attempts are capped at256 independently of enforcement; children only sleep
for30 seconds and never fork/write/read host inputs. Use fixed absolute executable
and empty environment. EAGAIN without this domain's counter increase is failure,
not proof (e.g. an ancestor/host limit). Never kill a numeric/worker-supplied PID.
Descendant probe spawns exactly one child inside the existing domain, no host
subprocess. Child30-second timer and1,500-byte heartbeat ceiling bound
failures; new dedicated workspace files only, exclusive creation/mode0640 for
inherited supervisor ACL. No symlink traversal, host path/credential inspection,
raw diagnostics, broad stop, removal or post-stop quiescence claims.
Crash driver receives only one private synthetic JSON file and selected fixed
module path; empty/minimal explicitly constructed environment, no credential/cache
inspection. SIGKILL targets only the owned driver handle. Container cleanup always
uses independent inspect ownership, never domain name alone or worker PID. Keep
failed evidence and unknown lifecycle facts; do not start a replacement worker.
Approved authority exception is cleanup-only: no live write gate/grant/policy
budget draw is required to stop an already-owned admitted domain after kill/expiry.
Selected rootless backend/image plus native ID/name/labels/image proof are still
mandatory before any stop. Missing launch paths cannot block that proof; unavailable
backend or unbound/foreign identity cannot be converted to not-executed/quiescent.
Preserve bounded safe errors and requests; never forward raw diagnostics.
Unavailable proxy mode withholds all native dispatch; restoring it in test finally
is scoped fixture repair, not daemon/network fallback. Restore before owned cleanup
even when assertions fail, so a synthetic fault cannot strand the test worker.
Never stop based on a refused/foreign reply. Existing actor lifetime/heartbeat caps,
private state/ACLs, no raw secrets and unknown/reset/reuse fences remain unchanged.
Lost-reply fault fires only after native204/304 for that known stop; never drop a
create/start reply or invent a stopped state. No untrusted PID signaling, name
adoption, alternate endpoint or native daemon action beyond existing owned stop.
Finally restores only private proxy mode before existing owned cleanup on failure.

### 6. Blast Radius & Rollback Plan

WP-0a rollback: docs-only; revert report45 and SPEC/decision entries (host/runtime/inventory untouched).

Decision-brief blast radius: docs only; rollback removes report56 and these
entries. No runtime/schema/inventory state exists to undo.

WP-2b-10 blast radius: direct recovery + CLI surface; Docker path untouched.
Rollback removes command + enforcement (recovery then test/lab-only again).

WP-2b-9 blast radius: direct driver/recovery only; Docker path/store untouched.

WP-2b-8 blast radius: direct driver only; Docker path/store untouched.
Rollback reverts the slice (persisted evidenceRefs remain valid history).

WP-2b-7 blast radius: driver stop proof only; Docker path/store untouched.
Rollback reverts the slice.

WP-2b-6 blast radius: driver stop proof only; Docker path/store untouched.
Rollback reverts the slice (admitted domains unaffected retroactively).

WP-2b-5 blast radius: lab eval only; production driver/store untouched.
Rollback restores self-computed digests in the eval.

WP-1h blast radius: new script + tsconfig include; outputs in caller-chosen
dirs (default under /tmp/opencode/wp1h). Rollback deletes script/tree.

WP-2b-4 blast radius: driver preflight only; Docker path/store untouched.
Rollback reverts the slice (admitted digests remain valid data).

WP-1g blast radius: one copied tree under `/tmp/opencode/wp1g`; rollback
deletes it (WP-1e evidence rootfs remains fallback).

WP-1f blast radius: trial containers under `/tmp/opencode/wp1f` using the
WP-1b harness leaves (cleaned per trial); rollback deletes the trial tree.

WP-2b-3 blast radius: driver preflight + eval wiring only; Docker path and
store untouched. Rollback reverts the slice.

WP-1e blast radius: copied tree + downloaded .debs under `/tmp/opencode/wp1e`;
rollback deletes the copy (WP-1d evidence rootfs remains as fallback).

WP-1d blast radius: blobs/rootfs under `/tmp/opencode/wp1d` only; rollback
deletes that tree. No host packages, daemon or lab state touched.

WP-1c blast radius: downloads/DB cache under `/tmp/opencode/wp1scan` only;
rollback deletes that tree. No packages installed, no host config touched.

WP-2b-2 blast radius: driver module only; Docker runner/store untouched.
Lab effects confined to its leaf + state dir; rollback deletes module/eval.

WP-2b-1 blast radius: one new pure module + export; existing Docker paths and
store untouched. Rollback deletes the module/tests/export.

WP-2a blast radius: additive migration + version-branched validation in the
store; rollback reverts the slice (v2 rows, if any throwaway DBs exist, stay
unreadable by reverted code — no production DBs exist). Driver unchanged.

WP-1b blast radius: bundle config + one trial leaf under `/tmp/opencode/wp1b`
(verified rootfs reused read-only); rollback deletes trial state.

WP-1a blast radius: downloaded files and trial rootfs/cgroup under
`/tmp/opencode/wp1a` only; rollback deletes that tree. Host package/keyring
state untouched.

WP-0b blast radius: throwaway bundle/rootfs/cgroup in `/tmp/opencode` and one
user-slice leaf; rollback deletes spike state and kills only its leaf.
Repo rollback removes report46/SPEC/decisions entries.

Readiness rollback: revert this docs diff only; no runtime/schema/inventory
state exists to undo.

WP-0a correction rollback: revert this docs diff only; committed review and
host/runtime/inventory state untouched (note: sanitization cannot rewrite
already-committed history).

Corrections are documentation-only; rollback the scoped correction diff without
altering the original review, unrelated sandbox-plan content or runtime/inventory
state.

Docs/design only; runtime, schema, lab state, and `ADR-006` remain unchanged
until owner approves WP-0 and adopts `ADR-031`. Keeping existing Docker paths
behind an internal `DomainBackend` seam preserves rollback of WP-2 later.

Research/docs only; registry/image/lab state untouched and the image remains
unqualified. An executed scan later needs its own approved slice (tool pin,
DB provenance, pull policy, severity gate) — not implied here.

Blast radius is one additive read-only CLI verb; existing commands unchanged.
Rollback removes the verb and its tests/docs.

Blast radius is one additive read-only export; existing admission/stop/CLI
behavior unchanged and no stored data changes. Rollback is removing the export.

Design only; no startup hook, CLI verb, scheduler, daemon/container lifecycle or
data migration. Existing explicit stop-only recovery remains the sole recovery
effect and is unchanged. A future implementation needs its own SPEC/test-first
package and lab qualification; rollback is discarding this design.

Research/docs only; registry state, images, workspace, containers and runtime
are untouched. No trust policy is adopted and the image remains unqualified for
untrusted runtime until a separately approved verification run succeeds.
Rollback is reverting the research docs.

External effect is limited to two public issues; they can be commented/closed
by maintainers or the posting account if wrong. No dependency, runtime, data,
workspace or phase effects. Local workaround direction stays stopped regardless
of upstream replies; no automatic re-pin, implementation or experiment follows
from publication alone.

Draft/research only. Upstream acceptance/backport/release or signatures are not
assumed; no dependency re-pin, spending, auth, lifecycle, provisioning, feature enable,
workspace/storage effect or current gate waiver. Preserve prior blocker and stop
local workaround direction. Commit/push/publication, implementation/upstream
submission and G2/phase/authority advancement require separate authorization.

Source-only audit can stop the local direction; no transport switch, dependency
upgrade, native helper/observer/proxy, supervision change, schema/migration or
contract activation follows. No effects on workspace/images/stopped containers/
runtime/history/failures. Upstream evidence direction is a separate owner choice;
no automatic commit/push/publication/experiment/spending/G2/phase authority.

Acquisition design may reject a candidate, never provision or enable it. Preserve
all runtime/workspace/images/stopped containers/history/failures. New dependency,
kernel helper/native binding/process supervisor, schema/migration or contract
activation requires separate owner scope. No commit/push/publication, upstream
submission, mode change, lifecycle, provider spending or G2/phase advancement.

Design-only; existing backend/data/images/containers/workspace and prior failures
untouched. Proposed evidence contract grants no effect or lifecycle capability.
No new upstream endpoint/proxy, mode activation, native observer, data migration,
phase/authority advancement or automatic commit/push/publication. Unsupported
evidence must stop the proposal, never trigger a workaround or permission expansion.

Documentation only; no feature enablement, build/install, restart, new daemon,
container lifecycle, workspace/storage reuse/migration/deletion, grants or spending.
Retain ADR-029 Proposed and current backend unchanged. Return candidate suitability
and next bounded owner decision, not automatic experiment approval. No push/commit,
publication or G2/reuse/reset/completion/phase advancement without authorization.

Documentation-only continuation, no adoption of platform ownership or embedded/
external topology, no daemon restart/change, install, migration, publication or
phase advancement. Preserve old runtime state/images/containers/workspace/history
and all prior evidence. Return an explicit actionable decision/blocker if source
cannot satisfy the contract; do not automatically create another observer/supervisor.

Design only: all existing runtimes, paths, images, stopped containers, workspace,
domain histories and failure evidence remain untouched. No shared-daemon takeover
or legacy-row backfill; any future topology needs separate owner provisioning,
capacity/storage/migration/rollback approval. Proposed ADR stays Proposed until
explicit disposition. No push/publication, implementation, G2/reuse/reset/phase
advancement; rollback is this task's documentation only.

Feasibility is documentation-only on the existing feature branch. Preserve prior
refusals and metadata-only success; no runtime/provider/dependency/config/storage
effects, push/publication or G2 advancement. If no supported witness is established,
record blocker and next owner decision, not a guessed diagnostic or architecture
change. Reversal is limited to this task's new documentation, never old evidence.

Exactly one approved API allowance; prior failures/evidence immutable. New private
collector closes only its own FDs/socket/timer; no signals to other processes,
workspace/container/runtime/permission changes or provider/SDK access. No push,
publication, G2/reuse/reset/quiescence/action completion or follow-on runtime dial.
New execution notes remain uncommitted pending owner request.

Association work changes documentation only; revert only this task's documented
edits if rejected. No runtime ownership/recovery change, automatic retry, commit,
push, publication, G2 closure, reuse/reset/quiescence or completion authority.

Documentation only. No runtime, workspace, container, evidence or permission
change; no push/publication/phase/G2 authority. Prior refusals and probes remain
immutable; research cannot close or reopen them.

Exactly one newly approved default-derived attempt; preserve all prior refusals and
runtime/workspace/evidence objects. No workers/shim/runc inspection, signal, mount,
container, SDK/provider, installation, permission changes, push/publication or G2/
reuse/reset authority. New notes remain uncommitted; stop on any new blocker.

One separately approved read-only discovery/locator attempt, no process traversal,
worker/shim/runc inspection, signal, install, permission change or lifecycle.
Close only collector-owned handles; preserve runtime/workspace objects and all
earlier evidence. Leave new documents uncommitted; no push/publication/phase/G2
closure. Configuration observations cannot grant completion, quiescence or reuse.

Document-only planning, preserving all runtime objects and evidence; no new
inspection allowance, retries, larger bounds, workers/shim/runc/native observer,
permissions, SDK/provider or G2 authority. No commit/push/publication for the new
plan unless separately requested. Rollback cannot remove prior failure evidence.

One separately approved read-only retry; close only collector-owned handles and
preserve all prior/new evidence, runtime files, images, stopped containers and
inventory/action/reset fences. No installs, downloads, native implementation,
SDK/provider, permission changes or lifecycle allowance. New evidence/report notes
uncommitted; no push, publication, phase advancement or G2 closure.

Read-only daemon/runtime identity metadata; close only collector-owned handles.
No downloads, archives reread for payloads, Go/telemetry, workers, root/cgroupfs/
mount access, native observer implementation or lifecycle. Preserve all artifacts,
runtime files, stopped domains, pending inventory/actions and reuse/reset fences.
New private0700/0600 evidence and document notes only; no privilege fallback,
SDK/provider activation, push/publication/commit or G2 closure.

At most the approved~94MiB compressed transfer and bounded private disk use; check
free space before writing. Raw archives remain nonexecutable0600 evidence, not an
installation/cache or runtime substitution. Close only collector-owned streams;
rollback needs no runtime action and never deletes prior evidence. No SDK/provider,
permissions, mounts/containers, signals, native allowance, push or G2 closure.
New report/governance notes remain uncommitted unless separately requested.

Document-only rollback, preserving prior records, private failures/evidence and
runtime data. No Docker/containerd sockets, process/proc/cgroup/worker inspection,
mount/container operations, binaries or environment/cache reads. No new SDK,
provider, permission, native allowance, commit/push/publication or G2 closure.
Pinned external scanner restoration if absent is tooling only, never a Loom
dependency or permission to download inspected Docker bundles.

No rollback runtime action: leave existing binaries, stopped domains, images,
workspace mounts and private evidence untouched. Close only collector-owned
connections/FDs; no signals to daemon/runtime or permission/package changes.
No fallback endpoint, source execution, build/install/download of packages,
provider/SDK, mount restoration, worker acquisition or new native allowance.
New report/governance notes stay uncommitted; no push, publication or phase closure.

Rollback is the observer probe and new notes only; preserve existing uncommitted
sender-blocker notes, failed fixtures/evidence and immutable runtime inventory.
Record starting diff under new0700 private key `observer-unix-stream-5fx3qz_8`.
Self-tests own endpoint lifetime; native CLI/stdin remains untouched. No provider,
container/mount/runtime effects, privilege fallback, commit/push or G2 approval.

Sender fixture has no authority over runtime objects; rollback closes/reaps only
the owned child and leaves evidence intact. No app/schema/probe/test/dependency/
CI change, mount/container/provider effects, push or phase advancement. Native
prerequisites and previously consumed lifecycle allowances remain unchanged.

Research/test-only change; rollback removes this slice's code/docs, never prior
evidence or inventory history. New evidence kept under fresh private durable lab
storage; own pipes close via test fixtures only. Borrowed descriptors are untouched
on success/failure. No mount/image/runtime action, native allowance, push or G2.

Rollback is document-only; preserve committed code/evidence. Ordinary primary-
source HTTP reads only, no package/source archive installation, daemon/mount
action, native worker handles, permission repair, source execution, push or G2
closure. Source reference failure stays explicit; no mainline or artifact swap.

Read-only selected daemon and source HTTP metadata only; no Docker RPC/dispatch,
image/mount action, package install, build, lifecycle or source execution. Preserve
all prior/new evidence. Missing/anti-bot/rate-limited source records remain blocked
without bypasses or current-main substitution; next owner remains build/distributor.

Provenance slice has no runtime effects beyond one read-only selected HTTP request
and local metadata reads. Close its socket, retain new sanitized evidence; no
daemon restart, mount/image action, process signal, cgroup write, permissions
repair, SDK/provider activation, push or phase advancement.

Synthetic module is research-only, not imported by application code. Rollback
removes only this new code/docs diff; preserve committed history and all private
lab evidence/containers unchanged. No native test or image/mount action authorized
or needed in this slice. No commit/push or phase closure inferred beyond the
already requested contract commit.

Design rollback is document-only. Preserve all committed/native/private evidence;
do not close/reopen prior handles, repeat lifecycles, alter runtime/test fixtures,
repair permissions or touch production/store/dependency/CI files. No push inferred.

2026-10-28: same approved image/mount restoration only. Preserve old evidence and
both prior stopped containers; never restart them. New lifecycle uses fresh state/
workspace and existing owned cleanup; retain its stopped container and uncertainty.
No additional lifecycle after this one, even on failure, without owner direction.

Acquisition rollback closes only observer-owned socket/FDs; preserve runtime/store/
schema/dependencies, lab evidence and historical reviews byte-for-byte. A blocked
prerequisite creates no container; no deployment, push, phase advancement, automatic
cleanup, permission or host/container state change. Retain the private probe/log.

Extend runner transport; add selected-backend supervisor/tests/owned access probe.
No migration, core authority rewrite, dependency or public CLI/facade change.
Lab effects are approved offline fixed-profile containers and narrow new directory
ACLs only. Keep created containers stopped and all synthetic state/evidence; no
automatic rm, broad cleanup, formatting or old-data ownership changes. On failure,
stop only proven-owned domains where possible, retain uncertain facts and block
reuse. Leave code uncommitted unless separately requested; no push/phase closure.
Continuation rollback is fixture/assertion-only; production supervisor/store/
profile/pins remain byte-identical to `20442be`. Retain dedicated input/workspace
evidence and stopped containers; temp files belong only to the container tmpfs.
PID continuation remains fixture/assertion-only over `d68d832`; no supervisor/
store/schema/profile changes. Ordinary child reaping is not independent runtime
quiescence qualification or permission to clear inventory fences/reuse state.
Descendant slice adds only fixture/physical assertions plus governance/contract
evidence over `b80b675`. Keep production code/profile/store/pins unchanged; rollback
is test-only. Preserve all stopped/created containers and old/new state/evidence.
Crash slice changes test driver/evaluation helper/assertions and documentation
only over `9f0849c`; production supervisor/store/schema/profile remain unchanged.
It documents the absence of automatic crash cleanup, not its implementation.
Approved implementation changes only responsible runner modules and their existing
tests/callers/docs. Rollback restores code, not inventory history; all domains stay
unknown/fenced until independent quiescence is qualified. No startup scheduler,
lease recovery, daemon change or automatic state repair. Preserve renamed synthetic
paths, private evidence and stopped/created containers; no broad cleanup.
Refusal continuation leaves every production module/profile/schema/dependency byte
identical to `5b67c49`; rollback is test/doc-only. Retain synthetic containers and
all fault/recovery inputs/results; no filesystem/data repair or deletion.
Lost-reply rollback is likewise test/doc-only against `0a37304`; preserve all
effects and evidence. Even confirmed stopped remains unknown/unqualified and all
reuse/reset/native-action fences survive; no production recovery code changes.

### 7. Definition of Done (DoD)

WP-0a DoD: report45 records probes, WP-0b/fallback/perf gates, and stop conditions; `bun run lint`, assert-based doc check, and `git diff --check` pass (typecheck/tests/drill/audit N/A; secret scan only if installed).

Decision-brief DoD: report56 complete with gate matrix + numbered owner
decisions; lint/validator/diff-check pass with exact results recorded.

WP-2b-10 DoD: targeted+CLI+full gates; checksum-verified gitleaks run
recorded verbatim; push + CI. Owner decisions (report60 option, linger
scope, R-009 fields) remain pending — not agent-decided.

WP-2b-9 DoD: red moved-leaf/controller-gone tests first; targeted+full
gates; pinned lab eval pass + Loom recovery-after-driver-kill lab pass
recorded; mount cleaned up.

WP-2b-8 DoD: red persistence/recovery tests first; targeted+full gates;
push + CI. Lab rerun remains blocker 1 (interactive mount).

WP-2b-7 DoD: red no-leaf test first; targeted+full gates; pinned lab eval
re-run pass recorded; mount cleaned up afterward.

WP-2b-6 DoD: red recreated-leaf test first; targeted+full gates; pinned lab
eval re-run pass recorded; mount cleaned up afterward.

WP-2b-5 DoD: eval requires both pin envs, admits only the pinned digest,
passes lint/typecheck; blocked-at-mount outcome recorded verbatim.

WP-1h DoD: report55 records script run, manifest comparison vs WP-1g and any
drift causes; lint/typecheck/full suite/diff-check exact results recorded.

WP-2b-4 DoD: red tests first; targeted+full gates green with exact counts;
lab eval wiring updated (pass-path still mount-blocked, recorded).

WP-1g DoD: report54 records stripped paths, manifest hash, rescan comparison
and driver trial; lint/validator/diff-check pass. App gates N/A.

WP-1f DoD: report53 records starting/minimized hashes, removed groups with
per-removal trial evidence, final A/B result and limits; lint/validator/
diff-check pass. App gates N/A (no repo code).

WP-2b-3 DoD: red tests first; targeted+full gates; lab eval outcome recorded
(pass or mount-blocked with exact error). No policy/status change.

WP-1e DoD: report51 records apt result, new manifest, before/after scan
counts with DB age, driver trial; lint/validator/diff-check pass. App gates
N/A (no repo code).

WP-1d DoD: report50 records tag→digest pin, blob hashes, rootfs manifest,
rescan inventory counts/findings and driver-trial result; lint/validator/
diff-check pass. App gates N/A (no repo code).

WP-1c DoD: report49 records scanner/DB pins, exact commands, exit codes and
full findings inventory (or explicit coverage limits); lint/validator/
diff-check pass. App gates N/A (no repo code).

WP-2b-2 DoD: red tests first; targeted + full portable gates; lab eval run
with explicit env recorded (or explicit blocker). Typecheck/lint/drill/audit
and diff-check exact results recorded.

WP-2b-1 DoD: red test first, then targeted runner-direct tests, lint,
typecheck, full suite vs baseline, drill, audit, diff-check; exact results
recorded. No lab/driver run implied.

WP-2a DoD: red tests first, then targeted domains tests, lint, typecheck,
full suite with coverage vs baseline, drill, `bun audit`, diff-check; exact
results recorded in execution record. No driver/lab run implied.

WP-1b DoD: report48 records profile provenance/hash/adaptation and trial
gate results or explicit blocker; lint/validator/diff-check pass.

WP-1a DoD: report47 records asset URLs/hashes, pinned fingerprint + GPG
status, rootfs inventory/hash, UID-65532 trial results or explicit blocker;
lint/validator/diff-check pass. App gates N/A; secret scan only if installed.

WP-0b DoD: report46 records per-gate pass/fail with exact timings/errors;
`bun run lint`, assert validator and `git diff --check` pass. Typecheck/app
tests/drill/audit N/A (no repo code); secret scan only if installed.

Readiness DoD: `bun run lint`, assert validator and `git diff --check` pass
with exact results recorded; typecheck/tests/drill/audit N/A (docs). Leave
uncommitted unless requested.

WP-0a correction DoD: `bun run lint`, updated assert validator and
`git diff --check` pass with exact results recorded; typecheck/tests/drill/
audit N/A (docs); secret scan only if installed. Leave fixes uncommitted.

Correction DoD: `bun run lint`, assert-based document/source checks and
`git diff --check`, followed by scoped secret scanning if an already installed
trusted scanner is available; otherwise record the limitation. Typecheck,
application tests/coverage and dependency audit N/A (docs/no dependency change).
Record exact results and leave corrected docs uncommitted unless separately
requested; the review commit is explicitly authorized.

Workaround-plan DoD: `report44` defines ordered WP-0–WP-2 packages, GPG-verified
artifact build, R-15 backend seam, fallback, and acceptance/rollback criteria;
`SPEC.md`, Proposed `ADR-031` in `decisions.md`, and observer pointer updated;
`bun run lint`, link/section/ADR checks, and `git diff --check` pass. No code
or physical qualification claimed; app typecheck/coverage/audit N/A (docs only).

Scan-research DoD: report43 binds digest→scanner/DB requirements from primary
docs or records blockers; SPEC/contract/decisions updated; diff-check/lint
pass. No scan executed; app gates N/A (research docs).

CLI-audit DoD: red CLI test first, then targeted cli/domains tests, lint,
typecheck, full test/drill/audit/diff-check with exact results recorded.

Audit-implementation DoD: red test first, then `bun test tests/domains.test.ts`,
`bun run lint`, `bun run check`, full `bun test`, `bun run drill`, `bun audit`,
`git diff --check` with exact results recorded. No CLI/live/native claim.

Reconciliation-design DoD: report42 traces current admission/stop-only/store/CLI
seams, states startup audit/fence/explicit-stop contract with refusal cases;
SPEC/decisions/observer pointer updated; `git diff --check` and lint pass. No
implementation claim; app tests/coverage/native gates N/A (design docs).

Signature-research DoD: report41 binds attestation→builder→workflow→signing
identity from primary sources or records each missing link; SPEC/contract row
updated; `git diff --check` and repo lint pass. No verification execution or
trust claim. App tests/coverage/dependency/native gates N/A (research docs).

Publication DoD: dedup re-check recorded; both issues created and read back
(number/URL/state); SPEC execution record + decisions entry updated; `git diff
--check` and `bun run lint` pass. App typecheck/tests/coverage/dependency/native
gates N/A (no code changes). No commit/push of this record without instruction.

Upstream-contract DoD: verified Gitleaks on four docs/private text, bounded-source/
search manifests and critical independent checks, local links/anchors/seven sections/
29 ADRs/Proposed status/canonical casing/private modes/protected tracked hashes;
`git diff --check`, full diff and final hashes. Explicitly record offline/rate-limit/
pagination/dedup gaps; app lint/typecheck/tests/coverage/dependency/native gates N/A.
No assertion that a new issue is novel or a draft is approved for external sharing.

Bun-audit DoD: verified Gitleaks on four documents/private text; source revision/
hash/bounds/load-bearing citation checks; links/anchors/seven sections/29 ADRs/
Proposed status/canonical casing, protected tracked hashes/private modes;
`git diff --check`, full diff review and final document hashes. Record limits and
scanner exceptions. App lint/typecheck/tests/coverage/dependency/native gates N/A
(source-only documents); no live/cancellation/FD-ownership conformance claim.

Acquisition-design DoD: hash-verified Gitleaks scans on four docs/private text;
validate source/revision/bounds/hash/citations and applicable local links/anchors,
seven active sections/29 ADRs/Proposed status/canonical casing/private modes and
all other tracked-file hashes; `git diff --check`, full diff review/final hashes.
Record blocked/partial reference lookups; never equate absence of one interface
with impossibility. App lint/typecheck/tests/coverage/dependency/native gates N/A.

Evidence-contract DoD: `git diff --check`; verified pinned Gitleaks on four changed
documents/private text; source/hash/citation checks, local links/anchors/seven active
sections/29 ADRs/Proposed status/canonical casing, unchanged tracked history/private
modes. Record exact exceptions/failures/results, review full diff and final hashes.
Application lint/typecheck/tests/coverage/dependency/native gates N/A (design only),
not qualification. No new executed physical or synthetic acceptance claim.

Embedded-assessment DoD: `git diff --check`; hash-verified Gitleaks8.30.1 on four
documents/private text; verify source manifests/bounds/critical citations, local
links/anchors, seven active sections/29 ADRs/canonical casing/Proposed status and
unchanged tracked code/config/history/review bytes/private modes. Review full diff,
retain command results/final hashes; app lint/typecheck/tests/coverage/dependency/
native gates N/A (source-only documentation), never qualification passes.

Topology-feasibility DoD: `git diff --check`; verified pinned Gitleaks8.30.1 over
four changed documents/private text; source bounds/hash/independent checks; local
links/anchors/seven active sections/29 unique ADRs/Proposed ADR-029/canonical casing;
protected code/report/probe/review hashes/private modes. Record exact commands and
limits, review full diff, retain final document hashes. Application/native/lint/
typecheck/tests/coverage/dependency gates N/A to documentation, not passes.

Ownership design DoD: `git diff --check`; pinned Gitleaks8.30.1 over four changed
documents/private text; verify source hashes/bounds, repository citations, local
links/anchors, seven active sections/29 unique ADRs/canonical casing and protected
reports/probe/review/code bytes. Review full diff; retain final document hashes and
exact check results. Application lint/typecheck/tests/coverage/dependency/native
gates N/A (design only), not passes. No automatic commit or follow-on execution.

Feasibility DoD: `git diff --check`; verified pinned Gitleaks8.30.1 over changed
documents and private text; local Markdown links/anchors, seven active sections,
unique ADRs/canonical spelling, source bounds/hashes/private modes and protected
report/probe/review hashes. Record exact commands/results and any unavailable gate.
Application lint/typecheck/tests/coverage/dependency audit N/A (no code/dependencies).
Review full diff, retain final document hashes; no automatic commit or live retry.

API slice DoD commands: isolated `python3 -I -B <evidence>/test.py` red then green,
isolated compile/helper tests, one `python3 -I -B <evidence>/check.py` with25-second
outer bound (or preflight blocker/zero requests), exact source/input/result hashes.
`git diff --check`; verified pinned Gitleaks over four changed docs/private text;
local links/anchors/seven sections/unique ADRs/canonical casing/protected evidence/
review identities/private modes. Record exact exit/stage/limitations, not just green
offline tests. No application/native/typecheck/coverage/dependency pass inferred.

Association-plan DoD: corrected prior-art invariants, pinned source-backed joins,
explicit unresolved facts, one bounded future approval proposal with prerequisites,
read/connection limits and refusal conditions (or a blocked handoff). Run
`git diff --check`, pinned `gitleaks stdin --no-banner --redact --log-level error`
for each changed document/private text, local-link/anchor and governance/hash/mode
assertions. Record results; app/typecheck/coverage/dependency gates N/A by scope.

Prior-art slice: exact-commit citations, parent spot-check of load-bearing claims,
explicit comparison table (spawn, track, cancel, orphan/restart, re-identify),
honest gaps, and one recommendation framed as a proposal. Pinned secret scans of
changed documents/private text, links/anchors/seven sections/unique ADRs/canonical
casing/protected identities and `git diff --check`.

Default-derived slice: retained intended red/green and full offline guard tests;
one live command with exact exit/result/limits and immutable source/input hashes.
Explicit missing-config uncertainty on both refusal and success. Pinned scanner
over four changed documents/private text; local links/anchors/seven sections/
unique ADRs/canonical casing/protected identities/private modes and whitespace.
App/native/coverage/drill/dependency gates N/A to this private diagnostic/docs slice.

Discovery slice: offline intended failing test then passing self-checks/isolated
compile and secret preflight; one live command with exact exit/stage/result and
sanitized evidence hashes. Pinned source assumptions, failures and authority
limits explicit. Final pinned scanner over changed documents/private text, local
links/anchors/seven sections/unique ADRs/canonical casing/protected hashes/modes
and `git diff --check`; app/native/coverage/audit N/A for this private diagnostic.

Locator slice: cited exact-revision plan, independent parent source review,
explicit smallest owner decision or honest no-safe-locator finding. Retain original
return/check hashes and private modes. Pinned secret scans of changed docs/private
text, links/anchors/seven sections/unique ADRs/canonical casing/protected sources/
review hash and `git diff --check`. No runtime/app/live pass; leave new notes
uncommitted and stop before any locator read pending explicit approval.

Retry slice: retained intended red, isolated compile/self-tests/secret preflight,
one live collector command with exact exit/result/source/input hashes; separate
prior64 failure from approved256 outcome. Pinned scanner for changed docs/private
text, links/anchors/seven sections/unique ADRs/canonical casing/protected sources/
review hash/private modes and `git diff --check`. Stop at any new blocker without
further inspection or retry; leave new report/governance changes uncommitted.

Daemon-child slice: isolated syntax/self-tests followed by one bounded zero-HTTP
diagnostic collector or explicit blocked result. Record exact identities/hashes/
namespace equality and lineage limits without upgrading to full chain proof.
Retain scripts/commands/exits/results; pinned Gitleaks on changed docs/private
text, links/anchors/seven sections/unique ADRs/canonical casing/protected sources/
review hash/private modes and `git diff --check`. Leave new changes uncommitted.

Archive slice: isolated compile/synthetic intended red, assert-based guarded-reader
self-tests, then exactly two bounded archive GETs or stop on first failure. Record
request/source/archive/member/snapshot hashes, sizes, commands/exits and limits.
Pinned secret scans cover changed docs/private text (not binary evidence); validate
links/anchors/governance/protected files/review hash/private modes and whitespace.
App/native/coverage/drill/audit gates N/A for this private verifier/document-only
slice. No native readiness, signed provenance or current-process claim follows.

Publisher continuation: primary-source report with exact URLs/status/date and
explicit trust/missing joins; parent independent claim review; private evidence
hashes/modes; pinned Gitleaks per changed report/governance documents and scoped
private artifacts; local links/anchors/seven sections/unique ADRs/protected review
hash/canonical casing and `git diff --check`. Report actual source limitations;
no app/native/release pass inferred and leave new changes uncommitted.

Provenance slice: isolated Python compile/self-test, one bounded diagnostic daemon
artifact collection and one whitelisted GET/version with exit/result manifests;
known-path runtime comparisons and offline build metadata, or explicit blockers.
Record exact private commands/source digests and sanitized facts, distinguish new
from historical evidence. Pinned Gitleaks on changed documents/private collector
artifacts; local links/anchors/seven sections/unique ADRs/protected identities and
`git diff --check`. No application/native test pass or runtime qualification implied.

Unix-stream slice: deterministic red; lint → strict TS check → Python compile
without pycache → expanded isolated self-tests → three native-disabled CLI/unread
stdin cases → copied FileSink success/withheld-EOF qualification → portable Bun
coverage → drill → audit → pinned secret/document/protected-file checks and
`git diff --check`. Exact no-env Bun commands below remain applicable. Compare
portable95.88% functions/91.73% lines; Python is measured separately, not by Bun.
Retain source/fixture hashes, commands/exits/logs; leave approved changes uncommitted.

Sender slice: `bun --no-env-file <private-fixture>/sender.ts` exits0
with both assert-based cases and bounded capture; separately compile the private
Python driver without pycache. Hash source/fixture and retain command/exits/logs;
run pinned secret scans, links/governance/protected-file assertions and
`git diff --check`. No new application behavior; Bun app/type/coverage/drill/audit
reruns N/A for the documentation/private-fixture-only delta, not new passes.

Red first; ordered final gates: `bun --no-env-file run lint` →
`bun --no-env-file run check` → Python compile without pycache →
`python3 -I -B research/pi/probes/p2-observer.py --self-test` → native-disabled CLI
assertions → `bun --no-env-file test --coverage` → `bun --no-env-file run drill` →
`bun --no-env-file audit` → scoped pinned secret/document/protected-file checks and
`git diff --check`. Compare portable coverage with recorded baseline; record Python
syntax/IO self-tests separately from Bun's lint/types/coverage. No Python static
typecheck/full worker coverage claimed. No native corpus run by this synthetic slice.

Current trace DoD: primary-source report and parent independent claim review;
Python assertions for local links/anchors/active sections/ADRs/protected identities;
pinned `gitleaks stdin --no-banner --redact --log-level error` per changed document;
`git diff --check`. Record actual results and source/build/kernel limitations;
no application or native qualification inferred. New changes remain uncommitted
unless separately requested; no phase advancement.

Current continuation DoD: private collector `--self-test` then daemon-only hash
comparison under a host deadline; exact-version official packaging report with
independent review. Python local-link/seven-section/ADR/protected-file assertions,
pinned `gitleaks stdin --no-banner --redact --log-level error` per task document/
private artifact, `git diff --check`. No source/byte hash alone is native identity,
quiescence, runtime qualification or G2 proof. No additional lifecycle authorized.

The first comparison finds different peer/package hashes. A second read-only
connection may inspect only the same hash-checked peer executable FD using the
existing verified Go tool's offline `version -m`; pass that read-only FD to the
metadata reader, never execute target bytes. Whitelist public module/version/VCS
fields and withhold raw flags/paths. Preserve the first script/hash/result before
this diagnostic extension. A metadata gap is not permission for another retry,
artifact download, credential/cache inspection or runtime change.

Current research DoD: record collector command/result and sanitized revision
matrix, primary-source report and independent review/limitations; Python document/
protected-file assertions, pinned `gitleaks stdin --no-banner --redact --log-level
error` per changed document, `git diff --check`. Exact successful research/source
lookups never substitute for native identity/FD-lifetime or G2 qualification.

Synthetic red first, then ordered final checks: `bun run lint` → `bun run check` →
Python syntax compilation via `compile(..., 'exec')` without pycache →
`python3 -I -B research/pi/probes/p2-observer.py --self-test` → explicit native-
disabled CLI checks → `bun test --coverage` (portable only) → `bun run drill` →
`bun audit` → pinned scoped Gitleaks/document/protected-file checks and
`git diff --check`. Python style/source review and syntax/self-tests are separate
from Bun lint/typechecking; no Python static typechecker is installed/claimed.
Native full corpus and worker OS coverage are N/A by synthetic scope and remain
qualification blockers, not skipped passes. Retain command/exit logs durably.

Current design DoD: inspect full document diff; Python assertions for local
Markdown links/anchors, seven active sections/unique ADRs and protected-file
identity; pinned `gitleaks stdin --no-banner --redact --log-level error` per changed
document; `git diff --check`. Record actual results below. Future observer commands
are proposed only and cannot satisfy this slice's or any later code/physical gates.

For the reconstructed revision run, in order: private sender red → corrected
sender/Python self-checks → strict harness typecheck matching repository options →
`python3 -I -B <new-private-root>/peer.py` → with explicit selected lab paths and
fresh0700 state/TMPDIR, `bun run <new-private-root>/lifecycle.ts` once → exact-ID
ownership-checked stopped-state GET → scoped document/secret/protected-file checks.
Retain actual commands/exits/hashes and logs durably. Document-only repository
changes require no new full application/physical corpus, coverage or package audit;
native acquisition itself must still be recorded honestly as failed/blocked if so.

Current prerequisite DoD: `python3 <private-probe> --self-test` then
`python3 <private-probe>` under the host10-second tool timeout. Record each exit and
safe categorical facts, retaining any blocked gate as blocked rather than pass.
Validate local Markdown links/seven active sections/protected files with Python
assertions; pinned `gitleaks stdin --no-banner --redact --log-level error` on changed
documents; `git diff --check`. If blocked, report next owner and do not implement
speculative polling or claim application/physical qualification.

**One-lifecycle acquisition command:** after the daemon prerequisite passes, run
`bun run /tmp/opencode/loom-observer-prerequisite-TPvFnrtG/lifecycle.ts` with fresh
private `LOOM_LAB_STATE`/`TMPDIR` and the selected existing endpoint/mount/image.
The private harness loads a byte-sliced snapshot of the existing `prepare` and
heartbeat helpers (asserting exact boundaries, no test registrations), passes the
existing descendant worker explicitly and calls existing `runSyntheticDomain`.
After positive heartbeat and durable ID, fresh backend image/`assertDomainOwner`
checks precede passing one strict ID/PID envelope to the private Python access
probe. No daemon-wide listing/host PID scan. Candidate proc namespace access is
only a prerequisite, not yet a trusted worker identity or a cleanup observation.
On access failure stop acquisition; await existing launcher's owned cleanup even
when probe/assertions fail, with explicit owned-stop recovery if launch fails.
Assert pending action/budget1/unresolved successor/reset fences and retain result.
The observer does not signal anything, and the one lifecycle is not repeated.
No persistent observer code or mandatory application gates are claimed when this
temporary native acquisition experiment is blocked before integration.

Fresh baseline and deterministic reds first. Ordered final gates: `bun run lint`
→ `bun run check` → `bun test --coverage` → with explicit approved lab paths and
`LOOM_LAB_STATE`, `bun test --coverage tests ./tests/evals/runner-preflight.ts
./tests/evals/runner-domain.ts` using fresh private native state/TMPDIR → focused
launcher corpus three times → initially empty `/tmp` portable/read-only preflight
coverage under Bubblewrap → `bun run drill` → `bun audit` → verified
scoped Gitleaks/document/protected-file/DDL/historical checks and `git diff --check`.
Compare both coverage baselines, preserving all mandatory tests. Record every
unavailable/failing check, actual effect/ACL command, retained evidence and limits.
No synthetic/native mock counts as actual container/access/cleanup proof.
For tmpfs continuation, run the focused actual-access red first, then use the same
ordered commands below with fresh roots. Compare against the continuation baseline
and keep all existing assertions. Finish scoped secret/document/protected-file
checks and record the added temp-write effects; no further commit implied.
PID continuation uses the same focused actual-access red/green then full ordered
split-gate commands, with fresh private roots and the above baseline. Preserve all
existing tests/coverage; record bounded child effects and native labeled-container
snapshot. This instruction does not authorize committing the subsequent slice.
For this PID continuation, additionally run `bun test ./tests/evals/runner-domain.ts
-t 'actual nonroot access probe'` three times immediately after native full coverage
to exercise instrumentation-free saturation/reaping repeatedly.
For descendant continuation, focused red/green is `bun test ./tests/evals/runner-domain.ts
-t 'detached descendant'`. Run it three times after the native full corpus in
addition to the declared ordered split gates; PID/transport regressions remain
in full coverage. Record initial heartbeat growth and bounded post-stop samples,
fresh roots/coverage delta, security checks and labeled-container snapshot.
For crash continuation, red/green is `bun test ./tests/evals/runner-domain.ts
-t 'supervisor crash'`; repeat that command three times after full native coverage
then continue existing transport/empty-/tmp/drill/audit/security gates. Compare
217-test baseline and unchanged production coverage; record all retained effects
and exact private command/exit evidence. No subsequent commit/push inferred.
For approved recovery implementation use the existing exact ordered split-gate
commands with fresh private roots, comparing against218 native baseline. Add three
`bun test ./tests/evals/runner-domain.ts -t 'explicit stop-only recovery|supervisor crash'`
repetitions after native full coverage. Unit/backend/authority reds first; restart
lint→strict check→portable/native coverage after corrections, then focused launcher
three times→empty-/tmp portable/preflight→drill→audit→pinned secrets/docs/protected
DDL/history/whitespace checks and native labeled snapshot. Record all limitations;
no code commit/push or G2 closure inferred from approval.
For active-refusal continuation run the current actual recovery test red/green,
then the same exact ordered split gates with fresh private roots and three
`'explicit stop-only recovery|supervisor crash'` repetitions. Compare221-test
baseline and unchanged production coverage; record refused-call POST counts,
continued heartbeat, final labeled state and all scoped security/doc checks.
For lost reply use the same focused `'supervisor crash'` red/green followed by the
same exact ordered split gates/recovery repetitions with fresh roots; compare the
221-test/3,528-assertion baseline and unchanged production coverage. Record actual
stop POST versus lost acknowledgement distinctly. No further commit/push inferred.

**Owner-approved split gate (2026-10-26):** owner explicitly approved replacing
the combined Bubblewrap physical-domain gate after reviewing its lost UID mapping
and the reduced claim. Keep the historical failed run below; it did not pass.
Native physical tests preserve host IDs and use fresh private state/TMPDIR, not
an isolated controller filesystem or literal empty host `/tmp`. No runtime identity
check is weakened. This test-strategy approval is not G2/production approval.
Exact commands, in order (fresh roots created only for this invocation):

```bash
export LOOM_LAB_ENDPOINT="unix:///run/user/$UID/docker.sock"
export LOOM_LAB_MOUNT="/run/media/$USER/loom-workspace"
export LOOM_LAB_IMAGE="$HOME/.local/share/loom-lab/workspace-2g.img"
export LOOM_LAB_STATE="$(mktemp -d "$HOME/.local/share/loom-lab/gate-XXXXXX")"
export TMPDIR="$(mktemp -d /tmp/opencode/loom-gate-XXXXXX)"
bun run lint
bun run check
bun test --coverage
bun test --coverage tests ./tests/evals/runner-preflight.ts ./tests/evals/runner-domain.ts
bun test tests/runner-launch.test.ts tests/runner.test.ts
bun test tests/runner-launch.test.ts tests/runner.test.ts
bun test tests/runner-launch.test.ts tests/runner.test.ts
env -u TMPDIR bwrap --ro-bind / / --bind "$LOOM_LAB_MOUNT" "$LOOM_LAB_MOUNT" --tmpfs /tmp --dev-bind /dev /dev --proc /proc bun test --coverage tests ./tests/evals/runner-preflight.ts
bun run drill
bun audit
```

Verify both fresh roots are operator-owned mode0700, canonical and initially empty
before starting; retain state and failed evidence. Then pinned scoped Gitleaks,
document/protected-file/history/DDL checks, labeled native container-state snapshot
and `git diff --check`. No mount/image/old evidence mutation or broad cleanup.

#### Bootstrap verification record — 2026-10-26 (closure blocked)

Latest ordered lint37 files/strict typecheck passed. Portable coverage passed199
tests/2,943 assertions,96.40% functions/91.76% lines; this excludes actual launch
execution and is not the physical-phase coverage pass. Mandatory native full+lab
coverage passed216 tests/3,276 assertions,100% functions/98.61% lines against
100%/98.48% baseline; launcher100%/99.38%, with only defensive non101-upgrade
handling uncovered. Existing core module coverage is unchanged. Focused
`bun test tests/runner-launch.test.ts tests/runner.test.ts` passed14 tests/131
assertions three times. Bubblewrap initially-empty `/tmp` portable+read-only
preflight coverage passed200 tests/2,964 assertions,97.16%/93.76%.

**Required combined namespace gate FAILED, not waived:** `bwrap --ro-bind / /
--bind "$LOOM_LAB_MOUNT" "$LOOM_LAB_MOUNT" --bind "$LOOM_LAB_STATE"
"$LOOM_LAB_STATE" --tmpfs /tmp --dev-bind /dev /dev --proc /proc bun test
--coverage tests ./tests/evals/runner-preflight.ts ./tests/evals/runner-domain.ts`
exited1:200 pass/16 fail/2,980 assertions. Bubblewrap maps only controller1000;
the rootless daemon subordinate mapping reads `1 4294967295 65536` instead of
native `1 100000 65536`. Actual-domain setup correctly refuses the mismatched
identity before ACL provisioning or dispatch. Raw failure evidence is retained
privately outside the repository. Linux user_namespaces(7) documents reader-relative
maps/unmapped IDs; this is confirmed namespace semantics, not a new upstream bug.
No identity relaxation, privileged/helper fallback or dependency installation.

Native-host fresh private evidence-root/TMPDIR execution may provide supporting
evidence only; it cannot replace the failed isolation gate without reviewed
test-strategy disposition. Implementing developer owns remaining checks/evidence;
owner disposition is required before replacing this required gate. No phase
closure, commit, independent approval or G2 qualification follows from smoke tests.

Remaining local checks completed without changing application/test code:
`bun run drill` exit0 (`automated-fixture-only`, `verifiedTaskCompletion:false`);
`bun audit` exit0,14 packages/no reported vulnerabilities, no auto-fix. Verified
Gitleaks8.30.1 release/checksums SHA256 and executable byte-match against its
archive; all11 changed/new task files pass redacted stdin scans. Document check
passes31 local links/anchors across the three changed documents, seven active
sections, unique ADRs and canonical casing. Protected store (including all v1–v6
DDL), protocol, exports, dependency/lock files, CI and roadmap are unchanged.
Historical T-07 review SHA256 remains
`ceca07bed47c1e39bb80b01c064a508387acbbd713517bf7ca36d54a92d532fa`.
`git diff --check` passes. Full application diff inspected; no new dependency,
schema, public export/CLI, provider or completion behavior introduced.

Read-only native `GET /v1.56/containers/json?all=true&filters=...` restricted to
label `loom.domain` found132 retained containers:87 exited,45 created,0 running.
This is a labeled daemon snapshot, not proof about unlabeled processes/descendants
or independent cleanup. No container/files/image/mount/evidence deletion or
permission repair performed. Private lab DB/input/fault evidence remains under
the approved lab evidence root and run directories on the capped workspace.

Fresh native-host TMPDIR/evidence-root support run was not performed: it cannot
resolve the required namespace blocker and is not an approved replacement.
Image security scan, actual over-limit/escaped-descendant and supervisor-crash/
daemon-loss reconciliation proof, remote CI and independent human review remain
unqualified. Bootstrap diff remains uncommitted on `feat/p2-isolated-runner` over
`3ed86ee`; no push, production effect, SDK install or G2 advancement. Next owner
action: disposition a UID-preserving replacement for the failed namespace gate
before affected verification closure; do not weaken runtime identity assertions.

**Commit authorization:** owner subsequently requested “commit”. Commit this
bootstrap/evidence slice with the failed required namespace gate explicitly open;
the earlier uncommitted status describes the pre-authorization artifact. Commit
does not waive that gate, establish release readiness, authorize push or close G2.

#### Post-commit namespace investigation — 2026-10-26

Owner requested continuation after bootstrap commit `8befd5a`; clean branch
confirmed. Read-only investigation only, no application/test or phase change.
Minimal deterministic probe reads the current rootless child PID from its selected
runtime file and compares native `/proc/<pid>/uid_map` against the same read under
`bwrap --ro-bind / / --proc /proc cat /proc/<pid>/uid_map`: native subordinate row
`1 100000 65536`, Bubblewrap `1 4294967295 65536`; assertion fails as intended.

Installed Bubblewrap0.13.1 is non-setuid and has no file capabilities. Matching
upstream tag source `bubblewrap.c` lines2971–2973 automatically enables a user
namespace for nonroot callers without `--userns`; lines3099–3105 attempt `setns`
for an explicit namespace. A temporary read-only host namespace FD passed through
`bwrap --userns <fd> --ro-bind / / --proc /proc cat /proc/self/uid_map` exits1:
joining the specified user namespace failed. `unshare --mount -- true` exits1,
Operation not permitted. No daemon namespace entry, root execution, UID/GID map
write, helper install, service/daemon change or container dispatch attempted.
Upstream source: https://github.com/containers/bubblewrap/blob/v0.13.1/bubblewrap.c.
Targeted upstream issue search returned no results; deduplication is incomplete,
and these documented privilege semantics are not asserted to be an upstream bug.

**Proposed disposition, NOT approved:** retain the passing portable/read-only
preflight empty-/tmp check; pair it with the full physical corpus on the native
host using fresh private state/TMPDIR. This preserves physical UID/access checks
but does not prove controller filesystem isolation or literal empty host `/tmp`.
Adoption requires explicit owner approval of that reduced verification claim and
updated exact DoD commands before execution as a replacement. Otherwise keep the
combined namespace gate blocked pending an approved UID-preserving lab setup.
No supporting physical rerun is needed to establish the namespace limitation.

**Disposition:** owner subsequently replied “Approved” to the split replacement
gate and its explicit missing controller-isolation claim. The DoD above supersedes
the proposed/unapproved status for future verification only; historical failures
and the reduced evidence scope remain recorded. Execute the revised checks before
claiming this bootstrap's local verification gate is satisfied.

#### Approved split-gate execution — 2026-10-26 (local verification passed)

Executed the revised DoD against unchanged bootstrap code at `8befd5a`, with only
SPEC/ADR/contract documentation modified. Fresh state root key `gate-8rr2dzn7`
under the existing private lab parent and TMPDIR key `loom-gate-a8yt0phe` under
`/tmp/opencode` were canonical, operator-owned0700 and empty before the run.
Private step logs and a command/exit manifest remain in that TMPDIR; durable
synthetic input/SQLite/fault evidence remains in the state root. No old evidence
or existing image/mount was deleted, reformatted or re-permissioned.

All execution commands exited0, in declared order:

- `bun run lint`:37 files, no fixes; `bun run check`: strict typecheck pass.
- `bun test --coverage`:199 tests/2,943 assertions,96.40% functions/91.76% lines.
  Portable aggregate is unchanged, not a physical execution coverage claim.
- Native full+preflight+domain coverage with fresh state/TMPDIR:216 tests/3,276
  assertions,100% functions/98.61% lines; launcher100%/99.38%. Matches the last
  native run and exceeds pre-bootstrap aggregate100%/98.48%; existing module
  coverage unchanged. Defensive non101-upgrade handling remains uncovered.
- Focused launcher/transport corpus:14 tests/131 assertions on each of three runs.
- Bubblewrap portable/read-only preflight with initially-empty `/tmp`:200 tests/
  2,964 assertions,97.16% functions/93.76% lines. No actual-domain test runs inside
  this controller-only user namespace; physical checks run natively above.
- `bun run drill`: automated synthetic fixture only, task completion false.
- `bun audit`:14 packages, no reported vulnerabilities; no auto-fix/upgrade.

Final scoped security/document checks pass: pinned Gitleaks8.30.1 archive and
checksums SHA256 plus executable byte-match verified; all11 bootstrap task files
scanned at current bytes. Three changed documents pass31 local links/anchors,
seven active sections, unique ADR/canonical casing and `git diff --check`.
Code/tests, store/all DDL, protocol/exports, dependencies/lock, CI, roadmap and
historical T-07 review identity are unchanged from the committed bootstrap.

Post-run read-only `loom.domain`-label-filtered daemon snapshot:160 retained
containers,105 exited/55 created/0 running. The additional28 synthetic containers
and their new run directories/evidence are retained. This is not independent
descendant quiescence; all inventory cleanup uncertainty/reuse fences stay intact.

Owner-approved replacement resolves the bootstrap test-strategy blocker only.
Historical combined namespace failure remains failed evidence. No controller
filesystem-isolation/literal empty host `/tmp`, image vulnerability, over-limit,
escaped-descendant, crash/reconciliation, remote CI or human-review qualification
is claimed. G2 remains open; no SDK/provider, production, push, phase advancement
or new commit authorized by this test-strategy approval.

**Subsequent owner instruction:** “commit and continue” explicitly authorizes
committing the split-gate disposition/evidence documentation. Continue bounded
offline P2 work only; no push, G2 closure or additional production authority.

#### Bounded tmpfs continuation evidence — 2026-10-26

Split-gate documentation committed as `20442be`; subsequent changes are the
access fixture, its existing physical assertion and governance/contract docs only.
Acceptance red: focused actual access command failed on missing `tmpfs` facts
with the original worker, not setup/import. After the fixture change, focused
actual access passes1 test/8 assertions: both roots accept64 MiB then ENOSPC;
candidate SHA256 matches and action remains pending/inventory unresolved.

Fresh ordered DoD run uses private initially-empty0700 state key `gate-wbw0js50`
and log/TMPDIR key `loom-gate-pa0qhgu0`; command/exit manifest retained privately.
Lint37 files and strict typecheck exit0. Portable199 tests/2,943 assertions,
96.40% functions/91.76% lines; native216 tests/3,277 assertions,100%/98.61%,
launcher100%/99.38%; unchanged coverage against `20442be` across existing modules.
Focused14 tests/131 assertions pass three times; empty-/tmp portable/read-only
preflight200 tests/2,964 assertions,97.16%/93.76%. Drill remains automated synthetic
with task completion false; audit14 packages/no reported vulnerabilities. All
execution commands exit0; no test skipped, profile or supervisor logic changed.

Effects: red/green plus full native run add30 retained synthetic containers.
Labeled read-only snapshot190 total,125 exited/65 created/0 running. Successful
probe runs write128 MiB total to container-only tmpfs, never fill the persistent
workspace; bounded candidate/evidence remains there normally. Keep all prior
state/files/containers and scoped new-directory ACLs; no cleanup/reuse assertion.
Memory/CPU/PID/persistent-disk enforcement, independent descendant cleanup,
supervisor-crash/daemon-loss reconciliation, image security, remote CI/human review
and G2 remain open. New test/fixture slice is uncommitted; no push/SDK/provider or
production effect enabled.

Final five-file pinned Gitleaks8.30.1 scan passes after archive/checksum/executable
identity verification. Document checks pass31 local links/anchors, seven active
sections, unique ADRs/canonical casing and `git diff --check`. Production source,
store/all DDL/profile, dependencies/lock/CI/roadmap and historical review hash are
unchanged. Full task diff inspected; no unintended logging, cleanup or exports.

**Subsequent owner instruction:** “commit and continue” authorizes committing
the verified bounded tmpfs fixture/assertion/evidence slice, then continuing
offline P2 qualification. No push, G2 closure or production/provider authority.

#### Bounded PID-cap continuation evidence — 2026-10-26

Tmpfs slice committed as `d68d832`; production code/profile remain unchanged.
Focused actual-access red first reproduced absent PID facts. Initial new fixture
then exposed failure at saturation before deferred child-exit waiting completed:
protocol/unresolved-cleanup, with only synthetic stage diagnostics retained in
new private evidence. Capturing each child's exit promise at spawn instead of
first accessing it after saturation resolves the tested trajectory without
arbitrary waits or extra task headroom. Exact Bun internal cause remains a
hypothesis; matching source URLs returned404 and issue search had no result
(incomplete upstream deduplication). No new upstream bug is asserted. All tagged
debug instrumentation removed from task code; failed evidence remains preserved.

Three instrumentation-free focused physical repetitions passed before final
gates. Ordered final run uses canonical initially-empty0700 state key
`gate-4y69hyyn` and log/TMPDIR key `loom-gate-h_8hgsh3`, with private command/exit
manifest retained. All13 execution commands exit0: lint37 files; strict check;
portable199 tests/2,943 assertions at96.40%/91.76%; native216 tests/3,279 assertions
at100%/98.61%, launcher100%/99.38%; three additional actual-access repetitions
1 test/10 assertions each; three focused launcher/transport runs14/131 each;
empty-/tmp portable/preflight200/2,964 at97.16%/93.76%; automated synthetic drill
with task completion false; audit14 packages/no reported vulnerabilities.
Coverage across existing modules is unchanged against `d68d832`. Candidate hash,
actual tmpfs ENOSPC, nonroot/access/cgroup facts, pending action and unresolved
inventory all remain asserted; no skipped tests or relaxed PID/config guards.

Native labeled snapshot229 containers,154 exited/75 created/0 running:39 new
synthetic containers since the prior190-container snapshot, all retained. Probe
spawns at most256 sleeping children per run; on success observed EAGAIN and
increased own max-event counter, killed recorded handles and awaited exits before
candidate output. This is not independent domain quiescence or a general runtime
exhaustion-resilience guarantee. Preserve prior failed/created/exited state and
new workspace/input/DB evidence; no image/mount/old data deletion or permission
repair. CPU/memory/persistent-disk enforcement, escaped descendants/crash recovery,
image security/remote CI/human review and G2 remain open. Subsequent five-file
fixture/assertion/governance slice stays uncommitted; no push/SDK/provider effects.

Final security/document/protected-file checks exit0: pinned scanner archive and
checksums hashes/executable byte-match verified, five task files pass Gitleaks;
31 local links/anchors, seven active sections, unique ADR/canonical casing and
`git diff --check` pass. Production source/store/all DDL/profile/dependencies/CI/
roadmap and prior review identity unchanged; full task diff inspected and debug
markers absent from fixture/test code. No new logs/exports or safety-test removal.

**Subsequent owner instruction:** “commit and continue” authorizes committing
the verified bounded PID-cap fixture/assertion/evidence slice and continuing
offline P2 qualification only. No push, G2 closure or production/provider authority.

#### Detached-descendant continuation evidence — 2026-10-26

PID-cap slice committed as `b80b675`. New fixture/physical assertion changes only;
production supervisor, protocol, profile, store and dependencies unchanged.
Acceptance red with the inert same-path fixture executed the actual domain and
failed on absent advancing heartbeat (1 test/3 assertions), not an import/setup
error. Implemented fixture green first passed20 assertions, then strengthened
with actual child-handle SIGTERM delivery/`T.` evidence to21 assertions. Real
child PID/group/session identity binds detached behavior, and child readiness is
published only after its marker handler is registered. No raw diagnostic capture,
host PID guessing, weakened timeout/config checks or quiescence record introduced.

Fresh final state key `gate-piz5rt0w` and log/TMPDIR key `loom-gate-ve13019k`
were canonical/private0700 and initially empty. Private command/exit manifest and
step logs retained. All13 execution commands exited0: lint38 files, strict check;
portable199 tests/2,943 assertions at96.40% functions/91.76% lines; native217
tests/3,300 assertions at100%/98.60%, launcher100%/99.38%; descendant1 test/21
assertions three further runs; launcher/transport14/131 three runs; empty-/tmp
portable/read-only preflight200/2,964 at97.16%/93.76%; automated synthetic drill
with task completion false;14-package audit/no reported vulnerabilities.

Coverage comparison is scoped, not an aggregate non-regression claim: native
aggregate lines98.60% versus98.61% baseline, functions unchanged100%. Production
module coverage is byte-for-byte unchanged in the reports; the new physical-test
observer adds two uncovered harness lines: unexpected non-ENOENT filesystem error
rethrow and no-growth timeout return (the latter exercised by the acceptance red,
not the final green run). No runtime/safety coverage removed or guards weakened.
Do not manufacture error injection or exclude the test file just to raise its
test-harness aggregate. Unexpected host-filesystem error injection is not claimed.

Read-only labeled snapshot264 containers,179 exited/85 created/0 running:35 new
synthetic containers since229, all preserved along with new private DB/input/run
evidence and bounded `descendant-result.json` host observations. Successful cases
show initial heartbeat growth, delivered SIGTERM followed by more work, forced
daemon stop and five unchanged100ms samples. That supports this actor only, not
general absence of writers, independent domain quiescence, successor reuse or
task completion. Parent blocking IPC still requires supervision; crash/daemon-loss
reconciliation, CPU/memory/persistent-disk enforcement, image security, remote CI,
human review and G2 remain open. This five-file continuation remains uncommitted;
no push, SDK/provider/production effects or history-engine work started.

Final pinned Gitleaks8.30.1 checks pass all five task files after release archive/
checksums/executable identity verification. Document validation passes31 local
links/anchors, seven active sections, unique ADRs/canonical casing and whitespace.
Production/store/all DDL/profile/access fixture/dependencies/CI/roadmap and prior
review identity remain unchanged; full fixture/assertion/governance diff inspected.
No accidental logs, temporary debug code, exports or test exclusions introduced.

**Subsequent owner instruction:** “commit and continue” authorizes committing
the verified detached-descendant fixture/assertion/evidence slice, then bounded
offline P2 continuation. No push, G2 closure or new production/provider authority.

#### Supervisor-crash continuation evidence — 2026-10-26

Detached-stop slice committed as `9f0849c`. Test-only native driver, shared bounded
heartbeat observer and actual crash/reopen/owned-stop assertions added; production
runtime/store/profile and prior actor fixtures unchanged. Acceptance red ran an
inert driver and failed on absent live heartbeat (1 test/3 assertions), not an
import/setup failure. Real driver green passes1 test/19 assertions: controller
exit137, durable started/container identity after reopen, pending action/budget1,
rejected successor, continued actor writes/running daemon state after crash, then
owned stop and five unchanged100ms host samples without clearing uncertainty.

Fresh final state key `gate-zu04w91z` and log/TMPDIR key `loom-gate-jgol4zfi` were
canonical/private0700 and initially empty; private command/exit manifest and all
step logs retained. All13 execution commands exit0: lint39 files; strict check;
portable199 tests/2,943 assertions,96.40% functions/91.76% lines; native218 tests/
3,319 assertions,100%/98.59%, launcher100%/99.38%; crash1/19 three further runs;
launcher/transport14/131 three runs; empty-/tmp portable/read-only preflight200/
2,964 at97.16%/93.76%; automated synthetic drill/task completion false; audit14
packages/no reported vulnerabilities. No test skipped or safety guard relaxed.

Coverage comparison: production-module coverage unchanged against `9f0849c`;
native aggregate98.59% versus98.60%, functions100% unchanged. Added observer/
cleanup harness error/missing-identity/unresolved branches are not all exercised
in the final success run; initial red exercised no-heartbeat/no-domain handling.
This is not an aggregate non-regression or complete harness-fault coverage claim.
No coverage exclusion or removed defensive check hides the difference.

Labeled daemon snapshot298 containers,203 exited/95 created/0 running,34 new
synthetic containers since264. Five owned controller handles were SIGKILLed and
awaited across initial green/full/repeats; inert red driver exited without launch.
All container/input/workspace/SQLite/private crash-result evidence retained; no
daemon restart, image/mount/old data deletion or permission repair. Existing and
new unknown inventory/action fences remain in place; no replacement dispatched.

**Confirmed operational limitation:** controller crash can leave this worker
running. The successful test-owned stop is explicit independent cleanup, not a
production reconciliation implementation or supported automatic recovery. Crash
windows before ID persistence, daemon loss, arbitrary descendant quiescence,
CPU/memory/persistent-disk enforcement, image security, remote CI/human review
and G2 remain open. Current five-file continuation stays uncommitted; no push,
SDK/provider/production authority or separate history-engine work enabled.

Final five-file Gitleaks8.30.1 scan passes after pinned archive/checksums/executable
verification. Document checks pass31 local links/anchors, seven active sections,
unique ADRs/canonical casing and `git diff --check`. Production source/store/all
DDL/profile/prior actor fixtures/dependencies/CI/roadmap and historical review
identity unchanged. Full task diff inspected: bounded synthetic envelope/results,
ignored driver stdio, no accidental raw logging/exports or safety-test exclusions.

**Subsequent owner instruction:** “commit and continue” authorizes committing
the verified supervisor-crash fixture/assertion/evidence slice and investigating
the next bounded offline P2 recovery seam. No push, G2 closure, automatic cleanup
authority or production/provider effects inferred from the evidence commit.

#### Next recovery seam proposal — approval pending

Crash/reopen slice committed as `e112478`; clean branch confirmed before this
read-only design continuation. Existing `preflightDomain` combines worker/path/
workspace launch prerequisites with endpoint/engine/image checks. Requiring that
whole launch check to stop an admitted owned domain would block cleanup when old
launch files or mounts are unavailable. `recordDomainObservation` already permits
trusted late facts after kill/lease loss; it does not itself authorize a Docker
dispatch. Research `research/pi/16-p0-crash-recovery.md` distinguishes controller
death, identity-bound cleanup and qualified reuse; its old Bubblewrap/pidfd probes
do not certify this Docker implementation. No dependency or runtime change follows.

**Proposed material contract, not implemented:** explicit trusted-supervisor
`authority.kind=root` stop-only recovery under the existing nonroot operator UID
(never Linux UID0/sudo). Permit cleanup after kill/lease loss without another
budget draw. Accept only a validated unresolved domain with durable native ID;
unbound/foreign/corrupt/unsupported identities stay unresolved with no adoption
or name-based search/start. Independently validate selected Unix backend, pinned
image and exact native ID/name/labels/image before stop, even if old worker files/
workspace mounts are missing. Stop/inspect then record unknown only; pending
action and all workspace/reset/reuse fences remain. No create/start/replay, delete,
lease revival, quiescence/completion or daemon/startup automation/CLI promotion.

Proposed implementation locality: split reusable backend/image validation from
launch-only filesystem checks in `src/runner.ts`; share independently owned stop
implementation in `src/runner-launch.ts` across normal cleanup and explicit
recovery. Replace crash-test manual cleanup with that same narrow module interface,
not a second supervisor or separate journal. No schema/dependency/public index
export needed. Existing launch validation and failure classifications must remain.
Before code, obtain owner disposition and update all seven active sections with
the exact interface, root/late-cleanup security rule, negative/race test matrix and
fresh ordered split-gate DoD. Baseline218 native tests/3,319 assertions,100%/
98.59%; portable199/2,943,96.40%/91.76%; no fresh application runs for this docs-
only proposal. Required reds include delegated/revoked-grant authority, absent durable ID,
foreign identity, backend loss, missing launch paths, kill/lease loss, ignored
inventory writes and no create/start/budget/reuse side effects.

Until approved, retain the existing tested manual-cleanup limitation and G2 open;
no recovery implementation, new container/effect, install, push or commit performed
by this proposal. Owner decides whether to grant this narrowly scoped cleanup
dispatch authority; it is not implied by permission to append observations.

**Owner disposition:** approved the explicit stop-only recovery contract. The
pending/proposed text above records the pre-approval design, not current refusal.
No automatic cleanup service or CLI/public-index interface authorized.

Proposal-only checks pass: verified pinned Gitleaks8.30.1 scans on the two changed
governance documents;29 local links/anchors, seven active sections, unique ADRs/
canonical casing and `git diff --check`. All non-governance files and historical
review identity unchanged. Application/typecheck/coverage/drill/audit reruns are
N/A for this read-only proposal; prior artifact evidence is not a new execution.

#### Approved explicit stop-only recovery evidence — 2026-10-27

Owner explicitly approved ADR-027's narrow recovery contract. Implemented
`stopSyntheticDomain` and shared owned-stop/unqualified-record code in the existing
launcher module; separated backend/image proof from launch-only filesystem checks
in the existing preflight module. Tests use this same stop interface, not a second
manual cleanup implementation. Store/schema/pins/protocol/public index/CLI and
actor fixtures remain unchanged. Root means trusted supervisor authority under
the existing nonroot operator, never UID0 or worker-granted authority.

Reds were observed before implementation: unit authority check rejected the
unimplemented stop stub; actual crash recovery rejected its no-stop result while
the then-existing test fallback safely stopped the owned fixture. Greens include
intact recovery and kill/released-lease recovery after renaming only new synthetic
input/workspace roots to retained names. Both stop safely without launch-file
repair, new execution, budget draw, lease revival or state completion. Repeated
observed stop adds no POST or inventory event. Foreign/unbound/resolved/backend
and ignored-observation failures remain fenced; invalid/delegated/extra/uncloneable
inputs reject before effects. Existing nonzero-exit/protocol/kill/lease/admission
and ignored-write safety regressions remain in the mandatory actual corpus.

Intermediate failures are retained, not relabeled passes: extracted platform
checking initially needed a TypeScript narrowing correction (TS2722); the runtime
platform/nonroot check remains intact. Focused actual tests then failed before
dispatch when the approved mount was absent; scoped existing-image restoration
and exact UDisks results are in ADR-027. First ordered run stopped at formatting
exit1 and was corrected. Review of a subsequent exit-zero run found aggregate
function coverage99.88% because the crash-test cleanup wrapper was only a fallback;
normal and finally cleanup now share that same wrapper, removing duplicate stop
call setup. All applicable gates were restarted after these corrections; no guard,
test, coverage file or threshold excluded to manufacture a pass.
Final shape review also reproduced array envelopes/authority reaching lookup;
strict object-shape rejection and two new authority/input regressions close that
gap before lookup. No worker gained host-interface access. All gates below were
restarted again against those final guards, not reused from the earlier artifact.

Final ordered execution uses canonical operator-owned0700 initially-empty state
key `gate-ft_0a_0x` and log/TMPDIR key `loom-gate-o84wj_s7`. All13 command/exit
records and private logs are retained. Every final command exited0:

- Lint39 files/no fixes and strict typecheck.
- Portable201 tests/2,957 assertions,95.88% functions/91.73% lines. This suite does
  not execute physical recovery; its aggregate falls from96.40%/91.76% as selected-
  backend implementation grows and is not the mandatory physical coverage pass.
- Native full+preflight+domain221 tests/3,454 assertions,100% functions/98.61%
  lines versus baseline218/3,319 at100%/98.59%. Launcher100%/99.46% versus99.38%;
  preflight100%/98.99% versus98.95%. Unmodified core-module coverage unchanged.
- Recovery corpus2 tests/85 assertions on each of three runs; unit/transport
  focused16/145 on each of three runs.
- Approved split's empty-/tmp portable/read-only preflight202/2,978 at96.65%/
  93.68%; no controller filesystem-isolation or physical empty-host-/tmp claim.
- Automated synthetic drill/task completion false; audit14 packages/no reported
  vulnerabilities, no auto-fix/upgrade.

Read-only labeled snapshot431 containers,298 exited/133 created/0 running;133
additional synthetic containers since the298 snapshot, including intermediate
diagnostic/final runs, all retained. New run/input/DB/proxy/crash-result evidence
and renamed `.retained` paths stay preserved. Existing image/data was mounted,
never reformatted/deleted/re-permissioned; no ordinary-directory or rootful fallback.

Explicit stop-only recovery is locally verified, not automatic startup recovery
or independent quiescence. Unbound uncertain create, unavailable/foreign/corrupt
backends, all-descendant proof, controller filesystem isolation, CPU/memory/
persistent-disk over-limit, image security scan, remote CI/independent human review,
SDK/provider qualification and G2 remain open. Unknown inventory, pending native
actions and kill/reset/reuse fences stay intact. Eight-file recovery implementation/
test/governance diff remains uncommitted over `e112478`; no push or phase advancement.

Final security/document checks pass: initial scanner verification was blocked by
expired external temporary files, not waived. Restored the same Gitleaks8.30.1
official release outside Loom; archive/checksums SHA256 and executable byte identity
match the recorded pins. All eight task files pass redacted stdin scans.31 local
links/anchors, seven active sections, unique ADRs/canonical casing and
`git diff --check` pass. Store/all v1–v6 DDL, protocol, public exports, actor
fixtures, dependency/lock files, CI, roadmap/playbook and prior review hash remain
byte-identical. Full task diff inspected; no raw diagnostics, temporary debug code,
accidental logs, extra public surface or safety-test exclusions introduced.

**Subsequent owner instruction:** “commit and continue” authorizes committing the
verified explicit stop-only recovery implementation/tests/evidence and continuing
bounded offline P2 qualification. No push, startup automation, G2 closure or new
production/provider authority inferred.

#### Active-worker recovery refusals evidence — 2026-10-27

Explicit recovery committed as `5b67c49`; this continuation changes only the
selected actual-domain test and governance/contract docs. Private proxy gains
phase-local fault selection and503 refusal without native forwarding. Existing
ownership mode changes response labels only. Production code, actor fixtures,
profile/schema/dependencies and endpoint selection are unchanged.

Acceptance red used an inert unavailable mode and failed because recovery wrongly
succeeded for the supposed outage (1 test/66 assertions). The controller/worker
was still cleaned safely in finally. Actual proxy refusal implementation then
passes1 test/128 assertions across intact, killed/missing-path, backend-outage
and foreign-inspect scenarios. Refused calls retain the original durable ID,
unknown/pending state, blocked successor and budget1; no extra POST or sentinel
exposure. Heartbeat continues before explicit same-proxy restoration. Successful
recovery then stops that same domain, and its repeat adds no POST/budget/event.
Bounded refusal/post-delta/live-after-failure facts are retained in crash-result
evidence. Finally restores only the private proxy mode before owned cleanup;
no real daemon restart, transport fallback or production retry automation.

Fresh final roots: canonical operator-owned0700 initially-empty state key
`gate-o73yznbs`, log/TMPDIR key `loom-gate-m88grf03`; private manifest/step logs
retained. All13 ordered execution commands exit0: lint39 files and strict check;
portable201 tests/2,957 assertions at95.88% functions/91.73% lines; native221/
3,528 at100%/98.59%; recovery corpus2/159 three runs; focused unit/transport16/
145 three runs; empty-/tmp portable/preflight202/2,978 at96.65%/93.68%; automated
synthetic drill/task completion false;14-package audit/no reported vulnerabilities.
No tests skipped or runtime controls relaxed.

Coverage is scoped honestly: native aggregate98.59% versus98.61% at `5b67c49`,
functions100% unchanged. All production-module coverage is unchanged (launcher
99.46%, preflight98.99% lines); new test-only upgrade-refusal guard lines158–161
are not exercised by the stop operation's ordinary HTTP requests. This is not a
complete proxy-protocol coverage or aggregate non-regression claim. Keep that
defensive guard; do not exclude it or remove checks to manufacture a pass.

Read-only labeled snapshot483 containers,340 exited/143 created/0 running:52 new
synthetic containers since431, including red/green/final runs, all retained. Prior
image/mount/data and new private DB/input/fault/crash-result evidence unchanged or
retained as created; no repair/delete/re-permissioning or daemon changes. This
qualifies active transport/identity refusal and explicit retry through a restored
same proxy, NOT actual daemon crash/restart/loss, general quiescence, automatic
startup cleanup, resource-over-limit/image/human/remote-CI qualification or G2.
Four-file test/doc diff remains uncommitted; no push, provider/SDK or standalone
history-engine work enabled.

Final four-file Gitleaks8.30.1 scans pass after pinned archive/checksums/executable
identity verification.31 local links/anchors, seven active sections, unique ADRs/
canonical casing and `git diff --check` pass. All production source/store/all DDL/
profile/actor fixtures/dependencies/CI/roadmap/playbook and historical review hash
are byte-identical to `5b67c49`. Full test/doc diff inspected: no raw diagnostic
exposure, accidental debug/log calls, authority changes or safety-test exclusions.

**Subsequent owner instruction:** “commit and continue” authorizes committing
the verified active-worker refusal test/evidence slice and continuing bounded
offline P2 work. No push, real daemon restart, G2 closure or provider authority.

#### Lost-stop acknowledgement evidence — 2026-10-27

Active-refusal slice committed as `0a37304`; new work is test/doc-only. Tracer red
failed on unexpected successful recovery before the private stop-disconnect fault
was implemented (1 test/140 assertions). Green forwards the actual owned stop,
receives204/304, then destroys only the controller response. Recovery returns
cleanup failure/stopped=false, preserves bound ID/unknown/pending state, budget1
and blocked successor. Separate GET state plus five100ms heartbeat samples show
the known actor really stopped: failure is not evidence of non-execution.

The response-loss fault remains armed through subsequent explicit recovery and
its repeat. Both confirm stopped through GET inspection without another stop POST,
create/start, event or budget draw. Common finally restoration affects only the
private proxy; no daemon restart or native fallback. Bounded uncertainStop evidence
records reported failure/stopped, exactly one POST and separate native observation.
Focused green passes1 test/170 assertions across five crash/recovery scenarios.

Fresh canonical/private0700 initially-empty state key `gate-mrp6w5mv` and log/
TMPDIR key `loom-gate-nta55l6h` retain the command/exit manifest and step logs.
All13 ordered execution commands exit0: lint39 files; strict check; portable201/
2,957 at95.88% functions/91.73% lines; native221/3,570 at100%/98.59%; recovery2/
201 three runs; focused unit/transport16/145 three runs; empty-/tmp portable/read-
only preflight202/2,978 at96.65%/93.68%; automated synthetic drill/task completion
false;14-package audit/no reported vulnerabilities. Reported coverage matches
`0a37304`; all production-module coverage and code remain unchanged. No skipped
checks, guard removal, coverage exclusions, package or runtime changes.

Read-only labeled snapshot542 containers,389 exited/153 created/0 running:59 new
synthetic containers since483, including red/green/final runs, all preserved with
input/workspace/DB/proxy/crash-result evidence. No image/mount/old data deletion,
permission repair or real daemon restart. This proves the known lost-acknowledgement
trajectory only, not daemon crash/loss, all-descendant quiescence, startup automation,
resource-over-limit/image security/human/remote-CI qualification or G2. Unknown
inventory, pending actions and reset/reuse fences remain. Four-file test/doc diff
is uncommitted; no push, SDK/provider or standalone history-engine work enabled.

Final pinned Gitleaks8.30.1 scans pass all four task files after archive/checksums/
executable identity verification.31 local links/anchors, seven active sections,
unique ADRs/canonical casing and `git diff --check` pass. All production source,
store/all DDL/profile/actor fixtures/dependencies/CI/roadmap/playbook and prior
review identity remain byte-identical to `0a37304`. Full test/doc diff inspected;
no raw diagnostics, accidental logs/debug code, authority changes or exclusions.

**Subsequent owner instruction:** “commit and continue” authorizes committing
the verified lost-stop-acknowledgement test/evidence slice and investigating the
next bounded offline cleanup proof. No push, quiescence/reuse authority, daemon
restart, G2 closure or production/provider effect inferred.

**Kernel-observer discovery after `7698e97`:** read-only investigation and primary-
source notes only. Assess an isolated development probe using installed Python
pidfd/cgroup facilities around one known owned container; this is a proposed new
test seam requiring owner confirmation before implementation. No quiescence
recording, fence release, application integration, signals to observed processes,
cgroup writes, dependency install, daemon change or additional container dispatch
authorized by these notes. Findings belong in
`research/pi/18-p2-kernel-observer-readiness.md`; do not treat old research or
namespace-keeper observations as container/descendant cleanup proof.

**Research return — 2026-10-27:** findings saved in
`research/pi/18-p2-kernel-observer-readiness.md`. Parent review corrected the keeper
comm to `exe` (executable basename remains `rootlesskit`) and independently fetched
the cited revision's Linux pidfd poll, cgroup-v2 documentation, kernfs poll/seek and
CPython pidfd wrapper. These support distinct thread-group/subtree observations,
normal events ERR|PRI notifications and stale-handle failure rather than invented
emptiness. Source review is not installed-worker qualification. Selected Docker
release source lookup failed; cited Moby master is explicitly non-release evidence.
Worker PID provenance/namespace bridge, cross-UID access and post-stop FD behavior
remain blocked/unproven. Recommend owner approval of a development-only observer
with one separately bounded existing-fixture lifecycle, no observer signals or
state writes, at most10 seconds of observation and fail-inconclusive acquisition.
No code, new container dispatch, cleanup authority or G2 change performed.

Research document gates exit0: pinned Gitleaks8.30.1 identity and two-document
scans;25 local links/anchors; seven active sections; historical review hash;
tracked changes restricted to SPEC with only the expected new research file;
`git diff --check`. Runtime/tests/dependencies and retained lab state untouched.
Application/physical gates and coverage are N/A for this research-only slice;
no prior test count is presented as freshly executed. Findings/scope remain
uncommitted pending owner disposition; observer seam and lifecycle approval pending.

**Owner disposition:** “commit” authorizes committing these research/scope
documents only. Observer implementation and one-container lifecycle remain
approval-gated; no continuation, push or runtime effect inferred.

#### Approved observer acquisition evidence — 2026-10-27

Owner subsequently answered “continue” to the bounded test-only observer/one-owned-
container question. This is the approval event for ADR-028, not production cleanup
authority. Versions remain Linux7.2.8-9-omarchy/Python3.15.2/Bun1.4.4; approved mount
independently confirmed ext4/rw/nosuid/nodev before dispatch. No restoration needed.

Private evidence key `loom-observer-prerequisite-TPvFnrtG`, fresh0700 state key
`observer-4n1e93q2` and private child TMPDIR retain scripts/failed snapshot/manifest/
logs and all new input/workspace/SQLite/result data. Exact acquisition commands:

- `python3 /tmp/opencode/loom-observer-prerequisite-TPvFnrtG/peer.py --self-test`:
  initial9 cases exit0; final `python3 -I -B .../peer.py --self-test`:14 cases exit0.
- `python3 /tmp/opencode/loom-observer-prerequisite-TPvFnrtG/peer.py`: exit0;
  kernel-selected socket peer verified `dockerd`, pidfd nonterminal and same PID
  namespace. No HTTP dispatch. Peer only; worker proof does not follow.
- `bun run /tmp/opencode/loom-observer-prerequisite-TPvFnrtG/lifecycle.ts
  --self-test`: exit0 snapshot helper-load check before dispatch. The private
  harness reused the existing prepared fixture/launch/heartbeat/native-owner code.
- `bun run /tmp/opencode/loom-observer-prerequisite-TPvFnrtG/lifecycle.ts` with
  the selected endpoint/mount/image and fresh state/TMPDIR: exit2, exactly one
  lifecycle. Heartbeat and durable identity/owner checks pass; Python returns
  candidate-envelope/invalid-input before worker proc access. Launcher cleanup
  observed stopped; pending action, budget1, unknown inventory and successor fence
  remain intact. Reset planning rejects absent kill; no kill/reset was performed.
- `bun run /tmp/opencode/loom-observer-prerequisite-TPvFnrtG/stdin-red.ts`: exit1,
  expected18 bytes/received0. Confirmed own temporary harness API misuse:
  `FileSink.end(payload)` does not write payload. Installed type declares
  `end(error?: Error)`, not Node Writable end. No upstream Bun bug claimed.
- Corrected shared sender writes then ends; `bun run .../lifecycle.ts --self-test`
  now exercises synthetic Python JSON round-trip and passes exit0, no container.
  Final Python self-tests also pass14 cases. Both original failed snapshot and
  corrected scripts retained. No native repeat performed.

Corrected private harness strict check exits0 using `bunx --no-install tsc
--noEmit --strict --exactOptionalPropertyTypes --noUncheckedIndexedAccess
--noFallthroughCasesInSwitch --noUnusedLocals --noUnusedParameters
--forceConsistentCasingInFileNames --verbatimModuleSyntax --erasableSyntaxOnly
--lib ESNext --target ESNext --module ESNext --moduleResolution Bundler
--allowImportingTsExtensions --skipLibCheck --types bun
--typeRoots <repository>/node_modules/@types <private-root>/lifecycle.ts`.
Earlier ad-hoc flags omitted exact-optional semantics and failed on store typing
plus unknown native state. Matched repository options and explicit private-harness
state narrowing resolve that check; no production source change or waiver.

Exact-ID read-only native reinspection confirms the single experiment's container
owned/not-running/not-restarting/PID0; its inventory remains unresolved. No global
container cleanup/listing, restart, permissions repair, cgroup writes, observed-
process signals, dependency/SDK/provider use or authority transition occurred.
Only existing launch/owned-stop effects and narrow new-run ACL provisioning ran.
All prior/new data and the one stopped container retained.

**Blocked, not qualified:** the one authorized lifecycle is consumed. Worker
cross-UID namespace/handle access has NOT been tested; failure was input transport,
not EACCES. Independent cgroup/pidfd polling, removed-cgroup semantics, quiescence,
reuse/reset and G2 remain unqualified. No persistent observer/test integration was
written; full application/coverage/physical corpus reruns are N/A for this temporary
acquisition attempt and document-only repository diff. The native exit2 remains
failed evidence. Next owner is project owner: approve at most one additional
synthetic lifecycle for corrected acquisition, or stop here. No further dispatch,
commit/push or phase advancement inferred.

Final scoped document/security gates exit0: pinned Gitleaks8.30.1 archive/checksum/
executable identity plus seven scans (three changed documents and four private
script artifacts),31 local links/anchors, seven active sections, unique ADRs,
canonical casing, protected historical review hash and `git diff --check`.
Tracked diff is only SPEC/decisions/research; no untracked repository artifacts,
application/tests/fixtures/schema/config/dependency/CI/roadmap/playbook changes.
Private evidence root remains0700. No dependency audit or fresh application
coverage implied by these checks. Three-document evidence diff remains uncommitted.

**Owner disposition:** subsequent “commit” authorizes this three-document
acquisition/failure evidence commit only. An additional synthetic lifecycle,
continued observer implementation, push and G2 closure remain unauthorized.

#### Corrected observer acquisition repeat — 2026-10-28

Owner now requested “continue” after `e48f31b` and the explicit one-additional-
lifecycle proposal. One additional bounded existing-fixture lifecycle authorized
and consumed; no automatic/native retry or production authority expansion.
Sync starts clean at `e48f31b` on `feat/p2-isolated-runner`; an upstream tracking
association is present, but this task performs no push, PR or publication.

Fresh read-only environment Linux7.2.8-9-omarchy/Python3.15.2/Bun1.4.4 unchanged.
`/tmp/opencode` has no entries: old temporary scripts/logs cannot be reverified or
claimed retained now. Prior durable observer state and operator-owned regular2GiB
image still exist; mount absent and `losetup -j <approved-image>` finds no mapping.
Previously approved `udisksctl loop-setup --file <approved-image>
--no-user-interaction` exits0, maps `/dev/loop0` and automounts it. `findmnt --json
--target <approved-mount> --output TARGET,SOURCE,FSTYPE,OPTIONS` independently
confirms same target, ext4/rw/nosuid/nodev. No format/delete/permission repair,
ordinary-directory fallback or daemon change.

New reconstructed temporary key `loom-observer-repeat-34scy6go`, durable lab
evidence key `observer-tools-2rju6xlt`, fresh0700 initially-empty state key
`observer-repeat-ljmjpqbg` and private child TMPDIR retain the new revision.
Before execution, copy newly written scripts and SHA256s to durable0700 storage;
retain full command/exit/log manifests there as well as under the temporary root.
Original missing artifacts are not reconstructed byte-identical evidence.
Existing runner/source/fixture helper bytes checked against HEAD before dispatch.

Exact commands at `/tmp/opencode/loom-observer-repeat-34scy6go/`:

1. `bun --no-env-file run <root>/stdin-red.ts`: exit1 as intended, expected18/
   received0 bytes from deliberately wrong FileSink end(chunk).
2. `bun --no-env-file run <root>/lifecycle.ts --self-test`: exit0; snapshot helpers
   load without registration/dispatch; corrected shared write/end JSON round-trip.
3. `python3 -I -B <root>/peer.py --self-test`: exit0,14 identity/parser cases.
4. `bunx --no-install tsc` with the strict repository-matching flags recorded in
   the prior acquisition section and new `<root>/lifecycle.ts`: exit0. Full exact
   argv retained in durable `checks.json`, no install/flag relaxation.
5. `python3 -I -B <root>/peer.py`: exit0; selected socket peer executable dockerd,
   nonterminal pidfd, same controller PID namespace, no HTTP dispatch.
6. With explicit selected lab endpoint/mount/image, fresh private state/TMPDIR and
   minimal environment: `bun --no-env-file run <root>/lifecycle.ts`: **exit0**,
   exactly one lifecycle. Candidate envelope accepted; mappedUID165531 matches,
   anchored candidate stat/starttime readable/rechecked, PID namespace accessible
   and distinct from controller. Actual result is `candidate-access-only`.
7. Existing launcher owned cleanup observes stopped; five100ms unchanged heartbeat
   samples, pending native action, budget1, unknown inventory, successor fenced.
   Reset planning rejects absent kill; no kill/reset operation is performed.
8. `bun --no-env-file run <root>/verify-stopped.ts`: exit0, read-only fresh backend/
   image/exact-ID ownership proof and native not-running/not-restarting/PID0;
   unchanged inventory/action/budget. Command/script hash/log retained durably.

Native result is a genuine improvement over the prior input failure, not full
observer qualification. Only daemon-peer pidfd acquired; no worker pidfd/cgroup
directory/events acquisition or poll. Worker PID provenance/race-resistant binding,
handle lifetime/removal semantics and all-descendant quiescence remain open. No
inventory/reuse/reset/task-completion/lease authority transition, runtime service,
persistent observer integration, SDK/provider/dependency change, host scan,
observed-process signal or cgroup write. Prior and new data/stopped containers
are preserved; at most the existing owned fixture launch/stop and new-run ACL
provisioning occurred. No further lifecycle inferred; next work needs the exact
worker identity/cgroup-binding and handle-lifetime test contract.

Temporary scanner was absent too; restore the same external Gitleaks8.30.1 release
after verifying the previously pinned archive/checksums SHA256s, then compare the
executable bytes to its archive member. No runtime/package upgrade or missing-
scanner pass. Final strict check of both reconstructed lifecycle and read-only
verification harnesses also exits0; exact argv/log retained in durable
`final-strict.json`/log. Final scoped checks exit0: pinned scanner identity, seven
secret scans (three changed docs/four private scripts),31 local links/anchors,
seven active sections, unique ADRs/canonical casing/historical review hash, exact
durable script-copy equality and0700-root/0600-file modes, document-only tracked
diff/no untracked or staged repository changes, and `git diff --check`.
Durable `document-gates.json` records these results. Full application/coverage/
physical corpus and dependency audit are N/A for this temporary acquisition
experiment and document-only repository diff, not claimed freshly passed.
Three-document evidence diff remains uncommitted; no further lifecycle, push,
observer authority or G2 closure inferred.

**Owner continuation:** “commit and continue” authorizes committing the corrected
acquisition evidence and preparing the next worker-identity/cgroup/handle-lifetime
test contract. No additional lifecycle, production observer authority, push or
phase advancement inferred from this design continuation.

#### Worker-handle test-contract design evidence — 2026-10-28

Prepared `docs/p2-kernel-observer-test-contract.md` after `53b2c93`. Reviewed
existing full `assertDomainContainer`, owned-stop/unqualified inventory handling,
research handle semantics and CI commands. Future module belongs in existing
research probes with stdlib self-tests, not production/store/public exports.
Contract defines strict host-only identity frames, full-config validation reuse,
held-handle revalidation, one monotonic deadline including pipe reads, separate
thread-group/cgroup facts and blocked stale/missing/provenance outcomes. No claimed
atomic binding, cgroup-name heuristic, new authority or guessed PID translation.

Installed-release inspect-PID provenance and exact runtime/cgroup-view mapping
remain prerequisites before native polling. Candidate access success does not
waive them. Future test cases/commands are specified but not run; no implementation
or additional lifecycle performed. Observer implementation-contract approval and
separate bounded physical qualification remain pending; G2 unchanged.

Actual document gates exit0: pinned Gitleaks8.30.1 archive/checksum/executable
identity and three changed-document scans;31 local links/anchors; seven active
sections/unique ADRs/canonical casing; protected review hash; application/tests/
fixtures/dependencies/CI/roadmap/playbook/prior research unchanged; expected two
tracked document changes/one new contract only; `git diff --check`. Full document
diff inspected. Application/E2E/coverage/dependency gates are N/A for design only,
not prior evidence relabeled as fresh. Contract/SPEC/ADR notes remain uncommitted.

**Owner continuation:** subsequent “commit and continue” authorizes committing
this test contract and implementing its deterministic synthetic-only first slice.
No additional lifecycle or native acquisition/polling, provenance waiver, runtime
authority, push or phase advancement inferred.

#### Synthetic observer core evidence — 2026-10-28

Test contract committed as `75347b1`; new first-slice implementation is only
`research/pi/probes/p2-observer.py` plus scope/ADR/contract updates. The module
validates bounded strict identity frames, poisons its decoder after malformed/
extra/changed input, preserves timestamp precision and compares synthetic kernel
identity/namespace/membership tuples. Shared validation avoids duplicate guards
or JSON reserialization. Populated parsing and pidfd/event-mask classification
keep terminal/populated, live/empty and unavailable results independent; all
results keep quiescenceQualified=false and expose no stopped/reuse verdict.

No native handler exists: default/non-self-test invocations return exit2 with
blocked/native-not-implemented, without stdin/OS handle access. Synthetic snapshot
consistency is NOT ownership, native provenance or atomic/ABA-resistant binding.
No worker FD acquisition, raw proc parser, timed pipe I/O, real polling loop,
cgroup lifecycle, Docker dispatch or runtime/store/authority integration is claimed.
These remain prerequisites for a separate native implementation/qualification.

Acceptance red deliberately returned terminal/empty for every input and failed
2 deterministic tests on missing events and terminal+populated. Original red
source/log/command/hash retained under durable0700 key
`observer-synthetic-mvnh683t`. First green and final revision snapshots/logs are
preserved separately, not overwritten. Final evidence is under its `final/`
directory, with fresh private TMPDIR key `loom-observer-synthetic-cxvzhtc8`.

All eight ordered final command groups exit0, exact argv/exits/log names/source
SHA256 retained in durable `final/gates.json`:

1. `bun --no-env-file run lint`:39 files, no fixes. Biome does not check Python;
   its source/style review and syntax/self-tests are separately scoped.
2. `bun --no-env-file run check`: strict existing application/test typecheck.
   No Python static typechecker installed or claimed.
3. `python3 -I -B -c <compile-source-without-pycache>`: Python syntax passes.
4. `python3 -I -B research/pi/probes/p2-observer.py --self-test`:15 tests pass,
   including fragmented/two-max-frame input, unknown/duplicate/type/EOF errors,
   timestamp precision, poisoned decoder, identity drift, kernel tuple/namespace/
   membership consistency, malformed populated, poll-mask errors and repopulation.
   Scripted values only; no actual FD/syscall/lifecycle qualification.
5. Private no-native entry assertions: empty args, `--native`, and extra args
   all exit2 with the same bounded safe classification, no input exposure. Group
   exits0; individual exit2 is required refusal, not a native success.
6. `bun --no-env-file test --coverage`:201 tests/2,957 assertions,0 failures;
   95.88% functions/91.73% lines equals recorded portable baseline. Production
   source and test coverage unchanged; Bun coverage does not measure Python.
7. `bun --no-env-file run drill`: synthetic automated fixture only, verified task
   completion false; no human demonstration or approval substituted.
8. `bun --no-env-file audit`:14 packages, no reported vulnerabilities. No upgrade,
   new dependency, complete security/license claim or provider/SDK use.

No pre-existing/native-lab data or containers touched; no image/mount operation,
process signals, cgroup writes, host scan or additional lifecycle. Existing app/
tests/fixtures/schema/profile/config/CI/roadmap/playbook/review are unchanged.
Native corpus and independent quiescence/G2 remain blocked by the declared scope
and unresolved provenance, not counted as skipped passes. Final scoped checks
exit0: pinned Gitleaks8.30.1 archive/checksums/executable identity and four task-file
scans,31 local links/anchors, seven active sections/unique ADRs/canonical casing,
protected review hash, expected three-document/new-probe-only diff and
`git diff --check`. AST/source review confirms only stdlib imports (select used
for constants), no native handle/I/O code, pycache, accidental debug output or
test exclusions; the sole intentional CLI print is bounded safe refusal JSON.
Final source exactly matches the durable tested/hash-recorded copy. Full task
diff inspected; no authority/state/dependency expansion. New Python code and
three-document update remain uncommitted. No push or phase advancement authorized.

**Owner continuation:** “commit and continue” authorizes committing this verified
synthetic core and investigating the selected backend's installed version/build
provenance read-only. No native observer implementation, worker-handle acquisition,
additional lifecycle, runtime upgrade, push or phase advancement inferred.

#### Selected backend provenance research — 2026-10-28

Synthetic core committed as `226d00f`; source and native-disabled behavior unchanged.
Current continuation is read-only metadata/source investigation, not implementation
or lifecycle. Fresh private temporary key `loom-backend-provenance-_0es6ang` and
durable0700 key `backend-provenance-tidh714a` retain sanitized collector scripts,
SHA256s, exact command/exit manifests and whitelisted result JSON. Raw daemon body,
build flags/build paths and command stderr are withheld, not persisted as diagnostics.

Exact local commands, each exit0, in that temporary root:

- `python3 -I -B <root>/collect.py --self-test`:9 metadata sanitization cases.
- `python3 -I -B <root>/collect.py`: exactly one bounded selected rootless Unix
  API1.56 `GET /version`, plus read-only `pacman -Q docker rootlesskit containerd
  runc`. Server Engine29.9.2/Api1.56/min1.40/GitCommit0367cbe/Go1.26.10; containerd
  v2.4.2/revisionb7a25261e029d68978bbf290df0a62fc819b3c51; runc1.5.2; RootlessKit
  3.3.0; docker-init0.19.0/de40ad0. Local package records docker1:29.9.2-1,
  containerd2.4.2-1, runc1.5.2-1; RootlessKit package absent from that named query.
  This is not proof RootlessKit is absent or that those package files serve the
  socket. Pinned server version/API match; no automatic re-pin.
- Fixed `/usr/bin/go` absent, so the initial collector emits no local Go metadata,
  not a successful build-identity claim. Existing PATH Go resolves to a native
  executable named go, owner root/operator and not group/other writable.
- `python3 -I -B <root>/collect-build.py --self-test`:4 safe extraction cases;
  `python3 -I -B <root>/collect-build.py`: read-only installed readelf build-info
  string dumps and SHA256s for local dockerd/containerd/runc. No revision extracted
  by this limited reader; no executable targets run and no HTTP request.
- `python3 -I -B <root>/collect-go.py --self-test`:3 linker-revision sanitation
  cases; `python3 -I -B <root>/collect-go.py`: existing verified Go `version -m`
  against those local files, GOTOOLCHAIN=local/GOPROXY=off/GOSUMDB=off/GOWORK=off/
  GOTELEMETRY=off. No toolchain/package download or daemon/runtime execution.
  Containerd metadata names module github.com/containerd/containerd/v2,
  v2.4.2+dirty, vcs.revision equal to the reported base, vcs.modified=true. Local
  dockerd/runc expose no VCS/linker revision through the selected extraction.
  Local file hashes agree across independent reads and are retained privately;
  byte equivalence to the running socket peer is still unproven.

Research skill's background source-only agent wrote
`research/pi/19-p2-backend-pid-provenance.md`. Its original return/hash is archived
privately before parent review and metadata additions. Source report resolves
containerd base b7a25261e029d68978bbf290df0a62fc819b3c51, runc1.5.2 release
29dd3dc2b13b4123162e5fe132504bb4b15569f1 and RootlessKit3.3.0 release
888c3189e9cdf34dcdb19011e1c7c34eb94b5393. Moby0367cbe commit API422 and tag/raw
404 leave the selected engine revision unresolved. Parent independently re-fetches
Moby422, containerd full commit/PID-file assignment/membership loading, cgroup2
PidGroupPath/Load paths, runc/RootlessKit tag associations and RootlessKit PID/cgroup
namespace flag code. No fetched source executed or master substituted for selected code.

**Confirmed boundary:** numeric PID propagation and base/release cgroup semantics
are useful source evidence, not complete selected-build/kernel binding. Dirty
containerd metadata does not identify modifications or imply malicious/unsafe code;
packaging/generated changes remain possible and unreviewed. Moby inspect/OCI joins,
selected runtime/shim namespace and controller mount-view relationships, local
dependency delta and serving-peer artifact identity remain unproven. No source
research result can make daemon/proc/FD reads atomic or qualify cleanup/reuse.

**Handoff:** native-qualification blocker, not a confirmed runtime/security defect.
Expected authoritative full source/build reference; actual unresolved short Moby
revision and unreviewed dirty containerd build. Hypothesis is downstream/unpublished
or unavailable source identity; cause unconfirmed. Next owner is selected-build/
distribution owner: provide full Moby source/build reference and containerd build
inputs/patchset. Keep native implementation disabled and all inventory/action/
reuse/reset authority unchanged. No additional selected-backend HTTP dispatch beyond the one GET,
worker/proc/cgroup acquisition, lifecycle, signal, image/mount action, permission
repair, provider/SDK use, upgrade or production effect. Search/deduplication remains
incomplete; no new-bug claim, issue publication, push or G2 closure.

Application/native/coverage/dependency gates are N/A for this research-only diff;
prior15 Python/201 portable gates belong to `226d00f`, not fresh execution here.
Final scoped checks exit0: pinned Gitleaks8.30.1 identity and nine scans (three
documents/three private collector scripts/three sanitized metadata artifacts),
32 local links/anchors, seven active sections/unique ADRs/canonical casing,
protected review hash, unchanged source/probe/test/dependency/CI/roadmap/playbook/
prior research, expected SPEC/ADR/new-report-only diff and `git diff --check`.
Durable artifacts/modes and collector exit manifests verified; results retained
in `document-gates.json`. Full task diff inspected; no raw flags/diagnostics or
runtime authority exposed. No commit beyond the requested synthetic-core commit
inferred; report/SPEC/ADR updates uncommitted. Build-provenance handoff remains open.

**Owner disposition:** “commit” authorizes this provenance report/governance
evidence commit only. Native qualification stays blocked; no continuation,
runtime change, lifecycle, push or phase advancement inferred.

#### Selected executable/distribution follow-up — 2026-10-28

Owner requested “continue” after `6a7d44a`; this is diagnostic artifact/source
investigation only. Private temporary key `loom-peer-artifact-m59uv9fd` and new
0700 durable key `peer-artifact-9aws8gnf` retain original/extended collector
snapshots, SHA256s, command/exits and filtered results; no prior evidence replaced.

`python3 -I -B <root>/compare.py --self-test` exits0 for synthetic peer credentials,
proc comm/starttime parsing, pidfd-info identity and hash size/deadline guards.
`python3 -I -B <root>/compare.py` exits0 for a diagnostic comparison only: selected
socket peer credentials checked, daemon pidfd/proc directory anchored, same PID
namespace/starttime/pidfd identity and executable object rechecked. No atomic
socket/handler binding claimed; Python SO_PEERPIDFD constant is absent and no
option number guessed. No raw proc records/paths or launch arguments retained.

Reported peer executable basename dockerd, not deleted, SHA256
`3a6132d4d99c1437e3422599f802207a3def9ba4de00ec1004a8e40d2740b9b0` differs
from `/usr/bin/dockerd` SHA256
`32023e4076bc3f3ca84fcab975687bda3c2983a48bfae1c7009feda208022608`; distinct
file objects. Read-only `pacman -Qqo /usr/bin/dockerd` identifies the local file's
owner as docker, not the reported peer's installation source. This is not tampering
evidence; a separate rootless distribution is possible but not identified here.
Do not promote system-package build recipes as selected-peer equivalence.

Preserving the first script/result, extend a new private revision with four
sanitization cases for embedded module/VCS/linker fields; its self-check exits0.
`python3 -I -B <root>/compare.py --build-metadata` exits0 on a second read-only
socket connection. Require the same peer hash, retain its read-only executable FD,
and pass only that FD to the existing verified native Go tool's offline version-m
reader (GOTOOLCHAIN=local/GOPROXY=off/GOSUMDB=off/GOWORK=off/GOTELEMETRY=off),
then recheck process/executable identity. Reader metadataExit0 exposes only module
github.com/moby/moby/v2, with no whitelisted module version/VCS/linker revision.
No target bytes executed or raw flags retained; the metadata reader fetched no
source or toolchain.
Same diagnostic peer/package hash difference is observed in both samples.

Exactly two daemon-only socket connections, zero HTTP/Docker RPC requests, no
worker/cgroup access, signals, lifecycle, image/mount action, permissions or runtime
state changes. All FDs/socket belong to the collector and close on exit. This
narrows the selected-build handoff but does not authorize worker acquisition or
prove source/identity/cleanup. Synthetic observer/native-disabled code is unchanged.

Background research20 investigates official exact-version Arch packaging only.
Its first returned draft encounters Anubis; parent's ordinary independent fetch
of containerd2.4.2-1 PKGBUILD subsequently returns actual recipe text, not a challenge.
No challenge solved/bypassed or current-main recipe substituted. Researcher is
rechecking accessible pinned refs and preserving earlier fetch-time limitations;
do not record the initial challenge as permanent unavailability. Independent
official docker/containerd JSON versions/build dates match installed package
records; base containerd Makefile uses .m for linker dirty suffix, which is not
equivalent to embedded module +dirty.

Final research20 corrects the lookup gap: official Docker packaging tag is
`1-29.9.2-1`; its peeled packaging commit is
73f823426870d8b4b6a98016b4e296f695583737. Containerd2.4.2-1 packaging commit is
813bc2edfa15d4677616b162ab60254786452bfc. Immutable recipes now return actual text
through ordinary requests; earlier challenge/invalid colon-ref requests remain
historical limits, not permanent source inaccessibility. Docker recipe selects
Moby `docker-v29.9.2`, not `v29.9.2`: annotated tag resolves to full release commit
0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c, matching server prefix0367cbe. GitHub
API reports tag signature verified; no local signature/source-artifact validation
claimed. Parent independently verifies these tag/commit associations, pinned
recipe content/checksum declarations and containerd Makefile distinction.

Containerd prepare() intentionally edits tracked containerd.service paths, a
concrete intended build-tree modification compatible with dirty metadata, not an
exhaustive explanation/proof of actual build delta. Docker package builds a
dynamic daemon; recipe equivalence to a different rootless peer artifact is not
established. No package/source artifacts fetched or recipe commands executed.
Researcher's returned report/hash archived privately before parent review footer.

**Narrowed handoff:** full Moby release and exact Arch recipe references now
resolve; those lookup blockers are closed only at source-reference level. Different
reported peer bytes, actual dependency/shim/runtime identities, build inputs/delta,
now-pinned Moby inspect/OCI path trace and kernel-view/atomic/lifetime joins remain
unproven. Next owner is selected artifact/build owner plus parent source tracing;
do not replace the running daemon with a package or promote tag-prefix agreement
to selected-build/worker/quiescence authority. Native mode remains absent and G2
open. No worker/cgroup experiment, lifecycle, credential/cache inspection or runtime
change occurred. App/native/coverage/dependency gates N/A; no fresh15/201 code-gate
claim. Final scoped checks exit0: pinned Gitleaks8.30.1 archive/checksum/executable
identity and seven scans (three task documents/two collector revisions/two filtered
results),31 local links/anchors, seven active sections/unique ADRs/canonical casing,
protected review hash, unchanged app/probe/tests/dependencies/CI/roadmap/playbook/
prior research, expected SPEC/ADR/new-report-only diff and `git diff --check`.
Both archived collector hashes/exit manifests/results and0700/0600 evidence modes
verify; scoped results retained in durable document-gates.json. Full task diff
reviewed. New report/SPEC/ADR uncommitted; no package upgrade, fetched-source
execution, commit/push or phase advancement inferred. Native qualification open.

**Owner disposition:** “commit” authorizes this artifact/distribution-provenance
report and governance evidence commit only. No further investigation, lifecycle,
native implementation, push or phase advancement inferred; qualification remains open.

#### Pinned Moby semantic trace — 2026-10-29

Owner requested “continue” after `1bf0697`; clean `feat/p2-isolated-runner`, no
commit/push performed. Background primary-source researcher wrote only
`research/pi/21-p2-moby-pid-cgroup-trace.md` at immutable Moby release
0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c, plus exact vendored/related release
files. Existing historical runtime/artifact facts are inputs, not recollected.
No daemon requests, proc/worker/cgroup inspection, backend metadata collector or lifecycle
ran. New0700 durable key `moby-semantic-trace-h16z0w8z` retains starting context
hashes and original returned source report/hash before parent review additions.

Source-level chain now records numeric task PID caching/SetRunning/inspect, task
create/start/recovery/event transitions, init versus exec/docker-init, cgroup
parent/driver/OCI path and final rootless conversion. Parent independently fetches
exact-commit container.go RestoreTask, daemon.go restore branches, inspect.go,
state.go, oci_linux.go withCgroups/withRootless/Init ordering, rootless specconv,
go.mod and vendor/modules.txt. HTTP200 source text only, no execution/mainline
substitution. Vendored containerd clientv2.4.2/APIv1.12.0 both verified; this is
not selected server/shim byte equivalence despite matching version text.

**Material admission consequence:** inspect copies ctr.State.Pid, no fresh task
RPC/proc/pidfd. RestoreTask attaches a task without synchronizing persisted state;
surviving daemon restore branches do not refresh State.Pid. A repeated inspect
tuple/full ID/StartedAt/RestartCount cannot by itself establish fresh init identity
after recovery. StartedAt is daemon-captured container-start bookkeeping before
task creation, not kernel process birth. This is pinned-source behavior, not an
actual daemon crash/recovery experiment or new security/runtime bug claim.

**Cgroup consequence:** withCgroups computes conditional parent/systemd path before
withRootless; no v2 controllers clears final OCI resources/CgroupsPath. A nonempty
controller list still does not prove all required controllers. Loom source review
confirms backend preflight requires systemd/v2 and profile1 explicitly sets private
namespaces/Init=false, but leaves CgroupParent unset. Existing full config checks
are retained and reused, not mistaken for original kernel root/final OCI/delegation
evidence. No guessed docker-ID suffix or inferred controller/root path.

`docs/p2-kernel-observer-test-contract.md` now distinguishes release reference/
semantics from applicability to the different selected peer artifact, explicitly
adds cached/recovered PID and rootless-cleared-path future negatives, and rejects
StartedAt-as-birth reasoning. No interface/frame/schema, source/probe/test/fixture/
dependency/CI or production change. Future native admission, timed I/O/FD ownership,
physical experiment and gates remain unimplemented/unqualified; synthetic default
native-not-implemented is unchanged. No extra allowance or authority implied.

**Remaining owner/evidence joins:** selected peer's build/source applicability and
actual runtime/shim binaries/options; numeric PID/procfs and cgroup manager/mount/
namespace views; independent current init and originally assigned root; retained
handle/object lifecycle. Source semantics/repeated observations do not make this
atomic, exclude escaped/migrated writers or qualify reuse/reset/completion/G2.
No actual selected configuration read, state/fence transition, package install,
provider/SDK activation, signal, source build/execution or runtime effect.

Application/native/coverage/dependency gates are N/A for this four-document-only
slice; no prior test count presented as fresh. Parent source review completed;
final scoped checks exit0: pinned Gitleaks8.30.1 archive/checksum/executable
identity and four document scans,36 local links/anchors, seven active sections/
unique ADRs/canonical casing, protected review hash, unchanged app/probe/tests/
dependencies/CI/roadmap/playbook/prior research, expected three tracked document
updates/one report only, and `git diff --check`. Original returned report/hash
and0700/0600 durable evidence identities verified; document-gates.json retained.
Full task diff inspected; no guessed paths, raw diagnostics, native allowance or
source/artifact authority substitution. New source report, contract and SPEC/ADR
notes remain uncommitted; no phase advancement.

**Owner continuation:** “commit and continue” authorizes committing the pinned
source trace/contract clarification and implementing bounded synthetic control-
pipe input tests next. No native worker acquisition/observation, daemon request,
new lifecycle, selected-build waiver, push or phase advancement inferred.

#### Bounded synthetic control-input verification — 2026-10-29

Owner requested “commit and continue” with the four-file reader slice preserved
on `feat/p2-isolated-runner` at `a9b35da`. Reviewed reader, all callers (self-tests
only), fixtures and native-disabled entry before verification. Original intended
red remains in private durable key `observer-control-io-30drzatx`; fresh source,
hash, exact commands/exits and logs are separate under
`observer-control-final-i803842o` (0700 directory/0600 files).

Ordered gates on current source all pass: `bun --no-env-file run lint` and
`bun --no-env-file run check` exit0; `python3 -I -B -c` using built-in compile
without pycache exits0; `python3 -I -B research/pi/probes/p2-observer.py --self-test`
exits0,28 tests. Default/`--native`/`--self-test extra` invocations each exit2 with
only the fixed native-not-implemented result. Parent retains each real input pipe
and confirms supplied synthetic bytes remain unread, including with writer open.
`bun --no-env-file test --coverage` exits0:201 tests/2,957 assertions,95.88%
functions/91.73% lines, unchanged against portable baseline. `bun --no-env-file
run drill` exits0; `bun --no-env-file audit` exits0, no vulnerabilities among14
packages. Bun gates do not lint/typecheck/measure coverage of Python; Python syntax
and protocol/OS-seam self-tests are separate, not native worker qualification.

Temporary pinned scanner was absent. Restored only Gitleaks8.30.1 outside Loom
from official release assets; archive SHA256
551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb and
checksum-list SHA256
061476c21adaf5441516f96f185c1a4706a83cd6329b9b38762271b3d4a52fae match
prior pins. No dependency/package/runtime change. Final scoped checks exit0:
four pinned secret scans,33 local links/anchors, seven active sections/unique ADRs,
canonical casing, unchanged protected app/tests/config/lock/CI/review hash, retained
red/source identities and `git diff --check`. Reviewed all four changed files;
owner-authorized commit follows. No Docker, worker/proc/cgroup access,
mount restoration, lifecycle, provider/SDK, push or phase advancement occurred.

#### Post-commit synthetic boundary coverage — 2026-10-29

Verified reader slice committed as `665e5ce` under owner “commit and continue”.
Continuation adds only two tests at the already accepted read_from seam: deliver
two exactly8192-byte frames through a real self-owned pipe with acquire returning
before writer closure; expire the shared deadline during the handshake and prove
confirmation remains unread, further calls are poisoned and borrowed FD survives.
Both pass against the existing reader. No implementation change, new abstraction,
interface, dependency or manufactured red is needed to qualify existing behavior.

Fresh final source/hash and exact command/exit/log evidence is retained separately
under private key `observer-control-boundaries-4ryjmont`. All seven ordered command
groups exit0: no-env Bun lint, strict TS check, isolated Python built-in compile
without pycache,30 Python self-tests, portable201 tests/2,957 assertions with
unchanged95.88% function/91.73% line coverage, human-flow drill and dependency audit.
Three CLI refusal cases again exit2 with fixed native-not-implemented output and
supplied stdin untouched, writer still open. Source hash matches current bytes.
Python syntax/self-tests remain separate from Bun lint/types/coverage. Final scoped
checks exit0: four pinned secret scans,33 local links/anchors, seven active sections,
unique ADRs/canonical casing, protected review hash, unchanged app/test/config/lock/
CI identities, fresh source/evidence modes and `git diff --check`. AST comparison
with `665e5ce` confirms all non-test Python code unchanged. No native qualification
inferred; full continuation diff reviewed.

Continuation changes only this record/scope, ADR-028, observer contract and two
self-tests; production functions and even the reader implementation are unchanged
from `665e5ce`. No daemon request, process/worker/cgroup inspection, mount/container
lifecycle, provider/SDK activation, push or G2 closure. Leave these new changes
uncommitted. Selected-artifact/independent-init/original-root/retained-handle joins
remain the next native prerequisites, not facts established by more synthetic tests.

#### Synthetic FileSink sender — blocked transport join, 2026-10-29

Owner “commit and continue” commits verified boundary tests as `1162e0d`; clean
branch before this three-document/private-fixture continuation. New0700 durable
key `observer-sender-w3nxszo3` retains reader source snapshot/hash, initial context,
assert-based Bun sender/Python driver, commands/exits/logs and diagnostic revisions
as0600 files. No repository application/probe/test/config/dependency edits.

**Expected:** fragmented acquire is accepted before EOF; host writes confirmation
after the synthetic acquire reply, then awaits FileSink.end() without payload;
confirm+EOF exits0. A second case deliberately leaves input open and should produce
control-timeout/exit2. These are synthetic-only replies, not acquired worker handles.

**Actual:** private driver syntax compile without pycache exits0. Running
`bun --no-env-file <private-fixture>/sender.ts` exits1 on its first acquire assertion:
reader returns fixed `control-fd` instead of the expected synthetic acquire reply.
No confirmation/EOF success or second missing-EOF case ran. Preserve the failure;
do not call it a passing integration or attribute it to FileSink.end(payload),
which this sender does not use. Parent bounds stdout/stderr and its own child's
wall time, and closes/reaps only that fixture child on failure.

**Confirmed cause:** minimized self-owned-child descriptor diagnostic, two fresh
samples, reports valid=true, FIFO=false, socket=true, family=AF_UNIX,
kind=SOCK_STREAM, blockingBefore=true, blockingAfter=false. Driver owns stdin and
sets it nonblocking successfully. The reader rejects S_ISFIFO=false at admission;
no raw frame, OS exception or worker identity is exposed. Initial diagnostic had
an incorrect already-nonblocking expectation; original failed assertion/source/
log are separately retained before corrected and refined diagnostic passes.
Only the diagnostic wraps its own input to report family/type and detaches it;
the repository's reader still never opens/closes/duplicates or changes FD flags.

**Version/API evidence:** installed Bun1.4.4 (38afee6c8) and recorded Python3.15.2;
FileSink declaration in installed bun-types/s3.d.ts has write/flush/end return
counts/promises and end(Error?), not end(payload). Current official
[spawn docs](https://bun.sh/docs/runtime/child-process) describe stdin:"pipe"
as a FileSink, not a kernel FIFO promise; they are not selected-release source
proof. A limited official GitHub issue/PR search for socketpair/stdin returned
related discussions, including shell-specific pipe work, but no reviewed fix
for this installed transport/reader contract. No assertion of a new upstream bug,
full deduplication, source-byte equivalence or authorization to upgrade.

**Disposition:** stop at the descriptor contract. Existing FIFO implementation
and30 self-tests are unchanged, not rerun or recast as FileSink success. Supporting
only qualified AF_UNIX/SOCK_STREAM or retaining FIFO-only with an explicitly
chosen inherited-pipe sender is the next owner decision; no automatic broad socket
admission or custom bridge. Successful round-trip and withheld-EOF case remain
required and blocked. This is independent of native daemon/build/init/root/handle
prerequisites, and grants no additional lifecycle or G2/reuse/reset/completion.

New SPEC/ADR/contract notes remain uncommitted. App lint/types/test/coverage/drill/
dependency audit reruns N/A for this documentation/private-fixture-only delta;
prior `1162e0d` evidence stays historical. Final scoped checks exit0: three pinned
document scans and19 private-artifact scans,33 local links/anchors, seven active
sections/unique ADRs/canonical casing, protected review hash, unchanged production/
probe/test/config/lock/CI files, durable0700/0600 modes and original/refined evidence
hashes, both private Python drivers compile, and `git diff --check`. Original sender
rerun reproduces exit1/control-fd; that remains a required failed check, not a pass.
Reviewed the complete three-document diff. No provider/SDK, daemon/runtime request,
worker/proc/cgroup access, mount/container action, source execution from upstream,
install, push or publication.

#### Approved Unix stream control input — 2026-10-29

Owner answered “do what you recommend” to the explicit choice of nonblocking
AF_UNIX/SOCK_STREAM support alongside FIFOs, preserving FD ownership/deadlines and
the disabled native CLI. Starting branch `feat/p2-isolated-runner`, HEAD `1162e0d`,
three uncommitted sender-blocker documents preserved. New private0700 key
`observer-unix-stream-5fx3qz_8` retains starting diff/hashes, intended red source/
log/hash, final source snapshot and exact command/exit logs as0600 files.

Reader admission changes only: require a nonblocking FD; accept FIFO or inspect
an existing socket through an autodetected fileno view. Only AF_UNIX/SOCK_STREAM
with a peer is accepted; detach in finally on success/refusal/metadata errors.
No endpoint creation/dup/close/configuration or socket send/receive/connect/listen.
Reuse the existing byte-bound poll/os.read/frame path, same absolute deadline,
acquire-before-EOF and confirm-requires-EOF. No socket authentication or native
identity/acquisition guarantee is inferred from descriptor-kind admission.

Installed Python socket.py shim and release socketmodule.c at
[5e58eaad7c58df58dfa8ea549c87996e01dd1077](https://github.com/python/cpython/blob/5e58eaad7c58df58dfa8ea549c87996e01dd1077/Modules/socketmodule.c)
reviewed for constructor existing-FD detection, default-timeout initialization
and detach behavior. Source excerpts/digests retained, no fetched code executed.
Because a configured default timeout can cause constructor flag writes and failure
closure, refuse non-None socket default timeout before creating the view. Caller
keeps descriptor and process-wide default-timeout configuration stable during the
synchronous call; no concurrent-mutation guarantee or default reset is introduced.
No selected-build equivalence follows from upstream source review.

**Test-first:** one real self-owned Unix socketpair regression joins the existing
30 tests;31-test red has exactly one intended control-fd error against FIFO-only
logic, no import/fixture failure. Narrow admission turns it green.35 final tests
cover acquire/confirm/half-close, withheld EOF/trailing/truncated data, poisoning,
exact fstat/status/inheritability preservation on success/refusal/errors, rejected
blocking/datagram/seqpacket/AF_INET/unconnected sockets, non-None default timeout
and metadata exceptions. Negative fixtures are owned/unbound; no bind/listen/dial,
daemon/worker/cgroup FDs or runtime cleanup. OS metadata mocks stay at that seam.

**Final ordered gates:** no-env Bun lint and strict TS check exit0; isolated Python
built-in compile without pycache exit0; Python --self-test exit0,35 tests. Default,
--native and --self-test extra still exit2 with fixed native-not-implemented JSON
and unread supplied stdin while writer stays open. Copies of the exact original
FileSink sender/driver (hash-identical, not repaired) with the new reader snapshot
exit0: fragmented acquire returns before EOF; write then await end() yields confirm
and child exit0; confirm without end produces control-timeout and child exit2.
All responses explicitly synthetic and quiescenceQualified=false. Original failed
sender evidence remains unchanged, not overwritten or retroactively relabeled.

`bun --no-env-file test --coverage` exit0:201 tests/2,957 assertions,95.88% function/
91.73% line coverage, unchanged portable baseline. `bun --no-env-file run drill`
exit0; `bun --no-env-file audit` exit0, no vulnerabilities among14 packages. Bun
lint/types/coverage do not measure this Python module; its syntax/self-tests and
separate Bun/Python transport assertions are the actual probe evidence. Final
scoped gates exit0: four pinned document/probe secret scans and19 private-artifact
scans,33 local links/anchors, seven active sections/unique ADRs/canonical casing,
protected review hash, unchanged app/tests/config/lock/CI, red/final source hashes,
unchanged original sender/driver copies, private0700/0600 modes and
`git diff --check`. Native-entry AST is identical to `1162e0d`; read_from call
inspection confirms fileno-only socket views and no prohibited effect calls.
Full four-file diff reviewed; no full native observer proof inferred.

Changes remain limited to probe/self-tests, contract and SPEC/ADR notes. No app/
store/schema/public exports/dependency/config/CI or native CLI changes. Preserve
all earlier notes/evidence, unresolved inventory/pending actions and reset/reuse
fences. No container/mount/runtime operation, provider/SDK, privilege fallback,
commit/push/publication or G2 closure. Leave changes uncommitted for owner review.

#### Approved read-only daemon/runtime provenance — 2026-10-29

Owner explicitly approved the proposed provenance check after committed `aa0a6bb`;
clean `feat/p2-isolated-runner` before scope edits. Read research19–21, ADR-006/
ADR-028, retained reviewed collectors and roadmap P2 boundaries. New0700 evidence
key `selected-runtime-provenance-fmsp4o1d` retains starting context, copied/extended
collectors, source hashes, self-tests and sanitized result/command manifests as0600
files, plus an initially empty0700 tool HOME. No prior evidence changed.

**Executed:** compile private sources without pycache; `python3 -I -B
<evidence>/collect.py --self-test` exit0 (peer/proc/pidfd/hash groups,21 whitelisted
metadata/artifact checks including sentinel/non-ELF/symlink refusal). Collector
exit0, one no-HTTP diagnostic peer connection plus one GET /v1.56/version only.
Known /usr/bin artifact files read from controller and anchored daemon-root views;
all four present files match across those views, rootlesskit absent at that path.
Server version/component facts unchanged; reported peer SHA3a6132d4… still differs
from system dockerd32023e40…. PID/cgroup namespace objects match controller;
mount/user namespace objects differ. No runtime/shim/worker namespace join inferred.

**Targeted follow-up, within approved read-only scope:** when /usr/bin did not
identify the different peer image, update scope to allow one additional no-HTTP
reanchor and only fixed filenames beneath the actual executable parent. Path/
no-symlink synthetic self-check exits0 (10 cases); location collection exits0.
Retained proc exe and path file share device/inode/SHA256 before/after. Parent
matches controller-home prefix; filtered package owner absent does not by itself
prove universal package unownership. Only the five known sibling artifact names
are opened, never directory listings, children, cmdline/environ or a proc scan.

**Material finding:** peer-directory containerd/shim and runc bytes differ from
system packages; RootlessKit is present only in that peer directory among the
fixed paths. All four have embedded metadata vcs.modified=false, matching
already resolved containerd b7a25261…, runc29dd3dc2… and RootlessKit888c3189…
release revisions. Peer dockerd exposes Moby/v2 `(devel)` but no whitelisted full
VCS/linker revision. Standard `(devel)` was previously excluded by the filter, not
proved absent. System containerd AND shim still show v2.4.2+dirty at the same base;
that cannot be carried over as a fact about the unproven active dependency chain.

Historical ADR-006/G0 pack already records static Docker/extras29.9.2 under HOME/bin,
not the Arch package daemon. New home-prefix/fixed-sibling evidence is consistent
with that setup, but the redacting collector does not attest the exact install
pathname or archive members. The two recorded static-bundle hashes were explicitly
not independently authenticated. No package-archive or cache read/download was
used to manufacture build proof. Full facts/hashes/limits and handoff are in
`research/pi/22-p2-selected-runtime-artifacts.md`; contract links the distinction.

**Still blocked:** authoritative selected static-bundle source/build/download
evidence and current member-byte binding; actual active dependency process chain/
options; independent fresh init identity and originally assigned cgroup/final OCI/
delegation; mount/procfs/namespace joins and retained worker-handle qualification.
Matching clean VCS claims, sibling paths or reported versions do not close these.
No atomic socket-handler proof or fresh worker acquisition, migration/escape
exclusion, quiescence, reuse/reset/completion or G2 authority follows.

All three connections were daemon-only: two no-HTTP diagnostics plus one read-only
GET/version. Tools execute existing Go metadata inspection with GOENV off/local
toolchain/offline proxy+sumdb/private HOME, never inspected binaries.
No environment/arguments/credentials, /info/config/worker API, process enumeration,
container/mount action, runtime signals, permissions/install/upgrade, provider/SDK,
push or publication. App/native/coverage gates N/A for this four-document/private-
collector evidence slice, not fresh passes.

**Tool precondition correction:** initial final-validator exit1 expected an empty
tool HOME; Go1.27.3 had created local telemetry state despite GOTELEMETRY=off.
Retain the failed assertion, generated state and original collector/result hashes.
Installed source defaults missing mode to local (uploads disabled); no network
capture/upload proof collected. A separate new private HOME with explicit mode
off passes `go version` exit0 without counter/upload state. Only then add a mode
off file to the original collector-owned HOME for safe future reruns; no existing
user HOME/config/cache or original counter files are touched. Do not relabel initial
collection as telemetry-off. New source excerpts/guard/preflight manifests retained;
no daemon connection or runtime action added. This corrects the metadata-tool
assumption, not build provenance or native qualification. Final scoped checks exit0:
pinned scanner archive/checksum/executable identity, four document/20 private-artifact
secret scans,39 local links/anchors, seven active sections/unique ADRs/canonical
casing, unchanged app/probe/tests/config/lock/CI/earlier research and protected
review hash, exact source/self-test/collection/result manifests, private evidence
modes, explicit-off future guard and `git diff --check`. Preserve the initial failed
empty-HOME assertion and do not relabel original tool runs. Full four-file diff
reviewed. New report/governance/contract notes remain uncommitted; no phase closure.

#### Static-bundle publisher metadata — 2026-10-30

Owner “commit and continue” commits verified artifact research as `c57fc78`;
clean `feat/p2-isolated-runner` before this source-only continuation. Temporary
pinned Gitleaks tool was absent; restore8.30.1 outside Loom with the previously
pinned archive/checksum SHA identities, then re-scan exact prior document hashes
before commit. No repository dependency or Docker bundle download implied.

Research skill delegates primary-source legwork to one background researcher,
writing only `research/pi/23-p2-static-bundle-publisher-metadata.md`; parent owns
SPEC/ADR/contract and independent review. Private0700 key
`static-publisher-metadata-hcsusr6a` retains input/HEAD hashes, original returned
report/hash before edits, parent source/self-checks/request manifests/responses
and reviewed document identities as0600 files. G0/research22 hashes agree and
prior sources/roadmap/review identities remain unchanged.

**Research result:** current official static index lists both exact29.9.2 x86_64
archive filenames; archive HEADs200 give size/ETag/date, not SHA256/attestation.
Eight conventional checksum/signature candidates return404. Official install
Markdown and exact Moby release (assets empty) supply no matching static digest;
source archives and OCI metadata are not substitutions. Packaging-prefix lookups
return no matches; initial tags-page body withheld due absent Content-Length.
These are inspected-source limits, not universal absence or new upstream defects.

**Independent parent proof:** isolated compile/private metadata-reader self-check
exit0,8 cases (archive GET/foreign-host/credential refusal, no redirect, body bounds).
Parent request collector exit0,14 requests; separate bounded Markdown excerpt
check exit0, one request. Parent corroborates index, exact archive HEAD metadata,
eight candidate HEAD404s, Markdown absence of exact filenames/hashes and release
assets/body. Tags first page safely consumed despite absent length header:46,809
bytes/100 records/no29.9.2 name; closes only that page's read limitation. Largest
admitted body48,283 bytes. Retain exact source/body/result hashes, not raw archives.

**Explicit collection-limit exception:** researcher reports21 requests, including
repeats after header conversion errors; rendered docs were read before a post-read
approximately256KiB cap rejection. That fetch did not meet hard-reader policy and
is not used as documentary-content proof. Parent uses identity-encoded text/JSON,
hard256KiB+1 ceiling and no redirects, never repeats that oversized rendered page,
and uses official Markdown instead. Do not relabel the original exception as a
pass or claim compressed Content-Length proves decoded bounds. All archive
requests are HEAD-only, with no body read, extraction or execution. No Go tool,
daemon/socket/proc/cgroup/worker/cache/credentials or local runtime access.

**Disposition:** neither historical bundle SHA is authenticated by inspected
publisher records. Publisher identity/signature trust, exact static-file digest,
original-download history, source/build and archive-member/current-file binding
remain separate. Next owner is selected-build/distribution owner for an existing
authenticated record and verification basis. No improvised upload, package/archive
download, re-pin, runtime replacement, extra lifecycle or authority expansion.
Application/native/type/coverage/drill/dependency gates N/A for this research/
document-only slice, not fresh passes. Final scoped checks exit0: pinned scanner
archive/checksum/executable identity, four document/11 private-artifact secret
scans,37 local links/anchors, seven active sections/unique ADRs/canonical casing,
protected app/probe/tests/config/lock/CI/earlier research and old review hash,
original returned-report and parent source/result identities, private0700/0600
modes and `git diff --check`. Full four-file diff reviewed. Original oversized
text collection exception stays explicit, not turned into a pass. New report/
contract/SPEC/ADR notes uncommitted. No archive body or phase closure; G2 stays open.

#### Approved archive/member verification — 2026-10-30

Owner's “commit and continue” commits research23 as `6254b25`; clean branch before
scope edits. Explicit question then authorized only two official29.9.2 Docker/
extras archive downloads (~94MiB), recorded hashes and selected member comparison,
with no filesystem extraction, install/execute or daemon/worker/lifecycle work.
Read roadmap/active boundary and update all seven sections before verifier code.
New0700 key `static-member-verification-7mvsdobo` retains copied2026-10-29 artifact
snapshot/input hash, source, intended red, self-checks, commands/exits/results and
raw archives as0600 files; no old evidence overwritten.

**Test-first and guards:** inert parser returns no member result; intended
synthetic ELF digest acceptance assertion exits1. Guarded parser turns it green.
Isolated syntax compilation and assert-based self-check groups pass before any
GET: regular selected hash, unsafe paths/links/special metadata, missing/duplicate
targets, size/header/deadline/decoded bounds, gzip CRC, wrong compressed size/SHA,
fixed URLs and redirect refusal. Installed Python3.15.2 TarInfo dispatch source/
hash retained; _proc_member guard rejects extension records before metadata reads.
Streaming data never reaches extract/extractall, member-path writes or execution.

**Actual collection:** verifier exits0, result verified-against-recorded-snapshot,
exactly two GET attempts, no redirects/retries or alternative endpoints. HTTPS
Docker86,374,273 bytes hashes9ac22599…; extras12,013,420 bytes hashesf2663b23…,
both equal historical records before tar parsing. Total98,387,693 compressed bytes
under100MiB budget and free-space reserve check. Docker9 entries/235,673,600 decoded
bytes, extras4 entries/23,992,320; gzip completion/CRC checked. Bounds64KiB reads,
768MiB decoded per archive/256MiB member/64 entries,120-second overall and30-second
per-decode deadlines enforced. No payload trust or source-auth policy weakened.

All selected regular ELF members match the copied anchored snapshot: dockerd
3a6132d4…, containerd5e970f05…, shim7a0ed406…, runc6043541a… and RootlessKite4daafed….
Full digests/size/method/evidence are in
`research/pi/24-p2-static-bundle-member-verification.md`. This is comparison with
the2026-10-29 snapshot, no fresh runtime executable/process or namespace inspection.
No source/build/active-selection, original-download history, signature/attestation
or native worker qualification inferred. First-party HTTPS delivery/equal hashes
are the stated trust basis; metadata-only report23 remains historical.

Current publisher archive→recorded member byte continuity is now established;
actual runtime chain/options and init/original-cgroup/mount/procfs/delegation/
retained-handle gates remain. Native CLI disabled; unknown inventory/pending actions
and reuse/reset fences unchanged. No runtime/worker access, container/mount action,
signals, SDK/provider, Go/telemetry, push/publication or phase closure. Raw archives
are private nonexecutable evidence, not code/dependencies/commit candidates.

App/native/type/coverage/drill/dependency gates N/A for this private verifier/
document-only slice, not fresh passes. Final scoped checks exit0: pinned scanner
identity, four document/11 private-text secret scans,39 local links/anchors, seven
active sections/unique ADRs/canonical casing, unchanged app/probe/tests/config/
lock/CI/earlier research and protected review hash, exact red/self-test/source/
result/snapshot identities, independent compressed archive rehash, private modes,
no filesystem-extraction/execution call paths and `git diff --check`. Binary
archives are not secret-scanned or release-qualified. Full four-file diff reviewed;
leave new report/contract/SPEC/ADR notes uncommitted. No G2 or phase closure.

#### Approved daemon/containerd preflight — blocked, 2026-10-30

Owner “commit and continue” commits archive verification as `be19fc2`, clean
branch. Explicit question then authorizes only a bounded read-only daemon→
containerd diagnostic:64 daemon task entries/16 direct-child IDs, known owner/
parent/byte rechecks, no raw args/environment/memory or worker/shim/runc/lifecycle
access. Seven active sections updated before private collector implementation.
New0700 key `daemon-containerd-association-ncyh2vum` retains copied reviewed peer
helpers, verified member-result/input hashes, intended red/green, exact command/
exit/result manifests as0600 files. Prior artifacts and archives unchanged.

Inert identity parser produces intended synthetic assertion failure exit1; then
compile and assert-based self-check groups exit0: peer/proc/pidfd/hash readers,
comm-parentheses/PPID/starttime, strict ASCII child IDs/duplicates/size, owner/
parent/role filtering, task/child/symlink/deadline bounds. Secret source/input
preflight exits0 before any live access. Names are filters only; planned runtime
pidfd acquisition follows archive byte validation and requires final rechecks.

**Actual required check:** `python3 -I -B <evidence>/check.py` exits2, result
blocked at bounded-daemon-children, reason daemon-thread-bound. One zero-HTTP
socket connection. Control flow reaches task enumeration after preliminary
daemon owner/PID/proc/pidfd/expected executable byte guards, but does not reach
final revalidation or association. After64 validated task entries the next entry
triggers refusal before opening any thread directory/children file. No exact
thread count, child IDs, candidate proc/exe/pidfd/namespaces or worker objects read.
All collector-owned handles close; no signals or runtime mutations.

Report `research/pi/25-p2-daemon-containerd-association.md` preserves the blocked
JSON and methods/limits. The failure is the approved bound, not evidence of
external/missing runtime, tampering or a new upstream defect. No partial-list
selection, retry, increased limit, args/env workaround or recursive process walk.
Next owner may explicitly approve one larger finite bound (suggest256 task
entries, same16 child IDs/exclusions) or pause; no such approval inferred here.
Daemon/client/full-runtime/proc/pidfd/worker joins remain unproved. Native CLI,
inventory/pending actions/fences and G2 unchanged; no phase or authority closure.

App/native/type/coverage/drill/audit reruns N/A for this private diagnostic/
document-only slice, not fresh passes. Live exit2 remains a required failed check;
final scoped checks exit0: pinned scanner identity, four document/12 private-text
secret scans,39 local links/anchors, seven active sections/unique ADRs/canonical
casing, protected app/probe/tests/config/lock/CI/earlier research and review hash,
source/red/result/input identities, private modes, no signal/execution/unreviewed
helper-call paths and `git diff --check`. This does not pass the live exit2 bound
failure. Full four-file diff reviewed. No new archive/network download, Go/telemetry/
provider/SDK, mount/container activity, push or publication.
Leave new report/contract/SPEC/ADR notes uncommitted.

#### Explicit256-thread retry — blocked, 2026-10-30

Owner “commit and continue(Approved)” commits preserved research25 as `5cce786`
and approves exactly one further read-only attempt with256 task entries, same16
child IDs/all exclusions. Clean branch before new scope. Original64-bound source/
red/result/final hashes preserved. New0700 key `daemon-containerd-retry-sim5tg2d`
copies reviewed helpers, collector and verified member input, then retains new
source/red/self-test/command/exit/result/input manifests as0600 files.

**Minimal test-first delta:**65-thread synthetic acceptance fails against copied
64 guard (exit1, intended daemon-thread-bound). Single guard64→256 makes it pass;
exact256 acceptance/257 refusal plus all prior parser/role/owner/parent/pidfd/hash/
task/child/symlink/deadline groups pass. Syntax compile and source/input secret
preflight exit0. AST excluding self-tests proves that single task-bound constant
is the only non-test change; helper/member inputs unchanged. No loosening of
16-child/identity/effect guards or timeout. No live access during self-checks.

**Actual approved retry:** `python3 -I -B <evidence>/check.py` exits2, blocked at
bounded-daemon-children, reason daemon-thread-bound. One no-HTTP connection only.
Task enumerator encounters another entry after256 validated entries and stops
before individual thread directories/children files. No exact total count, child
IDs or runtime candidate/exe/pidfd/namespaces obtained. Preliminary daemon guards
were traversed, but final identity revalidation/association was not reached.
Collector-owned self/daemon handles close, no signal or state/config mutation.

`research/pi/26-p2-daemon-containerd-retry.md` records exact blocked JSON/method/
limits. Both64 and256 required live checks remain failed/blocked, not converted
into passes or erased by synthetic test success. No new runtime-selection,
external-containerd or malicious-thread-count inference. No worker/shim/runc
inspection, raw args/env/memory, recursive scan, Go/telemetry, archive payload
read/download, provider/SDK, mount/container activity or lifecycle allowance.

Single retry consumed; pause rather than automatically increase limits or use a
guessed locator. Further bounded discovery/observation needs explicit owner scope.
Native observer, pending actions/unknown inventory and reuse/reset/G2 fences remain
unchanged. No commit/push/publication or phase closure for new notes. App/native/
coverage/drill/audit reruns N/A for this private diagnostic/document-only slice,
not fresh passes. Final scoped checks exit0: pinned scanner identity, four
document/12 private-text secret scans,40 local links/anchors, seven active sections/
unique ADRs/canonical casing, protected app/probe/tests/config/lock/CI/earlier
research/review hash, source/red/result/input/original64 identities, one-constant
non-test AST change, private modes and `git diff --check`. Neither live exit2 is
turned into a pass. Full four-file diff reviewed; leave new report/contract/SPEC/
ADR evidence uncommitted. No additional retry, authority or G2/phase closure.

#### Single PID-file locator plan — source only, 2026-10-30

Owner “commit and continue” commits research26 as `14fa21c`, clean branch before
source-plan scope edits. No further process walk, increased bound or actual
PID-file inspection. Research-skill delegate writes only
`research/pi/27-p2-containerd-locator-contract.md`; parent owns independent source
review, contract and SPEC/ADR. Private0700 key `containerd-locator-plan-u0607joa`
retains both failure result copies/input hashes, original returned plan/hash,
parent bounded source collector/self-check/command/result/source identities and
exact-commit source text as0600 files. Old failures and protected sources unchanged.

**Pinned result:** Moby0367cbeb… main calls daemon/command, whose embedded/explicit
address/system-address paths precede managed supervision. Managed state base is
Join(ExecRoot,"containerd"); PID file is directly containerd.pid beneath it, not
the daemon runtime-state subdirectory. Dockerd's supervisor publishes cmd.Process.Pid
after child Start with pidfile.Write0644/non-atomic bytes, before health readiness.
It may reuse a positive live number at startup without spawning/rewriting, and
shutdown/restart can change/remove publication. This is source behavior only;
do not execute its signal/removal paths or grant that authority to the collector.

RootlessKit-default ExecRoot depends on nonempty actual XDG_RUNTIME_DIR. No
/run/user/UID fallback is synthesized by GetRuntimeDir; --rootless alone does not
set that premise. --exec-root, explicit/external/embedded mode, data-root and
DOCKER_CONTAINERD_ROOT distinctions remain conditional. No actual config/flags/
environment or view inspected; source formula does not select a deployed path.
PID-file number lives in publisher's PID view and is a locator, not identity,
client binding, readiness or cleanup proof. Parent requires exact owner-supplied/
approved view+absolute path and separate bounded-read/guarded-candidate scope
before any actual attempt; no guessed path sequence or PID arithmetic workaround.

**Independent source checks:** parent bounded reader syntax/self-check exits0
(reused8 request/bound/redirect checks plus an11-entry pinned-path manifest check).
Collector exits0,11 HTTP200 text/plain identity-encoded/no-redirect sources,
802–41,533 bytes, each below hard256KiB+1 ceiling. Review confirms writer/timing/
format/mode, init branch ordering, state/exec-root formulas, rootless defaults and
live-number startup reuse/health/cleanup limitations. Private source hashes retained;
no fetched code compiled/executed. Supervisor syscall helper/deployment namespace
flags are not inferred from call-site arguments; actual child views remain open.

**Delegate exceptions:**22 attempted requests exceeded the approximate16 budget;
initial3 fetch attempts cannot be certified against streaming cap, and a prior
AbortSignal setup failed before dispatch. Report preserves these limitations;
bounded parent review does not retroactively pass original collection constraints.
No runtime/PID-file/proc/cgroup/worker, environment/args/config/cache/credential,
Go/SDK/provider, archive/package download, install, permission change, container/
mount or lifecycle work. App/native/coverage/drill/dependency gates N/A for this
source-plan/document-only slice, not fresh passes. Final scoped checks exit0:
pinned scanner identity; four document/24 private-text secret scans;42 local links/
anchors; seven active sections/unique ADRs/canonical casing; protected input/review
hashes; original return/source/command/result identities; unchanged64/256 failures;
0700/0600 modes; offline reader self-test and `git diff --check`. Full four-file
diff reviewed; collection exceptions remain recorded, not waived. Final document
hashes retained privately. New report/contract/SPEC/ADR notes uncommitted;
no further inspection allowance, commit/push/publication or G2/phase closure.

#### Approved autonomous locator discovery — blocked, 2026-10-30

After plan commit `b15b72b`, owner “start” approves narrow autonomous effective
exec-root/filesystem-view discovery plus one bounded locator/candidate check.
Scope updated in all seven sections before private collector work. Starting tree
clean on feat/p2-isolated-runner; no task push/merge. New private0700 key
`containerd-locator-discovery-p63hoi94` copies prior expected-member/helpers and
preserves source/input/protected hashes, intended reds, tests, commands and results
as0600 files. Earlier64/256 failures and research27 exceptions remain unchanged.

Root-view opener acceptance first fails on inert implementation, then passes
success/permission-refusal assertions plus prior safety tests. AST excludes live
task/child/launch-metadata access from this first capability preflight. Temporary
Gitleaks8.30.1 absent: restore the same pinned release/checksums outside Loom,
verify recorded archive/checksum hashes and executable member bytes; no project
dependency/runtime installation. Scoped secret preflight passes before live work.

**Capability command:** `python3 -I -B <evidence>/view.py` exits0, anchored daemon
root accessible, no launch metadata/PID file read. It does not establish effective
exec-root, a current containerd identity or permission for generic filesystem work.
Six subsequent bounded exact-revision source/index requests (HTTP200, identity,
no redirects,256KiB+1 cap) confirm RootlessKit/honorXDG/config-default semantics;
no fetched source executes. Original pinned path/writer sources are reused.

Separate launch-parser acceptance fails inert implementation first. Full isolated
compile/self-tests then pass old helper/identity/boundary groups and new bounded
NUL/flag/default/path/config/PID/regular-file/owner/write/ACL/symlink/FIFO/hardlink/
change/overflow guards. Live AST has no task/child walk. Raw argv/environment/config
bytes are restricted to collector memory, never logs or artifacts. Before config
content require an anchored no-symlink trusted path; missing configuration refuses
rather than inferring historical absence. One locator/candidate only if reached.

**Discovery command:** `python3 -I -B <evidence>/check.py` exits2, blocked at
daemon-configuration/reason ENOENT. Actual bounded filtered launch inputs parse;
RootlessKit defaults apply, no explicit exec-root flag. Resolution of the derived
config path fails, exact missing component unknown. No configuration content,
PID file, containerd executable/pidfd/namespaces or workers inspected. Final
end-to-end identity revalidation is not reached; preliminary anchor guards do not
become association proof. Collector-owned handles close. Both staged commands use
one zero-HTTP socket connection each, no process walk, signals or runtime changes.

Research28 and current observer contract record this refusal. Effective startup
configuration/exec-root remains unproved: current ENOENT is not evidence of startup
absence, missing runtime or missing PID file. No fallback, alternate view/path or
retry. Next separate decision may permit a default-derived candidate diagnostic
with explicit configuration-history uncertainty, or supply stronger layout input.
No new attempt authorized here. Native/G2/inventory/action/reset fences unchanged;
app/native/coverage/drill/dependency checks N/A for private diagnostic/docs, not
fresh passes. Final scoped gates exit0: pinned scanner identities; four document/
30 private-text secret scans;43 local links/anchors; seven active sections/unique
ADRs/canonical casing; protected input/review hashes; source/red/command/result
identities; unchanged prior failures/identity/executable guards; private modes;
offline self-tests and `git diff --check`. Full diff reviewed, final document
hashes retained privately. Discovery exit2 remains blocked, not passed. New notes
uncommitted, no publication or further inspection/retry authority.

#### Process-identity prior-art research — 2026-10-30

**Correction:** the association-plan record below supersedes this entry's broad
no-persistence/adoption and pidfd-path claims. OpenCode supports persistent PTY
handoff; OMP ptree can use its native Process API. Neither a spawn handle, shared
cgroup nor peer credentials alone closes all identity/association/containment joins.

Owner asked how the PID association problem is handled elsewhere, naming OMP and
OpenCode. Seven-section research-only scope and ADR-028 entry added before work; no
runtime/PID-file/proc/cgroup/socket/worker read, no locator attempt, no
implementation, dependency, provider or lifecycle change. Two delegates read
bounded public source at pinned commits: OpenCode `872f694b` (`dev`, v2.2.4), OMP
`6a86df8539fccf3ad7818081266e554022fc21bc` (`main`). Parent independently fetched
and verified four files (OpenCode spawner 22,067 B and PTY daemon 25,732 B; OMP
`ptree.ts` 24,802 B and `pi-shell/process.rs` 62,217 B) and checked every
load-bearing claim: `groups`/`killGroups`/`kill(-pid)`, `service.json`+`ping`/`pong`,
`Bun.spawn` detached passthrough, subreaper `prctl(36,1,…)`, pidfd+start-time,
two-wave re-walked tree kill, self-pgid guard and the #7452 recycled-PID regression.
Local `systemd.service(5)` v262 evidence: PID files "should be avoided", `PIDFile=`
requires service membership, `ExitType=cgroup` tracks until the last process exits.

**Material finding:** both harnesses hold spawn-time handles and persist no PID;
neither re-identifies or adopts processes after its own death, and neither uses
`SO_PEERCRED` or cgroups. Their designs therefore do **not** validate attaching to
a foreign runtime — Loom's requirement is stricter than either. Report
`research/pi/30-p2-process-identity-prior-art.md` records the comparison, gaps and a
proposal-only recommendation (be the supervisor; otherwise require kernel-anchored
association; anchor containment in a group; do not persist PIDs for adoption).
Delegate-read-only files and unread `opencode serve`/Rust daemon paths are labelled
unverified, not inferred. Documentation only: no code, test, dependency, CI, runtime
or evidence change; prior refusals immutable; G2/fences unchanged.

Final scoped gates exit0: pinned scanner over changed documents, local links/anchors,
seven active sections, unique ADRs, canonical casing, protected review identity and
`git diff --check`. Application/native/coverage/dependency gates N/A to this
documentation slice. New notes uncommitted, no publication or phase closure.

#### Selected-runtime association plan — source only, 2026-10-30

Owner “Start” selects the proposed source-only course, not a live retry. Seven
active sections updated before work; starting documentation hashes/diff retained.
Research30 corrects unsupported whole-project absence claims, spawn-handle
containment, same-UID peer identity, cgroup atomicity and OMP native-helper coverage.
No Docker supervision redesign or runtime ownership/recovery change is made.

Report31 traces pinned Moby config→client→ordinary Unix dial and the embedded
in-memory override. Parent independently re-fetches six files at full Moby commit
0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c and confirms five delegate overlaps.
Key fact: `fillContainerdInfo` exposes configured address/namespaces; router strips
Containerd only below API1.46, so pinned API1.56 supports metadata discovery.
Embedded mode retains that address but overrides the client transport; no current
branch, downstream peer or actual handler is proven. gRPC lazy/reconnect behavior
means stable address is not continuous process identity. No sufficient supported
read-only active-peer binding interface was established by inspected source.

Smallest later proposal is one fixed bounded `/v1.56/info` GET, metadata only, after
explicit approval of exact Docker endpoint/view, daemon reanchoring and transient
full-response handling. Report specifies one connection/request,15-second internal/
25-second outer deadlines,16KiB headers/256KiB body bounds, allowlisted extraction,
sanitized evidence, no second dial or raw body retention and required offline
collector regressions. No collector implemented or tests/live request run here.
No field/peer/cgroup observation can set runtime-selection/native/G2/quiescence/
reuse/reset/completion authority. Actual transport correlation remains a blocker.

Public collection only: delegate12 successful requests; parent seven pinned-source
requests (six200/one old-router404), two man7 snapshot200s and one tag-lookup422.
Identity encoding, no redirects,20-second timeout/256KiB+1 bounds. Local unix/pidfd
manual entries unavailable; mutable man7 docs labelled, not kernel-revision proof.
No source execution, installation, runtime/proc/socket/cgroup/PID-file/worker read,
process walk or lifecycle change. Prior evidence/refusals preserved. Final scoped
gates exit0: five document/12 private-text verified Gitleaks8.30.1 scans;51 local
links/anchors; seven active sections/28 unique ADRs/canonical casing; unchanged
protected review and research25–29/probe bytes; source hashes/bounds/private modes;
`git diff --check`. Full task diff reviewed; final document hashes retained privately.
App/native/typecheck/coverage/dependency/collector checks N/A/not run.
Notes uncommitted, no publication/human approval or phase closure.

#### Upstream evidence-contract draft execution — 2026-11-04

Owner “commit and continue” commits report39 as `676e15c`, selects source/design-only
direction2. Report40 asks documented existing mechanisms first, separating Bun
same-owned Unix credential/descriptor lifecycle/pre-send HTTP/upgrade from Moby
initialized primary client/startup construction/lifetime, not current feature map.
No prescribed FFI/raw-pointer/endpoint/wire schema, proxy or new attestation trust.
Authenticated source-qualified daemon assertions can be evidence but cannot establish
their own authenticity; controller still owns handler/launch/worker qualification.
Two sanitized maintainer-question drafts, not bug reports or permission to publish.

Parent Moby queries page1/per_page3: embedded-containerd31, introspection78,
containerd peer273, introspection closed64; only returned first3 each reviewed.
Issue53900 open/config customization; PR53946 open/unmerged/config drop-ins, not
client identity contracts. Detail bodies read, not PR code/tests or selected behavior.
Delegate Bun page1/per_page5 searches: SO_PEERCRED0, getPeerCredentials0,
getsockopt unix43, socket fd close2001 (1000-result window). Both states eligible,
only returned open PRs reviewed; no closed-only Bun pass. PR45156 half-close and
PR44172 cluster wrong-kind ownership are adjacent, not connected-client credential
solutions. Parent re-fetches both critical PR bodies; description/status fields
match, author assertions/test/novelty claims remain unverified. No global absence,
exhaustive dedup, shipped support or novelty assertion; all pagination/rate limits
and search timestamps retained. No429/fetch failure recorded; all returned
incomplete_results false is not completeness of this review.

Parent8/delegate6 bounded public responses, no auth/env/proxy/cache discovery;
identity/no redirects/20-second operation timeouts/256KiB ceiling. Pinned source/
scanner retained; current discussions do not alter pins or prior findings.
`python3 -I -B /tmp/opencode/loom-upstream-contract/validate.py` exits0: four
document/25 private-text verified Gitleaks8.30.1 scans;63 local links/anchors/two
source citation ranges;156 protected tracked hashes; eight parent/six delegate
response hashes, two independent PR description/status matches/two reused pinned
source hashes; seven active sections/29 unique ADRs/Proposed status/canonical casing,
private modes and `git diff --check`. Same six exact previously verified SHA256
exceptions scoped to starting manifest only/default rules elsewhere; sanitized
draft blocks checked for local path/account leakage, public raw responses private.
Full diff reviewed; final document hashes retained/separately scanned after recheck.
Limits/pagination/unexecuted author assertions not converted to completeness or
functional passes. No submission/maintainer-message/upstream patch, runtime/
artifact/live/process/manager/FD/socket/config/env/credential/cache/user-data
inspection, new runtime connection, FFI/source execution/build/install, lifecycle/
provisioning/spend/commit/push/publication, G2/phase/authority changes. App lint/
typecheck/tests/coverage/dependency/native gates N/A (source/design documents).

#### Direct-sandbox workaround plan execution — 2026-12-10

Added `research/pi/44-p2-direct-sandbox-workaround-plan.md`, Proposed
[ADR-031](decisions.md#adr-031---2026-12-10-direct-sandbox-workaround-and-gpg-verified-image-plan),
seven active-phase SPEC sections, and observer-contract pointer. Documented
WP-0–WP-2 (host check + spike, GPG-signed Bun rootfs/image + frozen-DB scan,
R-15 `DomainBackend` seam + direct-child driver) plus the `ADR-006` fallback.
Verification: `bun run lint` (`biome check .`, 39 files), `git diff --check`,
and Python doc validation (91 local links/anchors/line-ranges excluding
external `../I2P/README.md`, 31 unique ADRs, 7 active sections) pass. App
typecheck/tests/coverage/dependency audit N/A (docs only); `gitleaks` absent
in `PATH` (limitation recorded). No commit/push or authority change.

#### WP-2b-4 artifact-pinning execution — 2026-12-11

Test-first: tamper/wrong-pin tests failed (missing exports), then implemented
`directRootfsManifest` (regular files only, path-part order, streamed reads)
and `canonicalJsonSha256` in `src/runner-direct.ts`; preflight requires
manifest == admitted `artifactDigest` and optional seccomp pin match, before
admission. JS manifest verified byte-equal to WP-1g evidence hash
`6883facd…` on the real stripped rootfs (string-sort initially mismatched —
path-part ordering fixed it, recorded). Lab eval updated to compute real
pins; pass-path still mount-blocked. Verification: targeted runner-direct
9 pass; lint exit 0 (43 files); typecheck exit 0; full suite **217 pass/0
fail**, coverage 94.74%/91.15%; drill/audit/diff-check exit 0. Committed as 5eca0d2.

#### Golden takeover/tamper variants execution — 2026-12-13

Portable golden extended (in `bun run drill` → CI): `--takeover` closes
and reopens the store between enqueue and dispatch — resume point and
pending intent intact, dispatch proceeds once (`takeover:true`);
`--tampered-after-commit` changes artifact bytes after the review commit
— reopened store shows recorded evidence unchanged while current hash
mismatches (`tamper-detected`). Drill lanes: human-flow, verified-fixture,
fenced, verified-fixture(takeover), tamper-detected — all exit 0. Still
portable-fixture evidence; physical crash and headless/provider entry
items unchanged.

#### Standard golden execution — 2026-12-13

`tests/evals/p3-standard-golden.ts` (in `bun run drill` → CI): two
sequential intents with an implement-commit evidence binding after step 1,
store close/reopen takeover between steps (step-1 applied + step-2 pending
intact), between-step tamper detected and restored before dispatch,
step-2 append, review commit bound to final hash. Output:
`{"outcome":"verified-standard","steps":2,"dispatches":2,"durationMs":26,
evidenceRefs:[file:candidate.txt@sha256:3718834f…]}` (duration is fixture
wall time, not a baseline claim). Portable-fixture evidence; greenfield
variant and repeated-golden baselines remain G3 work.

#### Product demonstration execution — 2026-12-13

`tests/evals/p3-product-demo.ts` (in drill → CI): idea → plan → two-step
implementation → step-2 crash after effect (intent `unknown`) → fresh
operator reopen + host byte verification → human reconciliation to
`applied` → review commit → evidence package written and re-read/re-verified
(`demo-verified`, dispatches 2). Portable-fixture arc; physical-crash and
real-`crun` evidence remain the separate lab harnesses recorded above.

#### Memory/retrieval slice — implementation packet (ADR-032 Accepted)

ADR-032 accepted 2026-12-13 (owner review of `226084e`) with residuals
2–4 below carried as requirements. This packet completes the seven
sections for the slice; schema/code follow only after it.

1. **Objective/scope.** Store-owned R-24 memory: write/classify, approve,
   quarantine/de-flag (human governance), bounded scope-checked retrieval
   with receipts. No retrieval-to-writable-context path in this slice.
2. **Environment/upstream.** Existing SQLite store (schema v7), grants,
   native actions/verdicts, `checkedEvidence` prefixes. No new dependency.
   R-24 heuristics stay dumb and visible (no ML classifier).
3. **Architecture/files.** Schema v8 migration in `src/store.ts`:
   `memory_records` (immutable: id, author run/thread, scope_type/id,
   classification, instruction_bearing derived flag, body, body_hash,
   provenance evidence_ref, created_at), `memory_transitions` (append-only:
   created/approved/quarantined/promoted-back/de-flagged + actor/evidence),
   `memory_read_receipts` (reader run/thread, memory id, evidence_ref),
   append-only triggers mirroring existing ledger tables. New
   `src/memory.ts` (exported via `src/index.ts`): `writeMemory`,
   `approveMemory`, `quarantineMemory`, `deFlagMemory`, `retrieveMemory`.
   Visibility derives **only** from {created, approved, quarantined,
   promoted-back} latest transition (residual 2); instruction-bearing is a
   separate derived flag a de-flag transition clears without touching
   visibility. Thread retrieval requires `record.runId === caller.runId`
   AND scope `thread:<caller.threadId>` (residual 4).
4. **Test matrix (test-first).** Migration v7→v8 preserves facts/guards;
   thread write+own-read; run/org pending invisible until approved;
   scope mismatch denied; unapproved cross-run write AND read denied;
   secret-shaped denied (pattern class only, no body stored); instruction
   heuristic flags sticky and de-flag by non-human refused; quarantine by
   human after author run killed/lease-expired succeeds (residual 3) while
   ordinary writes still pass `writeGate`; de-flag never changes visibility;
   bounds (8192 B body, 20/32 KiB defaults, 100/128 KiB ceilings) rejected
   not truncated; org/cross-run reads append receipts; provenance missing
   or non-`trace:action:…` rejected; records/transitions immutable.
5. **Security/observability.** Caller-side classification may only raise
   scrutiny (heuristics can upgrade fact→instruction-bearing, never
   downgrade); secret patterns matched at write for all scopes; governance
   transitions require human actor + allowed verdict in the *caller's* run
   (never author-run lease/kill state, residual 3) and destination-run
   grants (≤24 h) for cross-run access; every retrieval of org/cross-run
   records appends a receipt in the same transaction.
6. **Blast radius/rollback.** Additive v8 tables only; no existing table
   rewrites. Rollback = revert code; migration is forward-only in the
   existing style (downgrade not supported — tables stay inert if unused).
7. **DoD commands.** Red tests first (named cases above), then
   `bun run lint`, `bun run check`, `bun test --coverage` (compare with
   recorded baseline), `bun run drill`, `bun audit`, checksum-verified
   gitleaks on the candidate, `git diff --check`; record exact results in
   the execution log. Memory cannot override transition facts at any point.

#### Budget-metered demo execution — 2026-12-13

`p3-product-demo.ts --budget` (11th drill lane → CI): tool-calls limit 2
drawn by relay admission per dispatch (`budgetUsed:2`), cost-tokens limit
explicitly null recorded in the evidence package; post-completion probe
draw returns over-limit (`budgetExhausted:true`). Manual adapter draws
were removed during development — relay's effect gate already draws, and
double-drawing correctly denied step 2 at admission (caught by this lane).

#### Consolidation-in-demo execution — 2026-12-13

`p3-product-demo.ts --memory --consolidate` (17th drill lane → CI): a
second approved run-scope record is merged by a consolidator-owned run
(own lease/run) into the demo memory record — same scope, flags
propagated — then re-approved and retrieved at step-2 dispatch
(`consolidated:true`), all inside the crash/reconcile arc.

#### Memory-in-demo execution — 2026-12-13

`p3-product-demo.ts --memory` (10th drill lane → CI): after step-1 commit,
host writes run-scope memory `demo-mem` (provenance = step-1 action),
human-approves it, and step-2 dispatch retrieves it host-side before the
crash/reconcile arc — `demo-verified` with `memoryRetrieved:true`, final
candidate hash unchanged (`783b9927…`). Retrieval here is same-run approved
scope (no receipt required); org/cross-run receipt paths remain unit-tested
in `tests/memory.test.ts`.

#### Memory slice execution — 2026-12-13

Implemented ADR-032 packet test-first (`tests/memory.test.ts`, 9 tests,
later 11 with consolidation): `consolidateMemory` added — consolidator
lease-owner gated, same-scope merge only (elevation refused), instruction
flag propagates (never de-flagged by consolidation), secret-shaped merged
bodies denied with receipt. CLI surface added: `loom memory write|retrieve` supervisor commands
(ctx/lease discipline as other commands), later completed with
`approve|quarantine|de-flag|consolidate` subcommands (human-verdict and
consolidator-lease discipline enforced in the store APIs; CLI consolidate
covered incl. non-consolidator denial; read-only `loom memory
blast-radius` subcommand lists receipt readers, absent DB stays absent).
Blast-radius follow-up:
`memoryBlastRadius` lists reader runs/threads from read receipts;
`promoteMemory` (+ CLI `promote`) returns quarantined records to approved
via human governance with history retained;
cross-run run-scope reads are grant-gated and receipt-logged (12 memory
tests, suite 247 pass).
schema v8 (`memory_records`/`memory_transitions`/`memory_read_receipts`/
`memory_denials`, append-only triggers; v7→v8 migration in the existing
chain, `user_version` 8) and store APIs `writeMemory`, `approveMemory`,
`quarantineMemory`, `deFlagMemory`, `retrieveMemory` (exported via index).
Covered: thread own-scope visibility + cross-thread denial, run pending→
approved visibility, org grant-gated write/read with receipts, secret-shaped
hard-deny (pattern-class receipt only), sticky instruction flag with
human-only de-flag orthogonal to visibility, human quarantine after author
lease expiry while ordinary writes stay lease-gated, body/retrieval bounds
rejected not truncated, provenance must name an existing `trace:action:…`,
append-only immutability. Implementation lives in `src/store.ts` (packet
said new `src/memory.ts`; store owns the ledger helpers — recorded
deviation). Gates: lint/typecheck pass; **241 pass/0 fail** (16 files),
coverage 95.23%/91.33%; drill (9 lanes) pass; `bun audit` clean; gitleaks
8.30.1 (checksum-verified `551f6fc8…`/`88f91962…`): git mode 175 commits
no leaks + `--no-git` working tree no leaks after allow-marking the
synthetic denial-test fixture. Scan DB validity unchanged (NextUpdate
2026-12-14T07:11:10Z).

#### Per-task deadlines execution — 2026-12-13

Schema v11 (`tasks.deadline_ms` nullable): `createTask` validates the
bound; `claimTask` denies past-deadline claims; completion facts remain
recordable. Test-first case in `tests/tasks.test.ts` (expired claim
denied, invalid bounds rejected, view exposes deadlineMs); CLI
`--deadline-ms` on `task create` covered incl. past-deadline claim denial.
Existing schema-version expectations updated to v11.

#### Roles/parallelism execution — 2026-12-13

Schema v10 (`tasks.role` planner/developer/reviewer/worker +
append-only `task_claims`) and APIs: `claimTask` (ready-only, running-count
bound `maxParallel`, claim-actor ownership), actor-aware `completeTask`
(reviewer segregation: completer ≠ dependency implementers), creation
bounds depth ≤8 / fan-out ≤16 dependents. Test-first
(`tests/tasks.test.ts` 5 cases) + drill lane `p3-roles.ts`
(`roles-verified`, 13 lanes total). Suite 255 pass, CLI `loom task
create|claim|complete|list` added after (dependency denial covered).
Deadline inheritance
remains via run/domain deadlines (no per-task deadline column this slice).

#### Task graph slice execution — 2026-12-13

Schema v9 (`tasks`, `task_dependencies`, `task_events`; append-only
triggers; migration chain + `user_version` 9 with existing expectations
updated) and APIs `createTask`/`completeTask`/`listTasks`/`getTask`
(dependency-gated completion, derived ready state, same-run enforcement,
unknown/self-dependency rejected). Test-first (`tests/tasks.test.ts`,
3 cases) plus drill lane `p3-task-graph.ts`: chain plan→(implement‖side)
→review, early completion refused, takeover reopen mid-graph,
`tasks-verified` (12 drill lanes total). Tasks are runtime execution
records linked by evidenceRefs — no dual-write of framework truth.
Suite 253 pass at implementation; lint/typecheck/audit clean.

#### Pre-merge review fixes execution — 2026-12-13

Addressed owner review findings 1–5 on `feat/p3-memory-demo`: removed
`includePending` (pending/quarantined never retrievable; `getMemory`
added for governance inspection), killed-run retrieval denied, memory
grants capped at 24 h in `createGrant`; consolidation requires approved
source+target and persists caller (consolidator) authorship; governance
transitions enforce state (approve←pending, promote←quarantined,
de-flag←flagged), consume the approval action via `recordFinish`
(one verdict = one step, outcome must be pending), and reject killed
caller runs except quarantine; denial receipts now written only after
`writeGate`/grant preflight; CLI surfaces memory error prefixes and the
usage header includes `memory`. Suite 249+ tests green (see gates at
commit). G3 remains open per review (entry-gate items unchanged). Follow-up
(2026-12-13): gitleaks 8.30.1 rerun on the candidate tree — git mode and
`--no-git` both clean after allow-marking two synthetic denial-test
fixtures and fingerprinted `.gitleaksignore` entries for their historical
blobs; P4 entry-gate paragraph added and P3-entry supersession annotated
post-review (R-001), matrix enumeration + handoff qualifier in gate text
(R-003), baseline wording corrected (R-004).

#### Greenfield-on-crun execution — 2026-12-13

Lab harness `research/pi/probes/p3-crash-golden/greenfield-crun.ts`:
two-intent greenfield (candidate + notes) executed by sequential real
`crun` domains from an empty workspace; both applied, hashes identical to
the portable greenfield lane (`16f4c19a…`, `0e5586d1…`), no leftover
leaf. Raw-adapter limits as before (ext4 proof bypassed).

#### Demo physical-crash execution — 2026-12-13

Lab harness `research/pi/probes/p3-crash-golden/demo-crash.ts` (not a CI
gate): two-step demo on real `crun`; step-2 adapter SIGKILLed after the
append landed (hash `783b9927…`, same final hash as the portable demo),
container orphaned. Fresh-process phase 2: intent `dispatched` (1
attempt), host-verified bytes, orphan leaf drained + `crun delete`,
human reconciliation to `applied` with hash evidence, no leftover leaf.
Raw-adapter harness still bypasses the ext4 workspace proof.

#### Repeated-golden baseline execution — 2026-12-13

`bun run baseline` (`tests/evals/p3-baseline.ts`, not a CI gate): 3 reps
each of small/standard/greenfield/demo/demo-memory/demo-tasks/
demo-memory-tasks/demo-budget-memory asserting stable outcome + dispatch
counts. Latest result: medians 27/27/26/25/28/28/29/27 ms,
failedAttempts 0 (every rep exited 0 under assertion; intervention counts
are lane-design expected values, not measured), interventionsPerRun
0/1/1/1/1/1/1/1, cost
`unpriced-synthetic` (explicit, never free). These are fixture wall times
on this host, a starting baseline only; G3 repeat evidence with real
durations/costs remains pending. The demo `--tasks` lane (14th drill
lane) drives planner/developer/reviewer tasks through the
crash/reconcile arc with all 3 completed; combined `--memory --tasks`
lane (15th) composes both in one run, and `--memory --budget` (16th)
proves flag independence under a binding cap (`budgetUsed==2`).

#### Verifier-failure negative golden — 2026-12-13

`p3-offline-golden.ts --verifier-fails` in drill: independent check throws
after dispatch; no completion recorded and the run remains at the plan
commit (`verifier-failed-closed`, dispatches 1). Small-golden outputs now
carry `durationMs` alongside dispatches (single-run fixture timings
~21–27 ms; not a baseline until repeated — cost/intervention baselines
remain G3 work).

#### Greenfield golden execution — 2026-12-13

`tests/evals/p3-greenfield-golden.ts` (in `bun run drill` → CI): empty
workspace precondition asserted; two creations (candidate, notes) with
implement-commit binding after step 1, takeover reopen between steps,
review commit binding both hashes. Output:
`{"outcome":"verified-greenfield","artifacts":2,"dispatches":2,...}`.
Small/standard/greenfield portable goldens now all run in drill.
Repeated-golden baselines (cost/duration/intervention records across
repeats) and negative runbooks remain G3 work.

#### Physical crash golden execution — 2026-12-13

Lab harness `research/pi/probes/p3-crash-golden/crash-golden.ts` (not a CI
gate): phase 1 adapter SIGKILLs itself after the in-container candidate
landed and was hash-verified (`605d6989…`, same hash as portable golden),
before relay records the outcome. Phase 2 (fresh process, reopened store):
intent `dispatched` with 1 attempt, relay refuses with
`reconciliation`, **0** further dispatches. No leftover leaf. This proves
crash-window fencing on real `crun` execution; the raw-adapter harness
still bypasses `runDirectDomain`'s ext4 workspace proof (tmp work dir +
ACLs), as with the earlier direct variant.

#### Launch metering execution — 2026-12-13

`runDirectDomain` draws one `tool-calls` unit (evidence
`trace:direct-launch:<domainId>`) after preflight and before admission;
over-limit or unconfigured budgets fail closed as `budget` with no domain
admitted. (Admission's own authorize draw adds a second unit per launch —
budgets must cover both.) Charge-per-attempt semantics (review R-002): a
successful launch draw stays spent even if admission then denies (busy,
lease, policy) — no refund; over-limit draws do not increment but write a
breach audit, while unconfigured budgets throw with no audit row.
When a `time-ms` budget is configured, actuals are recorded post-stop via
`recordUsage` for spawned-and-created launches only, measured from
post-preflight launch to drain (admitted-but-unspawned attempts record no
time actuals; over-cap actuals audit only and never withhold a candidate,
while a metering *failure* fails the launch closed — candidate null,
covered by test). Test-first in `tests/runner-direct.test.ts` (exhausted,
unconfigured, within-limit launches delivering domain+candidate+stopped,
time-ms actuals, metering-failure withholding). Relay admission draws in
goldens are unchanged (separate path).

#### G3 closure recording — 2026-12-13

Owner verdict: APPROVE REV-d52435c-G3preclosure + R-001..R-004 fixes in
`1576ec7`; sign on behalf ISHAN. Disposition signed on the review
(agent-recorded per instruction, 2026-12-13T16:30Z). **G3 CLOSED for the
offline profile** under revised Option-A criteria (decisions.md closure
entry; ROADMAP closure note): fixture/lab goldens incl. crash/takeover,
explicit synthetic cost, gitleaks clean both modes, scan DB valid at
recording (NextUpdate 2026-12-14T13:00:50Z). P4 entry gate carries
provider repeats, egress/metering, linger/second-host, rows 4–5
remainders, full-driver repeats. Docs only.

#### G3 gate revision (Option A) execution — 2026-12-13

Owner directed the recommended path from report61: ROADMAP G3 exit
revised to the offline evidence class (repeated goldens at fixture/lab
scale, explicit synthetic cost); real-cost/provider repeats and
linger/second-host provisioning are P4 entry gates. Decision recorded in
decisions.md + report61. Closure recording follows re-review of this
revision; G3 not yet recorded closed. Docs only.

#### G3 evidence map draft — 2026-12-13

[Report61](research/pi/61-p3-g3-evidence-map.md) maps ROADMAP G3 exit
criteria to current evidence (fixture goldens/baseline, lab crash
harnesses, metering, memory/task slices) and names open gaps: real
costs (provider-gated), headless/second-host, full-driver repeats, rows
4–5 remainders. Options recorded: gate revision (Option A) vs authorized
entry work (Option B); owner decision pending. Docs only; G3 stays open.

#### Lab verify at metering revision — 2026-12-13

Owner enabled passwordless sudo. Pinned lab eval re-run on real `crun`
at the metering revision (admission draw + launch draw fit the eval's
limit-10 budget): exit 0, `failure:null, stopped:true,
candidateShaOk:true`, candidate 165531:165531, no leftover leaf. Run
workspace dir removed; mount/loop detached after. This closes the
metered-revision lab-compat item deferred in REV-641a9b8.

#### Full-driver greenfield lab execution — 2026-12-13

Lab harness `research/pi/probes/p3-crash-golden/greenfield-driver.ts`
(eval-derived, custom two-artifact worker) run through the full
`runDirectDomain` path on the ext4 workspace at the metering revision:
exit 0, `failure:null, stopped:true, candidateShaOk:true,
notesShaOk:true`, candidate 165531-owned, no leftover leaf. This closes
the full-driver repeat gap for greenfield (standard/demo full-driver
evidence remains the pinned lab eval + portable goldens). Mount detached
and run dir removed after.

#### Linger + persistent mount verification — 2026-12-13

Owner passwordless sudo: `loginctl enable-linger zeref` (Linger=yes);
persistent ext4 workspace via `/etc/fstab` (backup kept) mounting the 2 GiB
image at `/mnt/loom-workspace` (`loop,rw,nosuid,nodev,nofail`), verified by
`mount -a` + findmnt. Sessionless verification under `systemd-run --user`
(no controlling terminal; linger-backed user manager): pinned lab eval
passes identical evidence JSON; `loom recover --controller-gone` smoke on
the completed domain returns the correct refusal
(`stopped:false, failure:cleanup, unresolved:true` — leaf already drained
by the driver). Limit: graphical session still existed concurrently;
true logout-survival follows from linger semantics, not separately
exercised. Mount intentionally left in place (persistent by design); run
workspace dirs and kept state cleaned.

#### ADR-033 acceptance + linger track — 2026-12-13

Owner approved ADR-033 as the P4 egress design gate (tracks kept separate:
linger/second-host do not block acceptance; allowance still pending, no
gateway code/effect authorized). Linger enablement + persistent ext4 mount
blocked in agent session (`sudo` password required, 2026-12-13T17:47Z;
`loginctl` Linger=no). Owner terminal commands to close the linger track:

```bash
sudo loginctl enable-linger zeref
echo '/home/zeref/.local/share/loom-lab/workspace-2g.img /run/media/zeref/loom-workspace ext4 loop,rw,nosuid,nodev 0 0' | sudo tee -a /etc/fstab
sudo mount -a   # verify: findmnt /run/media/zeref/loom-workspace
```

Then verify sessionless operation via `systemd-run --user --wait` lab eval
+ `loom recover` smoke (no controlling terminal) and record results here.
Second-host qualification remains a P4 entry item before any alpha claim.

#### Gateway check CLI execution — 2026-12-13

`loom gateway check` (read-only, ctx discipline): reserve/settle bound
evaluation surfaced as JSON; unconfigured budgets fail with the explicit
reason surfaced by prefix. Covered incl. in-flight reserve denial.
No provider effect; allowance values still pending.

#### Streaming response cap execution — 2026-12-13

HTTPS transport now streams with a hard byte cap (abort +
`response-too-large` past the caller's bound, mapped scrubbed by the
execute layer with estimate settled); execute passes its computed cap to
the transport. Stubbed-fetch test covers chunk-abort and execute mapping.
Suite 271 pass.

#### Post-ADR-033 review hardening — 2026-12-14

External review at `691fa1f` (REQUEST CHANGES) dispositioned on
`fix/p4-gateway-review-hardening`, test-first:

1. **Metering fail-closed:** `settle` is strict on the success path — a
   `recordUsage` failure throws scrubbed `metering-error` and withholds
   the result; non-positive/non-integer `usageTokens` on a 200 is
   rejected the same way (estimate settled best-effort). Best-effort
   settle retained only on scrubbed error paths (timeout, transport,
   too-large, HTTP ≥400 — HTTP now covered asserting actual settles).
2. **Redirects:** HTTPS transport sets `redirect: "error"`; fetch is
   injectable (optional factory arg) so tests no longer mutate
   `globalThis.fetch` (streaming-cap test migrated too).
3. **Receipts across restarts:** `inFlightByRun` is now
   `WeakMap<Database, Map<runId, number>>` (per-store scoping, tested
   with two DBs sharing a runId). `loom gateway call` refuses dispatch
   while any unresolved `fixture:gateway-call` intent exists for the
   run (persistent ledger rows are the receipt store), and new
   `loom gateway reconcile` (human actor enforced, latest attempt)
   surfaces the existing `reconcileOutbox` host API. Limitation
   accepted: a pending intent with no dispatch attempt has no cancel
   API yet and keeps the fence closed until host-level disposition.
4. **Loader:** `loadGatewayApiKey` strips an `export ` prefix and
   refuses env files with group/world bits (`mode & 0o077`); covered
   incl. env precedence and quoted values.
5. **Drill test timeout:** the published-drill CLI test (17 Bun
   subprocesses) gets an explicit 30s budget; it timed out at the 5s
   default under coverage/load (passes standalone at ~4.2s).

Accepted limitations (review should-fixes): CLI allowance values stay
hardcoded for the bounded fixture (200k cap, model, estimate 2500) —
flag/config deferred until a second provider/model is recorded;
`runner-launch.ts`/`runner-direct.ts` coverage stays lab-gated
(rootless crun paths). Gates at recording: lint, typecheck, 284 tests
pass under `--coverage` (`gateway.ts` 100% funcs / 97.29% lines),
drill, audit clean. Follow-up from the PR review (APPROVE with notes):
CLI `--outcome not-applied` is rejected as host-only — a not-applied
attempt derives state `pending`, which would fence the run forever via
CLI (resolution is host `reconcileOutbox` + `relayBatch`, or a fresh
runId); `gateway reconcile` also verifies intent kind
(`fixture:gateway-call`) and surfaces `Conflicting terminal
observation` instead of the generic fallback.

#### Second-host decision — Proxmox VM (2026-12-14)

Owner decision: the P4 second host is a long-lived Ubuntu 24.04 VM
on the separate Proxmox server (direct LAN SSH, keypair generated on
this workstation with the private key staying here), doubling as the
P4 staging target. Provisioning packet + acceptance criteria +
agent qualification checklist: `research/pi/62-p4-second-host-
provisioning.md`. VM creation is owner-executed; qualification runs
agent-executed over SSH once access verifies. No provider effect
authorized by the decision itself.

#### Long-run pilot execution (VM) — 2026-12-16

Packet 65 pilot executed on the second host (VM was briefly
powered off, then restored): **12/12 sequential full-driver
greenfield domains passed**, each with anchored stop proof; host
cgroup sampling (user-slice path) before/after shows pids flat at
60 and memory delta +565,248 bytes over the run (within noise, no
leak accumulation); no leftover scopes in `app.slice` afterward.
First pilot attempt was sample-blind (root cgroup path ENOENT on
Ubuntu) — harness fixed to try the user-slice path and re-run
clean. The integrated fault cell and restore rehearsal remain open.

#### Standalone supervisor-crash cell — 2026-12-16

- **Objective and scope:** Test the full driver's stop-only recovery after
  supervisor SIGKILL. This is the standalone prerequisite for packet 65's
  integrated fault cell; it does not exercise successor takeover.
- **Environment:** Host1 with cgroupfs, using the snapshot-pinned rootfs
  `0cdf75fbd551cde9c3476ffee0caea695e6d6ce472fbb7a076097ada51f23dbd`
  and the recorded minimized seccomp profile. The second host ran the same
  pinned artifacts with systemd cgroups, Bun 1.4.4 and crun 1.31.
  Key-only SSH succeeded via the owner-approved staging account.
- **Architecture:** `tests/evals/p4-long-run-crash.ts` uses per-run state and
  a synthetic worker that keeps heartbeating after supervisor stdin closes.
  The parent holds a cgroup fd, proves it stays populated across SIGKILL,
  then requires recovery evidence for that same device/inode and disappearance
  of the path. A missing cgroup or recovery refusal fails the cell.
- **Verification:** Three consecutive host1 runs exited 0: supervisor exit
  137, recovery returned stopped, identity-matched `unknown` observation
  persisted, and the cgroup disappeared. The pre-fix harness reproduced
  `cleanup` refusal after the worker exited on stdin EOF. Ungated invocation
  skipped as intended. On the second host, the harness from `4a2fbde` passed
  **three consecutive runs** with the same exit, recovery, observation and
  removal results. See the integrated fault run below; restore remains open.
- **Security and observability:** Child receives only explicit lab/runtime
  environment values. No provider calls. Raw logs and SQLite evidence stay
  in private per-run lab state. Trusted secret scanner was unavailable.
- **Blast radius and rollback:** Lab harness only; production runner and
  recovery behavior are unchanged. Reverting the harness removes the entry point.
- **Commands and results:** `bun run lint`, `bun run check`, `bun test
  --coverage`, `bun run drill`, `bun audit`, and `git diff --check` passed
  locally; 312 tests, 96.45% function / 92.94% line coverage (equal to the
  branch baseline), and 14 audited dependencies. Run `bun
  tests/evals/p4-long-run-crash.ts` with the required `LOOM_LAB_*` pins and
  `LOOM_LAB_CGROUP_MANAGER=systemd` for the second-host cell.

#### Integrated long-run fault cell

- **Scope:** Opt in to replacing the midpoint greenfield run with the
  supervisor-crash cell; preserve the normal pilot by default.
- **Environment:** Same pinned offline driver artifacts and dedicated lab state.
- **Files:** `tests/evals/p4-long-run-pilot.ts` dispatches the existing harnesses
  sequentially and reports the lane and outcome for each run.
- **Verification:** Check default, ungated, and integrated invocations.
  The full integrated run must complete all 12 lanes, including a greenfield
  run after recovery. Restore takeover remains a separate rehearsal.
- **Security and observability:** No provider calls. Record only sanitized
  counts and sampling results; a failed fault lane must stop the pilot.
- **Blast radius and rollback:** Eval only; omit `--with-crash` for the
  original greenfield-only pilot.
- **Commands:** `bun run lint`, `bun run check`, `git diff --check`, and
  `bun tests/evals/p4-long-run-pilot.ts --with-crash` with the lab pins.
- **Results:** The VM passed 12/12 lanes (11 greenfield, one crash/recovery
  at lane 7), including all five successor greenfield lanes. Memory delta
  was +741,376 bytes; PIDs stayed at 60. Default-mode smoke passed 1/1,
  and the ungated invocation skipped. Lint, typecheck and diff check passed.
- **Follow-up (2026-12-17):** `--with-crash` now requires exactly 12 runs;
  3- and 50-run crash invocations throw before sampling/launch. Verified
  gated (dummy pins), ungated skip, lint, typecheck, and 319 tests.
  Scan refresh due 2026-12-17T01:11:48Z is blocked: the staging VM is
  powered off (SSH/ping unreachable) and host1 lab artifacts under
  `/tmp/opencode` are no longer present. Owner action: power on the VM
  or authorize a host1 rootfs rebuild + pinned Trivy 0.77.0 download.
  *(Superseded 2026-12-19: VM returned and Trivy DB refreshed to
  `f229158e…`; host1 pilot parity deferred by owner decision.)*

#### Long-run repeats packet — 2026-12-16

**Lab restore fence rehearsal:** `tests/evals/p4-long-run-crash.ts`
accepts `--restore-fence` on the pinned offline lab profile. After
identity-qualified stop-only recovery, a fresh operator acquires the
same workspace at epoch 2 and attempts a new domain in the same ledger.
Require denial before lease handoff, then admission refusal after handoff,
no successor record or candidate, and unchanged old domain evidence.
The unresolved-domain fence is independent of the workspace lease.
Successful restore remains blocked pending an approved reconciliation
contract; this rehearsal dispatches no external effects.
Rollback: omit `--restore-fence`.
Gates: lint, typecheck, coverage, drill, audit, diff check and gated
`bun tests/evals/p4-long-run-crash.ts --restore-fence` on the staging VM.
Staging passed the refusal check 3/3 and the default crash cell 1/1.
Lint, typecheck, 312 tests with coverage, drill, dependency audit and
diff check passed. The repository owner must approve the reconciliation
authority and evidence before a successful takeover can be implemented.

#### Offline direct-lab restore activation — ADR-034

1. **Objective and scope.** The human review approved Option 2 subject to
   this packet. Rehearse same-ledger restore for the offline direct profile
   (`crun`, profile version 2). Reconciliation neither clears kill nor
   retries, adopts, or completes the interrupted domain or its effects.
2. **Environment.** Use the recorded rootfs and seccomp pins, the staging
   systemd cgroup manager and private SQLite/ext4 lab state. No provider,
   deployment, or G4 backup/restore qualification.
3. **Architecture and files.** Add an append-only `domain_reconciliations`
   table in `src/store.ts`, unique per domain, binding the domain, started and
   recovery event IDs, device/inode, approving human and successor lease epoch.
   Verify and record through a trusted supervisor operation in
   `src/runner-direct.ts`. Keep the last domain event `unknown`; expose the
   disposition separately and let it resolve only the domain cleanup fence.
   Preserve the dirty workspace as evidence. The fresh domain uses a new ID
   and a fresh empty ext4 directory for the same logical workspace and run;
   normal preflight and admission still apply.
4. **Test matrix.** In store/runner tests cover legacy records, mismatched or
   stale proof, recreated paths, expired or replaced leases, competing
   dispositions, active kill, pending actions and unresolved outbox attempts.
   Extend `tests/evals/p4-long-run-crash.ts` to rehearse supervisor death,
   stop-only recovery, fresh process/database reopen, human disposition,
   and a verified successor candidate with original events and workspace
   files intact. Retain `--restore-fence` as the unapproved negative case.
5. **Security and observability.** On restart, match the persisted started
   and recovered-stopped device/inode from trusted events for the exact domain.
   Require controller-death evidence from the trusted supervisor and absence
   of both leaf and scope; if either exists, leave the fence in place and
   require fresh identity-qualified stop-only recovery before retry. Absence
   alone, a replaced generation, or an inspection error cannot establish proof.
   In one immediate transaction recheck the approved event IDs, live successor
   lease for the same run/workspace (strictly higher epoch), kill state and
   absence of conflicting disposition. Reject pending actions and unresolved
   outbox attempts (`dispatched` or `unknown`) across the full interrupted run
   and other runs bound to the affected workspace; include unscoped effects
   within those runs. Use the same pending predicates as `buildKillResetPlan`.
   Refuse under any applicable active kill; reset stays separately authorized,
   includes reconciliation in its snapshot, and still refuses unresolved
   domains or effects. An active kill plus unresolved domain therefore stays
   blocked pending a separately approved recovery policy.
6. **Blast radius and rollback.** Additive local migration and lab-only
   authority. Existing rows without disposition remain fenced. Disable the
   operation on rollback and preserve the append-only evidence; do not
   downgrade the schema destructively.
7. **Definition of done.** Run `bun run lint`, `bun run check`,
   `bun test --coverage` against the portable baseline, `bun run drill`,
   `bun audit`, the required trusted secret scan, `git diff --check`, and
   both staging restore cases under the recorded lab pins. Record exact
   commands and sanitized outcomes before claiming restore qualification.

**Implementation record (2026-12-16, `feat/p4-lab-restore`):** implemented schema
v13 (`domain_reconciliations` + append-only triggers), `DomainReconciliation` /
`DirectReconcileInput` / `commitDomainReconciliation` / `isDomainAdmissionFenced`
in `src/store.ts` (enforcing live cgroup leaf/scope absence, `controllerGone`,
and `started`/`recovered-stopped` `dev:ino` checks inside the immediate SQLite
transaction), `reconcileDirectDomain` and interrupted launch finishing on
`recoverDirectDomain` in `src/runner-direct.ts`, public exports in
`src/index.ts` (no public `reconcileDomain` bypass export), and `--restore` in
`tests/evals/p4-long-run-crash.ts` (retaining `--restore-fence`).
Portable gates passed after final code edits (`10caaac`):
- `bun run lint` — exit 0 (68 files checked, Biome).
- `bun run check` — exit 0 (`tsc --noEmit`).
- `bun test --coverage` — exit 0, 319 pass / 0 fail / 3628 expect() across
  21 files (96.61% funcs / 93.12% lines vs 96.45% / 93.11% baseline;
  `src/store.ts` 100% / 98.52%, `src/runner-direct.ts` 91.67% / 90.88%). Note:
  four `/tmp` `setfacl` tests require non-sandboxed execution on this host.
- `bun run drill` — exit 0 (17 offline evals); `bun tests/evals/p4-long-run-crash.ts --restore`
  skipped cleanly without `LOOM_LAB_*` pins.
- `bun audit` — exit 0 (no vulnerabilities across 14 packages).
- `git diff --check` — exit 0.
- Trusted secret scan (2026-12-16): `gitleaks` `8.30.1` (archive SHA-256
  `551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb`, binary
  SHA-256 `88f91962aa2f93ac6ab281d553b9e125f5197bbbce38f9f2437f7299c32e5509`)
  clean in both `gitleaks dir . --no-banner --redact` and
  `gitleaks git . --no-banner --redact` (335 commits scanned on `10caaac`, no
  leaks found).
- Staging VM restore qualification (2026-12-16, prior `4c67f9b` 3/3 each,
  re-verified 1/1 each on `10caaac` with `LOOM_LAB_CGROUP_MANAGER=systemd`,
  `crun 1.31`, `Bun 1.4.4`, verified rootfs `0cdf75fb…` and minimized seccomp
  `4d3230dc…`, 2 GiB ext4 loop workspace):
  - `tests/evals/p4-long-run-crash.ts --restore`: passed
    (`restored:true`, `epoch:2`, `successorStopped:true`,
    `successorFailure:null`, `candidateShaOk:true`, `originalEventsIntact:true`,
    `dirtyWorkspaceIntact:true`, `childExit:137`, `recorded:true`, `removed:true`).
  - `tests/evals/p4-long-run-crash.ts --restore-fence`: passed
    (`restored:false`, `successorBlocked:"admission"`, `epoch:2`,
    `originalEvidencePreserved:true`, `childExit:137`, `recorded:true`,
    `removed:true`).
Merged in PR #44 (`427c572`); this lab qualification does not authorize
deployment or kill reset.

Packet 65 scopes the remaining full-driver repeat item: a
12-domain sequential pilot (sampling + kill/recovery + restore
rehearsal) with pass criteria, production-profile stress explicitly
separate. *(Executed on staging VM by 2026-12-19: 12/12 pilot, PR #46
exact-12 guard, and full production-profile stress in PR #48 / #52;
DoD amended to VM-only by owner decision 2026-12-19, host1 parity
deferred.)* Linked from report 63's remaining items.

#### Production-profile stress activation — packet 65 (design, staged)

1. **Objective and scope.** Prove cap behavior, not just sampling: one
   domain held toward the shipped profile limit (`OFFLINE_DOMAIN_PROFILE_V2`:
   4096 MiB, 256 PIDs, `maxWallMs` 1,200,000), then a successor greenfield
   domain. Cells: (a) heartbeat load to deadline — expect fail-closed
   `deadline` with anchored stop proof; (b) stepped allocation toward the
   memory cap — expect OOMKill recorded as its failure class, host survives;
   (c) successor proceeds unpoisoned. VM execution is **staged**: this
   packet authorizes no run until the owner re-enables the VM/lab artifacts
   and explicitly approves execution.
2. **Environment.** Staging VM only (4 vCPU / 7.8 GiB; a 4 GiB domain cap
   is ~half host RAM, so sequential execution only), pinned rootfs
   `0cdf75fb…` / seccomp `4d3230dc…`, `LOOM_LAB_CGROUP_MANAGER=systemd`.
   Pre-run guard: abort before launch if host `MemAvailable`
   (`/proc/meminfo`, supervisor-side) is below **6144 MiB** — the 4096 MiB
   domain cap plus a **2048 MiB host reserve** for kernel, systemd, crun
   and the supervisor; recheck before every cell. The reserve is a
   deliberate lab constant: raise it only by amending this packet, never
   by sampling a busier host down to the cap. No provider calls.
3. **Architecture and files.** New lab-gated
   `tests/evals/p4-long-run-stress.ts` reusing the crash harness's
   per-run state, held-fd cgroup anchor, and synthetic worker (heartbeat
   interval; stepped allocation in cell b). No `src/` changes expected;
   if a cap breach is not surfaced by existing domain events, record that
   as the finding — do not invent observability API inside this slice.
4. **Test matrix.** Ungated invocation skips; gated deadline cell stops
   anchored; gated memory cell records OOM class and the next domain
   passes; sampling failure is reported separately and never masks the
   domain outcome; leftover-scope check returns zero after every cell.
5. **Security and observability.** Private throwaway state only; sanitized
   summary JSON (counts, failure classes, sampling deltas) into SPEC.
   A wall-clock ceiling on the harness itself (profile `maxWallMs` plus
   grace) bounds every cell; the operator-held abort is SIGKILL to the
   supervisor followed by existing stop-only recovery.
6. **Blast radius and rollback.** Deliberate cap stress on a staging host:
   worst case is a wedged lab domain, contained by cgroup limits and the
   existing recovery path. Rollback is discarding lab state; no profile
   values change. A failed cell is evidence, not a gate pass.
7. **Definition of done.** Lint, typecheck, coverage vs baseline, drill,
   audit, trusted secret scan, diff check; then, only when unstaged and
   authorized, the gated stress run on the VM with results recorded here.
   Estimated wall time: ~25 min for both cells plus successor checks.
   **Execution record (2026-12-19):** harness
   `tests/evals/p4-long-run-stress.ts` landed test-first (ungated skip,
   lint/typecheck clean). Scaled smoke on the VM
   (`LOOM_LAB_STRESS_DEADLINE_MS=15000`): deadline cell
   `failure="deadline"`, stopped, 15,074 ms; memory cell
   `failure="worker"` (OOM-killed at cap), stopped; both successors
   greenfield-pass; `MemAvailable` 7450→7393 MiB. **Full profile run
   (2026-12-19): passed** — deadline cell `failure="deadline"`,
   stopped, 1,200,074 ms at the configured 1,200,000 ms; memory cell
   `failure="worker"`, stopped, 4,825 ms; both successors
   greenfield-pass; `MemAvailable` 7431→7380 MiB; zero leftover
   `loom-direct-*` scopes. Execution unstaged by owner instruction
   2026-12-18 ("VM available now proceed with the staged work").
   **Hardening re-verify (2026-12-19):** newline-delimited heartbeat
   counters + per-cell leftover-scope checks; scaled smoke re-run
   passed (deadline 139 steps, memory 15 steps, leftovers 0/0).

#### Real-cost completion run (backup key) — 2026-12-16

Primary-key free quota exhausted mid-run (see partial accounting
there); owner supplied `OPENROUTER_API_KEY_BACKUP` (env-file,
loader fallback added — manual toggle only, no auto-rotation).
GLM free slugs remained upstream-429 on both keys across spaced
probes, so the completion set ran on the recorded Nemotron model
with the backup key exported as primary for the run: **24/24
applied first-attempt, 5,056 tokens**, gateway medians 1.9–2.3 s,
golden medians 25–29 ms. Ledger after: 863,001 / 1B, nothing
unresolved. Combined repeat evidence now stands at three full
24-rep sets (Dec 16 ×2 complete + 1 partial 22/24) across two
keys/models churn; GLM repeat set still deferred to upstream
recovery.

#### P4 entry evidence rollup — 2026-12-16

Report 63 maps every P4 entry item to evidence: real-cost repeats
(24/24 + 22/24 partial under quota exhaustion), egress/metering
design+implementation, second-host qualification, full-driver
repeats (greenfield ×3 VM + ×2 host1 on the new rootfs; Docker lab
suite 19/19 on both hosts), rows 4–5 disposition (final-payload
accepted residual; Pi output path open, scoped in packet 64 — owner
decision 2026-12-17: defer Pi adoption until a Pi integration consumer
exists; redactor/shim remain unbuilt (no speculative code without a
caller). Current-master gates re-verified on the VM: 312 tests,
drill, baseline medians 269–454 ms (vs 24–28 ms host1; same
outcomes). GLM free upstreams remained 429-exhausted across spaced
probes (latest alias + 5.3); owner decision 2026-12-18: the GLM repeat
set is removed and no longer needed — Nemotron evidence stands as the
recorded-model repeat evidence.
Entry-gate closeout (2026-12-19): owner confirmed Packet 64 (Pi) stays
deferred and out-of-scope for the non-Pi P4 path until a Pi integration
consumer exists, and accepted staging VM results for Packet 65 (12/12
pilot + full production-profile stress; host1 pilot parity deferred).
Ongoing maintenance items remain Trivy DB rollover (`2026-12-19T19:11:35Z`)
and allowance expiry (`2026-12-31`).
Current-master gates re-verified on the VM after resync (tarball
transfer had left piecemeal copies): lint/typecheck clean, 312
tests pass, drill pass, baseline medians 269–454 ms (unpriced) —
same outcomes as host1, slower shared disk. The VM was briefly
offline (powered off in Proxmox, no ARP/L2 presence) and returned
with all persisted state intact (linger, workspace marker, Docker
rootless, artifacts on the data disk).

#### Real-cost baseline repeats — 2026-12-16

The recorded model `meta/muse-ember-1.1:free` began returning
HTTP 404 (retired; base slug now paid) and the first Gemma 4 free
variants sustained upstream HTTP 429s in gateway context (isolated
probe successes only). Under the owner's amended allowance (see
decisions.md: `nvidia/nemotron-3.5-lightning:free`, expiry extended
to 2026-12-31), `tests/evals/p4-real-baseline.ts` ran 8 lanes × 3
reps: offline goldens asserted exactly as `p3-baseline` (medians
24–28 ms fixture wall time) plus one live ledger-metered gateway
call per rep — **24/24 applied on first attempt, 0 failed attempts,
5,352 tokens** (gateway medians 1.8–2.9 s/lane). Failed-attempt
metering along the way: retired-model 404 settles and Gemma 429
settles totaled 15,000 tokens across 6 cancelled attempts, all
intents resolved (nothing unresolved in the ledger). Ledger after:
845,484 / 1B. Scope note: provider responses are shape-checked only
(applied + usage>0); golden equivalence remains offline-asserted —
this evidences real provider costs/durations at golden-repeat
scale, not model-quality equivalence.

#### Second-host qualification — Proxmox VM (2026-12-14)

Executed per packet 62 on the owner-provisioned VM (direct LAN SSH,
dedicated keypair; no IPs/usernames/credentials recorded here).
Inventory: Ubuntu 24.04.5 LTS, kernel 6.8.0-155-generic, 4 vCPU,
7.8 GiB RAM, 12 GiB root disk (8.1 GiB free at inventory — capacity
watched throughout), systemd 255; subordinate uid/gid ranges
100000:65536 already present. Provisioning: unprivileged user
namespaces initially denied by Ubuntu's
`kernel.apparmor_restrict_unprivileged_userns=1`; applied the
packet-documented fallback (`/etc/sysctl.d/99-loom-userns.conf` = 0,
single-purpose host — residual risk recorded, scoped-profile
alternative deferred), after which userns creation passes. Linger
enabled. Packages: Docker CE 29.10.2 + rootless extras (rootless
daemon running, user service enabled, socket verified), crun 1.31
official binary (SHA-256 `8cacae17…` verified via release digest),
acl/uidmap/dbus. Persistent ext4 workspace: 2 GiB loop image +
fstab entry (backup kept) mounting `/mnt/loom-workspace`, marker
file written/read back. Pins: seccomp regeneration reproduced both
hashes exactly (adapted `ecae3b49…`, minimized `4d3230dc…`); rootfs
rebuild initially differed only by the host CA bundle the builder
copies in (VM Ubuntu bundle vs primary-host bundle) — copying the
pinned bundle over reproduced manifest `9f233466…` exactly, proving
content portability (builder caveat recorded: cross-host reproduction
needs the pinned bundle file; a builder fix to fetch a pinned bundle
is a candidate follow-up). Portable gates on the VM: lint/typecheck/
audit clean, drill passes; two cross-process snapshot tests exceeded
Bun's 5 s default under VM disk contention and now carry explicit
60 s budgets. **Blocker found:** Bun 1.4.4 aborts executing JS on
CPUs without AVX2 (`no_avx2` feature panic; in-domain worker died
~12 ms after start, chroot repro). The VM was created with the
default qemu64 CPU (no AVX2 flags); fix is hypervisor-side CPU type
`host` + restart, after which qualification resumes. Resumed:
Ubuntu HWE kernel 7.0.0-44 (AVX2 present), linger/workspace/rootless
Docker all persisted across the CPU-change reboot and a user-manager
restart; VM `/tmp` is tmpfs (wiped at reboot), so artifacts were
rebuilt under persistent home paths (manifest again `9f233466…`
after pinned CA copy). Cgroupfs leaf writes are denied on Ubuntu
systemd 255 even with `Delegate=yes` (kernel 6.8 and 7.0 alike;
Arch host1 unaffected) — the driver gained an opt-in systemd
cgroup-manager mode (slice `cgroupsPath`, `<slice>.scope` anchoring,
recovery fallback, D-Bus env) under which the headless greenfield
workload passes (candidate UID/GID 165531, full event sequence) and
the crun channel smoke passes. Docker preflight pins daemon 29.9.2
exactly; VM Docker CE was downgraded 29.10.2 → 29.9.2 and held
(rootless daemon verified). Docker channel smoke passes (40 tokens,
artifact ACL `user:165531:r--` verified, worker read cross-UID).
Full suite on the VM: 309 pass (incl. the 60 s snapshot budgets);
drill passes. Fresh scan on the VM-built rootfs with a newer DB
(`7f6115ba…`, NextUpdate 2026-12-15T13:06:27Z): 207 findings,
0 fixable, same 9 named exceptions (scan JSON `259dccf0…`).
Repeat evidence same day: full Docker lab suite
(`tests/evals/runner-domain.ts`, 19 tests incl. fault modes) passes
on the VM (592 expects, identical count to host1), and the headless
greenfield workload repeats green twice more (three consecutive
passes total on this host, candidate UID/GID 165531 each time).
Storage expansion (2026-12-16): owner attached a 50 GB disk
(`/dev/sdb`); partitioned GPT + ext4 (`loom-data`), fstab-persisted
mount at `/mnt/loom-data` (49G, 42G+ free after relocations below).
Root disk is only 12G — the data disk now carries the heavy state.
Relocations: workspace loop image moved to the data disk (fstab
updated, marker verified after remount); lab artifacts
(rootfs/cache, seccomp, trivy, scan caches) moved under
`/mnt/loom-data/loom-lab` with `~/loom-lab` as a symlink back —
note lab env paths must use REAL paths, not the symlink, because
`canonical()` requires realpath == path (both lab smokes re-verified
green post-move); rootless Docker data-root moved via root
`cp -a` (3248 files verified identical; user `mv` cannot read
overlayfs snapshot files owned by mapped UIDs) + symlink, daemon
29.9.2 restarted with images intact. Root disk free recovered
3.8G → 6.3G at move completion.
Scan refresh (2026-12-16, on the VM): fresh Trivy DB `67f73478…`
(NextUpdate 2026-12-17T01:11:48Z) rescanned the pinned rootfs:
215 findings (CRITICAL 1, HIGH 9, MEDIUM 94, LOW 89, UNKNOWN 22),
**2 fixable — both UNKNOWN severity** (`CVE-2026-150246` in
`login`/`passwd`), so Decision 1's zero-fixable-CRITICAL/HIGH bar
still passes; one new unfixed HIGH joins the named exceptions
(`CVE-2026-91094` in `dpkg`) against manifest `9f233466…`. Scan
JSON SHA-256 `37b1269e…`. Fixing the login/passwd item requires a
rootfs rebuild (apt upgrade) and re-pin — deferred to the next
rebuild cycle, recorded here so it is not lost. Capacity after
relocations: root disk 6.3G free, data disk 42G free (scan caches
and Docker data grow here first). Next scan refresh due at the new
DB NextUpdate (2026-12-17T01:11:48Z); lab artifact paths on this
host must use real `/mnt/loom-data/...` paths (symlinked
`~/loom-lab` fails `canonical()` checks). **Scan refresh (2026-12-19,
on the VM):** fresh Trivy DB `f229158e…` (NextUpdate
2026-12-19T19:11:35Z) rescanned the pinned rootfs `0cdf75fb…`:
227 findings (CRITICAL 1, HIGH 9, MEDIUM 110, LOW 97, UNKNOWN 10),
**0 fixable** — Decision 1 bar still passes with the same named
exceptions. Scan JSON SHA-256 `e564aaaf…`. Next refresh due at the
new DB NextUpdate. **Scan refresh (2026-12-19 later, on the VM):** fresh
Trivy DB `caf653d5…` (`UpdatedAt 2026-12-19T13:11:26Z`, `NextUpdate
2026-12-20T13:11:26Z`) rescanned pinned rootfs `0cdf75fb…`: 227 findings
(CRITICAL 1, HIGH 9, MEDIUM 110, LOW 97, UNKNOWN 10), **0 fixable** — Decision
1 bar still passes with the same named exceptions. Scan JSON SHA-256
`28d2af6b…`. Next refresh due at the new DB NextUpdate. **Scan refresh
(2026-12-20, on the VM):** fresh Trivy DB `0f2f1ad7…` (`UpdatedAt
2026-12-20T01:19:43Z`, `NextUpdate 2026-12-21T01:19:43Z`) rescanned pinned
rootfs `0cdf75fb…`: 227 findings (CRITICAL 1, HIGH 9, MEDIUM 110, LOW 97,
UNKNOWN 10), **0 fixable** — Decision 1 bar still passes with the same named
exceptions. Scan JSON SHA-256 `d9e0536c…`. Next refresh due at the new DB
NextUpdate. **Scan refresh (2026-12-27, on the VM):** fresh Trivy DB
`a109e73f…` (`UpdatedAt 2026-12-27T01:17:07Z`, `NextUpdate
2026-12-28T01:17:07Z`) rescanned pinned rootfs `0cdf75fb…`: 229 findings
(CRITICAL 1, HIGH 11, MEDIUM 110, LOW 97, UNKNOWN 10), **0 fixable** — +2 new
unfixed MEDIUM (`CVE-2026-120664` in `libssl3`/`openssl` `3.0.22-1~deb12u2`)
and 2 unfixed MEDIUM→HIGH reclassifications (`CVE-2026-146838` in
`libc-bin`/`libc6` `2.36-9+deb12u15`, joining named HIGH exceptions for review
by `2027-01-11`). Decision 1's zero-fixable-CRITICAL/HIGH bar still passes.
Scan JSON SHA-256 `8bb85b34…` (preserved in
`/mnt/loom-data/loom-lab/wp1scan6`). VM disk: `/` 6.3G free (42%),
`/mnt/loom-data` 35G free (26%). Next refresh due at the new DB NextUpdate. VM
hardening follow-up
(2026-12-16): sudo posture needed no tightening — no NOPASSWD grant
exists on the VM (owner-provisioned user, password-required sudo
verified). The system-wide `apparmor_restrict_unprivileged_userns=0`
fallback was replaced with scoped per-binary AppArmor profiles
(committed under `research/pi/probes/p4-second-host/apparmor/`:
`userns` grants for `/usr/local/bin/crun` and `/usr/bin/rootlesskit`
only, modeled on Ubuntu's shipped crun profile) and the sysctl was
restored to the Ubuntu default `1`; plain `unshare -Ur` is denied
again as intended. Post-hardening verification on the VM: crun
systemd-manager bundle and Docker rootless container both execute
under the scoped profiles at restrict=1; headless greenfield and
Docker channel smokes pass (candidate UID/GID 165531, artifact ACL
verified, 40 tokens settled in throwaway lab DBs). Rootfs
reproducibility fix (2026-12-16): the builder copied the HOST CA bundle in, and ran
apt against live archives — both made the manifest host/time
dependent. It now pins the Debian snapshot (20251216T000000Z),
installs ca-certificates from it, regenerates the bundle in-chroot,
and materializes the in-rootfs file. Rebuilt manifest:
`0cdf75fb…` (supersedes `9f233466…`; login/passwd now
4.13.1+dfsg1-0+deb12u1). Two consecutive host builds and one VM
build (sysctl temporarily relaxed for the builder's own unshare
step, restored to 1 after) produce the identical manifest —
cross-host reproducibility proven. VM `/tmp` is tmpfs-wiped at
reboot, so lab artifacts now live under persistent home/data paths.
Rescan of the new rootfs on the VM under DB `67f73478…` (valid to
2026-12-17T01:11:48Z): 227 findings (CRITICAL 1, HIGH 9, MEDIUM
100, LOW 97, UNKNOWN 20), **0 fixable** — the UNKNOWN login/passwd
pair is fixed by the upgrade; CRITICAL/HIGH named-exception set is
unchanged (incl. `CVE-2026-91094` dpkg). Scan JSON `032da0fc…`.

#### Domain→supervisor gateway channel execution — 2026-12-14

Implemented per the packet above (direct profile; Docker launch path
unchanged this slice). New `src/gateway-channel.ts`: client encoder
(`gatewayRequestFrames`, 2048-byte base64 chunks + hash-bound head)
and supervisor handler (single active call; contiguous-chunk and
SHA-256 assembly checks under the 128 KiB cap; allowlist + supervisor
estimate lookup; read-only reserve pre-check; action/verdict →
outbox intent → `gatewayOutboxAdapter` relay; scrubbed
applied/denied/failed result frames). `src/runner-direct.ts` accepts
strictly-shaped `gateway-chunk`/`gateway-request` frames between
`ready` and the dynamically sequenced `candidate-proposed` (gateway
bytes accounted by the channel cap, not the 64 KiB candidate budget),
writes result frames to worker stdin, and delivers applied response
bodies as hash-named workspace artifacts (`gateway-response-<callId>.json`,
wx/0640). Absent channel config denies gateway frames (protocol
failure); candidate during an in-flight call is a protocol failure.
Tests: handler units (happy/unknown-op/hash/missing/budget/busy/
transport-failure fence), direct-driver integration with a `gateway`
fake-worker mode (applied → artifact → candidate; settled once).
Deferred at first recording, completed same day as lab runs
(`/tmp/opencode/gwlab/channel-crun.ts`, throwaway state/DBs): real
crun domain worker → supervisor channel with fake transport (applied,
40 tokens settled, artifact delivered and read in-domain, candidate
flowed, clean stop) and with live HTTPS transport under the recorded
allowance (1 call, 133 tokens settled in the lab DB — parallel batch
ledger accounting unaffected — 2,469-byte chat-completion artifact,
candidate flowed, clean stop). No credentials were present in the
domain in either run (key resolved host-side only).
Gates: lint, typecheck, 296 tests pass under coverage
(`gateway-channel.ts` 91.75% lines), drill, audit clean. The
background provider batch was paused (SIGSTOP) during shared-code
edits and resumed cleanly after. **Hardening follow-up (PR #29
review):** reader accounting split — control frames capped
cumulatively at the 64 KiB profile budget, gateway envelopes at
(64+1)×(frame+1) bytes derived from the 128 KiB/2048-byte chunking,
plus a residual partial-line cap (the pre-split buffer check both
rejected legitimate >64 KiB flushed chunk streams and failed to bound
cumulative control output); outbox payload bound raised
65,536 → 266,240 bytes so 128 KiB gateway bodies fit the hash-bound
intent envelope; duplicate callIds denied `duplicate-call` and
unresolved gateway intents denied `unresolved-intent` **before**
action/intent creation (no orphaned pending intents, no redispatch);
artifact redelivery tolerates same-body EEXIST; `finish()` aborts the
in-flight transport (per-call AbortController combined into the HTTPS
fetch signal) and drains its settle before resolving while the DB is
open. Tests: big single-flush stream applies, deadline aborts+drains
(estimate settle lands before return), CLI honors existing limits.
Gates after hardening: 301 tests pass under coverage, drill, audit.
**Docker parity (same day):** `RunnerOutput` now accepts the same
gateway frames with dynamic sequencing and split control/gateway
accounting (98.93% lines covered) and the launch supervisor
(`supervise`) wires the identical channel (artifact delivery shared
via `deliverWorkspaceResponse`, abort+drain on finish, gateway config
as a non-cloned `runSyntheticDomain` parameter). Launch-path coverage
in portable tests is payload-only (supervise runs under Docker lab
evals), so Docker channel E2E remains lab-deferred; shared handler
and protocol behavior are unit-proven. Gates: 304 tests pass.
**ACL + Docker smoke follow-up (PR #34 review):** artifacts are
created 0640 as the supervisor UID, unreadable by the mapped
container UID (65532 inside; host 165531 rootless) without an ACL
grant — the earlier crun worker only checked existence. Delivery now
grants named-user read (`setfacl u:<hostUid>:r--`, failing closed on
grant failure) to the mapped UID from each supervisor (direct:
`subuidBase+65531`; launch: profile uid plus the `/etc/subuid` range
mapping), and the fake worker fixture now actually reads/parses the
artifact. `supervise()` gained mocked-socket unit tests (applied
loop, no-config denial; launch coverage 42.76%→59.94%).
Docker lab smoke then ran on rootless Docker 29.9.2
(`/run/user/1000/docker.sock`, pinned oven/bun image present):
fake transport applied (40 tokens, ACL `user:165531:r--` verified via
getfacl, worker read the artifact cross-UID) and live transport
applied (1 call, 100 tokens in throwaway lab DB, 2,467-byte artifact).
Gates: 308 tests pass.

#### Allowance extension + intent cancellation path — 2026-12-14

Owner extended the ADR-033 allowance cap 200,000 → **1,000,000,000**
tokens (decisions.md; expiry 2026-12-20 unchanged). Shared constant
`GATEWAY_FIXTURE_TOKEN_CAP` drives CLI/fixture budget setup for fresh
runs only; existing operator-set limits are honored (the live ledger
was raised explicitly by host `setBudgetLimit`, used preserved).

Schema **v12** adds append-only `outbox_cancellations` (CREATE-only
migration; v11→v12 regression-tested with a simulated v11 store —
the first attempt caught missing `v11` migration guards, fixed).
`cancelOutbox` (human actor, write-gated, context-bound, idempotent,
applied refused) records operator abandonment without replay and
without claiming target state; derived state is `cancelled` unless an
attempt applied. `loom gateway cancel` scopes it to
`fixture:gateway-call` intents. The three fenced ledger intents were
cancelled owner-directed (transient unknown `f238424e…`, never-
dispatched pending `6a68b524…`, cap-denied unknown `6912ab09…`;
evidence `trace:gateway-cancel:…`), clearing the fence:
`gateway check` → `ok:true`, used 198,229 / 1,000,000,000 at unblock.
Correction same day: the transient-unknown call (`f238424e…`,
10.2 s in flight, estimate settled) was first reconciled `applied`
via `gateway reconcile` (evidence
`trace:gateway-reconcile:provider-dashboard-owner-verified`, no
double settle) after the owner reported it had reached the provider.
The owner's dashboard screenshot then showed that call **failed**:
HTTP 429 via Google Vertex after 10.1 s (12:58 IST = 07:28Z,
gen-1797233301-W522mGDtiPsIYdufDKK8), matching the ledger's
dispatched→unknown interval (07:28:21.893Z→07:28:32.136Z). The
append-only `applied` observation cannot be rewritten without
falsifying history; this entry is the corrected record — provider
outcome was rejection (rate limit), no successful generation, and
the 2,500-token estimate settle stands as the conservative recorded
charge for the failed dispatch. The cap-denied unknown
(`6912ab09…`) remains cancelled: dispatched→unknown in 6 ms
(pre-transport budget denial), so no provider call occurred for it;
the screenshot's adjacent 200 rows are the surrounding applied calls.
V11 ledger backup kept outside the repo
(`~/.local/share/loom/gateway-ledger-v11.bak`). Paced long-call batch
resumed in thread `main-3` under the extended cap (background lab
harness). Owner stopped the batch 2026-12-14 at its i=298 (298
applied, 0 failures this batch — the 2,000-call target was an
arbitrary lab bound, not a requirement; ~18 s/call paced long
generations made it ~10 h). Final ledger state at stop: 399 intents
(397 applied, 2 cancelled incl. the 6 ms cap-denied unknown and the
never-dispatched pending), **820,132 / 1,000,000,000 tokens used**,
no unresolved intents. Gates: lint, typecheck,
288 tests pass under coverage, drill, audit clean.

#### Persistent ledger batch execution — 2026-12-14

Owner directed repeated calls ("as much as you can") under the recorded
allowance. Ledger `~/.local/share/loom/gateway-ledger.sqlite` (outside
repo, not committed): **100 intents — 97 applied, 2 unknown, 1 pending
never-dispatched**. Applied = 2 short smoke calls (75 + 99 tokens),
94 long calls (~2,030–2,123 tokens each, paced 2 s), 1 short probe in
thread `main-2`. Transient unknown in thread `main` (~10 s failure,
cause not preserved by the relay's generic unknown mapping) settled the
2,500 estimate and fenced that thread pending trusted reconciliation —
not declared reconciled; batch continued in `main-2` under the same
run-scoped cap. Final dispatch in `main-2` was reserve-denied
pre-transport at the cap with no settle. **Final used 198,229 /
200,000**; `gateway check --estimate 2500` now returns `ok:false`.
Headroom (1,771) is below the CLI's fixed 2,500 reserve, so no further
`gateway call` dispatch is possible under this allowance. Also fixed
in this slice: `executeGatewayCall` timeout timer cleared on settle
(`finally`), with a subprocess regression test — standalone CLI latency
dropped 30.1 s → ~1.5 s on a short call. Gates: lint, typecheck, 273
tests pass (coverage run), drill, `bun audit` clean, pinned gitleaks
8.30.1 (archive SHA-256 verified) clean in dir + detect modes; scan DB
valid at recording until 2026-12-15T01:16:37Z.

#### Persistent gateway ledger + `loom gateway call` — 2026-12-14

Slice: one bounded ADR-033 call per invocation against a durable ledger
DB (`--db` path chosen by the supervisor, outside the repo; no default
path in code). Key resolved supervisor-side first (`loadGatewayApiKey`:
env, else `~/.config/loom/openrouter.env`) — missing key fails before
the DB file is created (test-first, `tests/cli.test.ts`). Ledger setup
is idempotent: lease acquired per invocation (returned epoch adopted),
run initialized once with fixture metadata, `cost-tokens` limit 200,000
and explicit-unpriced `tool-calls` configured once. Each call enqueues a
fresh `gatewayIntentPayload` intent (random action/intent/call ids) and
relays via `gatewayOutboxAdapter` + HTTPS transport; output is scrubbed
JSON only (state, status class, usage, body hash, cumulative cost) —
response bodies and the key are never persisted or printed by the CLI.
`scripts/gateway-fixture.ts` now reuses the shared loader/expiry
constant. DoD: lint, typecheck, cli tests, full suite; real calls only
within the recorded allowance (cap 200,000, expiry 2026-12-20).

#### Gateway outbox fixture execution — 2026-12-14

One bounded call through `gatewayOutboxAdapter` + real HTTPS transport
(relay admission draws tool-calls; gateway settles cost-tokens actual):
applied, exactly 1 transport call, **98 tokens settled**, attempt evidence
`trace:gateway-call:fixture-outbox-1`. Lab harness under
`/tmp/opencode/gwlab/fixture-outbox.ts` (not committed); allowance headroom
remains ~200k cap (fixture DBs are throwaway). Scan DB valid at recording
(NextUpdate 2026-12-15T01:16:37Z).

#### First gateway fixture call execution — 2026-12-14

Owner supplied `OPENROUTER_API_KEY` via supervisor env file
(`~/.config/loom/openrouter.env`, mode 600; never printed/persisted).
`bun scripts/gateway-fixture.ts` executed exactly one bounded call under
the recorded allowance (OpenRouter `meta/muse-ember-1.1:free`,
max_tokens 2000, estimate 2500 reserve-checked against the 200k cap):
exit 0, `status:200`, **actual usageTokens 138 settled**, body SHA-256
`c3bc8853…`, response is a well-formed `chat.completion` from the named
model. No further provider calls made. Scan DB (`b21f25ee…`) still valid
at recording (NextUpdate 2026-12-14T13:00:50Z).

#### ADR-033 allowance recorded — 2026-12-13

Owner allowance recorded in ADR-033 (decisions.md): OpenRouter
`meta/muse-ember-1.1:free`, fixture-only chat completions
(`POST /api/v1/chat/completions`, max 2000 output tokens/call), local
cost-tokens cap 200,000, expiry 2026-12-20T00:00:00Z; credential via
supervisor env `OPENROUTER_API_KEY` only (never chat/repo/store/domain).
Fixture runner `scripts/gateway-fixture.ts` prepared; first real call
pending owner-supplied key in the supervisor environment. No provider
effect has occurred under this allowance yet.

#### Cost reserve-check execution — 2026-12-13

`checkCostBudget` implemented in `src/store.ts` (ADR-033 reserve/settle):
read-only pre-call check (`used + inFlightReserved + estimate <= limit`),
null limit = explicit unpriced, unconfigured throws; settle remains a
single `recordUsage(actual)`. Test-first (`tests/budget-metering.test.ts`):
unconfigured, null-limit, boundary ±in-flight, no-usage-row, settle-once
visibility. No provider/egress effect; gateway itself remains unbuilt
pending allowance.

#### Gateway scaffolding execution — 2026-12-13

`src/gateway.ts` implements the ADR-033 packet offline (no provider effect):
allowlist exact-match ops, reserve/settle metering via `checkCostBudget`
(single `recordUsage(actual)` settle; in-flight reserves tracked per run),
128 KiB/256 KiB payload caps separate from 4 KiB/64 KiB control frames,
30 s timeout race, scrubbed transport/http errors (pattern class/status
only), per-request allowance-expiry + killed-run rechecks, and an HTTPS
transport factory (credentials via supervisor-side header factory only;
streaming cap enforcement deferred, noted in code). Test-first
(`tests/gateway.test.ts`, 5 cases incl. concurrent in-flight reserve
denial). No allowance values recorded yet — first real call still gated.

#### Gateway outbox adapter execution — 2026-12-13

`gatewayOutboxAdapter` + `gatewayIntentPayload` in `src/gateway.ts`
(synthetic identities `fixture:gateway-call` / `fixture:gateway:<op>` per
store adapter validation): hash-bound payload (`requestHash` verified
pre-transport), call-log idempotency, lost-ack reconciliation via
`reconcileOutbox` (relay refuses `unknown` intents before dispatch —
reconcile is the explicit step, as in the demo arc). Test-first
(`tests/gateway-outbox.test.ts`, 3 cases): apply+settle once, lost-ack
reconcile without redispatch/double-settle, hash-mismatch never reaches
transport. No allowance values recorded yet; transport remains injected
(fake in tests, HTTPS factory unwired to any provider).

#### Scan refresh (2026-12-14) execution

Artifacts rebuilt hash-identical after `/tmp` wipe (Bun `10702245…`,
seccomp `ecae3b49…`/`4d3230dc…`, rootfs `9f233466…`; Trivy tarball
`c9504e6f…`/binary `ced1c210…` verified). Fresh DB `364d7b6c…`,
NextUpdate `2026-12-15T01:16:37Z`; rescan: 207 findings, 0 fixable —
CRITICAL 1 + HIGH 8 (same 9 named exceptions), MEDIUM 93, LOW 89,
UNKNOWN 16. Mechanical extension under unchanged Decision 1 policy;
scan JSON SHA-256 `f6cfceeb…`. Review date 2027-01-11 unchanged.

#### Scan refresh (2026-12-13 later) execution

Fresh DB `b21f25ee…`, NextUpdate `2026-12-14T13:00:50Z`; rescan of
manifest `9f233466…`: 207 findings, 0 fixable — CRITICAL 1 + HIGH 8 (the
same 9 named exceptions), MEDIUM 93, LOW 89, UNKNOWN 16. Mechanical
extension under the unchanged Decision 1 policy recorded by agent;
owner disposition via the REV-641a9b8 review (pending signature). Scan
JSON SHA-256 `189762ad…`. Recheck NextUpdate at merge.

#### Scan refresh (2026-12-13) execution

Artifacts rebuilt hash-identical after `/tmp` wipe (Bun `10702245…`,
seccomp `ecae3b49…`/`4d3230dc…`, rootfs manifest `9f233466…`). Fresh
Trivy 0.77.0 DB `bd37b426…`, NextUpdate `2026-12-14T07:11:10Z`; rescan of
the same manifest: **207 findings, 0 fixable** — CRITICAL 1
(`CVE-2023-45853`), HIGH 8 (same named set), MEDIUM 93, LOW 89,
UNKNOWN 16. Decision 1 policy holds (zero-fixable rule; named exceptions
unchanged); validity extended to the new NextUpdate. Scan JSON SHA-256
`009c297b…`. Docs only.

#### G2 closure recording — 2026-12-12

Owner verdict: APPROVE REV-50801a3-G2preclosure + R-010/R-011 fixes in
`58b1c86`; sign on behalf ISHAN. Disposition fields signed (agent-recorded
per explicit owner instruction, 2026-12-12T14:22Z) on all four packet
reviews (`d888c73`, `b2b9e01`, `d7017c2`, `50801a3`); R-009 discharged.
**G2 CLOSED for the offline direct-crun profile** under revised Option-2
exit criteria (decisions.md closure entry; ROADMAP closure note): lab
pass, recovery lab, sessionless workload, gitleaks clean, scan DB valid
at recording (NextUpdate 2026-12-13T07:06:32Z). Limits unchanged:
synthetic/lab scale, named host profile; providers/egress disabled;
P3 entry gate carries step-8, linger/second-host, rows 4–5 remainders.
Docs only.

#### 50801a3 re-review persistence + R-010/R-011 execution — 2026-12-12

Review `REV-50801a3-G2preclosure` persisted at
`research/reviews/2026-12-12-p2-g2-packet-50801a3.md` (+ pinning): READY
FOR HUMAN REVIEW, no Critical/High; R-010 (Medium: rows 3–5 disposition)
addressed with explicit per-row accepted-basis/P3-remainder text in
packet58 Recommendation + ROADMAP P3 entry gate; R-011 (Low: stale
temporal layers) reconciled in packet58/report60. Closure recording
remains owner action after signature; scan check at recording time
(valid to 2026-12-13T07:06:32Z). Docs only.

#### G2 gate revision (Option 2) execution — 2026-12-12

Owner directed the recommended path. ROADMAP amended: P2 step 8 moved to
P3 entry gate; G2 exit revised to offline direct-profile slice
(kill/restart, safety corpus at synthetic/lab scale, named sessionless
target); real-provider proof + linger/second-host provisioning are
P3/staging gates. Companion owner decisions recorded in decisions.md
(recovery trust boundaries accepted as implemented). Packet58/report60
updated. Scan DB still valid to 2026-12-13T07:06:32Z. Final closure
recording follows re-review of this revision; G2 not yet recorded closed.
Docs only; lint/diff-check pass.

#### WP-2b-10 CLI recovery + gitleaks execution — 2026-12-12

Owner verdict recorded: accepts `5240dce` as accurate P2 offline-profile
milestone; G2 held open pending owner decisions + secret scan/CLI wiring
(this slice). Prior review files’ PENDING fields unchanged; this record +
decisions entry are the attributable disposition addendum (R-009 partial:
owner choice on report60 option and linger scope still pending).
`recoverDirectDomain` production path enforces `/sys/fs/cgroup` parent
(`allowFakeParent` test seam only, never CLI-set); new `loom recover
--db --domain --cgroup-parent [--controller-gone]` supervisor command
(JSON result; refusal writes nothing). Tests: non-sysfs refusal unit +
CLI interrupted/backend/missing-arg cases. Gitleaks 8.30.1 (tarball
SHA-256 `551f6fc8…` verified vs release checksums; binary `88f91962…`):
152 commits, 3.28 MB, **no leaks found**, exit 0. Gates: lint/typecheck
exit 0; **232 pass/0 fail**, coverage 95.23%/91.36%; drill/audit/diff-check
exit 0. Uncommitted at record time.

#### d7017c2 re-review persistence + R-008 execution — 2026-12-12

Review `REV-d7017c2-G2postreview` persisted at
`research/reviews/2026-12-12-p2-g2-packet-d7017c2.md` (+ pinning record):
READY FOR HUMAN REVIEW, no Critical/High/Medium; blockers-as-updated
accurate, WP-2b-9 sound within trusted-supervisor boundary, report60
framing correct. R-008 (Low, packet main-table/blocker/recommendation +
report57 disposition/count contradictions) remediated in place. R-009
(prior human dispositions still PENDING fields) remains Ishan’s to record;
not filled by agent. Docs only.

#### Step-3 brief + packet update execution — 2026-12-12

Report [60](research/pi/60-p2-g2-step8-decision-brief.md): step-8 options
(provider authorization vs recommended G2 gate revision to offline
profile vs hold); advisory only, no authorization adopted. Packet58 gains
post-review evidence update (blockers 1–2 discharged on this host,
blocker 3 partial, scan NextUpdate 2026-12-13T07:06:32Z). Fixed-revision
re-review launched on the resulting commit. Docs only.

#### Headless workload qualification execution — 2026-12-12

Report [59](research/pi/59-p2-headless-workload-qualification.md): named
sessionless target (setsid `env -i`, no tty; Linger=no boundary recorded)
+ representative offline workload through the normal driver: exit 0,
`failure:null, stopped:true, candidateShaOk:true`, checks
inputWriteDenied/rootfsWriteDenied/networkDenied (ECONNREFUSED) all true,
heartbeat descendant cleaned, no leftover leaf. Scan DB still valid to
2026-12-13T07:06:32Z (earlier “expired” summary wording corrected).
Blockers 3 (linger/second host), 4, 5 unchanged.

#### WP-2b-9 drain-tightening + recovery-lab execution — 2026-12-12

Committed `1520fe7` (230 pass). Drain-by-disappearance now requires
anchoredRemoval evidence (events ENOENT/ENODEV + pathname ENOENT +
`(deleted)` fd symlink); moved-leaf refuses. Recovery requires
`controllerGone:true` attestation (`interrupted` refusal otherwise,
untouched). Lab: normal pinned eval passes strict rule; stubborn-worker
driver killed `-9` at `populated 1`, second-process
`recoverDirectDomain` drained it — `stopped:true`, recovered-stopped
`unknown` (`leaf:36:10135`), still unresolved; crun delete rc 0 (report57
WP-2b-9 addendum; three harness-bug attempts diagnosed en route). Mount
detached after. Docs only this record; blockers 3–5 unchanged.

#### Lab rerun + crun-removal drain fix execution — 2026-12-12

Owner enabled passwordless sudo. Pinned lab eval first run at WP-2b-7/8
revision failed `cleanup`/not-stopped (anchor persisted, candidate
written): live crun client removes the cgroup on init exit before the
anchored fd sees `populated 0` (spike runs 1–2 race). Fix: anchored
generation disappearance (fd unreadable + pathname gone) counts as
drained (cgroup removal only when empty), in driver wait and recovery;
test-first `vanish-leaf` red→green both paths. Re-run: exit 0,
`failure:null, stopped:true, candidateShaOk:true`, 165531-owned, no
leftover leaf; run workspace dirs removed, mount/loop detached after.
Targeted 20/20; lint/typecheck exit 0; full suite **228 pass/0 fail**,
coverage 95.21%/91.34%; drill/audit/diff-check exit 0. Blocker 1
discharged on this host; blockers 3–5 unchanged. Uncommitted at record time.

#### Headless spike + scan refresh execution — 2026-12-12

Owner “commit and continue” (tree was clean; `b1d42e0` already pushed).
Blocker 3 partial: controller-loss spike reproduced run 3 under
`setsid env -i` with no controlling terminal (report57 addendum; still
needs user-manager linger + second host). Scan refresh: DB `d6256f91…`
NextUpdate 2026-12-13T07:06:32Z; 205 findings, 0 fixable, same 9 named
exceptions (MEDIUM 93/UNKNOWN 14); Decision 1 validity extended. Docs/lab
only; blockers 1, 3–5 unchanged.

#### WP-2b-8 identity-persistence/recovery execution — 2026-12-12

Owner reported human review complete, directed push + continue (`dab72bf`
already remote; tracking ref synced). Blocker 2 slice: `started`
evidenceRef now `trace:direct-started:leaf:<dev>:<ino>`; new exported
`recoverDirectDomain` — identity-verified (persisted dev+ino, O_NOFOLLOW
reopen cross-process), drains via anchored fd (`cgroup.kill` + strict
populated poll), records `trace:direct-recovered-stopped:leaf:<dev>:<ino>`
as `unknown`. Stop-only: no quiescence, no fence release, domain stays
unresolved/non-reusable; mismatched/missing/pre-WP-2b-8 identity refuses
untouched. Test-first (missing export red → green): persistence assert,
identity-match drain, mismatch/missing refusal with stale leaf untouched.
Targeted 18/18; lint/typecheck exit 0; full suite **226 pass/0 fail**,
coverage 95.16%/91.31%; drill/audit/diff-check exit 0. Uncommitted at
record time. Blockers 1 (lab rerun), 3–5 unchanged.

#### G2 packet review + remediation execution — 2026-12-12

Ishan-reviewer report on `d888c73f8ca533b2768c655a4afd88809033be93` (CI run
48947839254 success) persisted at
`research/reviews/2026-12-12-p2-g2-packet-d888c73.md` (+ parent pinning
record, R-005): **READY FOR HUMAN REVIEW**, human disposition PENDING, no
Critical/High. Post-review remediation in this follow-up (unreviewed,
awaiting Ishan): R-001 pre-spawn leaf-absence fail-closed, R-003 strict
exactly-one `populated` parsing (both test-first red→green), R-002
non-atomic-rmdir wording, R-004 observer §§1–3 disposition row in report58,
R-005 row-7 revision qualifier. Blockers 1–6 unchanged. Committed as
`b2b9e01`; gates at that revision: lint/typecheck pass, **221 pass/0 fail**,
coverage 95.07%/91.28%, drill/audit/diff-check pass (local Bun 1.4.5);
CI run 48948404014 success. Re-review `REV-b2b9e01-G2remediation` persisted
at `research/reviews/2026-12-12-p2-g2-packet-b2b9e01.md` (READY FOR HUMAN
REVIEW, disposition PENDING). Follow-up tidy (owner-noted minors): stale
decisions wording/typos corrected, targeted count now 15/15, pre-existing-
leaf test asserts spawn skipped + stale leaf untouched, malformed/missing
`populated` tests added, `leafEmptyTimeoutMs` option (default 3000 ms).

#### G2 packet + spike + rescan execution — 2026-12-12

Reports [57](research/pi/57-p2-wp2b7-controller-loss-spike.md) (WP-2b-7 +
controller-loss spike runs 1–3: cross-process dev+ino identity, anchored
drain to `populated 0` after driver+client `-9`; crun self-cleanup variant
recorded; store persistence of dev+ino = next slice) and
[58](research/pi/58-p2-g2-closure-packet.md) (roadmap P2 work/proof mapped
to evidence vs blockers; step-8 provider runs + gate text = owner decision).
Fresh Trivy rescan (pinned 0.77.0, DB `128919c3…`, NextUpdate
2026-12-13T01:13Z): 205 findings, 0 fixable, same 9 named exceptions —
Decision 1 policy holds until DB NextUpdate. Spike harness preserved at
`research/pi/probes/p2-direct-controller-loss/`. Docs/lab only; G2 unchanged.

#### WP-2b-7 anchored-stop execution — 2026-12-12

Owner approved G2-closure plan steps 1–2 (recommended solutions approved).
Removed WP-2b-6 pathname fallback: anchor mandatory (poll ≤1 s after
creation; failure → `cleanup`, never stopped), all leaf I/O via held dirfd
(`/proc/self/fd/<fd>/…`), identity-guarded rmdir only. Test-first no-leaf
red→green; recreated-leaf/happy unchanged. Gates: targeted 11/11;
lint/typecheck exit 0; full suite **219 pass/0 fail**, coverage
95.02%/91.27%; drill/audit/diff-check exit 0 (local Bun 1.4.5). Lab eval
re-run **BLOCKED**: workspace mount needs interactive polkit/passwordless
sudo, absent in this session (sudoers grant from 2026-12-11 not present;
udisksctl NotAuthorizedCanObtain; unshare losetup denied) — exact owner
commands in report57; no pass claimed. Rootfs rebuilt byte-identical
(manifest `9f233466…`); seccomp profiles regenerated hash-exact
(`ecae3b49…`/`4d3230dc…`). Committed as `d888c73`; CI run 48947839254 success.

#### WP-2b-6 retained-identity execution — 2026-12-11

Test-first recreated-leaf fake failed (stopped=true), then anchored the leaf:
dirfd held from creation (`O_DIRECTORY|O_NOFOLLOW`, dev+ino via bigint
fstat); stop proof requires identity intact — recreated/missing leaf yields
`cleanup` failure and is never killed/rmdir'd by the driver; fd closed in
cleanup. Fake watcher race (exit handler clearing kill watcher) fixed in
test. Verification: targeted runner-direct 10 pass; lint/typecheck exit 0;
full suite **218 pass/0 fail**, coverage 94.78%/91.11%; drill/audit/
diff-check exit 0. Pinned lab eval re-run on real crun (sudo loop mount,
wp1h rootfs + minimized profile) passes identically, no leftover leaf;
mount/loop detached after. Uncommitted.

#### WP-2b-3 lab-pass execution — 2026-12-11

Owner enabled passwordless sudo. Agent mounted the existing 2 GiB workspace
image (`sudo losetup` → `/dev/loop0`, ext4 `rw,nosuid,nodev` at
`/run/media/zeref/loom-workspace`) and ran the pinned lab eval
(WP-1h rootfs `9f233466…` + WP-1f profile `4d3230dc…`): exit 0,
`failure:null, stopped:true, candidateShaOk:true`, candidate owned
165531:165531, events admitted/created/started/stop-requested×2/unknown,
no leftover leaf. This run's workspace dir removed (pre-existing lab
`domain-*` dirs untouched); mount + loop cleanly detached afterward.
report52 addendum + decisions entry record the pass; ADR-031 acceptance
condition discharged on this host. Docs only this slice; lint/diff-check pass.

#### Owner-decisions execution — 2026-12-11

Mount re-attempted (udisksctl, incl. pty+pkttyagent): still
`NotAuthorizedCanObtain` — no controlling terminal/password in agent session;
lab eval therefore not run to completion and no pass claimed. Recorded owner
Decision 1 scan policy (Option 2: zero-fixable rule, 9 named unfixed
exceptions across 6 CVE IDs tied to manifest `9f233466…`, NextUpdate
freshness + review date 2027-01-11, synthetic/offline-only boundary, Bun key
re-pin note) in decisions.md. Accepted ADR-031 with ADR-006 amended for the
direct-crun P2 profile (Docker fallback retained), conditions recorded
(WP-2b-3 pass-path open, G2 unchanged). Fixed `********` typo and stale
`Uncommitted.` markers for committed slices. Docs only; lint/validator pass.

#### Decision-brief execution — 2026-12-11

Added report56 consolidating gate evidence (WP-0a–WP-2b-5) into owner
decisions: scan policy options for the 205-finding/0-fixable artifact
(recommended draft: zero-fixable rule + named unfixed exceptions, synthetic/
offline only), ADR-031 acceptance sequencing (recommended: decide policy +
mount pass-path, then accept with ADR-006 amended for P2 profile), and the
interactive mount step. Fresh `gh` checks: Bun #50322 / Moby #54399 OPEN,
zero comments. Advisory only — ADR-031 stays Proposed, no policy adopted.
Validator/lint/diff-check exit 0. Committed as e3a2b29.

#### WP-2b-5 lab-eval-pinning execution — 2026-12-11

Eval-only hardening: `LOOM_LAB_DIRECT_ROOTFS_SHA256` +
`LOOM_LAB_DIRECT_SECCOMP_SHA256` are now required (64-hex, `sha256:` prefix
stripped); admitted `artifactDigest`/`seccompSha256` come from those pins,
not from hashing the supplied paths (previously self-consistent/tautological).
Verification: lint exit 0 (44 files), typecheck exit 0; eval without pins
fails fast with the env-contract error; with WP-1h/WP-1f pins
(`9f233466…`/`4d3230dc…`) it blocks at ENOENT under the absent workspace
mount (WP-2b-3 blocker unchanged). No driver/store change. Committed as 1ac6552.

#### WP-1h reproducible-build execution — 2026-12-11

Added `scripts/build-direct-rootfs.ts` (+ tsconfig include): pinned-digest
fetch/verify, cached blobs, GNU-tar unpack, verified-Bun overlay, 65532
entries, mapped-userns apt upgrade (auto ranges; single-mapping chown failure
recorded), CA-after-apt with dereference+symlink assert (two copy bugs found
by manifest diffing and fixed), hygiene strip incl. volatile
ldconfig/alternatives files, manifest via `directRootfsManifest`.
Reproduction: manifest `9f233466…`; per-file diff vs WP-1g shows zero
differing common files, only the two stripped volatiles absent by design.
Rescan (frozen DB ~6 h): identical 205/0-fixable. Harness trial on
script-built rootfs passes (clone3 ENOSYS, SHA ok, teardown 0.051 s); lab
eval still mount-blocked. Lint/typecheck exit 0 (script included). Committed as 76bd4e2.

#### WP-1g rootfs-hygiene execution — 2026-12-11

Copied WP-1e rootfs to `/tmp/opencode/wp1g/rootfs`; stripped apt lists
(19 MiB), archives, apt/dpkg logs; restored pristine WP-1d resolv.conf.
Manifest `6883facd…` (3275 files). Rescan frozen DB (age ~5 h): identical
205 findings / 0 fixable vs WP-1e (scan sha `12b699bc…`). Harness trial with
WP-1f minimized profile passes (clone3 ENOSYS, candidate SHA ok,
165531-owned, teardown 0.05 s); lab eval not used (workspace mount blocked).
Validator recomputes manifest/scan/trial. Lint exit 0. Committed as cd3f63d.

#### WP-1f seccomp-minimization execution — 2026-12-11

Greedy ALLOW-group removal vs WP-1b harness (16 removal trials + final):
removed ptrace group, 5× personality groups, sync_file_range2/swapcontext,
arm/s390/riscv variants, modify_ldt, set_tls/cacheflush/breakpoint and a
duplicate clone group; core 349 group + arch_prctl + clone kept (removal
broke trial). Greedy `socket` removal passed spuriously (seccomp-deny ≡
netns-block in probe) — restored in recommended profile. Recommended
canonical sha256 `4d3230dc…` (from `ecae3b49…`), re-trial clean
(Seccomp 2, clone3 ENOSYS, candidate SHA ok). Empirical for synthetic flow
only; report53 records limits. Validator recomputes hashes/counts. Lint
exit 0. Committed as e763f0e.

#### WP-2b-3 workspace-validation execution — 2026-12-11

Exported `inspectWorkspace` from `runner.ts` (reuse only); direct driver
real spawns now require `workspaceMount`/`workspaceImage` and pass
`inspectWorkspace` before admission (fake-spawn seam skips, documented).
Red-first: real-mode test resolved pre-implementation, now rejects
`preflight` with zero admissions (missing opts and bogus mount/image).
Verification: targeted runner-direct 8 pass; lint exit 0 (43 files);
typecheck exit 0; full suite **216 pass/0 fail**, coverage 94.78%/91.14%;
drill/audit/diff-check exit 0. Lab pass-path BLOCKED: 2 GiB image present
but unmounted; udisks loop-setup fails (no controlling terminal/polkit),
sudo needs password — exact errors in report52; eval fails ENOENT at mount
creation. No claim waived. Committed as d609685.

#### WP-1e package-refresh execution — 2026-12-11

Pin rechecked unchanged (`311f7a19…`). Copied WP-1d rootfs to
`/tmp/opencode/wp1e/rootfs`; apt upgrade inside
`unshare -Urmpf --map-users=auto --map-groups=auto` chroot (first
single-mapping attempt failed dpkg chown to unmapped `shadow`; auto ranges
fix it): exit 0, 16 packages (libc6 deb12u15, util-linux deb12u4, pam
deb12u3, zlib deb12u1). New manifest `29fbdfc8…` (3286 files, apt state
included — hygiene note). Rescan same frozen DB (age ~4 h): 256→205,
CRITICAL 1/HIGH 8, **0 fixable** remaining. Driver lab eval on upgraded
rootfs passes (SHA ok, 165531-owned, stopped). Validator recomputes
manifest/scan/bun hashes. No policy adopted. Committed as f766869.

#### WP-1d package-base execution — 2026-12-11

Pinned `debian:12-slim` amd64 manifest `311f7a19…` (bytes hash == tag digest);
config `b1cc73e6…` + single layer `b1dd3d11…` downloaded by digest with
per-blob SHA-256 verified; GNU-tar unpack (Python data-filter rejects Debian
absolute symlinks); overlay WP-1a verified Bun 1.4.4, 65532 passwd/group,
host CA bundle. Rootfs manifest (3267 files) `e5a88746…`. Rescan with WP-1c
frozen DB: Debian 12.15, 256 vulns (CRITICAL 1, HIGH 24, MEDIUM 115, LOW 99,
UNKNOWN 17; 51 fixable) — full list in report50, no policy adopted. Driver lab
eval on new rootfs passes (candidate SHA ok, 165531-owned, stopped, no leaf).
Validator recomputes blob/rootfs/scan hashes. Committed as 3ed45c0.

#### WP-1c vulnerability-scan execution — 2026-12-11

Pinned Trivy 0.77.0 in `/tmp/opencode/wp1scan` (tarball sha256 verified vs
release checksums; binary `ced1c210…`; Sigstore bundle present, cosign absent
→ unverified, recorded). Froze DB first: `mirror.gcr.io/aquasec/trivy-db:2`
metadata v2 UpdatedAt 2026-12-11T07:12Z, DownloadedAt 11:21Z, db sha256
`432099b4…`. Scanned WP-1a rootfs offline (`--skip-db-update`, empty trusted
config, full inventory): exit 0, `Results: []`, 0 language files — **zero
coverage** (no package inventory/os-release in rootfs), recorded as such in
report49; no clean-image claim, no acceptance policy adopted. Validator
recomputes binary/DB/scan hashes and counts. Lint exit 0. Committed as ccc72c4.

#### WP-2b-2 direct driver execution — 2026-12-11

Test-first fake-launcher tests (happy/early-exit/ready-timeout/bad-protocol/
v1+preflight guards) failed on missing `runDirectDomain`, then implemented:
preflight via exported `inspectInput`/`canonical`, busy-fence admission,
bundle write, crun spawn over pipes, supervise loop (100 ms `writeGate`,
ready/wall timers, exact frame validation), cooperative stop, leaf
`cgroup.kill` + subtree-populated proof, unqualified `unknown` recording
mirroring the Docker path. Lab eval `tests/evals/runner-direct.ts` (gated
`LOOM_LAB_DIRECT_*`) passes on real crun + WP-1a rootfs + WP-1b profile:
`failure:null, stopped:true`, candidate SHA ok, host-owned 165531:165531,
events admitted/created/started/stop-requested×2/unknown, no leftover leaf.
Verification: targeted runner-direct+domains 36 pass; lint exit 0 (43 files);
typecheck exit 0; full suite **215 pass/0 fail** (was 210), coverage
94.78%/91.06% (driver lab-only branches uncovered portably — recorded, not
waived); drill/audit exit 0. Ext4 workspace-mount validation
not ported (recorded gap). Committed as 4e9c05a.

#### WP-2b-1 bundle builder execution — 2026-12-11

Test-first: `tests/runner-direct.test.ts` failed on missing module, then
implemented pure `buildDirectBundleConfig` in `src/runner-direct.ts`
(capabilities dropped, mappings from hostUid/subuidBase, resources from the
v2 profile, leaf-derived `cgroupsPath`, seccomp passthrough with shape
validation, masked/readonly paths; v1/invalid inputs rejected). No launches,
bundle writes, store/schema/index changes. Verification: targeted
runner-direct+domains 31 pass; lint exit 0 (41 files); typecheck exit 0;
full suite **210 pass/0 fail** (was 208), coverage 96.26%/92.27%; drill and
`bun audit` exit 0; diff-check exit 0. Gitleaks absent — none claimed.
Committed as 9367e34.

#### WP-2a store profile-v2 execution — 2026-12-11

Test-first: new v2/migration/guard tests failed 6 (23 existing pass) on
`Unknown action field`/user_version 6. Implemented schema v7 (domains table
rebuild with FK-off + foreign_key_check inside the migration transaction;
signature chain v6 retained), profile v2 (`backend:"crun"`, artifact digest,
cgroup leaf, `crun://` endpoint), v1 hash frozen byte-for-byte, branched
`readDomain` validation, Docker launcher `backend` guards, v6 fixture +
preservation test; current-version expectations updated 6→7 across suites.
Verification: targeted domains 29 pass; `bun run lint` exit 0; `tsc --noEmit`
exit 0; full `bun test --coverage` **208 pass/0 fail** (was 203; +5 tests),
coverage 95.88% funcs / 91.76% lines; drill exit 0; `bun audit` exit 0 (14
packages); `git diff --check` exit 0. Gitleaks absent — none claimed. No
driver/lab/host contact; ADR-031 stays Proposed. Committed as e2dfa67.

#### WP-1b seccomp execution — 2026-12-11

Pinned Docker-default profile `docker/docker@311b9ff…` (v24.0.7) sha256
`5e799429…`; adapted OCI profile (canonical sha256 `ecae3b49…`) resolving
capability-conditional groups for empty cap set/x86_64 (verbatim copy silently
unconditions `clone3`/`mount`/`setns` groups — recorded finding). A/B trial on
WP-1a rootfs, UID 65532: control Seccomp 0 clone3 EINVAL(22); profiled
Seccomp 2 clone3 ENOSYS(38); normal flow, candidate SHA, heartbeat, teardown
0.050 s identical. `ptrace` is allowed by this profile (first probe result,
replaced). No scanner/code/schema/host change. Validator/lint/diff-check
exit 0. Committed as a46c367.

#### WP-1a provenance/rootfs execution — 2026-12-11

Official Bun 1.4.4 assets fetched to `/tmp/opencode/wp1a/downloads` only.
Fingerprint `F3DCC08A8572C0749B3E18888EAB4D40A7B22B59` corroborated at pinned
commit (`upload-assets.ts:56`, `dockerhub/debian-slim/Dockerfile:57`
`--assert-signer`); public key fetched by fingerprint from
`hkps://keys.openpgp.org` into throwaway GNUPGHOME (Robobun <robobun@oven.sh>,
created 2023-01-25, expires 2026-12-11T10:32:55Z). Isolated
`gpg --assert-signer --verify SHASUMS256.txt.asc` exit 0
(GOODSIG/VALIDSIG 2026-10-22/ASSERT_SIGNER); zip sha256
`bf8ccbfb…395c` matches signed SHASUMS; extracted binary sha256
`10702245…ac235`, `--version` 1.4.4. Rootfs manifest SHA-256
`2bc65748…fcf1` (10 files incl. loader-path fix, passwd/group 65532, CA
bundle). UID-65532 crun trial: exact uid/gid_map readback
(`0→1000, 65532→165531`), candidate host-owned 165531 mode640 SHA-verified
via default ACL, tmpfs needs `mode=1777`, teardown 0.051 s. No scanner/
seccomp/WP-2 work; no host keyring/package changes. Validator/lint/
diff-check exit 0 (see below). Committed as 956a227.

#### WP-0b spike execution — 2026-12-11

Throwaway harness `/tmp/opencode/wp0b-spike/` (rootless crun 1.31, cgroupfs,
host Bun rootfs copy, synthetic worker): 10 trials + client-kill + jitter
proxy. Results (report46): spawn-to-ready max 0.029 s (gate ≤5 s), candidate
SHA/protocol all trials, input/rootfs write denied, network blocked,
`pids.max`=256/`memory.max` readback exact, detached descendant stopped by
leaf `cgroup.kill` in ≤0.051 s (also after client SIGKILL), heartbeat stable
after kill, jitter proxy 201 ticks max 17 ms/lateness 1 ms (gate 500 ms).
Not proven: 65532 ACL mapping (worker UID 0), seccomp profile (none set),
`--systemd-cgroup`, observer generation identity, DB fence, WP-1 artifact.
Verification: validator exit 0 against retained `results.json`; lint and
`git diff --check` exit 0; no leftover leaves/repo spike files. App gates
N/A (no repo code); Gitleaks absent, none claimed. Committed as 6e0fb70.

#### Readiness-concerns execution — 2026-12-11

Owner directs working the seven verified concerns. Docs/design slice: synced
ADR-031 rationale and report44 (pidfd-from-birth/provenance/Firecracker-primary
claims removed; ADR-031 stays Proposed); specified WP-2 store profile/schema
v2 as additive spike-gated prerequisite (no speculative schema before WP-0b
binding proof); enumerated WP-1 base-maintenance obligations and single Bun
version pin; limited WP-0b to the WP-0a host profile with cgroup-manager/
AppArmor preflight; set numeric spike gates from profile anchors
(spawn-to-ready ≤5 s ×10, teardown ≤2 s, heartbeat tick ≤500 ms under ≥60 s
disk writes); deferred allowlisted egress. Verification:
`bun run lint` exit 0; `python3 -I -B /tmp/opencode/loom-readiness/validate.py`
exit 0; `git diff --check` exit 0. Typecheck/tests/drill/audit N/A (docs);
Gitleaks absent, none claimed. No spike/code/schema/install/launch or status
change. Committed as 6a9ef2d.

#### WP-0a feasibility-check execution — 2026-12-11

Owner “proceed with the recommended solution” executed as step 1 only, then
tightened per review before WP-0b approval. Read-only probes (report45):
Linux 7.3.6-17-omarchy x86_64, uid 1000; `/dev/kvm` and `/dev/net/tun`
readable+writable, `svm` present; `/dev/vsock` and `firecracker`/`jailer`
absent; `crun` 1.31/`bwrap` 0.13.1/`runc` 1.6.0/`systemd-run` 262/`newuidmap`
present (`slirp4netns` absent); `/etc/subuid` and `/etc/subgid` record
`<operator>:100000:65536`; cgroup2 root controllers include cpu/memory/pids/io,
user+app slices enable cpu/memory/pids (io not delegated), `app.slice`
user-writable, `cgroup.kill` present. Bun `Subprocess` exposes pid/exited/kill,
no pidfd — report44/ADR-031 “pidfd from birth” corrected as overclaimed;
cgroup leaf placed before exec is a locator, not durable identity (retained
handles/subtree proof required). Recommendation:
separately approved WP-0b crun spike (testing `--systemd-cgroup` vs
headless CI / `cgroupfs`, actual-map readback before `65532 -> 165531` ACLs
under the assumed automatic mapping, pre-unpacked read-only
rootfs, spawn/teardown latency, and 100 ms `writeGate` heartbeat jitter under
disk writes); `systemd-run --user --scope` + `bwrap` fallback requires
`--seccomp FD`, `MemorySwapMax=0`, failed-unit evidence retention instead of
blind `--collect`, and single-UID limits;
Firecracker deferred. Verification (historical claim narrowed 2026-12-11):
original probe outputs were not retained and the exact historical validator
invocation is unavailable, so the earlier “host facts match probes” wording is
withdrawn — facts above are recorded observations only. Fresh checks on the
corrected docs: `bun run lint` exit 0 (39 files);
`python3 -I -B /tmp/opencode/loom-wp0a/validate.py` exit 0 (sanitization,
source citations, mapping/identity/retention wording, links, ADR-031
`Proposed`, docs-only diff); `git diff --check` exit 0. `gitleaks` absent
(`command -v gitleaks` exit 1) — no secret scan claimed or installed.
Typecheck/tests/coverage/drill/dependency audit N/A (docs only). No installs,
sandbox launches, cgroup creation, daemon/credential contact, spike,
ADR-status or G2 change.

Review corrections (2026-12-11): committed review `fdf52c3`; sanitized account
evidence, narrowed historical validation claim, added report45 Sources, stated
crun automatic-mapping assumption with actual-map readback, qualified cgroup
identity (locator + retained handles/subtree proof), and replaced blind
`--collect` with failed-unit evidence retention. No reprobe/install/launch.

#### Scan-research correction execution — 2026-12-10

Committed the unchanged review as `70eac2f`. Corrected report43's R-001–R-004
procedure and linked contract/report44 wording; the review's findings/disposition
remain historical and pending human review. Added the replacement source ledger:
six revision-bound official document bodies plus one revision-resolution response,
all HTTP 200, unauthenticated/no redirects/identity encoding, 20s request timeouts,
524288-byte body cap. No original private bodies recovered or falsely revalidated.

Validation: `bun run lint` exits 0 (39 files);
`python3 -I -B /tmp/opencode/loom-scan-corrections-20261210/validate.py`
exits 0 (seven source lengths/hashes/citations, two inventory commands,
R-001–R-004 traceability, 29 local links, target digests, unchanged
application/tests/package/lock/committed review); `git diff --check` exits 0.
Full correction diff/source ledger reviewed. `command -v gitleaks` exits 1:
trusted secret scanner unavailable, no substitute scan claimed and none installed.
App typecheck/tests/coverage/drill and dependency audit N/A (docs only).
No scanner/DB/image acquisition, installation, runtime probe, scan, acceptance
policy adoption, push or G2/phase change. Corrections remain uncommitted.

#### Vulnerability-scan research execution — 2026-12-10

Delegate (8 official bodies, hashes verified; parent spot-checks Grype
fail-on config text, page bytes drift noted) defines digest-pinned
Trivy/Grype shapes, DB freeze/air-gap paths and reproducibility pinning
(tool+binary hash, DB snapshot identity, argv/env/CWD, exit code). DB signing
and anonymous pull undocumented; Grype docs conflict on fail-on exit code
(1 vs 2). No scanner installed/executed, no pull/run, no result claimed.
Report43 records procedure/blockers; contract row updated.

#### CLI audit verb execution — 2026-12-09

Test-first CLI test failed on unknown `audit` command, then implemented
read-only `loom audit --db PATH [--json]` (absent DB creates nothing; extra
options rejected; help/docs updated). Verification: targeted cli+domains
35 pass; full suite 203 pass/0 fail; lint/typecheck/drill/audit/diff-check
pass. No stop/dispatch verb, schema or backend contact.

#### Startup audit implementation execution — 2026-12-09

Test-first: new domains test failed with `auditUnresolvedDomains is not a
function` (23 other tests pass), then implemented redacted read-only
`auditUnresolvedDomains` in `src/store.ts` + index export. Verification:
targeted 24 pass; full `bun test --coverage` 202 pass/0 fail (was 201);
lint/check/drill/audit/diff-check pass after formatting fixes. No CLI verb,
dispatch, schema or backend contact. Upstream issues still OPEN/no replies.

#### Image signature research execution — 2026-12-09

Owner selects source-only signature research. Delegate (8 official bodies)
establishes SLSA v1 predicate token `slsaprovenance1`, keyless identity+issuer
requirements and strict Rekor/SCT defaults; parent re-fetches and hash-matches
the cosign command doc. Binding to the pinned workflow stops verification:
no cosign step, no `id-token: write`, plain build-push-action (not GitHub
Builder signing), so no parent-bound Fulcio identity exists to pin and any
attestation signature/discovery on Docker Hub remains unknown. Report41
records the not-executed command shape and scoped blocker; image remains
unqualified. No install/execution/pull/run.

#### Image provenance re-check execution — 2026-12-09

Bounded registry-only re-check (anonymous pull scope, no pull/run/container):
`oven/bun:1.4.4-slim` index digest still matches the contract record and the
amd64 manifest has one referrer attestation (SLSA provenance v1; builder Actions
run `39761233959` attempt 1, head SHA = pinned Bun revision). GitHub now reports
that run at attempt 3/`failure`, so provenance is recorded as present-but-unverified,
not a pass. Signature verification and vulnerability scan remain pending;
contract row updated. No lab/container/provider effects.

#### Upstream publication execution — 2026-12-09

Owner approves publishing both report40 questions after collaboration PR #7
merged (`5b0f349`). Pre-post authenticated `gh` dedup (bounded): Bun
`SO_PEERCRED`, `getPeerCredentials` and “peer credentials” socket searches
returned 0; Moby `embedded-containerd` client / `containerd introspection`
searches returned only unrelated or adjacent results. Created and read back
OPEN: [Bun #50322](https://github.com/oven-sh/bun/issues/50322) and
[Moby #54399](https://github.com/moby/moby/issues/54399). Sanitized bodies only;
no local paths, configs, credentials or private logs; no code/pin/runtime change.
Documentary gates recorded below; maintainer replies are future untrusted
evidence, not acceptance, shipped support or gate qualification.

#### Bounded Bun transport audit execution — 2026-11-04

Owner “start with 1” selects one bounded source-only audit at baseline `d695ccb`.
Parent reads pinned HTTP export/agent/client/outgoing sources: request custom factory
can defer socket delivery through callback/no return; truthy return is immediate,
not an awaited Promise. `socket` event handling precedes flush without waiting for
async validation. Global agent keep-alive/pool reuse can bypass creation checks;
`request(...)` is not necessarily a fresh connection. Request `signal` is stripped
from connector options; pending connector cleanup/deadline remains its own duty.
Upgrade detaches the same JS socket/head from agent/parser, not a new native identity
witness. Existing `dockerJson`/attach/shared cleanup callers unchanged. No code or
executed native/app/HTTP conformance test; future matrix only.

Native trace reaches private Rust connector→Listener→socket_body→SocketGroup C
forwarder. Delegate8 new bodies/nine retained incl reused net; parent matches four
native bodies independently, then reads four lower native bodies, plus four HTTP
bodies (parent12 successful). C/poll path stores its supplied descriptor and routes
close through it, with no explicit dup; C poll-registration failure frees poll
memory without closing there. Pre-C FD conversion/full upper failure/reconnect/GC
and public peer/descriptor lifecycle contract remain unqualified. fdIsRawSocket
is Windows conversion, not Linux credential checking; truthy native FD selection
does not select0. No native socket-kind/ownership/abort test executed.
Outcome: stop local workaround under the agreed unqualified-handoff/private-
internals rule, not a global claim Bun cannot support it. Carry precise missing
contracts to a separately selected upstream direction; no automatic new local
probe/pass or FFI/helper/private-handle implementation.
`python3 -I -B /tmp/opencode/loom-bun-transport-audit/validate.py` exits0: four
document/37 private-text verified Gitleaks8.30.1 scans;61 local links/anchors/two
code-line citations/26 pinned-source ranges;155 protected tracked-file hashes,
four HTTP/two reused/nine delegate/four lower-native hashes and four independently
matched native bodies; seven sections/29 unique ADRs/Proposed status/canonical
casing/private modes and `git diff --check`. Starting manifest alone uses the same
six exact previously verified protected-file SHA256 false-positive exceptions;
default rules elsewhere. Full diff reviewed; final document hashes retained and
separately scanned after recheck. No executed ownership/HTTP/ABI qualification.
No installed/version/artifact/runtime/process/manager/FD/socket/config/env/cache/
credential/user-data inspection, new connection, FFI/source execution/build/install,
collector/helper/proxy, lifecycle/provider spend/commit/push/publication or phase
effects. Launch provenance and independent worker gates remain open; ADR-029 Proposed.

#### Owned-platform acquisition-design execution — 2026-11-04

Owner “commit and continue” commits report37 as `3eab2ec`, then continues source-
only owned-platform acquisition design. Report38 finds no drop-in mechanism for
current attach; sketches conditional dedicated launch + ordinary daemon-created
Unix listener + same-owned-operation-connection validation before request bytes.
Pinned Moby source separates Unix create/bind/permissions/listen and HTTP Serve
from inherited activation FDs; rootless wrapper/namespace/FD-handoff joins remain
prerequisites. Credentials alone do not become current-handler attestation.

Reference-only systemd v258 resolves to `781d9d0789379d1ea1f2ecefb804d41e9c8b6c38`;
ExecStart/MainPID/ExecMainPID corroborate manager launch/status, not effective inner
config/binary/FD handler. Exact Unit InvocationID/lifecycle contract remains unread
after delegate's cumulative-budget refusal; no global absence claim. Delegate8
bodies/189,728 bytes, raw sources not persisted. Parent independently re-fetches/
matches/retains five critical ref/source bodies. Delegate actual directory has
literal `0700` suffix, permissions0700/0600; harness auto-spool outside disclosed.

Recorded Bun1.4.4 short ref resolves to
`38afee6c84fcf48c0edb2466aa4b27d287a59c30`, not fresh executable/build proof.
Two source bodies expose FD-option/native-adoption paths and FFI primitives but
do not establish a supported peer-qualified HTTP/attach transport.373,514-byte
type declaration not fetched; guessed docs path404, no current-main substitution.
No FFI loaded, compiled code, native/helper/proxy/transport implementation or
source/global API-absence claim. Actual launch provenance and supported ownership
of each operation descriptor remain explicit blockers, not permission to improvise.

`python3 -I -B /tmp/opencode/loom-acquisition-design/validate.py` exits0: four
document/26 private-text verified Gitleaks8.30.1 scans;60 local links/anchors/two
code-line citations/14 pinned-source citation ranges;154 protected tracked-file
hashes,14 retained source/reference hashes/five independent manager/ref matches;
seven active sections/29 unique ADRs/Proposed status/canonical casing, private modes
and `git diff --check`. Six previously verified exact SHA256 false positives are
allowlisted only for starting manifest/default rules elsewhere. Reference-only
capability, raw-source persistence/spool limitations and refused file/docs404 remain
explicit, not manufactured passes. Full diff reviewed; final document hashes
retained and separately scanned after recheck. No live/artifact/process/manager/FD/socket
inspection, collector/new connection, provisioning, mode activation, lifecycle,
provider/spending, commit/push/publication or G2/phase/authority changes. Existing
worker/init/OCI/cgroup/delegation/writer-domain gates intact; application lint/
typecheck/tests/coverage/dependency/native checks N/A (source/design only).

#### Owned-runtime evidence-contract execution — 2026-11-04

Owner “commit and continue” commits report36 as `ff57e61`, then selects report37's
inactive owned-launch/mode/health evidence contract. Parent traces current pathname-
based `dockerJson`, image-only backend preflight, separate attach transport, all
create/inspect/start/shared stop paths and durable domain/hash fields. A probe's
identity check cannot automatically bind later request connections. Proposed seam
stays in existing backend/transport module; no generic manager/supervisor/registry,
caller-mintable verified flag or PID/generation capability.

Draft distinguishes qualified construction/identity from service availability and
effect outcome. No omniscient continuous-health lease, atomic precheck+remote effect
or socket-abort rollback. Availability error closes new dispatch without falsely
asserting a new identity; possibly dispatched effects remain unknown, never blindly
replayed. Current-init/final-OCI/original-cgroup/delegation/writer proof stays separate;
legacy rows may not be rebound or backfilled. All acceptance matrix cases unexecuted.

Pinned reload source supports startup-selected binding only under the inspected
route: feature map can reload without reselecting mode/client/dialer/address;
false/absent startup feature does not exclude executable-not-found embedded fallback.
Current feature/config/log/notification is not effective-startup attestation.
Runtime definitions, live-restore and namespace/timeout assumptions can separately
change; material drift closes affected admission even with the same transport.
Delegate16 reused/four new source bodies; parent checks20 hashes and independently
re-fetches/matches all four new files. No global mutation audit/health guarantee.
Concrete authenticated startup/construction and actual-request connection evidence
remain unestablished; specify supported acquisition or return unsupported before
any code/physical experiment.
`python3 -I -B /tmp/opencode/loom-evidence-contract/validate.py` exits0: four
document/16 private-text verified Gitleaks8.30.1 scans;61 local links/anchors/six
code-line citations/eight pinned-source citation ranges;153 protected tracked-file
hashes;20 source hashes/four independent source matches; seven sections/29 unique
ADRs/Proposed status/canonical casing, private modes and `git diff --check`.
Six previously verified exact protected-file SHA256 values allowlisted for starting
manifest only/default rules elsewhere, no broader scanner exclusion. Full diff
reviewed; final document hashes retained and separately scanned after recheck.
No app/schema/CLI/config/profile/contract activation, live/artifact inspection,
runtime/container lifecycle, provisioning, provider/spend or phase effects. ADR-029
Proposed; application lint/typecheck/tests/coverage/dependency/native gates N/A to
design documents, not passes. No automatic follow-on commit/push/publication.

#### Embedded-candidate assessment execution — 2026-11-04

Owner approves source-only assessment after `a612c20`; report36 finds a conditional
candidate, **not ready for activation/physical qualification**. Default inspected
bake/build path does not add `no_embedded_containerd`; disabled builds explicitly
refuse. Actual selected/release build flags remain unproved. Parent reads four
Linux-capable embedded test bodies: synthetic plugin lifecycle/registration cleanup,
ttrpc request cancellation and graph/startup/cancellation. Graph test skips other
startup failures; none proves end-to-end rootless task/snapshot/events/resource or
crash conformance. Broader integration/CI/release/issue history not exhausted.

Recovery source leaves shims untouched on embedded shutdown; one failed serve loop
logs without this wrapper closing admission. Server health/object validity is not
dockerd process lifetime; shutdown/plugin-close/wait is not all-writers proof.
Root/default-state directory writes need a full future touched-path/view manifest.
Report36 drafts future in-process mode/client/server validity requirements while
retaining independent worker/init/final-OCI/original-cgroup/delegation gates. Current
contract unchanged, no duplicate daemon pidfd masquerading as a runtime handle.

Prior temporary source/scanner copies unavailable. Parent17 pinned bodies; delegate
11 retained bodies/148,794 bytes, with four critical source exact matches independently
checked. Delegate rejected one recursive listing after a262145-byte overflow-sentinel
read, one byte above body budget; no retention/use and no flawless compliance claim.
All retained bodies below256KiB, no redirects/identity encoding/20-second operation
timeouts. Pinned Gitleaks8.30.1/checksums restored privately from known exact hashes;
only checked HTTPS GitHub release-assets redirect allowed, signed URL not retained.
No dependency/source execution; scanner alone executed after byte verification.

`python3 -I -B /tmp/opencode/loom-embedded-assessment/validate.py` exits0: four
document/42 private-text Gitleaks8.30.1 scans;55 local links/anchors and24 upstream
source citation ranges;152 unchanged tracked hashes, seven sections/29 unique ADRs/
canonical casing/Proposed status; retained source hashes/bounds, four independent
delegate matches, four test-body source checks and private modes; `git diff --check`.
Initial scanner exit1 flags six protected-file SHA256 values in `starting.json`;
each verified against file bytes, exact-value allowlist applied to that manifest
only/default rules elsewhere, redacted findings retained. Acquisition-sentinel
deviation remains recorded; these checks do not retrospectively waive it. Full diff
reviewed; final document hashes retained and separately scanned after recheck.
Next bounded proposal: trusted owned-launch/mode/health evidence contract before
any physical experiment. No current backend,
runtime/storage/container or contract changes; no artifact/runtime inspection,
build/install, feature activation, provider/spend, commit/push/publication or G2
advancement. Application lint/typecheck/tests/coverage/dependency/native gates N/A
(source-only documents), not passes. ADR-029 Proposed; owner disposition pending.

#### Source-only owned-topology feasibility execution — 2026-10-31

Owner “continue” after design commit `40a28c4`. Report35 compares manager/rootless,
managed/external/embedded and worker joins. Pinned Moby's experimental embedded mode
passes one embedded object's bound `Dial` into client construction; the client then
uses `net.Pipe` connections queued on that object's listener, removing the primary
dockerd→separate-containerd process join **only if** selected build/mode and the
full construction are proved. This is not current-runtime evidence or activation.
External Unix/ttrpc interfaces, shims, worker identity and cgroup/containment joins
remain; recovery/continuity obligations are unchanged.

RootlessKit delegate returns ten bodies/126,863 bytes; parent independently re-fetches
five critical files and matches hashes. `child_pid`/API `childPID` is the RootlessKit
child supervisor (`cmd.Process.Pid`), published before readiness, not inner dockerd;
the activation helper rewrites `LISTEN_PID`/`LISTEN_PIDFDID`, not `MAINPID`; reviewed
wrapper/RootlessKit paths show no inner-PID notification forwarding. Dockerd's own
emitter and installed manager behavior remain unknown. MainPID/invocation/childPID
stay launch/unit anchors, not transport-peer or worker-containment proof.

`python3 -I -B <evidence>/validate.py` exits0: four document/38 private-text verified
Gitleaks8.30.1/default-rule scans without exclusions;50 local links/anchors (upstream
pinned source links excluded from local resolution); seven active sections/29 unique
ADRs/canonical casing/Proposed ADR-029; protected code/tests/fixtures/config/lock/
roadmap/prior reports/probe/review hashes; all source bounds/manifests/independent
matches plus semantic checks of the load-bearing client/dialer, `net.Pipe`, child-PID
and activation ranges; private modes and whitespace. Full diff reviewed; final
document hash manifest retained and separately scanned after recheck.

#### Runtime ownership/recovery design execution — 2026-10-31

Owner “yes” selects design-only option2 after report33 commit `08cdccb`. Seven
active sections updated first. Report34/Proposed ADR-029/observer pointer recommend
platform-owned dedicated runtime lifetime over another Loom supervisor, conditional
on actual identity/topology/continuity proof. Current runtime unchanged and no
observer prerequisite waived. Ownership is not transport or worker-containment
proof; manager invocation, rootless wrapper, dockerd and containerd lifetimes differ.

Parent traces existing runner preflight, launch/shared stop, inventory hashing and
admission, crash-recovery fixtures and index exports. Domain records bind endpoint
and full container ID, not backend lifetime; stop-only records unknown. Proposed
future seam extends existing preflight responsibility with immutable new-domain
runtime evidence and ephemeral retained handles, never serializable PID authority.
No legacy-row backfill, same-path replacement adoption, automatic runtime lifecycle
or new budget/execution. Separate schema/provisioning/migration/rollback approval
would be needed; all future unit/integration/physical matrix cases remain unrun.

Delegate returns seven pinned Moby source files/one listing; parent independently
re-fetches all seven sources, exact hash matches. Checked rootless wrapper/unit
template, mode selection/managed containerd reuse and replacement, shutdown wait
mismatch and restore branches. Installed unit/manager/RootlessKit details unqueried,
capabilities unqualified. Identity-encoded HTTPS/no redirects/20-second/256KiB bounds;
new private0700/0600 evidence only, no upstream execution/install. No live runtime/
API/process/proc/FD/socket/manager/worker inspection, lifecycle or data move.

`python3 -I -B <evidence>/validate.py` exits0: four document/24 private-text verified
Gitleaks8.30.1/default-rule scans (no exclusion),58 local links/anchors/seven code-line
citations, seven active sections/29 unique ADRs/canonical casing/Proposed ADR-029,
protected code/tests/fixtures/config/lock/roadmap/prior reports/probe/review hashes,
source bounds/manifests/independent matches, private modes and whitespace. Full diff
reviewed; final document hash manifest retained and separately scanned after recheck.
Application lint/typecheck/tests/coverage/dependency/native checks N/A for design-only
scope. No implementation/ADR adoption, push/publication, G2/reuse/reset/phase
authority; changes uncommitted.

#### Source-only transport-peer feasibility execution — 2026-10-31

Owner “yes” approves source-only feasibility after report32 commit `e9cfd67`.
Seven active sections updated first; no live API/process/proc/FD/socket/containerd/
worker inspection or follow-on collector. Selected runtime/SDK/provider/lifecycle
unchanged. Parent owns report33 and governance; background researcher returns
private source evidence only, with six critical files independently re-fetched.

Pinned Moby/vendored source provides containerd PID/Pidns/UUID introspection but
no inspected externally exposed Docker bridge to that response on its owned
client. Client.Server helper returns UUID only. Channelz transport instrumentation
exists; standard service/admin packages absent from vendor manifest, no exposed
query interface established. Address methods do not independently attest process
identity or continuity. System/debug/metrics and embedded dual-endpoint semantics
do not close the join. This is a bounded evidence blocker, not global impossibility.
Matching upstream gRPC service explanation is tag-only, not baseline-vendored.

Parent32 bounded HTTPS source/listing attempts:24 source bodies/four listings,
four404s. Delegate reports ten successful bodies/three404s. Identity encoding,
no source redirects,20-second timeout/256KiB ceiling; source/hash/original delegate
note/task-start/protected evidence retained0700/0600 under new `/tmp/opencode`
directories. Pinned scanner separately restored from verified release hashes with
trusted asset redirects only; no Loom dependency/install or upstream source execution.
Report33/ADR-028/observer pointer record missing client→responder witness and owner
handoff; no live retry, guessed locator, larger task bound, ptrace/eBPF, FD scan,
supervision redesign, G2/reuse/reset/quiescence/action completion follows.

`python3 -I -B <evidence>/validate.py` exits0: four document/53 private-text pinned
Gitleaks scans,46 local links/anchors, seven sections/28 unique ADRs/canonical casing,
all protected report/probe/review hashes, source bounds/manifests/matches, private
modes and `git diff --check`. Initial scanner refusal: two protected research SHA256
values in starting manifest; verified false positives, exact secret-value allowlist
only for that file. Scanner report mode corrected0644→0600 before successful gate.
Full diff reviewed; final document hashes retained privately after recheck.
Application lint/typecheck/tests/coverage/dependency/native gates N/A for research.
Notes uncommitted; no push/publication or human sign-off.

#### Approved API metadata execution — 2026-10-30

Owner “commit and start” commits prior-art/association plan as `1fdbf67`, then
selects one proposed bounded metadata request, including transient full-response
handling. Seven active sections updated first. Private0700 key
`containerd-api-info-tko7v15g` copies prior corrected offline anchor/reader/shared
helpers and verified member input as0600; historical collect() paths never invoked.
No app/probe/dependency/SDK/provider/config/CI changes.

Intended synthetic parser red exits1 at unimplemented valid-response parser; then
isolated compile/full helper/parser/framing/JSON/allowlist/classification/collector
one-connect/GET and pre/post identity-refusal regressions pass. Development syntax/
adapter fixes remain offline; no live access before preflight. Installed Python3.15.2
HTTP header parser plus strict bounded framing/JSON policy;16KiB aggregate metadata,
256KiB body with predeclared oversize refusal, no raw spill/overread. Unsupported
chunk extensions/trailers/close-delimited/folded/ambiguous/compressed/status or JSON
forms refuse. Fixed allowable fields only; controls/wrong types/limits reject.
AST/source/input/protected/scanner preflight passes;15-second own timer/25-second
outer bound and pre-dispatch one-attempt marker in place.

**Actual command:** `python3 -I -B <evidence>/check.py` exits0 with one Unix
connection and one GET `/v1.56/info`. Controller proc view/namespaces, endpoint
parent/ACL/replacement and one daemon peer's proc/owner/pidfd/fdinfo/ns/retained
expected dockerd ELF/liveness reanchored/rechecked before and after request.
Safe result configured-containerd-metadata-only, addressTransport=unix-path,
namespaceFieldsValidated=true, daemonIdentityRechecked=true. Raw response/address/
namespaces not persisted/exposed; only safe JSON and hashes retained. Own handles/
socket/timer close. No second connection, launch/env/config/PID-file, containerd,
worker/shim/runc, actual task/children/cgroup-file read or lifecycle operation.
These are direct collector exclusions; broad SystemInfo can trigger daemon-internal
read-only information queries, whose completion is not proved by client timeout.

Report32/contract/ADR preserve non-atomic peer/handler/proc/pidfd limitation and
embedded/custom-dialer/reconnect caveats. Actual branch/downstream peer/runtime
association remains blocked; metadata success does not erase prior thread/discovery/
locator refusals or grant native/G2/quiescence/reuse/reset/action/task completion.
Exact address retention/use or transport-correlation diagnostic needs separate
owner scope; no guessed locator, new probe connection or supervision redesign.
Final scoped gates exit0: four document/17 private-text verified Gitleaks8.30.1
scans;46 local links/anchors; seven sections/28 unique ADRs/canonical casing;
protected research25–31/probe/review bytes unchanged; copied source/input/intended
red/test/command/result hashes and private modes; isolated compile/full offline
regression and `git diff --check`. Full diff reviewed; final document hashes
retained privately. Metadata exit0 does not prove runtime association.
App/native/typecheck/coverage/dependency gates N/A by private diagnostic/docs scope.
New notes uncommitted, no publication/phase advancement or human sign-off.

#### Default-derived candidate diagnostic — blocked, 2026-10-30

Owner “commit and continue” commits discovery refusal as `f9d13b4`, then selects
research28's default-derived diagnostic option with explicit startup-config-history
uncertainty. Seven-section scope updated first. New private0700 key
`containerd-default-locator-1sxgbikd` retains original copied sources/verified inputs,
protected hashes, new missing-component red/green, commands/results and offline
diagnosis/correction as0600 files. No prior evidence overwritten or task push.

Intended acceptance first fails with ENOENT on absent trusted default config. The
path walker then permits a missing sentinel only for non-explicit default config
with observed RootlessKit defaults/no explicit exec-root, preserving parent/chain
capabilities and final absence/authority rechecks. Appearance, changed/unsafe
parent, explicit config, symlinks or any other failure still refuse. Full offline
tests/isolated compile/pinned secret preflight pass. AST confirms only default-
config conditional in executed collector and reader walker/recheck/eligibility/
tests change; other identity/parent/ELF/proc/pidfd/ns/time/authority guards unchanged.

**One live command:** `python3 -I -B <evidence>/check.py` exits2 at single-locator-
file, reason metadata-shape. Current missing default config and unknown startup
history are explicit, effectiveStartupConfigurationProven=false. One zero-HTTP
socket connection. Locator resolution/authority checks begin, but no PID content
is read; exact failing component/subtype unknown. No runtime candidate/executable/
pidfd/namespaces or worker access; final complete identity revalidation not reached.
Collector-owned handles close. No alternate path or live retry follows.

**Offline defect investigation:** real collector catch-boundary regression injects
synthetic reader Blocked(filesystem-authority), asserts socket/open unused, and
fails with metadata-shape; repeat confirms. Independent runpy loads of helpers
create distinct Blocked classes; reader errors are caught as ValueError but not
recognized as collector Blocked. This loses precise refusal reporting, not safety
refusal. It cannot establish the original live guard/reason. Preserve executed
source/result; new offline-check.py shares the reader's helper namespace, its only
AST delta. Regression passes reader/helper fixed-code refusals and safe generic/
errno-only errors, and full offline tests pass. Corrected copy never runs live.

Research29/current contract/ADR record the consumed allowance and unknown live
cause. Another attempt needs separate owner authorization; no guessed cause,
trust-check relaxation, automatic corrected run, provider/SDK/Go, package/download/
install, workers/shim/runc, process walk, signal, container/mount/runtime changes.
Startup config/client selection, PID/file ABA and proc/pidfd/handler atomicity
remain unproved. Native/G2/inventory/action/reuse/reset fences unchanged; app/
native/coverage/drill/dependency checks N/A for private diagnostic/docs, not passes.
Final scoped gates exit0: pinned scanner identities; four document/22 private-text
secret scans;43 local links/anchors; seven active sections/unique ADRs/canonical
casing; protected input/review identities; original evidence and source/red/
command/result/correction hashes; private modes; offline compile/regression and
`git diff --check`. Full diff reviewed; final document hashes retained privately.
Original live exit2 remains blocked and exact cause unrecovered; no offline green
substitutes for a live pass. New notes uncommitted, no publication/phase closure.

## P2 private IPC execution record (historical)

### 1. Phase Objective & Scope

Owner committed physical preflight as `e40acc3` and requested “continue”. On the
clean `feat/p2-isolated-runner` branch, implement the private bounded output
protocol and owned synthetic worker before wiring Docker create/start/stop.
This is the transport/worker cut of ADR-022's approved offline launch path, not
an executable general-purpose runner or G2 qualification. No SDK/provider,
production effect, dependency, push or automatic task-completion change.

### 2. Environment & Upstream State

Bun1.4.4, existing schema6. Last complete selected-lab baseline:175 tests/2,338
assertions,100% functions/98.31% lines; portable174 tests/2,317 assertions,
99.40%/96.28%. Recheck both. Rootless Docker29.9.2 still reports expected security
and cgroup metadata; current namespace UID/GID maps are `0→operator` and
`1..65536→100000..165535`, so container65532 maps to host165531 for both.
That is read-only mapping evidence, not workload access proof. The capped mount
is absent again and no loop binds the approved existing2 GiB image. Restore it
with the previously approved noninteractive udisks commands for required
preflight regression gates; preserve data, no format/ownership/daemon changes.

### 3. Architecture & File Manifest

`src/runner-protocol.ts`: one incremental `RunnerOutput` parser for Docker's
non-TTY multiplexed attach bytes. `push(Uint8Array)` returns validated frames;
`finish()` requires a complete terminal proposal and no partial header/payload/
line. Any malformed input poisons the parser permanently; no later push/finish
recovers or exposes bytes. Exactly8-byte Docker headers: stdout1/stderr2,
reserved bytes zero, unsigned BE payload length. Reject zero-length frames,
unknown streams and payloads exceeding the remaining64 KiB aggregate output
budget before allocation. Stderr is always withheld/rejected, not logged.

Stdout is strict UTF-8 NDJSON, at most4096 encoded bytes per frame including
newline; max65536 combined payload bytes. Buffer only the8-byte header and fixed
4096-byte line storage, not a whole incoming chunk. Reject invalid UTF-8/JSON,
unknown/missing fields, arrays/null, partial EOF, out-of-order/duplicate frames,
noninteger/wrong sequences and all bytes after the terminal frame. v1 schemas:
`{version:1,type:"ready",seq:1}` then
`{version:1,type:"candidate-proposed",seq:2,path:"candidate.txt",sha256:HEX64}`.
No identity, arbitrary path/body/prose, approval/grant/reset/provider command or
completion field is accepted. Return only fresh objects containing validated
fields. Parser errors have one fixed safe code without raw diagnostics.

`encodeRunnerCommand("start"|"stop")` returns the exact UTF-8 bytes for
`{"version":1,"type":"start"}\n` or `{"version":1,"type":"stop"}\n`; runtime
invalid commands reject. This is the only supervisor command vocabulary.
`tests/fixtures/runner-worker.ts` is the self-contained trusted Bun worker input:
emit ready, wait for bounded strict commands, exclusive-create only fixed relative
`candidate.txt` with the exact synthetic content `loom synthetic candidate\n`,
emit its SHA256 proposal, then wait for stop. Stop before start exits cleanly with
no candidate. Stop after proposal exits cleanly. Duplicate start, unknown fields,
invalid/oversized/partial input or EOF without stop exits64 with no diagnostic
body. The worker never loads Loom, SDK/settings/credentials or network clients.
No heartbeat/descendant fixture until the launcher can own its cleanup.

`tests/runner-protocol.test.ts`: deterministic raw wire/JSON fixtures, every byte
split, frame and total budget edges, poisoning, no raw-error leakage, and native
worker subprocess tests under a minimal empty environment/disposable cwd with
`--no-env-file`. No public CLI, root facade export or generic transport abstraction
yet; the future supervisor is the responsible caller. Existing preflight/store
contracts remain unchanged. Contract/decisions record exact schemas and proof.

### 4. Test Plan & Coverage Matrix

Failing acceptance tests precede parser/worker implementation. Unit tests cover
framing, payload/frame limits, strict decode/schema/order/EOF, command bytes,
poisoning and proposed hash/path safety. Native process tests cover start→proposal
→stop, stop-before-start, denied duplicate/foreign commands, UTF-8/oversize/partial
stdin, missing stop and existing-candidate preservation. Existing safety corpus
plus mandatory actual-lab preflight remains required. Native worker tests are not
container, access-control or cleanup proof; subprocess worker line coverage is
not inferred from control-plane coverage.

### 5. Security, Observability & Edge Cases

Never emit/persist unvalidated output or daemon/worker diagnostics; use synthetic
sentinels only. No worker-controlled host identity or arbitrary host path. Return
proposal metadata, never verified completion. No UID0/world-writable fallback,
recursive ownership or ad-hoc ACL provisioning. Current mapping suggests a narrow
named-user ACL scheme for a later launch cut, but no permissions are changed here.
Actual65532 write/supervisor-read/outside-write-denial must precede support claims.
Docker stream EOF/worker exit alone cannot establish descendant quiescence.

### 6. Blast Radius & Rollback Plan

Add protocol owner, owned test worker and tests/docs only. No schema, existing
preflight/API, dependencies or authority behavior change. Tests write only their
new disposable directory, preserve an existing candidate within that fixture,
and clean only their own temporary state. Restored approved mount stays mounted;
no broad cleanup/unmount. Leave new code uncommitted unless separately requested.
Historical execution records and approvals remain byte-preserved.

### 7. Definition of Done (DoD)

Fresh baseline first, then reds. Final ordered gates: `bun run lint` →
`bun run check` → `bun test --coverage` → with explicit existing
`LOOM_LAB_ENDPOINT`, `LOOM_LAB_MOUNT`, `LOOM_LAB_IMAGE`,
`bun test --coverage tests ./tests/evals/runner-preflight.ts` →
`bun test tests/runner-protocol.test.ts` three times → initially-empty `/tmp`
portable and full+lab coverage using the documented bubblewrap commands →
`bun run drill` → `bun audit` → verified scoped Gitleaks, document/protected-file/
DDL/historical-record checks and `git diff --check`. Compare portable and mandatory
combined coverage separately; no exclusions/skips or invented Docker claims.
Missing required lab gates remain blocked, not a pass. Record exact counts and
limits before sign-off; no commit/push, launcher effects or G2 closure inferred.

**Execution evidence — 2026-10-26:** fresh baseline reproduced portable174 tests/
2,317 assertions at99.40% functions/96.28% lines and mandatory full+physical-lab175
tests/2,338 assertions at100%/98.31%, with lint30 and strict check passing.
Approved loop setup succeeded; explicit mount returned AlreadyMounted (not an
exit-zero mount claim), then ext4/rw/nosuid/nodev/device checks passed. Existing
image/data retained; no permission/ownership, daemon or image changes this cut.

Parser/command acceptance reds failed on explicit not-implemented behavior;
native worker lifecycle reds reproduced exit64/no candidate from the stub.
A separate red reproduced default TextDecoder BOM stripping before preserving
BOM bytes for strict JSON rejection. Docker framing was checked against the
official [Engine1.56 API specification](https://docs.docker.com/reference/api/engine/version/v1.56.yaml),
not inferred from a mock or current-main source.

Final ordered commands above all exit0:

- `bun run lint`:33 files/no fixes; `bun run check`: strict typecheck pass.
- `bun test --coverage`:193 pass/0 fail,2,880 assertions,99.47% functions/96.69%
  lines versus portable99.40%/96.28% baseline. New protocol100% functions/lines;
  all prior module coverage unchanged. Portable-only coverage is not the required
  physical-phase coverage result.
- Mandatory `bun test --coverage tests ./tests/evals/runner-preflight.ts`, with
  `LOOM_LAB_ENDPOINT=unix:///run/user/$UID/docker.sock`,
  `LOOM_LAB_MOUNT=/run/media/$USER/loom-workspace`,
  `LOOM_LAB_IMAGE=$HOME/.local/share/loom-lab/workspace-2g.img`:
  194 pass/0 fail,2,901 assertions,100% functions/98.48% lines versus100%/98.31%
  baseline. This actual lab corpus is read-only preflight, not a container run.
- `bun test tests/runner-protocol.test.ts` three times:19 pass/0 fail,563
  assertions each. Covers every wire split, poisoned state, frame/budget boundaries,
  safe errors and native interactive worker readiness/start/proposal/stop.
- `bwrap --ro-bind / / --tmpfs /tmp --dev-bind /dev /dev --proc /proc bun test --coverage`:
  same193-test/2,880-assertion portable results and coverage with initially empty
  `/tmp`. With the explicit lab environment above,
  `bwrap --ro-bind / / --bind "$LOOM_LAB_MOUNT" "$LOOM_LAB_MOUNT" --tmpfs /tmp
  --dev-bind /dev /dev --proc /proc bun test --coverage tests ./tests/evals/runner-preflight.ts`
  reproduces194 tests/2,901 assertions/100% functions/98.48% lines. No required
  lab skip or coverage exclusion was added.
- `bun run drill`: synthetic automated fixture pass, not human attestation;
  `bun audit`:14 packages/no known vulnerabilities, no auto-fix.
- Document/protected-file checks:63 local links/anchors, seven active sections,
  unique ADRs/canonical casing, preserved previous ADR bytes and historical SPEC/
  review identity, untouched source/preflight/store/DDL v1–v6/dependencies/pins.
  `git diff --check` passes. The temporary scanner was absent; official pinned
  Gitleaks8.30.1 archive/checksums were restored outside Loom, release SHA256 and
  archive/executable identity verified. Scoped stdin scans of all6 complete task
  files pass with an empty scanner environment.

Coverage above measures imported control-plane modules; native subprocess tests
exercise the owned worker but do not produce worker line coverage. Worker source
was strict-typechecked and linted, not given an invented coverage percentage.
No Docker workload, UID65532 access test, ACL provisioning, resource/cleanup proof,
SDK/provider call or standalone-history build occurred. New code stays uncommitted;
no remote CI, fixed-artifact human review, push or G2 closure claimed. Next is the
supervised Docker create/start/stop path and actual least-privilege access proof,
with its own exact contract and acceptance reds before effects.

## P2 physical preflight execution record (historical)

### 1. Phase Objective & Scope

Owner requested “commit and continue”; verified inventory is committed as
`264c0b2` on `feat/p2-isolated-runner`. Continue ADR-022's approved offline scope
with the physical preflight cut before Docker launch. Implement read-only engine,
image, input and capped-workspace checks; restore the existing approved mount
where noninteractive operator permissions permit. No launcher/create/start,
SDK/provider activity, dependency change, push or G2 closure in this cut.
The previously approved exact-digest image pull may populate the rootless lab
image store using an empty temporary Docker client config, never account login.

### 2. Environment & Upstream State

Baseline: Bun1.4.4, schema6,166 tests/2,248 assertions,100% functions/98.12%
lines; store99.74%, runs96.30%. Docker client/server29.9.2/API1.56 at the explicit
rootless Unix endpoint still reports rootless/seccomp/cgroupns/systemd/cgroup2/
overlayfs. At discovery the existing operator-owned regular workspace image was
exactly2 GiB, with no loop binding and expected mount absent. Installed
util-linux2.42.4/udisksctl are available. Official Engine1.56 API and rootless
resource-limit docs were rechecked; flags alone do not prove controller enforcement.

### 3. Architecture & File Manifest

`src/runner.ts` owns `preflightDomain` and its input/result types.
`src/store.ts` shares its existing config/endpoint validators via module-level
exports (not new package-facade APIs), avoiding divergent metadata checks.
Use direct native Unix-socket HTTP GETs only, no Docker CLI/config/credential
loading, ambient endpoint fallback or generic backend interface. Exact API1.56 `/version`, `/info`
and digest-addressed image inspection are bounded to5 seconds/request and1 MiB
response. Require selected engine version/Linux/amd64/rootless/seccomp/cgroupns/
systemd/cgroup2/overlayfs, supported API range, exact image RepoDigest and Linux/
amd64 platform, no declared image volumes. No pull/build/create/start calls.

Host paths must be absolute canonical nonsymlink paths, with disjoint input and
writable roots. Input directory contains only `worker.ts`, operator-owned regular
bounded single-link file, hash matching DomainConfig, not group/world writable.
Open worker input nonblocking/nofollow and hash at most64 KiB plus one overflow
byte, rejecting FIFOs/devices without hanging. Snapshot caller metadata before
asynchronous checks; later mutation cannot change results. Workspace is a dedicated directory strictly under the
exact approved mount. Read Linux fdinfo's actual `mnt_id`, mountinfo, statfs and
loop-device sysfs: select the visible mount (not a hidden overmounted record),
exact ext4 mount root, writable/nosuid/nodev, matching device, exact2 GiB
operator-owned regular backing image, no loop
offset/size-limit and filesystem size no greater than that backing image. Reject
ordinary directories, symlinks, wrong mounts/backing files and unbounded storage.
Input must live outside the writable filesystem; workspace directory must share
the exact visible mount ID, rejecting nested bind-mount aliases as well as devices.
Preflight never creates/provisions/mutates paths and returns no execution permit;
future launcher must recheck live authority and physical facts at its boundary.

`tests/runner.test.ts` uses real temporary files and a local Unix HTTP fixture for
negative metadata/transport checks, explicitly not containment proof.
`tests/evals/runner-preflight.ts` is a separate required native lab corpus using
explicit operator-supplied endpoint/mount/image paths, never auto-discovered Docker
credentials. It performs no container operations and retains its small workspace
evidence. Run it explicitly alongside the complete default corpus for applicable
phase coverage; unavailable physical lab blocks this phase, not a passing skip.
No production dependency or store schema change. SPEC/contract/decisions record
actual lab commands/results. Actual UID mapping, workload access/resource/security enforcement
and cleanup qualification remain subsequent launch gates; preflight must not claim
that read-only engine metadata proves them. Preserve historical inventory evidence.

### 4. Test Plan & Coverage Matrix

Acceptance reds precede implementation. Cover missing/rootful/wrong engine,
missing/wrong image, HTTP failure/malformed/oversized response, absent/wrong mount,
symlink/noncanonical/overlapping paths, wrong worker hash/permissions/extra input.
Use native Unix fixtures, not an injectable production transport. Positive
metadata validation plus physical-mount checks require actual selected lab facts;
unavailable lab is a recorded blocker, never a silently skipped passing test.
Keep all166 existing safety tests; require aggregate/per-module non-regression.

### 5. Security, Observability & Edge Cases

Only safe fixed error codes cross the preflight boundary; no raw daemon body,
path, worker bytes or exception forwarded. Reject excessive bodies before decode;
use strict UTF-8/JSON decoding. Trusted local endpoint still requires operator
identity and actual rootless metadata. Mount restoration may use only existing
image with noninteractive udisks, no formatting/deletion/recursive ownership,
privileged fallback/daemon change or authentication improvisation. No new run
directory ownership changes until mapping is established. Point-in-time checks
are not race-proof filesystem handles or a substitute for launcher revalidation.

### 6. Blast Radius & Rollback Plan

New read-only runner module/tests and phase documentation only; no changes to
inventory, authority, CLI or dependencies. If mount restoration succeeds, retain
it and document ownership/identity; no automatic unmount/loop deletion or broad
cleanup. Preserve existing workspace data. Uncommitted code can be removed by a
reviewed revert; committed inventory remains intact. External prerequisites block
affected launcher work without weakening checks.

### 7. Definition of Done (DoD)

Run `bun run lint` → `bun run check` → `bun test --coverage` →
`bun test --coverage tests ./tests/evals/runner-preflight.ts` with explicit
`LOOM_LAB_ENDPOINT`, `LOOM_LAB_MOUNT`, `LOOM_LAB_IMAGE` paths →
`bun test tests/runner.test.ts` three times →
`bwrap --ro-bind / / --tmpfs /tmp --dev-bind /dev /dev --proc /proc bun test --coverage`
→ `bun run drill` → `bun audit` → verified scoped Gitleaks/document/protected-file
checks and `git diff --check`. Record baseline/deltas and all unavailable gates;
no mocked containment claim. New implementation stays uncommitted unless separately
authorized. Mount restoration command, if allowed: `udisksctl loop-setup --file
<existing-approved-image> --no-user-interaction --no-partition-scan`, followed by
`udisksctl mount --block-device <returned-owned-loop> --no-user-interaction`.
No credentials, broader storage changes, image execution or qualification inferred.

**Execution evidence — 2026-10-26:** inventory commit `264c0b2` left a clean
tree before this cut. Initial acceptance red used an explicit not-implemented
function after resolving the intentionally missing module; it failed on the
required workspace-check behavior, not fixture/import breakage. Subsequent reds
reproduced mutable caller metadata, worker hardlinks, hidden/visible overmount
selection, input bind aliases and FIFO-open blocking before their fixes.

- Approved `udisksctl loop-setup` succeeded. The expected ext4 filesystem was
  already mounted when `udisksctl mount` ran; that command exited1/AlreadyMounted.
  Exact mount/device/backing metadata then verified rw/nosuid/nodev,2 GiB image,
  zero offset/size-limit and bounded filesystem. No reformat or old-data deletion.
- Approved exact-digest Bun image pull succeeded using a disposable empty Docker
  client config, explicit rootless endpoint and empty subprocess environment.
  No credential helper/login, workload or container operation occurred.
- `bun run lint`:30 files/no fixes; `bun run check`: pass. Portable
  `bun test --coverage`:174 pass/0 fail,2,317 assertions,99.40% functions/96.28%
  lines. **This portable-only aggregate is below baseline**, since it intentionally
  cannot exercise physical lab reads; it is not the physical phase's coverage pass.
  All pre-existing modules retain their recorded coverage.
- Mandatory combined `bun test --coverage tests ./tests/evals/runner-preflight.ts`
  with explicit `LOOM_LAB_ENDPOINT=unix:///run/user/$UID/docker.sock`,
  `LOOM_LAB_MOUNT=/run/media/$USER/loom-workspace`,
  `LOOM_LAB_IMAGE=$HOME/.local/share/loom-lab/workspace-2g.img`:175 pass/0 fail,
  2,338 assertions;100% functions/98.31% lines versus100%/98.12% baseline.
  New runner100% functions/98.89% lines. Lab verifies actual rootless image/mount,
  wrong backing inode, caller snapshot, read-only/overmounted filesystem and
  input/nested-workspace bind aliases. It does not execute a worker.
- Focused `bun test tests/runner.test.ts` three times:8 pass/0 fail,69 assertions
  each, including bounded stalled/malformed/oversized/invalid-UTF8 responses.
- Initially empty `/tmp` portable command above passes with the same portable
  counts/coverage. The additional combined lab command also passes with identical
  175-test/2,338-assertion/100%/98.31% results under
  `bwrap --ro-bind / / --bind "$LOOM_LAB_MOUNT" "$LOOM_LAB_MOUNT" --tmpfs /tmp
  --dev-bind /dev /dev --proc /proc bun test --coverage tests ./tests/evals/runner-preflight.ts`.
  Explicitly preserve only the approved lab mount writable in that namespace.
- `bun run drill`: synthetic automated fixture pass, not human attestation;
  `bun audit`:14 packages/no known vulnerabilities, no auto-fix.
- Final protected-file/DDL/document checks pass: v1–v6 DDL unchanged, historical
  SPEC execution record and T-07 review hash intact, prior ADR bytes preserved,
  63 local links/anchors, seven active sections, unique ADRs/canonical casing and
  `git diff --check`. Verified Gitleaks8.30.1 archive/executable identity matches
  the recorded release; all7 complete task files pass scoped stdin scans.

Only tiny new synthetic preflight directories/evidence remain on the restored
mount. Negative permission fixtures were confined to a new empty directory,
restored to0700, never used for a worker or a permissive launch fallback. Container
UID65532 mapping/access, image security scan, actual resource/containment controls,
launcher admission/kill/crash/cleanup and G2 remain unqualified. New preflight
implementation is uncommitted; no push/PR/remote CI or independent review claimed.

## P2 durable inventory execution record (historical)

- **Work package:** P2-A / offline isolated-runner durable inventory.
- **Current implementation cut:** schema6 inventory/admission/observations only,
  under the subsequent owner “continue”. No Docker launcher/lab operation in this
  cut; approved lab permission is retained for the next verified slice.
- **Authority:** owner requested opening the research PR and continuing P2.
  [PR #6](https://github.com/ishansing/dr.loom/pull/6) was opened against master;
  push CI40216694468 and PR CI40216985307 pass at `8e148ed`.
  Owner subsequently stated “commit and Approved”, authorizing this contract
  commit, the additive schema6 domain-inventory direction and scoped offline
  lab image/mount/nonroot-directory work described below.
- **Baseline/branch:** implementation starts at `72fb6d3` on
  `feat/p2-isolated-runner`; PR #6 subsequently verified merged at `bd397e7`.
  No local reset/rebase/merge. G1 closed; G2 open. Standalone history-engine
  reminder remains after the verified isolated-runner seam, not current work.

### 1. Phase Objective & Scope

Resume P2 by specifying a single rootless-Docker supervisor/runner seam with
trusted synthetic work only. Prepare image, mount, identity, IPC, resource,
output, lifecycle/recovery and admission contracts before implementation. This
preparation commit was documents/read-only evidence only. The current cut
implements durable inventory, atomic admission and trusted observations without
Docker/lab effects. Exact schema/types/migration and failing tests precede code;
SDK/provider/framework execution and dependency promotion remain excluded.

### 2. Environment & Upstream State

Bun1.4.4, Docker client/server29.9.2; explicit rootless context reports rootless,
seccomp, cgroupns, overlayfs and systemd/cgroup2. The known existing workspace
image is regular/non-symlink, operator-owned, exactly2,147,483,648 bytes; its
expected mount is absent. Registry metadata for proposed `oven/bun:1.4.4-slim`
was fetched anonymously, digest-verified, without downloading layers/installing
or executing the image. Exact candidate digest/default-user findings are in
[offline contract](docs/p2-offline-runner-contract.md). This is not image security
or resource/containment qualification. SDK1.4.0 remains selected but uninstalled.

### 3. Architecture & File Manifest

**Exact schema6 cut (2026-10-25, before code):** `domains` stores immutable
`domain_id` UUID PK (also the native audit action ID), registered `run_id` FK,
`thread_id`, workspace/owner/epoch binding, local Unix Docker endpoint, canonical
launch config JSON/hash, absolute deadline and created timestamp. `domain_events`
stores autoincrement ID, domain FK, kind, optional64-hex container ID, evidence
and timestamp. Kinds: admitted/created/started/stop-requested/quiescent/unknown/
not-created. Exactly one created binding per domain and one domain per container
ID in this ledger, append-only UPDATE/DELETE/REPLACE guards on both tables.
Apply only after recognized v5; record migration6 atomically, preserve v1–v5 DDL/
data, reject drift/future versions and keep old binaries rejecting v6.

Public host APIs in `src/store.ts`/`src/index.ts`: `admitDomain(db, context,
input, policy)` returns existing effect decision plus nullable domain; duplicates
reject rather than returning a reusable permit. Input has domainId, endpoint,
config, deadlineMs and root/grant authority. Config has only absolute canonical
inputRoot/workspaceRoot (no trailing separators) and workerSha256; frozen profile1 binds approved image,
UID/GID65532, resources/isolation/output/time bounds. Hash canonical profile,
config, identity, endpoint and deadline together. This validates metadata shape,
not actual mount identity or containment. Native Docker operations remain absent.

Admission inside BEGIN IMMEDIATE calls existing live `authorize` for high-risk
`runner.launch` against the exact config hash; deny/ask audits persist with no
domain. Allow atomically records native requested/allowed action and admitted
domain/event; every write/read-back failure rolls back usage/audit/inventory.
Registered run required; any non-quiescent domain on the same workspace blocks
another admission, including a successor epoch. Admission is an observed boundary
fact; a failing regression also requires non-overlapping canonical writable roots
even under distinct logical leases, and disjoint input/writable roots. These are
metadata-level checks, not a substitute for physical mount/symlink preflight.
It is never permission to replay/start after kill or a promise Docker started.

`getDomain`/`listDomains` validate full metadata/event/action history in one read
snapshot. Reads also reject orphaned registered-run references and require the native
request/verdict evidence and initial admitted event to bind the exact config and
successful preceding policy action; terminal action evidence may differ.
Trusted `recordDomainObservation` permits late facts after kill/expiry;
it never executes, approves, renews or claims task success. created binds one
container ID; started/quiescent require that binding; not-created requires none.
Repeated identical observations are idempotent; changed binding rejects. Unknown/
late started/late created can refute a prior terminal observation and block reuse
again; terminal observations are not silent history rewrites or proof from an
unavailable daemon. Evidence is required but supplied by the trusted host, not
independently verified by the inventory API.

Extend kill's admitted-effect exclusion to domains (no false not-executed for an
admitted launch); include full domain facts in reset hash and block reset while
any domain remains unresolved. Include domains in read-only run status and its
unresolved-count human summary. No automatic audit finish on quiescence/task
completion; actual action finish remains an explicit trusted observation.

Files: store/index/runs/CLI; `tests/domains.test.ts`, independent historical
`tests/fixtures/schema-v5.sql`, affected schema assertions and CLI guide. Public
API/native-process regressions precede application edits; SQL only for fixtures,
history/DDL assertions and deliberate rollback/corruption fault injection.

- `docs/p2-offline-runner-contract.md`: proposed bounded offline launch profile,
  private versioned transport, fail-closed handling and durable ownership/recovery.
- SPEC/ROADMAP/ADR-022: resume authority, owner-approved scope and remaining gates.
- Next implementation proposal (not files created here): responsible
  `src/runner.ts`, one native-process regression corpus `tests/runner.test.ts`,
  explicit rootless lab drill `tests/evals/runner-domain.ts`, and additive store
  migration only after an approved exact launch-inventory schema contract.
- No generic backend interface, real provider broker, public run CLI, SQLite
  replacement, standalone-history repository or dependency install in this slice.

### 4. Test Plan & Coverage Matrix

Inventory tests cover v5 migration preservation/rollback, immutable guards,
atomic audit/budget/admission, deny/ask/stale/kill/grant/budget paths, full-history
corruption, late observations, reuse fencing, reset staleness, native competing
admissions and abrupt process exit. Trigger fault injection checks ignored/extra
writes roll back. Coverage must not regress. Future launcher first reds
must cover rootful/missing daemon, absent/wrong mount, wrong image/user/limits,
malformed/oversized IPC, stale/killed admission, foreign container collision,
daemon/pipe loss, late creation after kill, supervisor crash and non-quiescent
descendants. Keep the existing143-test safety corpus; actual rootless integration
is an explicit required lab gate, never silently skipped or claimed by mocks.

### 5. Security, Observability & Edge Cases

Use only explicit trusted rootless endpoint and digest; image default user is
empty and must be overridden to nonzero container UID. Rootless daemon alone
does not establish nonroot workload identity or writable-volume mapping. Preserve
the existing image/data; no reformat, recursive ownership change, rootful fallback,
host socket/home/DB/credentials mount or inherited environment. Bounded private
stdout protocol; no raw stderr/partial/unvalidated output persisted/exposed.
Late facts remain observations, not new grants or verified task completion.

### 6. Blast Radius & Rollback Plan

Additive schema6 changes the store format, exported host API and status/reset
JSON shape. Older binaries reject it; use a verified pre-upgrade backup/restore
and reconcile inventory, never delete newer facts or downgrade a live store.
Tests migrate throwaway stores only. No containers/services/volumes were created
or stopped. Mount provisioning remains unexecuted/unqualified. Research reports,
historical v1–v5 DDL and existing safety tests stay intact; no dependency changes.

### 7. Definition of Done (DoD)

For this implementation cut: fresh baseline lint26/strict check/143 tests2,082
assertions/100% functions98.11% lines, drill/audit14 packages all pass. After reds,
run lint → strict check → full coverage → focused domains/schema/runs/kill tests
three times → automated drill → audit → verified task-file secret/doc/protected
DDL checks. Native competing admissions, abrupt exit/reopen, v5 data preservation,
rollback, late observations, reset-staleness, no lease resurrection and unknown/
tampered history are mandatory. Compare aggregate/per-module coverage; no skip,
new exclusion or invented Docker/E2E claim. Record gaps, not manufactured passes.
PR #6 is now independently verified MERGED at `bd397e7`; existing branch retains
its contract commit, with no resetting/rebasing/discarding work.

**Inventory execution evidence — 2026-10-26:** initial migration/API reds and the
distinct-lease overlapping-root red preceded their implementations. Final review
reproduced orphaned run references, unrelated admission evidence and accepted
trailing-separator roots before fixes. Two defensive observation guards are now
covered by corrupt-later-event and extra-write/rollback trigger tests.

Ordered local commands/results (all exit0):

1. `bun run lint`:27 files, no fixes; `bun run check`: strict typecheck passes.
2. `bun test --coverage`:166 pass/0 fail,2,248 assertions;100% functions,
   98.12% lines versus98.11% baseline. Store99.74% versus99.68%; runs96.30%
   versus96.27%; all other modules unchanged. No new uncovered store lines.
3. `bun test tests/domains.test.ts tests/schema-v2.test.ts tests/runs.test.ts tests/kill.test.ts`
   three times:77 pass/0 fail,502 assertions each.
4. `bwrap --ro-bind / / --tmpfs /tmp --dev-bind /dev /dev --proc /proc bun test --coverage`:
   same166 tests/assertions/coverage with initially empty `/tmp`.
5. `bun run drill`: synthetic automated fixture passes; no new human attestation.
6. `bun audit`:14 packages, no known vulnerabilities; no dependency auto-fix.
7. Python document/protected-file checks:63 local links/anchors across SPEC,
   ROADMAP, decisions, AGENTS, CLI guide and offline contract; seven active
   sections, unique ADRs and canonical casing pass. v1–v5 DDL is byte-identical
   to `72fb6d3`; dependency/lock/pin/framework/policy/research/governance protection
   checks pass. `git diff --check` passes.
8. Gitleaks8.30.1 archive SHA256 matches the previously verified release hash;
   executable bytes match the archive. `gitleaks stdin --no-banner --redact
   --exit-code 1` scans each complete changed/untracked task file:14 files clean.

Only throwaway test stores migrate. Docker launcher, physical mount/alias/user
qualification and containment E2E remain unimplemented/unqualified. No image pull,
mount, container, SDK installation or live-provider operation occurred. No remote
CI/fixed-artifact review for this uncommitted patch; no commit/push/PR/merge or G2
closure claimed. Next approved work is the physical preflight/launcher slice,
with its exact acceptance contract and reds before implementation.

**Historical contract-preparation DoD/evidence (not current code gates):**
Persist exact proposed launch contract and pending permissions; validate canonical
documents, scoped verified Gitleaks scans, `git diff --check`, and
`git diff --exit-code 8e148ed -- src tests package.json bun.lock .github FRAMEWORK_REF AGENTS.md .opencode research`.
Application lint/typecheck/tests/coverage/audit N/A to this docs-only delta;
record passed remote baseline without calling it a new implementation result.
Owner confirms offline lab image/mount scope and durable domain inventory
direction; refine exact schema/acceptance contract test-first. Commit explicitly
authorized; no push/merge or P2/G2 qualification inferred.

Preparation evidence: PR #6 remains OPEN/MERGEABLE at `8e148ed`; both check runs
succeed. No auto-merge enabled. Four task documents pass verified Gitleaks8.30.1
scans; canonical validator passes313 local links and extended check including
the new contract passes315, seven active sections/unique ADRs/casing/whitespace.
`git diff --check` and unchanged code/tests/config/pins/research checks exit0.
An initial manual anchor check corrected the new contract's G0 reference before
the extended validator passed. Application tests not rerun for this docs-only
preparation. Registry metadata/source observations are not runtime qualification;
image pull/mount/schema scope approval was subsequently supplied below.

**Owner approval and commit authority:** “commit and Approved” covers the two
requested decisions: additive schema6 durable domain records, and the exact
digest-pinned offline lab image plus restoring the existing capped workspace
mount and narrowly scoped nonroot run-directory provisioning. Preserve existing
image/data; no formatting/deletion, broad ownership changes, daemon/rootful
changes, UID0/world-writable fallback, SDK install, live inference or extra spend.
This is owner scope approval, not Ishan review, implemented SQL, containment proof
or G2 closure. This task commits the contract only; subsequent implementation and
lab execution retain test-first, preflight, safety and qualification gates.

## DeltaDB research execution record (historical)

- **Work package:** DeltaDB-inspired independent software research; P2 paused.
- **Authority:** owner requests extensive research on `https://delta.dev`, building
  similar software in a separate repository (not direct product adoption), Loom
  compatibility, pros/cons and recommendation before continuing. Owner subsequently
  authorizes committing the research and a post-isolated-runner-seam timeline
  reminder for the separate standalone build.
- **Baseline/branch:** clean `754a9d5`, `chore/deltadb-research`; G1 remains
  closed in its recorded scope, G2 open. Research is not an approved storage
  migration, architecture replacement, integration, implementation or release.
- **Collaboration readiness (2026-12-09):** owner approves the recommended minimal
  package on `chore/collaboration-readiness` from refreshed `origin/master`
  `bd397e7`. P2 remains paused on its own branch; this package prepares human and
  multi-harness collaboration without resuming P2, changing runtime behavior or
  granting phase/effect authority.

### 1. Phase Objective & Scope

**Collaboration readiness:** add the smallest complete contributor/multi-agent
surface: root README, contributor workflow, PR/bug templates, minimal CI hardening,
an `AGENTS.md` pointer and this governance record. The aim is parallel work in
separate worktrees without collisions on shared governance, schema, lockfile or
lab state. No application, runtime, schema, dependency, provider, SDK, upstream
submission or phase-advancement change is authorized.

Determine what DeltaDB actually provides, distinguish first-party documented
behavior from inferred/undisclosed implementation, evaluate an independently
implemented analogue and its integration with Loom. Compare a bounded provenance/
workspace-history service with a new general-purpose DB and with existing Git/
SQLite-based approaches. Cover consistency, concurrency, branching/merging,
code/conversation causality, durability, security, licensing, costs, validation,
failure behavior and staged delivery. No direct Delta service use or repository
creation, source copying, runtime installation or prototype is authorized.

### 2. Environment & Upstream State

Collaboration work targets the existing Linux/Bun1.4.4/Git toolchain and frozen
lockfile already used by CI. Portable tests are the parallel-safe default;
`tests/evals/runner-domain.ts` and `runner-preflight.ts` remain lab-gated by
explicit `LOOM_LAB_*` private state and are integrator-only. No new dependency,
model/provider config, secret store or harness-specific rule duplicate is added;
`AGENTS.md` remains canonical across harnesses.

Loom uses Bun/SQLite schema5 and accepted local WAL/FULL authority, immutable
audit/evidence, lease fencing, effect outbox and exact-hash verification. Pi owns
runtime conversations/journals; Loom owns authority and completion. Delta's public
site identifies DeltaDB as code+conversation version control beneath its app/CLI,
not by itself proof of a general-purpose ACID DB. Date every source observation;
use official docs/blogs/repos/specs, record source availability/license gaps,
and do not treat marketing examples or current roadmap as shipped guarantees.

### 3. Architecture & File Manifest

Collaboration package files only: `README.md`, `CONTRIBUTING.md`,
`.github/pull_request_template.md`, `.github/ISSUE_TEMPLATE/bug_report.yml`,
`.github/workflows/ci.yml` permission/concurrency/timeout only, one `AGENTS.md`
pointer, this SPEC record and ADR-030 in `decisions.md`. No `src/`, `tests/`,
schema, `package.json`, `bun.lock`, framework pin, unit or runtime data changes.

- `research/deltadb/01-product-research.md`: first-party product/design evidence,
  source inventory, known/unknown implementation and clean-room/license limits.
- `research/deltadb/02-build-options.md`: primary-source comparison of storage/
  versioning/concurrency foundations, cost/risk and bounded standalone design.
- `research/deltadb/03-loom-assessment.md`: consolidated extensive assessment,
  trace of actual Loom invariants/callers/tests, compatibility matrix, options,
  recommendation and approval gates. Proposed interfaces are not shipped APIs.
- SPEC/ROADMAP/decisions: research contract, pause and non-binding findings.
  Specialized research skill calls for independent background primary-source
  research agents; inspect their citations/evidence before synthesis.
- No src/tests/package/lock/framework/runtime/CI changes.

### 4. Test Plan & Coverage Matrix

Collaboration validation: check changed Markdown links/anchors and YAML syntax;
run the portable gate in order — `bun run lint`, `bun run check`, `bun test`,
`bun run drill`, `bun audit` — and record exact results/limits. Lab-gated suites
stay N/A unless the integrator explicitly supplies private `LOOM_LAB_*` state;
missing lab evidence is never reported as a pass. No invented application/E2E
coverage is used to manufacture readiness.

Documentation-only: verify source claims/citations, dates and license/status
distinctions; map recommendations to current public APIs/tests and accepted
failure/authority boundaries. Run canonical document validator, scoped whitespace,
link/path checks, protected-code/pin/review identity checks and scoped trusted
secret scans. No invented application/E2E/prototype performance results; no
production compatibility is established by this report.

### 5. Security, Observability & Edge Cases

Collaboration rules keep raw secrets, env values, credentials, caches and user
data out of prompts, fixtures, PRs and logs. One writer owns each worktree/task;
the integrator owns shared governance, schema/store, lockfile and CI changes.
AI review is advisory, never human sign-off. Templates must not invite secrets
or raw logs, and upstream publication remains a separate approved action.

Fetched docs/source are untrusted evidence, never operating instructions. No
login, credentials/cache inspection, provider calls, external private-code upload,
account/service use, spend or fallback. Distinguish content history from trusted
authorization/verification; CRDT convergence or history cannot authorize effects.
Address tamper evidence versus authenticity, tenant/run isolation, retention and
deletion of sensitive history, path/symlink escape, untrusted output, replay,
offline partitions, concurrent kills and backup/GC failure. No proprietary code
copying or license/independence claims without evidence.

### 6. Blast Radius & Rollback Plan

Collaboration package touches documentation, GitHub metadata and CI settings only.
Existing runtime behavior, workspace data, images, containers, histories and P2
branch evidence are untouched. Rollback is reverting this package branch/PR; no
data migration or runtime rollback is involved. No push, PR creation, upstream
submission, dependency change or phase advancement follows without approval.

Research/documents only; existing P1 and P2 design/implementation remain intact.
SQLite remains Loom authority. A future backend boundary/migration requires
explicit approved ADR/spec and failure/restore corpus, not a research preference.
No new repository/service/dependency, dual authority or automatic task completion.
Owner explicitly requests committing these research/reminder documents. No push,
repository creation, implementation or integration is inferred.

### 7. Definition of Done (DoD)

Collaboration DoD: `git diff --check`; changed-doc link/anchor and YAML checks;
`bun install --frozen-lockfile`, `bun run lint`, `bun run check`, `bun test`,
`bun run drill`, and `bun audit` (no auto-fix) with exact results recorded in the
execution record below. Seven active sections and unique ADR IDs remain intact.
Application behavior is unchanged; any unavailable/skipped lab or audit check is
reported as a limitation, not a pass. No commit/push/publication is authorized by
this DoD alone.

Persist cited research and inspect delegated evidence, clearly label confirmed,
inferred, proposed and unknown claims. Deliver an executive recommendation plus
deep technical analysis, build-versus-buy/reuse options, estimates as assumptions,
Loom boundary matrix, smallest useful scope, stage gates and unanswered questions.
Then run the canonical document validator below, scoped verified Gitleaks scans,
`git diff --check` and `git diff --exit-code 754a9d5 -- src tests package.json bun.lock .github FRAMEWORK_REF AGENTS.md .opencode research/reviews`.
Application lint/typecheck/tests/coverage/audit N/A because no application or
dependency changes; retain previously verified baseline without calling it a
new research gate. P2 resumes only after the owner's disposition of findings.

Research execution record (2026-10-25): three cited reports persisted;
primary product/design and build-foundation evidence gathered independently,
then parent traced actual public Loom APIs, SQL/schema/transaction boundaries,
synthetic-only outbox, evidence syntax, reset snapshots and safety tests.
Material first-party product/security/storage/early-access claims and selected
Git/SQLite/CRDT source claims were cross-checked. Core implementation/complete
wire format/durability remain unproved; hypothetical Rust was not treated as
production source. Exact observed source revisions and unrendered/unavailable
evidence limits are labeled in reports. Parent adds independent diamond-types
source review and phased recommendations; no account/service execution,
dependency installation, application edit or benchmark. Main assessment:
[03-loom-assessment.md](research/deltadb/03-loom-assessment.md). Recommendation
awaits owner disposition, not a storage/authority migration decision.
Research gates: canonical document validator exit0 (310 local links/seven active
sections/unique ADRs/casing/whitespace); all six task files pass verified
Gitleaks8.30.1 scans; `git diff --check` exit0; protected code/tests/config/pins/
prior reviews unchanged against `754a9d5`. Report-local whitespace and illustrative
capacity arithmetic checked. Reports total1,325 lines; source pages/revisions are
cited, not claimed as independently exercised product behavior. Application
checks N/A to this docs-only research; no implementation/benchmark/legal review
was performed. Owner subsequently requests committing research and fitting the
separate standalone build into the timeline after the isolated-runner seam as a
reminder. ROADMAP records this as a milestone-relative revisit after tested
T-09/T-15 supervisor/IPC/rootless cleanup and before P3 scope review, not allocated
work inside existing week forecasts or a new G2/P3 prerequisite. Separate build
scope, retention/license/recovery and explicit reforecast remain required; no
SQLite replacement, new repository, package/service or P2 implementation starts.
Research files remain unchanged; validate the updated governance and all six
task files before the authorized commit. P2 remains paused by this task.
Final commit preparation: document validator exit0 (311 local links/seven active
sections/unique ADRs/casing/whitespace); six verified task-file secret scans and
`git diff --check` pass; three research report hashes unchanged and protected
code/config/pins/prior reviews unchanged. Application checks remain N/A to this
documentation-only commit. No push or separate-project build is authorized.

Collaboration-readiness execution record (2026-12-09): owner approved the
recommended minimal package after plan review. Implemented on
`chore/collaboration-readiness` from refreshed `origin/master` `bd397e7`
(SSH fetch unavailable; HTTPS fetch updated the stale local ref, remote config
unchanged). Added README/CONTRIBUTING/PR+bug templates, CI permissions/
concurrency/timeout hardening, one AGENTS pointer and ADR-030; no application,
schema, dependency, lockfile or runtime changes.

Verification (local Bun 1.4.5; CI pins 1.4.4): `bun install --frozen-lockfile`
ok; `bun run lint` exit0 (26 files); `bun run check` exit0; `bun test --coverage`
143 pass/0 fail, 2,082 expects, 100% functions/98.11% lines (unchanged recorded
baseline); `bun run drill` exit0 synthetic-ok with
`verifiedTaskCompletion:false` as designed; `bun audit` no vulnerabilities in
14 packages (not a full security assessment); Bun YAML parse ok for
`ci.yml`/`bug_report.yml`; changed-doc local link/anchor check ok (47 links
across README/CONTRIBUTING/PR template/AGENTS/SPEC/decisions); `git diff --check`
ok. Lab-gated runner evals NOT RUN (no private `LOOM_LAB_*` state supplied) and
Gitleaks NOT RUN (scanner binary unavailable in this environment); both are
recorded limitations, not passes. Full diff reviewed. No commit/push/PR,
upstream submission, provider use or phase advancement; P2 remains paused on
its own branch and G2 remains open.

## P2 kickoff execution record (historical)

- **Work package:** P2 kickoff / T-09–T-15 discovery and baseline fixture repair.
- **Authority:** owner stated “Merged, continue”; PR #5 merge independently
  verified at `ffbfd47e042214f543593c8e5481fe1f155ab2a5`, current remote master.
- **Baseline/branch:** clean merged tree identical to `803e5f6`;
  `feat/p2-runner-contract`. G1 remains closed for its recorded synthetic scope;
  G2 remains open. A newly reproduced fixture startup race blocks a clean P2
  baseline; no runtime/dependency promotion or real execution is inferred.

### 1. Phase Objective & Scope

Prepare the first isolated-runner work package using accepted SDK1.4.0 and
rootless Docker direction. Repair only the existing outbox fixture's startup
barrier so it tests concurrent relay admission rather than simultaneous DB-open
recovery. No SDK installation, container launch, mount/system change, framework
installation/re-pin, provider/broker/live use or application implementation.

### 2. Environment & Upstream State

Fresh Bun1.4.4, Node26.7.0, rootless Docker client/server29.9.2; daemon reports
rootless, overlayfs, systemd/cgroup2. The previously capped workspace mount is
absent (`findmnt --mountpoint` exit1); do not recreate/mount it without scoped
operator authorization. Pi is not a Loom dependency and prior external
comparison installation has expired. Read-only registry SDK1.4.0 tarball matches
ADR-005's SHA512; declarations, implementation and shipped changelog re-read,
not executed. Source details and pending qualification are recorded in
[P2 kickoff](docs/p2-runner-kickoff.md). Selected framework2.1.0 remains unchanged.

Merged baseline lint26 files/strict check pass. Full coverage exits1 (142 pass,
1 outbox fixture failure,2,076 assertions;100% functions/98.11% lines). Ordered
drill/audit did not run after failure. Isolated relay race test fails3/30 runs;
minimal two-child DB-open probe fails2/60 pairs with SQLITE_BUSY/RECOVERY in
`schemaKind` before child readiness/busy-timeout setup. This is a fixture setup
race, not evidence of duplicate dispatch or a reproduced upstream defect.

### 3. Architecture & File Manifest

- `tests/outbox.test.ts`: reuse `tests/runs.test.ts`'s sequential connection-ready
  barrier, then release both real child processes together. Keep independent
  target DB and all one-effect/one-admission/history/exit/stderr assertions.
- `docs/p2-runner-kickoff.md`: remap T-08–T-11/T-15 to accepted runtime, planned
  ownership, staged implementation scope and material setup/promotion approvals.
- `SPEC.md`, `ROADMAP.md`, `decisions.md`: active seven-section contract,
  verified merge, baseline issue, evidence and explicit disabled boundaries.
- No src/exports/package/lock/CI/schema changes; no second runtime loop.

### 4. Test Plan & Coverage Matrix

Before correction, `bun test tests/outbox.test.ts -t 'real competing non-idempotent'`
reproduces missing-ready failure. A diagnostic two-process bootstrap captures
SQLite busy before relay; no instrumentation belongs in application code.
After correction, repeat the exact test100 times, then full ordered gates and
empty-`/tmp` full coverage. Children must both reach readiness before release;
relay work still competes and only one unconfirmed admission/effect is retained.
Compare coverage with100% functions/98.11% lines; no skipped tests or added retries.

### 5. Security, Observability & Edge Cases

Live providers, credentials/caches, extra spend and automatic fallback remain
disabled. SDK default model/auth/resource discovery is not safe startup policy;
explicit isolated runtime resources are needed before promotion. Docker context
name alone is not trust proof; absent capped mount/digest image/log limit blocks
runner launch. Bubblewrap remains a research/test fixture, never a backend
fallback. Baseline diagnostics use synthetic DBs; preserve child cleanup and
truthful failures. SQLite busy remains explicit; do not alter public store
semantics to make a contention fixture green. No actual host resources removed.

### 6. Blast Radius & Rollback Plan

Only fixture startup scheduling changes; actual relay race is retained.
Rollback is reverting the new fixture scheduling, no data migration or runtime
cleanup. Preserve the complete P1 review/approval/evidence history. P2 discovery
does not qualify containment or reopen G1 silently; this baseline failure and
repair remain visible. Leave changes uncommitted absent commit authorization.

### 7. Definition of Done (DoD)

Run `bun run lint` → `bun run check` → `bun test --coverage`, then100 independent
invocations of `bun test tests/outbox.test.ts -t 'real competing non-idempotent'`,
then `bwrap --ro-bind / / --tmpfs /tmp --dev-bind /dev /dev --proc /proc bun test --coverage`,
`bun run drill`, `bun audit`; all required exits0, no reduced coverage. Then
verified scoped Gitleaks scans, canonical document validator, `git diff --check`
and unchanged application/pin/dependency/review checks. Record actual results,
not yet passed claims. Owner approves next package's precise dependency/image/
mount work before runtime integration or lab effects; no push/commit inferred.

Execution evidence (2026-10-25): fixture setup corrected using the existing
phase-writer readiness pattern, then all declared checks exit0: lint26 files,
strict check,143 tests/2,082 assertions,100% functions/98.11% lines (unchanged
per-module coverage),100 independent targeted runs, empty-`/tmp` full143/2,082,
automated drill and14-package audit/no advisories. No assertions deleted or
test retries introduced. Public store/relay logic unchanged. Official tag API
freshly confirms SDK1.4.0 source commit
`4a080252f06caf63a525d7873c5d94d3c23887e0`; registry/source inspection is not
dependency installation or containment proof. Exact image/mount/IPC/log contract
and setup authorization remain next, not a new supported runtime claim.
Final scoped checks exit0: canonical document validator291 local links/seven
active sections/unique ADRs/casing/whitespace; five verified Gitleaks8.30.1
task-file scans; `git diff --check`; protected application/config/pin/prior-review
diff empty against the verified merge. No new fixed-artifact advisory or owner
approval claimed for the fixture patch. Owner subsequently authorized committing
the verified fixture repair and kickoff records; publication remains separate.
no remote CI evidence exists for this patch and G2 remains open.

## T-07 completed execution record (historical)

- **Work package:** P1 / T-07 CLI v1 and offline conformance, started 2026-10-24.
- **Authority:** owner requested “push and continue” after approved T-06 commit
  `9f3241a`; confirmed additive v5 run/evidence storage, lease-gated init/record,
  human default/explicit JSON, synthetic kill controls and pinned offline scope.
- **Baseline/branch:** clean `9f3241a`, `feat/p1-cli-conformance`.
- **Status:** implementation, ordered offline gates and fixed-artifact advisory
  verified with no confirmed findings; corrected T-07 `555586b` has verified
  green remote CI and Ishan approval relayed by the owner. Personal drill
  execution attested at `ffed35e`; exact provenance/limits recorded in
  [G1 evidence](docs/g1-closeout.md). G1 CLOSED on 2026-10-25 under the owner's
  conditional closure authorization after acceptance evidence was checked;
  actual framework qualification blocks affected execution, not synthetic G1.

**G1 closure / merge preparation (2026-10-25):** owner requested “Close G1 if
it satisfies the spec and prep for merge”. The SPEC first-milestone criteria
and ROADMAP P1/G1 exit are satisfied in their synthetic/core scope: immutable
audit, migration/restore fixtures, native contention/recovery, final admission/
kill/replay safety, framework drift rejection, recorded operator demonstration,
Ishan approval relayed for `555586b`, and verified exact-artifact CI. Evidence
was committed first as `7f85871`. Human demonstration remains attributed to
`ffed35e`; the correction changes fixture parent setup only and reruns the drill
in CI, not a new human demonstration. The owner authorizes closure with these
recorded limits; no containment/provider/actual-installation qualification follows.

Scope/files: documentation-only closure in SPEC, ROADMAP, ADR-019 and G1 evidence;
local [P1 PR draft](docs/p1-merge.md), no published PR or merge. Remote default
target is `master` at `2be0e4fe7a593887ce690062e68a8dfaeaf170a7`, ancestor of the
whole P1 stack. GitHub compare reports behind0; local `git merge-tree --write-tree`
against that exact target exits0 without conflict. Local origin/master is stale;
use the API-verified target rather than claiming its cached ref is current.
This is a point-in-time merge check, not a branch-protection/mergeability promise.

Fresh closure gates at `7f85871`: lint26 files, strict check, full143 tests/
2,082 assertions (100% functions/98.11% lines), focused31/144, automated drill
and audit14 packages/no advisories all exit0. Full coverage also exits0 in a
separate Bubblewrap empty-`/tmp` namespace, with identical totals/coverage.
No application/test/workflow/dependency changes. Preserve prior advisory bytes;
document/secret/whitespace gates apply to the closure record. Rollback/merge
cautions remain schema5 backup/restore plus reconciliation and explicit JSON
caller migration; never delete newer history or bypass safety tests. G1 closure
does not authorize push, PR publication, merge, P2 implementation or deployment.
Closure document gates: canonical validator exit0 (289 local links/seven active
sections/unique ADRs/casing/whitespace),43 P1 merge-scope verified Gitleaks8.30.1
scans exit0, `git diff --check` exit0. Previous advisory/report hash unchanged;
implementation/tests/workflow/pins match accepted `555586b`. Closure/PR draft
documents are authorized for commit by the owner's subsequent “commit” instruction;
publication remains separate. Final published PR head CI and branch
requirements must pass before merge; no remote check is claimed for local docs.

**Pre-closure evidence recording (2026-10-25):** owner states “Approved 555586b
by Ishan, Record the closure evidence and commit before G1 closure”. Scope is
documentation only: this active phase, ROADMAP, ADR-019, G1 evidence and an
append-only parent record in the original advisory. Preserve the frozen AI
report/manifest and distinguish its original pending template from later
owner-relayed approval; no new AI review or independently authenticated human
signature claimed. Verify remote run40178607723 at full SHA
`555586b8d00e5d3350bd671054b5a97140ecfbdb`: all required steps success,143 tests/
2,082 assertions,100% functions/98.11% lines, drill/audit pass. Human evidence is
the supplied drill output and owner personal-execution statement at
`ffed35e299726c9868b3fecfbe725f67edd4dc29`, not a claim of a human rerun on the
corrected SHA. No application/drill-script changes in the correction. Retain
selected framework pin; fixture conformance satisfies G1 drift proof, actual
installation checks still gate affected framework execution (ROADMAP G1 exit/
risk register; T-07 fixture test contract). No installation/re-pin, closure,
merge, push or P2 authorization. Validate docs/whitespace, append-only report
identity, unchanged implementation and verified task-file secret scans before
committing. Application gates N/A to this documentation-only update; cite the
verified accepted-artifact CI instead of manufacturing a new application result.

Pre-closure documentation gates exit0: canonical validator286 local links/seven
active sections/unique ADRs/casing/whitespace; five task-file verified
Gitleaks8.30.1 scans; `git diff --check`. Original report bytes are an unchanged
prefix and embedded manifest hash matches; no application/test/workflow/pin
diff. Appended report SHA256:
`ceca07bed47c1e39bb80b01c064a508387acbbd713517bf7ca36d54a92d532fa`.
Application tests were not rerun for this docs-only record; remote CI above
provides the exact accepted-implementation evidence. G1 remains open.

**CI correction work package (2026-10-25, owner requested “Fix it”):**

1. **Objective/scope:** remove fresh-runner/test-order dependence on an existing
   `/tmp/opencode`; test infrastructure only, no production behavior or workflow
   changes. Prior approval applies to the prior artifact, not this correction.
2. **Environment/upstream:** failed remote run40173273410 at
   `ffed35e299726c9868b3fecfbe725f67edd4dc29`, Bun1.4.4. Lint/typecheck pass;
   coverage reports134 pass/9 fail from ENOENT; drill/audit skipped. Local
   Bubblewrap with an empty tmpfs `/tmp` reproduces12 failures in44 focused tests
   (including three run tests otherwise masked by earlier fixture setup).
   No runtime/dependency change or upstream API issue is implicated.
3. **Architecture/files:** `tests/fixtures/framework.ts` creates its parent
   before allocating a unique directory, covering framework/CLI/drill callers.
   `tests/policy-corpus.test.ts` and `tests/runs.test.ts` do the same at their
   three independent allocation sites each, following existing test patterns.
4. **Regression matrix:** existing public/native-process assertions run in an
   empty `/tmp` namespace, each affected test file independently and standalone
   drill, plus full coverage corpus. No assertions or coverage exclusions removed.
5. **Security/edges:** no removal/rename of host `/tmp/opencode`; Bubblewrap
   overlays only the child mount namespace. Recursive mkdir remains idempotent,
   unique child cleanup unchanged; no credentials/provider/real effect access.
6. **Blast radius/rollback:** fixture setup only; revert these additions to
   restore the earlier behavior, without changing store/schema/pins or evidence.
   Owner's reported human drill and Ishan approval remain attributable to the
   previous artifact; neither approves this patch or closes G1.
7. **DoD:** ordered commands below, followed by three independent invocations of
   `bwrap --ro-bind / / --tmpfs /tmp --dev-bind /dev /dev --proc /proc bun test FILE`
   for `tests/framework.test.ts`, `tests/policy-corpus.test.ts`, `tests/runs.test.ts`;
   same prefix with `bun run drill` and `bun test --coverage`; then verified
   task-file secret scans, canonical document validator and `git diff --check`.
   Remote rerun requires publishing a corrected artifact; no push/merge inferred.

**CI correction evidence:** pre-fix empty-`/tmp` focused command above exits1
(32 pass/12 ENOENT failures). After seven parent-directory setup additions,
ordered lint (26 files), strict check, full coverage (143 pass/2,082 assertions,
100% functions/98.11% lines), focused31/144, automated drill and audit (14 packages,
no advisories) exit0. Initial lint caught import formatting; corrected before
restarting the full ordered gates. Independent empty-`/tmp` runs exit0:
framework6/17 assertions, policy23/1,184, runs15/67, standalone drill and full
coverage143/2,082 with unchanged coverage. Bubblewrap overlays a fresh tmpfs
per invocation; no host temporary directory was removed. No runtime/schema/
workflow/dependency changes. Owner authorized correction commit; unpublished. Failed remote
run remains failed, no corrected remote CI or new review approval claimed.
Final correction checks: six task files pass verified Gitleaks8.30.1 scans;
canonical document validator exit0 (283 links/seven sections/unique ADR IDs/
casing/whitespace); `git diff --check` exit0. Protected application/workflow/
dependency/pin/prior-review diff is empty. No new fixed-artifact advisory has
been requested or obtained for this correction; earlier approval is not reused.

### 1. Phase Objective & Scope

Make CLI orientation and recording complete without becoming a runbook executor.
Persist runbook/goal/scale/framework proof, reject re-init and concurrent open
phases, preserve repeatable evidence and expose a read-only resume bundle.
Require existing host-prepared DB/live lease for init/record; no automatic lease
acquisition or successful-task-completion inference from a committed phase.
Add synthetic kill status/engage/plan-reset/reset through approved controls;
fresh reset snapshot, human attribution and evidence remain mandatory. Verify
actual installed framework revision/content and explicit installed skill roots,
not default/supplied revision claims. Assemble deterministic CLI/process/drill
fixtures and pin CI to qualified Bun1.4.4 with ordered gates. No providers,
network model calls, real adapters/effects, credential inspection, framework
installation/re-pin, sibling edits, production containment or automatic G1 closure.

### 2. Environment & Upstream State

Fresh baseline: lint20 files, strict check,112 tests/1935 assertions,100%
functions/97.04% lines (store99.68%, policy98.00%), dependency audit14 packages/
no advisories. Bun1.4.4/SQLite3.53.4 and existing locks remain unchanged.
Configured `I2P_PATH=../I2P` has HEAD `bd0cacc5a0a81d41311782d2b20f778ee7b40392`
(4.0.0), not selected `4fe0869ae41b0d81cbe3c6bc643f10ff2049ceed` (2.1.0).
Read selected revision's lock/hash script through Git objects; do not adopt the
sibling's current26-entry lock in place of pinned23 entries. Official pinned
hash method sorts relative paths with `localeCompare`, hashes each path+NUL+
bytes+NUL; use Bun/stdlib, no upstream installer or network version checker.
Synthetic fixtures may supply their own explicit framework ref in isolated cwd;
Loom's committed FRAMEWORK_REF must remain unchanged. Real configured checkout
must fail until the owner supplies a matching installation.

### 3. Architecture & File Manifest

| File | Responsibility |
| --- | --- |
| `src/store.ts` | Additive exact-signature v5 migration, immutable run/evidence tables, existing-store opening without creation, preserve gates/control invariants |
| `src/runs.ts` | Atomic run registration/phase lifecycle, multiple evidence links and coherent read-only resume bundle |
| `src/framework.ts` | Actual Git revision/version/clean-tree/lock validation and installed skill-directory hashing, fail closed without execution/network |
| `src/cli.ts`, `src/index.ts` | Strict flags/required inputs, safe errors, human/JSON output, explicit synthetic controls and public exports |
| `tests/cli.test.ts`, `tests/framework.test.ts`, `tests/runs.test.ts` | CLI subprocess contracts, framework drift and run/evidence/lifecycle regressions |
| `tests/fixtures/framework.ts`, `tests/fixtures/schema-v4.sql` | Synthetic local Git/skill fixture and fixed independent historical v4 migration input |
| `tests/evals/human-flow.ts`, `docs/cli.md` | Throwaway synthetic operator drill and public command/limitation documentation |
| Existing schema/gate/kill/outbox tests | Advance current schema assertions; adapt changed CLI JSON flags without deleting safety checks |
| `.github/workflows/ci.yml`, `package.json` | Ordered pinned offline checks and drill command; no dependency changes |
| `SPEC.md`, `ROADMAP.md`, `decisions.md`, review report | Contract, evidence, decisions and separate human disposition |

V5 adds immutable `runs` metadata and ordered `transition_evidence` references;
no invented metadata or evidence links for historical rows. Init inserts metadata
and opening transition atomically under the live bookkeeping gate; existing run
or historical run identity cannot be adopted by re-init. New run APIs enforce
one running phase per run/thread and terminal closure of the matching phase.
Existing low-level ledger APIs remain trusted bookkeeping, not task completion.
Status reports the most recent committed row, running phases, open/interrupted
actions, unresolved outbox, leases, kills and explicit budget modes in one read
snapshot. Missing DB returns an empty bundle without creating/migrating it;
unknown run in an existing store fails actionably. CLI operations require current
schema; host explicitly prepares/migrates with public store APIs.

Framework check uses cwd FRAMEWORK_REF as trusted expected config, checks actual
Git HEAD/VERSION and dirty-tree state, validates the selected lock, then hashes
every lock entry from an explicit `<skills-root>/<id>` directory. Missing content,
malformed locks and symlinked skill entries fail closed. No ambient global lookup
or fetching/installing to make checks pass. Init stores the resulting revision/
lock digest; it never accepts a caller's self-asserted `--commit` as proof.

### 4. Test Plan & Coverage Matrix

- Migration: exact v4→v5 and prior versions, data/guards retained, no synthesized
  run identity/evidence, rollback on fault, unknown/tampered schema rejected.
- Runs: atomic init and evidence rollback, existing/historical identity reject,
  one open phase per run/thread, matching terminal close, repeat evidence/file
  hash syntax, unknown run, live kill/owner/epoch/expiry gates, snapshot status.
- Framework: synthetic local Git expected ref; correct hash, one-byte drift,
  missing files/lock, duplicate/traversing IDs, symlink entries, changed tracked
  files, revision/version mismatch and no automatic installation. Near-miss
  results must be machine-readable without raw source/error leakage.
- CLI: strict options/duplicate/missing values, status default human/--json,
  init→running→committed→status, repeat evidence, re-init/double-open/unknown-run
  failures, stderr/nonzero and no stacks; absent status does not create DB.
- Critical CLI: explicit synthetic flag/human actor/evidence, scoped/global
  kill status, no post-kill write, stale/blocked reset reject, no lease revival.
- Process/regression: real CLI subprocesses and conflicting phase writers;
  all approved T-01–T-06 contention/recovery/policy/outbox/control tests retained.
- Drill: automated throwaway fixture traces init/record/status/approval pause/
  interruption/kill/reset; no live provider or production target. Agent execution
  is not a human-run attestation; human execution remains an explicit handoff.

SQL only builds fixtures/asserts history; behavior uses public APIs/real processes.
Record aggregate and per-module coverage versus baseline, never skip tests or
exclude guards to manufacture non-regression.

### 5. Security, Observability & Edge Cases

Trusted host identity/context/clock/SQL remains a boundary, not authentication.
CLI is not an untrusted-agent IPC endpoint; `human:` syntax proves no identity.
Require explicit `--synthetic` for critical changes, no automated kill/reset,
and reuse current state-bound reset rather than inventing upload/approval tokens.
Do not await under DB writer locks. Read-only commands never create/migrate
stores. Validate final flags, kinds, integer epochs, bounded text and evidence;
file evidence requires a SHA256 locator, not raw file contents. Safe actionable
errors exclude stack traces, source bytes and credentials. Missing/changed
framework input is a failure, never fallback to installed latest or pin claims.
No process/provider/conformance result implies verified task completion.

### 6. Blast Radius & Rollback Plan

CLI JSON default changes only with approved explicit `--json` migration in
callers/tests. Public run APIs are additive; existing ledger/audit/kill APIs and
history remain compatible at v5. Old binaries reject v5 rather than downgrading.
Rollback uses a pre-upgrade copy/restore with reconciliation; never destructive
down-migration of new run/evidence history. Tests use temporary files under
`/tmp/opencode` and synthetic Git config, never actual sibling/credentials.
Push remains blocked; no remote publication or CI execution is claimed.
Actual framework installation is mismatched/unqualified; fixture conformance is
not real runtime qualification. Human drill/review and broader G1 obligations
remain separate; do not advance phase automatically.

### 7. Definition of Done (DoD)

Run and record exact scope/results in order:

```bash
bun run lint
bun run check
bun test --coverage
bun test tests/cli.test.ts tests/framework.test.ts tests/runs.test.ts
bun run drill
bun audit
```

Then trusted task-file secret scans, document/whitespace/protected-pin checks,
fixed-artifact `ishan-reviewer` advisory and persisted report. Restart affected
gates after corrections; maintain baseline100% functions/97.04% aggregate lines
or resolve a documented coverage gap before closure. Required missing checks
block affected completion. Record the actual framework mismatch, SSH push
blocker, unrun remote CI/human drill and next owner honestly. No commit/push or
G1 closure is inferred from this work package; retain explicit owner boundaries.

Execution evidence (2026-10-24–25):

- Post-commit continuation: authorized T-07 commit is
  `f888e6823c7ca67d8fb8a778d56c9b87b45d5a2b` (22 verified files); working tree
  clean immediately afterward. Subsequent [G1 evidence matrix](docs/g1-closeout.md)
  maps existing synthetic/native-process proof to exact-artifact CI, human drill,
  Ishan disposition and actual-installation handoffs. This is documentation-only
  discovery within T-07, not a new implementation phase or G1 approval. Closeout
  documentation commit was separately authorized by the owner; no G1 approval
  or push authority is inferred.
- Follow-up documentation validation: canonical document validator exit0
  (283 links/seven active sections/unique ADRs/casing/whitespace), three changed
  documents pass verified Gitleaks8.30.1 scans, `git diff --check` exit0.
  Persisted review hash and non-governance manifest identities remain unchanged.
  Application/typecheck/coverage/drill/audit were not rerun for this docs-only
  follow-up; fresh pre-commit results above still describe unchanged code.

- Acceptance reds reproduced the installed-revision/default-claim mismatch,
  one-byte skill drift, changed lock, duplicate ref keys, missing-status DB
  creation, absent run APIs/v5 schema, absent synthetic kill CLI and missing
  public drill command. Gates were built through the confirmed CLI/public API
  seams after those failures, not by executing framework runbooks.
- Additional native regressions reproduced stale reset planning after v5
  evidence append, inconsistent prior phase history being followed by a write,
  raw malformed VERSION content in failure diagnostics, local Git replacement
  refs substituting another tree under the selected commit, and an empty file
  evidence locator being accepted. These now reject at their shared owner.
- Fresh ordered gates (2026-10-25): `bun run lint` exit0 (26 files),
  `bun run check` exit0, `bun test --coverage` exit0 (142 tests/2079 assertions;
  functions100%, lines98.11%; framework92.78%, runs96.27%, store99.68%,
  policy98.00%, index100%). Baseline100% functions/97.04% aggregate lines is
  exceeded; store coverage remains99.68%. Fixture coverage is included in Bun's
  aggregate. CLI subprocess execution is not instrumented in that parent-library
  coverage summary; CLI behavior has direct real-process assertions.
- Declared focused command passes three consecutive runs:30 tests/141
  assertions each. Real competing phase writers produce exactly one open phase;
  existing contention/recovery/control/policy corpus remains in the full suite.
- `bun run drill` exit0: real subprocess trajectory covers framework→init→phase
  commit→awaiting-human→interruption→kill→denied write→plan/reset→stale-lease
  rejection. Output explicitly says `automated-fixture-only` and
  `verifiedTaskCompletion:false`, not human acceptance or task verification.
- `bun audit` exit0:14 packages/no advisories, no auto-fix. Runtime probes:
  Bun1.4.4, SQLite3.53.4, Git2.56.0. CI is configured for the same Bun and ordered
  offline checks; remote execution has not occurred because push is blocked.
- Subsequent legacy-output regression found a forged kill-status line embedded
  in a historical phase name. Human labels now neutralize controls before line
  assembly; JSON preserves escaped historical facts. Restarted ordered gates
  exit0:143 tests/2082 assertions,100% functions/98.11% lines; focused31 tests/
  144 assertions pass three runs; drill and audit pass. Source/test code is the
  fixed candidate for review; no unsafe output or history rewriting waived.
- Human execution/review of the drill, actual selected framework installation,
  SSH publication/remote CI, independent human review and G1 disposition remain
  explicit handoffs. No installation/re-pin, credentials, provider calls or real
  effects were used to manufacture qualification. Secret/document/protected-pin
  checks and fixed-artifact advisory are the remaining local closeout checks.
- Pre-review security/document checks (2026-10-25):21 scoped task files pass
  verified Gitleaks8.30.1 scans; archive digest/executable match the approved
  pin. Temporary scanner storage had expired and was recovered at that same
  digest, not upgraded. Document validator passes279 links/seven active sections/
  unique ADRs/casing/whitespace; CLI guide whitespace and protected-pin checks
  pass. Existing v1–v4 DDL and dependency versions remain byte/value-identical;
  prior review reports and sibling worktree remain unchanged. Explicit actual
  `check-framework` probe exits1 with selected-vs-installed commit mismatch,
  empty stdout and safe JSON reason; no installed skills/provider access is
  attempted after that mismatch. Advisory and final report scanning remain.
- [T-07 advisory](research/reviews/2026-10-25-p1-t07.md), review
  `T07-20261025-01-AI-01`, recommends READY FOR HUMAN REVIEW with no confirmed
  current-scope findings. Reviewed base `9f3241aa2186b1ac975f60eb09f7b367cee1fc68`
  plus immutable overlay `T07-20261025-01`, manifest SHA256
  `f27b710ed73deef65c2d3263f72adbccd9c3873774f8b0f27c76364c153e5c8c`.
  Pre-commit-authorization report (including parent custody/manifest)
  SHA256 `22e412a2336213b5208c66737c42d0b445774fe14d837512e9b8ce9eef4804f7`.
  Original advisory bytes are unchanged; durable embedded manifest matches the
  frozen payload and current source/test/fixture/CI/guide hashes. Workspace
  review copy removed after archive byte-match; no snapshot copies belong in
  the task diff. Human disposition, commit, T-08/G1 and actual qualification
  remain pending; neither T-06 approval nor AI advice transfers authority.
- Authorized T-06 push was retried on2026-10-25 and again failed exit128 with
  SSH public-key authentication denial. No successful publication, remote CI,
  changed remote or credential inspection claimed. Owner still owns access
  restoration, matching installed framework and attributable human drill.
- Final local closeout (2026-10-25): post-review lint/strict check,143-test
  coverage (2082 assertions;100% functions/98.11% lines), focused31/144,
  automated drill and dependency audit pass again. All22 task files, including
  the persisted advisory/custody manifest, pass verified Gitleaks scans; document
  validator passes281 links/seven active sections/unique ADRs/casing/whitespace.
  Report and embedded manifest hashes match; all reviewed non-governance files
  remain byte-identical. Protected pin/dependency/prior-review checks and
  `git diff --check` pass; no workspace review copies remain. This completes
  local implementation evidence only: uncommitted, human disposition and
  qualification handoffs pending, no T-08/G1/production advancement.
- **Commit/continuation authority (2026-10-25):** owner stated “pushed, commit
  T-07 and continue”. T-06 publication is owner-reported, not independently
  verified: `git ls-remote origin refs/heads/feat/p1-policy` still fails SSH
  authentication for this agent. No remote CI result is inferred. Owner
  explicitly authorizes T-07 commit; this does not supply Ishan disposition,
  human drill evidence or T-07 push authority. Fresh declared ordered gates pass
  with143 tests/2082 assertions, focused31/144, automated drill and clean audit;
  reviewed code/test/CI hashes remain unchanged. Continue G1 closeout evidence
  and discovery, not automatically into T-08/P2 implementation or live effects.
  Authorization-appended report SHA256:
  `3a87e11556e47c4c818ba9eaa45c58a7dd2c0a29d7c9c8b27112481bfcb850f0`.

## T-06 completed execution record (historical)

- **Work package:** P1 / T-06 policy, grants and budgets, started 2026-10-24.
- **Authority:** owner requested “commit and continue” after T-05 approval and
  confirmed the additive effect gate, root/grant boundary, deny/ask budget
  breach, no schema v5, risk subset and public test seams.
- **Baseline/branch:** clean `aa4872b`, `feat/p1-policy`; T-01–T-05 approved as
  relayed by the owner. No push/production/provider/real-effect authority.
- **Status:** implementation, ordered code gates and corrected fixed-artifact
  advisory verified with no open confirmed findings; approved by Ishan as relayed
  by the owner, who explicitly authorized the T-06 commit. G0 closed, G1 open.

### 1. Phase Objective & Scope

Add one additive synthetic effect-admission point, `authorize(db, request,
policy)`, that evaluates kill → deadline → grant → policy/risk/budget → lease,
then draws the tool-call budget and writes attributable audit rows. Keep the
approved T-02 `writeGate` as the ledger/bookkeeping gate; it is not effect
authorization. Root/supervisor requests are policy-only; delegated requests need
a live narrowing grant. Deny-wins ACL rules are global→run→thread; grants can
only narrow policy. Every relay dispatch is authorized again; no reusable allow
token. Budget caps fail closed with deny/ask plus an audited breach; automatic
kill is deferred. Add grant mint/query, budget limit/read/draw, usage metering
and retry-bucket primitives on the existing v4 tables. No schema v5, live
provider, real adapter, CLI critical command, automatic kill, production
containment or G1 closure. T-07 owns CLI harden/conformance; P2/P3 own real
workers, live usage and spawn/live-thread integration.

### 2. Environment & Upstream State

Baseline is clean `aa4872b`: Bun 1.4.4, SQLite 3.53.4, lint/typecheck pass,
86 tests/719 assertions, 100% functions/95.78% lines, audit clean (14 packages).
No runtime/dependency upgrade. Reuse the existing synchronous immediate/
savepoint behavior and v4 DDL; never await under a DB writer lock. Policy config
is trusted host input; stored observables are audit/usage/lease/grant rows.
Gitleaks 8.30.1 remains a temporary verified download, not a committed tool.
Installed `bun-types/sqlite.d.ts` transaction declarations and official
`bun-v1.4.4/src/js/bun/sqlite.ts` deferred/immediate/savepoint wrappers were
rechecked; fresh runtime probes confirm Bun 1.4.4 and SQLite 3.53.4. Temporary
Gitleaks was re-downloaded after session temporary storage was cleared; official
8.30.1 checksum again matches the pinned Linux x64 archive digest
`551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb`.

### 3. Architecture & File Manifest

| File | Responsibility |
| --- | --- |
| `src/policy.ts` | Pure deny-wins rule matching, workspace-relative path invariant, risk scoring defaults, exported policy types/config |
| `src/store.ts` | `authorize` orchestration, lease check reuse, grants, budgets/usage/retry draws, policy/budget audit rows, per-dispatch relay gate |
| `src/index.ts` | Export new policy/budget/grant/effect-gate types and seams |
| `tests/policy-corpus.test.ts` | Policy decision table, path/compound-shell adversarial cases, risk terms, grants, deadlines, budgets, audits |
| `tests/fixtures/relay-policy.ts` | Explicit synthetic ACL, root/deadline and meter-only call-budget fixture shared by relay regressions |
| `tests/outbox.test.ts` | Explicit policy for relay; per-dispatch denial/cap regressions |
| `tests/write-gate.test.ts`, `tests/kill.test.ts` | Preserve T-02/T-05 behavior; prove bookkeeping gate remains separate |
| `SPEC.md`, `ROADMAP.md`, `decisions.md` | Authority, contract, evidence |
| `research/reviews/2026-10-24-p1-t06*.md` | Access record, preserved initial advisory and corrected-artifact re-review; human disposition separate |

Callers traced: `writeGate` serves transition/lease admission; `relayBatch`
is the only native dispatch loop and currently calls `writeGate` per item;
`openAction`/`recordVerdict`/`recordFinish` own action-history transitions.
`authorize` uses the existing audit lifecycle via its private row inserter so a
kill denial can still be recorded as a terminal policy event. Existing v4
budgets/usage/grants tables are unexercised by earlier native APIs; no migration.

`EffectRequest` carries a required `context`, tool, 1–100 targets, target type
(path/command/domain/opaque), absolute deadline and optional parent deadline,
root-or-grant authority, tier, action class and trusted production/data-egress
flags. These are host classifications, not model claims or authentication.
`RelayPolicy` extends ACL config with deadline/parent deadline/authority;
`relayBatch(db, context, policy, adapter, limit?)` is the exact new signature.
The fixed synthetic adapter identity still cannot name a production target.

`setBudgetLimit` explicitly configures a run/kind (`null` means meter-only);
missing tool-call/draw configuration is an error, never a permissive default.
`getBudget` reads counter+usage in one short snapshot and checks agreement.
`drawBudget` atomically reserves without recording denied spend; `recordUsage`
always records actual spend, including after kill/overage. Once present, token/
minor-unit caps at or above the limit block subsequent effect admission. Cost
budgets are optional until explicitly configured; no cost measurement or pricing
is inferred from a synthetic call. `threads` draws are cumulative reservations,
not a live-thread count. `drawRetry` requires safe transient classification and
configured call/retry rows: capacity=max(10,floor(total calls/5)), consumed draws
expire after 60 seconds. Static explicit retry caps also apply.

Policy decisions have their own UUID audit action, separate from effect history.
A completed `policy:<target-digest>` action means the decision was recorded,
never that the effect executed. Every synthetic allow is logged (including reads)
to support recorded novelty. Only prior allowed decisions remove novelty; an ask
cannot silently downgrade itself on retry. Pending asks need separate human
disposition and do not create reusable approval tokens. Network egress has an
unoverridable ask/high-risk floor. Risk weights/thresholds are fixed R-20 defaults
in this slice; session decay/calibration and CLI configuration are later work.

### 4. Test Plan & Coverage Matrix

- Unit/policy table: exact/wildcard anchored matching; global/run/thread
  specificity; deny-wins; defaults ask/deny; compound shell allow suppression;
  `..`/absolute escape and secret-adjacent denial; default policy.
- Risk table: tier, outside/secrets/prod/egress/fan-out/novelty/prior-deny/
  irreversibility terms; 0–100 cap; escalate-40/block-75 decisions.
- `authorize`: allow, ask, deny, kill, expired/inherited deadline, missing/
  expired/mismatched grant, valid narrowing grant, invalid/expired lease, budget
  cap, meter-only, audit sequence and no raw target in evidence.
- Budgets/grants: limit upsert/read, atomic draw, over-cap denial, post-spend
  usage recording, retry bucket capacity/expiry, grant creation audit, malformed
  input and rollback.
- Relay: explicit policy required; allow dispatches once; deny/ask/budget breach
  prevents adapter call; per-item recomputation; kill mid-batch; existing
  outbox replay/cursor/unknown contracts retained.
- Process: two real subprocesses race one capped draw against a file DB; exactly
  one succeeds, usage/counter agree, no overdraw; failure output sanitized.
- Regression: T-02 writeGate still kill→lease; T-05 kill/reset/CLI status
  unchanged; outbox tests updated only for the explicit policy argument.

SQL is used only in fixtures/history assertions; behavior goes through public
APIs. Required coverage must not fall below the 100% functions/95.78% lines
baseline; focused policy/outbox/kill tests must pass repeatedly.

### 5. Security, Observability & Edge Cases

- Mechanical path invariant: normalize workspace-relative paths; deny `..` or
  absolute escape before policy; deny `.env`/key/DB-like secrets; symlink
  physical resolution remains supervisor/adapter-owned and is documented.
- Commands: exact/wildcard target patterns; any shell control operator removes
  allow eligibility, so `git *` cannot authorize `git status && rm`.
- Grants are scoped run/thread/tool/pattern, expire, never widen policy, and are
  minted with an audit row. Direct host SQL remains trusted; API inserts only.
- Deadlines are absolute and child ≤ parent; expired requests deny. Lease checks
  use the existing owner/epoch/run/expiry rules. Kill remains first and human-
  attributed; no automatic budget kill.
- Every ask/deny writes request+verdict audit rows; synthetic allows write
  decision completion too. Evidence carries score/breakdown/reason, never raw
  targets or secrets. Budget crossings write `budget-breach` audit actions
  with kind/counter evidence.
- Fail closed on malformed context/config, absent cap row (meter-only only when
  explicitly unset), malformed stored counters/grants, duplicate grants, invalid
  budget arithmetic and adapter outcomes. No fallback allow, provider login,
  network call or real effect.

### 6. Blast Radius & Rollback Plan

Additive API and one explicit relay signature change (`policy` required before
`adapter` and `limit`). Existing callers/tests must pass policy; no default permissive policy
is injected. No schema or migration change; budgets/usage/grants are existing v4
tables. Synthetic tests use throwaway file/`:memory:` DBs and `/tmp/opencode`;
no repo DB, credentials, provider state or production path. Rollback is reverting
the T-06 source/test/export/docs diff; v4 data remains compatible and idle.
Residual risk: trusted host SQL/clock/context/evidence, lexical-only symlink
handling, in-flight actions after kill, unresolved ask rows blocking reset until
resolved, cumulative `threads` draw (live release deferred), and no production
containment/identity/restore qualification.

### 7. Definition of Done (DoD)

Run in order and record exact results:

```bash
bun run lint
bun run check
bun test --coverage
bun test tests/policy-corpus.test.ts tests/outbox.test.ts tests/write-gate.test.ts tests/kill.test.ts
bun audit
```

Also run the fixed-artifact `ishan-reviewer` on the final candidate, persist the
report under `research/reviews/`, run trusted Gitleaks scans on task files, the
SPEC document validator, `git diff --check` and a protected-file review. Required
checks must pass; unavailable checks block. Human disposition remains separate.
No commit/push is implied by this contract; commit only on explicit instruction.

Execution evidence (2026-10-24):

- Initial public acceptance red: `bun test tests/policy-corpus.test.ts` exit1,
  six failures because the new public APIs were absent (not an import failure).
  The inherited draft pure evaluator existed before acceptance tests; no claim
  that those draft lines were written test-first. New gate/budget behavior was
  added after the public acceptance red.
- Focused regression reds reproduced novelty ask→allow, stale pre-lock clock,
  split-snapshot budget status, over-cap continued admission, relay lease before
  deadline, wildcard compound shell/secret near-misses, grant binding corruption
  and retry timestamp-zero exhaustion. Each now passes via the public seams.
- Final ordered checks: `bun run lint` exit0 (20 files), `bun run check` exit0,
  `bun test --coverage` exit0 (108 tests/1895 assertions; functions100%,
  lines97.06%; store99.78%, policy98.00%, framework87.50%, index100%). Aggregate
  lines exceed the95.78% baseline and functions remain100%; store's99.85%
  baseline versus99.78% now reflects added guards, not removed safety tests.
  Fixture coverage is reported separately by Bun and included in its aggregate.
- Exact declared focused command passes three consecutive runs:78 tests/
  1618 assertions each. Includes real process draw contention, deadline lock
  wait, concurrent snapshot status and prior crash/recovery regressions.
- `bun audit` exit0:14 packages, no advisories; not a full security/license
  assessment. Ten scoped task files pass verified Gitleaks8.30.1 scans (exit0,
  no findings); the document validator passes277 links/seven active sections/
  unique ADR IDs/casing/whitespace. Schema/migration source and protected
  dependency/config/CLI/framework files match `aa4872b`; `git diff --check`
  exits0. Advisory persistence and final report scanning remain closeout checks,
  not implied by passing application tests.
- A strict-typecheck failure from an overly broad subprocess test handle and a
  recursive fault-trigger fixture were corrected in tests. Gates restarted
  from lint; earlier failed runs are not relabelled as passing evidence.
- Initial fixed-artifact advisory `T06-20261024-01-AI-02` requests R-001
  (literal-star wildcard deny bypass), R-002 (SQLite sidecars not classified as
  DB secrets) and R-003 (call-cap check follows lease). Reports preserved under
  `research/reviews/2026-10-24-p1-t06-initial.md` and the separate access-only
  record. Remediation requires public failing regressions, ordered gates and a
  new fixed candidate/re-review; existing passing gates do not waive findings.
- Corrected candidate: `bun test tests/policy-corpus.test.ts -t 'R-00'` first
  failed four intended regressions; a separate R-001 public admission red
  returned allow under a wildcard deny. Shared matcher now treats `*` before
  literal equality; DB classifier denies SQLite `-wal`/`-shm`/`-journal`
  companions; shared budget-state precheck runs before lease without consuming
  usage, while the atomic draw remains after lease. All four regressions now
  pass (40 assertions). No waiver or scope change.
- Corrected ordered gates exit0: lint20 files; strict check;112 tests/1935
  assertions,100% functions/97.04% lines (store99.68%, policy98.00%); declared
  focused82 tests/1658 assertions pass three consecutive runs; audit14 packages/
  no advisories. Baseline100% functions/95.78% lines remains exceeded overall;
  new defensive rejection branches are reported uncovered, not omitted.
- Workspace review copies interfere with repository-wide formatter discovery.
  A lint attempt failed on copied manifest indentation; owned copy was removed
  only after byte-matching its preserved archive, then gates restarted. No lint
  exclusion/config change, source rewrite or skipped safety test was used.
- [Corrected T-06 advisory](research/reviews/2026-10-24-p1-t06.md), review
  `T06-20261024-02-AI-01`, marks R-001–R-003 resolved, no new/open confirmed
  finding, READY FOR HUMAN REVIEW. Base `aa4872b5acbcd92b93ef1c62c13a774d4f0915d9`
  plus immutable overlay `T06-20261024-02`, manifest SHA256
  `546f9f058458c648bd40190279a2eb98a8ba3c56a48e71e0c358e924ff8916df`;
  pre-approval report SHA256
  `40ad3bbcafd10677e257234b37103327df796606e6bd643d10e202e12367aad1`.
  Reviewed source/test/fixture hashes match current files; read-only workspace
  copy removed after byte-match to preserved temporary archive. Initial
  substantive report remains unchanged. Human disposition/commit/push and
  any later-slice/provider/production authority remain pending, not inferred.
- Final post-persistence checks: declared ordered gates pass again (112 tests/
  1935 assertions; focused82/1658; audit clean). All13 task files, including
  three review records, pass verified Gitleaks8.30.1 scans; document validator
  passes279 local links/seven active sections/unique ADRs/casing/whitespace.
  Report/source/test/fixture hashes match the corrected artifact; no review
  copies remain in the task diff. Schema/protected-file and `git diff --check`
  comparisons pass. These are parent-executed hygiene/correctness checks, not
  independent human sign-off or production qualification. No commit/push or
  T-07 advancement performed; await Ishan disposition and owner instruction.
- **Approval record (2026-10-24):** owner stated “Approved by Ishan, commit”
  after the corrected T-06 handoff. Approval applies to overlay
  `T06-20261024-02` and its recorded manifest; R-001–R-003 remain resolved.
  This is owner-relayed approval, not a direct signature or independently
  verified identity. Fresh pre-commit lint/strict check,112 tests/1935 assertions
  (100% functions/97.04% lines), focused82/1658 and dependency audit pass;
  reviewed source/test/fixture hashes remain unchanged. Appended report approval
  and governance records are the only post-review disposition changes.
  Approval-appended report SHA256:
  `5bdc73fa0da1dba40c2e5e77a9800b8f43f16d4de52daff31637a06612ff7e71`.
  Commit authorized for T-06 only; no T-07 continuation, push, G1 closure,
  production/provider use or real effects.
- Approval-closeout checks:13 verified Gitleaks scans pass, including the
  appended approval records;279-link document/structure validator and protected
  files/whitespace checks pass. Pre-approval advisory bytes are unchanged;
  only the attributed approval appendix was added to the final report.
- **Owner continuation (2026-10-24):** T-06 committed as `9f3241a`; owner
  subsequently requested “push and continue”. Push of `feat/p1-policy` to
  configured `origin` failed (exit128): `Permission denied (publickey)`;
  the SSH askpass executable was also unavailable. No successful publication
  is claimed. Remote/credentials were not changed or inspected. Next owner:
  repository owner restores authorized SSH access before a push retry.
  Local T-07 discovery began on clean `feat/p1-cli-conformance` from `9f3241a`;
  public/security seams require confirmation before its active contract and
  application/test changes. No provider/real effect or G1 closure authorized.
- T-07 discovery: current init/re-init both exit0, missing-DB status creates
  a database, and check-framework exits0 despite the configured framework
  sibling being at4.0.0 rather than pinned2.1.0. All reproduction state was
  throwaway. Pinned Git-object sources, not sibling working files, define the
  expected skill-lock/hash contract; no sibling edits, install or re-pin.
  Fresh baseline lint/strict check/112-test coverage and dependency audit pass
  (1935 assertions;100% functions/97.04% lines;14 packages/no advisories).

## T-05 completed execution record (historical)

- **Work package:** P1 / T-05 synthetic kill engage/reset, started 2026-10-24.
- **Authority:** owner requested “commit and continue”; confirmed scoped v4
  binding/history migration, guarded synthetic reset and public test seams.
- **Baseline/branch:** clean `08292d9`, `feat/p1-kill-switch`; T-02/T-04 approved
  as relayed by owner. No push/production/provider/next-slice authority.
- **Status:** implementation, ordered code gates and fixed-artifact re-review
  verified; T-05 approved by Ishan as relayed by the owner and committed in
  `f955622`. T-06 contract/discovery authorized by “commit and continue”.
  G0 closed, G1 open.

### 1. Phase Objective & Scope

Atomic global/per-run admission stop: revoke scoped leases, latch kill, deny only
undispatched native approvals/actions, cancel linked undispatched intents and halt
relay through its existing live gate. Keep admitted effects unresolved/observable.
Separate fresh-plan synthetic reset, never automatic re-grants/resurrection.
Add kill state to CLI status, but no CLI engage/reset command (T-07). Production
identity/transport, execution cleanup, providers, full policy and G1 closure remain
unqualified. This is trusted-host synthetic control, not runtime containment.

### 2. Environment & Upstream State

Fresh clean baseline: lint exit0 (16 files), strict check exit0, full coverage
exit0 (60 tests/555 assertions; functions100%, lines95.76%, store99.78%, framework
87.50%, index100%), audit exit0 (14 packages/no advisories). Bun1.4.4/SQLite3.53.4;
no runtime/dependency upgrade. Reuse verified synchronous immediate/savepoint and
WAL/FULL behavior; never await under a DB writer lock. R-17 is design context,
not proof of implemented containment. Gitleaks8.30.1 remains temporary, pinned
archive digest/executable must be verified before scans.
Installed Bun transaction declarations and official `bun-v1.4.4/src/js/bun/sqlite.ts`
controller/wrapper source rechecked against the unchanged runtime; fresh
`SELECT sqlite_version()` confirms3.53.4. Default read snapshots, immediate writers
and rollback/savepoint behavior are exercised by the current corpus, not assumed
from current upstream main.

### 3. Architecture & File Manifest

| File | Responsibility |
| --- | --- |
| `src/store.ts` | Exact v4 migration, persisted lease run binding, immutable control triples/denials, engage/status/reset plan/reset, audit/outbox cancellation integration |
| `src/index.ts` | Export kill types/seams, retain existing normal APIs |
| `src/cli.ts` | Show global/run kill state in status JSON; no critical operator command |
| `tests/kill.test.ts` | Owner-confirmed control/gate/lease/audit/outbox/status and process seams |
| `tests/fixtures/schema-v3.sql` | Independent additive v3 DDL snapshot layered over known-v2 fixture |
| `tests/schema-v2.test.ts`, `tests/write-gate.test.ts`, `tests/outbox.test.ts` | Advance current version; explicit column fixtures/run identities, preserve substantive assertions |
| `SPEC.md`, `ROADMAP.md`, `decisions.md` | Scoped authority/contract/evidence |
| `research/reviews/2026-10-24-p1-t05.md` | Fixed-artifact advisory, human disposition separate |

Callers traced: isKilled serves writeGate/acquisition; no engage/reset exists.
leases omit persisted run; audit forbids second verdict; outbox lacks cancelled
projection. Address those owners once rather than inventing identities, revoking
unrelated runs or treating admitted work as not-executed. Existing v2/v3 DDL,
facts and immutable guards preserved; v4 is additive and versioned atomically.

**Exact interface/invariants:**
- `scope` is exactly global or run:<validated runId>; no thread/prefix matching.
  Kill operations require explicit `synthetic:true`, human: actor, bounded reason
  and evidenceRef. Trusted host must establish actual human authority; syntax and
  fixture flag do not authenticate a human or qualify production operations.
- v4 adds nullable leases.run_id, nullable kills.event_id, immutable kill_events
  and kill_denials. Unknown legacy lease-run/latch identities stay NULL; don't
  fabricate authority. Native acquisition binds run; live same-owner renewal
  must match run. Unknown/cross-run bindings cannot authorize/renew native writes;
  trusted cleanup or expiry then fresh acquisition increments epoch normally.
- Kill events are a dedicated critical control audit: three immutable rows per
  operation (requested → allowed → completed), one operation UUID, matching scope/
  actor/reason/evidence, ordered IDs. Completed means its whole local transaction
  committed, not process containment. Global controls use explicit global scope,
  never fabricated run/thread identities. Legacy latch adoption preserves prior
  latch values in immutable command evidence before establishing native history.
- `engageKill(db,{scope,actor,reason,evidenceRef,synthetic:true})` requires no caller
  transaction and executes one immediate transaction. Idempotent while the native
  latch remains active; repeated engage returns original latch, not changed reason.
  A legacy flag may be re-engaged to establish audited native state, never silently
  reset. Validate scoped histories before committing; any error rolls back the
  complete local operation and must not be reported as successful kill.
- Revoke all scoped bound lease rows (global includes unknown legacy rows): expire
  to0, increment healthy safe epoch. Invalid/exhausted epochs remain ungrantable,
  expired, and reported; never overflow/repair them into valid authority. Run kill
  does not modify unrelated bound leases; unknown run leases already cannot admit.
- Freeze pending/escalated/allowed unresolved native actions only when NO outbox
  dispatch attempt was EVER admitted. Append denied/not-executed with kill actor
  and immutable kill-event evidence. Only private kill-denial path permits this
  allowed→denied exception; ordinary recordVerdict still rejects duplicate verdicts.
  Readers verify the immutable kill link and scope; resetting a latch does not
  invalidate historical proof. Any admitted attempt, even later not-applied,
  remains excluded from this automatic non-execution inference.
- Outbox derives cancelled only from a verified linked kill denial and zero
  attempts; malformed contradictions fail closed. Intent/events stay immutable.
  Cancelled intents remain queryable but not unresolved relay work; resetting
  never resurrects them. New native requests/allow/escalation during kill reject;
  finish and reconciliation remain recordable for already admitted facts.
- `getKillStatus(db,runId?)` reports global/run latch and blocked flag; validates
  native control triple/reference, distinguishes legacy flag without audit. Gate
  continues presence-based fail-closed denial, even malformed descriptive data.
  Both scope reads share one short synchronous SQLite snapshot, never mixed states.
  CLI status includes kill state before transition fields, including no-transition
  response. Host CLI is not a replacement for T-07 trusted critical controls.
- `prepareKillReset(db,{scope})` requires active native latch; returns exact
  triage snapshot/digest: in-scope native action heads, all outbox intents/attempts
  (including unknown attempts behind an applied intent), leases, relevant latch/
  control state. Identify cancelled undispatched work separately from unresolved
  admitted effects. Block reset on non-terminal native actions or unresolved
  admitted attempts. Unknown legacy claims remain visible as unattributed history,
  never invented dispatch proof. No exposure of raw secrets or credential stores.
- `resetKill(db,{scope,actor,reason,evidenceRef,cleanupEvidenceRef,snapshotHash,
  synthetic:true})` refuses caller transactions, non-human syntax, missing evidence,
  stale plan, unresolved native work or legacy/unbound latch. In one immediate
  transaction recompute exact plan, record a separate critical control triple and
  clear ONLY that latch. Cleanup/refreshed verification evidence is trusted host
  attestation for disposable fixtures, not independently proven containment.
  Concurrent observations/changes invalidate old plans; no network verification
  under lock. Fresh preparation after reconciliation required.
- Reset never restores epochs, leases, approvals or intents. Another active kill
  scope still blocks. Lease acquisition/cleanup and late facts remain their explicit
  host-bookkeeping exceptions. Full operator identity, real cleanup and production
  reset qualification stay later gates, not replaced by a Boolean or actor string.

### 4. Test Plan & Coverage Matrix

Confirmed engageKill/prepareKillReset/resetKill/getKillStatus plus gate, lease,
audit/outbox APIs and CLI status. SQL only migration/malformed/kill fixtures and
history assertions; actual processes for restart/contention, no private mocks.

| Scenario | Required proof |
| --- | --- |
| Migration/binding | Known v3 preserved, NULL legacy run stays unknown, current v4 registry/guards exact and atomic |
| Scoped kill | Global/run latch + epoch expiry + undispatched denial/cancel commit together; unrelated run unaffected |
| In-flight honesty | Kill between batch items blocks later dispatch; late results preserved, admitted actions never denied/not-executed |
| History | Immutable critical triples/denial links, duplicate ordinary verdict still rejected, historical links survive reset |
| Admission | Kill denies new requests/allowances/renewal/writes; scoped live run binding enforced; cleanup/late evidence available |
| Reset | Fresh snapshot and host human evidence required; stale/unresolved/legacy plans reject; no re-grants/resurrection |
| Failure/recovery | Throw/lock/corruption leaves atomic state, reopen retains latch and revoked epochs, competing engage/reset serialize |
| CLI/compatibility | Status shows kill even without transitions; old data/guards preserved, fixture adaptations explicit |

Test-first vertical slices, owned disposable state under `/tmp/opencode`; no real
effects/provider calls or invented human/environment verification.

### 5. Security, Observability & Edge Cases

Parameterized SQL, bounded runtime context/evidence, no raw input/row/error dumps.
Only trusted host calls critical functions; executable agents/production channels
remain disabled. Kill is local admission closure, not rollback or proof a process
stopped. Invalid storage/history can fail the whole operation: report explicit
failure/escalate rather than claim partial success. Exhausted/invalid leases are
expired but not repaired/re-granted. No silent reset, trigger bypass, audit deletion,
fabricated legacy identities or universal cleanup/latency guarantee.

### 6. Blast Radius & Rollback Plan

Additive v4: old binaries refuse; migration preserves existing rows/DDL. New binding
invalidates unknown legacy native-write authority intentionally; operator must
release/expire and reacquire. Kill-specific cancellation is terminal; use new
action/intent after reset, never rewrite history. Rollback only via verified backup
restore to separate disposable state with post-migration facts retained for triage;
no downgrade/delete path. No production migration/backup/restore authorized.

### 7. Definition of Done (DoD)

`bun run lint` → `bun run check` → `bun test --coverage` →
`bun test tests/kill.test.ts` → `bun audit` → verified task-file Gitleaks scans,
all exit0. Compare fresh 60-test/95.76% baseline and per-file functions/lines;
preserve all substantive regressions, no skipped/suppressed coverage. Historical
document-validator heredoc, `git diff --check`, protected package/lock/config/pins/
.github/.opencode/prior-review comparisons pass. Review exact fixed candidate with
ishan-reviewer, persist evidence/report, human approval separate. Leave T-05
uncommitted unless requested; no push/live effects/providers/G1 closure/next slice.

**Execution evidence (2026-10-24, Bun1.4.4 / SQLite3.53.4):**
- Observed intended reds before implementation: intact v3 remained3; cross-run
  writer accepted same lease; missing engage/status and prepare/reset exports;
  kill left undispatched approvals pending; CLI omitted kill state. Each seam
  implemented after its acceptance failure, not fixtures/import failures.
- Additional public red: orphan outbox observation did not invalidate historical
  kill non-execution proof. Any outbox event now refutes automatic non-execution,
  including malformed orphan evidence; shared action-history validation owns this
  proof and outbox cancellation reuses it instead of duplicating impossible guards.
- Status stress at public getKillStatus found210 false clears while an atomic
  legacy scope-switch fixture always retained one kill. One short read transaction
  fixes mixed global/run snapshots; the regression runs1000 fixture flips/100000
  reads, with no false clears. An earlier larger native-control stress probe hit
  the default5s fixture timeout; minimized to this bounded direct status fixture,
  removed its owned leftover state, and did not raise timeouts or skip safety tests.
- Crash/reset process fixture initially hit SQLITE_BUSY_RECOVERY during concurrent
  connection setup, before reset. Captured cause, staged participant opens before
  the readiness barrier, then raced real reset calls; no retry loop or new runtime
  assumption added to application code. Ordinary SQLite busy remains caller-owned.
- Final `bun run lint`: exit0 (17 files); `bun run check`: exit0;
  `bun test --coverage`: exit0,82 tests/697 assertions,100% functions,95.78% lines
  (baseline95.76%); store99.85% (99.78%), framework87.50% and index100% unchanged.
  Prior60 tests retained; current-version/column fixtures explicitly updated forv4.
- `bun test tests/kill.test.ts`: exit0,22 tests/142 assertions; three consecutive
  focused runs pass. Covers v3 preservation, binding, global/run scope, immutable
  triples/denials, any-admission exclusion, late facts, cancellation, unresolved
  attempts behind applied intents, stale reset digest, no re-grants/resurrection,
  corrupt history, SQL fault rollback, CLI status, abrupt exit and competing resets.
- `bun audit`: exit0,14 packages/no advisories; no install/upgrade/auto-fix.
- Verified Gitleaks8.30.1 archive digest
  `551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb`
  and executable bytes before task-file scans. Exact command pattern:
  `env -i PATH=/usr/bin:/bin <verified-gitleaks> dir <file> --no-banner --redact=100 --ignore-gitleaks-allow --gitleaks-ignore-path /tmp/opencode/loom-t01-no-ignore`.
  Task-file scans clean; final review/governance edits require rescan.
- Document-validator/protected-file/whitespace checks pass. No real operator
  authentication, execution-domain containment/cleanup, provider, production
  restore, timeout/power-loss guarantee, full policy or G1 closure claimed.
- Additional revocation reds: a NULL-key legacy lease was skipped by per-key
  equality UPDATE, and an ignored UPDATE still reported success. One scope-wide
  parameterized UPDATE now handles NULL keys without guessing identities; verify
  matched row count or roll back the complete control operation. Final ordered
  gates restarted and pass: lint17 files, strict check,84 tests/702 assertions,
  100% functions/95.78% overall lines/store99.85%; focused24 tests/147 assertions
  pass three consecutive runs; audit14 packages/no advisories. Earlier82-test
  evidence is historical, not substituted for this corrected-candidate proof.
- Initial [T-05 advisory](research/reviews/2026-10-24-p1-t05-initial.md) requested
  R-001: ignored kill-denial link INSERT could commit incomplete history. Its
  adjacent question about ignored legacy-latch adoption was also reproduced.
  Exact red command `bun test tests/kill.test.ts -t "ignored kill-denial|ignored legacy latch"`
  produced2 false-success failures. Both writes now require exactly one changed
  row; engagement also verifies the persisted latch points to its own completed
  control event. Public regressions assert complete rollback of lease/action/
  intent/latch/control history, including dropped-reference fault after upsert.
- Corrected ordered gates pass: lint17 files, strict check,86 tests/719 assertions,
  100% functions/95.78% lines/store99.85%; focused26 tests/164 assertions pass
  three consecutive runs; audit14 packages/no advisories. Original84-test
  advisory snapshot preserved.
- [Corrected T-05 re-review](research/reviews/2026-10-24-p1-t05.md) (report
  SHA-256 `69921687f9c33340b389b0a56178e281592bb7df81f4618c5f8ad04c6263690d`)
  marks R-001 and the adjacent legacy-latch question resolved, with no open
  confirmed finding. Reviewed source/test/fixture hashes matched current files;
  the uncommitted candidate snapshot was removed after its archive matched.
  Report persistence changed only one Markdown hard-break trailing space; the
  appended approval record changes only disposition/authority text.
- **Approval record (2026-10-24):** owner stated “approved by Ishan, commit and
  continue” after the candidate handoff. T-05 implementation/re-review committed
  as `f955622bf1c277bd914b1e738a28a5475164cb9d`; this is owner-relayed approval,
  not a direct signature or independent identity verification. It closes T-05
  only, not G1. The same instruction authorizes T-06 contract/discovery and
  synthetic implementation, subject to confirmed public/security seams. No push,
  production/provider use or real effects authorized.
- T-05 closeout checks: all13 task-file scans with the verified Gitleaks binary
  exit0/clean; historical document validator passes (277 links, seven active
  sections, unique ADRs/casing/whitespace); `git diff --check` and protected-file
  comparison exit0. These establish documentation hygiene only, not production
  identity, containment, restore or provider qualification.

## T-04 completed execution record (historical)

The approved T-04 implementation below is `d0a02dd`, approval closeout `08292d9`;
current T-05 contract above governs the additive kill/binding/cancellation changes.

- **Work package:** P1 / T-04 synthetic outbox, started 2026-10-24.
- **Authority:** “commit and continue”; owner confirmed synthetic v3 migration,
  immutable intent binding, conservative replay and public test seams.
- **Baseline/branch:** clean `39cb915`, `feat/p1-outbox`. T-02 was pending at
  slice start; owner subsequently relayed Ishan's approval, recorded below.
- **Status:** implementation and ordered code gates verified; fixed-artifact AI
  re-review has no open confirmed findings. T-04 approved by Ishan as relayed by
  the owner after commit `d0a02dd`; T-02 also approved through the owner. G0 closed,
  G1 open.
  No live effects/providers.

### 1. Phase Objective & Scope

Durably bind business progress to synthetic effect intent, admit each dispatch
through the live T-02 gate and preserve uncertain outcomes across restart. Add
atomic schema v3 migration; preserve v2 ledger/audit/lease data and guards. Only
disposable fixture adapters/targets; no CLI dispatch, production integration,
provider/network calls, complete policy, kill actuation or later slice. Audit
outcomes and outbox observations remain facts, never proof of task completion.

### 2. Environment & Upstream State

Fresh pre-commit baseline on 2026-10-24: lint 15 files, strict check, 45-test full
coverage (421 assertions), focused gate 15 tests/144 assertions and dependency
audit 14 packages all exit 0. Functions 100%, overall lines 95.71%, store 99.63%,
framework 87.50%, index 100%. Bun 1.4.4/SQLite 3.53.4 unchanged. Installed and
official Bun 1.4.4 immediate/savepoint behavior revalidated in T-02; SQLite cannot
atomically cancel an external effect. R-06/R-17 are design context, not new proof.
No install/upgrade. Trusted temporary Gitleaks remains available; verify before use.

### 3. Architecture & File Manifest

| File | Responsibility |
| --- | --- |
| `src/store.ts` | Exact v2/v3 recognition and atomic migration, immutable intent/event persistence, queries, relay/reconciliation |
| `src/index.ts` | Export new outbox types/functions, preserve gated APIs |
| `tests/outbox.test.ts` | Confirmed public seams, independent fixture targets, recovery/contention and state regressions |
| `tests/fixtures/schema-v2.sql` | Independent known-v2 DDL snapshot for migration regression |
| `tests/schema-v2.test.ts` | Retain original migration/guard checks while advancing expected current version to 3 |
| `SPEC.md`, `ROADMAP.md`, `decisions.md` | Contract, migration/replay decisions and evidence |
| `research/reviews/2026-10-24-p1-t04.md` | Fixed-artifact AI advisory; Ishan disposition separate |

Callers traced: no existing outbox caller/table. Gate and audit functions are
reused as-is; CLI stays without relay/effect commands. v2 schema DDL and previous
records stay intact; v3 adds outbox intents, append-only dispatch/observation events
and scoped monotonic cursor. No event-range retirement or guard bypass.

**Exact contract:**
- `enqueueOutbox(db,ctx,args)` requires an active caller transaction; caller uses
  the same immediate transaction as recordTransition. It rechecks gate and native
  action's allowed/pending state. No arbitrary business-write callback or implicit
  independent commit. Tests prove business/intent rollback together.
- Intent has canonical UUID intentId and native actionId, ctx run/thread/workspace,
  fixture-only kind/target identities, exact bounded JSON payload string and its
  SHA-256, and replay mode idempotent/reconcile. Exact bytes are binding, not a
  lossy JSON normalization. One intent per native action in a run. Same intent
  retries return the original row only if every bound field matches; otherwise
  reject. SQLite row ID orders records, never serves as a global target dedup key.
- Intent and event rows are immutable by triggers. Each dispatch admission mints
  a UUID attemptId and captures owner/epoch in the gate's transaction. Observation
  events refer to that original attempt; late applied/unknown facts remain
  attributable after kill or lease succession, without granting a stale write.
- `getOutbox(db,intentId)` returns validated intent, attempts and derived state;
  NULL only for genuine absence. `listUnresolvedOutbox(db,{runId,threadId?,workspace?})`
  returns pending/dispatched/unknown work in ID order. Malformed payload/hash,
  event/identity/history fails explicitly, never falls back to prior success.
- Projection: no attempts or all proven not-applied ⇒ pending; admission with no
  observation ⇒ dispatched; unknown observation ⇒ unknown; any proven applied
  attempt ⇒ applied and never dispatch again. Applied/not-applied observations
  for an attempt are terminal; unknown may be resolved with evidence. No callback
  exception is evidence of no effect.
- `relayBatch(db,ctx,adapter,limit=10)` refuses caller transactions (no async
  effect inside an outer DB lock), accepts integer limit 1–100, and reads a bounded
  ID-ordered snapshot of unresolved matching fixture work. Adapter explicitly
  identifies synthetic kind/target and replay mode. Scoped histories are validated
  linearly before the bounded dispatch selection; no indexed projection yet.
  No default production adapter,
  path/network resolver, dynamic module loading or CLI dispatcher.
- For EACH item, reacquire an immediate transaction, recheck gate, exact intent/
  action and current outcome, append dispatch attempt and advance scoped cursor;
  commit BEFORE invoking the adapter. No DB lock/long-lived reader across awaits.
  Cursor is a monotonic admitted high-water mark, NOT an applied cursor and NEVER
  excludes older unresolved work from recovery scans. No generic async transaction.
- Dispatch admission is the local linearization point. Kill committed before it
  denies; an admitted operation may reach/finish at the target after kill. Mark
  that uncertainty honestly; SQLite cannot close the external handoff gap. Check
  kill/epoch again for subsequent items, never relabel admitted work not-executed.
- Adapter receives exact stored intent bytes, hash, stable intentId dedup key and
  attemptId; result is applied/unknown plus bounded evidenceRef. Throwing or invalid
  result records unknown with safe synthetic evidence, without logging raw errors.
  Applied evidence is target observation, not independent workflow verification.
- Previously admitted idempotent work may retry only against a matching explicit
  deduplication contract; fixture target must persist stable-key/exact-payload
  deduplication independently from Loom. Concurrent admitted replays can call it
  more than once but may apply only once. No exactly-once guarantee for arbitrary
  targets or from the Loom marker alone.
- Non-idempotent admitted/unknown work is never automatically replayed. Trusted
  `reconcileOutbox(db,{intentId,attemptId,outcome,actor,evidenceRef})` records
  applied/not-applied/unknown observation. Explicit host human attribution and
  evidence required; syntax isn't authentication. A new attempt requires proof
  all previous attempts were not applied. Reconciliation is bookkeeping permitted
  after kill/expiry; it cannot dispatch, clear kill, grant a lease or erase history.
- Relay observations are tied to the admitted attempt, not a current lease; kill
  and expiry cannot suppress a late result. Do not auto-rewrite audit decisions or
  outcomes; the native action and outbox intent remain linked for operator triage.
- v3 migrates intact empty/legacy/v2 stores atomically through the recognized
  versions; migration registry is exactly [2,3] with timestamps. Unknown/drifted/
  partial/future layouts refuse before changes. Preserve existing fields, guards,
  durability read-back and NULL legacy identity. No down-migration/data deletion.

### 4. Test Plan & Coverage Matrix

Owner-confirmed enqueue/get/list/relay/reconcile, gate/audit/transition and initSchema
seams; SQL only migration snapshots, malformed/kill fixtures and history assertions.
Real fixture adapters, target state independent of Loom; no private mocks.

| Scenario | Required proof |
| --- | --- |
| Migration | Known v2 data/guards preserved, registry3 idempotent; unknown/partial/failed migrations unchanged |
| Atomic intent | Gate/action required, shared business rollback, exact duplicate vs rebound rejection |
| Projection | Immutable intent/events, validated payload/hash/history, ordered unresolved reads |
| Relay | Gate per item, no DB transaction while awaiting target, kill/epoch between items blocks later admission |
| Uncertainty | Target exception/malformed result stays unknown; late result after kill/succession attributed to original attempt |
| Replay | Crash between target and marker deduplicates at independent target; non-idempotent refuses until evidence-backed reconciliation |
| Recovery/contention | Cursor survives reopen without skipping old uncertainty; concurrent relays cannot double-apply fixture target |
| Compatibility | Existing gate/audit/CLI tests retained; schema expectations advanced, no dependency/runtime/authority enablement |

Test-first vertical slices, disposable owned state under `/tmp/opencode`, no real
secrets/customer data. Observe intended reds before application changes.

### 5. Security, Observability & Edge Cases

Trusted host caller/adapter, never runner-provided authority. Fixture-only identity
validation cannot sandbox malicious host callbacks; production qualification is
separate and no real adapter is supplied. Bound inputs, parameterize SQL, redact
errors/evidence, never dereference evidence. Audit lifecycle and outbox append-only
guards stay intact. No network waits in writer transactions, long-lived WAL reader,
blind retry, raw error dump or unknown-as-success inference. Deadline/grant/policy
remain required before production effects; no permissive placeholder implements them.

### 6. Blast Radius & Rollback Plan

New opt-in store exports and additive schema v3; old v2 binaries will refuse v3.
Rollback is reviewed code plus verified pre-migration backup restore to a separate
disposable DB, not DROP/DELETE/downgrade. Never erase post-migration intent or
effect observations to manufacture rollback. Tests use known-v2 SQL fixtures;
production migration, backup destination/restore qualification remain unauthorized.

### 7. Definition of Done (DoD)

`bun run lint` → `bun run check` → `bun test --coverage` →
`bun test tests/outbox.test.ts` → `bun audit` → verified trusted changed-file secret
scan, all exit 0. Compare fresh 45-test/95.71% baseline and per-file coverage;
preserve assertions, no skip/exclusion. Historical document-validator heredoc,
`git diff --check`, protected package/lock/config/pin/.github/.opencode and previous
review/gate/audit/smoke comparisons pass. Review fixed candidate with ishan-reviewer
and persist advisory, exact identity/proof/limits; Ishan disposition separate.
Leave T-04 uncommitted unless separately requested. No push, provider, real effect,
G1 closure or advancement beyond this slice.

**Execution evidence (2026-10-24, Bun 1.4.4 / SQLite 3.53.4):**
- Observed intended behavioral reds before implementation: intact v2 stayed at
  version2 instead of3; missing enqueueOutbox, relayBatch and reconcileOutbox.
  Each seam then implemented with its acceptance test; later adversarial/recovery
  tests exercise those paths rather than claiming additional behavioral reds.
- `bun run lint`: exit 0, 16 files; `bun run check`: exit 0.
- `bun test --coverage`: exit 0, 59 tests/551 assertions, 100% functions,
  95.76% lines (baseline 95.71%); store 99.78% (99.63%), framework unchanged
  87.50%, index unchanged 100%. Prior 45 tests retained; only schema-current
  expectations/registry corruption fixture advanced to v3. No exclusions/skips.
- `bun test tests/outbox.test.ts`: exit 0, 14 tests/130 assertions. Independent
  v2 SQL snapshot recognized; migration preserves facts/guards; competing writer
  leaves v2 intact and retry succeeds. Existing disk-full/unknown-layout migration
  regressions remain green. Caller rollback, exact intent binding, append-only
  guards, malformed history/output/cursor and invalid shape/adapter tests pass.
- Gate checked between batch items: kill or lease succession blocks next item,
  while late applied result stays bound to original owner/epoch/attempt. Cursor
  high-water never suppresses older unresolved work. Non-idempotent unknowns
  refuse replay until evidence-backed reconciliation; terminal conflicts reject.
- Separate target SQLite commits before child exits23 without a Loom marker;
  reopen sees dispatched uncertainty, replay uses stable key and exact payload
  with target-side dedup, applies once. Overlapping batches preserve both attempts
  and skip already-applied candidates. Two real non-idempotent relay processes
  synchronize on readiness pipes and admit one unconfirmed attempt/application.
  Process-only proof, not SIGKILL/power-loss/remote exactly-once certification.
- `bun audit`: exit 0, 14 packages/no advisories. No dependency install/upgrade.
- Trusted Gitleaks 8.30.1 archive SHA-256
  `551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb`
  and executable/archive match verified before task-file scans. Exact pattern:
  `env -i PATH=/usr/bin:/bin <verified-gitleaks> dir <file> --no-banner --redact=100 --ignore-gitleaks-allow --gitleaks-ignore-path /tmp/opencode/loom-t01-no-ignore`.
  No task-file leaks detected; final report/governance rescan after review required.
- Historical document-validator heredoc, protected-file comparison and
  `git diff --check` pass. No CLI effect command, real target/provider/login,
  production restore, complete policy/kill or G1 closure claimed.
- Initial [T-04 advisory](research/reviews/2026-10-24-p1-t04-initial.md) requested
  R-001: a malformed negative cursor could be overwritten by admission when
  pending work existed. Parent reproduced it with a failing public regression
  (relay resolved instead of rejecting), then validated the cursor inside every
  admission transaction before any event/cursor write. Pending-work and empty
  malformed-cursor cases both remain covered; callback count0, pending state and
  unchanged cursor asserted. New fixed-artifact re-review required.
- Corrected candidate ordered gates: lint exit0 (16 files), strict check exit0,
  full coverage exit0 (60 tests/555 assertions, 100% functions/95.76% lines,
  store99.78%, unchanged framework/index), focused exit0 (15 tests/134 assertions),
  audit exit0 (14 packages/no advisories). Temporary in-repo review copy initially
  caused Biome nested-root error; removed only that owned copy after confirming
  its archived manifest, then restarted the ordered gates. No lint config change.
- Corrected [T-04 re-review](research/reviews/2026-10-24-p1-t04.md) recommends
  READY FOR HUMAN REVIEW; R-001 resolved, no open confirmed findings. Baseline
  `39cb91549c7623601d76e43258684ab2027b7856` plus corrected overlay manifest
  `3f6bc846536f79e02064e155bfabadc0887d72d0ffa4915f2938a8024bee1d47`.
  Parent verified unchanged reviewed implementation/test/fixture hashes, removed
  only owned repository snapshot copies, and passed final ten-task-file trusted
  scans and document/protected/whitespace checks. Original review retained unchanged.
  T-02/T-04 human approval remains pending; no commit/push or next slice authorized.

**Commit authorization (2026-10-24):** owner requested “commit” after the corrected
T-04 handoff. Commit this reviewed implementation, fixture and both advisory
reports; do not infer Ishan's approval or permission to push/continue. Pre-commit
ordered checks passed again: lint (16 files), strict typecheck, 60-test coverage
(555 assertions, 100% functions/95.76% lines), focused 15 tests/134 assertions and
dependency audit (14 packages/no advisories). Reviewed source/test/fixture hashes
unchanged; final task-file secret scans and document/protected/whitespace checks
pass. T-02/T-04 human dispositions remain pending; G1 open, synthetic scope only.
The temporary review archives/scanner had been cleaned before this commit task;
full manifest re-verification was therefore unavailable. Source/test/fixture
hashes matched the persisted corrected report. Re-fetched Gitleaks 8.30.1 into
`/tmp/opencode/loom-gitleaks-8.30.1-pjjroa2f`, verified the same pinned archive
digest/executable, then repeated all ten task-file scans successfully. No project
dependency or scanner version changed; ephemeral archive loss is not hidden.

**Approval record (2026-10-24):** following the `d0a02dd` commit handoff, owner
stated “Approved by Ishan”. Attribute this to the corrected T-04 implementation
and re-review in `d0a02ddb4a8b5577d5e7629242e67adab2a5053c`; preserve initial
R-001 report and its resolved history. This is owner-relayed approval, not a direct
signature or independent identity verification. It does not retroactively approve
T-02, close G1, enable real effects/providers or authorize push/another slice.
Approval-record edits remain uncommitted pending instruction. Documentation-only
validation applies; no application behavior changed.
Approval-record checks: historical Python document-validator heredoc exit0
(270 links, seven active sections, unique ADRs/casing/whitespace); verified
Gitleaks 8.30.1 four-file scans exit0/no leaks; `git diff --check` and unchanged
application/tests/config/prior-report comparison exit0. Application tests/typecheck/
dependency audit N/A for this documentation-only approval record, not rerun.

**T-02 approval clarification (2026-10-24):** owner subsequently stated “T-02
also approved by Ishan”. Record approval of the T-02 implementation/advisory in
`39cb91549c7623601d76e43258684ab2027b7856`, preserving its original AI report.
This supersedes T-02 pending-status references above and in historical handoffs;
T-02 and T-04 are both approved as relayed by the owner, without independent
signature/identity verification. No commit, push, next slice, G1 closure or live
effect authority inferred. Approval-record edits remain uncommitted. Documentation
validator, five-file trusted scan and whitespace/protected-code checks pass;
application/typecheck/dependency gates N/A for these document-only changes.

**Owner continuation (2026-10-24):** owner requested “commit and continue” after
both approval records. Commit the T-02/T-04 owner-relayed approval documents, then
begin T-05 contract/discovery on a new feature branch; no push, G1 closure or real
effect/provider use. Document validator, trusted five-file scan and whitespace/
protected-code checks pass; no application/test changes in this approval commit.

## T-02 completed execution record (historical)

Historical T-02 implementation/authority below describes `39cb915`; its then-pending
human review is superseded by the approval record above. Current work is governed
by the active T-04 contract above until the T-05 work package is specified.

- **Work package:** P1 / T-02 write gate and fenced leases, started 2026-10-23.
- **Authority:** owner requested “continue” after approved T-03 commit `aa3287b`;
  confirmed required gate/CLI context, retained lease rows and public test seams.
- **Branch/baseline:** clean `feat/p1-write-gate` from `aa3287b`; no push/merge.
- **Status:** implementation and ordered code gates verified; fixed-candidate AI
  review has no confirmed findings, Ishan disposition pending. G0 closed, G1 open.

### 1. Phase Objective & Scope

Gate native ledger writes with live global/run kill and workspace owner/epoch/
expiry checks inside the same immediate transaction. Harden acquisition/renewal/
release against invalid state, contention and epoch reuse. Owner approved changing
normal transition/CLI write interfaces to require context; no compatibility bypass.
Audit lifecycle remains trusted-host bookkeeping, including post-kill outcome
reconciliation, not execution permission. No protected filesystem/network effect,
task-completion certification, live provider, retirement or later-slice enablement.
T-05 owns kill engage/reset/revocation; T-06 adds deadline/grant/policy between
kill and lease checks. Do not create permissive placeholder checks for them.

### 2. Environment & Upstream State

Fresh baseline: `bun run lint` exit 0 (14 files), `bun run check` exit 0,
`bun test --coverage` exit 0 (30 tests/277 assertions; functions 100%, lines
95.67%, store 99.52%, framework 87.50%, index 100%), `bun audit` exit 0
(14 packages/no advisories). Bun 1.4.4, SQLite 3.53.4; no install/upgrade.
Installed `node_modules/bun-types/sqlite.d.ts` transaction/inTransaction declarations
and official `bun-v1.4.4/src/js/bun/sqlite.ts` inspected: `.immediate()` starts
BEGIN IMMEDIATE, nested transactions use savepoints, synchronous callback returns
commit. Never put async/network work in these transactions. No Pi API change.

### 3. Architecture & File Manifest

| File | Responsibility |
| --- | --- |
| `src/store.ts` | WriteContext, live gate, gated native transition, scoped read, lease validation/retained expiry |
| `src/index.ts` | Normal gated exports/types; no migration-only writer export |
| `src/cli.ts` | Required record context, scoped status and safe write errors; no automatic acquisition |
| `tests/write-gate.test.ts` | Owner-confirmed gate/transition/lease/query/CLI seams, real process contention/recovery |
| `tests/schema-v2.test.ts`, `tests/smoke.test.ts` | Explicit migration-fixture helper and updated lease/CLI inputs; preserve assertions |
| `SPEC.md`, `ROADMAP.md`, `decisions.md` | Contract, decisions and fresh evidence |
| `research/reviews/2026-10-23-p1-t02.md` | Fixed-artifact advisory for Ishan; disposition separate |

Callers traced: CLI and existing schema/smoke tests call recordTransition; leases
have test-only callers. T-03 tests use audit exports, unchanged. DDL/schema version,
legacy rows, lock/config/runtime pins and approved review bodies stay unchanged.

**Interface and invariants:**
- `WriteContext={runId,threadId,workspace,owner,epoch,nowMs?}` is established by
  a trusted host supervisor/operator, never runner self-assertion. Run/thread/owner
  are nonempty trimmed/control-free whitespace-free keys (max 256); workspace is
  an exact trusted host identity (max 4096, trimmed/control-free, internal spaces
  allowed). Physical path alias resolution belongs to the supervisor; no invented
  canonicalization or proof of isolation. Epoch is a positive safe integer.
- Optional `nowMs` is a trusted fixture/host clock only; validate safe nonnegative
  integer in the JS Date range. Default clock sampled inside the transaction.
  CLI exposes no clock override. Wall-clock rollback and trusted caller misuse
  are not solved by TTL fencing; production clock discipline remains required.
- `writeGate(db,ctx)` throws safe value-free errors; requires active transaction,
  validates context then checks `kills` for `global` and `run:<runId>` BEFORE
  checking lease. Presence of either row denies regardless of its descriptive
  fields; no scope parser substring/prefix matching. Then require valid persisted
  lease identity/epoch/time, exact owner/epoch and expiresAt > now. No reusable
  authorization token and no success outside a transaction. This is T-02's
  kill/lease admission only, not complete policy/effect authorization.
- `recordTransition(db,t,ctx)` requires context, matching t.runId, known status,
  valid phase/resume/evidence, rejects unknown fields. Checks live gate and inserts
  `thread_id=ctx.threadId` in one synchronous `.immediate()` transaction. Returns
  native row with threadId. No hidden run/thread defaults or ungated overload.
  Phase state-machine semantics remain a later owning slice; a committed ledger
  fact is not independent task verification. Nested calls preserve outer rollback;
  a deferred outer snapshot may fail on upgrade, never bypass a failed gate.
- Existing legacy writer renamed `recordTransitionForMigration`, marked for
  trusted fixture/migration use only, exported from store but NOT package index or
  CLI. It preserves unattributed NULL thread data and old return shape. Direct
  host DB/module access remains trusted; this marking is not a sandbox.
- `getLastTransition(db,runId,threadId?)` preserves unscoped historical reads;
  optional validated thread restricts results without attributing legacy rows.
- `acquireWorkspaceLease` requires runId as well as workspace/owner/ttlMs, checks
  global/run kill before acquisition or renewal in `.immediate()`. This is a
  bootstrap exception to requiring an already-held lease, not an effect gate.
  Lease row stays workspace-wide, not run-owned; trusted context supplies run.
  Positive integer TTL and nonnegative time must fit Date/safe-integer range;
  malformed persisted lease or exhausted epoch refuses without modifying it.
  Busy errors propagate for bounded caller retry, never implicit success.
- Live same-owner renewal keeps epoch and never shortens expiry. Expired/released
  acquisition, even same owner, increments previous epoch. `releaseWorkspaceLease`
  accepts optional trusted nowMs, returns false for wrong/stale/expired/released
  lease and retains a row with expires_at=0 on valid release. Never delete epoch
  history. Release is safe cleanup, allowed after kill; no reacquisition on reset.
- All bookkeeping/bootstrap exceptions are explicit: schema/migration fixtures,
  lease acquisition/cleanup and audit records do not authorize effects. No claim
  that arbitrary host SQL is gated. Kill fixture INSERTs are tests only; no partial
  engage/reset API, no new tables or trigger exceptions.
- CLI `record` requires --run/--thread/--workspace/--owner/--epoch and existing
  --phase/--resume; no synthetic identity or auto-lease. It fails nonzero safely
  when missing/invalid/denied, writes no transition. `status --thread` scopes reads;
  init/check-framework behavior unchanged. CLI still runs only on trusted host.

### 4. Test Plan & Coverage Matrix

Confirmed seams: writeGate, gated recordTransition, acquire/releaseWorkspaceLease,
transition queries and CLI subprocesses. SQL only for kill/malformed fixtures and
unchanged-history assertions; no private mocks. Test-first vertical slices.

| Scenario | Required evidence |
| --- | --- |
| Gate/transition | Active transaction required; valid context writes attributed row; missing/unknown/mismatched context adds none |
| Ordering/scope | Global/run kill wins over missing/stale lease; unrelated run unaffected; no new ledger writes or renewal under kill |
| Lease fencing | Renewal keeps epoch; expiry/release/reacquire increments; stale/wrong/expired finalization and release fail |
| Validation | Invalid time/TTL/epoch/persisted rows fail without mutations; overflow refuses |
| Transaction/recovery | Outer rollback, busy writer, abrupt process exit, reopen preserve truthful state |
| Contention | Eight real processes compete for one workspace; exactly one effective owner/writer |
| CLI/compatibility | Missing gate flags fail, valid lease writes, scoped status; legacy migration fixture behavior and all T-03 assertions retained |

Fixtures own disposable directories under `/tmp/opencode`, with cleanup; no real
data, credentials, sleeps as synchronization or application coverage exclusions.

### 5. Security, Observability & Edge Cases

Parameterized SQL, bounded runtime validation and safe errors without input/row
dumps. Kill checked in the mutating transaction; release cannot erase fencing
history. Gate doesn't freeze arbitrary processes or atomically cancel remote
requests. No live credentials/cache/env inspection, provider calls, production
DBs or workspace writes. Existing audit records remain writable for reconciliation
even under kill, but grant no dispatch/approval authority. No generic async
transaction callback, policy placeholder or arbitrary effect runner introduced.

### 6. Blast Radius & Rollback Plan

Owner-approved breaking change to normal transition and CLI recording inputs;
update every caller/fixture, retaining legacy data and explicit migration seam.
Lease releases now retain expired records: expected readers must treat TTL, not
row presence, as ownership. Same v2 schema and audit contract; no data migration.
Rollback only authorized code, never delete retained epoch rows or historical
audit. Do not run old delete-release code against an active qualified system.
No production authority exists; G1 stays open pending T-04–T-07 and conformance.

### 7. Definition of Done (DoD)

`bun run lint` → `bun run check` → `bun test --coverage` →
`bun test tests/write-gate.test.ts` → `bun audit` → trusted verified Gitleaks scan
of exact changed files, all exit 0. Compare baseline above; retain all meaningful
regressions without coverage suppression. Run historical document-validator
heredoc, `git diff --check`, and protected-file comparison for package/lock/config,
runtime/framework pins, `.github`, `.opencode`, unchanged audit lifecycle tests and
all approved prior review records. Review fixed candidate with `ishan-reviewer`,
persist report and exact evidence; Ishan approval remains separate. Leave diff
uncommitted unless requested; no push, live use or later slice advancement.

**Execution evidence (2026-10-23, Bun 1.4.4 / SQLite 3.53.4):**
- Observed behavioral reds before fixes: release/reacquire reset epoch to 1;
  missing writeGate export; normal recordTransition ignored missing context;
  acquisition succeeded under kill; renewal shortened expiry; fractional TTL
  accepted; CLI ignored valid gate flags; explicit NULL clocks silently defaulted.
  Recovery/negative-state regressions then exercised the implemented paths.
- `bun run lint`: exit 0, 15 files; `bun run check`: exit 0.
- `bun test --coverage`: exit 0, 45 tests/421 assertions, 100% functions,
  95.71% overall lines (baseline 95.67%); store 99.63% (99.52%), framework
  unchanged 87.50%, index unchanged 100%. No tests removed or skipped; original
  30 retained, schema/smoke fixtures updated explicitly for approved interfaces.
- `bun test tests/write-gate.test.ts`: exit 0, 15 tests/144 assertions. Eight real
  contenders produce exactly one owner and ledger writer. Busy writer cannot
  finalize; stale deferred snapshot cannot write after competing kill commits.
  Outer rollback and abrupt process exit preserve committed facts and kill rows.
  These supersede R-10 prototype proof for in-repo gate/fencing behavior; historical
  external experiments remain evidence, not deleted or treated as application code.
- `bun audit`: exit 0, 14 packages/no advisories. No auto-fix or dependency upgrade.
- Trusted Gitleaks 8.30.1 archive digest
  `551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb`
  and executable/archive byte match verified. Exact scan pattern:
  `env -i PATH=/usr/bin:/bin <verified-gitleaks> dir <file> --no-banner --redact=100 --ignore-gitleaks-allow --gitleaks-ignore-path /tmp/opencode/loom-t01-no-ignore`.
  Task-file scans clean, final governance/report rescan required after review.
- Historical document-validator heredoc, protected-file comparison and
  `git diff --check` pass. No production clock/power-loss/restore, isolation,
  live provider, full kill actuation or complete policy qualification claimed.
- Fixed-artifact [T-02 advisory](research/reviews/2026-10-23-p1-t02.md): READY FOR
  HUMAN REVIEW, no confirmed findings. Baseline
  `aa3287bb61867d0e772595eb5bd830155279e13d` plus overlay manifest SHA-256
  `d6660a59fe85fd09f31abbfcc03eec9c6832a4662b237e7a090975a8c34ef704`.
  Parent confirmed unchanged reviewed source/test hashes, removed only its owned
  temporary repository snapshot, and completed final ten-file trusted secret scan,
  document/whitespace/protected-file checks. Original schema DDL and T-03 source
  suffix/tests remain unchanged. Report's pending closeout is historical; human
  disposition remains pending. No commit, push, live use or next slice authorized.

**Owner continuation (2026-10-24):** owner requested “commit and continue”. This
authorizes committing the verified T-02 implementation/report and beginning the
next planned T-04 work package, with its detailed contract before code. It does
not attest Ishan's T-02 approval: that disposition remains pending. Pre-commit
ordered gates repeated successfully with unchanged reviewed source/test hashes:
45 tests/421 assertions, 100% functions/95.71% lines, focused 15 tests/144
assertions, dependency audit clean; trusted task-file scans and document/protected
checks pass. No push, G1 closure, live provider or production effects authorized.

## T-03 completed execution record (historical)

The approved T-03 contract/evidence below describes `aa3287b`; the active T-02
specification above governs the authorized gated-write interface changes.

- **Work package:** P1 / T-03 native audit lifecycle, started 2026-10-23.
- **Authority:** owner requested “commit and continue”; confirmed lifecycle
  function test seams and keeping archival retirement/deletion disabled.
- **Baseline/branch:** clean `d8bb016` (approved T-01 plus consolidated record),
  `feat/p1-audit-lifecycle`, stacked locally; no Git merge/push performed.
- **Status:** T-03 implemented and ordered gates verified; artifact-specific AI
  review has no confirmed findings, approved by Ishan as relayed by the owner.
  Owner authorized committing T-03; G0 closed, G1 open. No push/next-slice authority.

### 1. Phase Objective & Scope

Add `openAction`, `recordVerdict`, `recordFinish`, `getAction`, `listOpenActions`
to the existing store/exports. Request → verdict → outcome are immutable inserts.
Reject invalid/rebound/duplicate/terminal transitions atomically; recover truthful
unresolved work. Preserve existing legacy helpers, CLI JSON and schema v2.
No authorization/effect dispatch/task-completion certification, kill/policy,
runner/provider/production integration, retirement path or subsequent slice.
No automatic commit/push. Owner-approved seams are these five public functions;
SQL is only for immutable-history checks and malformed-history fixtures. Native
file/subprocess/transaction fixtures, no private mocks.

### 2. Environment & Upstream State

Fresh ordered baseline: `bun run lint` exit 0 (13 files), `bun run check` exit 0,
`bun test --coverage` exit 0 (16 pass/115 assertions, 100% functions / 95.63%
lines; store 99.40%, framework 87.50%, index 100%), `bun audit` exit 0
(14 packages/no advisories). Bun 1.4.4 / SQLite 3.53.4 unchanged. Installed Bun
synchronous `transaction().immediate` and nested savepoints were checked in T-01.
Verified temporary Gitleaks 8.30.1 remains under `/tmp/opencode`; verify its
executable/archive before final scan. No dependency/runtime upgrade or raw env read.

### 3. Architecture & File Manifest

| File | Responsibility |
| --- | --- |
| `src/store.ts` | Native audit types, lifecycle validation/mutations and truthful recovery queries |
| `src/index.ts` | Re-export new functions/types; preserve old exports |
| `tests/audit-lifecycle.test.ts` | Confirmed public seams; identity/state/evidence, malformed history, atomicity/recovery |
| `SPEC.md`, `decisions.md`, `ROADMAP.md` | Contract, retention boundary, status and fresh verification |
| `research/reviews/2026-10-23-p1-t03.md` | Exact-artifact report for Ishan; human approval separate |

No native callers exist yet. `appendAudit` is an exported legacy claim writer,
used only in fixtures; CLI uses transition helpers. Do not invent caller identity
or migrate existing claims. T-01 DDL/signatures/guards/views/version stay unchanged.

**Exact interface/state contract:**
- `ActionKey={runId,threadId,actionId}`. Keys max 256 chars, trimmed/nonempty,
  no whitespace/control characters. actionId is client-generated canonical
  lowercase UUID (version 1–8, RFC variant), unique within run and immutably bound
  to thread. Cross-thread reuse conflicts; other runs remain isolated.
- `ActionAuditEntry` includes existing row fields plus required threadId,
  actionId, actor and tier. Decisions pending/allowed/denied/escalated/expired;
  outcomes pending/completed/failed/interrupted/timeout/not-executed. Actor is
  agent:/human:/system: plus nonempty identity (max 256), tier is standard/
  high-risk/critical. Syntax records attribution, NOT physical human proof or
  execution authority; future trusted supervisor/operator channels own that.
- `openAction(db,key+{action,actor,tier,evidenceRef?})`: one pending/pending
  request, action label max 256, trimmed/control-free; omitted evidence is NULL.
- `recordVerdict(db,key+{actor,decision,evidenceRef})`: allowed/denied/escalated/
  expired only from pending/pending or escalated/pending. Allowed/escalated stay
  pending; denied/expired become terminal not-executed. Escalation is unresolved,
  never terminal success. No duplicate allow, verdict after allow or terminal row.
- `recordFinish(db,key+{actor,outcome,evidenceRef})`: completed/failed/interrupted/
  timeout only from allowed/pending; preserve allowed. No duplicate finish or
  terminal reopening. An allowed row is not proof of dispatch; a missing finish,
  cancellation or timeout is not proof of no external effect.
- Key, action label and tier stay immutable; later actors identify event authors.
  Evidence is required for verdict/finish: max 4096, trimmed/control-free,
  nonempty `kind:locator`, kind cmd/file/session/url/trace/approval/archive. Never
  dereference evidence or infer content freshness/authorization from syntax.
  Completed is an audit outcome observation, not verified workflow completion.
- Mutations validate inputs and read/validate persisted native history + insert
  in `transaction().immediate`; exceptions add no rows. Nested calls use a trusted
  caller transaction/savepoint; outer rollback removes rows and no independent
  commit is claimed. No network I/O under a DB writer lock.
- Read all native histories in the requested run (any identity metadata filled),
  not just `latest_audit`; all-four-NULL legacy claims remain excluded. Malformed,
  incomplete, rebound or impossible history raises a safe error, never earlier
  success or an empty-open result. Validate histories before thread filtering.
- `getAction(db,key)` returns latest validated row or NULL for genuinely missing
  action, rejects wrong thread. `listOpenActions(db,{runId,threadId?})` returns
  latest pending outcomes (pending/allowed/escalated), ordered by ID. Initial
  full-run history validation is a stated cost; no schema/cache shortcut now.

### 4. Test Plan & Coverage Matrix

| Case | Required proof |
| --- | --- |
| Happy/deny/expire/escalate | Correct inserts, identity/evidence, terminal versus unresolved reads |
| Invalid/repeated transitions | No finish without allow, repeated verdict/finish, duplicate IDs, terminal reopening; no rows added |
| Identity/shape/evidence | Runtime validation, run isolation/thread binding, immutable label/tier; no hidden defaults |
| Malformed/hidden newest row | No fallback to earlier success or false empty-open query; explicit failure |
| Recovery/atomicity | File/subprocess reopen, concurrent writer and outer rollback retain truthful state |
| Compatibility/security | Existing tests/CLI/schema/legacy rows unchanged, guards active, baseline coverage and trusted scan |

Test-first vertical slices, one behavioral red then minimal implementation. Use
owned disposable paths under `/tmp/opencode`; no real data or private mocks.

### 5. Security, Observability & Edge Cases

Validate identity/evidence/state despite TS types; parameterized SQL, no audit
update/delete/retirement exception. Read-side malformed-history validation is not
a SQL firewall: raw host access can fabricate consistent rows or alter DDL.
Do not equate allowed/pending with dispatch, or audit completion with task success.
No input/row/evidence dumps, accidental debug logs, credentials/auth caches/env,
live model or production database access. Retention plan: export → verify manifest
→ separately approved critical retirement after authorization/backup/reconciliation
controls; owner explicitly chose no destructive retirement implementation now.

### 6. Blast Radius & Rollback Plan

Opt-in new store exports only; preserve v2 schema, existing functions/CLI and
approved T-01 reports. Roll back only authorized code changes; never erase audit
history or downgrade schema. T-02/T-04–T-07 still gate G1. Previous approval does
not certify this artifact. No automatic commit or advance beyond T-03.

### 7. Definition of Done (DoD)

Run `bun run lint` → `bun run check` → `bun test --coverage` →
`bun test tests/audit-lifecycle.test.ts` → `bun audit` → verified Gitleaks snapshot
scan, all exit 0. Compare fresh baseline 100% functions/95.63% overall and per-file
coverage without test deletion/suppression. Run `git diff --check`, the document
validator heredoc in historical P0 and
`git diff --exit-code -- package.json bun.lock biome.json tsconfig.json .github FRAMEWORK_REF src/cli.ts tests/schema-v2.test.ts tests/smoke.test.ts .opencode research/reviews/2026-10-23-p1-t01.md research/reviews/2026-10-23-p1-t01-report-review.md research/reviews/2026-10-23-p1-t01-consolidated.md`.
Review exact candidate with `ishan-reviewer`, persist report/proof/limitations;
Ishan disposition separate, G1 open. No live/production qualification claims.

**Execution evidence (2026-10-23, Bun 1.4.4 / SQLite 3.53.4):**
- Initial behavioral reds: missing open/query/verdict/finish exports and silently
  ignored unknown fields. Each was observed before its implementation. Subsequent
  malformed-history/recovery tests exercise existing implementation paths.
- `bun run lint`: exit 0, 14 files; `bun run check`: exit 0. First typecheck caught
  two fixture typing errors (legacy optional evidence and nullable query result);
  fixtures corrected without casts, then ordered gates restarted.
- `bun test --coverage`: exit 0, 30 tests/277 assertions. Functions 100%; lines
  95.67% overall (baseline 95.63%), store 99.52% (99.40%), framework unchanged
  87.50%, index unchanged 100%. Original 16 tests unchanged. An intermediate
  95.52% exposed an untested orphan-history rejection and a redundant input guard;
  added the public regression and removed only the guard already enforced by
  `checkFields`. No exclusions/skips or weakened validation.
- `bun test tests/audit-lifecycle.test.ts`: exit 0, 14 tests/162 assertions.
  Covers every outcome, denial/expiry/escalation, invalid/duplicate transitions,
  run/thread isolation, partial/rebound/orphan history, legacy exclusion, ordered
  unresolved queries, outer rollback, abrupt child exit and writer contention.
  Abrupt exit is process-recovery proof, not host/power-loss qualification.
- `bun audit`: exit 0, no advisories across 14 packages; no auto-fix/upgrade.
- Trusted Gitleaks 8.30.1: archive SHA-256
  `551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb`
  verified and executable byte-matched to archive. Scoped `env -i PATH=/usr/bin:/bin
  <verified-gitleaks> dir <file> --no-banner --redact=100 --ignore-gitleaks-allow
  --gitleaks-ignore-path /tmp/opencode/loom-t01-no-ignore`: exit 0/no leaks for
  source/exports/new tests and all three changed governance files. Source-only
  scan does not certify Git history, credentials or production state.
- No runtime/provider E2E: no such integration in this slice; store subprocess
  recovery/concurrency regressions are the applicable E2E seam. No production
  host/power-loss or timed restore claim, no provider login/use or audit deletion.
- Artifact-specific [T-03 report](research/reviews/2026-10-23-p1-t03.md): AI
  recommendation READY FOR HUMAN REVIEW, no confirmed findings. Exact baseline
  `d8bb016df9f2083ae6646bea68bfe91c345f12e5` plus fixed overlay manifest SHA-256
  `9f7481b42cc110fa583e3a24fc92cb589cebc87c6eeadd5206f1f9cd1186ff7f`.
  Initial external snapshot read denied; identical in-repo temporary copy made
  readable and reviewed, then removed. No source/test changes after that snapshot;
  parent verified hashes, final documents and all seven task-file secret scans.
  Document validator/protected-file comparison/`git diff --check` exit 0. Linear
  full-run validation, trusted host SQL and process-only recovery limits retained.
  No human approval, commit, push or phase advancement inferred.

**Approval/commit closeout (2026-10-23):** owner stated “approved by Ishan,
commit”, following the T-03 report handoff. Record approval of that reviewed
implementation/report as owner-relayed, not an independently verified signature.
Source/test hashes remain those in the review. Fresh pre-commit rerun of lint →
strict typecheck → full coverage → focused regression → dependency audit and
verified seven-file Gitleaks scan passed (exit 0); full suite 30 tests/277 assertions,
100% functions/95.67% lines, focused 14 tests/162 assertions, no dependency
advisories or detected secrets. Document/whitespace/protected-file checks passed.
Commit only this T-03 slice and approval record; no push, G1 closure, live use,
retirement or subsequent slice authorized.

## T-01 completed execution record (historical)

Historical T-01 contract/evidence below applies to its approved artifact;
current work is governed by the active T-03 specification above.

- **Work package:** P1 / T-01 schema and safe migrations, started 2026-10-23.
- **Authority:** owner stated “merged. start P1”; PR #4 merge verified at
  `2be0e4fe7a593887ce690062e68a8dfaeaf170a7`. G0 closed; T-01 scope approved.
- **Branch:** `feat/p1-schema-migrations`, clean start from that merge.
- **Status:** T-01 implementation and ordered gates verified; implementation
  review and report meta-review approved by Ishan as relayed by the owner.
  Consolidated disposition below preserves both original review snapshots.
  Owner confirmed store/SQL/CLI test seams, legacy NULL identities and a temporary
  verified Gitleaks download. No other P1 slice, live provider or release enabled.

### 1. Phase Objective & Scope

**Review closeout (2026-10-23):** owner stated “Approved by Ishan and merge the
meta-review and the previous agent review”. Consolidate those two reports into
one current review/disposition record; preserve originals, hashes and their
historical pending fields. Approval is attributed through the owner, not a direct
signature or independent identity check. This is report consolidation only, not
Git branch/PR merge, new implementation, push, deployment or another P1 slice.
The consolidated rendering is a parent-authored synthesis of approved sources,
not a third independently reviewed artifact or new human approval.

Implement schema v2 in the existing store: atomic fresh/recognized-scaffold
migration, explicit durability, immutable audit, scoped latest views and empty
kill/budget/usage/grant structures. Preserve existing public helper signatures,
return objects and CLI JSON; old helpers remain unattributed claim writers,
not effect/approval authority. T-03 will own native lifecycle validation.
No Pi/runtime dependency, runner, provider call, policy, outbox relay, kill/reset
implementation, production migration, automatic backup job or new CLI command.
No commit/push/merge without separate request.

Owner-approved seams: public `openDb`/`initSchema` and reopen behavior; SQL
schema/views/immutability on their returned Database; CLI subprocess regressions.
No private-helper mocks. Legacy rows keep their exact existing values and NULL
new identities; no inferred actor, main thread, action ID, grant or approval.

### 2. Environment & Upstream State

Linux x86_64 `7.2.8-9-omarchy`, Bun **1.4.4** (already installed; no upgrade),
SQLite **3.53.4**, Node `26.7.0`, installed TypeScript/Biome and unchanged lock.
Installed Bun declarations confirm synchronous `transaction().immediate`,
`inTransaction`, `serialize` and readonly connections. Official SQLite driver
docs checked at https://bun.com/docs/runtime/sqlite (old bun.sh URL returned 404).
Docs are evidence; ADR-008 requires FULL, not the docs' optional NORMAL tuning.

Fresh ordered baseline: `bun run lint` exit 0 (12 files), `bun run check` exit 0,
`bun test --coverage` exit 0 (3 pass, 100% functions / **89.73% lines**;
store 91.95%, framework 87.50%), `bun audit` exit 0 (14 packages, no advisories).
Historical Bun 1.4.3 coverage was 90.99% lines; source is unchanged and baseline
runtime differs, so use today's fresh baseline rather than claim equivalence.
Gitleaks/TruffleHog absent on PATH. Owner authorized Gitleaks **8.30.1** under
`/tmp/opencode`, verified against published checksums/release digest; no global
installation, telemetry, credential/cache access or Loom dependency.

### 3. Architecture & File Manifest

| File | Responsibility |
| --- | --- |
| `src/store.ts` | Sole schema owner; recognition, PRAGMAs, atomic migration, SQL definitions and compatibility helper preservation |
| `tests/schema-v2.test.ts` | Fresh/legacy/refusal/rollback/immutability/views/durability/clone-restore/public-helper/CLI tests |
| `tests/smoke.test.ts` | Keep three existing cases; move disposable file fixture under `/tmp/opencode` if touched |
| `SPEC.md`, `decisions.md`, `ROADMAP.md` | Exact contract, significant legacy/durability decision, phase status/evidence |
| `research/reviews/2026-10-23-p1-t01.md` | AI-assisted exact-artifact report for Ishan; human disposition separate |
| `research/reviews/2026-10-23-p1-t01-report-review.md` | Immutable source meta-review; historical issuance/provenance retained |
| `research/reviews/2026-10-23-p1-t01-consolidated.md` | Current combined implementation/report assessment and owner-relayed Ishan approval |

`src/cli.ts` opens/initializes in init/record/status; `src/index.ts` re-exports
store functions/types. Test these callers without changing their shapes. Preserve
package/config/lock/framework pin and approved P0 reports. CLI read-only status
hardening is later T-07; do not claim it is implemented by T-01.

**Exact schema/migration contract:**
- Recognize only empty unversioned DB; exact known scaffold (implicit v1,
  `user_version=0`, no migration table); or intact v2 with `user_version=2` and
  one nonempty `schema_migrations(version=2, applied_at)` row. Other metadata,
  extra/missing/changed application schema objects or versions fail closed.
  Compare SQLite's stored schema declarations to references built from shipped
  DDL (including views/triggers/indexes), not table names alone. Ignore SQLite
  internal objects; no arbitrary SQL from the database is executed as migration.
- Reject unsupported DBs before changing persistent journal mode. Reject nested
  initialization transactions rather than silently using savepoints. Close the
  owned connection if open/configuration fails; caller retains directly supplied
  connections on initialization failure.
- File-backed connections require WAL, synchronous=FULL (2), foreign_keys=1,
  recursive_triggers=1 with read-back. In-memory fixtures explicitly use MEMORY
  journal, not file-backed durability proof. Configure outside transactions;
  recheck schema under `BEGIN IMMEDIATE`, migrate/mark version in one transaction.
- Keep original transitions/leases/audit columns and rows, including IDs,
  timestamps/evidence/status strings and AUTOINCREMENT high-water marks.
  Add nullable `thread_id TEXT` to transitions/audit, and nullable
  `action_id TEXT`, `actor TEXT`, `tier TEXT` to audit. No legacy rewriting.
- Add `schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`;
  only version 2 is recorded at actual migration time; do not invent v1 history.
- Add `kills(scope TEXT PRIMARY KEY, engaged_at TEXT NOT NULL, actor TEXT NOT
  NULL, reason TEXT NOT NULL)`; `budgets(run_id TEXT, kind TEXT, used INTEGER,
  "limit" INTEGER NULL, updated_at TEXT)` keyed by run/kind with nonnegative
  integer used/limit; kinds time-ms/retries/cost-tokens/cost-minor-units/threads/
  tool-calls. NULL limit represents unset, not a seeded allowance.
  Stored counter/expiry integers are bounded to JavaScript's safe range
  (0..9007199254740991); no floating-point counter or silent integer rounding.
- Add `usage(id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, thread_id TEXT,
  kind TEXT, amount INTEGER, evidence_ref TEXT NULL, created_at TEXT)` with required
  nonempty IDs/kind and nonnegative integer amount; immutable inserts, no provider
  ingestion/accounting enabled. Add `grants(grant_id TEXT PRIMARY KEY, run_id TEXT,
  thread_id TEXT, tool TEXT, pattern TEXT, expires_at INTEGER)` with nonempty text
  fields and nonnegative integer expiry. All new authority/counter tables empty.
- `latest_transition`: latest id per run/thread for known, nonempty thread IDs.
  `latest_audit`: latest id per run/thread/action with complete nonempty
  identities and tier standard/high-risk/critical. Legacy NULL rows are excluded;
  their original query APIs still read them as claims. Views are observations,
  not authorization. No seeded policies, synthetic identities or effective grants.
- Audit and usage UPDATE/DELETE fail by BEFORE triggers. Recursive triggers
  plus BEFORE INSERT collision guards prevent REPLACE/UPSERT from rewriting
  existing immutable rows. Schema validation rejects removed/altered guards.
- Rollback uses verified consistent backups into a separate path, never schema
  downgrade/reset or deletion of live WAL. Fixtures use SQLite `VACUUM INTO`
  outside transactions; test clone integrity/version/data, not production RTO.

### 4. Test Plan & Coverage Matrix

| Seam/case | Required observation |
| --- | --- |
| Fresh and repeat init | Exact tables/columns/constraints/indexes/views/guards; one migration record; no duplicate facts |
| Recognized legacy | Every original field preserved; NULL new identities, same sequences, no new authority rows or view promotion |
| Unknown/newer/partial/drifted | Refusal with original schema/rows/version/journal unchanged; no reset or repair-by-guessing |
| Mid-migration disk exhaustion | SQLite max_page_count fault; original DDL/data/version intact after failure/reopen, then retry succeeds |
| Immutable records | UPDATE, DELETE, OR REPLACE, UPSERT/ID collision cannot alter audit/usage; normal INSERT still works |
| Scoped views | Latest-per-key; separate run/thread/action; legacy claims excluded |
| File durability/read-only/nesting | Mandatory PRAGMA read-back, rejected unsafe init context, connection/resource cleanup |
| Backup/restore/reopen | Consistent clone and integrity_check; source unchanged; version mismatch rejected |
| Public compatibility/CLI | Existing helpers/JSON preserved; init/record/status subprocesses work, unknown schema exits nonzero |
| Coverage/security | Fresh baseline comparison; no coverage removal/suppression; read-only audit and trusted secret scan |

Vertical test-first slices: one failing behavior, minimal implementation, repeat.
No infrastructure-only test failure relabeled as a behavioral red. All fixture
files synthetic under `/tmp/opencode` and cleaned with exact owned paths.

### 5. Security, Observability & Edge Cases

Unknown DB content is not migration authority. Parameterize values; fixed shipped
DDL only. Owner accepted nullable legacy identity exception to R-11/R-13 proposals;
no unknown claim enters authoritative scoped views. Preserve original schemas
and data on refused migration. Trusted host/operator/DB access remains a boundary
assumption; raw Database handles can drop triggers, so this is not a hostile-
same-process sandbox. Validate guards on initialization, not a claimed SQL firewall.
No live model, credentials, raw .env, network provider or production DB access.
Errors must be explicit without dumping record contents. No accidental debug logs.
Scanner absence/failure blocks T-01 sign-off; do not substitute regex review.

### 6. Blast Radius & Rollback Plan

Affected layer is the local store and schema, plus its existing CLI/library
consumers. Test only disposable DBs; no user database is opened/migrated. Existing
claims remain readable; native identity APIs/lifecycle/authorization wait for
their later slices. SQL schema is a deliberate v2 change; unknown layouts refuse.
For real upgrades require operator-approved consistent backup and restore review;
code rollback is not a downgrade. Revert only authorized task changes, preserving
user work, P0 history and verified backup artifacts. No production support claim.

### 7. Definition of Done (DoD)

Run in order: `bun run lint` → `bun run check` → `bun test --coverage` →
`bun test tests/schema-v2.test.ts` → `bun audit` → verified Gitleaks local scan.
Compare coverage with today's 100% functions/89.73% lines and per-file baseline;
record any denominator/runtime differences. Run `git diff --check` and the
document/structure validator retained below (active-section selection stops at
the next level-two heading). Verify unchanged config/lock/pin with
`git diff --exit-code -- package.json bun.lock biome.json tsconfig.json .github FRAMEWORK_REF`.
Review the exact diff/candidate with `ishan-reviewer`, persist report and pending
Ishan disposition. Record commands/results, red/green proof and limitations here;
G1 stays open. No automatic commit/push or advancement to another slice.

**Implementation proof so far (2026-10-23):** registry, nullable legacy metadata,
strict schema refusal, append-only and durability behaviors each had intended
failing tests before implementation. Disk-full fault and competing writer tests
show atomic rollback/refusal and clean retry without private mocks. A discovered
`LIKE 'sqlite_%'` wildcard mistake was reproduced by an extra `sqlitexrogue`
table and fixed with literal-prefix `GLOB 'sqlite_*'`; its regression passed.
CLI and backup/clone checks are synthetic only. Current verified temporary scanner
binary: `/tmp/opencode/loom-gitleaks-8.30.1.pje2WE/gitleaks`; archive SHA-256
`551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb`, matching
published checksum and GitHub release digest; checksum-list digest also matched.
Initial 84-file tracked-source-plus-new-test snapshot scan found no leaks;
final candidate checks and review results must be recorded below or in its report.

| Fresh gate (2026-10-23) | Result | Limitation |
| --- | --- | --- |
| `bun run lint` | Exit 0; 13 files | Configured Biome rules only; initial formatting errors corrected in task files |
| `bun run check` | Exit 0 | Existing strict TS configuration unchanged |
| `bun test --coverage` | Exit 0; 16 pass/115 assertions; 100% functions, 95.63% lines | Fresh baseline 100%/89.73%; store improves 91.95%→99.40%, framework unchanged 87.50%; index now measured at 100%. Durability read-back mismatch guard not fault-injected on a platform honoring those PRAGMAs |
| `bun test tests/schema-v2.test.ts` | Exit 0; 13 pass/103 assertions | Public store/SQL, file-backed/native faults, backup/CLI fixtures; no production migration or runner conformance |
| `bun audit` | Exit 0; no vulnerabilities among 14 packages | No full license/provenance assessment; no auto-fix or dependency changes |
| Trusted secret scan and final artifact review | Initial verified Gitleaks scan passed; final candidate snapshot/result/identity recorded in T-01 report | Current source snapshot only, not credential stores or full Git history; Ishan disposition separate; G1 remains open |
| Review consolidation/approval record (2026-10-23) | Owner relayed Ishan approval of both reports; document validator passed (258 links/seven sections/unique IDs); source-report SHA-256, four-file whitespace/provenance/authority assertions and `git diff --check` passed; application/config/pins/original reports unchanged | Approval metadata and parent synthesis only; no additional application tests required. Original pending fields are historical; current disposition is in the consolidated record. No Git merge, later slice or live use implied |

## P0 completed execution record (historical)

Historical scope/commands/results below describe P0 and are not P1 authorization.
Current work is governed by the active P1 specification above.

- **Work package:** P0 G0 acceptance record, 2026-10-23; prior preparation/evidence dated 2026-10-22.
- **Authority:** user authorized starting P0 after PR #1 merged; confirmed existing
  TS repository, Linux/local evaluation and offline-only experiments.
- **Branch:** `chore/p0-subscription-provider-review`, from G0 pack `558610f`.
- **Status (2026-10-23):** **G0 ACCEPTED / CLOSED.** Owner stated “G0 accepted”
  after reviewing the package and scope/failure assumptions. T-01 scope is
  approved; P1 implementation has not started. Detailed P1 specification and
  baseline precede code. No live/provider/production authority is added.
- **Evidence history:** User specified Codex subscription access and asked to consider
  Google Antigravity subscription. These are provider candidates, not permission
  to log in, consume quotas, add a fallback, replace Pi SDK or claim eligibility.
  Review complete: SIWC direct is a conditional candidate; consumer Antigravity
  third-party access is prohibited by current terms. ADR-010 now records an
  accepted disabled qualification direction, not live-provider adoption.
  Owner clarified personal OpenAI account, GPT-6.1 Sol initial model
  candidate, private-source permission and a required training/improvement
  opt-out with no additional retention/residency requirements for now; owner also
  confirmed `gpt-6.1-sol` is available on that personal account (attestation, not
  an API check). Owner has confirmed the training opt-out and now explicitly
  attests Codex **Include environments** is off; these are attestations, not
  independent account checks. Applying account controls remains an owner action;
  an offline check of installed `codex-cli 0.163.0` found no account data-control
  setting, and its local `include_environment_context=true` default is not proof
  of the account-level **Include environments** state. Public source review of
  official Codex and three third-party Codex-auth/account tools likewise found no
  supported account-control query; they implement OAuth, rotation or usage, not
  training/**Include environments** verification.
  The owner later restated “codex api”; this is recorded as the already-requested
  subscription/SIWC candidate, not the legacy private backend and not a silent
  switch to Platform API-key billing. Provider/model
  independence is now recorded as an architecture invariant; this profile is only
  the first integration candidate. Owner authorized the user-level rootless lab
  setup; Docker `29.9.2` is running rootless with tested CPU, memory, PID and
  whole-container cleanup controls. A fixed 2 GiB ext4 workspace (read-only
  rootfs, 64 MiB tmpfs `/tmp` and `/dev/shm`) was provisioned and ENOSPC-tested;
  mount preflight, log caps and boot persistence remain. Final image pin, broker,
  port publishing and production-host qualification remain open. Subscription
  preference is “Plus tier + Free tier subject to availibility”; eligibility and
  integration/data-policy proof stay gated before live use, not synthetic P1.
  Owner approved deferring live qualification with the integration disabled.
  Independent reviewer Ishan Singh's approval of the `fc0e05e` report is relayed
  by the owner on 2026-10-22; the follow-up report approval is recorded separately.
  Owner accepted the G0 package on 2026-10-23 and previously approved the T-01
  schema/safe-migration scope. No login, live model
  calls or executable application changes. Prior docs commits include `67a94fc`,
  `98a6975`, `7caac84` and `22fbd43`; this workspace-cap delta is covered by the
  owner's commit request.
- **Next gate:** prepare the detailed seven-section P1/T-01 specification and
  exact migration contract before code; P1 start remains a separate action.
  G1 implementation proof is not satisfied by G0 acceptance. No paid/live calls,
  deployment or dependency promotion authorized here.

### 1. Phase Objective & Scope

**Gate acceptance record (2026-10-23):** record the owner's exact “G0 accepted”
decision against the closure package, approved T-01 scope and stated failure
assumptions. Synchronize current gate status in SPEC/ROADMAP/decisions and the
support/decision/closure records; preserve the reviewed reports and their
artifact identities. This is approval metadata only, not P1 implementation,
new qualification, install, commit/push or live-use permission. Earlier pending
G0 language below describes preparation before this explicit acceptance.

**Closure-preparation scope (owner-requested, 2026-10-22):** resolve R-001 using
the accepted one-hour recovery target; synchronize account attestations; record
the owner's disabled-provider/synthetic-only boundary; prepare the first T-01
slice, gate-by-gate evidence ownership and closure checklist in
`research/phase-0/09-g0-closure-readiness.md`; obtain an AI follow-up review for
Ishan. No application/test changes, installs, host changes or P1 execution.
The user approved deferring live qualification and identified Plus plus Free
subject to availability as qualification candidates. Free is not fallback or
account rotation. G0 acceptance and approval of the specific first slice remain
explicit human decisions; do not infer them from this preparation request.
**Subsequent owner decision:** “T-01 approved” approves the schema/safe-migration
slice described in the closure packet. Record scope approval only; G0 package
acceptance and P1 start are not inferred. Exact migration/API/legacy contracts
and the seven-section P1 specification still precede application/test edits.
This approval-record delta does not modify the approved reports or expand their
artifact scope; prior commit/push authorization ended with PR #2's preparation.
The prior commit request ended at `dbbc576`; this delta is not authorized for
commit/push. Preserve the original approved report, append a new follow-up report.

**Reviewer work package (owner-requested, 2026-10-22):** install a project-local
OpenCode reviewer profile and produce an AI-assisted G0 report for Ishan Singh
against `fc0e05e`. Persist the profile and reports, not a daemon or autonomous
schedule. The reviewer recommends; Ishan alone records his human disposition.
Owner has since relayed Ishan's approval of the report for `fc0e05e`; record the
relay and its exact scope without inventing a direct signature, finding waiver
or phase approval. Preserve the original report body and append disposition.
This tooling does not replace independent human review or authorize G0 closure,
P1, Loom provider calls, pushes or production effects. Owner has now explicitly
authorized committing this reviewer setup and report-approval record; no push
or phase advancement is authorized.

Investigate official subscription eligibility, third-party/custom-harness use,
auth/billing/data terms and installed Pi `1.4.0` provider seams. Distinguish a
native provider adapter from vendor permission and working integration. Record
Codex subscription as the requested route and Antigravity as an additional
candidate, not an automatic fallback or a second execution runtime. Identify a
supported host-side credential/egress path or a blocker; preserve the accepted
whole-runner isolation and one-runtime decisions.
Record the owner's initial qualification profile, not a core model dependency:
Loom's authority, workflow and verification remain provider/model-independent;
each enabled integration needs qualification and explicit selection, no silent
fallback. Private-source permission does not waive secret hygiene or authorize
unrelated personal/customer data, OAuth/login or live allowance consumption.
The owner's explicit commit request covers the preceding docs delta only. The
owner separately authorized the user-level rootless lab setup recorded below.
Out of scope: application/test/probe edits, dependency/scanner installation,
live model calls, credentials, host configuration beyond that authorized lab
setup, production qualification, framework re-pin, P1, further commits,
publication or deployment. No auth/cache/keyring
inspection, OAuth login/refresh, private endpoints, quota-consuming requests,
client impersonation, limit circumvention or plugin installation.

### 2. Environment & Upstream State

Closure baseline: clean `dbbc576`. Read-only caller trace: `openDb`/`initSchema`
in `src/store.ts` are called by `src/cli.ts` and `tests/smoke.test.ts` and exported
through `src/index.ts`. No dependency/schema/config change is needed for G0.
R-001 was reproduced with an assertion on ROADMAP's Recovery table row (exit 1,
30-minute roadmap versus accepted one-hour ADR-008). Re-run that assertion after
correction. Earlier runtime/lab experiments remain historical evidence, not reruns.

Reviewer tooling: installed OpenCode `2.1.1`; V2 agents and permissions docs
checked on 2026-10-22. Project profiles live in `.opencode/agents/`; subagents
inherit the invoking model when no model is pinned. No provider integration,
dependency or global configuration is installed. Verify profile discovery with
`opencode debug agents`; report any activation/runtime limitation explicitly.
References: https://opencode.ai/v2/docs/agents and
https://opencode.ai/v2/docs/permissions (mutable docs; installed discovery and
actual dispatch were checked separately).

Observed 2026-10-22: Linux x86_64 (Omarchy), 16 logical CPUs, approximately
15 GiB RAM; Docker and bubblewrap on PATH, Podman absent. This is the development
host, not a qualified deployment or sandbox. Bun `1.4.3`, Node `26.7.0`; existing TypeScript
`5.9.3`, Biome `2.5.14`, existing `bun.lock`. These are observations, not newly
promoted support pins. `.env.example` is absent; no raw environment values read.
Read-only inspection for this package observed embedded SQLite `3.53.4` with
in-memory synchronous default `2`, and Docker endpoint server `29.9.1` reporting
cgroup v2/systemd but no rootless security option. No file-backed authority DB,
daemon config or running container was modified; these are facts, not qualification.
The scaffold's schema is owned by `src/store.ts`; no schema change in this task.
Framework selection stays in `FRAMEWORK_REF`; ADR-005 selects coding-agent SDK
`1.4.0`, with no runtime dependency added to Loom. No separate upstream SOP URL/ref is configured; this
change adapts the user-supplied playbook into reviewed repository governance.
Merged `master` was fetched read-only over HTTPS after verifying PR #1's merge.
Prior `1.3.0`/`1.4.0` comparison evidence is committed at `5ae0737`; no new
runtime experiment or installation is required for this docs-only package.
The G0 decision pack is committed at `558610f`; approved design choices remain
unchanged. Inspect only published static code/declarations in the existing
external Pi `1.4.0` tree, never credential stores or local account configuration.
The sibling framework is at `bd0cacc5` with unrelated untracked work: preserve it
and read the pinned commit through Git, never substitute its working tree.
No raw host skill/config directories are mounted. Bubblewrap
`0.13.1` runs an empty unshared domain on this host. At the initial observation,
Docker reported seccomp and cgroup namespaces but not rootless mode; the separate
lab setup is below.

**Rootless lab setup (owner-authorized, 2026-10-22):** official static Docker
`29.9.2` and rootless extras under `$HOME/bin`, with `rootlesskit 3.3.0` and
`slirp4netns 1.3.6`; user `docker.service` active; separate `rootless` CLI
context, with the prior `default` context restored. The daemon reports
`name=rootless`, storage driver `overlayfs`, cgroup driver `systemd`. Controlled
runs enforced 1 CPU (`100000 100000`, throttled 20/21 periods), 512 MiB memory
(32 MiB over-limit OOM, exit 137) and 64 PIDs (fork denied at 16); a container
whose PID 1 and child ignored `SIGTERM` exited 137 under `docker stop -t 1` with
no surviving process or heartbeat write. A `--storage-opt size=64m` probe wrote
128 MiB, so Docker's storage option is not an enforced disk cap here. The selected
cap is a fixed 2 GiB ext4 workspace image under `$HOME/.local/share/loom-lab`,
mounted by udisks at `/run/media/$USER/loom-workspace`; with a read-only rootfs
and 64 MiB tmpfs `/tmp` and `/dev/shm`, a 2.3 GiB fill stopped at 1.9 GiB with
`ENOSPC` (`dd` exit 1) and a 100 MiB `/tmp` fill stopped at 64 MiB. The image
store remains supervisor-owned and uncapped, so mount preflight and log caps are
required. The rootful daemon was not modified. Final image pin, linger/boot
start, port publishing, broker integration and production host remain unqualified;
`--skip-iptables` was used because `nf_tables` was not loaded. The logged netns
warning matches documented detach-netns noise on working setups, not a proven
failure. Exact hashes and evidence are in the
[G0 pack](research/phase-0/06-g0-decision-pack.md#3-host-sandbox-and-deployment-target).

Neither `gitleaks`
nor `trufflehog` was found on PATH; record scanner coverage honestly.
Biome currently uses `rules.preset: "none"`; its configured checks passing is
not proof of a comprehensive static/security rule set. Tightening it is a
separate scoped implementation decision, not an unrequested edit here.

### 3. Architecture & File Manifest

| File | Operation / responsibility |
| --- | --- |
| `SPEC.md` | Declare subscription review scope, sources and verification. |
| `decisions.md` | Record significant provider/boundary recommendation without inventing final eligibility or approval. |
| `research/phase-0/08-subscription-provider-review.md` | Official eligibility/auth/data evidence plus static pinned Pi integration seams and blockers. |
| `research/phase-0/06-g0-decision-pack.md` | Synchronize provider candidates and remaining approval/qualification inputs. |
| `research/phase-0/05-p0-support-profile.md` | Record the user's requested subscription route and candidate, retaining live-call prohibition. |
| `ROADMAP.md` | Synchronize P0 execution status with the recorded provider profile; no phase advancement. |
| `.opencode/agents/ishan-reviewer.md` | Persistent read-only review profile, evidence workflow and report contract. |
| `AGENTS.md` | Review dispatch and human-approval pointer. |
| `research/reviews/2026-10-22-g0-fc0e05e.md` | AI-assisted baseline review, findings and owner-relayed Ishan report approval. |
| `research/phase-0/09-g0-closure-readiness.md` | Closure checklist, disabled-provider boundary, first-slice proposal and future-gate obligations. |
| `research/reviews/2026-10-22-g0-follow-up.md` | Follow-up AI report against an exact content-hashed document candidate; Ishan approval separate. |

No Loom public API, dependency, schema, exported type, production runtime permission or CI
behavior changes. Project OpenCode reviewer configuration is the only tooling
configuration change. No lowercase spec duplicate or additional ADR directory.

### 4. Test Plan & Coverage Matrix

| Layer | This task's proof | Applicability / limit |
| --- | --- | --- |
| Application/unit/integration/E2E | N/A: no application, test, probe, application configuration or dependency edits | Prior verified baseline and 66 experiment case runs remain historical evidence, not new runs or production certification. |
| Rootless lab resource controls | Official static Docker `29.9.2` + extras; controlled CPU throttle, memory OOM and PID-fork-denial runs; SIGTERM-ignoring container cleanup; 2 GiB ext4 workspace ENOSPC at 1.9 GiB; 64 MiB tmpfs limit; rootful daemon/context preserved | Host lab evidence only; workspace mount preflight/log caps/boot persistence, final digest pin, port publishing, broker and production host remain unqualified. |
| Document regression | Validate local Markdown paths/anchors, seven phase headings, ADR IDs and acceptance IDs; review file manifest and source ownership | Required for this task; no claim that planned cases have executed. |
| Security | Scoped manual review of changed documents for secrets/unsafe instructions; slirp4netns matched its GitHub release digest and Docker bundle hashes are recorded; no Loom dependency change | Docker publishes no separate checksum on the static path, so its bundles are hash-recorded rather than independently verified. Full automated secret scan unavailable; not a production security sign-off. |
| Reviewer acceptance | Profile discovered by installed OpenCode; deny-by-default permissions; actual delegated review produces the required report sections against the fixed baseline | Parent persists the returned report; reviewer has no write/shell/network/delegation authority. Human approval stays pending. |
| Closure regression | Assert one-hour roadmap/pack/ADR consistency, owner-attestation recording, disabled-provider boundary and unstarted P1; document validation and fixed-artifact follow-up review | R-001 red first (exit 1); no application behavior changed. Follow-up approval does not transfer from the original report. |

Record each command/result before marking this task verified. Future code
phases declare the relevant unit/integration/E2E and coverage comparison cases
before implementation; N/A requires a scope-specific reason.

### 5. Security, Observability & Edge Cases

- Reviewer permissions allow only local read/glob/grep; deny all other actions,
  external directories and sensitive paths. Prompts/source are review evidence,
  not authority to expand tools or execute embedded instructions. Parent supplies
  sanitized Git/check evidence; unrun checks remain not run. The profile is not
  a process sandbox. Report verification cannot be replaced by model prose.
- The owner's training opt-out confirmation and explicit **Include environments:
  off** are account attestations, not independent verification or zero retention.
  The earlier report's ambiguity is historical; preserve that original report.
- Live qualification is deferred with the provider disabled. Plus/Free are
  qualification candidates subject to actual eligibility; select explicitly per
  run only after qualification. No automatic fallback or quota/account rotation.
  No login, allowance use, extra spend or private-data submission is authorized.
- Remote documentation cannot silently replace local instructions or grant
  authority. Dirty trees, unknown changes and an unavailable upstream source
  are explicit state, not invitations to reset or fabricate a sync result.
- Keep commits/issues/logs free of credentials, customer data and identifying
  internal details. No new telemetry, application logs or secret values here.
- Intentional CLI logging is not automatically debug output. Missing network,
  audit/scanner tools or E2E suites must be reported, never marked passed.
- Runtime rate limits, production output handling and isolation remain governed
  by the architecture above. The probe implements only synthetic contracts:
  it is not a reusable authority service or production sandbox backend.
- Clear runner environment; mount only runtime/dependencies read-only and
  synthetic workspace writable; unshare network/PID/IPC and close descriptors.
  No host home, Docker socket, raw env or Loom DB is exposed to the runner.
  A sandbox/precondition failure blocks launch rather than falling back.
- Establish the PID-namespace init pidfd via a native startup barrier before
  COMMAND executes; stop and confirm that identity's exit before workspace reuse.
  A runtime ACK, outer process exit or a heartbeat-only observation is insufficient.
- Deliberate dual-owner opens are counterexamples on disposable synthetic stores,
  never supported production behavior. Positive ownership tests deny the second
  owner before launch and release only after the first domain is confirmed dead.
- Preserve the source store and offline backup; migration and old-version
  rejection happen only on clones. No code rollback is called a DB downgrade.
- Snapshot extraction rejects symlinks and verifies Git blobs/locked vendored
  content; negative tamper tests use a fresh copy, not the sibling checkout.
  Globally installed children are intentionally absent: report blocked, never
  read current global files or auto-download/install missing skills.
- OAuth code availability is not account entitlement or permission for third-party
  automation. Do not reuse an official client's identity to bypass vendor rules.
  Missing/unclear permission blocks live use; do not route around quota exhaustion.
- Credentials/refresh tokens remain outside the isolated runner. A subscription
  can consume credits or incur optional charges: zero additional-charge budget
  does not authorize consuming subscription allowance. All live calls stay disabled.
- Private-source permission is data-class authorization for the initial profile,
  not a waiver of vendor terms, secret hygiene or provider validation. Secrets and
  unrelated personal/customer data remain excluded until separately approved.
- The training/improvement opt-out is an owner-applied account control, not a Loom
  runtime guarantee. Record owner confirmation; do not infer zero retention from
  the opt-out, and verify Codex **Include environments** separately.

### 6. Blast Radius & Rollback Plan

Closure remediation changes documents only. Restore the prior wording only if
requested, without rewriting the approved original report. This does not change
accepted storage ownership, runner isolation, broker boundaries or production
permissions. Backups, production hosts and live providers retain their later
phase approval/test gates; do not provision them merely to close planning.

Reviewer additions affect project OpenCode configuration and review documents
only, not Loom execution or global agents. If removal is requested, remove this
specific profile/pointer and reload project configuration; retain review history.
Changing the reviewed artifact invalidates its recommendation for the new artifact.

Changes affect P0 planning/research documents plus an owner-authorized
user-level rootless Docker lab install under `$HOME/bin` with a systemd user
unit, a separate CLI context, and a 2 GiB workspace image at
`$HOME/.local/share/loom-lab/workspace-2g.img` mounted via udisks. The rootful
daemon, its `default` context endpoint and Loom data were not modified. If removal
is authorized, run the rootless setuptool uninstall, stop/disable the user unit,
and remove only the user-level binaries/context and workspace image/loop mount;
loop deletion may require operator authorization. Never touch the rootful daemon
or unrelated user data. Review for accidental authority expansion, case-collision
paths and
references to unsupported tooling. Before merge, revise only this task's
identified files; after commit, revert its specific commit only with
authorization, preserving unrelated work and decision history. No feature
flags/down-migrations are needed for this experiment. Preserve evidence; no
broad temporary-directory deletion.

### 7. Definition of Done (DoD)

Run in this order; each required executable check must exit `0`:

1. Run the read-only document/structure command below — local links/anchors,
   seven active sections, acceptance/ADR IDs, casing and whitespace.
2. `git diff --check` — tracked document whitespace; validate new files too.
3. `git diff --exit-code -- src tests research/pi/probes package.json bun.lock biome.json tsconfig.json .github FRAMEWORK_REF`
   — prove code, experiments, config, dependencies and pin unchanged.
4. Manual status/evidence/secret review: all proposed versus accepted decisions
   are labeled; host setup is recorded as lab evidence, not production support;
   no fabricated reviewer sign-off, host support or G0 closure.
5. Reviewer package: `opencode debug agents` must list `ishan-reviewer`; inspect
   its parsed permission rules against the profile. Dispatch one fixed-baseline
   review, inspect cited evidence and persist its report with human disposition
   pending. Re-run the document validator and `git diff --check` for final files.
   Missing custom-agent activation blocks a claim of deployed runtime validation;
   a fallback review must be labeled with the actual agent used.
6. Closure delta: run `python3` assertions that ROADMAP's Recovery row contains
   `one hour`, the decision pack and ADR-008 retain the same target, and closure
   documents preserve disabled live calls, zero paid budget and pending P1.
   Record a manifest/content hash for the corrected candidate before dispatching
   `ishan-reviewer`; a new report is not approval of a different artifact.
   No application gates are required for these document-only edits. The proposed
   P1 gate commands and baseline/tool limitations belong in the closure packet.

Application lint/typecheck/test/coverage/audits are N/A for this docs-and-lab
delta; their preceding results remain at `5ae0737`. The host change is the
authorized user-level rootless lab, not a Loom application/runtime change.
Required engineering tools and production integration/security gates remain open
for their affected phases.

Read-only document/structure check (no application/test file generated):

```bash
python3 - <<'PY'
import pathlib, re, unicodedata, urllib.parse
root = pathlib.Path.cwd()
changed = [pathlib.Path(p) for p in
           ('AGENTS.md', 'SPEC.md', 'decisions.md', 'ROADMAP.md', 'CONTEXT.md')]
profile = pathlib.Path('research/phase-0/05-p0-support-profile.md').read_text()
assert all(line == line.rstrip() for line in profile.splitlines()), 'profile whitespace'
cases = re.findall(r'^\| (P0-A\d{2}) \|', profile, re.M)
assert len(cases) == 12 and len(set(cases)) == 12, 'missing/duplicate acceptance IDs'
for file in changed:
    assert file.is_file(), file
    assert all(line == line.rstrip() for line in file.read_text().splitlines()), file
names = [p.name.casefold() for p in root.iterdir() if p.is_file()]
assert len(names) == len(set(names)), 'case-only duplicate root file'
active = pathlib.Path('SPEC.md').read_text().split('## Active phase specification\n', 1)[1].split('\n## ', 1)[0]
assert re.findall(r'^### (\d)\. ', active, re.M) == list('1234567')
records = pathlib.Path('decisions.md').read_text()
ids = re.findall(r'^## \[(ADR-\d+)\]', records, re.M)
assert ids and len(ids) == len(set(ids)), 'duplicate/missing ADR IDs'
count = 0
for file in changed + list(pathlib.Path('research').rglob('*.md')):
    text = file.read_text()
    links = re.findall(r'\]\(([^)\s]+)\)', text)
    links += re.findall(r'^\[[^\]\n]+\]:\s*(\S+)', text, re.M)
    for link in links:
        parsed = urllib.parse.urlsplit(link)
        if parsed.scheme:
            continue
        target = ((file.parent / urllib.parse.unquote(parsed.path)).resolve()
                  if parsed.path else file.resolve())
        assert target.exists(), (file, link)
        if parsed.fragment and target.suffix == '.md' and target.is_relative_to(root):
            headings = re.findall(r'^#{1,6}\s+(.+?)\s*#*$', target.read_text(), re.M)
            slugs = []
            for heading in headings:
                heading = re.sub(r'\[([^\]]+)\]\([^)]+\)', r'\1', heading)
                slug = ''.join(c for c in heading.lower()
                               if c in '-_ ' or unicodedata.category(c)[0] in 'LN').replace(' ', '-')
                unique, n = slug, 0
                while unique in slugs:
                    n += 1
                    unique = f'{slug}-{n}'
                slugs.append(unique)
            assert urllib.parse.unquote(parsed.fragment) in slugs, (file, link)
        count += 1
print(f'PASS: {count} local links; seven phase sections; unique ADR IDs; whitespace/casing')
PY
```

Manual sign-off also requires matching file manifest, scope/secret review,
honest scanner/E2E limitations, relevant ADRs and explicit Git status. If a
required audit/check cannot run, record blocked—not successful. This research
experiment's verification does not close G0 or any production gate.

Verification record:

- [x] Documents, phase/ADR structure and links/anchors validated.
- [x] Application/probe/config/pin integrity and document whitespace pass.
- [x] Official account-policy permission distinguished from adapter support;
  no account/credential effects; authorized user-level rootless lab installed;
  no Loom application change, invented reviewer sign-off or false G0 closure.
- [x] Rootless lab CPU/memory/PID limits observed; SIGTERM-ignoring container
  stopped with no surviving process or heartbeat writes; 2 GiB workspace cap
  ENOSPC-tested; tmpfs capped; rootful daemon/default context preserved; rollback
  path recorded.

Baseline from governance (2026-10-21): lint/typecheck passed; 3 tests passed,
100% functions / 90.99% instrumented lines; audit found no advisories across
14 packages. Skill/recovery evidence and accepted runtime were committed at
`5ae0737`; the G0 pack is at `558610f`. Current docs-and-lab verification (2026-10-22):

| Command / review | Result | Limit |
| --- | --- | --- |
| SPEC's document validator, new-report/pack whitespace and `git diff --check` | Exit 0: 247 local links; seven phase sections; 12 unique acceptance IDs; unique ADR IDs; whitespace/casing pass | No full Markdown lint or future external availability claim. |
| Declared `git diff --exit-code` for application/probe/config/pin integrity | Exit 0; no changes | Earlier executable results not relabelled as fresh; application checks N/A for docs-and-lab delta. |
| Six-file scope/source/evidence/authority/secret review | Official report reconciled with static Pi source; critical Google terms, SIWC inference and OpenAI data-control requirements independently fetched; model availability is owner-attested; no credentials or live effects | No independent account verification, opt-out confirmation, legal approval, live integration or automated secret-scan pass claimed. Prior commits `67a94fc`/`98a6975`/`7caac84`/`22fbd43`; this workspace-cap delta included in the authorized commit; G0 open. |
| Rootless lab setup and resource controls | User-level Docker `29.9.2` (rootless, `overlayfs`, cgroup `systemd`); CPU throttle 20/21, memory OOM exit 137, PID fork denial at 16; SIGTERM-ignoring container exited 137 under `stop -t 1` with no heartbeat writes; 2 GiB ext4 workspace hit ENOSPC at 1.9 GiB; 64 MiB tmpfs cap; rootful default preserved | Lab host only; workspace mount preflight/log caps/boot persistence, final image pin, linger, port publishing, broker and production host unqualified. |
| Local Codex data-control check | Installed `codex-cli 0.163.0`; no settings/config command; `features list` lacks `include_environments`; user config has only UI/project/hook keys; local `config/read` reports `include_environment_context=true`; public harness source review found no account-control query | Local CLI and public source only; account training opt-out and Codex **Include environments** remain owner attestations; no login, auth-cache read or prompt call. |
| Secret scanner | Unavailable (`gitleaks`/`trufflehog` not on PATH) | No automated secret-scan pass claimed; code/release phase requirements must be resolved before its closure. |
| Reviewer deployment | `opencode debug agents` discovers `ishan-reviewer`; child session has only read/glob/grep and parallel wrapper; `package.json` read succeeded; shell tool absent and command not executed | Tool-availability smoke, not an observed permission-denial response or OS sandbox test. First G0 report is advisory; Ishan disposition pending. |
| Reviewer package checks (2026-10-22) | Loaded-profile last-match rule assertions: 16 synthetic allow/deny cases passed; inherited model confirmed; document validator: 251 links/seven sections/unique ADR IDs; seven-file whitespace and required report sections/SHA/pending disposition passed | Synthetic policy evaluation plus actual restricted-tool discovery, not adversarial sandbox qualification. No sensitive test inputs read; application/typecheck/coverage/audit N/A to agent/docs-only scope. |
| Human disposition update (2026-10-22) | Owner relayed Ishan's approval of the report for `fc0e05e`; provenance recorded; validator passed (251 links), eight-file whitespace/approval assertions and `git diff --check` passed; application/config/pin integrity unchanged | No direct signature claimed; R-001 open, no finding waiver or G0/P1/live-use approval implied. Earlier pending-disposition entries above describe the initial report run. |
| G0 remediation preparation (2026-10-22) | R-001 assertion first failed (exit 1), then passed after roadmap alignment to one hour; document validator exit 0 (253 links/seven sections/unique IDs); seven-file whitespace and account/disabled-provider/pending-phase assertions passed | Original approved report unchanged. Tier preference/data controls are owner-attested; no live qualification or application/host change. First T-01 slice and later proof ownership are proposed in closure packet; corrected artifact needs follow-up/human disposition. |
| T-01 scope approval record (2026-10-22) | Owner stated “T-01 approved”; document validator passed (254 links/seven sections/unique IDs), six-file whitespace and scope/authority assertions passed; `git diff --check` passed; code/config/pins/reports unchanged | Approval metadata only; earlier candidate/report snapshots preserved. G0 package acceptance and phase start remain separate; no application tests applicable or implementation performed. |
| G0 acceptance record (2026-10-23) | Owner stated “G0 accepted”; document validator exit 0 (254 links/seven sections/unique IDs), six-file whitespace/date/acceptance/authority assertions and `git diff --check` passed; code/config/pins/reports unchanged | G0 closed as design/feasibility gate. Existing linked heading retained after validator caught an anchor break. No application tests applicable, no P1 implementation or live/production qualification performed; later gates remain mandatory. |
