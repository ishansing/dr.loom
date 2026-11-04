# P2 — Experimental embedded-containerd candidate assessment

Source-only assessment **2026-11-04**, baseline `a612c20`. Owner approved the
recommended assessment, **not** embedded-mode adoption, a new runtime or a live
experiment. Docker29.9.2/API1.56 stays selected, SDK1.4.0 uninstalled and providers
disabled; [ADR-029](../../decisions.md#adr-029---2026-10-31-runtime-ownership-and-recovery-design)
remains Proposed. [Report35](35-p2-owned-topology-feasibility.md) establishes the
conditional in-memory client/server source chain, not selected-build applicability.

## Assessment and decision boundary

The source path removes one **separate-process** association only when its build,
effective mode, daemon identity and client/server construction are established.
It does not solve current init identity, original OCI/cgroup/delegation, retained
worker handles or workspace writer lifetime. No observation-contract prerequisite
is waived here. Source test presence is not executed qualification.

**Disposition: conditional candidate, not ready for a live experiment.** Inclusion
is configurable; the inspected default bake/build path does not add the exclusion
tag, but actual distributed/selected build flags remain unproved. Four embedded
test bodies cover bootstrap/plugin/RPC behavior, not rootless task/resource/event
conformance. There is no established external witness for trusted effective mode
and continuous client/server validity yet. Do not trade that obligation for a
version string, warning, service identity or a new probe connection. No experimental
feature is recommended for existing storage; the current runtime is unchanged.

## Build inclusion and rootless/test evidence

- The enabled command has `!no_embedded_containerd`; the complementary
  `no_embedded_containerd` implementation explicitly returns unsupported. The mode
  logs **experimental**. [B1] Build eligibility is not final-link or selected-binary
  evidence; API-version agreement alone cannot establish build-tag selection.
- `docker-bake.hcl` defaults `DOCKER_BUILDTAGS` to empty and passes it into the
  build. `hack/make.sh` includes caller `BUILDFLAGS`, ordinary static tags and
  `$DOCKER_BUILDTAGS`; `.binary` passes those to `go build`. The inspected
  `.go-autogen` adds linker/version metadata, while `binary-daemon` selects the
  dockerd package and binary helper. None of these inspected defaults forces the
  exclusion tag. Callers can override inputs; this is **not** the actual release
  build invocation, selected executable feature proof or reproducibility. [B2]
- Dockerfile forwards `DOCKER_BUILDTAGS` into its build stage and distinguishes
  daemon build output from the `all` bundle with separate containerd/runc/rootlesskit.
  Co-packaged rootless tooling does not prove embedded-rootless compatibility. [B3]
- `TestContainerdServerPluginLifecycle` uses synthetic recording plugins to assert
  root/state/address properties, registration and reverse close/idempotent Stop;
  another test checks registration-failure cleanup. A third uses a test ttrpc
  service over loopback TCP to check cancellation. None launches a real container
  or verifies rootless mapped UID/resource limits/snapshot/task events. [T1]
- `TestPluginGraphResolves` starts embedded containerd, treats missing registration
  errors as fatal, **skips other startup failures** and checks cancellation/wait if
  startup succeeds. Being safe to run unprivileged is not a rootless Docker
  integration test. No executed result is imported from these sources. [T2]

The inspected embedded directory lists two Linux-capable test files (plus a
Windows-only file, not assessed). Both Linux-capable bodies were read; neither
contains end-to-end rootless task/snapshot/event/resource/recovery qualification.
Tests elsewhere are **not globally ruled out**: the integration corpus, CI runs,
release pipeline and issue/PR history were not exhaustively searched. No specific
rootless incompatibility was proven, and rootless support is not declared a pass.
The bootstrap/plugin subset, real socket views and separate shim behavior still
need selected-topology evidence.

## Recovery and failure coupling

All source URLs pin Moby `0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c` including
its vendored dependencies. Selected executable/source-build association remains
unverified; version/byte continuity is not an attestation of feature support.

| Event | Inspected source behavior | Required Loom interpretation |
| --- | --- | --- |
| Embedded startup | Creates persistent root, runtime state, real gRPC/ttrpc listeners and an in-memory listener; waits for plugin readiness before returning. [R1] | Readiness is not selected-mode authentication, continuous health or worker identity. A path string remains insufficient. |
| One RPC serve loop unexpectedly returns | The serve wrapper logs an error; a wait group closes `stopCh` after **all** serve loops return. This wrapper does not itself cancel the daemon or close Loom admission on one error. [R1] | A dockerd pidfd or initially successful readiness check cannot prove embedded server health. Missing/partial server evidence blocks new dispatch; no fail-closed guarantee inferred from logging. |
| Controller dies | In-process embedding couples containerd server to dockerd, not to the Loom controller. | Retain unresolved durable records; reacquire trusted daemon/mode evidence before any separately authorized same-lifetime cleanup. Stored PID/generation is not a live handle. |
| Daemon context cancelled | Calls embedded shutdown with `WithoutCancel`; comment explicitly leaves running shims untouched. [R1] | Never infer workers exited, cgroup empty or workspace reusable from server/dockerd stop. |
| Embedded shutdown | `Stop` cancels serving, stops gRPC, closes ttrpc and closes plugins in reverse initialization order; plugin-close errors are logged. Then the in-memory listener closes and shutdown waits for serve completion. [R2] | `Stop` is synchronous before the later context select. This is not a proven bounded all-writers shutdown; plugin errors do not become worker-death evidence. |
| Command teardown | Daemon shutdown, BuildKit shutdown, then cancellation plus a ten-second wait for containerd. Daemon shutdown has a timeout wrapper. [R3] | A timeout/log or return is not proof of complete native cleanup; keep unknown/pending/fences. No qualification of a hard end-to-end stop deadline. |
| Daemon restarts using persisted metadata | Restore calls `RestoreTask`; subsequent status/error/live-restore logic may delete stopped tasks or shut down surviving tasks. Auto-restart and auto-remove branches also exist. [R4] | Restart is not read-only reconciliation. Do not restart the current daemon to discover mode; do not adopt restored PIDs as fresh identity. Preserve profile restart `no`/auto-remove false and independent worker checks. |

This is an inspected-wrapper analysis, not an exhaustive fault audit of every
service, gRPC transport, plugin or shim. It neither proves that these failures
occur on this host nor that all failures leave Docker healthy. Existing
[no-rebind/unknown recovery contract](34-p2-runtime-ownership-recovery-design.md#5-recovery-contract--proposed-not-implemented)
remains the proposed Loom behavior, not new implemented guarantees.

Plugin initialization can log/skip a failed plugin unless it registered readiness;
those readiness-registering failures are fatal. Thus successful bootstrap does not
by itself demonstrate that every snapshot/runtime/task service Loom needs loaded.
Required-service checks and actual task/resource tests remain future gates. [R5]

### Storage and namespaces are still part of the experiment boundary

`Start` uses `stateDir/daemon`, derives both real socket paths and initializes
plugins before serving. `createTopLevelDirectories` creates/chmods persistent root
to0700 and creates state with0711; if a nondefault state is used, it also creates
the dependency's default state directory for shim sockets/FIFOs. [R1,R2] Supplying
a private state flag alone therefore does not establish every filesystem touch.
Rootless mount/copy-up semantics and all actual host-visible paths need separate
qualification, not a guessed controller-view locator.

No existing metadata directory may be reused to evaluate this candidate. A future
experiment requires explicit approved fresh data/state/exec-root/workspace paths,
verified namespace views and a complete touched-path manifest/capacity plan; no
automatic image import/pull, migration, storage chmod or old-state deletion.

## Proposed observer-contract delta — not active

Keep the current [admission contract](../../docs/p2-kernel-observer-test-contract.md#2-admission-prerequisites--unresolved-until-evidenced)
operative. If the candidate is separately selected, an owner-reviewed alternative
would need **all** of:

1. Trusted retained actual dockerd/handler identity and namespace/proc view as now;
   manager MainPID, RootlessKit childPID and socket credentials alone remain
   insufficient. Do not duplicate the dockerd pidfd and label it containerd.
2. Build/source applicability and effective embedded selection, including build-tag
   support, full startup feature/config provenance and no fallback to external/
   managed mode. Self-reported version/warning or a filesystem socket is not this
   evidence. Authentication of this configuration remains an open design obligation.
3. Evidence that the qualified primary client retains the object-owned in-memory
   dialer/server construction traced in report35. A new connection to the external
   listener observes a different connection and supplies no such witness.
4. Explicit validity/invalidation rules for process loss, mode/client/server
   replacement, server health loss, gaps in observation and controller restart.
   One process lifetime is an upper bound on object lifetime, not a health lease.
   Recovery cannot reconstruct object identity from an old generation label.
5. Unchanged current-init/original-cgroup/final-OCI/delegation/writer-lifetime joins,
   full native config/ownership checks, no guessed PID/cgroup locator, bounded
   observation and independently authorized stop-only cleanup.

No new native observer, manager adapter, generic topology registry, schema or public
interface is proposed for implementation until the mechanism satisfying2–4 is
concrete. Embedding simplifies a source-level relationship; it does not by itself
create an authenticated external observation interface.

## Future acceptance matrix — unexecuted

| Layer | Minimum separately approved evidence |
| --- | --- |
| Build/source | Actual selected artifact includes supported embedded implementation; release/build inputs and trusted effective mode, not version-string inference. |
| Rootless bootstrap | Fresh approved private topology; real touched paths, namespace/mapped-UID/delegated-controller views, required snapshotter/runtime/task/events, socket/FD exposure and no access for workers to host controls. |
| Admission/dispatch | Wrong/unknown/nonembedded mode and stale/gapped evidence refuse before create/start/attach; server partial failure invalidates admission even while dockerd lives; no blind effect retry. |
| Recovery | Controller crash, full daemon loss/restart, embedded RPC interruption, plugin-close failure/hang, reconnect, unbound create and lost stop reply; preserve unknown/pending, budget and reuse/reset fences. |
| Worker isolation | Fresh current init/full-ID and final OCI/original cgroup/view/delegation bindings; independent retained worker/cgroup handles; prove original writer domain before reuse. |

No new run of upstream, Loom synthetic, native or container E2E tests is included.
No app code changes are needed for an honest source-only blocked/conditional result.

## Recovery source ledger

- **R1:** [embedded startup/listeners/readiness and context cancellation](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/containerd/server/embedded/server.go#L50-L140), [dial/wait/shutdown](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/containerd/server/embedded/server.go#L177-L207).
- **R2:** [root/state directory behavior](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/containerd/server/embedded/containerd.go#L171-L200), [serve/stop/close/readiness](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/containerd/server/embedded/containerd.go#L203-L250).
- **R3:** [cancellation/wait](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon.go#L204-L220), [teardown order](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon.go#L413-L424), [daemon timeout wrapper](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon.go#L604-L625).
- **R4:** [task restore/status/shutdown branches](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/daemon.go#L449-L485), [restart/removal branches](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/daemon.go#L577-L587), [live-restore shutdown](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/daemon.go#L1554-L1584).
- **R5:** [plugin properties/readiness/skip handling](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/containerd/server/embedded/containerd.go#L102-L154).

## Build/rootless source evidence and verification

Delegate read11 retained bodies/148,794 bytes and reported source inclusion/build
plumbing but no test-body evidence. Parent independently fetched/matched three
build sources and the shared startup file, then read the embedded directory listing,
both Linux-capable test bodies, package doc, disabled branch and missing build
helpers/bake file. The narrower delegate result is not represented as a complete
assessment. All exact hashes/source manifests remain private; delegate's manifest
is a hash-checked text block in its note, normalized separately by the parent.

**Acquisition limit:** delegate's twelfth HTTP200 body (recursive daemon listing)
was rejected after reading a262145-byte overflow sentinel—one byte above the
262144-byte body budget. It was not retained or used. Subsequent retained bodies
fit the ceiling. This deviation is preserved, not called flawless compliance;
no broader listing, runtime inspection or extra permission followed. Network
timeouts are operation timeouts, not proven total wall-clock deadlines.

Prior temporary source/scanner copies were unavailable. Parent fetched six initial
pinned recovery/startup sources, then11 follow-up/check bodies (all below256KiB);
restored previously pinned Gitleaks8.30.1 archive/checksums with exact known hashes
into private evidence only, not Loom dependencies. Scanner restoration used bounded
GitHub release downloads with a manually checked HTTPS release-assets redirect;
signed download URLs were not persisted. No upstream runtime source executed.

### Build/test primary sources

- **B1:** [enabled implementation](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon_embedded_containerd.go#L1-L35), [disabled implementation](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon_no_embedded_containerd.go#L1-L13).
- **B2:** [bake defaults](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/docker-bake.hcl#L1-L15), [bake forwarding](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/docker-bake.hcl#L60-L70), [make tags](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/hack/make.sh#L81-L91), [build invocation](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/hack/make/.binary#L92-L96), [autogen helper](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/hack/make/.go-autogen#L1-L21), [binary-daemon](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/hack/make/binary-daemon#L24-L30).
- **B3:** [Dockerfile build/output stages](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/Dockerfile#L558-L631).
- **T1:** [plugin lifecycle](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/containerd/server/embedded/containerd_test.go#L51-L100), [failure cleanup](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/containerd/server/embedded/containerd_test.go#L102-L133), [ttrpc cancellation](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/containerd/server/embedded/containerd_test.go#L135-L203).
- **T2:** [plugin graph/startup skip/cancellation](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/containerd/server/embedded/embedded_test.go#L12-L37).

### Next bounded owner decision

Keep the candidate on hold rather than enable it to gather missing proof. The next
useful package is an **owned-launch/mode/health evidence contract**: identify which
trusted source can establish build inclusion, effective startup inputs and live
client/server validity across loss/recovery, with a refusal path if none exists.
That package may conclude an upstream observation contract is needed. It must not
quietly promote same-process membership or readiness to attestation. Only after
that contract is viable should a separately authorized fresh-storage physical
experiment be planned. No physical admission or artifact inspection is authorized
by this assessment.

Scoped command `python3 -I -B /tmp/opencode/loom-embedded-assessment/validate.py`
exits0: four document/42 private-text verified Gitleaks8.30.1 scans;55 local links/
anchors and24 upstream citation ranges matched to retained pinned source;152
unchanged tracked-file hashes, seven active sections/29 ADRs/canonical casing/
Proposed status; retained source hashes/bounds, four independent delegate matches,
four test-body source checks, private modes and whitespace. Initial secret gate
exit1 flagged six protected-file SHA256 values in `starting.json`; each verified
against actual file bytes, exact-value exception scoped to that manifest only,
default rules elsewhere. Redacted findings retained. Full task diff reviewed;
final document hashes retained privately and separately scanned after recheck.
The rejected overflow sentinel remains a recorded acquisition deviation, not a
retroactive compliance pass. Application/native/lint/typecheck/tests/coverage/
dependency gates N/A (source-only documentation); no executed compatibility proof.

No live inspection, build/install, mode activation, contract adoption, provisioning,
runtime/container lifecycle, data effects, provider use or spending; no push/commit,
human sign-off or phase advancement. G2 remains open.
