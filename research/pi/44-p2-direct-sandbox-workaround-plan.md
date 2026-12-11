# P2 — Direct-sandbox & GPG-verified artifact workaround plan

Design/implementation plan **2026-12-10**, following HEAD [`c09ee2c`](../../SPEC.md#L4220-L4228)
and [ADR-031](../../decisions.md#adr-031---2026-12-10-direct-sandbox-workaround-and-gpg-verified-image-plan)
(`Proposed`). This document defines how to implement the recommended workaround
bypassing the open upstream blockers ([Bun #50322](https://github.com/oven-sh/bun/issues/50322),
[Moby #54399](https://github.com/moby/moby/issues/54399)) and the unverified Docker Hub
image ([report41](41-p2-image-signature-verification.md),
[report43](43-p2-image-vulnerability-scan-research.md)) without weakening Loom's
authority, containment, or quiescence invariants.

No code, dependency, host-device, or `G2` authority change is performed by this
plan. Execution of WP-0–WP-2 requires explicit owner authorization.

---

## 1. Why the current path is blocked and what this changes

| Blocker | Root cause in current design | How the workaround removes it |
| --- | --- | --- |
| `Bun #50322` ([report39](39-p2-bun-transport-feasibility-audit.md)) | `dockerJson` (`src/runner.ts`) and `attach` (`src/runner-launch.ts`) use Bun's `node:http` over an ambient Unix socket without pre-send `SO_PEERCRED` or qualified FD ownership. | Direct-child spawning (`Firecracker + jailer` or direct `crun`/namespaces) communicates over controller-owned pipes or `vsock`, removing Docker HTTP/upgrade transport. |
| `Moby #54399` ([report33](33-p2-transport-peer-feasibility.md), [report40](40-p2-upstream-evidence-contract.md)) | `RootlessKit -> dockerd -> containerd -> shim -> runc` introduces an unattested `dockerd -> containerd` client hop and orphaned shim recovery issues. | Loom's controller spawns **one** direct sandbox child into a dedicated cgroup v2 subtree placed before exec (the cgroup path is a locator, not identity — retained-handle/subtree proof required, see [report45](45-p2-direct-sandbox-feasibility.md))—no `dockerd` or `containerd` hop to attest. |
| Image provenance ([report41](41-p2-image-signature-verification.md)) | `oven/bun:1.4.4-slim` lacks `cosign` / `id-token` signing in Bun's `release.yml`, and builder run `39761233959` ended in `failure`. | `release.yml`'s `sign` job **does** GPG-sign Bun binary release archives; assemble a minimal rootfs/image from a verified base + GPG-verified Bun `1.4.4` binary and scan by digest (`report43`). |

---

## 2. Ordered implementation packages

### WP-0 — Bounded host check & one-slice feasibility spike (gate before `src/` refactor)

1. **Read-only host capability check (WP-0a, done — [report45](45-p2-direct-sandbox-feasibility.md)):**
   `/dev/kvm` usable but `firecracker`/`jailer` absent; `crun` 1.31/`bwrap`/
   `systemd-run` present; cpu/memory/pids delegated, `io` not. Per WP-0a the
   spike candidate is rootless `crun`, fallback `systemd-run --user --scope`
   + `bwrap`; Firecracker is deferred (install + guest agent need separate
   approval). Qualify **exactly one host profile** (the WP-0a development
   host) for WP-0b; portable CI stays unchanged, and any second cgroup-manager
   mode (`--systemd-cgroup` vs `cgroupfs`) or headless/AppArmor-restricted
   profile needs its own spike evidence and preflight (user-session/D-Bus
   presence, unprivileged-userns restrictions) before use.
2. **One-slice spike (isolated prototype/eval, no `src/` churn yet):**
   - Spawn the existing synthetic `worker.ts` protocol inside a single direct
     sandbox child bound to a fresh cgroup v2 leaf (`<cgroup-root>/loom-<domainId>`).
   - Retain the direct child's exposed exit handle where the launcher provides
     one (Bun exposes no pidfd-from-birth — report45); run the `ready -> start ->
     candidate-proposed -> stop` frame exchange over the owned stream, proving
     the stdio/pipe path through the chosen launcher.
   - Inject a detached, `SIGTERM`-ignoring descendant inside the domain, send
     `SIGKILL` to the domain/cgroup (`cgroup.kill`), and verify **both** child
     exit and retained-subtree `populated 0` with no post-stop writes or
     repopulation before any quiescence signal is reported (direct
     `cgroup.procs` emptiness alone is insufficient).
   - **Numeric gates (derived from existing profile anchors `src/store.ts`
     `readyTimeoutMs=10000`, `stopGraceMs=2000`; confirm against a recorded
     baseline at spike start, widen only with recorded rationale before WP-2):**
     cold spawn-to-`ready` ≤ 5 s in every one of ≥10 trials (report max + p95);
     `cgroup.kill` → handle exit + subtree `populated 0` ≤ 2 s per trial;
     during ≥60 s of sustained guest disk writes, no 100 ms `writeGate` tick
     (`src/runner-launch.ts` `live()`) delayed > 500 ms and zero false
     deadline/interrupted failures. If jitter breaches, evaluate mitigations
     from spike data (DB/workspace device separation, `io` limits if ever
     delegated, tick tolerance) — do not weaken the gate silently.
3. **Stop condition:** if neither `/dev/kvm` (`Firecracker + jailer`) nor
   unprivileged cgroup v2 delegation (`crun` / namespaces) is available on the
   target host profile, stop and fall back to **Section 5** instead of
   weakening isolation or quiescence checks.

### WP-1 — GPG-verified worker rootfs / OCI artifact pipeline

1. **Verify Bun `1.4.4` binary provenance offline:** pin Bun's official release
   signing key fingerprint and verify the downloaded `1.4.4` Linux tarball +
   detached `.asc` signature from the `sign` job path identified in
   [report41](41-p2-image-signature-verification.md#L23-L27).
2. **Verify minimal base + assemble immutable artifact:** start from a
   signature/checksum-verified minimal Linux base, install only the GPG-verified
   `bun` binary and required runtime libs, produce a deterministic rootfs (ext4
   image for Firecracker or OCI layout/digest for `crun`), and record its exact
   SHA-256 digest. **Maintenance obligation (accepted cost of leaving the
   Docker Hub image):** Loom now owns base-image refresh/re-verification,
   runtime-lib and CA-certificate updates, `/etc/passwd`/`/etc/group` entries
   for UID/GID 65532 (exact contents set by spike/WP-1 prototype evidence, not
   assumed), frozen-DB scan cadence, and Bun version policy — the artifact pins
   exactly one Bun version (profile/CI anchor: 1.4.4) and the worker is tested
   on that version, never on a divergent local build.
3. **Execute a fresh, frozen-DB vulnerability inventory ([corrected report43](43-p2-image-vulnerability-scan-research.md)):**
   separately approve scanner/DB provenance, maximum DB age, trusted configuration
   and the artifact-appropriate scan source before execution. Pin tool/binary and
   DB identities, enforce freshness without disabling age checks, and retain the
   complete inventory/output/exit code against the exact built artifact hash.
   Do not apply fixed-only or severity-output filters to inventory. Inventory
   exit zero is not acceptance; nonzero/incomplete results block acceptance,
   distinguishing operational failure from vulnerability-policy rejection.
   Severity thresholds and dispositions for unfixed/unknown/accepted findings
   require separate owner approval. No scan or policy adoption is implied here.

### WP-2 — R-15 backend seam & direct-child runner integration

1. **Extract a narrow internal backend contract in `src/`:** keep
   [`runSyntheticDomain`](../../src/runner-launch.ts#L328-L450) and
   [`stopSyntheticDomain`](../../src/runner-launch.ts#L42-L97) intact for
   existing tests while introducing an internal `DomainBackend` seam matching
   [R-15](../../research/phase-2/19-r15-sandbox.md#L46-L48) (`preflight`,
   `admit`/`launch`, `stop`, `observeQuiescence`).
2. **Direct-child runtime driver (`src/runner-direct.ts` or equivalent):**
   - **Preflight:** validate canonical workspace ext4 mount + `workerSha256`
     (reusing [`src/runner.ts`](../../src/runner.ts#L122-L250) checks),
     verify verified-artifact digest, and confirm cgroup v2 delegation / KVM
     device state before SQLite admission.
   - **Admission & durable binding:** reuse `admitDomain` and `listDomains`
     unresolved-domain busy fence in `src/store.ts`; bind immutable artifact
     digest, cgroup path, and domain ID inside `BEGIN IMMEDIATE` before spawn
     (no serialized `pidfd` or raw PID authority in SQLite).
   - **Supervision & fencing:** keep the existing 100 ms `writeGate` heartbeat
     (`kill -> deadline -> grant -> policy -> lease`), ready timeout, and wall
     deadline (`OFFLINE_DOMAIN_PROFILE` values unless explicitly updated).
   - **Stop-only recovery & quiescence (`report42` compatible):**
     - `auditUnresolvedDomains` and `loom audit` remain read-only and
       unchanged; unknown domains still fence successor admission.
     - Explicit operator stop targets one unresolved `domainId`, verifies
       domain/cgroup ownership and generation, kills the domain
       (`cgroup.kill` / hypervisor termination), and checks retained-subtree
       `populated 0` plus exited handle and no post-stop writes.
     - Only an independently observed empty cgroup + exited domain handle +
       no post-stop writes may transition an unresolved domain out of `unknown`
       (never infer quiescence from an unavailable cgroup or timeout).

---

## 3. Existing invariants that must remain unchanged

- **Store extension prerequisite (WP-2):** `src/store.ts` today hardcodes
  profile v1 — `CHECK (profile_version = 1)`, the Docker Hub `oven/bun@sha256:…`
  digest in `OFFLINE_DOMAIN_PROFILE`, `unix://`-only endpoints, and a 64-hex
  `containerId` binding. WP-2 therefore needs an additive profile/schema v2
  (migration via existing `schema_migrations`): v2 rows carry backend
  (`crun` first), artifact digest and cgroup locator (relative leaf name,
  validated per backend); endpoint scheme is per-backend and never reused as
  a Docker socket; `created` records the Loom-chosen runtime binding ID
  (64-hex crun container ID), with the cgroup path as locator evidence only;
  `domainHash`/evidence strings hash the row's actual profile; v1 rows stay
  readable unchanged. Store v2 support landed 2026-12-11 after WP-0b proved
  the binding semantics (schema v7 rebuild, v1 hash frozen, validator/lint/
  full suite green); the pure bundle builder `buildDirectBundleConfig`
  (`src/runner-direct.ts`) landed as WP-2b-1; the direct driver
  `runDirectDomain` landed as WP-2b-2 with a gated lab eval passing on real
  crun (see SPEC execution record). Remaining: vulnerability scan gate and
  owner ADR-031 acceptance.
- **Store & gate order (`src/store.ts`):** `writeGate` (`kill -> deadline ->
  grant -> policy -> lease`) inside `BEGIN IMMEDIATE`, append-only audit/domain
  event triggers, and `auditUnresolvedDomains` / `loom audit` read-only behavior
  (gate order/audit invariants unchanged; the v2 extension above is additive).
- **Worker confinement ([R-15](../../research/phase-2/19-r15-sandbox.md#L51-L73)):**
  read-only root/input (`/input/worker.ts` verified by `workerSha256`), single
  dedicated writable run directory on the 2 GiB ext4 workspace, 64 MiB `/tmp`
  and `/dev/shm` caps, 256 PID/task limit, CPU/RAM caps, no network egress by
  default, nonzero unprivileged UID, all Linux capabilities dropped, and no
  access to Loom DB or host credentials.
- **No egress in this workaround:** the offline profile stays
  `network: "none"`. Allowlisted egress (R-15) is a future phase with its own
  ADR choosing `/usr/bin/pasta` vs a bind-mounted host proxy Unix socket
  (`slirp4netns` is absent on the WP-0a host); neither blocks WP-0b/WP-2.
- **No blind replay or auto-adoption ([report42](42-p2-startup-reconciliation-design.md#L92-L99)):**
  startup remains audit-and-fence; never adopt by container/cgroup name, revive
  leases, or infer quiescence on missing/corrupt state.

---

## 4. Acceptance & regression matrix (required before any `G2` claim)

All tests follow **red → green** order, with existing portable (`203` tests) and
Docker synthetic corpora remaining green:

1. **Unit / negative-path cases:** tampered `workerSha256` or artifact digest,
   missing cgroup delegation / KVM, stale lease/kill at pre-spawn gate, corrupt
   or unbound inventory at stop, extra CLI/authority fields rejected.
2. **Containment enforcement (actual sandbox):** read-only rootfs and `/input`
   write refusals (`EROFS`/`EACCES`), 64 MiB `/tmp` and `/dev/shm` `ENOSPC`,
   256-task `pids.max` `EAGAIN`, zero network connectivity, unprivileged UID.
3. **Kill & quiescence (actual sandbox):**
   - Detached `SIGTERM`-ignoring descendant stops writing immediately upon
     domain kill; `cgroup.procs` reads empty and post-stop samples stay frozen.
   - Controller `SIGKILL` mid-run leaves domain unresolved and admission fenced;
     `loom audit` reports the unresolved domain without side effects; explicit
     stop-only recovery terminates it cleanly.
4. **Gate order (`AGENTS.md` / `.github/workflows/ci.yml`):** `bun run lint` →
   `bun run check` → `bun test --coverage` (compare baseline) → native/lab
   sandbox corpus → `bun run drill` → `bun audit` → pinned secret scan +
   `git diff --check`.

---

## 5. Fallback if rootless Docker (`ADR-006`) stays mandatory

If deployment rules forbid MicroVMs and direct `crun`/namespace runners and
require keeping rootless `dockerd`:

1. Replace Bun `node:http` calls in [`dockerJson`](../../src/runner.ts#L51-L120)
   and [`attach`](../../src/runner-launch.ts#L208-L245) with an audited,
   single-owner subprocess helper (matching the framed stdin/stdout pattern of
   [`p2-observer.py`](../../docs/p2-kernel-observer-test-contract.md#L20-L44))
   that checks `SO_PEERCRED` + `pidfd` + `/proc` namespaces **before** sending
   any HTTP byte and disables connection pooling (`Bun #50322` bypass).
2. Pair it with a **Loom-launched**, dedicated `dockerd` in experimental
   embedded-containerd mode ([report36](36-p2-embedded-candidate-assessment.md),
   [report38](38-p2-owned-platform-acquisition-design.md)) using explicit
   locked-down config/paths (`Moby #54399` bypass), while still adding
   independent cgroup/shim quiescence verification because embedded mode does
   not wait on surviving shims.

---

## 6. Blast radius, rollback & next owner decision

- **Blast radius of this document:** zero runtime, schema, dependency, or lab
  changes; existing Docker synthetic runner and `loom audit` stay untouched.
- **Rollback of WP-2 later:** keeping `src/runner.ts` / `src/runner-launch.ts`
  behind an internal `DomainBackend` seam allows disabling or removing the
  direct-child driver without disturbing P1 core or `store.ts`.
- **Owner decision needed to proceed:** approve **WP-0** (read-only host
  capability check + one-slice `Firecracker`/`crun` spike) and accept moving
  [ADR-031](../../decisions.md#adr-031---2026-12-10-direct-sandbox-workaround-and-gpg-verified-image-plan)
  from `Proposed` to `Accepted` for spike execution.
