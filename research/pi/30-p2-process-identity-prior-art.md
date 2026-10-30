# P2 — Process identity and PID association: prior art

Researched **2026-10-30**, public source only; corrected during the subsequently
approved association-plan work. **Outcome:** the inspected shell paths mainly
track processes spawned in that invocation; they do not establish Loom's
daemon→selected-containerd association. OpenCode's persistent PTY path does support
explicit cross-instance handoff; blanket claims of no persistence/adoption were
incorrect. Negative claims below cover inspected paths only, not whole projects.
**Recommendation:** retain the selected Docker architecture and specify its missing
association joins before another diagnostic; supervision redesign is not approved.

No runtime, PID file, `/proc`, cgroup, socket or worker was read; no upstream code
was executed, installed or vendored. Nothing here authorizes a locator attempt,
signal, container/mount change or G2 closure.

## The problem, stated precisely

Loom needs three different things that a single integer cannot supply:

| Need | Question | Fails when |
| --- | --- | --- |
| **Identity** | Is *this* process still the one I mean? | PID reused after exit (ABA) |
| **Association** | Is this process the runtime the daemon actually uses? | Stale/foreign/rewritten PID file; external or embedded branch |
| **Containment** | Which processes belong to that runtime as a group? | Grandchildren that `setsid`, or reparenting after a crash |

A retained identity handle helps track one process, **not descendant containment**.
A PID file supplies a candidate number, not either guarantee.
[Research27](27-p2-containerd-locator-contract.md) already
established that dockerd's writer is a **non-atomic `os.WriteFile(..., 0644)` of
`cmd.Process.Pid`**, published *before* health readiness, and that startup may
**reuse a live number without spawning or rewriting**. That is the concrete ABA
window: file content, process lifetime and daemon intent are three independent
facts.

## Kernel and init-system primitives

| Primitive | What it actually guarantees | Cost / limit |
| --- | --- | --- |
| **pidfd** (`pidfd_open`, `CLONE_PIDFD`) | Stable reference to one task; survives PID reuse; `pidfd_send_signal` cannot hit a recycled PID; readability signals exit | Must be obtained while the task is alive; a later `pidfd_open(pid)` still races the reuse window |
| **start time** (`/proc/<pid>/stat` field 22) | Cheap discriminator against a recycled PID | Advisory: read separately from the handle, so proc→check is not atomic |
| **cgroup membership** (v2 `cgroup.procs`) | Current membership in a kernel group, interpreted in the reader's cgroup/mount view | Needs independently established exclusive domain root and migration/delegation controls; shared membership does not prove which client uses which server |
| **`SO_PEERCRED`** | Credentials captured at Unix-stream connect/listen/socketpair time | May identify listener creator rather than current handler after FD transfer; requires PID/user-view mapping; does not identify dockerd's downstream connection |
| **`SCM_CREDENTIALS`** | Ancillary per-message credentials with socket-type and privilege rules | Distinct from `SO_PEERCRED`; does not attest daemon client selection |
| **`PR_SET_CHILD_SUBREAPER`** | Orphaned descendants reparent to the marker process instead of init, so a tree can be drained | Linux-only; the marker must be the spawner or an ancestor |
| **process group / session** (`setsid`) | One `kill(-pgid)` reaches the whole group | Escaped by any descendant that calls `setsid`; PGID itself can be reused after the leader exits |
| **`sd_notify` / `Type=notify`** | A notification protocol for service readiness and optional main-PID updates | Requires manager attribution/access policy; readiness is not downstream runtime association; Moby support was not investigated here |

systemd v262 (`systemd.service(5)`, local man page) is the clearest statement of
the industry position:

- "Note that PID files should be avoided in modern projects. Use `Type=notify`,
  `Type=notify-reload` or `Type=simple` where possible, which does not require use
  of PID files to determine the main process of a service."
- `PIDFile=` is recommended for `Type=forking` (not restricted to it); for an
  unprivileged-owned file, the documented restrictions include that
  "the PID file must refer to a process already belonging to the service", plus
  symlink restrictions for unprivileged owners. Service membership is an additional
  check, not proof of dockerd's selected containerd connection.
- `ExitType=cgroup` (v250+) keeps the unit "running as long as at least one process
  in the cgroup has not exited" — containment anchored in the kernel, not in a file.

## OpenCode (`sst/opencode` @ `872f694b05a636c51b7a6ec718fa65afef51ed32`, branch `dev`, v2.2.4)

Shell children are spawned with `cross-spawn` → `child_process.spawn` and
`detached: true` on POSIX, so each command leads its own session/process group
[OC1]. The spawner keeps a process-global `Set<number>` of group PIDs and installs a
**synchronous** `process.once("exit", killGroups)` that `SIGKILL`s each `-pid`
[OC2]. Cancellation is `SIGTERM` to the group, a `forceKillAfter` wait (3 s by
default), then `SIGKILL` to the group, with `taskkill /T /F` on Windows [OC3].
Nothing is persisted: the live record is an in-memory map of handle + PID + output
file path, and the only durable artifact is the captured output file [OC4].

The long-lived PTY daemon is a different design and the closest analogue to a
runtime Loom might attach to. It is spawned `detached: true`, `stdio: "ignore"`,
`unref()`, and registers itself in `<state>/pty/<id>/service.json` as
`{ instance_id, pid, protocol, socket, token, features }` alongside a `service.lock`
[OC5]. A client finds it by reading that file and **verifying by handshake**: `ping`
must return `pong` with matching `instance_id`, `pid` and protocol version; the
payload carries a bearer `token`; an authentication failure is treated as a stale
registration [OC6]. On restart it adopts the old daemon only through an explicit
`prepare_handoff` ticket; otherwise it `abandon()`s the directory, spawns a fresh
daemon and **orphans the old terminals** [OC7].

In the inspected JS shell spawner/PTY client paths, no `SO_PEERCRED`, pidfd or
cgroup binding was observed; Rust daemon internals remain unverified.
The `pid` in `service.json` is checked only against what the daemon *itself* echoes
back over the socket [OC6] — it is a self-report, not a kernel attestation. `opencode
serve`'s HTTP discovery was **not read** and is unverified here.

## OMP (`can1357/oh-my-pi` @ `6a86df8539fccf3ad7818081266e554022fc21bc`, `main`)

OMP is the Pi-derived harness named in the request. Its inspected native process
implementation uses pidfds; the JS tree helper also invokes the native API.

- **Shell tool** uses a native Rust `pi-shell` (brush-based) over N-API, not a JS
  spawn API (delegate-read; see Sources). That crate's `Process::from_pid` opens a
  **pidfd then records start time**, signals through `pidfd_send_signal` and awaits
  exit via pidfd readability [OMP1]. This is not evidence of atomic `CLONE_PIDFD`
  acquisition at the kernel spawn boundary. A `SpawnRegistry` records PIDs/PGIDs
  created in this run, and
  liveness is probed through each entry's pinned handle [OMP2].
- **LSP/DAP/exec** use `Bun.spawn` via `ptree.spawn`, with `detached` passed straight
  through and an optional Linux subreaper wrapper that calls `prctl(36, 1, …)` and
  drains adopted grandchildren before exiting [OMP3]. Cancellation attempts
  `Process.fromPid(this.proc.pid)` and native termination, falling back to direct
  numeric/group signals. Thus the earlier categorical "no pidfd for LSP/DAP" claim
  was unsupported; the JS wrapper does not establish spawn-atomic acquisition.
- **Cancellation** is a two-wave tree terminate in both stacks: `SIGTERM` to the
  process group and every live descendant (children first), a grace wait (1 s
  default), then a **re-walked** `SIGKILL` wave so grandchildren spawned during the
  grace window are caught [OMP4]. A dead-leader escape hatch sends `SIGKILL` to the
  inherited `-pid` when the leader exited but a pipe-holding descendant keeps the
  group alive [OMP5]. A self-PGID guard refuses `pgid <= 0` and the harness's own
  group so a sweep cannot kill the harness [OMP6].
- **Crash safety** is forward-looking only: a worker polls the parent PID and
  `SIGKILL`s itself when the parent dies or its PPID *changes* (reparenting is
  detected by change, not by PPID 1, because OMP is often PID 1 in containers)
  [OMP7]. The delegate describes shell cleanup on drop; that is not evidence of
  cleanup when the harness receives SIGKILL and destructors cannot run.
- **Inspected child tracking is in memory.** No restart-adoption contract was
  established in these paths; unread LSP mux/daemon code prevents a project-wide
  absence claim. LSP `initialize.processId` identifies the client process, not the
  server's kernel identity; DAP's parsed TCP port is also not such identity [OMP8].

OMP's own test suite documents the hazard Loom has been chasing: regression #7452
is a **recycled PID** making the harness appear as a false descendant of a
just-spawned child, so a cancellation sweep `TerminateProcess`-ed the harness itself
and killed the session with no exit record [OMP9]. The fix is a protected-PID set
containing only the harness plus subtree pruning — a mitigation, not an identity
proof, and it exists only because the tree walk trusts a numeric parent map.

## Comparison

| Axis | Moby/dockerd (pinned, research27) | systemd v262 | OpenCode | OMP | Loom today |
| --- | --- | --- | --- | --- | --- |
| Spawn | supervisor `exec.Command` child | `Type=simple`/`notify`/`forking` | `cross-spawn` + `detached`, PTY daemon `unref` | native Rust shell + `Bun.spawn`, optional subreaper | this diagnostic concerns existing daemon/runtime, not worker launch |
| Track | `cmd.Process` handle + PID file | unit state + cgroup | in-memory map/set; `service.json` for daemon | in-memory/native handles; JS helper can resolve native handle | daemon guards implemented; containerd locator refused before content |
| Cancel | kill child, remove file/socket | `KillMode`, cgroup stop | `SIGTERM` group → 3 s → `SIGKILL` group | two-wave tree kill, re-walked, self-pgid guard | out of scope |
| Orphan / restart | monitor restarts; stale live number accepted without spawn | cgroup tracks until last process exits | exit hook only; daemon adopted via handoff ticket, else abandoned | watchdog suicide; otherwise none | unknown |
| Re-identify after restart | file read + `Alive`, not identity proof | service-manager lifecycle, not downstream selection | not established (shell); explicit PTY handoff | not established; mux unread | no qualified containerd candidate |
| Kernel identity | no downstream kernel identity shown by locator | cgroup and service rules | not observed in inspected JS paths | native pidfd + starttime; fallback numeric signals | guarded daemon proc/pidfd observations; downstream association open |
| Containment | process only | cgroup | process group | process group + descendant walk + subreaper | unknown |

## Gaps that no source closes

1. **No inspected harness path establishes Loom's required downstream binding.**
   OpenCode's persistent daemon registration contains a PID and supports handoff;
   this is not a transferable Docker/containerd association protocol. Do not turn
   missing coverage of restart code into a project-wide absence claim.
2. **A PID file cannot be verified as written by the daemon.** Even a perfect
   reader proves only "this file names a live process matching the expected shape".
   Neither prior-art harness nor systemd's `PIDFile=` solves this; systemd sidesteps
   it by requiring cgroup membership.
3. **`detached`/process-group kills do not contain daemonized grandchildren**, and
   PGIDs are themselves reusable after leader exit. OMP's dead-leader branch [OMP5]
   is a workaround for exactly this, and it still trusts `-pid`.
4. **Handshake and peer credentials answer different questions.** OpenCode's
   registration token adds authentication under its file/secret trust model;
   `SO_PEERCRED` alone cannot distinguish a legitimate server from an impostor of
   the same mapped UID, or prove dockerd selected that connection.
5. **`pidfd_open(pid)` after the fact is still racy.** It narrows the window; it
   does not prove the number's historical provenance. A verified spawn-bound
   acquisition addresses identity; cgroup membership is not an atomic replacement
   for that binding and does not itself prevent migration or escaped descendants.

## Recommendation (proposal only)

Not authorized, not scheduled, and not a substitute for the open G2 work.

1. **Keep the selected Docker runtime.** Supervising Docker would change ownership,
   startup and recovery; it is not a small identity fix and is not authorized.
2. **Separate the joins:** trusted daemon → effective selected client endpoint →
   live transport peer → retained process identity. Add namespace/view and reconnect
   rules; no individual PID file, peer credential or cgroup observation closes all.
3. **Qualify containment independently.** An exclusive original cgroup root with
   delegation/migration controls is different from the daemon's shared service
   group. Neither a process handle nor a self-PGID guard proves quiescence.
4. **Design restart recovery explicitly.** Persist identifiers/evidence only under
   the existing recovery contract; a durable PID must not become action authority.
   The [association plan](31-p2-daemon-runtime-association-plan.md) specifies the
   next evidence boundary; no live attempt follows from these recommendations.

## Sources

Pinned and parent-verified (bounded reads, identity encoding, no redirects):

- [OC1–OC3] `packages/util/src/cross-spawn-spawner.ts` — `groups` set, `killGroups`,
  `detached` registration, `kill(-pid)`, `SIGTERM`→`forceKillAfter`→`SIGKILL`.
  [Exact source, registration](https://github.com/sst/opencode/blob/872f694b05a636c51b7a6ec718fa65afef51ed32/packages/util/src/cross-spawn-spawner.ts#L301-L337),
  [signals](https://github.com/sst/opencode/blob/872f694b05a636c51b7a6ec718fa65afef51ed32/packages/util/src/cross-spawn-spawner.ts#L377-L431).
- [OC5–OC7] `packages/core/src/persistent-pty/daemon.ts` — `Registration` schema,
  `discover`, `ping`/`pong` comparison, `service.lock`, `detached`+`unref`,
  `abandon`, `prepare_handoff`.
  [Exact source, discovery](https://github.com/sst/opencode/blob/872f694b05a636c51b7a6ec718fa65afef51ed32/packages/core/src/persistent-pty/daemon.ts#L206-L250),
  [handoff](https://github.com/sst/opencode/blob/872f694b05a636c51b7a6ec718fa65afef51ed32/packages/core/src/persistent-pty/daemon.ts#L367-L441).
- [OMP1–OMP6, OMP9] `crates/pi-shell/src/process.rs` — pidfd/start-time struct,
  `pidfd_send_signal`, `terminate_tree_impl` two waves, `kill_process_group`
  self-pgid guard, `SpawnRegistry`, `host_protected_pids` and the #7452 test.
  [Handle acquisition](https://github.com/can1357/oh-my-pi/blob/6a86df8539fccf3ad7818081266e554022fc21bc/crates/pi-shell/src/process.rs#L32-L47),
  [termination](https://github.com/can1357/oh-my-pi/blob/6a86df8539fccf3ad7818081266e554022fc21bc/crates/pi-shell/src/process.rs#L833-L890),
  [guard](https://github.com/can1357/oh-my-pi/blob/6a86df8539fccf3ad7818081266e554022fc21bc/crates/pi-shell/src/process.rs#L1010-L1044).
- [OMP3–OMP5] `packages/utils/src/ptree.ts` — subreaper script
  (`prctl(36, 1, …)`), `Bun.spawn` with `detached` passthrough, `#signalChild`,
  dead-leader `kill(-pid)`, subreaper sweep bounds.
  [Subreaper](https://github.com/can1357/oh-my-pi/blob/6a86df8539fccf3ad7818081266e554022fc21bc/packages/utils/src/ptree.ts#L29-L93),
  [native-resolution and fallback](https://github.com/can1357/oh-my-pi/blob/6a86df8539fccf3ad7818081266e554022fc21bc/packages/utils/src/ptree.ts#L394-L441).

Kernel API clarification: maintained Linux man-pages
[unix(7)](https://man7.org/linux/man-pages/man7/unix.7.html) (`SO_PEERCRED` and
`SCM_CREDENTIALS` are distinct) and
[pidfd_open(2)](https://man7.org/linux/man-pages/man2/pidfd_open.2.html).
Bounded snapshots retained on 2026-10-30; mutable documentation, not a pinned
kernel revision or evidence about the installed kernel. Local unix/pidfd manual
entries were unavailable; one attempted old man-pages tag lookup returned HTTP422.

Delegate-read at the same pinned SHAs, **not** re-read by the parent, and therefore
reported as unverified here: OpenCode `packages/core/src/shell.ts` (the `detached`
spawn request, output-file retention), OpenCode `packages/core/src/persistent-pty/index.ts`,
OMP `packages/coding-agent/src/exec/bash-executor.ts`, `lsp/client.ts`,
`dap/session.ts`, `subprocess/parent-watchdog-worker.ts`. OpenCode `opencode serve`
HTTP discovery and both Rust daemon/mux internals were not read at all.

Moby path/writer semantics are not re-derived here; see
[research27](27-p2-containerd-locator-contract.md) and
[research21](21-p2-moby-pid-cgroup-trace.md). systemd evidence is the locally
installed `systemd.service(5)` from systemd 262 (`262.1-1-arch`).

Corrections and current documentation validation are recorded in
[research31](31-p2-daemon-runtime-association-plan.md). No prior-art claim changes
the selected runtime, grants cleanup authority or constitutes a live pass.
