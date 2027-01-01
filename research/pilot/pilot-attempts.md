# P6 Pilot — Supervised Workflow Attempt Log (append-only)

- **Pilot window:** `2026-12-30` → `>= 2027-01-27` (minimum **4 active weeks**)
- **Target sample:** **≥30 recorded supervised attempts** (include failures,
  refusals, handoffs, and exclusions — never only successes)
- **Cohort (`ADR-038`, `1A`):**
  1. `existing` — Loom itself (non-sensitive code/docs change)
  2. `greenfield` — small greenfield TS/Bun utility repo
  3. `deploy-recovery` — `systemd --user` staging bundle swap + rollback
- **Provider / budget pin (`2A`):** OpenRouter free-tier fixture model
  (`nvidia/nemotron-3.5-lightning:free`), allowance expires
  **`2027-02-05T00:00:00Z`**, hard `cost-tokens` cap enforced.
- **Sanitization rule:** Never record raw prompts, credentials, `.env` values,
  internal IPs, hostnames, or PII.

## Running summary

- **Recorded attempts:** `18 / 30` (started **`2026-12-30`**; `13` offline, `5` live-model)
- **By workload:** `existing: 6` | `greenfield: 6` | `deploy-recovery: 6`
- **Excluded attempts (with reason):** `0`
- **Safety regressions / kill pauses:** `0`
- **P3 baseline anchor (`2026-12-30`, `9b1c069`, Bun `1.5.0`, `bun run baseline`):**
  8 lanes × 3 runs, **0 failed attempts**, medians `34–39 ms` (`small: 34 ms`,
  `standard: 37 ms`, `greenfield: 36 ms`, `demo: 36 ms`, `demo-memory: 37 ms`,
  `demo-tasks: 36 ms`, `demo-memory-tasks: 39 ms`, `demo-budget-memory: 37 ms`),
  `cost: "unpriced-synthetic"`.

## Attempt ledger

> *Review note (day 1, `#1–#7`):* policy hashes and numeric `cost-tokens` caps
> required by `SPEC.md` P6 §5 were not captured on `#1–#7` — record them from
> `#8` onward. Attempts `#5–#7` ran on VM Bun `1.4.4` (pre-rebuild vs target
> `1.5.0` control-plane matrix).
| # | Date (UTC) | Workload | Repo ref / SHA | Bun / model / policy pin | Outcome | Interventions | Tokens / cost | Recovery time | Notes / evidence ref |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `2026-12-30` | `existing` | `dr.loom` `9b1c069` | Bun `1.5.0` / offline (no model) / schema `v14` | `passed` (`committed`) | `0` | `0` tokens / `0` | N/A | Kickoff baseline: `init` → `task create/claim/complete` → `committed` → CLI `status`/`audit`/`kill status` + dashboard `200 OK` (`183 ms`, throwaway DB cleaned) |
| 2 | `2026-12-30` | `existing` | `dr.loom` `9b1c069` | Bun `1.5.0` / `nvidia/nemotron-3.5-lightning:free` / `ADR-033` cap `1_000_000_000` (`1B` tokens); `ADR-038` expiry | `passed` (`applied`, HTTP `200`) | `0` | `176` tokens / `$0` (free tier) | N/A | Live `loom gateway call` (`4266 ms`), `intent 0136a718…`, `bodySha256 d046b3c3…`, `outbox` settled (`0` unresolved), `killBlocked: false` (`trace:gateway-call:2176e456-18a1-44d7-b289-a00a0fb26642`). *Note: `gateway call` did not call `recordFinish`, so `openActions` also left `fixture:gateway` `allowed/pending` (same root cause as `#4`; blocks `kill reset`).* |
| 3 | `2026-12-30` | `greenfield` | `p6-greenfield-duration` `1e9997c` | Bun `1.5.0` / offline (no model) / schema `v14` | `passed` (`verify` `committed`) | `0` | `0` tokens / `0` | N/A | Scaffolded zero-dep TS/Bun `parseDuration` repo (`bun test`: `3 pass / 0 fail / 17 expect()`, `4.00 ms`); Loom `init --scale greenfield` → 3/3 task graph (`scaffold-repo` → `implement-parse-duration` → `verify-tests`) `completed` → `plan`/`build`/`verify` `committed` → `audit` `0` unresolved, `killBlocked: false`, dashboard `200 OK` (`1199 ms`, `runId: p6-003-greenfield`, `trace:git:1e9997c`) |
| 4 | `2026-12-30` | `greenfield` | `p6-greenfield-duration` `e0545d8` | Bun `1.5.0` / `nvidia/nemotron-3.5-lightning:free` / `ADR-033` cap `1_000_000_000` (`1B` tokens); `ADR-038` expiry | `passed` (`verify` `committed`, recovered) | `1` | `1261` tokens / `$0` (free tier) | `<2 min` (manual resume) | Added `formatDuration` (`bun test`: `6 pass / 0 fail / 34 expect()`, `5.00 ms`). Live `gateway call` settled (`29.5 s`, `intent 5b864d50…`, `payload_hash dc6a806b…`, `trace:gateway-call:ed71c9b7-a2d6-4736-99f0-5b7f2f841bf6`); wrapper script threw `readRunStatus is not a function` post-dispatch; resumed from `outbox_events` at `epoch: 2` with **0 duplicate replay** → 3/3 tasks `completed`, `outbox`/`domains` `0` unresolved, `openOutbox: 0`, `killBlocked: false`, dashboard `200 OK`. Confirmed bug: `openActions` left `fixture:gateway` `allowed/pending` after `outbox` settled (missing `recordFinish`, blocks `kill reset`). |
| 5 | `2026-12-30` | `deploy-recovery` | `dr.loom` `9b1c069` | VM Bun `1.4.4` / offline / `systemd --user` | `passed` (`restored: true`) | `0` | `0` tokens / `0` | `1870 ms` | Live `p4-staging-deploy.ts` default: `v1` (`1c7647d3f71c`) → unhealthy `v2` (`05c9a355c81f`) → rollback `v1`; unit left `active` (`v1-ok`), temp unit/dir cleaned up |
| 6 | `2026-12-30` | `deploy-recovery` | `dr.loom` `9b1c069` | VM Bun `1.4.4` / offline / `systemd --user` | `passed` (`escalated: true`) | `0` | `0` tokens / `0` | `1428 ms` | Live `p4-staging-deploy.ts --double-fail`: double-failed rollback escalated with `siblingFenced: true`; temp unit/dir cleaned up |
| 7 | `2026-12-30` | `deploy-recovery` | `dr.loom` `9b1c069` | VM Bun `1.4.4` / offline / `systemd --user` | `passed` (`rollbackOpened: true`, retried; raw tries: `2`) | `1` | `0` tokens / `0` | `116 ms` | Live `p4-staging-deploy.ts --restart-fail`: `reconciled: "not-applied"`, `rollbackOpened: true`; first try used `Type=simple` (`systemctl restart` returned `0`, assertion caught it), switched fixture unit to `Type=oneshot` (`ExecStart=/bin/false`); temp unit/dir cleaned up |
| 8 | `2026-12-31` | `existing` | `dr.loom` `2ba3c08` | Bun `1.5.0` / `nvidia/nemotron-3.5-lightning:free` / `policyPin sha256:47f7dbb5…` (`cost-tokens` cap `1_000_000_000`, `ADR-038` expiry `2027-02-05T00:00:00Z`) | `passed` (`applied`, `kill reset` unblocked; raw tries: `2`) | `1` | `177` tokens / `$0` (free tier) | N/A | End-to-end verification of PRs #71/#72/#73 on live `master`: `loom gateway call` (`2496 ms`, HTTP `200`, `intent 5eaa4b96…`, `bodySha256 0193501f…`, `openActions: 0`, `openOutbox: 0`, `unresolvedDomains: 0`, final audit row `fixture:gateway allowed/completed`). `kill engage` → `plan-reset` (`blocked: false`, `snapshotHash a5fab4ad…`) → `kill reset` (`resetOk: true`, `killAfterBlocked: false`). First try passed `plan.snapshot` instead of `plan.snapshotHash` in wrapper script. (`trace:gateway-call:031ac5bd-19e0-40e6-9219-8eea232bb936`) |
| 9 | `2026-12-31` | `greenfield` | `p6-greenfield-duration` `adce362` | Bun `1.5.0` / offline (no model) / schema `v14` / `policyPin` N/A (no model) | `passed` (`verify` `committed`) | `0` | `0` tokens / `0` | N/A | Added `isValidDuration` and `src/cli.ts` (`parse`/`format`, exit `1`/`2` on invalid input; `bun test`: `8 pass / 0 fail / 45 expect()`, `66.00 ms`). Loom `init --scale greenfield` → 3/3 tasks `completed` (`add-validator` → `add-cli` → `verify-cli`) → `plan`/`build`/`verify` `committed`, `audit` `0` unresolved (`runId: p6-009-greenfield`, `trace:git:adce362`). |
| 10 | `2026-12-31` | `existing` | `dr.loom` `2ba3c08` | Bun `1.5.0` / offline (no model) / schema `v14` / `policyPin` N/A | `passed` (fail-closed refusals; `889 ms`) | `0` | `0` tokens / `0` | N/A | Verified negative paths: missing DB **not created** (`status`/`audit`/`deploy status`); `deploy status` refused missing DB (exit `1`); killed run refused `record` (exit `1`) & `gateway call` (exit `1`); stale epoch `0` refused `record` (exit `1`). *Doc discrepancy caught:* `docs/runbooks.md:39` claims `status`/`audit` refuse missing stores, but CLI `status` and `audit` exit `0` (`{"domains":[],"fenced":false}` on `audit`) without creating a DB. (`runId: p6-010-refusal`). |
| 11 | `2026-12-31` | `greenfield` | `p6-greenfield-duration` `adce362` | Bun `1.5.0` / `nvidia/nemotron-3.5-lightning:free` / `policyPin sha256:47f7dbb5…` (`cost-tokens` cap `1_000_000_000`, `ADR-038` expiry `2027-02-05T00:00:00Z`) | `passed` (`applied`, `kill reset` unblocked; raw tries: `2`) | `1` | `221` tokens / `$0` (free tier) | N/A | Live `gateway call` on `p6-009-greenfield` (`3944 ms`, `intent 2b63ce41…`, `bodySha256 1cbe3211…`, `openActions: 0`, `openOutbox: 0`) → `kill engage` → `plan-reset` (`blocked: false`, `snapshotHash cf849a86…`) → `kill reset` (`killAfterBlocked: false`). First try with a separate `runId` while `p6-009` held the live 60s lease was properly denied (`Gateway lease denied`). (`trace:gateway-call:73bf799f-9a8e-46be-bbad-0264e4fee58d`). |
| 12 | `2026-12-31` | `existing` | `dr.loom` `2ba3c08` | Bun `1.5.0` / offline (no model) / schema `v14` / `policyPin` N/A | `passed` (backup/restore verified; `224 ms`) | `0` | `0` tokens / `0` | `224 ms` | `docs/runbooks.md §2` drill on `p6-greenfield-duration` store: `PRAGMA wal_checkpoint(TRUNCATE)` → copy to disposable path → SHA-256 match `ccfbc8cc47652a2dc13c0e96b3b697b02b3c179ccc233db06201c58a1f374bfc` → `audit` `0` unresolved → `status` `committed` → dashboard `200 OK` (disposable copy cleaned). |
| 13 | `2027-01-01` | `deploy-recovery` | `dr.loom` `22e6216` | VM Bun `1.5.0` / offline / `systemd --user` / `policyPin` N/A | `passed` (`restored: true`) | `0` | `0` tokens / `0` | `1466 ms` | Live `p4-staging-deploy.ts` default on Bun `1.5.0`: `v1` (`0318b78c0992`) → unhealthy `v2` (`4129d721644b`) → rollback `v1`; unit left `active` (`v1-ok`), temp unit/dir cleaned up. |
| 14 | `2027-01-01` | `deploy-recovery` | `dr.loom` `22e6216` | VM Bun `1.5.0` / offline / `systemd --user` / `policyPin` N/A | `passed` (`escalated: true`) | `0` | `0` tokens / `0` | `1410 ms` | Live `p4-staging-deploy.ts --double-fail` on Bun `1.5.0`: double-failed rollback escalated with `siblingFenced: true`; temp unit/dir cleaned up. |
| 15 | `2027-01-01` | `deploy-recovery` | `dr.loom` `22e6216` | VM Bun `1.5.0` / offline / `systemd --user` / `policyPin` N/A | `passed` (`rollbackOpened: true`) | `0` | `0` tokens / `0` | `118 ms` | Live `p4-staging-deploy.ts --restart-fail` on Bun `1.5.0` (`Type=oneshot`, `ExecStart=/bin/false`): `reconciled: "not-applied"`, `rollbackOpened: true`; temp unit/dir cleaned up. |
| 16 | `2027-01-01` | `greenfield` | `p6-greenfield-duration` `b5eab52` | Bun `1.5.0` / offline (no model) / schema `v14` / `policyPin` N/A | `passed` (`verify` `committed`) | `0` | `0` tokens / `0` | N/A | Added `sumDurations` and `compareDurations` + README (`bun test`: `11 pass / 0 fail / 54 expect()`, `26.00 ms`). Loom `init --scale greenfield` → 3/3 tasks `completed` (`sum-fn` → `compare-fn` → `verify-sum-compare`) → `plan`/`build`/`verify` `committed` (`runId: p6-016-greenfield`, `trace:git:b5eab52`). |
| 17 | `2027-01-01` | `existing` | `dr.loom` `168c7cd` | Bun `1.5.0` / offline (no model) / schema `v14` / `cost-tokens` cap `100` | `passed` (budget & memory guards; `15 ms`) | `0` | `0` tokens / `0` | N/A | Verified `checkCostBudget` denies `estimate: 101` against cap `100` (`usedAfter: 0`), secret-shaped memory body denied, `instruction-bearing` write flagged and quarantined via human approval action (`runId: p6-017-gov`, throwaway DB cleaned). |
| 18 | `2027-01-01` | `greenfield` | `p6-greenfield-duration` `b5eab52` | Bun `1.5.0` / `nvidia/nemotron-3.5-lightning:free` / `policyPin sha256:47f7dbb5…` (`cost-tokens` cap `1_000_000_000`, `ADR-038` expiry `2027-02-05T00:00:00Z`) | `passed` (`applied`, dashboard redacted) | `0` | `166` tokens / `$0` (free tier) | N/A | Live `gateway call` on `p6-016-greenfield` (`2473 ms`, `intent 3de7b20c…`, `openActions: 0`). Dashboard `/api/snapshot` returned `200` with `outbox[].payload` and `leases[].workspace` omitted; `Host: localhost` returned `403`. (`trace:gateway-call:a3ec2a73-7324-421c-9942-4d73d016dbf2`). |

## Exclusions log

| Date (UTC) | Attempt / ref | Reason excluded | Reviewed by |
| --- | --- | --- | --- |
| *(none yet)* | — | — | — |
