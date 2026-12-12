# P2 — WP-1b seccomp profile (derived, trialed)

Seccomp slice **2026-12-11**, following WP-1a. Throwaway state under
`/tmp/opencode/wp1b/` (`default.json`, adapted `profile.json`, `results.json`,
trial harness). Verified WP-1a rootfs reused read-only; no scanner, code,
schema or host change.

## Provenance and adaptation

- Source: Docker's default seccomp profile,
  `docker/docker` commit `311b9ff0aa93aa55880e1e5f8871c4fb69583426`
  (v24.0.7), `profiles/seccomp/default.json` — 12751 B, SHA-256
  `5e7994296d55cc3623fa4bd8e5682c36220c94e69b70ff2e923d3948d3a9995e`.
  (Current moby/moby no longer ships this JSON path; the pinned tag above is
  the recorded source, not a moving branch.)
- Adaptation to OCI form (`profile.json`, canonical SHA-256
  `ecae3b49b7034094d4f937d0e82bfe1bfa54d97856cc851d858b5736c009124b`):
  `defaultAction: SCMP_ACT_ERRNO`, `defaultErrnoRet: 1`,
  `architectures: [SCMP_ARCH_X86_64]`; absent group action → ALLOW.
- **Capability-condition resolution (key finding):** Docker groups carry
  `includes`/`excludes` on capabilities/kernel/arch (e.g. `clone3`, `mount`,
  `setns`, `unshare` allowed only with `CAP_SYS_ADMIN`; `clone3` ERRNO 38
  otherwise). OCI/crun does not evaluate those conditions — copying the JSON
  verbatim silently makes conditional groups unconditional. The adaptation
  therefore resolves conditions for this container's fixed set (no
  capabilities, x86_64, kernel ≥ 4.8): cap-gated ALLOW groups dropped,
  cap-excluded ERRNO groups kept. Any future capability change must re-resolve.

## Trial (A/B, verified rootfs, UID 65532, same mounts/resources as WP-1a)

| Run | Init `Seccomp:` | `clone3` probe (FFI, undersized args) | Normal flow |
| --- | --- | --- | --- |
| Control (no profile) | 0 | `errno22` (EINVAL — passes filter, kernel rejects args) | ready→probe→candidate SHA ok, heartbeat grew, teardown 0.050 s |
| Profiled | 2 | `errno38` (ENOSYS — profile ERRNO group) | identical flow, teardown 0.050 s |

Other probes identical both runs: uid/gid 65532, input/rootfs write denied,
tmp writable, network blocked, candidate host-owned 165531 SHA-verified.
An earlier `ptrace` probe was replaced after first trial showed the profile
**allows** `ptrace` (minKernel 4.8 group) — recorded here so the profile's
actual holes are not mistaken for blocks: with all capabilities dropped in
the container, kernel capability checks still gate the dangerous syscalls
the profile allows conditionally.

## Limits

- Profile permits syscalls the worker likely never needs (Docker-default
  breadth). A minimal Bun-only allowlist was not derived (no strace-based
  minimization in this slice); breadth is accepted WP-1 debt, recorded.
- x86_64 only; kernel-version groups resolved for ≥4.8 (host 7.3).
  Other profiles/arches need re-resolution + re-trial.
- No vulnerability scan yet (scanner install/DB provenance separate gate);
  profile hash above covers only the seccomp object, not the whole bundle.

## Disposition

WP-1b **passes**: a hash-pinned, capability-resolved OCI seccomp profile
runs the verified worker unchanged while provably filtering `clone3`
(Seccomp mode 2 + ENOSYS-vs-EINVAL A/B). Remaining WP-1/WP-2 gates: scanner
decision, store profile-v2 + driver integration.
