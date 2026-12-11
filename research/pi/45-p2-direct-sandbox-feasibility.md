# P2 — WP-0a direct-sandbox feasibility check (read-only)

Read-only feasibility check **2026-12-11**, step 1 of the
[direct-sandbox workaround plan](44-p2-direct-sandbox-workaround-plan.md)
([ADR-031](../../decisions.md#adr-031---2026-12-10-direct-sandbox-workaround-and-gpg-verified-image-plan)
stays `Proposed`). Owner approved this check only: no installs, no sandbox or
worker launches, no spike, no code/schema/dependency change, and no
`ADR-006`/`ADR-031` status change. The only executions were `--version`
queries and trivial Bun API introspection (`true`); no cgroup was created,
nothing was killed, and no daemon socket, credential store or environment
value was read (presence tests only).

## Method (exact probes, this development host)

`id`; `uname -srmo`; `bun --version`; `command -v` for `firecracker`, `jailer`,
`crun`, `bwrap`, `runc`, `systemd-run`, `unshare`, `newuidmap`, `slirp4netns`;
`ls -l /dev/kvm /dev/vsock /dev/net/tun` plus `-c/-r/-w` tests; `vmx|svm` flag
scan of `/proc/cpuinfo`; `--version` of present tools; `findmnt` of
`/sys/fs/cgroup`; reads of `cgroup.controllers`/`cgroup.subtree_control` at
root, user slice and `app.slice`; `/proc/self/cgroup`;
`unprivileged_userns_clone`, `max_user_namespaces`, `pid_max`; `/etc/subuid` and
`/etc/subgid` reads; writability access tests on cgroup ancestors; Bun `Subprocess` type inspection in
`node_modules/bun-types/bun.d.ts` and a `Bun.spawn(["true"])` shape probe.
Conclusions bind this host/kernel/UID only, not any production profile.
Local Bun is 1.4.5; CI pins 1.4.4 (`.github/workflows/ci.yml`), not reconciled here.

## Observed host facts

| Capability | Observation | Feasibility note |
| --- | --- | --- |
| Kernel / arch / UID | Linux `7.3.6-17-omarchy` x86_64; uid 1000 | Modern pidfd/cgroup.kill era; no old-kernel constraints |
| KVM | `/dev/kvm` char device `crw-rw-rw- root:kvm`; readable+writable by this UID (world rw, not `kvm` group); `svm` flag present | Hardware virtualization usable in principle |
| vsock / tun | `/dev/vsock` **absent**; `/dev/net/tun` present (`crw-rw-rw-`, readable+writable) | Firecracker virtio-vsock uses a host Unix socket rather than `/dev/vsock`; TUN unused under no-network default |
| Firecracker | `firecracker` and `jailer` **absent** | MicroVM path needs a separately approved install plus guest kernel/rootfs/agent — not ready |
| OCI runtimes | `crun` 1.31, `runc` 1.6.0 present | Direct OCI child is installable-free candidate |
| bwrap / unshare | `bwrap` 0.13.1, `unshare`, `newuidmap` present; `slirp4netns` absent | Namespace sandboxing available; no-network default needs no slirp |
| subuid / subgid | `/etc/subuid` and `/etc/subgid` both record `zeref:100000:65536` | `newuidmap` can map container `65532` to host `165531` (matching `runner-domain.ts` ACLs); single-UID mapping maps `1000 -> 65532` |
| systemd-run | present (systemd 262); XDG runtime dir and D-Bus session **present** (values not read) | `--user` transient scopes viable in principle; untested (would launch) |
| cgroup2 | mounted `rw,nosuid,nodev,noexec,relatime,nsdelegate`; root controllers include `cpu memory pids io` | Unified hierarchy, correct delegation mode |
| Delegation | `user-1000.slice` and `app.slice` have `cpu memory pids` enabled in `subtree_control`; `io` **not** delegated | CPU/memory/PID limits available to user leaves; IO limits are not |
| Leaf creation | `user-1000.slice` is root-owned/not writable, but `user@1000.service` and `app.slice` are user-owned and writable (access test, nothing created); `cgroup.kill` present | A controller running as this UID can create leaves under `app.slice`; necessary, not sufficient proof for any specific runtime's rootless path |
| User namespaces | `unprivileged_userns_clone=1`; `max_user_namespaces=60796`; `pid_max=4194304` | Rootless namespace creation permitted; huge pid space makes reuse unlikely but is not identity proof |

## Policy gate

[ADR-006](../../decisions.md#adr-006---2026-10-22-p0-support-profile) targeted
rootless Docker as the first Linux/local profile; it did not forbid evaluating
alternatives, and [ADR-031](../../decisions.md#adr-031---2026-12-10-direct-sandbox-workaround-and-gpg-verified-image-plan)
requires owner approval plus WP-0 evidence before amending it. This check
therefore authorizes nothing by itself: adopting a non-Docker backend still
needs the owner to accept ADR-031 (with the corrections below) and record the
ADR-006 amendment. No deployment policy beyond these records was consulted.

## Process-handle and placement findings (corrects report44/ADR-031)

Current Loom code spawns no sandbox child: `src/runner-launch.ts` talks to
Docker over HTTP/attach, and the only in-tree spawns are `Bun.spawnSync` for
Git (`src/framework.ts`) and test harnesses. For a future direct driver:

- **No pidfd from birth via Bun.** The installed `Subprocess` types expose
  `pid: number` (`bun.d.ts:7951`), `exited: Promise<number>` (`:7958`),
  `exitCode`/`signalCode`/`killed`, and `kill(signal)` (`:7988`) — no pidfd.
  A local probe confirmed `typeof pid === "number"` and `exited` is a Promise.
  `pidfd_open(pid)` after spawn is possible on this kernel but has a
  pid-reuse race window and would need an FFI/syscall bridge (unqualified);
  it also dies with the controller, so it cannot be the durable identity.
  Report44's “retains its `pidfd` from birth” and ADR-031's matching rationale
  are **overclaimed** and should be corrected before ADR-031 is accepted.
- **Placement before exec matters more than pidfd.** Writing a spawned pid
  into a leaf cgroup after `Bun.spawn` races with the child's first forks.
  Placement-before-exec mechanisms available here: `crun` creates the cgroup
  and container init before the payload runs, and `systemd-run --scope`
  creates the scope cgroup before exec. Hand placement after spawn is not
  proposed as proof.
- **The cgroup leaf is the durable identity.** Record the leaf path in domain
  inventory (never a raw PID/pidfd as authority, per report44), bind it before
  launch, and make recovery stop-only: write `cgroup.kill`, verify
  `cgroup.procs` empty and no post-stop writes, consistent with report42.
  Controller crash then leaves a fenced, auditable leaf — not an orphan to adopt.
- **GPG provenance is a WP-1 task, not a finding.** Nothing here verifies a
  Bun signing-key pin; ADR-031's “resolves image provenance” remains a plan
  claim until WP-1 pins and checks the key.

## Backend recommendation

**Spike candidate: rootless `crun` (1.31) with an OCI bundle**, once the owner
separately approves WP-0b. It creates namespaces/cgroup/container-init before
the payload, matches the WP-1 rootfs/OCI artifact, and needs no install on
this host. The spike — not this check — must prove:
- `crun --systemd-cgroup` (respecting `systemd --user` single-writer ownership
  of `app.slice`, noting its D-Bus dependency vs headless CI such as
  `ubuntu-latest`) versus `cgroupfs` under a Loom-owned scope;
- `65532 -> 165531` `/workspace` ACL behavior via `newuidmap`/`subuid`,
  read-only rootfs/tmpfs/PID/no-network enforcement, detached-descendant kill
  via `cgroup.kill`, and controller-crash stop-only recovery in dedicated
  disposable state;
- **performance and I/O gates:** mount/bind a pre-unpacked read-only rootfs
  (avoiding per-run OCI layer unpack latency and write amplification), measure
  cold spawn-to-`ready` and `cgroup.kill` teardown latency, and check
  100 ms `writeGate` SQLite heartbeat jitter (`src/runner-launch.ts`) under
  sustained guest disk writes.

Fallback if crun's rootless cgroup path fails under this delegation:
`systemd-run --user --scope` (placement-before-exec, cpu/memory/pids
properties, plus `MemorySwapMax=0` for `swap: false` and `--collect` to avoid
leaked unit state) wrapping a `bwrap` worker with a supplied BPF filter
(`--seccomp FD`, since `bwrap` has no default OCI seccomp filter) and accepting
single-UID `1000 -> 65532` ownership unless wrapped with `newuidmap`.
Firecracker + jailer is deferred: hardware is ready but binaries, guest
kernel/rootfs and an in-guest agent are all unapproved new surface.

## Unknowns preserved

- Whether `crun` rootless actually creates its cgroup under this host's
  delegation, and whether `systemd-run --scope` stdio piping fits the worker
  protocol — both need the approved spike, by design not probed here.
- Bun 1.4.4 (CI) spawn behavior vs local 1.4.5/types; production-host KVM,
  delegation and tool presence may differ entirely.
- `io` cgroup control is not delegated to this UID; ADR-006's 2 GiB ext4
  workspace image caps disk capacity/inodes only, not IOPS/bandwidth, so
  host disk-I/O contention remains unthrottled and needs measurement in WP-0b.
- Signature/cosign, vulnerability-scan acceptance and all `G2` gates unchanged.

## Disposition

Feasibility is **conditionally favorable** for a crun-based spike on this host;
Firecracker is not ready without installs. Next step is a separate owner
decision: accept ADR-031 with the pidfd/provenance wording corrected, amend
ADR-006 for the P2 profile, and authorize the bounded WP-0b spike. This check
performed no spike and grants no implementation authority.
