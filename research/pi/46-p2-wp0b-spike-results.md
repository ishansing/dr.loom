# P2 — WP-0b direct-sandbox spike results

Bounded spike **2026-12-11** (owner “commit and continue” after readiness),
throwaway harness under `/tmp/opencode/wp0b-spike/` (`spike.py`, `worker.ts`,
`jitter.ts`, `results.json` retained there). No `src/`, schema, lab
image/workspace or ADR-status change. The spike worker is synthetic, speaks
raw JSON lines over crun pipes (no Docker 8-byte stream header), and is not
production protocol evidence.

## Setup (exact spike configuration)

- Runtime: rootless `crun` 1.31, default **cgroupfs** manager, explicit
  `cgroupsPath` leaf `…/app.slice/loom-wp0b-<rand>` per trial; bundle from
  `crun spec --rootless` template, edited per trial.
- Rootfs: host Bun 1.4.5 binary + glibc loader/libs copied in — **not** a
  GPG-verified WP-1 artifact. Worker ran as container UID/GID 0 (host 1000
  via automatic mapping); the 65532→165531 ACL model was **not** exercised.
- Namespaces: pid/network/mount/ipc/uts/user/cgroup. Root read-only;
  `/input` bind ro; `/workspace` bind rw on disk-backed repo fs (btrfs,
  removed after trials); tmpfs `/tmp` 64 MiB; all capabilities dropped;
  `noNewPrivileges`; resources memory 4 GiB (swap = limit), CPU quota 2,
  `pids.max` 256 (host readback confirmed). **No seccomp profile** was set —
  recorded gap, not a pass.
- Harness: 10 normal trials + 1 controller-kill trial + 1 jitter trial
  (12 s sustained guest fsync writes inside a 20 s window).

## Gate results (report44 numeric gates)

| Gate | Threshold | Observed | Verdict |
| --- | --- | --- | --- |
| Cold spawn-to-`ready` ×10 | ≤ 5 s each | max 0.029 s | PASS |
| `ready → start → candidate` + SHA-256 check ×10 | exact frame/sha | all 10 match | PASS |
| Enforcement probes | ro input/rootfs denied, tmpfs ok, network blocked | denied/denied/writable/blocked in all trials | PASS (spike scope) |
| Resource readback | `pids.max`=256, `memory.max`=4294967296 | exact in all trials | PASS |
| Detached-descendant teardown | `cgroup.kill` → `populated 0` ≤ 2 s, heartbeat stable after | max 0.051 s; stable in all trials | PASS |
| Controller-kill recovery input | orphan stopped only by operator leaf kill | heartbeat kept growing after client SIGKILL; leaf kill stopped it in 0.05 s, then stable | PASS as recovery input |
| Heartbeat jitter proxy | tick delay ≤ 500 ms under disk writes | 201 ticks/20 s; max tick 17 ms (57 ms in prior run), p95 7 ms, max lateness 1 ms | PASS as proxy* |

\* Jitter proxy = host Bun SQLite `BEGIN IMMEDIATE` insert every 100 ms on the
same btrfs while the guest `fsync`-writes 1 KiB/10 ms. It is not the Loom DB
and not a 60 s run; it shows no tick approached the gate at spike scale.

First harness iteration also failed honestly (`crun` global `--root` option
placement, jitter scheduler bug) and was fixed before these results; no
leftover cgroup leaves or repo spike files remain.

## What this proves / does not prove

Proves on this host/profile: rootless crun+cgroupfs creates the delegated
leaf, places the payload before exec, enforces the probed boundaries, kills a
detached SIGTERM-ignoring descendant via the leaf when the client is dead,
and meets the numeric gates with wide margin.

Does **not** prove: 65532 mapping/ACLs (worker ran UID 0); seccomp profile
correctness (none set); `--systemd-cgroup` mode; observer-contract retained
identity/generation proof (host polls the locator path — generation checks
remain WP-2 work); DB-fence integration (no Loom DB in spike); GPG artifact
pipeline (WP-1); any other host/CI profile.

## Disposition

WP-0b spike gate **passes at spike scale** for the crun+cgroupfs path on the
WP-0a host. Next gates remain separately approved: WP-1 artifact pipeline
(GPG pin, verified base, seccomp profile, 65532 readback trial), then WP-2
store profile-v2 + direct driver with observer-contract identity. ADR-031
acceptance and ADR-006 amendment are owner decisions now backed by spike
evidence; nothing here authorizes them by itself.
