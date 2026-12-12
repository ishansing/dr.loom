# P2 — Startup reconciliation design (audit-and-fence, explicit stop-only)

Design-only **2026-12-09**, following report41. No implementation, CLI verb,
schema change, live dispatch or automatic recovery is authorized. Current
native admission remains blocked on upstream transport evidence
([report40](40-p2-upstream-evidence-contract.md) issues Bun #50322 / Moby
#54399, OPEN without replies at design time); [ADR-029](../../decisions.md#adr-029---2026-10-31-runtime-ownership-and-recovery-design)
and ADR-030 remain as recorded.

## Recommendation

**Startup performs a read-only audit and keeps admission fenced. It never
dispatches.** The only recovery effect remains the existing explicit,
operator-invoked, identity-qualified stop-only operation
(`stopSyntheticDomain`), one domain at a time. Automatic startup recovery —
starting, restarting, adopting, deleting or completing anything — is rejected
for this contract.

This closes the design question without new machinery: the pieces already
exist (unresolved inventory, busy/workspace fences, stop-only cleanup,
unknown-recording). What is missing is an operator-facing, read-only startup
audit surface and the discipline below, not a new reconciler service.

## Current seams traced

| Seam | Current behavior (source) |
| --- | --- |
| Admission fence | `runSyntheticDomain` refuses `busy` while any domain is unresolved; workspace lease acquisition likewise refuses unresolved domain cleanup (`src/store.ts` lease path). |
| Inventory | A domain is unresolved unless its last event is `quiescent`/`not-created`; events are append-only and bind the full container ID at `created`. |
| Stop-only recovery | `stopSyntheticDomain` requires exact root authority + one `domainId`, an unresolved bound domain, fresh backend/image preflight and full owner/config checks before any stop POST; unbound domains record unknown with failure `unbound` and dispatch nothing. |
| Outcome recording | Both stopped and unstopped paths record `unknown` (`recordUnqualified`); pending action, budget and reuse/reset fences survive. Observed stop never clears fences. |
| CLI surface | `init/record/status/check-framework/kill` only. Launcher/recovery functions are module APIs with no public run/reconcile verb and no index export. |

## Proposed contract (inactive)

### 1. Startup audit — read-only, no backend contact

On controller startup (and on demand), the operator surface may:

- open the store and list unresolved domains (ID, run/thread, bound container
  ID or `unbound`, last event kind, deadline/lease state);
- report counts/classes and whether successor admission is fenced;
- emit only redacted, classified results (no raw backend bodies, paths beyond
  durable inventory, or worker output).

Audit requires **no** Docker endpoint, factory connection, locator read or
process inspection. Backend unavailable/replaced/unknown therefore cannot
break the audit — it only blocks the later explicit stop step. Audit output
is a snapshot, not a health or identity attestation.

### 2. Explicit stop-only reconciliation — one domain, existing path

Recovery remains an operator command naming exactly one `domainId`, reusing
`stopSyntheticDomain` semantics unchanged:

1. Exact root authority and field shape; reject extra targets/fields.
2. Reload inventory; require unresolved + bound full container ID. Unbound
   stays blocked (`unbound`) with no name lookup or adoption.
3. Requalify backend/image and full native ownership/config immediately before
   dispatch. Under the future evidence contract ([report37](37-p2-owned-runtime-evidence-contract.md)/
   [report38](38-p2-owned-platform-acquisition-design.md)) this must bind the
   **actual** request connection to the qualified invocation; until upstream
   evidence exists, native-domain stop remains blocked in production use and
   only synthetic qualification applies.
4. Dispatch at most one stop for the observed-running case; repeated observed
   stop sends no second POST (existing behavior).
5. Record `unknown` on every path. Lost ACK, disconnect, foreign/replaced
   identity, or timeout leaves unknown/pending/fences intact — never
   not-executed, never replayed blindly, never quiescent/completed.

Batch “reconcile all” dispatch is excluded: each domain is a separate explicit
operator decision against its own freshly checked binding.

### 3. Concurrency and authority edges

- Two operators racing one domain: the SQLite write gate/lease epoch check
  (`live()`) runs immediately before dispatch, but event idempotency is not
  exactly-once remote stop. A second caller must re-read inventory and observe
  the first caller's stop-requested/unknown state; lost-ACK uncertainty is
  preserved for both. No new lock service is proposed.
- Kill engaged, lease expired/revoked, or deadline passed: audit still works;
  execution authority is never revived. Existing trusted stop-only cleanup
  may still stop the bound ID — cleanup authority stays separate from
  execution authority, with no budget draw.
- Corrupt/foreign inventory, replaced endpoint, or backend identity change:
  refuse dispatch, keep quarantine. A replacement runtime never inherits the
  old binding by path, labels or copied IDs.
- Controller crash during audit: audit is read-only, so nothing to undo.
  Crash during explicit stop: durable `stop-requested`/`unknown` events and
  fences survive; the next audit simply re-reports the same domain.

### 4. What startup must never do

Start/restart/retry a worker; adopt by name; delete containers/images/volumes;
rewrite bindings or backfill legacy rows; re-grant leases; draw budget; mark
quiescent, complete actions/tasks, release reset/reuse fences, or infer
all-writers-gone from daemon/server/manager exit. Independent worker-domain
proof under the [observer contract](../../docs/p2-kernel-observer-test-contract.md#2-admission-prerequisites--unresolved-until-evidenced)
remains the only route to any future quiescence claim.

## Future implementation sketch (not authorized here)

Smallest surface when/if approved: a read-only audit function beside the
existing launcher (`listDomains` projection) plus, eventually, one CLI verb
(e.g. `loom reconcile status|stop --domain ID ...`) calling the existing
stop-only path. No scheduler, daemon, queue or schema change. Such a package
needs its own SPEC seven sections, test-first synthetic cases (zero/one/many
unresolved, unbound, foreign, lost ACK, concurrent operators, dead lease),
then lab qualification — in that order.

## Disposition

Adopt audit-and-fence + explicit stop-only as the startup contract on paper;
keep implementation blocked behind the same upstream transport evidence as
native admission. This design changes no behavior today.
