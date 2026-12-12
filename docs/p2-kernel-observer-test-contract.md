# P2 — Proposed worker-handle observation test contract

Status: **synthetic-only core locally verified; no native handler, physical
qualification or G2 approval**. Contract committed as `75347b1`; owner subsequently
requested “commit and continue” for its synthetic first slice.
Based on [acquisition evidence](../research/pi/18-p2-kernel-observer-readiness.md)
and [ADR-028](../decisions.md#adr-028---2026-10-27-test-only-kernel-observer-acquisition).
The latest lifecycle proved candidate namespace access, not complete worker
identity, worker pidfd access or cgroup lifetime. Both prior lifecycle allowances
are consumed. This document authorizes no additional dispatch.

## 1. Objective and responsible files

Observe one independently selected, inventory-bound synthetic worker's thread
group and exact cgroup subtree through retained kernel handles. Report only those
observations; never record quiescence, complete an action, release a fence or stop
anything. Keep production modules, SQLite schema, dependencies, public exports,
profile1 and CLI unchanged.

Proposed implementation: `research/pi/probes/p2-observer.py`, installed Python
stdlib only, with deterministic `--self-test` cases in that same module. A private
host harness reuses existing prepare/launch/cleanup functions as in the acquisition
experiment; no worker/observer mount or generic execution interface is introduced.
The module implements identity-frame parsing, synthetic kernel-snapshot consistency,
independent observation classification and a separately tested control-pipe reader.
`IdentityFrames.read_from(fd, deadline)` borrows a stable nonblocking FIFO or
connected AF_UNIX/SOCK_STREAM descriptor. Its trusted caller keeps the descriptor
and process-wide socket default-timeout configuration unchanged during the call.
It never creates an endpoint, duplicates/closes the FD or changes its flags.
Blocking/invalid descriptors and sockets of other families/kinds or without a
peer are refused.
Socket metadata uses a temporary fileno view, always detached in finally. Refuse
non-None socket default timeout before wrapping, since construction could otherwise
change shared FD flags; never reset that default on the caller's behalf.
**Historical sender blocker:** after `1162e0d`, a private Bun1.4.4 FileSink
round-trip fails with `control-fd` before acquire. Two self-owned-child diagnostics
show Bun.spawn's `stdin: "pipe"` is AF_UNIX/SOCK_STREAM, not a FIFO. The fixture
successfully sets it nonblocking; descriptor kind, not that flag, causes refusal.
No reader guard was relaxed during that investigation. Owner subsequently approved
narrow Unix stream support, not arbitrary sockets or a bridge. The existing bounded
poll/read/deadline/EOF path is reused without socket send/receive/connect/listen.
Default/non-self-test invocations still return blocked/native-not-implemented
without reading stdin or opening handles. Native acquisition, worker FD ownership,
cgroup/pidfd polling and complete observer orchestration remain unimplemented.

## 2. Admission prerequisites — unresolved until evidenced

The trusted host controller, not worker output, selects an unresolved durable
domain/full native ID and performs fresh backend/image checks. Use existing
`assertDomainContainer` for complete native config/ownership validation, including
restart disabled, private namespaces and auto-removal disabled. Repeat after
handle acquisition. Do not replace it with partial hand-written checks.
Existing backend preflight requires systemd/cgroup-v2; profile1 sets `Init:false`
and private cgroup/PID namespaces but does not set `CgroupParent`. Neither those
config checks nor private namespace creation establishes the original domain's
kernel cgroup root or the controller's mount/view. That remains a separate join.

Before opening worker handles, establish these relationships:

- Selected socket peer is the actual daemon; its executable, live pidfd and PID
  namespace agree with the controller's procfs view. Keeper identity is insufficient.
- **Release-specific inspect-PID provenance:** establish that the selected native
  `State.Pid` denotes the init thread-group leader in that procfs view. Installed
  Moby's release reference now resolves to
  `0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c` (see
  [distribution/source evidence](../research/pi/20-p2-distribution-build-provenance.md)).
  Release semantics and applicability to the different selected peer artifact
  must still be checked separately; master source and matching PID numbers are
  not substitutes. A caller-supplied `verified: true` is not evidence.
  [Fresh artifact comparison](../research/pi/22-p2-selected-runtime-artifacts.md)
  anchors a different home-prefix peer directory with clean-metadata runtime
  candidates. System-package dirty metadata is not selected-runtime evidence;
  sibling bytes/version agreement still does not prove the active dependency chain.
  [Publisher metadata](../research/pi/23-p2-static-bundle-publisher-metadata.md)
  confirms current bundle availability, not the recorded archive SHA256 or member/
  build binding. Candidate404s and empty release assets are scoped lookup results,
  not proof that no publisher attestation exists elsewhere.
  [Separately approved archive/member verification](../research/pi/24-p2-static-bundle-member-verification.md)
  now matches both historical archive hashes and all five selected members to the
  2026-10-29 artifact snapshot. This closes that byte-continuity check only: no
  artifact signature/source-build proof or fresh active-runtime identity follows.
  [Approved daemon/containerd preflight](../research/pi/25-p2-daemon-containerd-association.md)
  stops at its64-thread guard before child discovery. It supplies no runtime
  association, client-selection or worker admission proof; a larger bound requires
  a separate owner decision, not automatic retry.
  [Explicitly approved256-thread retry](../research/pi/26-p2-daemon-containerd-retry.md)
  also stops at its bound before child discovery. Both failures remain preserved;
  no further attempt, runtime association or full-chain proof follows.
  [Pinned single-locator plan](../research/pi/27-p2-containerd-locator-contract.md)
  identifies a conditional supervisor PID file, not an observed deployment path.
  Owner must select one trusted view/path and separately approve its bounded read;
  no default-path probe, locator workaround or new process walk is authorized.
  [Subsequently approved autonomous discovery](../research/pi/28-p2-approved-locator-discovery.md)
  establishes daemon-root access and parses filtered launch inputs, then stops at
  configuration-path `ENOENT` before any PID-file/candidate read. No fallback or
  retry follows; effective startup configuration and runtime selection stay open.
  [Separately approved default-derived diagnostic](../research/pi/29-p2-default-derived-locator-diagnostic.md)
  proceeds despite explicit startup-config uncertainty, then refuses before PID
  content reading. A private refusal-classification defect is reproduced/fixed
  offline only; no corrected live rerun or guard relaxation is authorized.
  [Process-identity prior art](../research/pi/30-p2-process-identity-prior-art.md)
  is documentation only: inspected shell paths retain handles; OpenCode's PTY
  registration/handoff is a separate persistent protocol. Neither supplies this
  runtime's association proof. A pidfd does not contain descendants; socket peer
  credentials and shared cgroup membership alone do not prove client selection.
  [Association plan](../research/pi/31-p2-daemon-runtime-association-plan.md)
  separates effective endpoint, transport peer, identity and containment. No
  locator attempt or implementation follows.
  [Separately approved API metadata diagnostic](../research/pi/32-p2-containerd-api-metadata.md)
  succeeds with one `/v1.56/info` request and repeated daemon guards, retaining only
  safe field-validation status. Configured-address metadata is not actual transport
  or runtime identity; no containerd connection/locator retry or admission follows.
  [Source-only active-peer feasibility review](../research/pi/33-p2-transport-peer-feasibility.md)
  finds containerd PID/namespace introspection but no established supported external
  bridge through dockerd's owned client. Channelz exposure is not established and
  transport addresses alone are insufficient. Association stays blocked; no new
  live diagnostic, redesign or native admission is authorized.
  [Ownership/recovery design review](../research/pi/34-p2-runtime-ownership-recovery-design.md)
  proposes platform-managed dedicated runtime lifetimes rather than a new Loom
  supervisor. This design-only recommendation does not prove actual client
  selection/worker containment, adopt a topology or waive any prerequisite.
  ADR-029 remains Proposed; no live or implementation authority follows.
  [Owned-topology source feasibility](../research/pi/35-p2-owned-topology-feasibility.md)
  traces an experimental embedded in-memory client/server path that could remove
  one interprocess association join if separately selected and proved applicable.
  No feature activation, selected-build proof, contract amendment or worker/
  containment qualification follows; ADR-029 stays Proposed.
  [Embedded-candidate assessment](../research/pi/36-p2-embedded-candidate-assessment.md)
  evaluates build/rootless/recovery evidence and drafts an in-process alternative
  for future owner review only. No new admission branch is active; trusted effective
  mode/client/server validity, independent init/cgroup/delegation and all-writers
  proof remain required. A dockerd lifetime alone is not server health or cleanup.
  [Draft owned-runtime evidence contract](../research/pi/37-p2-owned-runtime-evidence-contract.md)
  separates construction/connection identity from sampled availability and uncertain
  effect outcomes. It requires every actual request connection to remain bound to
  the qualified invocation, not just a preflight probe. The draft is inactive and
  supplies no acquisition method, observer admission or physical allowance.
  [Owned-platform acquisition design](../research/pi/38-p2-owned-platform-acquisition-design.md)
  distinguishes daemon-created Unix listeners from activation/FD handoff and sketches
  same-owned-connection qualification. Manager records are corroboration, not inner
  configuration attestation; selected transport ownership remains unqualified.
  The conditional construction is not implemented or authorized for live use.
  [Bounded Bun transport audit](../research/pi/39-p2-bun-transport-feasibility-audit.md)
  traces HTTP factory gating, pooled reuse, aborts and upgrade ownership separately
  from native peer/descriptor acquisition. An asynchronous `socket` listener or
  early factory return is not a before-send identity gate. No transport or native
  observer implementation/physical allowance follows from source feasibility.
  [Startup-reconciliation design](../research/pi/42-p2-startup-reconciliation-design.md)
  keeps startup read-only (audit-and-fence) with explicit per-domain stop-only
  recovery as the sole recovery effect. No automatic dispatch, adoption,
  quiescence or fence release follows; native admission remains blocked.
  [Direct-sandbox workaround plan](../research/pi/44-p2-direct-sandbox-workaround-plan.md)
  and Proposed [ADR-031](../decisions.md#adr-031---2026-12-10-direct-sandbox-workaround-and-gpg-verified-image-plan)
  outline an alternative direct-child (`Firecracker + jailer` / `crun`) and
  GPG-verified Bun artifact path bypassing `Bun #50322`, `Moby #54399`, and
  unsigned `oven/bun:1.4.4-slim`; native admission stays blocked until WP-0–WP-2
  are approved and qualified.
  [Unsubmitted upstream evidence-contract draft](../research/pi/40-p2-upstream-evidence-contract.md)
  separates supported same-socket credential/ownership semantics from initialized
  client/startup-construction observation. Related open PRs/current searches are
  not pinned support or authentication. No issue submission, code, dependency
  upgrade, new runtime query or admission/containment waiver follows.
  [Pinned source trace](../research/pi/21-p2-moby-pid-cgroup-trace.md) confirms
  inspect copies cached `State.Pid`; `RestoreTask` attaches without synchronizing
  that state. Repeated inspect/full ID/StartedAt/RestartCount agreement is not
  fresh init identity after daemon recovery. StartedAt is container-start bookkeeping
  captured by the daemon, not kernel birth time; establish current init identity
  independently before selecting a proc entry or handle. This is not a claim that recovery always
  changes the PID or that the selected build has been exercised.
- The candidate's anchored proc directory has the expected mapped UID/TGID,
  correctly parsed starttime, expected namespace relationships and NSpid levels.
  Select no process by worker text, PID arithmetic, name search or broad proc scan.
- **Exact cgroup binding:** establish the selected runtime's mapping from that
  native ID to the proc membership and controller-visible cgroup-v2 mount/view.
  A Docker-looking suffix, namespace-relative `/`, or shared daemon/ancestor group
  is insufficient. This mapping/topology still needs selected-revision evidence.
  At the traced release, rootless conversion can clear OCI CgroupsPath/resources
  for an empty controller list after preliminary path construction. Systemd/v2
  and configured HostConfig limits alone do not attest the final effective OCI
  path, required delegation or enforcement. Check original assignment/final
  runtime input and controller mount/view separately; no guessed fallback path.

If either provenance relationship is unavailable, stop **blocked before polling**.
Candidate namespace accessibility does not waive either prerequisite.

## 3. Small interface and acquisition ordering

One host-only child per observation, with two bounded newline-delimited JSON input
frames: initial controller-validated identity tuple, then confirmation after handles
are acquired. Tuple fields are full `containerId`, positive integer `pid`, native
`startedAt`, nonnegative integer `restartCount` and measured integer `mappedUid`;
frame `type` is `acquire` then `confirm`. Full config validation stays in the host;
do not forward environment, commands, mounts or raw inspect bodies. Strictly
validate fields/types/state/order, reject unknown fields and stop after those two
frames. No arbitrary command, signal, endpoint, filesystem root or worker-selected
cgroup path is accepted.

The implementation derives membership through the anchored proc view and opens
each cgroup path component beneath the verified mount with no symlink/parent
escape. Hold the original directory and events FDs; require an ordinary domain
cgroup, not an unexpected/threaded topology. Open exactly one worker pidfd with
flags0; compare its fdinfo identity with the anchored proc identity.

Require nonterminal pidfd and a fresh parsed `populated 1` before the acquired
response. Recheck proc/starttime/namespaces/membership, native full ID/PID/
StartedAt/restart count/config and cgroup identity across acquisition and controller
confirmation. Changed identity, exit, missing data or denial is blocked. Rechecks
narrow races but are not an atomic daemon/kernel snapshot or a general ABA proof.

Maximum two input frames of8192 bytes each and two output frames of4096 bytes each.
Use bounded `os.read` after polling pipe readiness, not a buffered read waiting for
EOF or an entire size. The10-second monotonic bound covers acquisition, confirmation
and observation together; maximum poll slice100ms. Parent also enforces a host
deadline and may terminate only its own observer child. Neither observer nor its
failure handling may delay or bypass existing independently owned cleanup.

The input reader binds both reads to the same finite absolute deadline, refusing
extensions or more than10 seconds initially. Acquire returns at its newline without
waiting for EOF; confirm returns only after EOF, rejecting trailing bytes. The host
must write then end its input after confirm, not leave the pipe open. Reading one
byte at a time avoids consuming confirmation before the acquisition handshake;
the control protocol is capped at two8KiB frames. Missing/late input, EOF, errors
or oversize poison the decoder. This input-only primitive does not establish the
missing native acquisition/observation lifetime bound; future orchestration must
share the same deadline. Tests use real self-owned pipes and scripted OS/time only.

## 4. Separate facts, no cleanup verdict

After confirmation, observe only the retained handles while the existing launcher
or explicit owned-stop path performs cleanup. Observer sends no stop or signal.

| Observation | Interpretation |
| --- | --- |
| pidfd IN/HUP | This thread group terminated; not its whole process tree. |
| events PRI/ERR | Notification/deactivation: seek0 and bounded reread of the same FD. ERR alone is not a fatal verdict or emptiness. |
| Fresh `populated 0` | That subtree has no live tasks at this observation; migration/repopulation/escape are not excluded. |
| EOF, ENODEV, disappeared/replaced group, invalid mask/data, timeout | Unavailable/inconclusive; never synthesize empty or reopen a replacement path. |

Parse exactly one valid populated value, tolerate other documented keys and reject
duplicates/malformed values. Keep thread-group status and cgroup status independent:
terminal+populated and live+empty are valid distinct observations, not quiescence.
Record repopulation if seen; notifications can coalesce and are not a transition log.

Output is bounded observations or a safe blocked classification, always with
`quiescenceQualified: false`. No `stopped`, task-success or reuse-permit field.
Exit0 means the observation protocol completed, not worker/task completion;
blocked/unavailable acquisition or an incomplete observation exits2. Close only
observer-owned FDs on every exit; preserve all runtime objects and private evidence.

## 5. Test-first matrix and staged commands

Synthetic acceptance red deliberately invented terminal/empty observations and
failed2 tests for missing data and terminal+populated. The first implementation
had15 stdlib self-tests covering frame fragmentation/schema/duplicates/limits/
EOF/poisoning, timestamp precision, confirmation drift, synthetic kernel tuple/
namespace/cgroup consistency, populated parsing and independent mask/result cases.
These are synthetic values, not actual FD/read/deadline/lifecycle qualification.
The next control-input red catches an inert reader returning no frame. Current
28 self-tests add real self-owned-pipe acquire/confirm/EOF, missing/truncated/extra
input, borrowed-FD preservation, blocking/nonpipe refusal, shared/expired/extended
deadlines, EAGAIN/EINTR, late data/readiness, poll/read errors and repeated wakeups.
Clock/OS scripting stays private to tests; no decoder mocks or worker handles.
After reader commit `665e5ce`, two further cases qualify the existing implementation:
real-pipe delivery of two exactly8192-byte frames across the handshake, and timeout
before any confirmation read when the shared deadline expires between calls.
The latter also checks poisoning and borrowed-FD preservation. These bring the
suite to30 tests without changing reader logic; final rerun is recorded in SPEC.
Fresh control-input ordered local gates pass, with portable201 tests/2,957 assertions and unchanged
95.88% function/91.73% line coverage. That Bun coverage does not measure this Python
module. Python syntax/self-tests and three native-disabled CLI cases pass separately.
Exact commands, red/green and limitations are recorded in SPEC; the full matrix
below remains the target, not a claim that every native case is implemented.

First a no-container red catches an inert implementation that invents terminal/
empty. Then stdlib self-tests cover both the real parsing/protocol interface and
scripted OS results; keep fake FD/syscall behavior private to those tests.

Required cases: strict frames/order/bounds/EOF; FileSink write/end round-trip;
unbound/foreign/config mismatch; keeper or wrong namespace/NSpid; PID0/stopped;
changed starttime/restart/membership; wrong mount/root/shared/replaced cgroup;
EACCES/ESRCH/ENOENT/ENODEV; duplicate/missing/invalid populated; PRI|ERR with good
versus failing reread; pidfd IN/HUP versus ERR/NVAL; live+empty and terminal+populated;
repopulation/coalescing; timeout during confirmation and repeated notifications;
FD closure after partial acquisition. Do not induce real host PID reuse, migration
or cgroup deletion to manufacture negatives.
Original FileSink qualification remains failed evidence: that source never reaches
confirmation or its subsequent missing-EOF scenario. Approved support adds a real
socketpair red/green and35 self-tests covering half-close EOF, withheld EOF/trailing/
truncated frames, descriptor identity/status/inheritability, unsupported/blocking/
unconnected sockets, non-None default timeout and metadata failures. New FileSink
qualification uses unchanged copies of the failed sender/driver with the new reader
snapshot; record actual success/withheld-EOF results separately in SPEC.
Fresh qualification now passes both cases: awaited write/end delivers confirm+EOF
with child exit0; withholding EOF yields control-timeout/exit2, not success. Both
use only synthetic child state and keep quiescenceQualified=false. The original
failed source/evidence remains intact, separate from this new source snapshot.
Admission negatives must also include recovered persisted PID despite unchanged
inspect lifecycle fields, treating StartedAt as kernel birth time, and rootless
conversion clearing an otherwise configured cgroup path/resources. These are
source-derived future cases, not tests executed by the synthetic-only core.

Proposed implementation gates: repository `bun run lint` and `bun run check`;
syntax compilation without pycache output; `python3 -I -B
research/pi/probes/p2-observer.py --self-test`; scoped trusted secret scan and
document/protected-file checks. Existing Bun lint/typecheck do not verify Python;
Python syntax/self-tests must be reported separately, not as equivalent coverage.

Only after provenance/admission tests pass and an owner approves the precise
lifecycle allowance: `bun --no-env-file run <private-host-harness>/lifecycle.ts`
with fresh private lab state/TMPDIR and the selected existing image/mount/endpoint.
The native check requires initial live/populated evidence and retained-handle
results after existing owned cleanup. Actual cgroup removal before a fresh zero
is an honest inconclusive result, not grounds to weaken the test or permissions.
Assert unchanged ID, pending action, budget1, unknown inventory and reuse/reset
restrictions. Keep native code qualification blocked on absent required checks.

## 6. Effects, rollback and next decision

Pure tests may use new private synthetic files only. Any native lifecycle remains
separately bounded/approved; no startup automation, daemon changes, create/start
replay, stopped-domain restart, delete, cgroup writes or privilege fallback.
Keep scripts/hashes/command manifests/sanitized facts in new0700 durable lab
evidence, not only ephemeral `/tmp`; never overwrite prior failures.

Rollback closes the observer child/FDs or removes its test-only integration, never
reverts inventory history or deletes evidence. Production quiescence/reconciliation
is explicitly outside this contract. Next decision: approve this synthetic-test
implementation beyond the synthetic core; resolve release-specific PID/cgroup
provenance before requesting a bounded physical gate. Synthetic completion is
not native implementation or qualification proof.
