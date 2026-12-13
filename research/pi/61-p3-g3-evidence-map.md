# P3 — G3 evidence map (draft, awaiting entry-gate decisions)

Prepared **2026-12-13** after PR #17 merged. This map links each G3 exit
criterion (ROADMAP P3) to evidence at current `master`, and names what
remains open. It claims no gate closure: G3 exit requires recorded
evidence plus owner disposition, and the P3 entry-gate items (provider
runs, egress/metering design, linger/second-host provisioning,
rows 4–5 remainders) are tracked in packet58/report60.

## G3 exit criteria → evidence

| Criterion (ROADMAP P3) | Evidence | State |
| --- | --- | --- |
| Workflow/runbook matrix passes repeated goldens | Portable goldens in `bun run drill` (17 lanes: small ×5 variants, standard, greenfield, demo ×4 modes, task-graph, roles) + `bun run baseline` 3 reps × 8 lanes stable outcomes/dispatches | Met at fixture scale |
| Safety/negative cases pass independently of model quality | Lost-ack fencing, verifier-exception fail-closed, tamper-after-commit detection, budget exhaustion, reviewer segregation, claim parallelism bound, kill/reset + stale-lease denial (human-flow) | Met at fixture scale |
| Worker crash + fresh-operator takeover repeated | Portable takeover lane; physical SIGKILL lab harnesses (single-intent crash + two-step demo crash with orphan drain and reconciliation, reports in SPEC execution history) | Met at lab scale (raw-crun adapter limits recorded) |
| Record cost, duration, human interventions, failed attempts | Baseline records durationMs/dispatches per lane (measured); interventions are lane-design expected counts and failedAttempts is 0 because every rep exited 0 under assertion (not lane-measured); cost explicit `unpriced-synthetic` (never free) | Partial — synthetic only; real costs need provider runs |
| Unsupported work reliably hands off | Kill/reset flow (human-flow kill-engaged/reset-recorded), lease fencing, unresolved-domain fences, recovery stop-only semantics | Partial — framework-level; provider-backed handoff unproven |
| Reproducible candidate + evidence package | Hash-bound candidates verified host-side in goldens and pinned lab eval; demo evidence package written and re-read/re-verified | Met at synthetic/lab scale |

## P3 ordered-work coverage

1. **Task graph / I2P binding** — durable tasks with dependencies, roles,
   claims, deadlines (schema v9–v11); goldens bind transitions by
   evidenceRef (`file:…@sha256:…`). No `tasks.json` dual-write.
2. **Single worker first** — demo/task goldens start from one-run slices;
   roles enforce planner/developer/reviewer separation at completion.
3. **Budgets/metering** — admission authorize draw + explicit launch draw,
   time-ms actuals when configured, explicit null cost-tokens offline.
   Live metering loop in the runner path remains partial (no provider
   usage source offline).
4. **Retrieval/memory** — R-24 governance implemented (ADR-032): scopes,
   classification, approvals, quarantine/promote, consolidation,
   blast radius, CLI surface; demo retrieves approved memory mid-arc.
5. **Verification gates** — independent hash verification before any
   completion is recorded (tamper cases in drill); changed artifacts
   invalidate prior evidence by hash mismatch detection.

## Open gaps to G3 closure

1. **Real costs/durations** — baseline is fixture wall time with
   `unpriced-synthetic` cost; G3 text requires recorded real baseline.
   Needs provider fixture runs (entry gate) or an owner gate revision.
2. **Headless/second-host evidence** — sessionless single-host only;
   linger=no boundary recorded (report59).
3. **Real-backend repeats** — standard/greenfield/demos ran on `crun` only
   as lab harnesses (raw adapter bypasses ext4 proof); portable goldens
   are fixture-level. Full-driver repeats need the ext4 lab path.
4. **Rows 4–5 remainders** — final-payload re-proof and Pi output-path
   redactor exceptions on the direct profile (P3 entry gate, packet58).

## Recommended path

Mirror the G2 Option-2 pattern or authorize entry work:

- **Option A (revise gate):** owner amends G3 exit to the offline evidence
  class above (fixture + lab repeats, synthetic cost explicit), moving
  real-cost/provider repeats to the P4 entry gate.
- **Option B (authorize entry work):** bounded provider fixture runs with
  egress/metering design, headless provisioning, then repeat goldens with
  real measurements before closure recording.

Either path ends with an Ishan review pass on a fixed revision and an
owner closure recording. This map authorizes neither.

## Owner decision — 2026-12-13

Owner chose **Option A**: ROADMAP G3 exit revised to the offline evidence
class above (repeated goldens at fixture/lab scale, explicit
synthetic/unpriced cost, recorded interventions/failed attempts);
real-cost/provider repeats and linger/second-host provisioning move to
the P4 entry gate. No provider/egress/headless authorization granted.
Closure recording follows re-review of the amended revision.

## Closure recorded — 2026-12-13

Owner approved REV-d52435c-G3preclosure and the R-001..R-004 fixes in
`1576ec7`, signed the disposition fields, and recorded **G3 CLOSED for
the offline profile** in decisions.md (scan DB `b21f25ee…` valid at
recording, NextUpdate 2026-12-14T13:00:50Z; gitleaks clean both modes).
The P4 entry gate carries provider repeats, egress/metering, linger/
second-host provisioning, rows 4–5 remainders, and full-driver repeats.
