# P2 — G2 closure packet (fixed-revision review draft)

Prepared **2026-12-12** under the owner-approved G2-closure plan. This
packet maps each P2 roadmap requirement to evidence at the revision that
adds it, or to an explicit open blocker. It claims no gate closure:
G2 exit additionally requires the safety corpus on the actual supported
backend and the roadmap's first usable slice including kill/restart;
owner disposition (via Ishan review) is pending.

Named target profile for all evidence below: this development host
(Linux, rootless `crun`, cgroup v2 delegated `app.slice`, Bun 1.4.4
pinned artifact). No other host is qualified. Live providers remain
disabled; no credential, allowance, spend or production effect.

## Roadmap P2 ordered work → evidence

| # | Requirement | Evidence | State |
| --- | --- | --- | --- |
| 1 | Remap T-08–T-11 to runtime decision | P2 kickoff + contracts; ADR-031 Accepted, ADR-006 amended (direct-crun primary, Docker fallback) | Done (governance) |
| 2 | External supervisor, identity-bound IPC; no writable ledger/host state/credentials in domain | Store/leases outside container; ro rootfs+input mounts; capped ext4 workspace (2 GiB image, host-enforced); pinned lab eval passes at current revision on this host (report57 lab addendum) | Satisfied for named offline profile |
| 3 | Default-deny egress; approved provider access; verified callable inventory | Direct profile: network-none namespace (offline). Allowlisted egress undecided (`pasta` present, `slirp4netns` absent locally). Provider access: none, by constraint | Partial — egress + provider steps open |
| 4 | Owned semantic operations, final-payload checks every dispatch | Framework core (P1/G1 synthetic scope); direct driver speaks bounded ready/candidate/stop protocol only | Partial — not re-proven for direct profile |
| 5 | Fail-closed output paths before exposure/persistence | Driver: bounded frames/output, strict protocol, candidate withheld on any failure; host-side hash verification in lab eval | Partial |
| 6 | Cancellation, background-work inventory, domain cleanup; no workspace reuse with old writers | WP-2b-7/9 anchored stop proof (mandatory dirfd anchor, fd-only leaf I/O, anchoredRemoval drain evidence, fail-closed `cleanup`); leaf dev+ino persisted at `started` (WP-2b-8); stop-only `recoverDirectDomain` exercised on real crun after driver kill (report57); startup audit fences unknown; recovery never releases fence (workspace non-reusable while unresolved) | Satisfied as mechanism on named profile |
| 7 | Candidate artifacts + minimal outer verifier, hash-bound | Candidate SHA-256 proposed in-band, verified host-side against workspace file (lab eval `candidateShaOk`, current revision); model `done` cannot approve | Proven at synthetic/lab scale (current revision) |
| — | Kernel observer contract (`docs/p2-kernel-observer-test-contract.md`) | §4 `populated` semantics adopted (anchored-fd reads; disappeared/replaced = inconclusive, never synthesized empty; migration/repopulation not excluded). §§1–3 native Docker admission (daemon/containerd association, pidfd/proc/starttime binding, `quiescenceQualified:false`, no `stopped` field) are **not applicable and not claimed** under the ADR-031 direct-crun profile; no pidfd witness is used (leaf is the generation); production quiescence is not claimed — domains always terminate `unknown` | Disposition recorded (review R-004) |
| 8 | Declared provider vs isolated fixture, then representative repo | Not executed — live providers disabled in this workstream | **Moved to P3 entry gate (owner Option 2, 2026-12-12)** |

## Required proof → evidence

- Compromised input cannot access host DB/credentials: ro mounts, no host
  socket/DB/credential mounts in bundle; input/rootfs write denied in
  WP-1b trials. Proven for synthetic worker only.
- Startup/non-tool execution cannot escape boundary: namespaces + seccomp
  (Seccomp mode 2, `clone3` ENOSYS A/B, WP-1b/1f); minimized profile
  proven for synthetic flow only (socket false-prune recorded, restored).
- Changed payloads/replayed authority fail at owned operation: framework
  core evidence (G1 scope), unchanged by this packet.
- Missing controls fail startup: driver preflight (artifact manifest,
  seccomp pin, ext4 workspace proof, anchor requirement) fails closed
  before/at launch; portable tests cover each refusal.
- Redactor/verifier exceptions fail closed: candidate withheld on any
  driver failure; no partial candidate acceptance path.
- Escaped groups/unawaited work cannot outlive domain (supported profile):
  anchored cgroup subtree proof + spike run 3 (init + detached descendant
  drained after controller+client `-9`). Migration/repopulation not
  excluded (observer contract §4).
- Real-provider usage/cancellation without hard billing-ceiling claim:
  **not executed — P3 entry-gate requirement under revised G2 text
  (owner Option 2, 2026-12-12).**

## Artifact & scan state (fresh)

Rootfs manifest `9f233466…` (rebuilt 2026-12-12, byte-identical);
seccomp `4d3230dc…` (regenerated, hash-verified). Fresh Trivy 0.77.0
rescan 2026-12-12 refreshed (DB SHA-256 `d6256f91…`, `NextUpdate
2026-12-13T07:06:32Z`; supersedes the earlier same-day DB
`128919c3…`/`01:13Z`): **205 findings, 0 fixable** — CRITICAL 1
(`CVE-2023-45853` zlib1g), HIGH 8 (`CVE-2026-41992`, `CVE-2026-54369`,
`CVE-2026-16742` ×2 pkgs, `CVE-2025-69720` ×3 pkgs, `CVE-2026-9538`),
MEDIUM 93, LOW 89, UNKNOWN 14. Identical named-exception set to the
2026-12-11 scan; owner Decision 1 policy (zero-fixable rule + named
exceptions + NextUpdate freshness + review by 2027-01-11) remains
satisfied **until 2026-12-13T07:06:32Z**, after which any new qualification
claim needs a rescan. Scan JSON SHA-256 `b4413837…`.
Synthetic/offline qualification only — explicitly
not untrusted production runtime.

## Open blockers to G2 closure (in dependency order)

1. ~~Lab eval re-run~~ **Discharged on this host** (pinned lab pass at
   current revision, report57 lab addendum).
2. ~~Persist leaf identity + recovery verb~~ **Discharged as mechanism**
   (WP-2b-8 persistence + stop-only recovery, WP-2b-9 hardening; real-crun
   recovery lab passes, domain still unresolved by design).
3. Headless CI / second-host (production profile) qualification:
   cgroup-manager mode, AppArmor userns restrictions, session assumptions.
   Sessionless execution proven (report59); linger/second host **deferred
   to P3/staging by owner decision 2026-12-12** (not a G2 criterion).
4. Allowlisted egress decision + implementation, if a real workload needs it
   (P3 entry-gate scope under revised text).
5. ~~Roadmap step 8 provider runs~~ **Discharged by owner Option 2**
   (2026-12-12): gate revised to offline profile; step 8 moved to P3 entry
   gate (report60). Providers remain disabled; no authorization granted.
6. Human review disposition (Ishan) on this packet; AI review ≠ sign-off.
   Owner verdict on `5240dce` recorded in SPEC/decisions; review-file
   fields remain owner’s to sign.

## Post-review evidence update — 2026-12-12 (later same day)

Superseding evidence since the `d888c73`/`b2b9e01` reviews (reports57/59,
SPEC execution records):

- **Blocker 1 discharged (this host):** pinned lab eval passes at the
  WP-2b-7/8/9 revisions on real `crun` (after the crun-removal drain fix,
  `1a0cce0`). Normal-stop proof now requires anchoredRemoval evidence
  (WP-2b-9, `1520fe7`).
- **Blocker 2 discharged as a mechanism:** leaf dev+ino persisted at
  `started`; `recoverDirectDomain` (controllerGone-attested, stop-only,
  still unresolved) exercised on real `crun` after driver `-9`
  (report57 WP-2b-9 addendum).
- **Blocker 3 partial → deferred:** sessionless (`setsid env -i`, no tty)
  representative-workload qualification passes (report59); linger/second
  host deferred to P3/staging by owner decision 2026-12-12 (above).
- **Scan:** refreshed DB `d6256f91…`, NextUpdate `2026-12-13T07:06:32Z`:
  205 findings, 0 fixable, same 9 named exceptions.
- **Blocker 5 discharged:** owner chose report60 Option 2 (gate revised);
  providers still disabled, no authorization granted.

## Recommendation

Blockers 1–2 discharged on this host; blocker 5 discharged by the owner
Option-2 gate revision (2026-12-12); blocker 3 remainder deferred to
P3/staging by the same decision; trusted secret scan completed clean
(WP-2b-10, gitleaks 8.30.1). Remaining before a G2 closure recording:
re-review of the amended revision and Ishan’s disposition signature.
ADR-031 / ADR-006 statuses unchanged by this packet.

**Rows 3–5 disposition (R-010, for the closure recording):** Row 3 —
default-deny satisfied by the network-none profile; allowlisted
egress/provider design deferred to the P3 entry gate. Row 4 — accepted at
synthetic/lab scale on the P1 framework-core basis (owned-operation
final-payload checks, G1 scope) plus the direct bounded protocol;
re-proof with a real provider worker assigned to P3. Row 5 — accepted at
lab scale (bounded frames/output, candidate withheld on any failure,
host-side hash verification); Pi output-path redactor/exception paths
assigned to P3 integration.
*Update 2026-12-13:* entry-gate destinations above now read **P4 entry
gate** (G3 Option A). Direct-profile final-payload disposition: preflight
manifest/config-hash verification at launch (tamper-before-launch tested);
the residual check-to-mount TOCTOU window sits inside the trusted
supervisor process with no external hook in the production path —
accepted residual, recorded here.

**G2 CLOSED — 2026-12-12** (owner recording in decisions.md; disposition
fields signed on all four packet reviews). Closure scope: offline
direct-crun profile at synthetic/lab scale on the named sessionless
target, under the revised Option-2 exit criteria. Scan DB valid at
recording (NextUpdate 2026-12-13T07:06:32Z). P3 entry gate carries
provider runs, egress/metering, linger/second-host provisioning, and
rows 4–5 remainders. No provider/egress/deployment authorization.
