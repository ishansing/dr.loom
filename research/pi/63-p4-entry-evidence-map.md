# P4 — Entry-gate evidence map (2026-12-16)

Maps each P4 entry-gate item (ROADMAP.md:623-630, owner Option A:
real-cost/duration repeats, declared-provider fixture runs with
egress/metering/cancellation design, production headless provisioning
linger/second host, P2 rows 4–5 remainders, full-driver/ext4 repeats)
to evidence at current `master` after PRs #36–#39. Claims no alpha
readiness: the gate also bars provider-backed alpha claims until
every item is met, and rows 4–5/Pi items below remain open.

## Item-by-item disposition

| Entry item | Evidence | State |
| --- | --- | --- |
| Repeated goldens with real provider costs/durations | `tests/evals/p4-real-baseline.ts`: 8 lanes × 3 reps, offline goldens asserted + 1 live ledger-metered call/rep. Runs: 2026-12-16 Nemotron 24/24 (5,352 tokens, gw medians 1.8–2.9s); second run 22/24 before free-tier daily quota exhaustion (22 applied; demo-budget-memory rep1 ×3 cancelled settles; ledger clean). Golden medians offline 24–28ms host1, 269–454ms VM. | **Evidenced at baseline-lane scope** (single-call-per-rep shape; see scope note) |
| Declared-provider fixture runs with egress/metering/cancellation design | ADR-033 (Accepted): supervisor gateway, worker network-none, reserve/settle, scrubbed errors, caps/timeout/expiry/kill rechecks, outbox lost-ack semantics. Implemented + exercised: direct calls, outbox calls, persistent ledger (399 intents, 845,484/1B), channel crun+Docker, cancellation/reconciliation paths. | **Evidenced** (design + implementation + runs) |
| Production headless provisioning (linger/second host) | Packet 62 + qualification: Ubuntu 24.04 VM (separate Proxmox hardware), linger, ≤1 sysctl with scoped AppArmor profiles, persistent workspace, reboot persistence, Docker CE pinned 29.9.2, full gates green on target (312 tests). | **Evidenced** |
| Full-driver/ext4 repeats beyond raw-adapter lab harnesses | Full driver (`runDirectDomain`/`runSyntheticDomain`): greenfield headless ×3 VM + ×2 host1 (new rootfs), channel smokes both runtimes both hosts, Docker lab suite 19/19 on both hosts, crash/takeover portable lanes. | **Evidenced at lab scale**; production-profile repeats (long-running, many-domain) not attempted |
| P2 rows 4–5 remainders: final-payload re-proof (direct profile) | Dispositioned 2026-12-13 as launch preflight manifest/config-hash verification (tamper-before-launch tested) + accepted TOCTOU residual inside the trusted supervisor. | **Dispositioned** (accepted residual; no further code in current plan) |
| P2 rows 4–5 remainders: Pi output-path redactor/exception paths | No Pi code exists in this repo yet (harness is provider-independent; Pi integration is future work). Packet 64 scopes the worker-client + output-handling design. | **Open — scoped in packet 64** |
| Rootfs/artifact reproducibility (supporting) | Snapshot-pinned builder; manifest `0cdf75fb…` reproduced ×2 host1 + ×1 VM; scan DB `f229158e…` (2026-12-19 refresh; supersedes `67f73478…`) 227 findings **0 fixable**. | **Evidenced** |

## Scope notes (honest bounds)

- Real-cost repeats are single-call-per-rep shape checks (applied +
  usage>0), not model-quality equivalence; golden outcomes remain
  offline-asserted. Provider free-tier availability is volatile
  (two model retirements/throttles + a daily-quota exhaustion during
  2026-12-16 alone); substitution is a recorded one-line constant
  amendment under the allowance in decisions.md.
- VM hardening residuals: sysctl is the Ubuntu default 1 with
  scoped profiles (good), but the VM user retains password sudo and
  the root disk is small (12G; heavy state lives on the 50G data
  disk). Rootfs rebuilds require unshare, which the scoped profiles
  do not grant — builder runs use a temporary sysctl relaxation,
  restored after (recorded in SPEC).
- Second-host evidence is one VM on one hypervisor; it proves
  portability across Ubuntu/kernel/systemd variants, not hardware
  diversity beyond that.

## Remaining before any provider-backed alpha claim

1. Rows 4–5 Pi output-path work (packet 64) once a Pi integration
   consumer exists.
2. Production-profile long-run repeats (many domains, sustained
   load, restore rehearsal per ROADMAP P4 ordered work) — scoped
   in packet 65 (12-domain pilot definition; production-profile
   stress run separate).
3. Scan refresh cadence (next DB rollover 2026-12-19T19:11:35Z) and
   allowance expiry 2026-12-31 renewal decision.

(GLM-model repeat set removed by owner decision 2026-12-18 — no
longer needed; Nemotron evidence stands.)
