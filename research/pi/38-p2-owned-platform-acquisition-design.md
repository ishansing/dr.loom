# P2 — Owned-platform acquisition design: conditional construction and blocker

Design/source review **2026-11-04**, baseline `3eab2ec`. Owner “commit and continue”
commits [report37](37-p2-owned-runtime-evidence-contract.md), then continues the
owned-platform acquisition design, not upstream modification or implementation.
[ADR-029](../../decisions.md#adr-029---2026-10-31-runtime-ownership-and-recovery-design)
remains Proposed. Selected Docker29.9.2/API1.56, uninstalled SDK1.4.0/providers off,
current runtime/data/history and independent worker/cgroup gates are unchanged.

## Decision summary

**No drop-in acquisition mechanism is established for the existing runtime.**
There is a conditional, narrower **owned-launch construction** worth distinguishing
from retrospective discovery: a reviewed rootless launch with one ordinary
dockerd-created Unix listener, effective embedded startup, and validation of each
actual operation's still-owned connection before sending request bytes.

This construction is not implemented, provisioned or qualified. It still needs
trusted executed-launch/input provenance, actual handler/namespace/descriptor
continuity and a selected transport implementation exposing those checks on the
same connection. Manager metadata alone cannot fill those requirements. Do not
repeat generic metadata probes, enable embedding or introduce a proxy to pretend
the gaps are closed. This is a scoped design blocker, not proof of impossibility.

## Why ordinary and inherited listeners are different

Pinned Moby `0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c` has distinct branches:

1. `loadListeners` reads the effective `Hosts` entries, splits their protocols,
   and calls `listeners.Init`. [M1]
2. The `unix` branch calls `NewUnixSocket`; the `fd` branch calls activation
   listener acquisition. They are not interchangeable identity constructions. [M2]
3. For an ordinary filesystem Unix address, the vendored helper unlinks an old
   path, creates `AF_UNIX/SOCK_STREAM`, marks close-on-exec, binds it, applies
   permissions before `listen`, and creates a `net.FileListener` duplicate in the
   same process. The command's HTTP server serves the returned listeners. [M3,M4]
4. The `fd` branch obtains inherited listeners through activation. Their creator
   need not be the current HTTP handler. Initial credential observations therefore
   cannot substitute for an ownership/handoff proof. [M2] [Existing kernel limits](30-p2-process-identity-prior-art.md#kernel-and-init-system-primitives)
   still apply; no new Linux primitive is claimed to identify arbitrary FD handlers.

The ordinary source path gives a **positive construction to qualify**, rather
than relying only on a socket pathname or credential number. It does not prove
the selected host uses that path, exclude every later descriptor transfer or
proxy, or attest a modified executable. `FileListener`'s same-process duplication
is not itself a cross-process handler handoff; it also does not authorize an FD
scan or make all future handoffs impossible.

Rootless launch adds an outer RootlessKit parent/child supervisor before inner
`exec dockerd`, with `/etc` and `/run` copy-up and environment-selected executable/
flags. [M5] The manager's launched PID and RootlessKit childPID cannot simply be
relabeled dockerd. The proposed ordinary endpoint must be proved to denote the
same object in controller/daemon views; no host path is selected or guessed here.

## Candidate acquisition sequence — inactive

This is the required order for a future separately approved construction, not a
script, unit file, new collector protocol or permission to inspect the host.

### A. Bind executed launch, not just desired configuration

The trusted operator/platform would provision a **dedicated** launch, separate
from the current backend. Its reviewed input manifest must cover:

- Exact executable artifacts and wrapper/RootlessKit/dockerd chain, build inclusion
  and applicable source; executable resolution, inherited environment and all
  configuration/flag/default inputs affecting mode, paths, runtimes and limits.
- Explicit effective embedded selection, no uncontrolled fallback/ambient config,
  one ordinary filesystem Unix listener and no socket activation/TCP/proxy or
  cross-process listener/accepted-FD handoff in the admitted construction.
- Fresh approved private endpoint/data/state/workspace topology and verified mount/
  proc/namespace views; all touched paths, including default shim state paths, plus
  required delegation/resource enforcement. No existing metadata/storage reuse.
- Trusted evidence connecting that **executed invocation** to the reviewed inputs
  and retained actual daemon identity. A signed file/hash/unit name is only a
  desired-input reference without this join; an observation of argv is not proof
  that a mutable config was read with those contents at startup.

The existing trust model includes the operator account and reviewed host/kernel.
This is not adversarial same-host-operator attestation or a new signature scheme.
It must still exclude untrusted workers from all launch/evidence/manager/runtime
controls and refuse unrelated same-UID responders. Exact supported provenance
capture and installed-manager applicability remain unestablished.

### B. Qualify the actual connection before any effect bytes

The responsible backend/transport module would own the actual connected socket
through credential/identity checks, request send, response parse and close/hijack:

1. Create only the operation's intended connection; no preliminary successful
   probe may authenticate a later pathname re-open. A connection attempt is not
   worker execution, but any future use still needs its own approved scope.
2. Before sending HTTP headers/body, validate same-connection peer credentials
   together with retained live process/executable/namespace/view evidence and the
   proved ordinary-listener/no-handoff construction. Credentials alone are not the
   current-handler proof. Unknown/recycled/dead/mismatched identity refuses.
3. Retain ownership of **that** descriptor; an independently reconnected HTTP
   client, transparent retry, pooled different connection or an unproved FD transfer
   breaks the construction. Every newly used connection needs qualification.
4. Apply the same rule to preflight/inspect reads, create/start/stop effects and
   the separate attach/hijack path. Never preserve a pathname-only cleanup escape
   hatch. Preserve the existing operation-specific ownership/config/authority gates.
5. If identity changes or connection errors after bytes may have been sent, block
   subsequent dispatch and preserve uncertain outcomes. Sampled availability is not
   identity; no socket abort or process exit proves the effect did not occur.

This describes how standard Unix credential/retained-identity checks could be
useful **with** launch construction; it does not claim they become stronger kernel
attestations. Existing [`dockerJson`](../../src/runner.ts#L50-L119) and
[attach/start/cleanup caller](../../src/runner-launch.ts#L328-L449) do not expose
this lifecycle. A supported same-descriptor hook/native binding/transport ownership
mechanism for the selected application runtime has **not been established** here.
No dependency, Python bridge, custom proxy, native helper or replacement transport
is selected or authorized. Type names/generation hashes cannot implement the join.

### C. Preserve independent worker and recovery proofs

Even if A/B are qualified later, report37's immutable new-domain binding, no legacy
backfill/rebind, separate stop-only recovery and unknown/pending/budget/reuse/reset
fences apply. Embedded mode removes a separate-containerd process join, not the
init/OCI/original-cgroup/delegation/retained-worker/writer-domain joins. Manager
unit/cgroup state is not all-writers-gone evidence.

## Manager-supported metadata: reference evidence and limits

Official **reference-only systemd v258** resolves through annotated tag
`009c4c9a7d95db221e4b9640ebcc34b3c6c8066a` to commit
`781d9d0789379d1ea1f2ecefb804d41e9c8b6c38`. This is not a selected/installed
version claim, upgrade proposal or independently verified tag signature.

- D-Bus `ExecStart` describes the manager's configured command list/status;
  `MainPID` exports the designated current main-process number, while `ExecMainPID`
  comes from separate execution-status storage. Neither is an immutable inner-
  dockerd handle, effective child configuration or FD-handler attestation. [S1,S2]
- `Type=simple` may report startup before executable invocation; `Type=exec`
  waits for the initially invoked executable, not completion of its own startup
  or later inner target initialization. A successful rootless wrapper exec is
  not effective embedded-mode proof. [S3]
- Properties can corroborate a trusted launch when the manager connection/unit
  and observation lifetime are separately authenticated. Nothing in these
  inspected records provides an atomic snapshot joining files, wrapper/inner
  execution, descriptor ownership and daemon state. Keep that evidence named
  **manager launch record**, not launch attestation.
- Exact manager Unit `InvocationID` mapping/renewal, unit lifecycle signals and
  bus-ownership validation were not established. Delegate refused the oversized-
  for-remaining-budget `dbus-unit.c` response before body consumption. This is a
  scoped unknown, not a claim that the supported fields/contracts do not exist.

Delegate fetched eight bodies/189,728 bytes, retained report/manifest but not raw
source bodies, and used an unnecessarily strict cumulative256KiB budget. Parent
independently re-fetched/matched/retained the two revision bodies plus three
load-bearing source bodies [S1–S3]; other delegate reference claims are not used
as verified acquisition mechanisms. A guessed invocation-doc path404 is preserved.
Delegate's actual directory is `loom-acquisition-delegate0700` (literal suffix),
mode0700/files0600. It disclosed a harness-spooled excerpt outside its directory;
no absolute confinement claim is made about automatic harness storage.

No installed manager version or live unit/configuration property was queried.

## Selected-runtime transport feasibility: bounded source check

Recorded Bun1.4.4 revision `38afee6c8` resolves to
`38afee6c84fcf48c0edb2466aa4b27d287a59c30` in official Bun source. This resolves
the recorded short reference only; it does not freshly attest the installed
executable or prove source/build equivalence.

- Inspected `node:net` accepts numeric `fd` options and has distinct constructor
  and `connect({fd})` paths. Constructor comments explicitly warn that general
  network-handle adoption requires native support; the connect path delegates
  FD handling to a native binding. Accepting a number is not proof of safe
  connected-network-descriptor handoff or ownership/duplication semantics. [B1]
- This read JS implementation did not establish a public `SO_PEERCRED`/retained-
  peer/actual-request validation hook. Its `_handle`/native machinery must not be
  used as a stable public contract just because it is visible in source. Native
  FD adoption internals, `node:http` agent/hijack integration and full public
  socket declarations were not audited; no project-wide absence claim follows.
- `bun:ffi` declares `dlopen` and experimental C compilation. These are possible
  native-integration primitives, not an existing identity-qualified HTTP transport.
  They do not resolve ABI/cancellation/deadline/descriptor ownership, pidfd/proc
  association or HTTP/attach reuse by themselves. No library was loaded or compiled,
  and no FFI/helper/dependency is selected. [B2]

The373,514-byte `bun.d.ts` was not fetched after its directory entry exceeded
the256KiB body ceiling; guessed `docs/networking/tcp.mdx`404 is recorded without
substituting current main. Two smaller source bodies were read. No limit increase,
source execution or live socket experiment was used to cover those unknowns.

## Future faults that distinguish a real construction from a renamed probe

| Fault / missing evidence | Required future result |
| --- | --- |
| Desired unit matches, but executed input/build/inner handler cannot be joined | Block before operation bytes; do not adopt current backend by name. |
| Socket activation/inherited listener, proxy, or unknown FD handoff | Ordinary-listener construction inapplicable; refuse, not broaden credentials assumptions. |
| Path replaced after one successful check | Same owned connection does not silently reopen by path; every replacement/new connection requalified or refused. |
| Transparent reconnect/retry, pool member change or separate attach socket | Qualify actual selected connection; no carry-over boolean or blind POST replay. |
| Service failure with known process; reload/namespace/runtime policy drift | Distinguish availability failure from identity validity; close affected admission, preserve uncertainty and require applicable requalification. |
| Controller/manager/daemon restart and old inventory | Reconstruct no capability from stored PID/path/generation; same-invocation proof needed, otherwise preserve quarantine and stop. |
| Daemon/server exits while worker survives | No fence release, task completion or workspace reuse; retain independent worker-domain proof. |

All cases are **unexecuted**. No library/version upgrade or transport implementation
is justified merely by listing these cases. Existing architecture and admission
contract remain operative; this candidate does not bypass missing physical gates.

## Primary-source ledger

- **M1:** [effective host iteration and listener initialization](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon.go#L979-L1053).
- **M2:** [ordinary versus activation branches](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/listeners/listeners_linux.go#L19-L59), [activation acquisition](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/listeners/listeners_linux.go#L62-L107).
- **M3:** [filesystem unlink/dispatch](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/github.com/docker/go-connections/sockets/unix_socket.go#L81-L98), [socket/bind/permissions/listen/same-process duplicate](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/github.com/docker/go-connections/sockets/unix_socket_unix.go#L63-L145).
- **M4:** [serve returned listeners](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon.go#L372-L407).
- **M5:** [rootless executable/namespace/wrapper path](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/contrib/dockerd-rootless.sh#L175-L255).
- **S1:** [reference manager PID/command properties](https://github.com/systemd/systemd/blob/781d9d0789379d1ea1f2ecefb804d41e9c8b6c38/src/core/dbus-service.c#L351-L381).
- **S2:** [reference execution-status/command vtable macros](https://github.com/systemd/systemd/blob/781d9d0789379d1ea1f2ecefb804d41e9c8b6c38/src/core/dbus-execute.h#L9-L24).
- **S3:** [simple/exec startup boundary](https://github.com/systemd/systemd/blob/781d9d0789379d1ea1f2ecefb804d41e9c8b6c38/man/systemd.service.xml#L164-L193), [initial-exec versus program initialization](https://github.com/systemd/systemd/blob/781d9d0789379d1ea1f2ecefb804d41e9c8b6c38/man/systemd.service.xml#L275-L290).
- **B1:** [Bun FD option/constructor paths](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/js/node/net.ts#L1976-L2074), [FD connect/native path](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/js/node/net.ts#L2304-L2355).
- **B2:** [Bun FFI library loading/experimental compilation declarations](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/packages/bun-types/ffi.d.ts#L565-L626).

## Disposition and verification

**Current attach workflow: blocked. Conditional dedicated construction: not
implementation-ready.** The specific missing acquisitions are executed-launch/
input provenance bound to actual inner daemon, and selected-runtime ownership/
validation of the actual request descriptor. Manager facts and listener source
semantics are useful prerequisites, not a completed acquisition design.

`python3 -I -B /tmp/opencode/loom-acquisition-design/validate.py` exits0: four
document/26 private-text verified Gitleaks8.30.1 scans;60 local links/anchors/two
repository code-line/14 pinned upstream citation ranges;154 unchanged tracked-file
hashes;14 retained source/reference hashes/five independent manager/ref matches;
seven active sections/29 unique ADRs/Proposed status/canonical casing, private modes
and `git diff --check`. Starting manifest alone uses the six previously verified
exact SHA256 false-positive exceptions; default rules elsewhere. Full task diff
reviewed; final document hashes retained privately and separately scanned after
recheck. Reference-only capability, unretained delegate source/spool limitations,
refused files and docs404 are not turned into passed checks. Application lint/
typecheck/tests/coverage/dependency/native gates N/A (design/source documents only),
not executed compatibility, admission or containment qualification. This review
authorizes no additional research scope, installation, collector/proxy, native
observer, manager/unit changes, artifact/runtime inspection, new connection,
provisioning, lifecycle, mode activation, spending, commit/push/publication or G2
advancement. Stop rather than improvise unsupported attestation or a custom bridge.
