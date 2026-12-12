# P2 — Proposed owned-runtime evidence contract

Design/source review **2026-11-04**, baseline `ff57e61`. Owner “commit and continue”
commits [report36](36-p2-embedded-candidate-assessment.md), then selects its proposed
launch/mode/health evidence contract. **Inactive draft; not an admission permit.**
[ADR-029](../../decisions.md#adr-029---2026-10-31-runtime-ownership-and-recovery-design)
remains Proposed. No runtime, topology, schema, observer contract or public
interface is changed; Docker29.9.2/API1.56 and all existing fences remain.

## Outcome and scope

The seam belongs in the existing backend/transport module, not a new Loom process
supervisor or a generic registry. Its future **interface** must make dispatch to
an unqualified or different runtime unavailable to callers, rather than return a
boolean that callers can forget to check. This report defines obligations, not
an implemented handle type, an acquisition algorithm or a new upstream endpoint.

**Unresolved admission condition:** a trusted owned launch must establish the
effective embedded construction and bind each actual Docker request connection
to the retained actual daemon identity. Present source/preflight and inventory
do not supply this. A new `/info`, containerd or RootlessKit connection would not
fix it. If no admissible evidence source exists, return blocked; do not build a
collector, proxy, tracing agent or fallback automatically.

Embedding can establish client/server **identity by construction** under proved
build/launch assumptions. It need not prove that a remote operation will succeed
or that the server can never become unavailable. The contract must not demand
omniscient continuous health or pretend a preflight+remote effect is atomic.

## Evidence ownership and admission table

All entries are proposed requirements, not evidence gathered from a live system.

| Fact | Responsible evidence owner / acceptable construction to qualify | Insufficient substitutes / refusal |
| --- | --- | --- |
| Artifact applicability | Trusted operator/platform launch record binds reviewed executable artifacts, build inclusion and release-specific source semantics; selected bytes/build claims are checked separately. | Version string, archive equality or default bake flags alone; unsupported/unknown build stops admission. |
| Effective startup mode | Trusted launch record binds the actual invocation, all configuration/arguments/environment inputs, wrapper/namespace transitions, and selected feature/dialer semantics to that invocation. Material config/reload lifetime facts must be reviewed. | Desired config/hash or unit template alone, API warning or raw self-report; unknown/overridden mode refuses. This review does not read raw installed environment/config. |
| Actual daemon/handler | Retained live identity, executable/proc/namespace/view relationship and connection provenance establish the actual handler, accounting for rootless wrappers/proxies/inherited or transferred descriptors. | MainPID, invocation ID, RootlessKit childPID, socket pathname/UID or `SO_PEERCRED` alone. Unknown handler/transfer provenance refuses. |
| Embedded primary client/server | Applicable startup source constructs the bound in-memory dialer and object-owned server, with all permitted lifetime/replacement paths covered. Construction evidence is tied to the qualified invocation. | New connection to an external Unix/ttrpc listener, same-cgroup membership, duplicate dockerd pidfd or caller `verified: true`; missing construction evidence refuses. |
| Request dispatch | Backend module binds/revalidates the **actual** selected request connection against that qualified invocation and current admission state, rather than authenticating one probe then reconnecting by path. | Earlier check, same path/full ID/labels or caller-supplied generation; unbound/replaced connection refuses before dispatch where still possible. No acquisition method is approved here. |
| Worker domain | Existing independent full native config/current-init/original-cgroup/final-OCI/delegation/view/retained-handle contract. | Server identity, daemon exit, stop ACK, task event or manager cgroup emptiness; missing worker proof keeps native observer admission blocked. |

The existing trusted host/operator/kernel/runtime assumptions apply; this does
not add resistance to a malicious operator or compromised kernel. It also does
not treat every same-UID responder as authenticated. Workers must have no runtime,
manager or launch-evidence control path. A launch-record hash provides integrity
comparison, not authenticity or an executable capability by itself.

### Identity, validity and availability are different

- **Identity validity:** retained evidence still refers to the qualified invocation
  and its constructed client/server, with no unaccounted replacement or provenance
  gap. Evidence becomes unusable on loss/change/gap; same path is not continuity.
- **Availability:** the server can fail, hang or reject a call without becoming a
  different authenticated server. A bounded operation error closes new dispatch
  pending reviewed recovery; it does not invent a different peer or erase identity
  evidence. A completed health check is only a sample, never a lease on future health.
- **Effect outcome:** once a request may have crossed the dispatch point, a timeout,
  disconnected connection, server failure or authority loss leaves uncertainty.
  It cannot be converted to not-executed, automatic replay, completion or quiescence.

Report36's logging-only serve-loop failure demonstrates why a live dockerd handle
is not server health. It does **not** show a new external identity witness is
necessary for every transient service error, or that all server errors occur on
the selected host. Never weaken parsing/authorization because the process lives.

## Future admission and dispatch ordering

1. Qualify the selected invocation and evidence table before a newly admitted
   domain can produce effects. Retain live evidence privately inside the backend
   module; callers cannot deserialize a PID/generation into an executable capability.
2. Keep existing transactional policy/kill/deadline/lease/budget admission. Bind
   an immutable durable runtime-evidence reference for **new** rows if a separately
   approved schema plan is implemented; this reference never replaces live checks.
3. Immediately before each create/attach/start and explicit cleanup request, require
   valid same-invocation connection evidence and current operation-specific authority.
   Reuse full container/config/ownership validators, not a parallel label checker.
4. Do not hold a SQLite write lock over network I/O. Changes after the check remain
   races: block later dispatch, withhold candidate promotion and preserve unknown
   in-flight outcomes. Neither aborting a socket nor a database commit retracts a
   request the daemon already received.
5. On error/invalidation, never reconnect/retry by endpoint and treat the reply as
   the same qualified invocation. An approved recovery path must requalify it first.
   Reconnect to the **same** still-qualified constructed server may be legitimate,
   but gRPC retry/reconnect behavior and operation outcome still need review/tests;
   a successful reconnect is not proof the earlier effect did not occur.

No health interval, freshness duration or new integer generation format is chosen
without an implemented observation mechanism and demonstrated timing bounds. Existing
request timeouts remain implementation facts, not invented identity guarantees.

## Recovery, loss and legacy data

| Event | Required proposed behavior |
| --- | --- |
| Retained daemon identity ends; replacement at same path | Invalidate dispatch capability; quarantine old binding. New invocation may not inherit old domains, even with matching IDs/labels/config. |
| Embedded/client construction or effective mode becomes unknown | Close new dispatch; preserve unknown/pending inventory and original evidence. No live inspection, reset, fallback or mode switch automatically follows. |
| Known server becomes unavailable, daemon still alive | Record bounded sanitized operation failure and close new dispatch; distinguish identity known from availability unknown. In-flight create/start/stop may have happened. No blindly repeated POST or positive completion. |
| Controller crashes, live handles lost | Stored launch/generation references do not resurrect capabilities. Requalification must prove the same invocation/construction before separately authorized stop-only recovery. Missing evidence remains blocked. |
| Lease/kill/deadline prevents execution | Never regain execution authority via requalification. Existing trusted stop-only authority remains separate, requiring qualified backend/full-ID ownership and no new budget consumption. |
| Legacy/unbound domain | Preserve immutable history; no runtime-reference backfill from endpoint or name lookup adoption. Unbound create remains uncertain; existing recovery refusal is unchanged. |
| Concurrent recovery / lost ACK | Serialize approved recovery dispatch without network waits in DB write locks; event idempotency is not exactly-once stop. Keep explicit crash/uncertainty reconciliation; no generic lock framework selected. |

Server/daemon teardown remains distinct from worker cleanup. All-writers-gone
evidence is independently required before reuse/reset. No operation in this draft
can mark quiescent, clear an unresolved domain, restore a lease, settle a pending
action or complete a task.

## Existing module reach — design only

- [`src/runner.ts`](../../src/runner.ts#L50-L119): `dockerJson` currently takes a
  pathname and uses `request` for each call; it has bounded response parsing and
  redacted error classes but no retained invocation/actual-request identity interface.
  [`preflightDomainBackend`](../../src/runner.ts#L282-L348) returns image ID,
  not a qualified runtime capability. Extend this responsible module, if approved,
  rather than duplicating checks at every caller.
- [`src/runner-launch.ts`](../../src/runner-launch.ts#L328-L449): reach create,
  inspect, repeated preflight, attach, start and shared cleanup. Its separate attach
  socket must be covered too. [`stopOwnedDomain`](../../src/runner-launch.ts#L134-L183)
  inspects/POSTs/inspects by endpoint; its full owner checks remain necessary but
  cannot authenticate a replacement runtime. Default cleanup must not escape an
  invalidated runtime by silently using the pathname-only path.
- [`src/store.ts`](../../src/store.ts#L2889-L2998): domain identity/hash binds run,
  owner/epoch, endpoint and configuration, not runtime lifetime. Any future durable
  binding needs a reviewed schema/migration plan with no old-row hash rewrite.
- Preserve [`recordUnqualified`](../../src/runner-launch.ts#L115-L131), the
  observer contract, all public exports/current CLI and existing fixtures. A future
  code package must update runner/launcher/domain tests and crash/recovery fixture
  callers together, not just add a preflight boolean.

## Future acceptance matrix — not executed

| Cases | Responsible future test surface / expected failure behavior |
| --- | --- |
| Missing/forged build/launch/mode evidence; unknown wrapper/handler/FD transfer; changed view | Backend interface refuses before dispatch; synthetic records cannot mint a live capability. |
| Same pathname, different handler; change between preflight/admission/attach/start/stop | Every actual connection is subject to the same interface; refuse or preserve in-flight uncertainty, never silently authenticate replacement. |
| Healthy sample then service error/hang; process alive but RPC unavailable | Bounded failure, close new dispatch, retain distinction between identity and availability; no success or blind replay. |
| Reload/client replacement/server lifetime facts | Pinned-source invariants plus targeted future regression; unsupported mutation invalidates rather than guesses. |
| Controller/daemon crash; same vs new invocation; legacy/unbound create; lost stop ACK and concurrent recovery | Original immutable binding, pending action, no extra budget/lease revival; explicit identity-qualified stop-only where possible. |
| Worker survives daemon or server stop | Original writer/cgroup observation still required; no fence release from process/manager/API metadata. |

Build/physical/rootless compatibility remains unqualified. These are acceptance
requirements, not a source test execution or new synthetic/native implementation.

## Source lifetime addendum and disposition

All links below pin Moby `0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c`; these are
source-level conditional facts, not installed configuration or a global mutation
audit. Delegate reused16 hash-checked source bodies and fetched four new bodies;
parent checked all20 hashes and independently re-fetched/matched all four new files.

### Reloaded feature configuration is not startup-mode evidence

- Command reload calls `cli.d.Reload(cfg)`, not embedded initialization/client
  construction. Daemon reload deep-copies its stored configuration, invokes a
  selected helper list, stores the new configuration and runs commit callbacks.
  The inspected helpers do not copy a changed `ContainerdAddr` or replace the
  constructed client/dialer. [L1,L2] This does not audit all transitive helper code,
  arbitrary memory mutation, patched binaries or a later daemon invocation.
- `reloadFeatures` assigns the incoming feature map, including when entirely
  unset. Therefore a successful reload can change the feature map **without**
  switching the existing primary client between embedded and external mode.
  A current file/feature snapshot is not historical startup evidence. [L1]
- Startup's embedded=true branch precedes explicit external address selection;
  false/absent can still fall back to embedding when managed startup returns
  executable-not-found. Positive launch evidence must establish the actual branch,
  not interpret feature=false as necessarily external. [L3]
- `config.Reload` validates a potentially partial candidate and calls a void
  callback. Command code can log “Reloaded configuration” after that callback
  logged an application failure; daemon stores configuration before returning
  commit-callback errors. Neither a log nor reload notification is strong applied-
  mode attestation. [L1,L4] No new live failure or upstream bug publication claimed.
- Platform reload can update runtime definitions/default, IPC and cgroup namespace
  settings; generic reload can update live-restore and stop/shutdown timeouts.
  Even if primary transport selection remains fixed in this path, resource/worker/
  cleanup assumptions can change. Unknown/material config drift must close affected
  admission and require requalification, not be exempted as “same process.” [L1,L2]

The embedded object is stateful, not literally immutable. These source facts support
a startup-selected **binding** invariant under this inspected reload route, not
continuous health or an external attestation mechanism. Startup provenance could
support construction evidence under trusted launch controls; this report does not
establish those controls on the selected runtime.

- **L1:** [reload copy/helper/publish sequence](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/reload.go#L94-L142), [reloadable live-restore/features](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/reload.go#L274-L313).
- **L2:** [Linux/FreeBSD reload](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/reload_unix.go#L14-L54).
- **L3:** [startup mode precedence/fallback](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon_unix.go#L132-L148), [bound startup dialer](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon_embedded_containerd.go#L18-L35).
- **L4:** [command reload/callback/logging](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon.go#L541-L591), [candidate validation/void callback](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/config/config.go#L433-L478), [embedded/CRI input conflict](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/config/config.go#L745-L747).

**Disposition:** contract requirements are specified; evidence acquisition is still
not implementation-ready. Two separate facts remain unavailable in the current
workflow: authenticated effective startup/construction, and binding each actual
Docker operation connection to that qualified invocation. Do not run another
generic metadata diagnostic or launch workers to discover these facts. The next
owner decision is whether to commission a concrete **supported acquisition design**
for those two facts under owned platform launch, or pursue an upstream observation
contract. Either may return unsupported; neither grants provisioning or implementation.

Scoped verification command
`python3 -I -B /tmp/opencode/loom-evidence-contract/validate.py` exits0: four
document/16 private-text verified Gitleaks8.30.1 scans;61 local links/anchors,
six repository code-line/eight pinned upstream source citation ranges;153 unchanged
tracked hashes;20 source hashes/four independent new-source matches; seven active
sections/29 unique ADRs/Proposed status/canonical casing, private modes and
`git diff --check`. The six previously verified exact SHA256 false positives are
allowlisted for `starting.json` only; default rules elsewhere, no blanket exclusion.
Full diff reviewed; final document hashes retained and separately scanned after
recheck. App lint/typecheck/tests/coverage/dependency/native gates N/A (design only),
not executed acceptance or qualification. No material observation mechanism is
assumed to exist simply because this draft names it. Stop before implementation
if evidence acquisition cannot be concretely specified.
No commit/push/publication, provisioning, build/install/runtime/container lifecycle,
mode activation, credential/provider use or spend. G2 remains open.
