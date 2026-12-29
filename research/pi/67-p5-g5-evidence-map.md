# P5 — G5 evidence map and closure packet (changes requested; awaiting remediation/disposition)

Updated **2026-12-28** on `docs/p5-g5-review` (from clean `master` `06cf4b3`
after PRs #60 `644d4d6`, #61 `dcbd669`, #62 `399f7c6`, and #64 `06cf4b3`
merged; issue #63 closed). Advisory review
[2026-12-28-p5-g5-gate-06cf4b3.md](../reviews/2026-12-28-p5-g5-gate-06cf4b3.md)
(`G5-20261228-01-AI-01`) returned **`CHANGES REQUESTED`**.

> **Status:** **READY FOR HUMAN DISPOSITION (not yet closed).** **R-001**
> (fresh `gitleaks` + Trivy `wp1scan7`), **R-003 / R-005 / R-007** docs,
> **R-004** (expanded redacted HTML tables + pager `&run=` + `scope="col"` +
> skip link), **R-006** (coverage `97.13% / 93.93%`, `root` caveat), automated
> **R-002** drills/100k-audit benchmark, **Git-checkout install/update/uninstall
> drill (`1A`, Bun `1.5.0`, `dcbd669` → `63253a8`)**, and **Ishan Singh's
> `2.5 s` scripted CLI walkthrough** (owner-relayed; unassisted runbook-only
> observation stays in P6) are evidenced below. Standalone binary/tarball
> packaging (`1B`) is deferred to pre-GA (owner decision `2026-12-29`). Only
> real host `ENOSPC` note (prior lab proof on 2 GiB ext4 + 64 MiB tmpfs),
> Ishan's explicit human disposition on `G5-20261228-01-AI-01`, and owner G5
> closure approval remain open. No production-like
> pilot authority is implied; P6 remains separately owner-authorized.

## G5 exit criteria → evidence

| G5 exit criterion (ROADMAP P5) | Evidence | State |
| --- | --- | --- |
| Read-only dashboard & CLI projections (bounded pagination, `asOf`, no write authority, escaping, keyboard-accessible, local bind) | `src/dashboard.ts`, `src/index.ts`, `src/cli.ts` (`loom dashboard`), `tests/dashboard.test.ts` — PR #61 (`dcbd669`), PR #64 (`06cf4b3`, ADR-036), and `docs/p5-g5-review` (**R-004** closed: redacted HTML tables for leases/threads/approvals/interrupted/outbox/domains, truncation suffixes, pager `&run=` preserved, `scope="col"`, skip link). | **Evidenced** |
| Operator hardening & runbooks (R-003/R-004/R-005, install/recovery/kill/deploy/restore/maintenance) | `src/cli.ts` safe R-003 diagnostics, `src/deploy.ts` terminal guards, `src/deploy-systemd.ts` `defaultProbe` body drain, `docs/runbooks.md` (incl. R-004 symlink-before-restart recovery, `loom dashboard` `localhost`→`403` / `500` troubleshooting, and §7 retention) — PR #60 (`644d4d6`), PR #62 (`399f7c6`), PR #64 (`06cf4b3`), `docs/p5-g5-review`. | **Merged & updated** |
| Reproducible install, exact runtime pins, frozen lockfile, zero runtime deps, license & CI pinning | `package.json` (`MIT`, zero runtime `dependencies`), `bun.lock`, `.github/workflows/ci.yml` (`bun-version: 1.5.0`, `bun install --frozen-lockfile`, `bun audit`), `tests/p5-drills.test.ts` (pins + fresh DB init/reopen/cleanup), plus **Git-checkout lifecycle drill (`1A`, 2026-12-29, Bun `1.5.0`)**: clone `dcbd669` → `--frozen-lockfile` → init/seed `run-life` → update to `63253a8` → `--frozen-lockfile` → CLI `status`/`audit` + dashboard `200 OK` → remove dir (`LIFECYCLE_OK`). Standalone binary/tarball (`1B`) deferred to pre-GA. Pinned rootfs `0cdf75fb…` stays Bun `1.4.4`. | **Evidenced (Git-checkout profile; `1B` deferred)** |
| Fresh install, upgrade from prior schema, backup/restore on separate target, failed-upgrade rollback | `tests/schema-v2.test.ts` (v2–v14 migrations) + `tests/p5-drills.test.ts`: fresh install CLI/dashboard smoke, WAL-checkpointed SHA-256 backup/restore preserving run/task/deploy/audit rows, legacy `v1` → `v14` upgrade, and faulted migration recovery from verified backup copy. | **Evidenced (portable drills)** |
| Storage-failure / read-only / corrupt / missing DB / provider-outage / operator-disconnect drills | `tests/p5-drills.test.ts` + `src/dashboard.ts` `openExistingDb` `503` catch: `0o444` DB & `0o555` parent dir (WAL `-shm` fail-closed; `root` caveat noted), corrupt DB `503` without host-path leak, missing DB never created, `executeGatewayCall` HTTP `503` + timeout outage drill, expired lease closing admission with no dashboard running. | **Evidenced (portable)**; host `ENOSPC` covered historically on 2 GiB ext4 / 64 MiB tmpfs lab |
| Retention, archival, secret handling, deletion/export policy & security scans | `docs/runbooks.md` §7 (trigger-enforced append-only tables, `transitions` app-enforced caveat, `fixture:gateway-call` prompt persistence vs redacted dashboard). Fresh scans (2026-12-28): `gitleaks 8.30.1` `dir` (`7.77 MB`) + `git` clean; `bun audit` clean (14 packages); Trivy `0.77.0` DB `07d60aea…` (`scan7.json` `c816de0a…`, `NextUpdate 2026-12-29T13:15:19Z`) **229 findings, 0 fixable** (0 delta vs `wp1scan6`). | **Evidenced (R-001 closed)** |
| Drift/calibration & price/policy provenance | `docs/runbooks.md` §5 recurring maintenance table + `tests/evals/p3-baseline.ts` (`bun run baseline`); OpenRouter fixture allowance bounded (`2027-01-08T00:00:00Z`). | **Documented** |
| Load measurement & timed operator orientation (`R-002` / Issue #63 `R-006`) | `tests/evals/p5-load-bench.ts` (100k valid audit rows, Bun `1.5.0`, Ryzen 9 5900HS / 16 threads, 20 samples): **`p50 331.76 ms`**, **`p95 793.03 ms` <= `1000 ms`**, `max 925.22 ms`, HTML `p95 0.2 ms`. Orientation timing (`2026-12-29`, `88f035f`): owner relayed that **Ishan Singh** ran the provided step-by-step CLI walkthrough in **`2.5 s`** (`<= 05:00`; *scripted commands supplied — unassisted blind runbook-only test stays noted for P6*). | **Benchmark evidenced; Ishan-run scripted CLI (`2.5 s`)** |
| Independent review & owner G5 closure approval | `ishan-reviewer` advisory report `G5-20261228-01-AI-01` persisted (`CHANGES REQUESTED`, disposition `PENDING`; updated artifact ready for re-review). | **Open gate** |

## Support matrix (private-beta ceiling)

- **Control plane & CI:** Bun `1.5.0`, SQLite forward-only schema `v14`, MIT
  license, zero runtime npm dependencies.
- **Staging deploy target:** bundle-only `systemd --user` profile (G4 closed at
  `5d1fe24`; Option C app SQLite migrations remain deferred).
- **Isolated worker rootfs:** pinned `0cdf75fb…` (Bun `1.4.4`; rebuild required
  before aligning with Bun `1.5.0`).
- **Dashboard:** local loopback-only (`127.0.0.1` / `::1` / `[::1]`; `localhost`
  rejected `403`); remote public hosting and authentication remain out of scope.

## Recurring maintenance & open dates

| Item | Next date / trigger | Action |
| --- | --- | --- |
| Trivy `0.77.0` DB `07d60aea…` | **`2026-12-29T13:15:19Z`** | Refresh DB and rescan pinned rootfs `0cdf75fb…` (latest `wp1scan7` `c816de0a…`: 229 findings, 0 fixable, 0 delta vs `wp1scan6`). |
| OpenRouter fixture allowance | **`2027-01-08T00:00:00Z`** | Owner decision to extend or retire `GATEWAY_FIXTURE_ALLOWANCE_EXPIRES_AT`. |
| Named HIGH CVE exception (`CVE-2026-146838`) | **`2027-01-11`** | Re-evaluate unfixed `libc-bin`/`libc6` exceptions. |
| Rootfs / Bun alignment | Next rootfs rebuild | Rebuild `0cdf75fb…`, re-qualify lab + Trivy baseline, then bump `1.4.4` → `1.5.0` pins. |

## Deferred items carried into pre-pilot / P6

- CLI `loom deploy propose --reason promote` and unused `confirm --artifact-root`
  cleanup (remaining **G4 R-003**).
- `fixture:` / `synthetic: true` retirement once a non-synthetic target profile
  is authorized (remaining **G4 R-004**).
- Multi-store `deriveCurrentDeployHash` filtering if one environment hosts
  multiple target stores (remaining **G4 R-005**).
- **Option C** app SQLite migration/backup-restore target adapter.
- Remote/authenticated dashboard hosting (if ever requested).
- Real production-like pilot (P6 — requires separate explicit owner
  authorization and ≥4 active weeks / ≥30 supervised workflow attempts).
