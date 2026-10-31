# P2 — Owned rootless topology feasibility

Source-only continuation **2026-10-31**, baseline `40a28c4`. ADR-029 remains
**Proposed**: “continue” authorizes investigation, not ownership adoption, feature
activation or provisioning. Retain Docker29.9.2/API1.56 and uninstalled SDK1.4.0.

**Finding:** platform metadata alone cannot close the active-client join. Pinned
Moby's **experimental embedded mode** offers a concrete source-level way to remove
the primary dockerd→separate-containerd process join: the client dialer returns an
in-memory connection to an object-owned server in dockerd. This is not selected
build/runtime evidence, qualification or a recommendation to enable the feature.

No runtime/manager/API/proc/FD/socket inspection, diagnostic connection, install,
source execution, lifecycle or data migration occurred. All previous allowances
are consumed and prior failures/evidence remain unchanged.

## Proof matrix: what ownership can and cannot establish

| Join / candidate | Source-level result | Remaining obligation |
| --- | --- | --- |
| Manager service → rootless launch | Manager metadata describes its own unit/process object; a rootless wrapper is not automatically the inner daemon. | Exact launch/view/handler identity and missed-event behavior; do not turn MainPID, invocation ID or notification into authentication. |
| Managed containerd under dockerd | Previously checked supervisor can reuse a PID-file candidate and internally replace a daemon while dockerd remains alive. [Report34](34-p2-runtime-ownership-recovery-design.md#source-addendum-and-scoped-verification) | Unit lifetime is not downstream lifetime. The existing actual transport/receiver gap remains. |
| Explicit external containerd | Explicit config can select a target rather than default discovery; it still creates an ordinary downstream connection unless overridden. | Two managed units plus a configured path do not bind the actual client or exclude proxies/inherited FDs/replacement. No qualified construction established here. |
| Embedded primary client | Pinned startup passes one embedded object's bound `Dial` into `NewDaemon`; client construction installs it as extra dial option. Its listener accepts `net.Pipe` ends, not connections selected by the Unix target. [S1–S5] | Must prove selected build support, effective mode, daemon/handler identity and unchanged owned client/server construction. This removes one interprocess join **only if applicable**, not all runtime/worker joins. |
| Worker/init/cgroup | Embedded still initializes real Unix/ttrpc listeners and separate shims; shutdown explicitly leaves running shims untouched. [S3] | Current worker identity, original OCI/cgroup/delegation and all-writers-gone proof remain independent and unqualified. |

## Embedded path: exact responsible source chain

All Moby URLs pin **M = `0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c`**,
including vendored dependencies. This is not a source/build reproducibility claim.

1. `initEmbeddedContainerd` calls `embedded.Start`, stores `d.Address()` and
   `cli.containerdDialer = d.Dial`. It logs the mode as **experimental**. Its
   implementation is guarded by `!no_embedded_containerd`; the alternate build
   returns an explicit unsupported error. Feature presence cannot be assumed from
   Docker version or a matching archive digest. [S1]
2. `NewDaemon` preserves the address as gRPC target but appends
   `grpc.WithContextDialer(containerdDialer)` when supplied. The vendored client
   appends extra dial options after its default dialer; gRPC's option assigns the
   dialer field. The connector retains those options when constructing clients.
   A target string is not the transport selector in this branch. [S2, S4]
3. Embedded startup creates one `InmemSocket` and passes it to the same server's
   `ServeGRPC`, alongside a separate Unix listener. `Daemon.Dial` calls that
   object's `DialContext`; address arguments are ignored. `DialContext` creates
   `net.Pipe`, queues the server end on that object's channel and returns the
   client end. `Accept` receives from that channel. It does not perform a Unix
   path lookup or discover an OS peer PID. [S3, S5]
4. The Linux `libcontainerd.NewClient` wrapper passes the supplied containerd
   client directly to the remote module, which stores it; `NewContainer` uses
   that client. This closes report31's previously unread intermediate-wrapper
   segment **in source**, not on the selected host. [S6]

The claim concerns this inspected primary container-management client path. It is
not an exhaustive audit of BuildKit, extensions, plugin clients, all future client
mutations or every daemon connection. External Unix/ttrpc interfaces still exist;
an arbitrary new connection to them would not prove the primary client's selection.
This path needs no new PID-file search, Channelz activation, tracing agent or proxy.

## What would be needed before choosing this candidate

Embedded mode changes failure coupling and uses a different server bootstrap/plugin
subset; it is not merely a locator fix. Native executable inspection, rebuilding,
feature activation and any storage reuse remain unauthorized. Required separate
decisions/evidence include:

- Owner acceptance of evaluating an explicitly **experimental** Docker feature and
  a narrowly scoped observer-contract amendment representing an in-process server,
  rather than inventing a separate containerd pidfd. Do not fabricate that handle
  by using dockerd twice.
- Selected executable/build support and source applicability; controlled effective
  feature/config/dialer provenance, retained daemon identity and handler/namespace
  evidence. A service template, API warning or self-reported version is insufficient.
- Rootless compatibility, complete task/snapshot/event behavior and crash/recovery
  qualification for this bootstrap; all separate worker/cgroup/containment gates
  still apply. No source test is reported as executed here.
- Fresh dedicated operator-approved storage/state/workspace topology if a future
  experiment is authorized. Do not point an experimental server at existing
  containerd metadata or migrate/import/pull/delete anything as a convenience.
- Retained evidence invalidation on daemon/embedded server loss, client replacement,
  monitor gap or controller death, with report34's unknown/pending/no-rebind recovery
  contract. Process co-location is not a durable success/completion flag.

**Decision gate, not another live diagnostic:** owner may approve **source-only
experimental-embedded candidate assessment**, reject it and retain the explicit
external/managed association blocker, or separately commission an upstream identity
interface. This report selects none. No mode switch, platform ownership adoption,
provisioning or implementation follows from a generic continuation of research.

## Primary-source ledger

- **S1:** [embedded startup](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon_embedded_containerd.go#L1-L35), [unsupported build](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon_no_embedded_containerd.go#L1-L13).
- **S2:** [daemon dialer/client construction](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/daemon.go#L1038-L1065).
- **S3:** [listeners and shutdown](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/containerd/server/embedded/server.go#L82-L140), [bound Dial](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/containerd/server/embedded/server.go#L171-L181), [bootstrap/plugin graph](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/containerd/server/embedded/containerd.go#L55-L168), [Linux listeners/ttrpc](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/containerd/server/embedded/embedded_linux.go#L26-L37).
- **S4:** [extra options and connector](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/github.com/containerd/containerd/v2/client/client.go#L136-L176), [WithContextDialer assignment](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/google.golang.org/grpc/dialoptions.go#L498-L502).
- **S5:** [InmemSocket channel/Accept](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/github.com/docker/go-connections/sockets/inmem_socket.go#L20-L53), [net.Pipe dial](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/github.com/docker/go-connections/sockets/inmem_socket.go#L79-L105).
- **S6:** [daemon passes its client](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/daemon.go#L1391-L1396), [Linux wrapper](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/libcontainerd/libcontainerd_linux.go#L11-L14), [remote retention](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/libcontainerd/remote/client.go#L70-L83), [container creation](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/libcontainerd/remote/client.go#L119-L130).

## Manager/rootless identity addendum

Pinned RootlessKit **R = `888c3189e9cdf34dcdb19011e1c7c34eb94b5393`** (the recorded
3.3.0 revision; release-to-commit association not re-resolved here). Delegate
returned ten successful bodies (126,863 bytes); parent independently re-fetched the
five critical files below and matched their hashes. This is source evidence, not an
installed-manager or executable observation.

- [R parent launch](https://github.com/rootless-containers/rootlesskit/blob/888c3189e9cdf34dcdb19011e1c7c34eb94b5393/pkg/parent/parent.go#L176-L217)
  starts a reexec of `/proc/self/exe` with `NEWUSER|NEWNS` and optional PID/cgroup/
  UTS/IPC/network namespaces, then keeps a signal-forwarding, waiting parent. The
  parent PID is not the new child PID, and launch is not an exec into dockerd.
- [R published child PID](https://github.com/rootless-containers/rootlesskit/blob/888c3189e9cdf34dcdb19011e1c7c34eb94b5393/pkg/parent/parent.go#L306-L325)
  writes `cmd.Process.Pid` to `child_pid` and the API backend `ChildPID` **before**
  sending `ParentInitPortDriverCompleted`. [API schema](https://github.com/rootless-containers/rootlesskit/blob/888c3189e9cdf34dcdb19011e1c7c34eb94b5393/pkg/api/api.go#L11-L19)
  and [handler](https://github.com/rootless-containers/rootlesskit/blob/888c3189e9cdf34dcdb19011e1c7c34eb94b5393/pkg/api/router/router.go#L109-L131)
  copy that value; it identifies the RootlessKit **child supervisor**, not the inner
  dockerd target, and is not target readiness.
- [R child target creation](https://github.com/rootless-containers/rootlesskit/blob/888c3189e9cdf34dcdb19011e1c7c34eb94b5393/pkg/child/child.go#L53-L80)
  and [start/wait](https://github.com/rootless-containers/rootlesskit/blob/888c3189e9cdf34dcdb19011e1c7c34eb94b5393/pkg/child/child.go#L476-L560)
  create another `exec.Cmd`, start it with `Pdeathsig`, and forward signals while
  waiting/reaping. This is a supervision chain, not a manager-held inner-dockerd
  handle and not proof of all-descendant containment.
- [R activation helper](https://github.com/rootless-containers/rootlesskit/blob/888c3189e9cdf34dcdb19011e1c7c34eb94b5393/pkg/systemd/activation/activation.go#L17-L65)
  rewrites `LISTEN_PID`/`LISTEN_PIDFDID` to itself before exec. That is
  socket-activation receiver identity, not an `sd_notify` `MAINPID` transfer.
- The reviewed [Moby wrapper](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/contrib/dockerd-rootless.sh#L175-L255)
  execs RootlessKit in its outer branch and dockerd in its inner branch; the reviewed
  range contains no notification forwarding. Dockerd's own emitter and installed
  manager notification behavior remain **unknown**, not disproved: the delegate's
  fetch budget was exhausted before auditing them, and no systemd reference revision
  was fetched. Do not promote absence in reviewed files into a universal claim.

Consequently manager `MainPID`/`InvocationID`, RootlessKit `childPID`, readiness
notification and activation identity remain launch/unit anchors only. None is inner
dockerd identity, active transport peer, worker identity or containment proof, and
none is used as a locator in this design.

## Verification

Source collection used identity encoding, redirects disabled, 20-second per-request
timeout and 256KiB per-body rejection; all delegate bodies/hashes and the five
independently re-fetched RootlessKit files are retained privately. Scoped check
`python3 -I -B <evidence>/validate.py` exits0: four document/38 private-text verified
Gitleaks8.30.1/default-rule scans without exclusions;50 local links/anchors; seven
active sections/29 unique ADRs/canonical casing/Proposed ADR-029; protected code/
tests/fixtures/config/lock/roadmap/prior reports/probe/review hashes; source bounds/
manifests/independent matches plus semantic checks of the embedded client/dialer,
`net.Pipe`, child-PID and activation ranges; private modes and whitespace. Full task
diff reviewed; final document hash manifest retained and separately scanned after
recheck. No selected manager capability, executable mode or effective runtime topology
was observed. Application/native/lint/typecheck/tests/coverage/dependency checks N/A
(source-only documents). Changes uncommitted; no push/publication, human sign-off,
G2/reuse/reset/quiescence/action completion or phase advancement.
