# P2 — Daemon-to-runtime association plan

Researched **2026-10-30**, following owner “Start” to the proposed source-only
course. **Outcome:** pinned Docker exposes its configured containerd address via
`GET /v1.56/info`. This can remove one layout-discovery uncertainty, but neither
that string nor a separately connected socket establishes dockerd's active peer.
**No live diagnostic ran.** The smallest proposed next allowance is one bounded
API metadata request, not a PID-file retry or an association/admission pass.

## Scope and fixed baseline

Retain SDK1.4.0/rootless Docker29.9.2/API1.56; SDK remains uninstalled. Moby source
below pins **M = `0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c`**, with its own
vendored containerd/gRPC client, not current upstream main. Release/artifact mapping
comes from [research24](24-p2-static-bundle-member-verification.md); this work does
not establish reproducible source/build equivalence or any current process identity.

Preserve both thread-bound failures, discovery ENOENT and the default-derived
pre-content refusal. [Research29](29-p2-default-derived-locator-diagnostic.md)'s
shared-helper exception correction is offline-only; its live refusal subtype
cannot be reconstructed. No broader process walk, alternative path, native
observer, worker/shim/runc inspection, dependency change or lifecycle is authorized.

## Corrected invariants

The [prior-art report](30-p2-process-identity-prior-art.md) previously overstated
the conclusions. Its corrected interpretation is:

- A pidfd tracks **one task**, not its descendants or the daemon's intent.
- A PID file is a locator hint, not proof of original writer or client selection.
- `SO_PEERCRED` gives credentials captured at connect/listen/socketpair time; it
  need not identify the process currently handling requests after FD transfer.
  Same mapped UID does not exclude an impostor with that UID.
- A shared cgroup proves current placement only. It does not identify which server
  a client uses, or establish an exclusive worker-domain root and migration policy.
- OpenCode has a persistent PTY registration and explicit handoff; OMP's JS tree
  helper can resolve a native process handle. Neither inspected design supplies
  the selected Docker association contract. Unread paths are not absence evidence.

Kernel API semantics are checked against maintained man-pages snapshots
[unix(7)](https://man7.org/linux/man-pages/man7/unix.7.html) and
[pidfd_open(2)](https://man7.org/linux/man-pages/man2/pidfd_open.2.html), retrieved
2026-10-30. These are mutable documentation snapshots, not installed-kernel proof.

## Source-backed chain

| Join | Pinned source fact | What it does not establish |
| --- | --- | --- |
| Startup → mode | Embedded feature precedes explicit external address; managed startup may fall back to embedded on executable-not-found. External autodetection uses socket-path `Lstat`; managed startup assigns supervisor `Address()`. [S1, S2] | Actual branch on this host; existence is not authentication |
| Selected config → client | `NewDaemon` builds `containerd.New(cfgStore.ContainerdAddr, …)` with container namespace and extra dial options. [S3] | A constructed client is not a connected peer |
| Embedded exception | Startup assigns `d.Address()` **and** `cli.containerdDialer=d.Dial`; `NewDaemon` overrides the dialer to use an in-memory pipe while retaining the address target. [S3, S4] | A socket at that address need not be dockerd's own transport |
| Ordinary client → Unix stream | Vendored client installs `dialer.ContextDialer`, appends extra options and calls `grpc.NewClient`. The Unix dialer strips `unix://` and uses `net.DialTimeout("unix", address, timeout)`. [S5, S6] | Current server process; custom dialer override still wins |
| API → configured address | `fillContainerdInfo` copies address plus containers/plugins namespaces from current daemon config, without inspecting its transport. [S7] | Active connection, actual handler, managed ownership or original launch history |
| Version gate | API router removes `Containerd` only for versions below 1.46. `/v1.56/info` retains it in this pinned source. [S8] | Field presence in the selected build until observed; no negotiation/fallback assumed |
| Client lifetime | gRPC `NewClient` does no I/O; RPCs establish connections, and channel errors can reconnect. Containerd also has an explicit reconnect method. [S5, S9] | Stable address is not stable process identity over time |

The remote libcontainerd client receives/stores the already-created containerd
client; it does not independently choose the address. The intermediate platform
wrapper was not inspected. [S10]

`SystemInfo` is a broad host response: it assembles paths, proxies, registry data,
container counts and other fields, not just containerd metadata. Selecting one JSON
field on the client does **not** make this a server-side narrow read. [S7] Any later
approval must explicitly cover receipt of the bounded full response into transient
collector memory; no raw body, error body or unrelated fields may enter logs/files.

The embedded warning depends on the feature flag; its absence does not rule out
the executable-not-found fallback. Do not select a process/transport mode by
warning text, address shape, version strings or a Docker-looking directory.

## Evidence required before association can pass

| Required evidence | Status now / failure behavior |
| --- | --- |
| Verified selected Docker endpoint and daemon lifetime | Historical guarded observations only; fresh identity/view revalidation needed under separate scope. Socket peer vs handler remains non-atomic. |
| Effective configured containerd target and namespaces | Supported API field identified in source; not fetched here. Missing/malformed field must block. |
| Actual transport branch | Embedded/custom vs ordinary Unix dial must be independently established. No adequate live branch witness established here. |
| Dockerd's active downstream transport bound to receiving endpoint | No sufficient supported read-only binding interface established by inspected source. A new probe connection is **not** this evidence. |
| Peer → expected process lifetime | Mapped PID/UID, namespace/proc view, expected ELF and retained pidfd checks; must account for listener FD inheritance/proxies and replacement. Existing candidate diagnostics have not passed. |
| Continuity | Same association during the observation interval, with restart/reconnect/replacement invalidating it; repeated strings or snapshots do not prove atomicity. |
| Exclusive containment | Original domain cgroup/root and delegation/migration/escape controls, separately qualified under the observer contract. Shared daemon/service cgroup does not qualify. |

**Current disposition: association blocked.** Source tracing closes the address
exposure question, not these live joins. Reading dockerd's FDs, tracing its RPCs,
attaching eBPF/ptrace, querying unrelated sockets or installing an observer is not
authorized and is not silently substituted. If required correlation cannot be
obtained inside a separately approved boundary, hand off that blocker before any
architecture/ownership change. No claim that all possible upstream interfaces were
exhaustively searched is made.

## Smallest future approval proposal — metadata only, not yet executable

Propose **one** read-only `GET /v1.56/info` on the previously selected Docker Unix
endpoint. Do not connect to containerd or read its PID file. No automatic second
connection, retry, version negotiation, redirects or alternate path.

### Preconditions before execution

1. Owner explicitly approves this API scope, including the transient full response;
   identifies/authorizes the exact existing Docker endpoint and filesystem view
   from trusted prior inputs, without ambient context/env/cache discovery.
2. Update SPEC for that approval; specify exact reanchoring reads using the existing
   reviewed daemon identity/peer/proc/pidfd guards. No thread/children enumeration.
   Existing endpoint→handler atomicity limitations stay explicit, not waived.
3. Test a private collector offline first, reusing the reader's helper namespace
   from research29. Do not copy the executed misclassifying collector. No collector
   has been built or tested for this proposal in this work.
4. Confirm reviewed JSON/framing/error handling can meet the bounds below. Failure
   of a precondition means **zero live requests** and a blocked handoff.

### Proposed live bounds and retained output

- At most one Unix-stream connection and one fixed GET; 15-second total internal
  deadline, 25-second outer command deadline; no signal beyond collector teardown.
- Bound response headers to 16 KiB and body to 256 KiB plus one overflow sentinel;
  request identity encoding. Reject compressed content, ambiguous HTTP framing,
  non-200, redirects, malformed/duplicate JSON keys, wrong field types and overflow.
  Bounds are proposed, not observed or relaxed if too small.
- Allowlist `Containerd.Address` and `Namespaces.Containers/Plugins` in memory.
  Validate bounded nonempty strings (address ≤4096 UTF-8 bytes, namespaces ≤256
  each), no NUL/control characters; classify unsupported transport without dialing.
  These limits are collector limits, not claimed upstream limits.
- Raw response/address/namespaces remain in transient memory only; retain safe
  booleans, stage/refusal codes, version requested, bounds, command/source hashes
  and exit result as private0700/0600 evidence. No proxy/registry/host data or raw
  exceptions. Exact endpoint retention for later use would require an explicit
  private-artifact contract, not logging a home path into research or guessing it.
- Exit success means **configured metadata obtained only**. It cannot set
  `containerdClientSelectionProven`, full runtime-chain, native admission,
  quiescence, reuse/reset or action/task completion flags. Do not proceed directly
  from metadata success to a runtime connection or candidate check.

### Future synthetic regression matrix (not implemented/run here)

| Case | Required behavior |
| --- | --- |
| Valid API1.56 Containerd object | Extract allowlisted strings; no raw body/logs, no second dial |
| Missing/empty/duplicate/malformed/oversize field or response | Fixed-code refusal, close collector handles, no fallback |
| Embedded warning present **or absent**, address looks managed | Still no branch/transport/process-selection proof |
| Stale address, endpoint replacement, proxy, inherited listener FD | Never infer current handler or dockerd's downstream peer |
| PID reuse, namespace mismatch, daemon restart/reconnect | Invalidate candidate/continuity; no PID chase or retry |
| Same-UID impostor or shared service cgroup | Never satisfy runtime association or exclusive containment |
| Injected reader Blocked vs generic exception/errno | Preserve fixed structured reason using one helper class; redact detail |
| Timeout/partial body/compression/redirect/framing ambiguity | Bounded fail-closed result; do not retain partial sensitive content |

## Immutable source ledger

All Moby URLs pin M, including vendored dependencies. Parent independently
re-fetched S3, S4, S5, S6, S7, S8 and inspected load-bearing code; five overlap
delegate bytes exactly. Delegate inspected startup and gRPC sources at the same M.

- **S1:** [Unix mode selection](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon_unix.go#L132-L148).
- **S2:** [autodetection](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon.go#L1091-L1102), [managed assignment](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon.go#L1167-L1194).
- **S3:** [daemon client and override](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/daemon.go#L1038-L1065).
- **S4:** [embedded address and custom dialer](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon_embedded_containerd.go#L18-L35).
- **S5:** [vendored client construction](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/github.com/containerd/containerd/v2/client/client.go#L136-L176), [explicit reconnect](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/github.com/containerd/containerd/v2/client/client.go#L237-L250).
- **S6:** [Unix transport](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/github.com/containerd/containerd/v2/pkg/dialer/dialer_unix.go#L30-L43).
- **S7:** [broad SystemInfo assembly](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/info.go#L44-L100), [configured address copy](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/info.go#L255-L271).
- **S8:** [API-version filtering](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/server/router/system/system_routes.go#L65-L88).
- **S9:** [gRPC lazy connection](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/google.golang.org/grpc/clientconn.go#L157-L160), [reconnect description](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/google.golang.org/grpc/clientconn.go#L663-L667).
- **S10:** [client passed onward](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/daemon.go#L1393-L1396), [remote client stores pointer](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/libcontainerd/remote/client.go#L70-L78).

## Collection and validation record

Delegate reports 12 bounded public HTTPS requests, all successful. Parent made
seven pinned-source requests (six successful, one HTTP404 at an old router path),
plus two successful bounded man7 snapshots and one failed old man-pages tag lookup
(HTTP422). All use identity encoding, no redirects, 20-second per-response timeout
and a 262,145-byte sentinel read rejecting >262,144 bytes. Parent Moby responses
range 952–70,676 bytes; manifests/hashes and task-start diff retained privately.
Local unix/pidfd manual entries were unavailable. No sources executed or installed.

Final scoped gates pass: five changed-document and12 private-text scans with
verified Gitleaks8.30.1;51 local links/anchors; seven active sections/28 unique
ADRs/canonical casing; unchanged protected review and research25–29/probe bytes;
source hashes/bounds/private modes; `git diff --check`. Full task diff reviewed;
final document hashes retained privately. Failed source/manual lookups remain
recorded, not hidden or counted as successful evidence.
Application/typecheck/coverage/dependency/native and proposed collector tests are
N/A/not run for this documentation task, not passes. Changes remain uncommitted;
no push/publication or human sign-off. G2 and all existing authority fences remain.
