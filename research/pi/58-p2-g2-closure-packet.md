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
| 2 | External supervisor, identity-bound IPC; no writable ledger/host state/credentials in domain | Store/leases outside container; ro rootfs+input mounts; capped ext4 workspace (2 GiB image, host-enforced); lab pass 2026-12-11 (pre-WP-2b-7 revision). **2026-12-12 re-run blocked: interactive mount unavailable in agent session** (report57) | Partial — re-run owed |
| 3 | Default-deny egress; approved provider access; verified callable inventory | Direct profile: network-none namespace (offline). Allowlisted egress undecided (`pasta` present, `slirp4netns` absent locally). Provider access: none, by constraint | Partial — egress + provider steps open |
| 4 | Owned semantic operations, final-payload checks every dispatch | Framework core (P1/G1 synthetic scope); direct driver speaks bounded ready/candidate/stop protocol only | Partial — not re-proven for direct profile |
| 5 | Fail-closed output paths before exposure/persistence | Driver: bounded frames/output, strict protocol, candidate withheld on any failure; host-side hash verification in lab eval | Partial |
| 6 | Cancellation, background-work inventory, domain cleanup; no workspace reuse with old writers | WP-2b-7 anchored stop proof (mandatory dirfd anchor, fd-only leaf I/O, fail-closed `cleanup`); controller-loss spike (report57 run 3: cross-process identity + drain to `populated 0`); startup audit fences unknown. **Gap:** leaf dev+ino not yet persisted in store; no direct-profile recovery verb | Partial — persistence slice owed |
| 7 | Candidate artifacts + minimal outer verifier, hash-bound | Candidate SHA-256 proposed in-band, verified host-side against workspace file (lab eval `candidateShaOk`); model `done` cannot approve | Proven at synthetic/lab scale (lab evidence pre-WP-2b-7; current revision portable-only, blocker 1) |
| — | Kernel observer contract (`docs/p2-kernel-observer-test-contract.md`) | §4 `populated` semantics adopted (anchored-fd reads; disappeared/replaced = inconclusive, never synthesized empty; migration/repopulation not excluded). §§1–3 native Docker admission (daemon/containerd association, pidfd/proc/starttime binding, `quiescenceQualified:false`, no `stopped` field) are **not applicable and not claimed** under the ADR-031 direct-crun profile; no pidfd witness is used (leaf is the generation); production quiescence is not claimed — domains always terminate `unknown` | Disposition recorded (review R-004) |
| 8 | Declared provider vs isolated fixture, then representative repo | Not executed — live providers disabled in this workstream | **Open — blocks G2 under current roadmap text** |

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
  **not executed.**

## Artifact & scan state (fresh)

Rootfs manifest `9f233466…` (rebuilt 2026-12-12, byte-identical);
seccomp `4d3230dc…` (regenerated, hash-verified). Fresh Trivy 0.77.0
rescan 2026-12-12 (DB SHA-256 `128919c3…`, `NextUpdate
2026-12-13T01:13:03Z`): **205 findings, 0 fixable** — CRITICAL 1
(`CVE-2023-45853` zlib1g), HIGH 8 (`CVE-2026-41992`, `CVE-2026-54369`,
`CVE-2026-16742` ×2 pkgs, `CVE-2025-69720` ×3 pkgs, `CVE-2026-9538`),
MEDIUM 90, LOW 89, UNKNOWN 17. Identical named-exception set to the
2026-12-11 scan; owner Decision 1 policy (zero-fixable rule + named
exceptions + NextUpdate freshness + review by 2027-01-11) remains
satisfied **until 2026-12-13T01:13Z**, after which any new qualification
claim needs a rescan. Synthetic/offline qualification only — explicitly
not untrusted production runtime.

*Refresh 2026-12-12 (later):* DB `d6256f91…`, NextUpdate
`2026-12-13T07:06:32Z` — 205 findings, 0 fixable, same 9 named exceptions
(MEDIUM 93, UNKNOWN 14). Decision 1 validity extended to the new
NextUpdate; scan JSON SHA-256 `b4413837…`.

## Open blockers to G2 closure (in dependency order)

1. Lab eval re-run for the WP-2b-7 revision (interactive workspace mount;
   exact commands in report57). Until then the current revision's
   real-crun pass is unproven — portable tests + spike only.
2. Persist leaf generation identity (dev+ino) in the store at `started`;
   direct-profile stop-only recovery verb refusing on mismatch/absence.
3. Headless CI / second-host (production profile) qualification:
   cgroup-manager mode, AppArmor userns restrictions, session assumptions.
4. Allowlisted egress decision + implementation, if a real workload needs it.
5. Roadmap step 8: declared-provider fixture/repo runs — needs separate
   owner authorization (providers currently disabled); alternatively the
   owner revises the G2 gate text. G2 does not close on packet evidence alone.
6. Human review disposition (Ishan) on this packet; AI review ≠ sign-off.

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
- **Blocker 3 partial:** sessionless (`setsid env -i`, no tty)
  representative-workload qualification passes (report59); linger/second
  host still open.
- **Scan:** refreshed DB `d6256f91…`, NextUpdate `2026-12-13T07:06:32Z`:
  205 findings, 0 fixable, same 9 named exceptions.
- **Blocker 5:** decision brief at report60 (provider authorization vs
  gate revision) — owner disposition pending; providers still disabled.

## Recommendation

Record step 1–2 evidence as above, run blocker 1 in an owner terminal,
specify blocker 2 as the next slice, and decide blocker 5 explicitly
(authorize provider fixture runs or amend the gate). ADR-031 / ADR-006
statuses and G2 remain unchanged by this packet.
