# P2 — Active transport-peer feasibility review

Researched **2026-10-31** after owner approved the proposed source-only review.
Baseline: report32 committed as `e9cfd67`, selected Docker29.9.2/API1.56,
SDK1.4.0 uninstalled. **Outcome: no supported external correlation interface
established in the inspected sources.** This is a scoped blocker, not proof that
every possible interface is absent or that correlation is impossible.

No live request, process/proc/FD/socket inspection, containerd connection, worker
inspection, lifecycle, dependency installation or upstream source execution took
place. [Report32](32-p2-containerd-api-metadata.md)'s one-request allowance remains
consumed; configured metadata success is unchanged and is not active-peer proof.

## Question and evidence standard

Find an already-supported interface connecting **dockerd's particular downstream
client** to the server answering it, then to independently meaningful process
identity. A new client observes its own connection, not dockerd's; a target string,
version, UUID or socket address alone does not supply the missing join. Retained
process identity, handler/FD-transfer limitations and interval continuity remain
separate requirements from configuration and exclusive worker containment.

All Moby references below pin **M = `0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c`**,
including vendored dependencies. The vendor manifest records containerd2.4.2 and
gRPC1.84.0. This remains source evidence, not proof that the selected executable is
a reproducible build of M or that any particular service is running. [S1]

## Candidate interfaces and limits

| Candidate | Verified source behavior | Disposition within current limits |
| --- | --- | --- |
| Docker system API | System router registers ping/events/info/version/disk-usage/auth. `fillContainerdInfo` copies configured address/namespaces; Unix version assembly invokes the existing containerd client's Version RPC and returns version/revision. [S2, S3] | Version is more than a target string, but contains no process/lifetime identity. Neither inspected response exposes an active channel→transport→process binding. No second request proposed. |
| Containerd introspection | Server-side `Local.Server` returns UUID, `os.Getpid()` and Linux PID-namespace inode. Higher-level `Client.Server()` discards PID/Pidns and returns UUID only; the lower-level introspection service is richer. [S4, S5] | A genuine identity-related RPC exists; do **not** claim containerd cannot report a PID. Still no inspected Docker API bridge calls it through dockerd's owned client and exposes the response. A separate connection would not close that join, and self-reported PID/ns is not independently retained kernel identity. |
| Client accessors | `Client.Conn()` returns its process-local connection object. gRPC targets are configuration; constructing another client does not retrieve dockerd's object. [S5; report31] | Useful to code already in the owning process, not an external observation API. No injection, wrapper or daemon modification authorized. |
| Channelz | Vendored HTTP/2 transport records `conn.LocalAddr()`/`RemoteAddr()` in its socket entity. Collection and externally registered query service are distinct. [S6, S7, S8] | Potential transport snapshot **if** already exposed in dockerd, not automatically a reachable endpoint. Standard Channelz service/admin packages are absent from M's vendor manifest. No supported exposed service established here. |
| Debug/metrics | Debug router lists expvar and pprof handlers. Metrics listener mounts a generic metrics handler; inspected engine metrics define counters/gauges, not a downstream channel/process binding. [S9] | No qualifying witness established in these registrations/definitions. This is not an audit of all expvar publishers, collectors, extensions or transitive server registrations. No profile, trace, debug dump, metrics query or new listener approved. |
| Embedded transport | Embedded containerd serves both a Unix endpoint for tools/plugins and an in-memory endpoint for dockerd; `Dial` ignores its address argument. Client construction explicitly retains configured target while overriding its dialer. [S10] | Even a real socket/server at the configured path need not be dockerd's transport. Mode cannot be selected by address shape or warning absence. |

### Channelz is useful but not the missing proof

The baseline vendor manifest includes internal Channelz instrumentation, but not
`grpc/channelz/service`, its protobuf/conversion packages or `grpc/admin`. Its
collection state starts zero and `TurnOn` enables it. The matching upstream
**v1.84.0 tag** service enables collection in `init` and requires explicit service
registration. That upstream file is not a vendored/compiled Moby endpoint. [S1,
S7, S8] Parent re-fetched it and checked the delegate's bytes; tag-to-commit
resolution was not performed, so no immutable-commit claim is made for S8.

Transport instrumentation derives addresses from the connection returned by the
dialer rather than just `ClientConn.Target()`. That is meaningful transport data,
but a custom `net.Conn` controls address methods. The ordinary socket entity has
addresses, metrics, optional socket options/security, not a mandatory authenticated
remote PID/starttime/executable tuple. Custom security/socket-option extensions
were not exhaustively examined; no universal claim about their capabilities is
made. Transport close removes its socket entry. Separate mutable snapshots do not
atomically bind a reconnecting channel, RPC handler and retained process lifetime.
[S6] Adding/enabling a service or rebuilding/restarting the daemon is not approved.

## Explicit blocker and owner handoff

**Missing:** an established supported interface, reachable through the trusted
dockerd boundary, that identifies its actual downstream RPC responder/transport
with enough trustworthy identity and continuity evidence for the observer contract.
The richest inspected containerd response (PID/Pidns/UUID) does not supply that
external dockerd bridge; Channelz is not established as exposed and address data
alone would still be insufficient. Existing peer-vs-handler and same-UID limits
remain. No new probe, PID-file retry or broader process walk is justified here.

Next owner: decide whether to pursue a separately scoped upstream-supported
observation contract, or commission a separate architecture/ownership design
review. Neither route is selected or implemented by this report. Any design must
retain the selected runtime unless explicitly changed, handle embedded/external
mode, reconnect/restart, PID namespaces, inherited/proxied FDs and process reuse,
and qualify containment independently. Do not relax admission to make progress.

Within the approved limits, **stop blocked**: no ptrace/eBPF, FD scan, guessed
locator, supervision redesign, native observer or lifecycle. Prior64/256 bounds,
discovery/default-locator refusals and metadata-only success remain preserved.
G2, reuse/reset, quiescence and task/action completion fences are unchanged.

## Primary-source ledger

- **S1:** Moby [containerd pin](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/modules.txt#L430-L431) and [complete gRPC package block](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/modules.txt#L2097-L2182).
- **S2:** [system routes](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/server/router/system/system.go#L33-L42), [configured info](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/info.go#L255-L271).
- **S3:** [containerd commit/version assembly](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/info_unix.go#L421-L451).
- **S4:** [introspection Server response](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/github.com/containerd/containerd/v2/plugins/services/introspection/local.go#L124-L143).
- **S5:** [Conn/Version/Server accessors](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/github.com/containerd/containerd/v2/client/client.go#L852-L906).
- **S6:** [transport address/socket registration](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/google.golang.org/grpc/internal/transport/http2_client.go#L333-L379), [close removal](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/google.golang.org/grpc/internal/transport/http2_client.go#L1072-L1080), [socket fields](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/google.golang.org/grpc/internal/channelz/socket.go#L82-L106).
- **S7:** [process-local database/collection switch](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/vendor/google.golang.org/grpc/internal/channelz/funcs.go#L31-L55).
- **S8:** Matching upstream tag, **not baseline-vendored**: [Channelz enablement/registration](https://github.com/grpc/grpc-go/blob/v1.84.0/channelz/service/service.go#L22-L44).
- **S9:** [debug routes](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/server/router/debug/debug.go#L25-L33), [metrics endpoint](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/metrics.go#L14-L37), [engine metrics](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/metrics/metrics.go#L10-L67), [HTTP/gRPC dispatch and server construction](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/httphandler.go#L38-L67).
- **S10:** [two embedded endpoints](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/containerd/server/embedded/embedded.go#L3-L9), [Address/Dial](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/containerd/server/embedded/server.go#L171-L181), [startup assignment](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon_embedded_containerd.go#L18-L35), [client override](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/daemon.go#L1040-L1062).

## Collection and verification

Parent fetched24 bounded source bodies and four directory listings; four source
lookups returned404 at obsolete/guessed file locations, then exact directory/source
paths resolved the relevant metrics/embedded/platform files. Delegate reports ten
successful bodies plus three404s. Parent independently re-fetched six load-bearing
delegate files (vendor manifest, client, socket, transport, collection switch and
upstream service), all exact byte matches, and verified all ten delegate hashes.
Every source/listing used identity encoding, no redirects,20-second timeout and
262,145-byte sentinel rejecting bodies above256KiB. No source executed or vendored.

Temporary evidence under `/tmp/opencode/loom-peer-feasibility` and
`/tmp/opencode/loom-peer-delegate` retains manifests/source hashes, original delegate
note, task-start/protected hashes and scoped validation; directories0700/files0600.
Pinned Gitleaks8.30.1 was separately restored/hash-verified for secret checks;
trusted release-asset redirects only, no Loom dependency change.

Scoped validation command `python3 -I -B <evidence>/validate.py` exits0: four
document/53 private-text pinned Gitleaks scans,46 local links/anchors, seven active
sections/28 unique ADRs/canonical casing, all prior report/probe/protected-review
hashes, source manifests/bounds/independent matches, private modes and
`git diff --check`. Initial scan exits1 on two generic-api-key findings in the
starting manifest: both are verified unchanged research-document SHA256 values,
not credentials. Exact secret-value allowlist applies **only** to that manifest;
default rules scan all other text. Original redacted findings/disposition retained.
Scanner report creation used0644; corrected to0600 before successful mode gate.
Full task diff reviewed; final document hashes retained privately after recheck.
Application/typecheck/unit/integration/E2E/
coverage/dependency gates N/A for source-only documentation, not successful runtime
checks. No exhaustive audit of all custom/transitive registrations, extensions,
UUID persistence or kernel socket-option APIs; no selected-build/runtime proof.
Changes uncommitted; no push/publication or independent human sign-off.
