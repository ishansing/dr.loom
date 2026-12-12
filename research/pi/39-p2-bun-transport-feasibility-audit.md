# P2 — Bounded Bun native FD / HTTP ownership audit

Source-only audit **2026-11-04**, baseline `d695ccb`, following owner “start with 1”.
Pins recorded Bun1.4.4 source `38afee6c84fcf48c0edb2466aa4b27d287a59c30`, not
fresh installed-version or source/build proof. Selected Docker29.9.2/API1.56,
uninstalled SDK1.4.0/providers off and all live/state/authority limits remain.
[ADR-029](../../decisions.md#adr-029---2026-10-31-runtime-ownership-and-recovery-design)
is Proposed. [Report38](38-p2-owned-platform-acquisition-design.md) identifies the
two open acquisitions: trusted executed-launch inputs and actual-request ownership.

**Outcome: stop the local workaround route.** HTTP factory gating is present, but
supported peer-credential access and end-to-end native ownership remain unqualified.
No transport adoption, implementation or claim of global Bun impossibility follows.

**Stop rule:** do not implement private-internal access, unqualified FD handoff or
a substantial custom bridge merely to make the local direction work. This audit
implements nothing, executes no upstream/app/native tests and opens no runtime or
probe sockets. Only bounded public source HTTPS requests are made.

## HTTP half: a useful extension exists, but not a credential acquisition

The selected implementation has a Node-compatible `createConnection` factory
path. A request with no explicit agent and a `createConnection` function bypasses
the default agent. The factory can return a socket immediately, or return no
socket and later invoke its callback. Callback delivery calls `onSocket`; the
outgoing implementation buffers data until a writable socket is assigned. [H1,H2]

This is a source-level candidate to delay HTTP ownership until qualification. It
does **not** itself supply Unix peer credentials, retained process identity or
native descriptor ownership. The HTTP extension is not proof the native half can
be implemented through supported interfaces.
`_send` can mark its header sent before `_writeRaw` queues it for lack of a socket;
internal header/request flags are therefore not independent wire-delivery or
not-executed evidence. Preserve transport uncertainty rather than infer replay
authority from them. [H2]

### What would and would not gate sending

| Candidate | Inspected consequence |
| --- | --- |
| Factory retains its connection and returns no socket until qualified, then calls callback once | Client receives no socket on this path until callback delivery; queued HTTP writes can then flush. Useful candidate, not executed assurance. [H1,H2] |
| Factory returns the socket before an asynchronous check finishes | Truthy returned socket is passed immediately to `oncreate`. Checking later is too late to establish before-send qualification. [H1] |
| An `async` factory simply returns a Promise | The inspected caller treats a truthy return as a socket, not an awaited qualification promise. Do not assume this is the async factory contract. [H1] |
| An async request `socket` event listener performs verification | `onSocketNT` emits/initializes the socket and then calls `_flush`; the emitter does not await the listener's Promise. It is not an asynchronous security gate. [H3] |
| Default/global agent with a custom create-only check | Agent can take a free socket without calling `createConnection`; creation-time checks are not per-operation authorization or freshness. [H4] |

`agent:false` is not shorthand for the no-agent custom-factory branch here: it
constructs an agent. Exact factory/agent routing must be tested if a future
implementation is authorized; this report changes neither option nor the current
global agent. It does not inspect or modify ambient proxy settings/environment.

## Pooling, aborts and attach

- The global agent is constructed with keep-alive enabled in source. Agent
  `addRequest` can reuse a free socket, call `reuseSocket` and assign it to the
  request, bypassing new-connection creation. [H4] A new `request(...)` invocation
  is therefore **not necessarily a new socket**. This narrows earlier reports'
  shorthand about per-call pathname dispatch; no recorded Python diagnostic's
  explicit one-connection count is changed.
- Agent `createSocket` has its own immediate-return/callback routes, and queued/
  pooled paths require explicit ownership/freshness policy. A hypothetical dedicated
  no-pool path can reduce those cases, but merely setting a flag does not supply
  credentials or handler provenance. No agent subclass, pool or reconnect code is
  proposed for implementation in this audit. [H1,H4]
- Request `signal` is passed to `addAbortSignal` then removed from options handed
  to the connector. `destroy` closes the socket already assigned to the request;
  `onSocketNT` also handles a late socket arriving for a destroyed request. A
  connector that has not yet delivered its socket still needs its own cancellation,
  deadline and ownership cleanup. These excerpts do not prove native close/abort
  conformance, and abort never establishes that already-sent effects did not occur.
  [H3,H5]
- Upgrade processing detaches the same JS socket from the agent/parser, emits
  `upgrade` with the response, socket and buffered head, then closes the request
  bookkeeping. This is the HTTP handoff, not an OS credential or FD transfer
  attestation. A qualified transport would need to preserve identity/ownership
  through that handoff and continued duplex use. [H6]

Loom's [`dockerJson`](../../src/runner.ts#L50-L119) currently calls `request`, sets
its timeout signal and ends the request without a qualification factory. Its
[`attach`](../../src/runner-launch.ts#L208-L244) independently requests upgrade,
accepts101, pauses the socket and returns it. Both paths, shared cleanup and
supervised stream lifetime would need the same future qualified ownership rule.
No current caller, validator, timeout, cleanup rule or export is modified.

## Native descriptor half and disposition

**Stop the local workaround direction on this evidence.** A useful HTTP factory
exists, and native FD ingress is real, but this pass establishes neither a supported
same-socket credential interface nor a complete public ownership/error contract
connecting a validated descriptor to HTTP and upgrade. Implementing `_handle` access
or an FFI/helper bridge would cross the agreed stop rule. This is a scoped unsupported
result, **not proof that Bun cannot support the requirement**.

### Native chain actually read

1. JS `connect({fd})` calls the private `$newRustFunction` binding; at this revision
   it lives at `src/runtime/node/node_net_binding.rs`, not the older `src/bun.js`
   candidates. The binding delegates to `Listener::connect_inner`. [N1]
2. `Listener` selects a **truthy numeric** fd; the visible selection does not select
   zero. On non-Windows it uses `Fd::from_uv`; `fdIsRawSocket` changes the Windows
   conversion only, not Linux peer authentication. [N2] Constructor int32 validation
   must not be generalized to this separate native branch.
3. `NewSocket::do_connect` handles a pathname Unix connection separately from an
   already-connected FD. FD ingress forwards the native descriptor to
   `SocketGroup::from_fd`, stores the returned native socket and invokes `on_open`.
   `BunSocketTcp` is a dispatch kind, not an `AF_UNIX/SOCK_STREAM` attestation. [N3]
4. Delegate stopped at the uws re-export. Parent read the lower module map and
   `SocketGroup.rs`, which forwards to C `us_socket_from_fd`; its final Boolean
   parameter is **ipc**, not a documented duplicate/ownership flag. [N4]
5. The inspected C path initializes its poll with the **supplied descriptor**, not
   an explicit duplicate. Success marks it nonblocking and links it to the group;
   close routes through the poll descriptor. On poll-registration failure, this C
   function frees its poll and returns null; inspected epoll poll-free only frees
   memory, not the descriptor. [N5,N6] These are narrower source facts, not a safe
   end-to-end caller close/retry rule across every upper error/reconnect path.

| Question | Bounded result |
| --- | --- |
| Same descriptor versus reopening pathname? | The C boundary uses the numeric descriptor it receives rather than explicitly duplicating it; pre-C `Fd::from_uv` conversion remains unqualified. HTTP itself need not reopen when given a socket. No end-to-end original-descriptor assurance follows. |
| Success/close ownership? | Read C/poll path stores the supplied FD and routes close through it. Caller must not assume an independent duplicate and close the number after adoption; no such implementation is authorized. |
| Failure/GC/reconnect/late abort? | One C registration failure leaves descriptor closure outside that C function. Full upper unwind, `Fd::from_uv` implementation, all native error/GC/reconnect paths and public ownership guarantees remain unqualified. |
| Unix domain/type/connectedness? | Read ingress does not explicitly verify `SO_DOMAIN`/`SO_TYPE` or supply peer credentials. No acceptance/refusal conformance for stream versus datagram/seqpacket/listener/unconnected descriptors was executed or established. |
| Native FD getter? | `get_fd` exists in native source, but that does not prove a supported Node socket credential API or transfer rule. JS `_handle` is not accepted as a public contract. [N7] |
| Peer credentials? | Read Node peer-name code returns family/address/port, not UID/GID/PID. No supported peer-credential operation was established in the inspected path; public declarations/docs were not exhaustively audited. [N7] |

Native source and HTTP factory are separate partial positives, not a qualified
transport. Pausing reads does not authenticate a peer or fix duplicate-close races.
No ABI, OS constants, FFI library, helper protocol, transport replacement, runtime
upgrade or private binding is selected. The next **owner choice** is whether to
pursue direction2's upstream-supported evidence contract, carrying these precise
requirements—not another automatic local probe or private-internals implementation.

## Unexecuted minimum acceptance cases if the native half proves viable

1. Factory refusal/error/deadline/abort delivers no HTTP request bytes; successful
   validation releases exactly the same connection, never a reopened pathname.
2. No returned socket/Promise can leak early; late callback, duplicate callback,
   callback failure and request abort cannot leak/close a recycled descriptor.
3. Every fd adoption/duplication/error/close owner is defined; Unix socket kind,
   nonblocking/close-on-exec and descriptor reuse behavior are checked natively.
4. Pool reuse/reconnect cannot inherit stale identity or authority; no automatic
   POST replay on lost reply. Attach preserves the qualified socket/head/stream
   ownership, and request completion does not invalidate or leak the hijacked stream.
5. Same-connection credentials are combined with trusted ordinary-listener/no-
   handoff/daemon process/namespace evidence, never promoted to arbitrary-handler
   attestation. Independent worker/init/OCI/cgroup/delegation/writer proof remains.

These are future requirements, not tests run here or permission to add a helper.
Trusted startup provenance remains an independent blocker even if transport works.

## HTTP source ledger

All links pin the recorded Bun source revision:

- **H1:** [factory routing versus agent](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/js/node/_http_client.ts#L195-L215), [factory return/callback](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/js/node/_http_client.ts#L419-L451), [agent factory](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/js/node/_http_agent.ts#L315-L369).
- **H2:** [buffer versus socket write](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/js/node/_http_outgoing.ts#L414-L464), [flush queued output](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/js/node/_http_outgoing.ts#L1167-L1205).
- **H3:** [socket event/initialization](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/js/node/_http_client.ts#L985-L1021), [onSocket/late cancellation/flush](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/js/node/_http_client.ts#L1053-L1103).
- **H4:** [pool reuse versus create](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/js/node/_http_agent.ts#L247-L279), [reuseSocket](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/js/node/_http_agent.ts#L566-L572), [global keep-alive default](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/js/node/_http_agent.ts#L617-L624).
- **H5:** [signal routing](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/js/node/_http_client.ts#L259-L267), [abort/destroy](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/js/node/_http_client.ts#L512-L540).
- **H6:** [upgrade detach/socket/head handoff](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/js/node/_http_client.ts#L709-L749).

## Verification and scope limits

Delegate: eight successful bodies (four narrow listings/four native sources) plus
one hash-checked reused net source, three scoped404s; all nine retained bodies fit
the256KiB ceiling. Parent independently re-fetched/matched four native bodies,
read four HTTP bodies and four lower native bodies:12 successful public bodies,
all within cap. Two lower-path guesses404 preceded the PascalCase module-map
resolution; retained failures are not claimed as absence. Sources/manifests/private
notes are directory0700/files0600; identity/no redirects/20-second operation timeout.
No over-cap body was accepted, no floating revision/current-main substitution.

### Native primary sources

- **N1:** [JS private native binding](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/js/node/net.ts#L268-L274), [native connector delegation](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/runtime/node/node_net_binding.rs#L107-L118).
- **N2:** [native FD selection/platform conversion](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/runtime/socket/Listener.rs#L1120-L1148).
- **N3:** [Unix path versus FD ingress](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/runtime/socket/socket_body.rs#L690-L729).
- **N4:** [lower module map](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/uws_sys/lib.rs#L422-L455), [from_fd C forwarding](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/uws_sys/SocketGroup.rs#L279-L300).
- **N5:** [C FD/poll adoption and failure](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/packages/bun-usockets/src/socket.c#L456-L500), [close routing](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/packages/bun-usockets/src/socket.c#L314-L339).
- **N6:** [poll initialization/free/same descriptor](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/packages/bun-usockets/src/eventing/epoll_kqueue.c#L65-L91), [poll registration](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/packages/bun-usockets/src/eventing/epoll_kqueue.c#L690-L725), [close routing](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/packages/bun-usockets/src/eventing/epoll_kqueue.c#L789-L791).
- **N7:** [native FD getter](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/runtime/socket/socket_body.rs#L3430-L3437), [Node peer address fields](https://github.com/oven-sh/bun/blob/38afee6c84fcf48c0edb2466aa4b27d287a59c30/src/js/node/net.ts#L2739-L2751).

Scoped command `python3 -I -B /tmp/opencode/loom-bun-transport-audit/validate.py`
exits0: four document/37 private-text verified Gitleaks8.30.1 scans;61 local links/
anchors/two repository code-line/26 pinned-source citation ranges;155 unchanged
tracked hashes; four HTTP/two reused/nine delegate/four lower-native source hashes,
four independently re-fetched native matches; seven active sections/29 unique ADRs/
Proposed status/canonical casing/private modes and `git diff --check`. Starting
manifest alone uses the six exact previously verified SHA256 false-positive
exceptions; default rules elsewhere, no blanket exclusion. Full task diff reviewed;
final document hashes retained and separately scanned after recheck. App lint/
typecheck/tests/coverage/dependency/native gates N/A (source documents only), not
executed ownership/cancellation/HTTP/ABI qualification. Source code is evidence,
not executed semantics on the selected binary. No global ABI/public-interface
absence claim, library/provider use, native loading/build/install, host/runtime/
artifact/process/manager/FD/socket/config/env/credential/cache/user-data inspection,
new connection, lifecycle, implementation, commit/push/publication or G2 advancement.
