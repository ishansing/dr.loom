# Review: Source-only image vulnerability research — c09ee2c

- **Review ID/date:** ISHAN-c09ee2c-2026-12-10-R2; 2026-12-10.
- **Author:** AI review assistant for Ishan Singh.
- **Candidate:** `c09ee2cac62696120af4456c96570d44fcc190a2`.
- **Diff base:** `7f52c4f526f32b8e64cd76b75b0ae30cd7c45302`.
- **Scope:** Report43 and associated SPEC, decisions and offline-runner contract modifications; four documentation files only.
- **Exclusions:** Code review, implementation authority, executed scanning, image admission and release authorization.
- **Evidence provenance:** Parent supplied sanitized clean Git status on `feat/p2-isolated-runner`, ahead one, at newer HEAD `171ae4eccc6db6030cff2c895ef3f1e5abd8f045`. Parent verified Report43 and the contract match the candidate; both were directly inspected. Newer working-tree SPEC/decisions edits are **out of scope**; candidate requirements below rely on parent-supplied candidate evidence. Governance was consulted contextually. Official-document observations and command results were supplied by the parent, not executed or fetched by this assistant.
- **Prior advisory:** The preceding advisory in this conversation, ID `ISHAN-c09ee2c-2026-12-10`; persistence path not supplied. This revision incorporates additional evidence for the same candidate. All four findings remain open; no signed disposition is superseded.
- **Status:** DRAFT — AWAITING ISHAN REVIEW.

## Executive recommendation

**CHANGES REQUESTED** for the source-only research/documentation gate.

Report43 correctly disclaims scanner execution and image qualification. Its proposed acceptance commands nevertheless filter out unfixed vulnerabilities, its database instructions do not preserve freshness enforcement, ambient configuration is incompletely controlled, and material source claims lack durable citations.

These are bounded procedure and reviewability defects. No exploitation, false passing scan or unsafe admission was observed. This recommendation is not human sign-off, G0/G2 closure, implementation approval or release authorization.

## Scope and requirements coverage

| Requirement/boundary | Evidence | Assessment |
|---|---|---|
| Fixed candidate and documentation-only scope | Parent Git evidence and four-file change inventory | Satisfied; full candidate SPEC/decisions excerpts unavailable |
| No install, pull, scan or qualification claim | Report43:3–6, 55–61 | Satisfied |
| Exact platform-manifest target | Report43:10–16 | Satisfied as procedure; digest not independently revalidated |
| Separately approved severity gate | Candidate SPEC:1828, parent-supplied; Report43:26–35 | Gap: R-001 |
| Refuse stale databases | Candidate SPEC:1553, parent-supplied; Report43:36–41 | Gap: R-002 |
| Trusted effective scanner configuration | Report43:29–30, 46–50 | Gap: R-003 |
| Durable official-source evidence | Report43:20–24; parent citation checks | Gap: R-004 |
| Cross-document consistency | Contract:134; parent summaries of SPEC/decisions | Partially assessed; exact candidate excerpts still needed |
| Callers, tests, fixtures, config, exports and lockfile | Only four documentation files changed | Runtime review N/A; proposed scanner configuration assessed above |
| Cancellation, concurrency, migrations and recovery | No implementation changes | N/A to this slice; no implementation assurance granted |
| Signature and runtime qualification | Report43:55–61 | Deferred, explicitly unresolved |

## Findings

### R-001 — Fixed-only filtering predetermines the acceptance threshold

- **Severity:** Medium. **Status:** Open.
- **Evidence/artifact:** Candidate Report43:26–35 proposes Trivy `--ignore-unfixed` and Grype `--only-fixed`, with severity-based failure. Candidate SPEC:1828 reserves severity-gate approval separately, according to parent-supplied evidence.
- **Confirmed observation:** Parent-fetched [Grype filtering documentation](https://oss.anchore.com/docs/guides/vulnerability/filter-results/) states that `--only-fixed` excludes `not-fixed`, `wont-fix` and `unknown`, and that `--fail-on` evaluates only findings remaining **after filtering**. Its source link identifies commit `40c517c490599ce08e28c1e2d537f7803ce3ec0f`. Parent-fetched Trivy documentation likewise describes fixed-only filtering.
- **Impact/trigger:** Following these command shapes could allow an unfixed critical vulnerability to fall outside the acceptance threshold without an approved exception policy. Grype JSON can retain suppressed findings in `ignoredMatches`; this is **not** a claim that all underlying data disappears.
- **Minimal remedy:** Collect a complete, unfiltered inventory and define a separate owner-approved acceptance gate, explicitly addressing unfixed findings and exceptions.
- **Acceptance proof:** Revised command shapes distinguish inventory from acceptance; the approved policy covers fixed and unfixed vulnerabilities and documents suppression handling.
- **Proposed owner:** Research author/integrator; acceptance-policy owner.

### R-002 — Database freezing is conflated with freshness acceptance

- **Severity:** Medium. **Status:** Open.
- **Evidence/artifact:** Candidate Report43:38–41 recommends disabling Grype auto-update and age checks for pinned databases. Candidate SPEC:1553 requires refusal of stale databases, according to parent-supplied evidence.
- **Confirmed observation:** No equivalent freshness check or replay-only restriction accompanies the age-check bypass.
- **Impact/trigger:** A future operator could use an expired frozen database for fresh acceptance. No stale scan or admission was observed.
- **Minimal remedy:** Preserve age validation or require an explicit equivalent freshness check for acceptance. Separate historical replay from current qualification.
- **Acceptance proof:** Procedure records database build time, approved age limit and fail-closed refusal behavior; historical replay cannot establish current qualification.
- **Proposed owner:** Research author/integrator.

### R-003 — Ignore-file precautions do not isolate effective configuration

- **Severity:** Medium. **Status:** Open.
- **Evidence/artifact:** Candidate Report43:29–30 recommends an empty CWD or `--ignorefile ""`; lines 46–50 require recording inputs but do not establish trusted configuration.
- **Confirmed observation:** Parent-fetched official documentation identifies Trivy configuration/environment inputs and Grype CWD, home and XDG configuration discovery. Empty CWD or disabling one ignore-file input does not control those other sources.
- **Impact/trigger:** Ambient exclusions, VEX, filters or database settings could alter a future result despite the recorded command shape. No affected execution was observed.
- **Minimal remedy:** Specify trusted explicit configuration and controlled environment/config-discovery behavior for each pinned tool. Retain sanitized effective settings and relevant hashes without dumping credentials or inspecting credential stores.
- **Acceptance proof:** Version-specific evidence covers precedence and discovery paths; the procedure excludes unintended policy inputs.
- **Proposed owner:** Research author; future scan executor.

### R-004 — Material source claims are not durably reviewable

- **Severity:** Medium. **Status:** Open.
- **Evidence/artifact:** Candidate Report43:20–24 cites eight official bodies and privately retained hashes. Parent deterministically confirmed zero external source URLs; its sole relative link resolves at the candidate. Historical delegate report/manifest files are now unavailable.
- **Confirmed observation:** The report lacks a retained source ledger linking claims to original evidence. This is a reviewability gap, **not evidence that historical hashes were fabricated**.
- **Impact/trigger:** Reviewers cannot reproduce the original source assessment after temporary evidence loss. Current official pages are new corroboration, not proof that historical bytes were identical.
- **Minimal remedy:** Retain sanitized URLs, versions/revisions, retrieval dates, hashes and supporting excerpts or stable references. Correct the unconditional checksum-verification claim at Report43:40: parent-fetched Grype CLI documentation makes import verification conditional on a checksum query parameter. Substantiate or qualify “Java DB irrelevant here” at line 37.
- **Acceptance proof:** Material claims map to durable evidence; replacement checks are dated and distinguishable from lost historical evidence.
- **Proposed owner:** Research author/integrator.

## Verification evidence

| Exact command/check | Executor/provenance | Result | Scope/limitations |
|---|---|---|---|
| `git status --short --branch` | Parent-supplied | Clean; ahead one | HEAD is newer than candidate |
| `git diff c09ee2c HEAD -- research/pi/43-p2-image-vulnerability-scan-research.md docs/p2-offline-runner-contract.md` | Parent-supplied | Empty | Establishes equality for these files only |
| `git diff-tree --check c09ee2c^ c09ee2c` | Parent-supplied | Exit 0 | Whitespace only; not semantic validation |
| Candidate changed-file and citation checks | Parent-supplied deterministic checks | Four documentation files; zero external Report43 URLs; relative link resolves | Does not recover original source bodies |
| Direct Report43/contract inspection | AI assistant, read-only | Findings above | Candidate identity relies on parent equality evidence |
| Current official scanner-document checks | Parent-supplied fetch observations | Supports filtering, configuration and conditional-import findings | Not original historical bytes; no independent fetch here |
| Historical delegate evidence availability | Parent-supplied | Report and manifest unavailable | Historical verification cannot be repeated |
| Runtime tests, scans, installs and pulls | Not run | No results | Outside source-only scope |

**Unrun/incomplete checks:** Exact candidate SPEC/decisions review and durable source-claim validation remain needed for complete research closure. Application lint/typecheck/tests/coverage are N/A to documentation-only behavior. Trusted secret scanning and dependency checks were not established; no later code/release-gate credit follows.

## Deferred obligations and residual risks

- Separately approve scanner installation, binary/version pins, database provenance/freshness, layer pulls and severity/exception policy before execution.
- Any approved execution must retain actual results, exit codes, hashes and sanitized effective configuration.
- Signature verification and untrusted-runtime qualification remain independent blockers; scanning does not replace either.
- Registry/account eligibility and anonymous-pull behavior require execution-time confirmation without exposing credentials.
- Exact candidate SPEC/decisions excerpts remain missing. Newer edits were not treated as candidate evidence.
- This AI assessment is not independent human sign-off.

## Action list for Ishan

1. Accept, reject or return R-001–R-004; request corrected procedure and aligned cross-document wording.
2. Request exact sanitized candidate SPEC/decisions excerpts to complete consistency review.
3. Require a durable source ledger and clearly dated replacement evidence for unavailable historical sources.
4. Review any revised candidate separately. Accepting this report does not authorize scanning, implementation or phase advancement.

## Human disposition — Ishan Singh only

- **Decision:** PENDING (approve report / request changes / reject).
- **Reviewed candidate:** PENDING.
- **Accepted findings/conditions and rationale:** PENDING.
- **Reviewer/date/signature or attributable approval reference:** PENDING.
- **Phase advancement/deployment authorization:** separate owner action; not granted.

Not checked: full candidate SPEC/decisions snapshots, original fetched bodies or scanner execution.
Risk: the proposed procedure needs correction before supporting image qualification.

## Parent verification addendum — 2026-12-10

The advisory above is retained as returned. The parent inspected the complete
four-file candidate diff using `git show --format=fuller c09ee2c --`, including
the exact SPEC and decisions additions, and separately read exact candidate
SPEC excerpts with `git show c09ee2c:SPEC.md`. Thus the agent's missing-excerpt
limitation applies to its own inspection, not the parent's cross-document
review. The candidate does reserve severity-policy approval, reject stale
databases, disclaim execution and keep qualification blocked. No additional
cross-document finding was identified.

The returned review's prior-advisory ID and R2 suffix are agent-supplied;
the parent has not established a separately persisted earlier advisory under
that ID. They do not establish a previous human disposition.

Fresh corroborating sources inspected by the parent (not recovered historical
source bodies):

- [Grype filtering, pinned documentation source](https://github.com/anchore/oss-docs/blob/40c517c490599ce08e28c1e2d537f7803ce3ec0f/content/docs/guides/vulnerability/filter-results.md):
  failure thresholds follow filtering; suppressed JSON findings remain in
  `ignoredMatches`.
- [Grype configuration, pinned documentation source](https://github.com/anchore/oss-docs/blob/40c517c490599ce08e28c1e2d537f7803ce3ec0f/content/docs/reference/grype/configuration.md):
  CWD/home/XDG discovery, ignore rules and default 120-hour database age limit.
- [Grype CLI reference](https://oss.anchore.com/docs/reference/grype/cli/):
  checksum-query conditional database import verification; fail-on exit 2.
- [Trivy image CLI reference](https://trivy.dev/docs/latest/guide/references/configuration/cli/trivy_image/):
  fixed-only filtering, separate config and ignore-file controls.
- [Trivy configuration](https://trivy.dev/docs/latest/guide/configuration/):
  CLI/environment/config precedence and ambient CWD configuration risks.

The Grype CLI/config exit-code documentation disagreement is reproducible in
current documentation; recording it as an unresolved version-specific contract
is appropriate. Any nonzero execution result must still prevent acceptance;
operational errors are not evidence of a completed vulnerability assessment.
No scanner execution, registry access, image-layer pull, installation,
credential inspection, source-report correction, commit or push occurred.
