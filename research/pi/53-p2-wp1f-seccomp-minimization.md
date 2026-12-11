# P2 — WP-1f seccomp minimization (empirical, greedy)

Minimization slice **2026-12-11**, following WP-1b. Method: greedy
ALLOW-group removal against the WP-1b crun trial harness (synthetic worker,
UID 65532, WP-1a rootfs) — a group was removed only if the full flow
(ready→probe→candidate SHA→heartbeat→teardown, clone3 still ENOSYS) passed
without it. Trial state under `/tmp/opencode/wp1f/`; no repo code change.

## Result

- Starting profile (WP-1b adapted): canonical SHA-256 `ecae3b49…`
  (17 syscall groups).
- Greedy result: SHA-256 `9d9c20a8…`, 18 names removed — but one removal is
  a known false-prune (below), so the **recommended profile restores the
  `socket` group**: canonical SHA-256
  `4d3230dc6a11ce195e6659118816b236a66d2775ec1616b79a4bb962b8cdaa7c`,
  re-trialed clean (Seccomp 2, clone3 `errno38`, candidate SHA ok,
  teardown 0.05 s). Retained as `/tmp/opencode/wp1f/profile-rec.json`.

Removed (recommended profile vs WP-1b adapted): `process_vm_readv`,
`process_vm_writev`, `ptrace` (whole conditional group), five `personality`
conditional groups, `sync_file_range2`, `swapcontext`, `arm_fadvise64_64`,
`arm_sync_file_range`, `breakpoint`, `cacheflush`, `set_tls`, `modify_ldt`,
`s390_pci_mmio_*` ×2, `s390_runtime_instr`, `riscv_flush_icache`, and one
duplicate `clone` group (clone remains allowed via the kept group).
Kept after failed removals: the 349-syscall core group, `arch_prctl`,
a `clone` group, `socket` (restored), and the `clone3` ERRNO group.

## False-prune warning (socket)

Greedy removal of `socket` also passed, because in a network-less netns a
seccomp-denied `socket()` and a kernel-denied `connect()` both surface as
the probe's “blocked”. That removal is **not** accepted: any future
allowlisted-egress worker needs `socket()`. The recommended profile restores
it. The same untested-path caveat applies in principle to every group above
(e.g. a future TLS/DNS path may need syscalls this synthetic flow never
exercises) — this profile is proven for the synthetic worker flow only and
must be re-trialed per workload.

## Disposition

WP-1f **passes as empirical minimization**: recommended profile
`4d3230dc…` runs the full trial flow with clone3 blocked, 16 unique syscall
names + duplicate groups pruned, socket deliberately retained. Remaining:
owner acceptance policy for scan findings, ext4 lab pass-path, ADR-031
decision. No clean-image or production-profile claim is made.
