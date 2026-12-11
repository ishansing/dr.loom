# P2 — ADR-031 acceptance and scan-policy decision brief

Owner decision brief **2026-12-11**, following WP-2b-5. Advisory only:
this brief adopts nothing. ADR-031 stays `Proposed`; no scan acceptance
policy is in force. Fresh checks this slice: Bun #50322 and Moby #54399 are
both still **OPEN with zero comments** (`gh issue view`, 2026-12-11).

## Evidence matrix (what is actually proven)

| Gate | Evidence | State |
| --- | --- | --- |
| Host feasibility (WP-0a, report45) | KVM present, crun/bwrap/systemd-run installed, cpu/memory/pids delegated; no pidfd-from-birth in Bun API | Proven (this host only) |
| Spike mechanics (WP-0b, report46) | 10 trials: spawn-to-ready ≤0.029 s, detached descendant killed via leaf after client SIGKILL, teardown ≤0.051 s, jitter proxy ≤57 ms | Proven at spike scale |
| Artifact provenance (WP-1a, report47) | Bun 1.4.4 GPG `VALIDSIG`+`ASSERT_SIGNER` for pinned fingerprint `F3DCC08A…`; zip hash matches signed SHASUMS | Proven (key expired 2026-12-11; signature predates expiry) |
| Seccomp (WP-1b/WP-1f, reports48/53) | Adapted profile `ecae3b49…`; minimized recommended `4d3230dc…`; clone3 ENOSYS vs EINVAL A/B, normal flow passes | Proven for synthetic flow only |
| Scan procedure (WP-1c, report49) | Pinned Trivy 0.77.0 + frozen DB, offline full-inventory scan executed | Procedure proven |
| Package base (WP-1d/e/g, reports50/51/54) | debian:12-slim digest-pinned, apt-refreshed, hygiene-stripped; rescan **205 findings, 0 fixable** | Proven; findings disposition OPEN (below) |
| Reproducible build (WP-1h, report55) | `scripts/build-direct-rootfs.ts` reproduces package contents byte-for-byte (diff = 2 stripped volatile files only) | Proven |
| Store v2 (WP-2a) | Schema v7 migration, v1 hash frozen, v2 admission/read-back/tamper tests; full suite green | Implemented + tested |
| Driver (WP-2b-1/2/4) | Bundle builder, `runDirectDomain` supervision, artifact/seccomp pinning; portable fake-launcher tests + lab eval pre-workspace-gate | Implemented + tested |
| Workspace proof (WP-2b-3, report52) | Ext4 validation ported and fail-closed in driver; **lab pass-path blocked** (loop mount needs interactive polkit auth; none in agent session) | Code done; pass evidence OPEN |
| Lab-eval pins (WP-2b-5) | Eval admits only operator-pinned rootfs/seccomp hashes | Implemented |

Not proven anywhere: production-host profile (only this dev host), headless
CI cgroup mode, observer-contract retained-generation identity inside the
driver stop path (driver uses proc-exit + subtree `populated`), seccomp for
real workloads, allowlisted egress, G2 native qualification.

## Decision 1 — scan acceptance policy (owner)

Current artifact truth (WP-1e rescan, DB 2026-12-11): **205 findings —
CRITICAL 1 (CVE-2023-45853, zlib1g, no fix in Debian 12), HIGH 8 (gzip,
libacl1, libsystemd0/libudev1, libtinfo6/ncurses, perl-base — all no fix),
MEDIUM 90, LOW 89, UNKNOWN 17; zero fixable.** Refresh already cleared the
entire fixable backlog; the remainder is unfixed-upstream, not neglect.

Options:

1. **Hold (strict):** no qualification until CRITICAL/HIGH are fixed or the
   base moves (e.g. Debian 13). Safest; blocks indefinitely on upstream.
2. **Accept with named exceptions (draft, recommended):** qualify the
   artifact for synthetic/offline P2 use only, with (a) zero-fixable rule —
   any fixable CRITICAL/HIGH at qualification time blocks; (b) the 9 named
   unfixed CRITICAL/HIGH above recorded as exceptions with a review date;
   (c) DB freshness: rescan when DB passes NextUpdate and after every base
   refresh, using the frozen-first procedure; (d) MEDIUM/LOW/UNKNOWN tracked
   in the retained JSON, not blocking. Explicitly **not** a clean-image or
   untrusted-production claim.
3. **Accept unconditionally:** not recommended — hides the unfixed list.

## Decision 2 — ADR-031 acceptance (owner)

ADR-031 (corrected rationale) proposes direct-child crun as primary with
Docker/ADR-006 as fallback. Its own prerequisites — owner approval + WP-0
spike evidence — are now met on evidence, but two items remain open:
workspace-mount lab pass-path (WP-2b-3) and the scan policy above.

Options:

1. **Accept now, with conditions:** accept ADR-031, amend ADR-006 to add the
   direct-crun P2 profile (Docker retained as fallback), recording conditions:
   workspace pass-path evidence still required before any production-profile
   claim; scan policy per Decision 1; G2 unchanged. Acceptance is governance,
   not qualification.
2. **Defer until mount pass-path + scan policy decided (recommended
   sequence):** keep ADR-031 Proposed while implementation evidence is
   already in place; accept in one motion afterward with a cleaner record.
3. **Reject / Docker-only:** discard a proven mechanism and stay blocked on
   Bun #50322 / Moby #54399 (both still open, no replies).

## Decision 3 — workspace mount session (owner/operator)

Someone with an interactive terminal mounts the existing 2 GiB workspace
image (polkit auth), then the gated lab eval
(`LOOM_LAB_WORKSPACE_MOUNT/IMAGE` + WP-2b-5 pins `9f233466…`/`4d3230dc…`
for the current rootfs/profile) provides the WP-2b-3 pass evidence.
Until then real driver spawns correctly refuse to launch here.

## Recommended motion

Decide scan policy (option 2 draft or stricter), mount the workspace and
record the lab pass, then accept ADR-031 with ADR-006 amended for the P2
profile — in that order, as separate owner actions. Nothing in this brief
authorizes any of the three by itself.
