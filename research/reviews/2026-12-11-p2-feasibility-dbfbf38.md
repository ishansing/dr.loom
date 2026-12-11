# Review: WP-0a feasibility documentation — dbfbf38

- **Review ID/date:** dbfbf38-WP0a / 2026-12-11, final advisory revision.
- **Author:** AI review assistant for Ishan Singh.
- **Candidate:** `dbfbf38f45550baced71e66360562131863895e6`.
- **Diff base:** `3130cc1106558c21f92628d4a870193e80e252bf`.
- **Scope:** Changes to `SPEC.md`, `decisions.md`, and `research/pi/45-p2-direct-sandbox-feasibility.md`; connected identity-mapping and observer requirements.
- **Exclusions:** Runtime implementation, sandbox launches, host qualification, dependency changes and deployment authorization.
- **Evidence provenance:** Parent confirms clean candidate HEAD on `feat/p2-isolated-runner`, with no dirty divergence. Candidate documents and connected contract excerpts were directly inspected. Git/check results, installed-manual summaries and official-source verification are parent-supplied evidence—not commands or network requests performed by this assistant.
- **Revision context:** Supersedes earlier advisory responses in this session for the same candidate. No persisted or signed prior report was supplied.
- **Status:** DRAFT — AWAITING ISHAN REVIEW.

## Executive recommendation

**CHANGES REQUESTED** for acceptance of the WP-0a documentation record.

Correct the committed local-account disclosure and make the historical validation claim reproducible and appropriately bounded. Add source provenance and identify the mapping configuration underlying the proposed ACL identity.

The runtime direction is plausible: parent-verified crun 1.31 documentation supports the proposed mapping, and Firecracker documentation supports the vsock correction. Runtime qualification and performance measurement remain separately authorized future work.

This recommendation is not human sign-off, G0/G2 closure, phase advancement or release authorization.

## Scope and requirements coverage

| Requirement/boundary | Evidence | Assessment |
|---|---|---|
| Fixed artifact and baseline | Parent Git identity/status evidence | Satisfied through supplied evidence |
| Documentation-only change | Parent deterministic changed-path check | Satisfied: three documentation files |
| Seven scoped phase sections | SPEC:280, 601, 873, 1290, 1602, 1888, 2121 | Satisfied for WP-0a additions |
| Separate spike/backend authorization | Report45:44–52, 86–89, 124–130; ADR-031:3011–3012 | Satisfied |
| Account-evidence sanitization | Report45:37; SPEC:4328; AGENTS:89–91 | Gap: R-001 |
| Reproducible verification record | SPEC:4338–4342 | Gap: R-002 |
| Runtime-source traceability | Report45:33, 90–108; parent source verification | Gap: R-003 |
| Proposed namespace mapping | Report45:37, 93; pinned crun documentation | Supported conditionally; clarification R-004 |
| Durable domain identity and subtree stop proof | Report45:75–79; observer contract:15, 229–241 | Inherited limitation, not diff-new |
| Runtime/performance qualification | Report45:89–101, 112–121 | Deferred to WP-0b |
| Artifact provenance and scanning | Report45:80–82, 122 | Deferred; no qualification claimed |
| Application tests, coverage and migrations | No application/dependency changes | N/A to documentation-only delta |
| Human disposition | Report45:124–130 | Pending; no authority granted |

## Findings

### R-001 — Medium: Raw local-account evidence was committed

- **Evidence:** Candidate report45:37 and SPEC:4328 contain a literal local-account identifier. AGENTS:89–91 requires scrubbing local usernames/paths and keeping unsanitized evidence out of commits/uploads.
- **Confirmed observation:** Both documents persist unnecessary identifying account evidence. The identifier is not repeated here.
- **Impact/scenario:** Sharing the commit or report exposes local identifying information and violates repository evidence-hygiene requirements.
- **Minimal remedy:** Replace the entry with `<operator>:100000:65536`, retaining the technically relevant allocation. Inspect the scoped delta for similar account/path disclosures.
- **Acceptance proof:** Sanitized candidate excerpts and reviewed diff covering both locations. Do not represent manual inspection as a complete secret scan.
- **Proposed owner:** Parent integrator.

### R-002 — Medium: Historical validation claim lacks an exact, reproducible check record

- **Evidence:** SPEC:4339–4341 records an “assert-based Python doc/link/host check” and says host facts match probes, but omits the exact invocation and retained output.
- **Confirmed observation:** Historical output retention is unavailable. The parent’s fresh deterministic repository check establishes document structure, links and changed paths—not kernel/device permissions, cgroup controls or subordinate-ID values.
- **Important distinction:** An older validator was inspected as text and does not substantiate those host facts. There is insufficient evidence to conclude that the candidate’s generic claim refers to that older script; no such equivalence is asserted here.
- **Impact/scenario:** A later reviewer cannot reproduce the recorded validation or distinguish document assertions from actual host observations.
- **Minimal remedy:** Record the exact historical command, script identity, result and retained evidence if recoverable. Otherwise state that the historical invocation/output is unavailable and narrow the claim to what can be supported. Do not run new host probes merely to repair the documentation.
- **Acceptance proof:** A precise verification ledger separating fresh repository checks, historical host observations and unavailable evidence.
- **Proposed owner:** Parent integrator.

### R-003 — Low: New runtime facts lack source provenance in the candidate

- **Evidence:** Report45:33 and 90–108 introduce runtime semantics. Parent’s deterministic check found zero primary external citation URLs; no source ledger exists for report45.
- **Confirmed observation:** Follow-up primary-source review corroborates material statements, but that evidence is absent from the reviewed artifact.
- **Impact/scenario:** Future reviewers cannot readily reproduce the research or distinguish pinned crun behavior, installed-manual evidence and current-main Firecracker documentation.
- **Minimal remedy:** Add concise references or a source ledger with revision/package version, relevant section and verification provenance. Label current-main documentation and untested proposals explicitly.
- **Acceptance proof:** References cover the added claims, including mapping, cgroup-manager selection, vsock, seccomp, swap control and unit collection.
- **Proposed owner:** Parent integrator.

### R-004 — Low: Mapping recommendation omits its selected configuration

- **Evidence:** Report45:37, 93 and SPEC:4333–4334 propose `65532 → 165531`. Connected tests explicitly require UID/GID rows `[0, current UID, 1]` and `[1, 100000, 65536]` before applying `165531` ACLs (`tests/evals/runner-domain.ts:281–300`).
- **Confirmed observation:** The recommendation does not name the mapping mode or explicit configuration.
- **Technical clarification:** The arithmetic is valid for crun 1.31’s documented automatic nonroot mapping when a user namespace is not specified. It is **not** an arithmetic error. Explicit OCI mappings can legally select another layout.
- **Impact/scenario:** A future spike could copy the ACL identity while selecting a different explicit mapping.
- **Minimal remedy:** State the assumed crun automatic mapping or specify explicit UID/GID rows. Require actual-map verification before relying on numeric ACLs.
- **Acceptance proof:** Documentation explains the configuration and `100000 + (65532 − 1) = 165531`; WP-0b acceptance checks both actual maps.
- **Proposed owner:** Developer preparing WP-0b.

## Verification evidence

| Exact command/check | Executor/provenance | Result | Scope/limitations |
|---|---|---|---|
| `git status --short --branch` | Parent | Clean candidate HEAD; feature branch ahead five | Assistant did not execute Git |
| `bun run lint` | Parent fresh check | Exit 0; 39 files | Lint only |
| `git diff-tree --check 3130cc1 dbfbf38` | Parent fresh check | Exit 0 | Diff hygiene only |
| Deterministic read-only repository Python check; exact invocation not supplied | Parent fresh check | Four report45 local links and governance line ranges resolve; report has 130 lines; zero primary external citation URLs; only three documentation files changed | Does not validate host capabilities |
| Historical assert-based document/link/host check | Candidate SPEC:4339–4341 | Recorded exit 0 | Exact invocation/output unavailable; R-002 |
| Historical validator text inspection | Parent | String assertions, tool-presence checks, ADR status, links and protected-path checks identified | Not executed; cannot identify it as the candidate’s historical check |
| [crun 1.31 manual source](https://raw.githubusercontent.com/containers/crun/1.31/crun.1.md) | Parent official-source verification | Supports automatic mapping, cgroup-manager distinctions and experimental pidfd-receiver annotation | Documentation, not runtime qualification |
| [OCI runtime-spec v1.2.1 Linux configuration](https://raw.githubusercontent.com/opencontainers/runtime-spec/v1.2.1/config-linux.md) | Parent official-source verification | Confirms configurable UID/GID mapping fields | Does not establish selected spike configuration |
| [Firecracker vsock documentation](https://raw.githubusercontent.com/firecracker-microvm/firecracker/main/docs/vsock.md) | Parent official-source verification | Supports host AF_UNIX / guest AF_VSOCK distinction | Current-main, not installed-version qualification |
| [cgroups(7)](https://man7.org/linux/man-pages/man7/cgroups.7.html) | Parent official-source verification | Distinguishes direct membership, subtree population and recreatable paths | No live cgroup inspection |
| Installed bwrap/systemd/crun manual inspection | Parent summaries | Corroborates supplied runtime semantics | Candidate lacks source ledger |
| Trusted secret scan | Not performed | No result | Gitleaks unavailable in historical record; no substitute claimed |

No host capability probes, sandbox launches, tests, scanner runs or dependency installations were performed for this review. Official-source fetches were parent research only.

Application typecheck, tests, coverage, drills and dependency audit are N/A to this documentation-only delta—not fresh non-regression passes. Exact document-validation provenance remains incomplete; runtime qualification checks are intentionally deferred.

## Deferred obligations and residual risks

- **Inherited recovery issue—not introduced by this diff:** Report45:75–79 overstates a leaf path as durable identity and direct `cgroup.procs` emptiness as stop proof. Paths can be recreated; direct membership excludes descendants. Even subtree `populated 0` excludes neither escape nor repopulation. Resolve retained identity/generation, containment, exit and no-repopulation requirements before backend adoption. See observer contract:15, 229–241 and parent-verified cgroups documentation.
- **Inherited ADR assertions:** ADR-031:3039–3043 retains pidfd-from-birth and resolved-provenance language. Report45:60–82 identifies corrections required before acceptance. These are inherited Proposed-design issues, not new runtime defects.
- **Pidfd nuance:** crun documents experimental init-pidfd delivery to a Unix socket. This does not establish Bun descriptor-receive support or end-to-end availability, and does not provide durable identity after controller loss.
- **`--collect`:** Failed-unit state is unloaded too. No actual evidence loss was observed. Before adopting the fallback, specify durable capture of required exit/failure/resource evidence.
- **Performance:** Capture a baseline and define workload, thresholds and heartbeat/lease failure criteria before the spike. Missing measurements are not current WP-0a defects.
- **Future qualification:** Mapping, headless operation, delegation, seccomp, swap limits, rootfs protection, descendant cleanup and crash recovery remain untested.
- **Scanner limitation:** Resolve applicable trusted-scanner obligations before affected code/release closure; document checks are not equivalent.
- **Review independence:** This is AI advisory review relying partly on parent attestations, not independent human approval or production qualification.

## Action list for Ishan

1. Accept, reject or return R-001; request sanitization in both documents.
2. Accept, reject or return R-002; require exact historical provenance or an explicit unavailable-evidence qualification.
3. Accept, reject or return R-003 and R-004; request source references and selected mapping assumptions.
4. Track inherited recovery/ADR issues separately and resolve them before backend adoption.
5. Request fresh lint, document validation and sanitized Git evidence for the corrected candidate; approval does not transfer automatically.
6. Keep WP-0b authorization separate from acceptance of this report.

## Human disposition — Ishan Singh only

- Decision: PENDING (approve report / request changes / reject).
- Reviewed candidate: PENDING.
- Accepted findings/conditions and rationale: PENDING.
- Reviewer/date/signature or attributable approval reference: PENDING.
- Phase advancement/deployment authorization: separate owner action; not granted.

Not checked: live runtime behavior, host capabilities or a trusted secret scan; no commands or network requests were performed by this assistant.
Risk: this feasibility record is not backend qualification or recovery proof.

## Parent evidence addendum — 2026-12-11

The advisory above is retained as returned. The parent read the full candidate
diff (`git show --format=fuller HEAD --`) and confirmed candidate file equality
with `git diff --quiet dbfbf38 -- SPEC.md decisions.md
research/pi/45-p2-direct-sandbox-feasibility.md` (exit 0).
The parent treats cgroup identity/subtree proof and failure-evidence retention
as prerequisites for future implementation, separately from the four numbered
documentation findings in this advisory. No observed cleanup failure, false
qualification or runtime change is claimed.

The fresh repository-only Python check was executed as `python3 -` with this
input; it neither runs nor validates historical host probes:

```python
import re
import subprocess
from pathlib import Path

p = Path("research/pi/45-p2-direct-sandbox-feasibility.md")
t = p.read_text()
links = 0
for href in re.findall(r"\]\(([^)]+)\)", t):
    if href.startswith(("https://", "http://", "#")):
        continue
    assert (p.parent / href.split("#")[0]).resolve().is_file(), href
    links += 1
for path in ["SPEC.md", "decisions.md"]:
    text = Path(path).read_text()
    for end in re.findall(
        r"45-p2-direct-sandbox-feasibility\.md#L\d+-L(\d+)", text
    ):
        assert int(end) <= len(t.splitlines())
print("PASS: report45 local links", links,
      "and governance line ranges within report")
print("Primary external source citations in report45:",
      len(re.findall(r"https?://", t)))
print("Review scope changed files:", subprocess.check_output(
    ["git", "diff", "--name-only", "3130cc1", "dbfbf38"], text=True
))
```

Result: exit 0, four local links, line ranges within the 130-line report,
zero primary external source URLs and only the three scoped documents changed.
File/line checks establish existence/range bounds, not semantic anchor validity,
host capabilities or runtime correctness.

Installed manual bodies were read using Python `gzip`, not by running the
tools or querying systemd. SHA-256 of the compressed installed documentation:

| Manual | SHA-256 |
|---|---|
| `bwrap.1.gz` | `8e34b4164581c2ff40fc9bc2e75f20ec25e4f10a65415d13ea73435254fafc86` |
| `crun.1.gz` | `54db31f6c5bf05d36d34a0488e48013d2af2addc6d987c825c183cb96e17598f` |
| `systemd-run.1.gz` | `6a432a73dff1d8854e0c8b19f638053948f336ac9e5dbe90d2dfb733071ea417` |
| `systemd.resource-control.5.gz` | `5d7681427975af37a7344c94ec7cee8740b58e046910dcfccf58a9a763ef75a9` |

The installed `systemd-run` manual states `--collect` unloads the transient unit
after completion even if it failed; default successful units are already
unloaded. The installed bubblewrap manual specifies compiled cBPF for
`--seccomp FD`; the resource-control manual maps `MemorySwapMax` to
`memory.swap.max`. These support the review's semantics, not proof that the
proposed fallback configuration works.

Only this advisory was added by the review. No original research/governance
file was changed; no commit, push, host reprobe or sandbox execution occurred.
