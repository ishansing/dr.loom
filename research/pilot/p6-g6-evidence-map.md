# P6 — G6 Exit & Release Candidate Evidence Map (in progress)

- **Status:** `ACTIVE — IN PROGRESS` (started `2026-12-30`, `ADR-038`; `>= 2027-01-27` end of 4-week minimum)
- **Supported matrix (target 1.0):** Bun `1.5.0` control plane & CI, SQLite
  forward-only `v14`, Git-checkout install (`1A`), bundle-only `systemd --user`
  staging/pilot target, loopback-only dashboard. *(Deferred past 1.0: `1B`
  standalone packaging, Option C app SQLite migrations, remote/auth dashboard.)*

## G6 exit criteria → evidence

| Criterion (`ROADMAP.md §P6`) | Required evidence | State |
| --- | --- | --- |
| Observation duration (≥4 active weeks) | Dated entries in [pilot-attempts.md](pilot-attempts.md) (`2026-12-30` → `>= 2027-01-27`) | **IN PROGRESS** (day 1: `2026-12-30`) |
| Supervised attempts (≥30, full denominator) | Attempt ledger + exclusions + P3 baseline comparison (`bun run baseline` recorded `2026-12-30`, 8/8 lanes 0 failures, `34–39 ms` median) | **SAMPLE MET (`30 / 30`: `20` offline, `10` live OpenRouter; `0` exclusions, `0` safety regressions)** *(≥4-week calendar window still runs to `>= 2027-01-27`)* |
| 3 representative workloads | Existing change (Loom), greenfield TS/Bun utility, `systemd --user` deploy/recovery | **IN PROGRESS** (`3 / 3` active: `existing`, `greenfield`, `deploy-recovery`) |
| Blind non-author operator drill | [operator-drill.md](operator-drill.md) (`1A` install, status/resume, backup/restore) | **PENDING** |
| Pre-GA RC prep (`4A`) | `G4 R-003` cleanup done (PR #68 `9b1c069`); direct rootfs rebuilt to `30952d98…` (`Bun 1.5.0`, `ADR-039`) & qualified with minimized seccomp `4d3230dc…` (`2027-01-01`); Docker `LOOM_LAB_IMAGE` alignment pending | **IN PROGRESS** (`2 / 2` direct) |
| Mandatory deterministic, integration, deploy & golden suites green on RC | Fresh CI + coverage (`>= 97.13% / 93.93%`) + `drill` + `p4-deploy-golden` + live staging deploy | **PENDING** |
| Zero open Critical/High security, data-loss, false-completion, or control failures | `bun audit` + `gitleaks` (`dir`+`git`) + fresh Trivy scan + defect register | **PENDING** |
| Independent boundary review & sign-off | `ishan-reviewer` report + Ishan disposition + product-owner & operator sign-off | **PENDING** |
| Release notes, limitations, support matrix & runbooks | Published alongside frozen RC artifact | **PENDING** |

## Maintenance deadlines during P6

| Item | Date / trigger | Action |
| --- | --- | --- |
| Trivy `0.77.0` DB `8fc6aee6…` | **`2027-01-01T07:08:14Z`** *(latest upstream at `2027-01-01T11:09Z`)* | `wp1scan11` (DB `8fc6aee6ac06632189d18e6b1a30ded7aec23b5baca0c7223c8a9976ed11a135`, `scan11.json` `ff7696760f26fd1c340eedfb58b12e407fc089466ccdd12003a28e09bace38cb`, 239 findings, 0 fixable on `30952d98…`; `8` `UNKNOWN→MEDIUM` vs `wp1scan10`); refresh daily / before `NextUpdate` into `wp1scan<N>` |
| Named HIGH CVE exception (`CVE-2026-146838`) | **`2027-01-11`** | Re-evaluate unfixed `libc-bin`/`libc6` exceptions |
| OpenRouter fixture allowance | **`2027-02-05T00:00:00Z`** | Extend or retire before expiry (`ADR-038`) |
