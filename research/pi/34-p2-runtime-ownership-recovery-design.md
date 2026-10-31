# P2 — Runtime ownership and recovery design review

Reviewed **2026-10-31** at baseline `08cdccb`, following owner approval of option2:
design-only ownership/recovery review retaining rootless Docker29.9.2/API1.56.
**Recommendation, not adopted:** prefer operator-provisioned platform management
for a dedicated runtime lifetime over making Loom another host process supervisor.
Keep the existing backend unchanged and native admission blocked until the proposed
identity/topology contract is actually sufficient and separately qualified.

No implementation, manager query, service/unit creation, runtime inspection,
container lifecycle, SDK/provider use, provisioning or migration is authorized by
this report. [ADR-029](../../decisions.md#adr-029---2026-10-31-runtime-ownership-and-recovery-design)
is Proposed. Approving this review did not accept its recommendation.

## 1. Existing ownership and the gap

The accepted support profile trusts the reviewed supervisor, operator account,
kernel/runtime and selected artifacts; host-account compromise is outside the
initial threat model. That does not authenticate any same-UID responder or permit
untrusted workers to reach host runtime/manager control. [G0 operator assumptions](../phase-0/06-g0-decision-pack.md#operator-surface--not-shipped-commands)
and [threat scope](../phase-0/06-g0-decision-pack.md#6-threat-observability-and-readiness-checklist).
No expansion of those assumptions is proposed.

| Current responsible module | Verified behavior at baseline | Missing ownership information |
| --- | --- | --- |
| [`src/runner.ts`](../../src/runner.ts#L282-L348) | `preflightDomainBackend` checks endpoint metadata and selected engine/image replies; returns image ID. Launch preflight separately checks worker/workspace. | No retained process/transport or runtime-generation identity. Current preflight is not the stronger observer qualification. |
| [`src/store.ts`](../../src/store.ts#L2889-L3002) | Domain records/hash bind endpoint, run/thread, lease owner/epoch, config and deadline; immutable events bind full container ID. | No backend lifetime or topology binding. A path is not an instance, and the lease epoch is not a runtime generation. |
| [`src/runner-launch.ts`](../../src/runner-launch.ts#L328-L449) | Preflight → atomic admission → create → bind full ID → complete inspect/config checks → attach/start → supervised protocol → owned stop. | Backend is addressed again by pathname at each request. Future stronger lifetime checks must reach all dispatches, including cleanup, not just initial preflight. |
| [`stopSyntheticDomain`](../../src/runner-launch.ts#L41-L96) and [shared owned stop](../../src/runner-launch.ts#L134-L183) | Explicit trusted cleanup reloads inventory, preflights backend/image, inspects full ID/name/labels/image before stop. Missing launch paths or revoked execution authority do not grant execution or prevent identity-qualified cleanup. | Matching labels/ID in a replacement backend cannot retrospectively establish an old runtime binding. |
| [`recordUnqualified`](../../src/runner-launch.ts#L115-L131) | Both stopped/unresolved paths record `unknown`; pending action and reuse/reset fences remain. | Backend stop ACK or manager death cannot clear these fences. |

The [observer contract](../../docs/p2-kernel-observer-test-contract.md#2-admission-prerequisites--unresolved-until-evidenced)
additionally requires active dependency, current init and original worker-domain
cgroup/view evidence. [Report33](33-p2-transport-peer-feasibility.md) did not find an
exposed supported dockerd-client identity witness in its bounded search. Ownership
design must address this gap, not rename configuration or supervision as proof.

## 2. Alternatives and recommendation

| Option | What it buys | Cost/limit | Disposition |
| --- | --- | --- | --- |
| Keep attaching to the current operator-selected backend | No runtime/data/migration effects; preserves existing synthetic work. | Active association and backend lifetime remain unproved. | Current operative behavior; stay blocked for native qualification. |
| Dedicated platform-managed rootless Docker topology | A stable owner outside short-lived Loom controllers can manage runtime lifecycle and report its own invocation state. Reuses the supported host's management facilities instead of writing a supervisor. | Requires separate provisioning/capacity/storage/identity/restart-policy design and evidence. Wrapper identity, internal containerd restart and actual transport remain distinct. | Preferred design direction, conditional on the proof obligations below. Not a qualified deployment. |
| Loom directly launches/supervises Docker/runtime processes | Can retain direct child handles and own launch inputs while alive. | Adds namespace/rootless wrapper handling, readiness, daemon dependencies, crash ownership, recovery and shutdown machinery. Handles are lost on controller death; daemon descendants/workers are not thereby contained. | Defer unless the platform-managed direction demonstrably cannot satisfy the contract. |

Do not choose a new runtime, fork Docker, install an identity proxy, add generic
supervisor plugins or make every run start a daemon. One selected Docker adapter
does not justify a new pluggable runtime-management interface. Performance and
resource savings are **not measured**; the recommendation avoids duplicating an
operational responsibility, not an empirically proven speed/cost improvement.

### Proposed ownership split

- **Operator/platform:** explicitly provision and retain one dedicated runtime
  topology, its storage and lifecycle policy; control any service starts/stops,
  upgrades, restarts and data retirement. The Loom worker gets no manager or Docker
  control socket. No change to the current/shared daemon is implied.
- **Loom:** authorize work, bind inventory to qualified runtime evidence, fence
  dispatch on loss/change, and perform only its approved domain cleanup operation.
  Runtime management is not a side effect of preflight or recovery.
- **Independent observer:** qualify exact current worker identity and writer-domain
  lifetime under its existing contract. Runtime supervision is not that observation.

Upstream rootless wrapper/unit and managed-containerd details are checked in the
source addendum below; they are not claims about the installed service.

## 3. Proof obligations before a by-construction design could replace discovery

An operator-owned launch topology may be a route to positive association, but is
only a **hypothesis** here. A signed-off desired configuration alone is inadequate.
All of these must be demonstrated or the design remains blocked:

1. **Trusted launch provenance:** selected executable artifacts and effective
   arguments/configuration belong to the intended runtime invocation, including
   rootless wrapper and namespace transitions. No ambient configuration, inherited
   listener or proxy can silently select another backend. A service name/MainPID
   or successful readiness signal is not this proof.
2. **One explicit transport mode:** choose and verify managed, external or embedded
   operation; do not infer it from a path, warning or version. An explicit external
   containerd target is a candidate to evaluate, not a selected compatible layout.
   Embedded mode has no separate downstream containerd process to discover.
3. **Actual client→receiver association:** either a qualified supported observation
   of dockerd's owned client, or a separately reviewed construction showing every
   permitted dial can reach only the intended receiver. This requires effective
   config/dialer semantics, endpoint authority, namespace/view and listener/process
   ownership—not simply two units, peer UID, shared cgroup or a config hash. Same-UID
   processes, FD handoff and proxies must be covered by the trusted construction or
   independently evidenced. No new authentication assumption is silently added.
4. **Continuity:** identify every event invalidating that association, including an
   internal containerd restart without a dockerd service restart. Manager invocation
   IDs alone cannot cover it. Missed events, monitor gaps or manager replacement
   invalidate evidence rather than preserving an apparently unchanged generation.
5. **Worker proof remains separate:** independent current init identity, original
   cgroup assignment/final OCI input, delegation and controller procfs/mount views
   still qualify. An empty daemon service cgroup is not all-writers-gone proof.

This report does **not** modify or satisfy any observer prerequisite. If a
by-construction alternative needs different admission evidence, propose an explicit
contract revision for owner review before implementation, never weaken it in code.

## 4. Small proposed seam: qualify and retain, do not supervise

Extend the existing backend-preflight responsibility in `src/runner.ts` if/when
approved; no new manager daemon, independent lifecycle scheduler or generic adapter
layer. The **interface** should return owned, validated runtime evidence or one
redacted blocked result—not let callers supply a PID or `verified: true` flag.
Keep acquisition/revalidation details inside that module so create, attach, start
and cleanup cannot each implement a different identity check.

Proposed evidence separates:

- durable reference to reviewed runtime topology/artifact inputs and generation
  evidence, bound transactionally to each newly admitted domain;
- actual retained live handles/monitors and trusted views, which are ephemeral and
  cannot be serialized into SQLite or reconstructed from a stored PID;
- run/thread/lease owner/epoch and full native container ID, which keep their
  existing meanings and are not replaced by a runtime invocation identifier.

A runtime-generation reference is bookkeeping, not a capability or authenticity
proof. It must be tied to independently qualified evidence; changing the reference
cannot adopt old domains. Exact representation/schema is deferred until the proof
mechanism is viable. Reuse existing inventory/action transactions and full
`assertDomainContainer`/`assertDomainOwner`; no second owner-label validator.

Checks before a request cannot make a later remote effect atomic with lease loss
or runtime change. Dispatch uncertainty remains uncertainty. An in-flight operation
that crosses invalidation must not be retried or reported not-executed merely
because its reply was lost. Retain the existing no-network-wait-inside-write-lock
rule and fail-closed output handling.

## 5. Recovery contract — proposed, not implemented

| Event | Proposed action | Never infer/do |
| --- | --- | --- |
| Loom controller dies; qualified runtime lifetime still exists | Preserve unresolved inventory. Explicit trusted recovery independently requalifies the **same** lifetime and exact bound full ID, then uses existing stop-only semantics. | No automatic adoption, create/start, budget draw or resurrection of leases. A stored generation label is not enough to requalify. |
| Daemon/containerd/manager dies, restarts or becomes unobservable | Invalidate runtime evidence, close new dispatch, retain pending/unknown records. Operator owns runtime repair; existing workers may survive. | No stop/restart of shared runtime; no matching-path substitution; no quiescence from process exit, readiness or absent socket. |
| Runtime returns with a different/unknown lifetime | Quarantine old binding. Separate explicit reconciliation must establish authority for the original domain before any cleanup dispatch. | Never rewrite an old binding to the new generation or treat copied labels/ID as that authority. |
| Create reply lost or process dies before full-ID binding | Retain admitted/unbound uncertainty and block successors. Hand off to separately approved uncertain-create reconciliation. | No name lookup adoption, retry-create, deletion or extra budget. Existing unbound recovery refusal stays. |
| Stop executes but ACK is lost | Keep unknown; after same-lifetime requalification, inspect the same bound ID. Preserve current no-repeat-POST-on-observed-stop behavior. | No success/completion/quiescence from transport failure; no blind replay. |
| Kill/lease loss or launch files missing | Close execution. Identity-qualified explicit stop remains permitted under existing trusted cleanup authority, without needing old launch paths. | No lease revival, new grant or automatic reset/reuse. |
| Two recovery controllers race | Require a reviewed per-domain dispatch-serialization/uncertain-outcome contract; test it across crashes before enabling concurrent recovery. | Inventory event idempotency alone is not exactly-once remote stop. No new locking mechanism claimed implemented. |

Automatic manager restart must not silently reopen Loom admission. Exact service
restart/kill/delegation policy needs review; it is not inherited from a convenient
installation template. Backend loss/restart does not prove shims, workers or writers
stopped. Daemon cleanup, domain cleanup and workspace reuse are different decisions.

## 6. Reach, migration and rollback

Future changes, if separately approved, must reach:

- `src/runner.ts`: qualified backend evidence/revalidation and no ambient discovery;
- `src/runner-launch.ts`: all effect paths, including shared owned stop and explicit
  recovery; preserve full validators, authority/deadline checks and redaction;
- `src/store.ts`: immutable new-domain runtime binding and transactional admission;
  separate schema/migration plan, no rewriting hashes or immutable old histories;
- `tests/runner.test.ts`, `tests/runner-launch.test.ts`, `tests/domains.test.ts`,
  `tests/evals/runner-domain.ts` and `tests/fixtures/runner-supervisor.ts`: changed
  callers/fixtures and fault coverage; `runner-protocol` unchanged unless a real
  protocol need is demonstrated;
- `src/index.ts`, `src/cli.ts` and documentation: review exports, but retain no
  public runtime-management/run command in this scope. Existing launcher functions
  are not index exports. No worker-controlled topology or generation inputs.

Legacy rows lack runtime evidence. Do not backfill a generation from their endpoint
or alter `configHash`; retain explicit legacy/unqualified status and the current
synthetic-only workflow until a separately approved migration/reconciliation plan.
Rejecting legacy execution in a future mode does not grant a replacement-mode
cleanup authority or make old containers disposable.

No topology/path/storage is selected here. Any dedicated runtime needs explicit
capacity, rootless namespace/delegation and storage approval. Preserve current
images, stopped containers, workspace image/mount and runtime state. No automatic
copy, move, image import/pull or old-state deletion. Do not attach an old container
ID to a fresh empty daemon. Rollback closes the experimental path and preserves
new unresolved rows/evidence; it must not reactivate unqualified legacy admission.

## 7. Future acceptance matrix and decision gate

These are **required future tests**, not executed evidence:

| Layer / existing test home | Cases required before an implementation can qualify |
| --- | --- |
| Pure/unit: runner/launcher | Wrong wrapper/daemon identity, unsupported mode, PID/view mismatch, stale/missing evidence and raw-error redaction; every effect path refuses before dispatch. |
| Integration: domains/runner | Immutable binding at admission, invalidation between preflight/admit/dispatch, old-row refusal without backfill, new-generation conflict and transaction rollback; no extra budget/action. |
| Recovery: domains + runner-domain | Same-lifetime controller reopen, new-lifetime quarantine, missing launch roots after kill, concurrent recovery/crash-before-ACK, unbound create and lost stop reply; preserve full-ID and unknown/pending/fences. |
| Separately approved physical regression | Manager/wrapper/daemon/containerd restart independently, endpoint replacement, monitor gap, reconnect, effective topology and original worker/cgroup proof. Fail before worker launch when prerequisites are missing. |

Keep existing [crash/recovery regression](../../tests/evals/runner-domain.ts#L1035-L1312)
and all safety/coverage gates. Its private503/foreign-reply/lost-ACK faults do not
qualify real daemon/runtime/manager death. Documentation validation is not a fresh
run of that corpus.

**Next smallest decision:** owner disposition of ADR-029's platform-managed design
direction, then a source-only feasibility contract for exact invocation/transport
evidence and rootless topology. No provisioning or application/schema code until
those proof obligations and a bounded test/migration/rollback package are approved.
If they cannot be met, return an explicit blocker; do not default to Loom supervision
or remove the association requirement. G2 remains open.

## Source addendum and scoped verification

All upstream links pin Moby `0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c`; source
semantics do not prove the selected artifact/build or installed manager state.
Parent independently fetched all seven delegate source files and matched their
hashes, then checked these load-bearing ranges:

- [Rootless unit template](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/contrib/dockerd-rootless-setuptool.sh#L333-L369)
  skips an existing unit, launches `dockerd-rootless.sh`, and emits `Restart=always`,
  `TimeoutSec=0`, `Delegate=yes`, `Type=notify`, `NotifyAccess=all`, `KillMode=mixed`
  and unlimited task/file/process/core settings. These strings are not an approved Loom
  policy or installed-unit observation. Exact selected systemd version/overrides,
  bounded-stop behavior and granted controllers are **not qualified** here.
- [Rootless launch](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/contrib/dockerd-rootless.sh#L175-L255)
  execs RootlessKit, re-enters the script in new namespaces with `/run` copy-up, and
  only the child branch execs dockerd. The direct wrapper handle is not thereby
  the inner dockerd handle. RootlessKit's exact PID/notification/FD forwarding and
  signal semantics were not audited in this slice.
- [Mode precedence](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon_unix.go#L132-L148)
  checks embedded before explicit external address, then ordinary initialization
  with an executable-not-found embedded fallback. [Initialization](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon.go#L1167-L1194)
  can choose detected external containerd or create a managed supervisor. Thus
  owning dockerd's launch alone does not specify its downstream topology.
- [Managed startup](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/containerd/server/supervisor/remote_daemon.go#L166-L245)
  may reuse a PID-file-selected daemon, or spawn a child and retain/reap it.
  [Internal monitoring](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/containerd/server/supervisor/remote_daemon.go#L250-L380)
  creates a separate health client and has replacement/retry branches. Health-client
  success is not production-client selection proof. Dockerd and containerd lifetimes
  need not be one-to-one; no guarantee of replacing every unhealthy-live process is
  inferred from the retry logic. This slice does not requalify PID-file/Pdeathsig.
- [Command teardown](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon.go#L204-L220)
  waits ten seconds for containerd, while [Linux supervisor stop](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/containerd/server/supervisor/remote_daemon_linux.go#L26-L40)
  polls for up to fifteen seconds before a final kill attempt. A completed caller
  wait/daemon exit is not independently observed containerd, shim or worker death.
- [Live-restore shutdown branch](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/daemon.go#L1554-L1584)
  can skip normal container cleanup. [Restore decisions](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/daemon.go#L577-L587)
  may queue eligible restart/removal work. Source behavior does not prove rootless
  survivors, installed defaults or current container policy. Current Loom payload
  explicitly sets restart `no`/auto-remove false; a future design must preserve
  those settings and full checks, not treat all daemon restore as passive.

Delegate retrieved eight successful public bodies (seven source files plus one
directory listing),162,434 bytes total; parent re-fetched seven source bodies.
Each used identity encoding, no redirects,20-second timeout/256KiB ceiling; all
source/manifest/original-note hashes retained under new0700/0600 evidence at
`/tmp/opencode/loom-ownership-design` and `/tmp/opencode/loom-ownership-delegate`.
No upstream source executed/installed or user runtime state queried.

Scoped check command `python3 -I -B <evidence>/validate.py` exits0: four documents
and24 private texts scanned with hash-verified Gitleaks8.30.1/default rules,58 local
links/anchors (including seven repository code-line citations), seven active
sections/29 unique ADRs/canonical casing/Proposed ADR-029, unchanged protected
source/tests/fixtures/config/lock/roadmap/prior reports/probe/review hashes, all
source bounds/manifests/independent matches, private modes and `git diff --check`.
No scanner exclusion needed. Full task diff reviewed; final document hash manifest
retained privately and separately scanned after recheck.
All cited repository code is read-only baseline evidence, not tested new behavior.
Application lint/typecheck/unit/integration/E2E/coverage/dependency/native checks
N/A for this design-only slice. No live request, implementation or service change;
changes remain uncommitted, no push/publication or human sign-off.
