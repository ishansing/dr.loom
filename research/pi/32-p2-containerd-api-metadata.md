# P2 — Bounded containerd API metadata diagnostic

Executed **2026-10-30**, following owner “commit and start”. Prior-art and
association-plan work was committed as `1fdbf67` before this slice.
**Outcome: one `/v1.56/info` request succeeds, exit0, configured metadata only.**
The address is classified as an absolute Unix path; containers/plugins namespace
strings validate. No exact strings or raw API body were retained or exposed.
Dockerd's actual downstream connection, transport branch and runtime peer remain
unproved. G2 and all admission/completion/reuse/reset fences remain unchanged.

## Approval, inputs and boundary

Owner selects [research31](31-p2-daemon-runtime-association-plan.md)'s proposed
single metadata request, including transient receipt of the full bounded API
response. Seven active SPEC sections and ADR-028 updated before collector work.
This broad API can cause daemon-internal read-only information queries (for example
image/plugin counts); it is not claimed to perform no internal runtime work. The
collector's deadline does not prove all daemon-internal work stopped afterward.
Reuse the controller-view Docker Unix endpoint already exercised in research29:
the same fixed controller-UID selection, not Docker context/environment/cache
discovery. Do not derive a containerd path from defaults or a PID-file number.

Private0700 key `containerd-api-info-tko7v15g` copies research29's corrected offline
collector as an anchor-helper module, reader/helpers and verified archive-member
input, all0600. The historical collect() functions are **not invoked**; only pure
identity/namespace/hash and trusted-directory helpers are reused. All modules use
the reader's single `Blocked` class. Input/source/protected-document hashes retain
the provenance of these copies; prior collectors/results remain unchanged.

Allowed live reads are limited to controller proc-self and namespace inode views,
selected Docker endpoint/parent metadata and ACLs, one peer's proc stat/owner/ns,
pidfd/own fdinfo and retained dockerd ELF link/size/hash. Endpoint parent components
are opened without symlink following and checked/rechecked for authority/ACL and
replacement. The connection's peer selects **one** daemon, never a process walk.
Expected dockerd ELF bytes come from the already verified member snapshot, not a
new package/source download or assumed version match.

The checks run before the GET and repeat after response parsing: unchanged endpoint,
peer credentials, daemon proc identity/owner/namespaces, proc-to-pidfd numeric view,
retained executable identity/bytes and liveness. This narrows observation races;
it does **not** atomically bind listener creator, current request handler, proc
snapshot and pidfd. No direct daemon argv/env/root/config, tasks/children, containerd
process/socket, worker/shim/runc, cgroup-file, provider/SDK or credentials/cache
inspection by the collector.

## Test-first and collector policy

`python3 -I -B <evidence>/test.py` first exits1 at the deliberately unimplemented
bounded-response parser on valid synthetic input. Original red source/test/log and
hashes are preserved. After implementation, compile and the full isolated tests
pass. Additional development failures (a test-parenthesis typo and missing read-file
flush adapter) were corrected offline before preflight; they caused no live access.

The collector uses installed Python3.15.2's standard HTTP response header parser
with bounded strict line handling; body decoding accepts only bounded exact
Content-Length or strict chunked framing. Metadata/framing has a16KiB aggregate
ceiling, body a256KiB ceiling. Declared oversize lengths/chunks are rejected before
allocation; no close-delimited reads, raw spills or body overreads. Chunk extensions,
trailers, obsolete header folding, duplicate headers, compression, non-200/redirect,
ambiguous framing, partial data and invalid JSON refuse. These deliberately strict
compatibility limits are not relaxed on a valid-but-unsupported response.

Only `Containerd.Address` and the two namespace strings are inspected for output
classification, in transient memory. Nonempty address≤4096 UTF-8 bytes and each
namespace≤256 bytes are required; controls/surrogates/wrong types/duplicate JSON
keys/non-JSON constants refuse. Unrelated host fields may be received by this broad
API call but are neither interpreted for the result nor exposed/persisted.

Offline regression matrix passes:

| Tests | Scope |
| --- | --- |
| Content-Length/chunked valid response and exact body ceiling | Synthetic in-memory response bytes only |
| Header/body/length/framing/status/compression/truncation/trailer refusals | No live socket or HTTP call |
| Malformed/duplicate JSON, missing/wrong/empty/oversize/control fields | Fixed-code failures; safe allowlist output |
| Embedded warning present/absent, unsupported transport string | No inferred branch, peer or authority |
| Shared reader exception, generic error and errno classification | Precise fixed reader reason; no raw exception details |
| Mocked success, pre-request anchor/endpoint refusal, post-response identity change | At most one connect/GET, no raw synthetic marker output, no authority promotion |
| Existing helper/parser/identity/hash/tree-boundary self-tests | Synthetic files only, not live proc/task enumeration |

Live-path AST review admits only the specified helper calls and one connect/sendall;
no discovery walk, signal, subprocess, launch/locator metadata or runtime follow-up.
Compile/offline regressions/input/protected hashes and pinned secret preflight pass
before execution. SIGALRM bounds only the collector at15 seconds; outer command
timeout25 seconds. A pre-dispatch marker consumes the allowance, preventing retry.

## Actual command and safe result

`python3 -I -B <evidence>/check.py` exits **0**, one Unix connection and one fixed
`GET /v1.56/info`, requesting identity encoding and connection close:

```json
{
  "result": "configured-containerd-metadata-only",
  "stage": "complete",
  "socketConnections": 1,
  "httpRequests": 1,
  "apiVersionRequested": "1.56",
  "containerdMetadataObtained": true,
  "addressTransport": "unix-path",
  "namespaceFieldsValidated": true,
  "daemonIdentityRechecked": true,
  "atomicHandlerOrProcPidfdBindingProven": false,
  "containerdClientSelectionProven": false,
  "activeFullRuntimeChainProven": false,
  "nativeObserverOrLifecycle": false,
  "workerShimRuncInspection": false,
  "locatorRead": false,
  "launchMetadataRead": false
}
```

The raw response/address/namespaces exist only transiently and are discarded; no
raw stdout/stderr/debug/HTTP log or endpoint artifact is retained. Command/source/
input/test/result identities and safe result JSON are retained as private evidence.
Collector-owned FDs/socket/timer close on exit. No follow-on connection or retry.

## Disposition and remaining blocker

Configured-address exposure is now observed on the selected API, not just predicted
by source. This does not establish effective ExecRoot/startup configuration,
managed/external/embedded mode, actual runtime process or namespace association.
In particular, [research31](31-p2-daemon-runtime-association-plan.md)'s embedded
custom-dialer and reconnect caveats are unchanged. No raw address was retained for
later use; an exact private retention/use contract would require owner approval.

**Stop here.** Next work would need a separately scoped way to correlate dockerd's
actual transport with its receiving endpoint, or an explicit blocker/design
decision if that cannot be obtained safely. A separately probed socket, matching
ELF/PID, same-UID credentials or shared cgroup cannot substitute. No ptrace/eBPF,
FD scan, larger task bound, native observer, supervision redesign, permission or
container/workspace/runtime lifecycle change follows. Original thread/discovery/
locator refusals remain immutable and are not converted to passes by this success.

Final scoped gates pass: four document/17 private-text verified Gitleaks8.30.1
scans;46 local links/anchors; seven active sections/28 unique ADRs/canonical casing;
protected research25–31/probe/review bytes unchanged; copied source/input/intended
red/test/command/result hashes and private modes; isolated compile/full offline
regression and `git diff --check`. Full diff reviewed; final document hashes
retained privately. Actual exit0 remains metadata-only, not runtime association.
Application/native/typecheck/coverage/dependency gates N/A to this
private diagnostic/document slice, not fresh passes. New notes uncommitted; no
push/publication, phase advancement or independent human sign-off.
