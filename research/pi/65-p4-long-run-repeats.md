# P4 — Production-profile long-run repeats packet (design, 2026-12-16)

Design only: defines the sustained-load and restore-rehearsal runs of
the ROADMAP P4 entry gate ("full-driver/ext4 repeats beyond
raw-adapter lab harnesses" + ordered-work item 4 restore rehearsal).
No execution is authorized by this packet; pilot execution is
lab-gated like other `LOOM_LAB_*` runs.

## Reference envelope (from the shipped profiles)

- `OFFLINE_DOMAIN_PROFILE` / `_V2`: 2 CPUs, **4096 MiB** memory cap,
  256 PIDs, **maxWallMs 1,200,000 (20 min)** per domain, 64 KiB
  control output budget, network-none, readonly rootfs.
- Hosts: host1 (16 threads, 15 GiB, Arch, cgroupfs manager) and
  second host (4 vCPU, 7.8 GiB, Ubuntu 24.04, systemd manager).
  A VM domain at the 4 GiB cap is ~half the second host's RAM —
  sequential (one-at-a-time) execution is the pilot shape; parallel
  domains would need a smaller per-domain cap decision first.

## Pilot run definition (lab-gated, one host at a time)

| Parameter | Pilot value | Rationale |
| --- | --- | --- |
| Domains | 12 sequential full-driver greenfield runs (direct profile) | ~12×(20–40s) ≈ 5–8 min wall; an order past the ×3 repeats so far |
| Per-run checks | identical to greenfield-driver assertions (candidate hash/uid/gid, events, notes) | parity with report59/63 evidence |
| Sampling | host `memory.current`, `pids.current`, loadavg before first and after last run; cgroup.events populated returns to 0 between runs | proves no leak/residue accumulation |
| Fault injection | 1 of 12 runs with worker SIGKILL after `started` (lab crash harness shape), then `recoverDirectDomain` stop-only drain | crash+recovery inside the long run, not just standalone |
| Restore rehearsal | 1 run killed pre-candidate, fresh-operator takeover completes the same domain id's successor run without replaying the killed intent blindly | ROADMAP ordered item 4 rehearsal at lab scale |
| Pass criteria | 12/12 domains stopped with anchored proof; 0 unresolved residue; host memory delta within noise (<100 MiB after settle); no ledger/domain anomalies in the lab DB | — |

## Production-profile step (separate, later)

Sustained wall-clock run approaching profile limits (e.g. one domain
held near maxWallMs with heartbeat load, memory pressure near cap
with explicit breach recording) — requires its own SPEC activation
packet because it deliberately stresses caps rather than sampling
them. Not part of the pilot above.

## Test matrix (pilot harness, test-first at activation)

- Normal sequential completes ×12 with sampling deltas recorded.
- Kill-after-started run: stop-only recovery drains, successor run
  unaffected, killed intent never replayed.
- OOMKill inside domain recorded as failure class, host survives,
  next domain proceeds.
- Deadline expiry mid-run fails closed (`deadline`), leaf anchored
  stop still proven.
- Sampling instrumentation failure must not mask domain outcomes
  (record sampling error separately, never as domain failure).

## Security/observability

Lab harness only (explicit `LOOM_LAB_*` pins, private throwaway
state, one host at a time per CONTRIBUTING). Sanitized summary JSON
only into SPEC (versions/hashes/counts; no IPs/hostnames/usernames).
Any provider use inside the long run remains under the recorded
allowance (expiry-aware; fake transport preferred for the pilot).

## Blast radius / rollback

Pilot executes on lab hosts with throwaway state; rollback is
discarding lab state. No production profile changes. A failed pilot
classifies as evidence, not as a gate regression — the harness must
preserve raw failure classes for the record.

## Definition of done (pilot slice)

Harness committed under `tests/evals/` (lab-gated env pins, skipped
cleanly without them), pilot run on the staging VM (amended from
"both hosts" by owner decision 2026-12-19; host1 pilot parity is
deferred — host1 lab artifacts were cleared and the VM ran both the
12/12 pilot and full production-profile stress), results + sampling
deltas recorded in SPEC/decisions, lint/typecheck/coverage/drill
gates green. This packet alone authorizes no run.

## Closeout status (2026-12-19)

- **12-domain sequential pilot (`tests/evals/p4-long-run-pilot.ts --with-crash`):**
  passed 12/12 lanes on the staging VM (11 greenfield, crash/recovery
  at lane 7, +741,376 bytes memory delta, PIDs 60; exact-12 guard added
  in PR #46).
- **Restore rehearsal (`tests/evals/p4-long-run-crash.ts --restore` / `--restore-fence`):**
  passed on the staging VM (ADR-034, PR #44).
- **Production-profile stress (`tests/evals/p4-long-run-stress.ts`):**
  passed full profile on the staging VM (PR #48: deadline 1,200,074 ms
  at 1,200,000 ms, memory cell OOM-killed at cap `failure="worker"`,
  both successors greenfield-pass, `MemAvailable` 7431→7380 MiB, zero
  leftover `loom-direct-*` scopes; hardened + smoke re-verified in PR #52).
- **Host1 parity:** not run (deferred by owner decision 2026-12-19).
