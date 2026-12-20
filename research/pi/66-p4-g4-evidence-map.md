# P4 — G4 evidence map (draft, awaiting live negative drills and Option A CLI)

Prepared **2026-12-20** on `feat/p4-g4-drills` (based on `master` `8b020e9`
after PR #55 merged). This map links every G4 exit criterion and P4 ordered-work
item ([ROADMAP.md](../../ROADMAP.md#L632-L656)) to exact evidence and open
gaps. It claims **no G4 closure**: G4 exit requires owner disposition, live VM
execution of the two new negative-drill modes once the staging VM is powered
on, and the follow-on `loom deploy ...` operator CLI (Option A).

## Owner scope dispositions (2026-12-20)

- **Slice 3 order:** **Option B** (this evidence map + negative drills) →
  **Option A** (separate PR for the thin `loom deploy ...` CLI).
- **Option C (deferred):** G4 is scoped to **bundle-only** swaps for the first
  supported target profile (`systemd --user` + atomic directory/symlink swap).
  App SQLite migration/backup-restore adapters are deferred until a supported
  target profile ships app schema migrations alongside bundles.

## G4 exit criteria → evidence

| G4 exit criterion (ROADMAP P4) | Evidence | State |
| --- | --- | --- |
| Exact-hash artifact staged and confirmed | Immutable manifest builder & byte re-verify (`src/deploy.ts`, PR #54 `42a838d`); `createSystemdDeployAdapter` with `artifactRoot` / `releasesDir` containment, `fsyncSync` durability, atomic `current` symlink swap, and loopback `http://` probe (`src/deploy-systemd.ts`, PR #55 `8b020e9`); live staging VM rehearsal `p4-staging-systemd-verified` (`v1Sha 0c46286da8f0`, unit `active`, health `v1-ok` HTTP 200). | **Evidenced on staging VM** |
| Missing/changed approval, evidence, or epoch rejects execution | `tests/deploy.test.ts` (PR #54 `42a838d`): cross-intent isolation, grant thread/scope separation, dispatch-time grant recheck, byte re-verify before authorize, validated evidence refs, active kill block, stale lease/epoch via `writeGate`. `tests/deploy-systemd.test.ts` (PR #55 `8b020e9`): `targetStore` binding, `serviceName` validation, `http://` loopback-only `healthUrl`, required `healthUrl`/`probe`, `artifactRoot` and symlinked `releases/` containment. | **Evidenced at unit/integration level** |
| Failed deployment and failed confirmation produce correct recovery/incident evidence | Live VM (PR #55 `8b020e9`): unhealthy `v2` (HTTP 500) → `confirm: failed` → `rollbackOpened: true` → `v1` restored. Portable (`tests/deploy-systemd.test.ts`): live digest drift returns `{ healthy: false, manifestSha256: <actual> }` → `confirm: failed` with measured digest → rollback restores `v1`; `restart` exit non-zero returns `outcome: "unknown"` → blocks `confirmDeploy` until `reconcileDeploy("not-applied", actor: "human:ops")` → settles failure and opens rollback (`cdd5cdf`). Lab-gated `--restart-fail` mode added (`4dcb77d`). | **Evidenced portably + v2-unhealthy live** (live `--restart-fail` pending VM power-on) |
| Restore succeeds on chosen target | Live VM bundle swap restore (`v1` restored after unhealthy `v2`, PR #55 `8b020e9`); synthetic bundle + schema restore (`tests/deploy.test.ts`, `tests/evals/p4-deploy-golden.ts`, PR #54 `42a838d`). | **Evidenced for bundle-only target** (Option C app schema migrations deferred) |
| Double-failed restore escalates to a human instead of looping | Synthetic target (`tests/deploy.test.ts`, `tests/evals/p4-deploy-golden.ts`, PR #54 `42a838d`): `escalated: true`, `needs-human`, dispatch-time incident-wide retry fence. Portable on `createSystemdDeployAdapter` (`tests/deploy-systemd.test.ts`, `cdd5cdf`): double-failed rollback escalates and fences a pre-proposed sibling rollback at `executeDeploy`. Lab-gated `--double-fail` mode added (`4dcb77d`). | **Evidenced portably** (live `--double-fail` pending VM power-on) |
| Staging vs production authorization separation | `tests/deploy.test.ts` (PR #54 `42a838d`): separate staging/prod grant scopes, human-only prod `authorizeDeploy`, staging confirmation grants no prod authority. | **Evidenced at unit/integration level** (real prod-like pilot remains separately owner-authorized) |

## P4 ordered-work coverage

1. **Immutable manifests + narrow target ops** — `buildDeployManifest` (`src/deploy.ts`) and `createSystemdDeployAdapter` (`src/deploy-systemd.ts`, argv-only `systemctl --user`, no shell interpolation, no credentials in bundles/receipts).
2. **R-19 five gates** — `proposeDeploy`, `verifyDeploy`, `authorizeDeploy`, `executeDeploy`, `confirmDeploy` (`src/deploy.ts`, schema v14 append-only tables `deploy_artifacts`, `deploy_chains`, `deploy_gate_events`). Human-only Gate 3 in Slice 1/2.
3. **Target reconciliation for retry/timeout/late completion** — `reconcileDeploy` (`src/deploy.ts`, requires `human:` actor via `reconcileOutbox`), `not-applied` settlement under active kill, deterministic per-step intents and target reservation preventing interleaving.
4. **Restore/rollback through the same gates** — rollback plans bound to the failed chain's settled steps; `bundle` step ID reserved; `confirmDeploy` orders current hash by confirm event; double-failed rollback escalates to `needs-human` with dispatch-time fence.
5. **Migrations & backup-restore** — synthetic paired up/down migration and `SQLITE_FULL` fault rollback evidenced in PR #54 (`tests/deploy.test.ts`); real target app migration/backup-restore adapter **deferred** (Option C, 2026-12-20).
6. **Test targets then real staging** — staging VM verified live for default `v1` → unhealthy `v2` → `v1` restore (PR #55 `8b020e9`); live `--double-fail` and `--restart-fail` pending VM power-on; production-like pilot requires separate owner authorization.

## Open items before G4 closure

1. **Live VM negative drills (blocked on VM power-on as of `2026-12-20T05:08Z`):** run `tests/evals/p4-staging-deploy.ts --double-fail` and `--restart-fail` (with a nonexistent/failing unit) on the staging VM and record sanitized outputs.
2. **Operator CLI (`loom deploy ...`, Option A):** queued as the next slice/PR so operators drive all five gates and reconciliation without test scripts.
3. **Trivy DB freshness:** DB `caf653d5…` (`227` findings, `0` fixable against rootfs `0cdf75fb…`) expires **`2026-12-20T13:11:26Z`**; refresh once the VM is online before relying on post-expiry scan status.
4. **Separate owner decision for production-like pilot / G4 closure:** roadmap approval and staging passes do not authorize production deployment.
