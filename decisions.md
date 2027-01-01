# Loom — Architecture and Critical Decision Log

This is an append-only record of significant decisions, not a task diary.
Consult it with [SPEC.md](SPEC.md) before implementing a relevant change.
Accepted records are design choices, not claims that code or production gates
have passed. Existing architecture/research decisions remain in their linked
sources; this log does not retroactively change their dates or approval state.

## Recording rules and ADR format

Append when choosing/changing a dependency, data/authority boundary, meaningful
workaround, verification strategy or upstream escalation. Record the choice
when made, before the implementation obscures its alternatives. Use the next
unused sequential ID. Append supersession/status events with dates and links;
preserve earlier rationale instead of silently rewriting history.

Each record uses:

- **ID & Timestamp:** `[ADR-XXX] - YYYY-MM-DD (Phase X)` and a short title.
- **Status:** `Proposed | Accepted | Deprecated | Superseded by ADR-YYY`.
- **Context & Problem Statement:** the triggering constraint or requirement.
- **Options Evaluated:** at least two real viable paths and their tradeoffs.
  If a hard constraint leaves only one viable path, state that constraint and
  the eliminated alternatives; do not invent a viable unsafe option.
- **Decision & Rationale:** chosen path and the evidence/authority for choosing it.
- **Consequences & Tech Debt:** operational/performance impact, limits, owner and
  follow-up. Use “not measured” where no experiment establishes a benefit.

## [ADR-001] - 2026-10-21 (Governance bootstrap)

**Title:** Reuse the canonical SPEC for dynamic phase governance.

**Status:** Accepted.

**Context & Problem Statement:** The requested playbook calls for root
`spec.md` and `decisions.md`. Loom already has a normative `SPEC.md` with many
links, plus a product roadmap. Two tracked files differing only by letter case
would collide on common case-insensitive filesystems and confuse ownership.

**Options Evaluated:**

1. Keep `SPEC.md`; add one replaceable active-phase section with the seven
   required headings, preserving the architecture requirements above it.
2. Keep `SPEC.md` for architecture and use a separate `phase-spec.md` for phase
   execution. This separates concerns but introduces another mandatory document
   and diverges further from the requested name.
3. Rename the existing contract to `ARCHITECTURE.md` and introduce lowercase
   `spec.md`. This is portable but requires broad link/path churn for no current
   behavioral benefit.

**Decision & Rationale:** Choose option 1 as the smallest complete adaptation
of the user's governance request. `AGENTS.md` defines the workflow, `SPEC.md`
owns architecture plus clearly scoped active-phase requirements, `ROADMAP.md`
owns sequencing and `decisions.md` owns critical rationale. Avoid a case-only
duplicate and do not replace the architecture contract with a task scratchpad.

**Consequences & Tech Debt:** No runtime/schema/API or measured performance
change. Before a new authorized phase, update only the active-phase block;
completed phase evidence remains in Git history. If multiple simultaneous
phase specifications become necessary, revisit option 2 explicitly. Owner:
implementing developer; follow-up at the next phase kickoff.

## [ADR-002] - 2026-10-21 (Governance bootstrap)

**Title:** Use reviewed local governance and scope-aware, evidence-based gates.

**Status:** Accepted.

**Context & Problem Statement:** Automatic pulls of unspecified upstream rules
can merge unrelated changes or admit unreviewed instructions. The requested
SOP supplies no upstream rules URL/ref. Loom has three smoke tests, no dedicated
E2E runner/coverage threshold and no installed secret-scanner command; calling
all production checks green would misrepresent the current evidence.

**Options Evaluated:**

1. Version the user's adapted SOP locally and use its reviewed Git revision;
   configure external provenance only when an owner supplies/approves it.
2. Maintain a separate approved SOP repository with a pinned revision, fetch
   updates read-only, and review/promote them as governed changes. This is viable
   once the source, trust owner and compatibility policy are known.

**Decision & Rationale:** Use option 1 now; leave external synchronization
explicitly unconfigured rather than invent a source. Preserve the requested
lint → typecheck → test/coverage → security order. Required missing checks block
the affected code/release phase; justified docs-only N/A is not a code waiver.
Commits need an explicit request or approved phase commit policy; uploads,
pushes, deployments and phase advancement retain separate authorization.

**Consequences & Tech Debt:** No automatic pull, dependency update, upstream
issue publication or production action. A dependency audit/manual diff review
is not a complete secret scan or production certification. The next application
phase must establish appropriate integration/regression coverage, a comparable
coverage baseline and a trusted scanner as required by its risk. Owner:
implementing developer; review/approval remains with the project owner/operator.
No productivity or performance gain has been measured.

## [ADR-003] - 2026-10-22 (P0 runtime comparison)

**Title:** Compare the researched release with trusted offline fixtures outside Loom.

**Status:** Accepted for the bounded experiment, not runtime/backend adoption.

**Context & Problem Statement:** The owner approved offline-only P0 evaluation.
Previous temporary installations are gone. Existing probes exercise different
workloads and cannot establish comparative effort or hard-crash safety. Docker
does not report rootless mode on this host; an empty bubblewrap domain works.

**Options Evaluated:**

1. Reproduce the researched `1.3.0` release with one shared synthetic contract,
   verified dependencies outside Loom, and an experimental bubblewrap launcher.
2. Rebase experiments to the newest release immediately; this may resolve known
   issues but invalidates prior assumptions and requires a larger source audit.
3. Wait for a rootless container installation before any runtime experiments;
   this delays even reviewed synthetic offline comparisons.

**Decision & Rationale:** Choose option 1 for this first evidence package.
Revalidate primary-source release facts separately. Run only trusted synthetic
code, with clear environment, no network, minimal read-only runtime/dependency
mounts and a disposable writable fixture. Test boundary failures before runtime
execution. This launcher is research-only, not a production containment backend;
no host settings, daemon privileges, Loom dependency or support pin changes.

**Consequences & Tech Debt:** Shared assertions can compare adapter seams, not
model quality or production enforcement. Clean reopen must not be labeled
hard-crash/replay proof; missing cases remain open. Whole-domain quotas, seccomp,
provider mediation and supported host selection still need qualification before
untrusted execution. Developer owns evidence and recommendation; owner approves
any runtime/backend promotion. No measured performance benefit is claimed.

## [ADR-004] - 2026-10-22 (P0 recovery experiments)

**Title:** Measure actual process crashes and restore from quiesced copies.

**Status:** Accepted for synthetic research only; no runtime promotion.

**Context & Problem Statement:** Clean reopen passed but does not establish
saved-task replay authorization, uncertain-effect handling or storage leadership.
Durable `1.4.0` introduces a schema migration that older code cannot reopen.

**Options Evaluated:**

1. Externally SIGKILL isolated runners at observable checkpoints; keep the
   synthetic authority/effect target outside; test migration only on copies.
2. Use cooperative close and in-process interruption; simpler but cannot prove
   process-crash recovery and may exercise different runtime paths.
3. Test migration on the only fixture database and attempt code downgrade;
   viable only with a separately verified backup, but adds avoidable evidence risk.

**Decision & Rationale:** Choose option 1. Compare Durable's saved-task recovery
with an explicitly supervised new SDK prompt, not a fictional shared replay API.
Unknown unsafe effects get reconciliation, not blind retry. Demonstrate native
storage ownership limits separately from a standard-library external file-lock
fixture. Back up only after whole-domain exit and verified SQLite checkpoint;
migrate clones and restore a separate copy with the older version.

**Consequences & Tech Debt:** These are process-failure and local filesystem
tests, not host/power-loss or distributed leadership proof. The file lock is a
fixture, not production fencing; unsafe concurrent opens are deliberate negative
tests on throwaway stores only. `1.4.0` stays in a separate external installation.
Owner: developer supplies evidence; project owner reviews revision selection,
durability assumptions and promotion. No effect or model quality promise follows.

**2026-10-22 implementation finding:** Killing only the outer bubblewrap process
immediately after native startup info could leave its namespace init alive; an
after-runtime-ACK heartbeat test did not cover that window. The research launcher
now gates COMMAND startup on a parent handshake, captures the namespace-init
pidfd and sends SIGKILL through that identity, then waits for namespace exit
before any workspace reuse. This uses native Linux identity/lifecycle primitives,
not PID-number guessing or a runtime ACK. A deterministic immediate-stop self-test
and detached-writer test cover both windows; production quotas/seccomp and host
failure behavior remain outside this experiment's certification.

## [ADR-005] - 2026-10-22 (P0 runtime recommendation)

**Title:** Prefer upstream Pi coding-agent SDK `1.4.0` for the first isolated adapter.

**Status:** Accepted — owner approved 2026-10-22; not a dependency pin or G0 closure.

**Context & Problem Statement:** The bounded comparison now has shared offline
workload, process-crash/owned-effect, storage ownership/restore and pinned I2P
skill/contract evidence. One runtime is needed before adapter implementation;
maintaining two execution loops would add unsupported scope. Both runtimes still
require Loom-owned authority, output handling, isolation and independent completion.

**Options Evaluated:**

1. Coding-agent SDK `1.4.0` at source tag commit
   `4a080252f06caf63a525d7873c5d94d3c23887e0`: native Agent Skills discovery,
   command expansion, session/tool APIs and the existing T-08–T-11 adapter shape.
   Loom must explicitly own interrupted-work retry/reconciliation.
2. Durable `1.4.0`: native saved-task/submission recovery and checkpointing, but
   explicit owned skill-context integration, changed adapter/session-reader APIs
   and a schema-2 upgrade/restore lifecycle. Its tasks need not duplicate Loom
   state, but that separation must be designed and tested.
3. Keep the tested SDK `1.3.0` baseline: less revision change now, but omits the
   shipped resume/tool-activation fixes. Exact `1.4.0` shared/skill/crash checks
   now provide direct evidence instead of assuming compatibility from changelogs.

**Decision & Rationale:** Choose option 1 for the first supported adapter,
following the owner's approval of the recommendation.
Native skill handling reduces the initial integration surface and preserves the
planned SDK/session-reader architecture. SDK `1.4.0` passes the selected synthetic
contract and failure corpus on Node/Bun. This is architectural fit, not a measured
model-quality, latency, security-superiority or engineering-hours claim. Durable's
recovery advantages remain real; neither runtime eliminates the owned effect or
external supervisor requirements. Use only one execution loop.

**Consequences & Tech Debt:** Keep `FRAMEWORK_REF`, Loom manifest/lock and normative
authority boundary unchanged until approved promotion work. Native SDK skill
expansion passes unknown/missing skills through as text; Loom must validate
revision, hashes, exact skill selection and required children before invocation.
The snapshot's externally installed specialist children are not bundled/verified
by this experiment; full workflows requiring them remain unsupported until
provisioned against locks. SDK resume needs truthful committed-state recovery,
no automatic replay of uncertain non-idempotent effects, and exact-hash trusted
verification. Production backend/provider/MCP/output/usage qualification, secret
scanning and independent review remain open. Owner: developer scopes dependency
promotion and the adapter backlog for separate implementation approval.
See the [comparison and proposed manifest](research/pi/17-p0-runtime-recommendation.md).

**Status event — 2026-10-22:** Proposed → Accepted after the user explicitly
approved the elaborated recommendation. The selected runtime is upstream
`@earendil-works/pi-coding-agent@1.4.0` at source tag commit
`4a080252f06caf63a525d7873c5d94d3c23887e0`. This accepts the design direction
only: no Loom dependency installation, framework re-pin, paid call, deployment,
commit/publication or G0/P1 advancement is authorized by this approval.

## [ADR-006] - 2026-10-22 (P0 support profile)

**Title:** Target rootless Docker for the first Linux/local execution profile.

**Status:** Accepted as a design target — owner selected it explicitly; setup
and qualification are not approved or completed by this decision.

**Context & Problem Statement:** The first profile needs one whole-runtime
isolation backend. The owner initially approved Linux/local evaluation and now
selected rootless Docker, plus a disposable Loom checkout as the real reference
repository. The observed Docker daemon does not report rootless mode; passing
bubblewrap research probes does not certify either production backend.

**Options Evaluated:**

1. Rootless Docker: OCI packaging and native container lifecycle/resource
   controls, with explicit rootless host setup and qualification still required.
2. Bubblewrap: already useful for local synthetic experiments, but production
   resource limits/seccomp/lifecycle packaging would need additional owned work.

**Decision & Rationale:** Target option 1 for the first Linux x86_64/local profile;
reuse platform container controls instead of promoting the research launcher as
a production service. Use a disposable Loom checkout with synthetic fault
injection as the first representative Bun/TypeScript workload. Never expose the
live Loom checkout, protected ledger or credentials to that worker.

**Consequences & Tech Debt:** This does not configure the current daemon, install
packages, provision resources, start containers or enable untrusted execution.
The trusted supervisor controls Docker; the runner receives no Docker socket or
host credential mounts. Rootless identity, cgroup/resource support, pinned image,
network/provider mediation, mount policy and whole-domain cleanup need evidence
before the selected profile can be called supported. No privileged/rootful or
unsandboxed fallback. Bubblewrap remains a research fixture only. Owner:
developer proposes the exact host/backend version profile; operator approves
setup and supplies qualification access separately. No safety/performance
advantage has been measured by this selection.

**Profile event — 2026-10-22:** Owner selected the current Linux x86_64/Omarchy
reference snapshot for initial lab qualification, with one worker, 2 CPUs,
4 GiB RAM, 256 PIDs, 2 GiB enforced persistent writable data and a 20-minute
deadline. These are accepted qualification targets, not measured capacity or
production support. Rootless setup, disk-quota mechanism and production-host
qualification remain separate gates; no system changes were authorized.

**Setup event — 2026-10-22:** Owner separately authorized the lab setup. Installed
the official static Docker/rootless-extras `29.9.2` (download SHA-256 recorded in
the G0 pack) under `$HOME/bin`, with upstream static `slirp4netns 1.3.6` and
bundled `rootlesskit 3.3.0`; created and started a user `docker.service`; kept the
prior rootful `default` context current and added a separate `rootless` context.
Daemon reports `rootless`, `overlayfs` and cgroup driver `systemd`. Controlled
tests observed a `100000 100000` CPU quota with 20/21 periods throttled, a 512 MiB
memory limit with a 32 MiB over-limit process OOM-killed (exit 137), and a 64-PID
limit with fork denied at 16. A `--pids-limit=64` container whose PID 1 and child
ignored `SIGTERM` was stopped with `docker stop -t 1`: exit 137, no surviving host
process and no heartbeat write after stop. A `--storage-opt size=64m` probe wrote
128 MiB successfully, so that option is **not enforced** on this rootless
overlayfs/btrfs host. The owner chose a provisioned hard cap instead: a fixed-size
2 GiB ext4 workspace image (`$HOME/.local/share/loom-lab/workspace-2g.img`,
`mkfs.ext4 -m 0 -N 200000 -L loom-workspace -E root_owner=$UID:$GID`, user-level
udisks loop mount under `/run/media/$USER/loom-workspace`) is the only persistent
writable run volume. With a read-only rootfs and 64 MiB tmpfs `/tmp` and
`/dev/shm`, a 2.3 GiB fill hit ENOSPC at 1.9 GiB (`dd` exit 1) and a 100 MiB
`/tmp` fill hit ENOSPC at 64 MiB. Docker's image/metadata store remains
supervisor-owned and uncapped, so runner log caps and a mount preflight are
required; boot persistence and loop cleanup authorization are unqualified. The
logged `restoring thread network namespace failed` line matches known detach-netns
noise reported by a Moby maintainer on working setups; port publishing itself
remains untested. `--skip-iptables` was needed because `nf_tables` was not loaded.
Not qualified: runner integration of the workspace cap and log limits,
linger/boot start, final digest-pinned runtime image, provider-broker integration,
port publishing and production-host support. The existing rootful daemon was not
modified. Rollback is the rootless setuptool uninstall plus removal of only the
user-level unit/binaries/context and the workspace image/loop mount; never touch
the rootful daemon.

**Amendment — 2026-12-11 (direct-crun P2 profile):** Owner accepted ADR-031
and amends this profile: rootless Docker remains the fallback/legacy adapter,
and direct rootless `crun` + cgroup v2 (offline profile, network none) is the
primary P2 direct-domain profile, subject to the WP-2b-3 lab pass-path and
the scan acceptance policy recorded in ADR-031's acceptance record. This
amendment does not qualify any production host, waive the workspace-cap /
mount-preflight requirements above (now enforced for direct spawns too), or
close G2.

## [ADR-007] - 2026-10-22 (P0 framework baseline proposal)

**Title:** Retain and revalidate the existing framework pin for the first small fix.

**Status:** Accepted — owner chose retain/revalidate on 2026-10-22.

**Context & Problem Statement:** The SDK decision is accepted, but the sibling
framework has advanced from pinned `2.1.0` to `4.0.0`. The read-only
[baseline review](research/phase-0/07-framework-baseline-review.md) found eight
changed contract/registry/lock files, unchanged artifact/result/ledger reference
bytes, and no fresh complete Loom/Pi workflow qualification for either baseline.

**Options Evaluated:**

1. Retain `4fe0869ae41b0d81cbe3c6bc643f10ff2049ceed` / `2.1.0`, provision
   its exact required children and qualify the bounded conflict-free workflow.
2. Re-pin to reviewed `bd0cacc5a0a81d41311782d2b20f778ee7b40392` / `4.0.0`,
   including changed child hashes/routing and their new qualification matrix.

**Decision & Rationale:** Choose option 1 for the first small TS-fix profile;
the selected workflow needs neither newer optional close-out workflows nor the
changed conflict/security routes. Preserve the actual pin unchanged.

**Consequences & Tech Debt:** This is not a claim of current production readiness
or an indefinite freeze. Exact `tdd`/`code-review` and triggered diagnosis content
must be provisioned/hashed before use; model-driven whole-workflow evidence is
still future work. Unqualified conflicts/security/data changes hand off. Owner:
developer supplies scoped revalidation and a later drift
review. No sibling edits, skill installation or framework re-pin occur here.

**Status event — 2026-10-22:** Proposed → Accepted after the owner explicitly
selected “Retain 2.1.0”. This closes the baseline design choice, not full workflow
qualification or permission to install external skills.

## [ADR-008] - 2026-10-22 (P0 durability proposal)

**Title:** Make authoritative SQLite durability explicit and restore from verified backups.

**Status:** Accepted as design — owner approved contract/targets on 2026-10-22;
backup destination/protection and implementation evidence remain open.

**Context & Problem Statement:** `src/store.ts` enables WAL but does not set or
verify synchronous durability. Session reopen/crash probes do not prove host-loss
durability. Effect certainty cannot depend on a runtime transcript or a missing
response. Storage/restore assumptions affect the first schema and outbox design.

**Options Evaluated:**

1. Explicit WAL + `synchronous=FULL` for Loom authority on supported local storage;
   transactional state/audit/outbox, verified consistent backups and clone restore.
2. WAL + `NORMAL` with an explicitly accepted acknowledged-tail loss window on
   host/power failure; potentially less sync overhead, but weaker durability.

**Decision & Rationale:** Choose option 1 for the low-concurrency first profile.
Read back required PRAGMAs and fail startup/admission if they cannot be met.
Do not hold write transactions across network calls, blindly retry uncertain
effects, copy a live DB without its WAL state, or claim code downgrade restores
data. Schema rollback may use a reviewed backup restore rather than an unsafe
fabricated down-migration; the approved recovery/loss window must be explicit.

**Consequences & Tech Debt:** Sync cost is unmeasured; SQLite/OS/device guarantees
remain conditional on the qualified storage stack. Accepted backup targets:
daily plus pre-upgrade/migration consistent snapshots, seven daily/four weekly
copies in an operator-managed separate failure domain, 24-hour host-loss RPO and
one-hour restore target. These are acceptance targets, not achieved SLOs. Primary
audit history is not deleted by backup rotation. Actual destination, protection,
reconciliation and restore drills still need approval/evidence. Owner: operator
supplies the backup destination/protection plan; developer implements/tests only
after G0/P1 authorization.

**Status event — 2026-10-22:** Proposed → Accepted after the owner approved the
design including WAL/FULL, daily/pre-change backups, seven daily/four weekly
copies, 24-hour host-loss RPO and one-hour restore target. Targets are not
achieved SLOs; no backup job, data deletion, setup or restore operation is authorized.

## [ADR-009] - 2026-10-22 (P0 operator/transport proposal)

**Title:** Complete local operator controls through separate trusted and runner channels.

**Status:** Accepted as design — owner approved the local operator/runner
authority contract on 2026-10-22; commands/protocol remain unimplemented.

**Context & Problem Statement:** Historical R-14 describes four recording/orientation
commands; it does not provide the approval/kill/reset and supervised start/resume
surface required by current SPEC/ROADMAP. Actor strings, a TTY or model prose do
not by themselves prove human authorization.

**Options Evaluated:**

1. A local trusted operator CLI outside the sandbox, with OS-established identity,
   explicit critical-action confirmation and action/payload/environment-bound
   decisions; a separate narrow per-runner request/result channel.
2. Add a writable authenticated web/API control surface now; feasible but adds
   remote authentication/session/CSRF and lifecycle scope to the first profile.

**Decision & Rationale:** Choose option 1. Keep the dashboard read-only and
the first deployment private/local. Accepted command-family design and protocol
invariants are in the [G0 pack](research/phase-0/06-g0-decision-pack.md). The runner
can propose operations but cannot approve, reset kill or supply authoritative
identity/epoch. Live authorization remains in the final owned operation.

**Consequences & Tech Debt:** These commands/protocol are not shipped. The trusted
operator account is a stated threat-model assumption, not proof against host-account
compromise. A separate approved host channel establishes actor/confirmation; the
runner never receives that socket/credential. No generic public control API,
agent `--actor human` escape hatch or automatic reset. Owner: project owner
reviews remaining concrete details; developer specifies schemas and tests before
implementation. Previous research remains historical, not implementation evidence.

**Status event — 2026-10-22:** Proposed → Accepted after the owner's explicit
approval of G0 pack sections 4–5 and ADR-008/009. This selects local CLI versus
writable web/API control and the stated authority boundaries. Exact message schemas,
limits, authentication implementation and end-to-end proofs still require the
applicable phase specification/review; no additional command is shipped here.

## [ADR-010] - 2026-10-22 (P0 subscription-provider review)

**Title:** Evaluate SIWC direct for requested Codex subscription; exclude consumer
Antigravity from Loom's provider path under its current terms.

**Status:** Accepted disabled qualification direction after owner clarification;
SIWC direct remains unqualified. No account eligibility, implementation or live
use approved. Original proposal and research below are retained.

**Context & Problem Statement:** Owner requested Codex subscription access and
asked to consider Antigravity subscription. Loom keeps one isolated upstream Pi
SDK loop and provider credentials outside the worker. An OAuth implementation
is not permission to use a hosted service.

**Options Evaluated:**

1. Documented Sign in with ChatGPT direct subscription inference, own app identity,
   public Responses endpoint and narrow local user-controlled Loom broker.
2. Legacy Codex private backend or consumer Antigravity OAuth/CLI wrapper.
3. Separately authorized paid API access; not selected or a silent fallback.

**Decision & Rationale:** Recommend qualifying option 1, not enabling it. Official
SIWC docs permit eligible local/custom apps and expressly authorized automation;
Pi `1.4.0` has a relevant `openai` OAuth seam. Reject option 2 for this review:
legacy backend does not meet the documented SIWC direct route and Antigravity
consumer terms explicitly prohibit third-party access. See the
[source and static-code review](research/phase-0/08-subscription-provider-review.md).

**Consequences & Tech Debt:** Owner supplies plan/workspace, exact model and data
requirements. Developer qualifies own registration/identity, local token storage,
request/stream/tool compatibility, quota accounting, cancellation and redacted
errors before live use. No token sharing, generic proxy, account rotation or
automatic fallback. Login, background automation and allowance consumption need
separate express consent; additional-spend cap stays zero. Account-specific policy
fit, independent review and G0 remain open. No dependency/runtime change made.

**Owner clarification — 2026-10-22:** Personal OpenAI account, GPT-6.1 Sol initial
candidate (`gpt-6.1-sol`), confirmed available by the owner on that account
(attestation, not an API check), private source allowed, required
training/improvement opt-out (owner-applied; confirmation pending) and no
additional owner-imposed retention/residency restrictions for now. This
specifies the initial qualification profile only: Loom's authority, workflow and
verification remain provider/model-independent. Subscription tier,
integration proof and independent review stay open. Vendor/legal duties and secret
hygiene remain; unrelated personal/customer data is not authorized. No login,
background automation, live allowance use, fallback or extra spending approved.

**Closure clarification — 2026-10-22:** owner approved “Defer live qualification”
for disabled SIWC with synthetic/offline, provider-independent P1 only. Tier
preference was stated as “Plus tier + Free tier subject to availibility”; this
is not independent billing/account evidence or permission for automatic fallback,
rotation or switching on quota exhaustion. Training opt-out was confirmed earlier;
owner now explicitly confirms account-level **Include environments: Off**.
These are owner attestations, not CLI/API checks. No live use, login or allowance
consumption is authorized. See ADR-012 for the gate boundary and pending slice.

## [ADR-011] - 2026-10-22 (Ishan review assistant)

**Title:** Persistent project reviewer with human-owned approval.

**Status:** Accepted tooling scope at owner request; activation and first review
require fresh evidence. Not acceptance of G0 or independent human sign-off.

**Context & Problem Statement:** Owner requested a persistent subagent that
prepares professional review reports for Ishan Singh to read and approve.

**Options Evaluated:** reusable project OpenCode profile; an always-on reviewer
service; ad hoc prompts only.

**Decision & Rationale:** use `.opencode/agents/ishan-reviewer.md` with
deny-by-default permissions and local read/discovery only. Inherit the invoking
model, pin each review artifact, return a structured report, and let the parent
persist it. Ishan supplies his own disposition. Reports retain findings,
limitations and follow-up status rather than silently changing after approval.

**Consequences & Tech Debt:** profile and reports persist in the repository;
child-session continuity is optional, not guaranteed eternal process memory.
No scheduler, background daemon, vendor integration, automatic fixes, commits,
release authority or human impersonation. The assistant is a second-pass AI
review, not independent human verification. Actual discovery/dispatch must be
validated; unavailable tools/checks stay explicit limitations.

**Validation event — 2026-10-22:** installed OpenCode `2.1.1` discovers the
profile. Actual child session exposes read/glob/grep and parallel calls only;
local package read succeeded, shell was unavailable (no command executed and no
runtime denial response claimed). First advisory report reviews `fc0e05e`, with
one Low restore-target documentation finding. Parent checked that finding;
Ishan disposition and G0 remain pending. Report:
[G0-fc0e05e](research/reviews/2026-10-22-g0-fc0e05e.md).

**Disposition event — 2026-10-22:** owner stated “review approved” and, when
asked whether this was Ishan's approval of the `fc0e05e` report, replied
“yes Its Ishans”. Record report approval attributed to Ishan via the owner,
not a direct signature or independently authenticated communication. The
original report body is retained; R-001 stays open, no finding waiver or
specific provider disposition was supplied, and G0/P1/live-use authorization
remains separate. This event does not approve the uncommitted reviewer tooling.

## [ADR-012] - 2026-10-22 (G0 closure boundary)

**Title:** Separate provider-independent core readiness from live integration qualification.

**Status:** Accepted scope boundary, owner-approved T-01 scope and owner-accepted
G0 package (2026-10-23). P1 implementation not started or authorized by this record.

**Context & Problem Statement:** the G0 review found a restore-target mismatch
and asked whether unresolved provider eligibility changes core ownership. The
core ledger/admission/recovery design is provider-independent; the owner approved
deferring live qualification with SIWC disabled rather than doing live tests now.

**Options Evaluated:** block core readiness on live qualification; prepare the
synthetic-only core with an explicitly disabled, separately gated integration.

**Decision & Rationale:** use the latter. Keep ADR-005–009's ownership, isolation,
operator and durability boundaries unchanged. Correct R-001 to ADR-008's accepted
one-hour restore target; the roadmap's 30-minute proposal is superseded, not a
different hidden SLO. Prepare T-01 first; do not promote Pi or implement the broker
as part of closing planning. The closure packet assigns later proof obligations.

**Consequences & Tech Debt:** eligibility/own app identity, data handling, explicit
run-scoped tier/model selection, quota/cost accounting, broker and live access
must pass qualification/approval before any real inference or private-data use.
Plus and Free are candidates subject to availability, never implicit substitutes.
Backup destination/protection, final host/image/mount/log/egress/startup/cleanup,
locked framework children and production restore remain their implementation-gate
obligations with named owners. No safety test or scanner gate is waived. The first
core package must have an approved exact migration contract and fresh baseline
before code; this planning decision neither implements it nor approves release.

**T-01 scope approval — 2026-10-22:** owner stated “T-01 approved” after the
package/slice explanation. Approves schema and safe-migration scope in the
closure packet, not G0 package acceptance, phase advancement, a specific SQL
migration or release. Prepare the detailed P1 contract before code; keep live
providers disabled. This is post-review approval metadata; approved review
reports and their original candidate identity remain unchanged.

**G0 acceptance — 2026-10-23:** owner stated “G0 accepted” after the final
scope/failure-assumption summary and design-readiness assessment. G0 is closed
as a build-ready design/feasibility gate, not production certification. T-01's
schema/safe-migration scope remains approved; its detailed migration contract,
active P1 specification and fresh baseline precede code. Deferred containment,
backup/restore, scanner, framework and provider obligations retain their later
gates. No live calls, login, allowance consumption, additional spend, dependency
promotion, deployment, commit/push or P1 implementation is authorized by this
acceptance alone. Approved reports remain unchanged; this is a later owner
gate disposition, not an expansion of Ishan's artifact-specific approval.

## [ADR-013] - 2026-10-23 (T-01 schema and legacy claims)

**Title:** Recognize exact store schemas and preserve unknown legacy identities.

**Status:** Accepted scoped design after owner approved store/SQL/CLI test seams
and “Preserve unknowns as NULL”; implementation and fresh gates required.

**Context & Problem Statement:** owner authorized P1 after PR #4 merged. The old
R-11/R-13 research proposes non-null identities/main-thread defaults, but current
G0 requires preserving legacy claims without fabricated authority. The scaffold
has no schema registry, durability read-back or immutable audit enforcement.

**Options Evaluated:** backfill guessed identities; move legacy records to new
archive APIs; preserve old fields and add nullable unknown identities with scoped
views excluding unattributed claims. Owner selected the latter.

**Decision & Rationale:** extend `src/store.ts` only; recognize empty/known
unversioned scaffold/intact v2, refuse all other layouts. Migration and registry
commit under BEGIN IMMEDIATE, with WAL/FULL/foreign-key/recursive-trigger read-back
on file-backed connections. Preserve helper signatures/JSON; legacy helpers write
claims, not authority. Native lifecycle identity enforcement belongs to T-03.
Use deterministic shipped-DDL schema references to detect drift rather than trust
table names or a version marker. New authority structures start empty.

**Consequences & Tech Debt:** nullable metadata is an explicit owner-approved
legacy exception to older proposals, not permission to certify an unknown actor.
Migration compatibility is intentionally limited to known declarations. Trigger
guards protect supported writes including replacement collisions; raw same-process
SQL/DDL authority is outside this protection, so worker isolation remains required.
No real DB migration or model use authorized. Restore uses verified clones, not
automatic downgrade. Tests use confirmed public seams and native SQLite faults.

**Tooling/environment event:** already-installed Bun is 1.4.4; fresh 3-test
baseline is 100% functions/89.73% lines, versus historical 90.99% on 1.4.3 with
unchanged source. No runtime upgrade performed. Owner authorized temporary
Gitleaks 8.30.1 download/checksum verification/local scan under `/tmp/opencode`;
no project dependency or global installation. Its scan result is still required.

**Review closeout — 2026-10-23:** implementation is committed at `e9f4a3d`;
report meta-review at `056b374`. Fresh ordered gates passed, including verified
Gitleaks source/report scans. Both reviews found no confirmed blockers. Owner
stated “Approved by Ishan and merge the meta-review and the previous agent
review”; record Ishan's approval via that relay and consolidate the two reports
without rewriting either source. No direct signature or independent identity
verification claimed; source report hashes and candidate identity are preserved
in `research/reviews/2026-10-23-p1-t01-consolidated.md`. New rendering is a
parent-authored synthesis, not an additional Ishan-signed report. G1, later-slice
authorization, Git merge/push, production migration and live use stay separate.

## [ADR-014] - 2026-10-23 (T-03 audit lifecycle)

**Title:** Native insert-only audit lifecycle and conservative recovery queries.

**Status:** Accepted; implemented and verified for T-03. Owner confirmed five
public lifecycle/query seams, explicitly kept retirement disabled, then relayed
Ishan's approval and authorized the T-03 commit on 2026-10-23. G1 remains open.

**Context & Problem Statement:** after approving T-01 reviews, owner requested
“commit and continue”. Existing legacy helper cannot represent native lifecycle.
The T-01 view can suppress incomplete newest rows; treating absence as no pending
work would hide uncertainty. Old archival retirement notes conflict with immutable
history and missing authorization/backup controls; owner selected no deletion.

**Options Evaluated:** trust projected latest rows alone; validate native history
at the store before transition/read; create new tables/materialized state now.

**Decision & Rationale:** extend the existing store/exports with openAction,
recordVerdict, recordFinish, getAction and listOpenActions. Reuse v2 data/guards;
no migration. Strict native identity/state/evidence validation, atomic read/insert
under immediate transactions, no terminal reopening. Validate all native history
within run before exposing scoped results; partial rows fail closed rather than
fall back to prior success. Legacy all-NULL identity claims remain untouched.

**Consequences & Tech Debt:** full-run validation has linear read cost; no cache
or schema shortcut until measurement warrants a separately verified design.
Raw host SQL remains trusted; actor syntax is not physical-human authentication,
verdicts do not dispatch and outcome facts do not certify task completion. Actual
gate/operator/outbox work remains later slices. Export/verify/separately approved
retirement is documented only, with no trigger bypass/deletion path. Existing
CLI/legacy APIs and approved reports stay intact; tests use confirmed public seams.

## [ADR-015] - 2026-10-23 (T-02 gate and fencing)

**Title:** Require live gate context for native ledger writes and retain lease epochs.

**Status:** Owner-approved scoped design after “continue” from `aa3287b`; owner
confirmed gated normal writes/CLI, retained lease rows and public test seams.

**Context & Problem Statement:** T-03 provides audit facts, not effect authority.
Normal recordTransition/CLI currently bypass leases. Deleting a released lease
also deletes its epoch counter, permitting same-owner stale-token reuse after
reacquisition. Missing lease validation permits malformed time/epoch state.

**Options Evaluated:** add an opt-in gate while preserving normal bypasses;
require gate context and explicitly isolate migration/bookkeeping exceptions;
introduce a new authority service/schema. Owner selected the second, with retained
expired lease rows rather than a schema migration for fencing counters.

**Decision & Rationale:** required trusted run/thread/workspace/owner/epoch context
for recordTransition and CLI record; gate checks global/run kill before live
lease in the same immediate transaction. Rename ungated historical writer for
fixture/migration use only and omit from package index/CLI. Acquire checks kill
as bootstrap, release is cleanup; keep expired row so fresh acquisition increments
previous epoch. Audit outcomes/reconciliation remain recordable under kill and
never authorize dispatch. T-05/T-06 still own full kill and policy controls.

**Consequences & Tech Debt:** deliberate normal-write interface change, every
caller/fixture updated. No schema rewrite or old identity backfill. Host context,
workspace identity/canonicalization, clock and direct DB access remain trusted;
marking a migration helper is not isolation. No effect can use this partial gate
as full production authorization. Native transaction/savepoint semantics and
real-process fencing/recovery require fresh evidence, not old experiment claims.

**Implementation event — 2026-10-23:** 45-test suite and ordered code gates pass;
fixed-artifact T-02 AI advisory has no confirmed findings, Ishan disposition
pending. No schema/audit lifecycle rewrite, effect authority or G1 closure claimed.

**Authority event — 2026-10-24:** owner requested “commit and continue”, authorizing
T-02 commit and the next planned T-04 slice. This is not an attestation of Ishan's
T-02 approval; keep that human disposition pending. No push/live use/G1 closure.

**Approval event — 2026-10-24:** owner subsequently stated “T-02 also approved by
Ishan”. T-02 implementation/advisory in `39cb915` approved through the owner;
earlier pending status superseded, original AI report retained. No independent
signature claimed; no G1 closure, push, commit, real effects or next-slice authority.

## [ADR-016] - 2026-10-24 (T-04 synthetic outbox)

**Title:** Persist immutable effect intent and dispatch observations, not inferred success.

**Status:** Owner-confirmed scoped design after “commit and continue” from T-02;
synthetic migration/replay scope and public seams confirmed before tests/code.

**Context & Problem Statement:** no outbox exists in v2. Business progress alone
cannot establish whether an external effect happened. A crash between target
commit and Loom marker may replay; kill cannot atomically cancel admitted work.

**Options Evaluated:** optimistic applied cursor with blind replay; immutable
intent plus admitted attempts/observations and explicit target reconciliation;
introduce real remote adapters before production policy/containment exists.

**Decision & Rationale:** additive atomic v3 migration with exact v2 recognition.
Bind stable intent UUID to native action, target, exact JSON payload/hash and
replay contract. Require shared business/enqueue transaction and per-item live
gate. Commit attempt before fixture adapter call outside DB lock; admitted
high-water cursor never suppresses unresolved older work. Keep late result facts
even after kill/lease succession. Only proven fixture-target dedup permits
idempotent replay; non-idempotent uncertainty needs explicit human-attributed
evidence-backed reconciliation, never a throw-to-not-executed conversion.

**Consequences & Tech Debt:** schema v3 means old binaries must refuse, not
downgrade. Linear validated history scans initially; optimize only with measured
need and verified projection. Host callbacks/SQL/clock and evidence attribution
remain trusted, not authentication or isolation. No actual production effect or
complete policy/kill claim. Fixed-artifact review and fresh migration/recovery/
contention tests required; T-02 approval remains pending, not manufactured.

**Implementation event — 2026-10-24:** v3 and 59-test suite pass ordered code
gates, including independent target-side crash deduplication and competing
non-idempotent relays. No exactly-once claim from Loom alone. Fixed-candidate
advisory and Ishan disposition pending; no real effect or release authority.

**Review event — 2026-10-24:** initial advisory R-001 identified cursor overwrite
before validation with pending work. Reproduced by public regression, corrected
by admission-transaction validation before events/cursor writes; corrected ordered
60-test gates pass. Preserve initial report and require new-artifact re-review;
no waiver, human approval or authority expansion inferred.

**Re-review event — 2026-10-24:** corrected manifest
`3f6bc846536f79e02064e155bfabadc0887d72d0ffa4915f2938a8024bee1d47`
reviewed; R-001 resolved, no open confirmed findings, ready for human review.
Initial report preserved; final scoped scans/document checks pass. T-04 remains
uncommitted, T-02/T-04 human dispositions pending; no G1 closure/next-slice authority.

**Authority event — 2026-10-24:** owner requested “commit” after corrected T-04
handoff. Commit only this slice and its retained reports after fresh checks;
T-02/T-04 human approval remains pending. No push, next slice or real effects.

**Approval event — 2026-10-24:** owner relayed “Approved by Ishan” after T-04
commit `d0a02dd`. Record corrected T-04 implementation/re-review approval through
the owner, not independent identity verification; preserve initial R-001 report.
T-02 remains pending. No G1 closure, live effects, push or next-slice authority.

## [ADR-017] - 2026-10-24 (T-05 scoped kill and guarded reset)

**Title:** Bind run leases and preserve immutable kill-denial/reset evidence.

**Status:** Owner-confirmed design after “commit and continue” from approval
closeout `08292d9`; scoped migration, synthetic reset and test seams confirmed.

**Context & Problem Statement:** leases don't persist run identity, so scoped
revocation would guess or over-revoke. Ordinary audit state rejects a second
verdict; allowed-but-undispatched cancellation needs distinct durable proof.
Admitted work must not become not-executed, and reset must not revive old authority.

**Options Evaluated:** globally revoke for a run kill; trust transient run mapping/
actor strings; persist scoped binding/control evidence with fresh-plan reset.

**Decision & Rationale:** additive atomic v4 migration, nullable unknown legacy
identities, bound native acquisition/gate, immutable critical kill triples and
audit-denial links. One transaction revokes, latches, denies/cancels only never-
admitted work. Healthy epochs bump; invalid/exhausted epochs expire and remain
ungrantable rather than overflow into authority. Keep in-flight observations.
Reset recomputes exact scoped plan, requires trusted host human attribution and
fresh fixture verification/cleanup evidence, blocks unresolved admitted work,
clears only its latch and never re-grants/resurrects.

**Consequences & Tech Debt:** schema v4/unknown-run fencing changes native-write
eligibility intentionally. Host context/clock/SQL/evidence remain trusted, not
authentication/containment proof. CLI critical controls, real cleanup/identity and
production reset qualification remain later work. Corrupt storage can fail the
atomic operation; never claim a successful partial kill. Existing guards/data,
fixed-artifact review and original safety regressions remain required.

**Implementation investigation — 2026-10-24:** public status stress fixture found
210 false clear readings while one legacy kill scope was continuously active;
separate global/run reads observed different snapshots. A single short read
transaction corrected it; minimized atomic scope-switch fixture passes without
raising test timeouts. Native control/reset process races are tested separately.
After crash, concurrent connection setup also returned SQLITE_BUSY_RECOVERY before
reset: stage connections sequentially, then release reset attempts together. Busy
startup remains a caller retry condition, not a successful control operation.

**Implementation event — 2026-10-24:**82-test ordered code gates pass, focused
22-test corpus passes three consecutive runs. Orphan outbox observations now
invalidate automatic kill non-execution proof; cancellation reuses that shared
history validator. Scope/reset/late-fact/rollback/process proofs remain synthetic;
fixed-artifact advisory and Ishan disposition pending, no production authority.

**Revocation edge-case event — 2026-10-24:** legacy SQLite TEXT PRIMARY KEY can
contain NULL. A public failing fixture showed per-key equality updates skipped
such a row. Revocation now uses one parameterized scope-wide UPDATE, preserves
unknown keys, safely bumps only valid bounded integer epochs and expires all
selected rows. A second failing SQL-ignore fixture added a cardinality check so
incomplete revocation aborts the whole control transaction, never partial success.

**Review event — 2026-10-24:** initial T-05 R-001 and adjacent latch-adoption
question reproduced as public false-success failures under ignored SQL writes.
Require one persisted denial link, one latch write and exact completed-event
reference; rollback all state on mismatch. Corrected86-test gates pass; preserve
initial advisory and require new-artifact re-review, not a waiver or human sign-off.

**Re-review event — 2026-10-24:** fixed-artifact review T05-20261024-02 reports
R-001 and the adjacent latch question resolved, no open confirmed finding, for
overlay manifest `f98ab70bd281c8121579e716c054561e2f1065482989b6bd3bbec1457ab61519`.
Report SHA-256 `69921687f9c33340b389b0a56178e281592bb7df81f4618c5f8ad04c6263690d`
after the appended approval record. Reviewed source/test/fixture hashes matched
the current files. This was an AI advisory; the separate approval event below
records the human disposition.

**Approval event — 2026-10-24:** owner stated “approved by Ishan, commit and
continue” after the T-05 candidate handoff. T-05 implementation/re-review
committed as `f955622bf1c277bd914b1e738a28a5475164cb9d` is approved through the
owner; R-001 and the adjacent latch question remain resolved, original advisory
retained. Attribution is owner-relayed, not a direct signature or independent
identity verification. T-05 only: no G1 closure, push, production/provider use or
real effects. The same instruction authorizes T-06 contract/discovery and
synthetic implementation under separately confirmed seams.

## [ADR-018] - 2026-10-24 (T-06 effect gate, grants and budgets)

**Status:** Owner-confirmed synthetic contract; implementation and ordered code
gates and corrected fixed-artifact advisory verified; approved by Ishan as
relayed by the owner. T-06 commit explicitly authorized; no next-slice authority.

**Context:** T-02 gates ledger writes with kill→lease; T-04 relay calls that
gate per item but has no deadline, grant, policy, risk or budget admission.
R-16/R-18/R-20 require one decision point, deny-wins scopes, narrowing grants,
deadline inheritance and atomic budget draws. T-05 kill is human-only, and the
existing v4 schema already carries `budgets`, `usage` and `grants`.

**Decision:** Add `authorize(db, request, policy)` as the effect-admission gate
in the order kill → deadline → grant → policy/risk/budget check → lease → budget
draw → audit. Keep `writeGate` as the approved bookkeeping gate. Root/supervisor
requests are policy-only; delegated requests require a live grant that covers
every target and never widens policy. Deny wins globally/run/thread; no reusable
allow token; `relayBatch` requires an explicit policy and authorizes every
dispatch again. Budget caps fail closed by deny/ask plus audited
`budget-breach` with kind/counter evidence; automatic kill is deferred because it would reopen T-05's
human-only control. Use the existing v4 tables and trusted caller policy config;
no schema v5 and no policy table. Risk uses recorded/declared observables for
tier, workspace escape, secrets/prod/egress, fan-out, novelty, prior deny and
irreversibility; velocity/doom-loop/failed-confirm are deferred until runtime
records them. Paths are normalized workspace-relative; `..`/absolute escape and
secret-adjacent targets deny before policy; compound shell commands cannot
receive an allow through a wildcard.

**Consequences:** T-06 is synthetic policy/budget machinery, not process
containment or a live adapter. `relayBatch` callers/tests must supply policy.
Grants are insert-only through the API; direct host SQL remains trusted in this
boundary. Unresolved asks remain auditable pending actions and may block reset
until resolved. Symlink physical resolution, live-thread release, automatic
budget kill, provider metering and production restore remain later work.

**Implementation investigation — 2026-10-24:** deterministic regressions found
that retrying an audited ask removed novelty and allowed the next request;
novelty now requires a prior allowed decision. A real competing writer showed
an expired deadline being admitted from a pre-lock clock sample; sample the
default host clock only after acquiring the writer lock. A second process
reproduced false counter-corruption errors between independent budget/status
reads; use one short deferred snapshot, including nested savepoints. Actual cost
overage remains recorded and blocks later admission without changing kill.
Relay must not run the bookkeeping lease check ahead of the full effect gate;
a deadline+stale-lease regression preserves the confirmed gate order. These
are implementation corrections, not production containment claims.

**Initial review — 2026-10-24:** overlay T06-20261024-01 (manifest
`1037b0d9a9c1bd9259a5bf4cd77d6dc22dfab88d8fd131386a08d94105d97e19`) has
three advisory findings: wildcard literal-star precedence bypasses deny;
SQLite sidecars miss secret classification; call-budget rejection follows
lease rather than the specified precheck order. Reproduce and fix at the shared
matcher/classifier/gate, then issue a new immutable candidate. Do not waive the
contract or infer human approval. External-directory access was resolved with
a byte-matched read-only workspace copy, not a mutable-file substitution.

**Review correction — 2026-10-24:** R-001/R-002/R-003 reproduced with four
public failing regressions. Matcher precedence now handles pattern stars before
literal equality; DB denial includes SQLite sidecars. Extract one shared budget
draw-state calculation for pre-lease cap validation and post-lease atomic draw;
no usage is consumed on lease denial. Corrected112-test gates pass; retain the
initial advisory and require new-artifact re-review. Human disposition remains
pending. Temporary review copies are removed after archive byte-match before
repository-wide checks; never exclude them by changing project config.

**Re-review — 2026-10-24:** corrected overlay T06-20261024-02, manifest
`546f9f058458c648bd40190279a2eb98a8ba3c56a48e71e0c358e924ff8916df`, receives
READY FOR HUMAN REVIEW with R-001–R-003 resolved and no new/open confirmed
findings. Report `research/reviews/2026-10-24-p1-t06.md` pre-approval SHA256
`40ad3bbcafd10677e257234b37103327df796606e6bd643d10e202e12367aad1`.
Reviewed source/test/fixture hashes match current files; archive retained,
owned review copy removed after byte-match. This is AI advice; Ishan's human
disposition, commit/push and later-slice/provider/effect authority remain pending.

**Approval event — 2026-10-24:** owner stated “Approved by Ishan, commit”
after the corrected T-06 handoff. Approval applies to overlay
T06-20261024-02 and manifest
`546f9f058458c648bd40190279a2eb98a8ba3c56a48e71e0c358e924ff8916df`;
R-001–R-003 resolved, original advisory retained. Attribution is owner-relayed,
not a direct signature or independently verified identity. Fresh ordered gates
and reviewed source/test/fixture hash checks pass. Owner authorizes commit of
T-06 only; no T-07 continuation, push, G1 closure, production/provider use or
real effects.

Approval-appended T-06 report SHA256:
`5bdc73fa0da1dba40c2e5e77a9800b8f43f16d4de52daff31637a06612ff7e71`.

**Continuation / publication blocker — 2026-10-24:** after approved T-06 commit
`9f3241a`, owner requested “push and continue”. `git push --set-upstream origin
feat/p1-policy` failed exit128 with SSH public-key authentication denial; missing
askpass was also observed. No remote/credential change, credential inspection
or successful publication claimed. Repository owner owns restoration of SSH
access. Continue local T-07 discovery on `feat/p1-cli-conformance`; confirm run
metadata/lifecycle, critical CLI control and framework integrity seams before
implementation. Keep pinned2.1.0 despite sibling4.0.0; research is read-only,
not authority to re-pin, install providers or close G1.

## [ADR-019] - 2026-10-24 (T-07 run CLI and offline integrity)

**Status:** Owner-confirmed scope; implementation and ordered offline gates
and fixed-artifact advisory verified with no confirmed findings. Human
disposition and qualification handoffs remain pending.

**Context:** Approved T-06 is committed `9f3241a`. Owner requested push and
continuation; push is blocked by SSH authentication. Existing CLI has no run
metadata/lifecycle, re-init succeeds, missing status creates a DB and framework
check can succeed without inspecting the actual mismatched installation.

**Decision:** Owner approved additive schema v5 for immutable run metadata and
transition evidence, atomic lease-gated init/record, phase open/close checks,
human-readable default/explicit JSON and no automatic lease acquisition.
Keep committed phases distinct from independent successful-task verification.
Expose synthetic-only kill engage/status/plan-reset/reset through existing
human-attributed audited controls and fresh snapshot reset, resolving the older
four-command R-14 limit in favor of the explicitly confirmed operator drill.
Inspect actual selected Git revision/version/lock and explicit installed skill
roots with pinned hash semantics; no global lookup, installation, fetch, sibling
edit or automatic re-pin to make readiness pass. CI uses qualified Bun1.4.4 and
ordered offline gates. Old history receives no fabricated metadata/evidence.

**Consequences:** Init/record require a host-prepared current DB and live lease;
status is read-only and missing DB is informational. Existing CLI callers/tests
must opt into JSON and registered-run lifecycle. Actual configured4.0.0 sibling
must fail against selected2.1.0; synthetic fixture success is not actual runtime
qualification. Critical CLI attribution is trusted-host syntax, not authenticated
human identity. Remote CI/push, human-run drill, real effects/providers and G1
closure remain separately blocked/unqualified. Rollback is copy/restore and
reconciliation, never destructive removal of v5 run/evidence history.

**Implementation investigation — 2026-10-24:** new v5 evidence could change
without invalidating an existing reset plan; a failing public reset regression
now binds run metadata and evidence into the snapshot hash. Registered phase
writers validate prior history rather than trusting only the last row. Actual
framework integrity uses Git object hashes without repository filters/scripts;
a native Git replacement-ref fixture showed a different tree accepted beneath
the expected commit, so read-only Git probes explicitly disable replacement
objects. Malformed VERSION contents must not enter errors; reject their format
before constructing mismatch diagnostics. All experiments are synthetic, not
proof of authenticated identity, actual framework qualification or containment.

**Offline gate evidence — 2026-10-25:**142 tests/2079 assertions pass with
100% functions/98.11% aggregate lines versus100%/97.04% baseline; scoped store
coverage99.68% retained. Focused30 tests/141 assertions pass three runs. Offline
operator drill and14-package dependency audit pass; no provider calls or actual
framework installation used. Native Git probes bind the tree to the captured
commit ID and ignore replacement objects. Remote CI, human drill execution,
actual selected installation and G1 remain unqualified; no human sign-off
inferred from automated checks. Reviewed artifact preparation is next.

**Orientation hardening — 2026-10-25:** a legacy phase containing a newline
injected a forged `Kill: clear` line beneath an actual blocked header. Public
CLI regression reproduced it; human status labels now neutralize control
characters before line assembly. Structured JSON keeps escaped historical facts
unchanged. This is output framing, not rewriting legacy evidence or allowing
status text to grant authority.

**Fixed-artifact advisory — 2026-10-25:** review T07-20261025-01-AI-01
recommends READY FOR HUMAN REVIEW, no confirmed current-scope findings, against
base `9f3241aa2186b1ac975f60eb09f7b367cee1fc68` plus T07-20261025-01 manifest
`f27b710ed73deef65c2d3263f72adbccd9c3873774f8b0f27c76364c153e5c8c`.
Report `research/reviews/2026-10-25-p1-t07.md` SHA256
`22e412a2336213b5208c66737c42d0b445774fe14d837512e9b8ce9eef4804f7` preserves
the unchanged advisory plus parent-attributed durable manifest. Code/test/CI
hashes match reviewed files; workspace copy removed after archive byte-match.
No human disposition or phase approval inferred. Authorized T-06 push retry
still fails SSH authentication; owner restores access. Matching actual
framework, remote CI, human drill and G1 remain unqualified, not waived.

**Commit authority / continuation — 2026-10-25:** owner stated “pushed, commit
T-07 and continue”. T-06 branch publication is owner-reported; agent-side
`git ls-remote` still fails SSH authentication, so remote state/CI are not
independently verified. T-07 commit explicitly authorized after fresh ordered
gates and durable-manifest checks; no implementation change. Ishan's T-07
disposition and human drill evidence remain pending, not inferred from commit
authority. Continue with G1 closeout evidence/discovery; no automatic phase
closure, T-08/P2 implementation, T-07 push, framework re-pin/provider/real effect.

Authorization-appended T-07 report SHA256:
`3a87e11556e47c4c818ba9eaa45c58a7dd2c0a29d7c9c8b27112481bfcb850f0`.

**Fresh-runner fixture correction — 2026-10-25:** GitHub run40173273410 at
`ffed35e299726c9868b3fecfbe725f67edd4dc29` exposes nine ENOENT failures because
some fixture allocations assume `/tmp/opencode` already exists. A child mount
namespace with an empty `/tmp` reproduces12 failures, including three run tests
masked by suite order. Follow the existing recursive-mkdir-before-mkdtemp
pattern at all seven missing allocation sites; do not add CI-only setup that
hides standalone test/drill failures or remove the host directory to reproduce.
Independent file runs, standalone drill and full143-test coverage pass in fresh
tmpfs namespaces. Prior frozen advisory/owner-relayed approval remains tied to
its original artifact; this test-only correction still needs publication/CI.

**Evidence and approval before G1 closure — 2026-10-25:** owner relays
“Approved 555586b by Ishan” and authorizes recording/committing evidence before
G1 closure. Corrected artifact `555586b8d00e5d3350bd671054b5a97140ecfbdb`
independently verified green in GitHub run40178607723: lint, strict check,
143 tests/2,082 assertions (100% functions/98.11% lines), standalone drill and
14-package audit pass. Owner attests personal drill execution and supplies
successful output at `ffed35e299726c9868b3fecfbe725f67edd4dc29`; preserve its
synthetic/automated-fixture label and older artifact identity. No individual
signature, new AI review or human rerun on corrected artifact is inferred.

Gate interpretation resolves the earlier over-broad actual-installation handoff:
ROADMAP's G1 exit is synthetic/core CI and process/filesystem fixtures; its
framework risk register blocks affected framework execution, and T-07's plan
tests drift using fixture skills. Actual installed-framework qualification is
therefore not a synthetic G1 blocker, but remains mandatory before affected
framework execution. Retain selected2.1.0; last-inspected4.0.0 remains mismatched/
unqualified. No requirement is waived, installation/re-pin authorized or actual
qualification claimed. G1 remains open pending explicit owner closure after
the evidence commit; merge, push and P2 remain separate actions.

**G1 closure and merge preparation — 2026-10-25:** owner requested “Close G1 if
it satisfies the spec and prep for merge”. Reviewed SPEC first-milestone criteria
and ROADMAP G1 against recorded evidence; conditions met within synthetic/core
scope, so G1 is CLOSED. Evidence was committed first as `7f85871`; Ishan's
approval of `555586b` is owner-relayed and human drill remains bound to
`ffed35e`. No fabricated same-SHA human rerun or new AI advisory. Fresh ordered
gates and full coverage in an empty-`/tmp` namespace pass143 tests/2,082 assertions,
100% functions/98.11% lines; audit14 packages/no advisories.

Prepare local merge draft for the complete P1 stack into API-verified default
`master` at `2be0e4fe7a593887ce690062e68a8dfaeaf170a7` (behind0); local ancestry
and merge-tree check pass without conflict. Cached origin/master is stale and
not used as the merge target. No upstream branch mutation, PR publication or
merge authorized. Framework2.1.0 pin unchanged, actual mismatched installation
remains blocked; P2/untrusted execution/providers/production need separate work
authorization and qualification. Closing synthetic G1 does not close those gates.

## [ADR-020] - 2026-10-25 (P2 kickoff and contention fixture boundary)

**Status:** Discovery under owner continuation authority; first runner implementation
contract/setup/promotion approval pending. Baseline fixture correction in progress.

**Context:** PR #5 merged at `ffbfd47`; owner stated “Merged, continue”. P0
selected SDK1.4.0/rootless Docker, not unrestricted execution or a package pin.
Read-only discovery confirms rootless Docker29.9.2 and an absent capped workspace
mount. Exact SDK archive integrity matches prior evidence; no runtime installed.
Fresh merged coverage exposed an existing relay test failing before child ready.
Isolated test fails3/30; minimized bootstrap captures SQLite busy/recovery in
`openDb`/`schemaKind` before busy-timeout configuration in2/60 process pairs.

**Options:** change public DB-open wait/retry behavior; retry/skip the flaky test;
or initialize child connections to readiness sequentially and then race dispatch.

**Decision:** use the third, already established by the phase-writer fixture.
It preserves two live competing relay processes and one-attempt/one-effect proof
while isolating the intended race from unrelated WAL startup contention. No
automatic retries, sleeps, weakened assertions or public store changes.

**Consequences:** verify100 isolated repetitions plus full gates/empty-`/tmp`
coverage, record the initial red and do not manufacture a clean baseline by
rerunning alone. Keep P2 runtime implementation gated by its exact contract;
propose one offline T-09/T-15 container slice before SDK promotion. Existing
security/material choices remain accepted, not reinvented; rootless image,
mount/log/transport/cleanup integration still needs approval/evidence. No provider,
credential inspection, additional spend, framework re-pin or host setup inferred.

**Verification:** corrected fixture passes100 independent targeted runs; fresh
lint/strict check,143 tests/2,082 assertions with unchanged100% functions/98.11%
lines, empty-`/tmp` full suite, automated drill and14-package audit pass. No
application, package, lock, workflow or prior-review change. Official tag API and
registry archive revalidate selected SDK1.4.0, without installation/execution.

## [ADR-021] - 2026-10-25 (DeltaDB-inspired research boundary)

**Status:** Research completed; architecture/build/integration decision pending.

**Context:** Before continuing P2, owner requests extensive research on DeltaDB
(`https://delta.dev`) and an independently implemented analogue in a separate
repository, including Loom compatibility, pros/cons and a recommendation. This
is not direct product adoption or permission to replace the accepted authority DB.

**Decision boundary:** pause P2 implementation for cited primary-source research.
Distinguish DeltaDB's documented version-control/provenance product from generic
database-engine guarantees and from proposed independent design. Evaluate content/
conversation history as a separate evidence subsystem as well as more ambitious
storage replacement; preserve ADR-008 local WAL/FULL durability, one owner per
fact, external trusted verification and live effect admission. Neither history,
CRDT convergence nor a content hash establishes authorization or task success.

**Consequences:** research files only; no direct Delta account/service use,
proprietary source copying, new repository, dependency installation, schema change,
provider access or paid effects. First-party/public-source evidence and unknowns
must be explicit. Any future independent build/integration or authority/storage
change needs its own approved spec/ADR, failure corpus and recovery plan. Findings
are recommendations, not automatically accepted architecture or P2 advancement.

**Research findings:** three reports under `research/deltadb/` distinguish
documented CRDT/causal/fragment-tree design and hosted storage from undisclosed
core formats/durability, source-observed AGPL plugin contracts, and our independent
proposal. Parent cross-checked material product/security/storage/legal claims and
representative storage/CRDT foundations. Public early-access terms restrict
product-use research; no account/product session was used and no legal/clean-room
clearance is claimed. Recommend a bounded independent revision/provenance engine
using mature persistence, optional Loom shadow evidence integration first, and
no generic authority DB replacement or new replicated leases/kill/completion.
CRDT convergence, source rewind and content hashes do not replace semantic
verification, effect reconciliation or trusted identity. Estimates remain
assumption-based, not measured. Owner disposition/build approval remains pending.

**Commit and sequencing reminder — 2026-10-25:** owner requests “commit this
research and fit this (seperate sandalone build) into the timeline after the
isolated-runner seam (as a reminder)”. Record a separate-repository history/
provenance build revisit after verified T-09/T-15 supervisor/identity-bound IPC/
rootless cleanup, before P3 scope review. This is an accepted reminder, not
allocation of the researched effort inside existing P2 week forecasts, a G2/P3
prerequisite or an implementation/storage-replacement approval. An actual build
needs scoped product/retention/license/recovery approval and an explicit schedule
reforecast if it uses the same developer. Initial Loom integration stays optional
shadow evidence after independent qualification; existing SQLite authority stays.
Commit these research/governance files only; no push, new repository, runtime
effects, live provider use or resumed P2 implementation authorized by this task.

## [ADR-022] - 2026-10-25 (Offline isolated-runner contract proposal)

**Status:** Owner-approved scope/direction after “commit and Approved”; exact
schema, implementation and lab qualification remain pending.

**Context:** owner requested research PR and P2 continuation. PR #6 opened against
master at `8e148ed`, including the previously verified fixture startup repair;
push and PR CI pass. New `feat/p2-isolated-runner` branches from that pending PR
head without merging. Existing rootless Docker29.9.2 is available;2 GiB workspace
image exists but is unmounted. Registry-only inspection resolves Bun1.4.4-slim
Linux/amd64 digest; image has empty default user, so worker identity/mount mapping
must be explicit rather than assumed from rootless daemon identity.

**Options:** prototype an in-memory launcher and defer crash ownership; invent a
separate authority journal; or extend the existing store owner with an approved
durable domain inventory plus narrow rootless supervisor. Recommend the third
before a supported launch; schema6 is a proposal, not silently implemented SQL.
Current synthetic outbox is not permission for real Docker effects.

**Proposed contract:** one offline synthetic domain, exact image/config identity,
nonzero worker UID, capped ext4 workspace and bounded temp/resources, no network/
host authority mounts, strict bounded private IPC and no raw output exposure,
late-start/daemon-loss reconciliation and proven quiescence before reuse. See
`docs/p2-offline-runner-contract.md` for exact proposed defaults and acceptance.

**Consequences:** owner approves material storage direction and precise lab
image/mount provisioning scope before implementation/effects; preserve existing
data and do not fall back to UID0/rootful/world-writable or unbounded storage.
No SDK/model/framework execution, separate history-engine build, commit/push,
new PR for P2, merge or G2 qualification inferred from preparation.

**Owner approval event:** owner stated “commit and Approved” in response to the
two requested decisions. Approves additive schema6 domain-inventory direction
and scoped offline immutable-image pull, restoration of the existing capped
workspace mount and narrow nonroot run-directory provisioning. Also authorizes
this contract/governance commit. Exact SQL/types/migration and acceptance reds
precede implementation; approved scope is not executed SQL or containment proof.
Keep the existing image/data intact; no reformat/deletion, broad recursive chown,
daemon/rootful changes, UID0/world-writable/unbounded fallback, SDK/provider/live
use or extra spend. No Ishan approval, PR merge/push or G2 closure inferred.
This task commits records only; lab operations remain unexecuted by this commit.

## [ADR-023] - 2026-10-26 (P2 durable domain inventory)

**Title:** Keep admission and lifecycle uncertainty in the existing store owner.

**Status:** Accepted within ADR-022's owner-approved offline scope; implementation
is uncommitted and not a G2/containment qualification or human review.

**Context & Problem Statement:** Restart/kill must preserve admitted-launch
uncertainty without treating admission as execution or cleanup as task success.
Distinct logical workspace names must not bypass writable-root reuse fencing.

**Options Evaluated:** Extend the existing store transaction with immutable
domain/event tables; or build an independent launch journal and reconcile two
authorities. The latter adds crash/atomicity problems without an approved need.
An in-memory launch map cannot satisfy the required crash-recovery boundary.

**Decision & Rationale:** Schema6 binds the frozen offline profile, canonical
roots, worker hash, run/thread/owner/epoch, endpoint and deadline. Domain UUID is
the native action ID; `policy_action_id` binds preceding successful policy audit.
Admission atomically draws existing budget and persists requested/allowed audit
plus inventory, returning no replayable permit. Trusted late observations remain
recordable after kill/expiry; kill cannot invent not-executed for admitted domains.
Reset hashes full domain facts and blocks unresolved cleanup. Input/writable roots
are disjoint; unresolved logical workspaces or overlapping canonical writable
roots block admission. Trailing separators reject rather than bypass overlap.

**Consequences & Tech Debt:** Read snapshots validate complete histories, run
references and config/policy evidence. Native process races/crash recovery and
ignored/extra-write trigger injection test atomicity; corruption tests first
reproduced missing run/evidence checks. Full-history reads are intentionally
unoptimized; performance is not measured. Physical aliases/mounts and actual
Docker create/start/cleanup remain the next approved slice, owned by the
implementing developer; no SDK/provider activity, dependency changes, automatic
completion or lease resurrection. Older binaries reject schema6: rollback needs
verified backup/restore and reconciliation, not deleting inventory history.

**Commit event — 2026-10-26:** owner requested “commit and continue”; verified
inventory committed as `264c0b2`. No push, remote CI or phase approval inferred.

## [ADR-024] - 2026-10-26 (P2 physical preflight)

**Title:** Inspect the explicit native backend and visible capped mount before launch.

**Status:** Accepted within the approved offline scope; code/lab evidence remains
subject to final local gates. No launcher or containment qualification claimed.

**Context & Problem Statement:** Durable metadata cannot establish physical
filesystem identity, an available exact image or rootless resource prerequisites.
The old approved workspace image was unmounted and the selected Bun image absent.

**Options Evaluated:** Invoke Docker CLI using operator client configuration; or
use bounded native HTTP GETs over the explicitly supplied local Unix socket.
Choose native reads to avoid ambient contexts, credential helpers, CLI environment
and diagnostic forwarding. A generic backend/transport abstraction adds no value
for the single selected backend.

**Decision & Rationale:** Require engine29.9.2/API1.56 and approved security/
platform/resource metadata, exact digest image with no declared volumes, strict
owned single-file input and worker hash, and the actual capped ext4 mount/backing
inode. Resolve visible mounts through fdinfo `mnt_id`, not first mountinfo target:
a native overmount red reproduced the hidden-record error. Native alias tests
then reproduced input bind aliases; reject input on the writable filesystem and
workspace nested mount IDs. Caller mutation and hardlink reds require an owned
metadata snapshot and single-link worker file. A timed subprocess reproduced FIFO
open blocking; nonblocking/nofollow open rejects it before daemon access.

**Consequences & Tech Debt:** Existing approved image/data preserved. Udisks loop
setup succeeded and the expected filesystem was already mounted; explicit mount returned
AlreadyMounted, not a fabricated exit-zero result. Exact approved image pull used
an empty temporary client config and no login. Only new tiny synthetic preflight
directories/evidence are retained; no ownership changes or workers were executed.
Native Unix metadata fixtures are not containment proof: a separate explicit
physical lab corpus is mandatory for applicable phase coverage. If that lab is
unavailable, the physical phase remains blocked, not skipped. Metadata checks are
point-in-time and return no execution permit. Workload UID mapping, actual limits,
launch/kill/crash/cleanup races and future launcher revalidation remain owned by
the implementing developer; no SDK/provider/dependency promotion or G2 closure.

**Local execution event:** portable174 tests pass but portable-only coverage is
96.28%, below the98.12% baseline; this alone is not the physical-phase coverage
pass. Mandatory full+actual-lab coverage passes175 tests/2,338 assertions at100%
functions/98.31% lines, also with initially empty `/tmp`. Existing module coverage
is unchanged. Lint/strict check, three focused repetitions, automated drill and
14-package dependency audit pass. See SPEC for exact commands and remaining gates.

**Commit event — 2026-10-26:** owner requested “commit”; verified physical
preflight committed as `e40acc3`, then owner requested continuation. No push or
launcher/containment qualification inferred.

## [ADR-025] - 2026-10-26 (P2 private IPC and owned worker)

**Title:** Bound and validate the private stream before connecting Docker effects.

**Status:** Accepted within approved ADR-022 offline scope; new transport/worker
cut is uncommitted and subject to fresh local gates, not G2 or human sign-off.

**Context & Problem Statement:** The supervisor must not trust process stdout or
worker proposals as identity, arbitrary host instructions or task completion.
Validated preflight alone cannot safely consume future Docker attach output.
The capped mount disappeared between sessions; re-establish approved storage for
mandatory physical regression gates, never fall back to an ordinary directory.

**Options Evaluated:** Adopt a generic RPC/framing library; buffer full attach
output and validate after exit; or implement the fixed two-frame private grammar
with bounded incremental state. A generic library/protocol adds unused public
surface; whole-output buffering cannot meet fail-closed streaming limits.

**Decision & Rationale:** One owned parser accepts exactly ready then a fixed-path
candidate SHA256 proposal; it handles non-TTY Docker multiplexing, strict UTF-8/
JSON/sequence/schema and early payload limits with8-byte/4 KiB buffers. Errors
erase internal buffers and permanently poison the instance, exposing only a fixed
safe code. Preserve UTF-8 BOM bytes so JSON parsing rejects them: a deterministic
red reproduced TextDecoder's default BOM stripping. Supervisor vocabulary is only
start/stop. A self-contained synthetic worker has bounded strict input, exclusive
fixed-file creation, no imported Loom authority and no raw error diagnostics.
Native process assertions cover lifecycle/bytes/file preservation; they do not
establish container containment or subprocess line coverage.

**Consequences & Tech Debt:** No package/authority/store migration or public run
CLI. Stop-before-start is harmless; candidate-plus-EOF or duplicate-start still
fails, demonstrating that even valid proposal bytes are not process success.
Kernel UID/GID mapping currently maps65532 to host165531; access/ACL provisioning
and actual runtime proof remain later, with no ownership or permission fallback.
Future launcher must pin final config, mediate admission/start/stop, call parser
finish on normal EOF, reconcile kill/crash/daemon loss and independently establish
domain quiescence before reuse. No SDK/provider/live use or standalone-history
build is enabled. Owner: implementing developer; no performance claim measured.

**Commit event — 2026-10-26:** owner requested “commit and continue”; verified
IPC/worker committed as `3ed86ee`. Continue the approved offline supervisor cut;
no push, independent approval or containment/G2 closure inferred.

## [ADR-026] - 2026-10-26 (P2 governed synthetic bootstrap)

**Title:** Start only bound owned domains; retain uncertainty after observed stop.

**Status:** Accepted within ADR-022's offline scope; implementation/lab gates in
progress, no untrusted-workload or production qualification.

**Context & Problem Statement:** Inventory/preflight/framing cannot execute or
stop a worker. A real bootstrap needs fresh authority, immutable Docker identity,
bounded private attachment and honest late/unknown lifecycle facts. Metadata-only
stopped status does not independently establish descendant quiescence.

**Options Evaluated:** Reuse the operator Docker CLI/context; add a generic sandbox
driver; or extend the existing native Unix HTTP owner with a selected-backend
supervisor. Choose the latter, preserving bounded diagnostics and avoiding client
credential/config loading. Automatically marking stopped as quiescent is excluded
by SPEC; independently qualified cleanup/reconciliation is a subsequent gate.

**Decision & Rationale:** Fixed profile/name/labels bind admission config to created
ID and inspected image/security/mounts before start. Root trusted-supervisor
authority only initially: delegated launch requires shared per-dispatch revalidation
without repeated budget draws, not launcher-side duplication of authorization.
Fresh kill/lease/deadline gates precede create/start/start-command;100ms active
watch closes interrupted sessions. Stop only independently proven owned IDs,
including after kill; do not retry uncertain create/start, stop foreign names,
remove evidence or automatically finish actions. All stops remain unknown/fenced
until independent quiescence qualification; valid candidate bytes are not success.

**Consequences & Tech Debt:** New selected-backend API is module-local, no public
CLI/facade/dependency/schema change. New dedicated lab input/workspace paths use
measured UID mapping and named-user ACLs only; no parent-tree changes, chown, root
helper or permissive fallback. Actual access probe, transport races, inspect/config
drift and cleanup behavior need fresh proof before support. Durable synthetic
inventory/input evidence and stopped containers are retained; future reconciliation
must handle supervisor crash/daemon loss before reuse. Actual resource over-limit,
escaped-descendant, image vulnerability and G2/provider qualification remain open.

**Access red and correction:** first actual bootstrap created/started/proposed/
stopped with candidate UID/GID165531, but supervisor read failed EACCES. Exact
numeric ACL showed named supervisor entry masked to none because worker0600
creation zeroed the ACL mask. Use0640 for the synthetic candidate to retain named
supervisor read access; ordinary group/other entries remain none. Preserve that
failed file/evidence unchanged; no chmod/chown repair, recursive ACL change or
world-writable fallback. Native fixture mode assertion guards this contract.

**Failure-stop refinement:** a valid proposal receives the private cooperative
stop command with2-second grace. Poisoned/failed channels are closed immediately,
not reused for potentially compromised IPC; independently owned Docker stop gives
SIGTERM/2-second/KILL cleanup. Neither path records quiescence from metadata.

**Executable concurrency boundary:** retain generic disjoint-root metadata
admission, but the selected one-worker runtime profile atomically rejects any
unresolved inventory in the same authoritative store before admitting execution.
Use the existing transaction owner, not an in-memory flag or a second scheduler.
Separate explicit lab databases are independent synthetic deployments; lab workers
still run sequentially on the selected backend. Unknown cleanup is never a reason
to bypass the single-worker ceiling.

**Fresh workspace boundary:** executable bootstrap requires an empty dedicated
workspace before admission and again after create/before start, preserving and
rejecting all existing data/config files. Native reds reproduced acceptance of a
nonempty root and startup after staged ambient bunfig input. This closes the
sealed synthetic startup contract without changing profile1 payload/CLI flags,
deleting data or restricting general read-only physical evidence inspection.

**Ready-budget correction:** a real controlled4-second delayed start acknowledgment
reproduced a16.9-second silent-start path, renewing the10-second ready budget after
dispatch. Measure the ready budget from monotonic host start dispatch instead;
acknowledgment delay consumes it, never renews it. The wall timer also clamps to
the fixed maximum rather than extending a session after a backwards wall-clock
adjustment. Unknown/late external effects still require independent reconciliation.

**Runtime binding:** native `/info` confirms the selected installed default is
`runc`. Explicitly bind/inspect `HostConfig.Runtime=runc` rather than allowing an
ambient future daemon default to change startup semantics. The payload regression
failed before this correction; no runtime install, upgrade or daemon change.

**Verification blocker — combined empty-/tmp namespace gate:** deterministic
Bubblewrap run exits1 with200 pass/16 fail before actual-domain provisioning:
its controller-only user namespace makes the daemon subordinate IDs unmapped
(`1 4294967295 65536`, versus native `1 100000 65536`). Linux
user_namespaces(7), https://man7.org/linux/man-pages/man7/user_namespaces.7.html,
documents reader-relative mapping and unmapped-ID semantics; no upstream defect
or new issue is asserted. Native full+lab216 tests pass at100% functions/98.61%
lines, but do not satisfy this failed required namespace gate. Preserve identity
guards and failed evidence; no privileged fallback, map changes or dependency
installation. Fresh native-host state/TMPDIR is supporting proof only, not an
approved replacement. Implementing developer records remaining evidence; owner
must disposition any test-strategy replacement before affected verification closes.

**Local sign-off boundary:** drill/audit, pinned scoped secret scan and changed-doc/
protected-file checks pass (exact scope in SPEC). Labeled native daemon query
observes132 retained containers,87 exited/45 created/0 running; no mutation or
independent descendant-quiescence inference. Leave bootstrap uncommitted and
G2 open pending the required namespace-gate disposition; no further smoke run,
remote CI, image security scan or human approval is claimed.

**Commit authorization:** owner subsequently requested “commit”; recording the
bootstrap with its failed required namespace gate retained, not waived. This
supersedes the leave-uncommitted instruction only; no push or G2 closure authorized.

**Post-commit investigation (`8befd5a`):** installed non-setuid/capability-free
Bubblewrap0.13.1 matches its tag's automatic nonroot user-namespace behavior
(`bubblewrap.c`2971–2973). Minimal mapping assertion reproduces subordinate-ID
loss; explicit current-host namespace reuse and mount-only unshare each fail
unprivileged. Read-only probes only, no root/daemon-namespace fallback or host
configuration change. Source: https://github.com/containers/bubblewrap/blob/v0.13.1/bubblewrap.c.
Targeted issue search found no result (incomplete deduplication); not claimed as
an upstream defect. Recommend owner disposition of a split gate: existing portable
empty-/tmp proof plus native physical corpus with fresh private state/TMPDIR,
explicitly without controller filesystem-isolation/literal empty-host-/tmp proof.
This is a proposal, not an approved replacement or waiver; required gate remains
failed and no application code or G2 status changes.

**Owner disposition — split gate APPROVED:** owner replied “Approved” to the
explicit split-gate proposal. Revise SPEC DoD before execution: full physical
corpus runs natively with fresh private evidence/TMPDIR and unchanged UID guards;
portable/read-only preflight retains Bubblewrap initially-empty `/tmp` proof.
This replaces the combined namespace gate for bootstrap verification only, not
controller filesystem isolation/literal empty host `/tmp` proof. Preserve its
historical failure; no G2 closure, production authority, push or commit inferred.

**Approved split-gate evidence:** unchanged bootstrap `8befd5a` passes the revised
ordered checks with new private0700 state/TMPDIR: portable199 tests, native216
tests/3,276 assertions at100% functions/98.61% lines, focused14 tests three times,
Bubblewrap portable/read-only preflight200 tests, drill and14-package audit.
Exact commands, retained root/log keys and coverage comparison are in SPEC.
Labeled daemon snapshot160 containers (105 exited/55 created/0 running), all
preserved. Local bootstrap verification now passes under the approved reduced
claim; original combined namespace run still failed. Independent cleanup/recovery,
controller filesystem isolation and G2 remain unqualified; no runtime code,
identity guard, schema, provider or production authority changed.

**Bounded temp-filesystem continuation after `20442be`:** owner requested “commit
and continue”; split-gate disposition/evidence committed, then extend the existing
owned access probe only. Acceptance red observed missing tmpfs facts from the
real container before changing the fixture. Updated probe verifies both roots are
64 MiB Linux tmpfs before writes, uses one1 MiB buffer and at most65 write attempts
per root, and requires64 MiB written followed by ENOSPC. Linux tmpfs(5) documents
the size upper limit: https://man7.org/linux/man-pages/man5/tmpfs.5.html.
Focused real-access green passes with candidate-hash and pending-action assertions.
No persistent-workspace fill, host OOM/process stress, changed profile, supervisor/
store/schema change or new dependency. This is actual temp-cap evidence, not CPU/
PID/memory/disk enforcement or independent cleanup proof; final gates still pending.

**Temp-cap final execution evidence:** ordered approved split gates pass: native216
tests/3,277 assertions at100% functions/98.61% lines (coverage unchanged), portable
199 tests, focused14 tests three times, empty-/tmp portable/preflight200 tests,
drill and14-package audit. Actual fixture confirms64 MiB then ENOSPC on each
temp mount;128 MiB expected successful writes, bounded130 MiB attempt ceiling.
Labeled snapshot190 containers,125 exited/65 created/0 running, all preserved.
No runtime/store/profile change or independent cleanup inference; broader resource/
recovery/image/human/CI qualification and G2 stay open. Exact red/green evidence,
private retained-root keys and remaining scope are in SPEC.

**Bounded PID-cap continuation after `d68d832`:** owner requested “commit and
continue”; tmpfs slice committed. Extend only the same owned access fixture and
physical assertion: at most256 `/bin/sleep 30` spawn attempts, empty env/no stdio
pipes, require EAGAIN plus own cgroup `pids.events max` increase, then kill recorded
child handles and await their exits before proposing. Threads count against the
limit, so assert positive child count below256, not a fixed number. Installed Bun
subprocess declarations confirm handle kill/exited semantics; Linux cgroup-v2 docs
confirm fork/clone EAGAIN at pids.max and max-event semantics:
https://docs.kernel.org/admin-guide/cgroup-v2.html. Host kernel7.2.8-9-omarchy;
profile1/Bun1.4.4/rootless Docker29.9.2 and dependencies unchanged.

**PID exhaustion diagnosis/workaround:** acceptance red first reproduced missing
PID facts. Initial fixture also failed before reap completion at the full256-task
ceiling (252 children in instrumented evidence), with protocol or unresolved-cleanup
results. Narrow synthetic stage diagnostics identified `before-reap`; per-spawn
diagnostic delay hid the failure. Capturing each child's exit promise immediately
after spawn, before saturation, then awaiting those existing promises after kill,
passes three instrumentation-free physical repetitions without changed limits or
arbitrary sleeps. Exact Bun watcher/thread cause is unconfirmed; version-tag
source URLs returned404 and targeted issue search returned no result, so upstream
deduplication is incomplete and no new bug/report is asserted. Temporary debug
code removed; failed synthetic evidence retained privately, not repaired/deleted.
No independent quiescence or general Bun PID-exhaustion resilience claim; final
ordered gates still pending for this fixture/assertion-only slice.

**PID-cap final execution evidence:** approved split gates pass unchanged production
code/profile: native216 tests/3,279 assertions at100% functions/98.61% lines,
portable199 tests, actual-access1/10 three final repetitions, launcher/transport
14/131 three times, empty-/tmp portable/preflight200 tests, drill and14-package
audit. Existing module coverage unchanged. No debug code remains. Snapshot229
labeled containers,154 exited/75 created/0 running, all preserved. Exact commands,
retained-root keys, diagnosed limitation and bounded child effects in SPEC; no
general runtime exhaustion resilience, independent cleanup/reuse or G2 closure.

**Detached-descendant continuation after `b80b675`:** owner requested “commit and
continue”; PID-cap slice committed. Add one sealed65532-only same-file parent/
child fixture and actual-domain test, no production/profile/store change. Installed
Bun declarations document detached spawn as setsid; real `/proc/self/stat` facts
must show the child as its own session/process-group leader. Parent binds metadata
to its owned child handle, sends one SIGTERM; child records `T` then dot ticks,
proving receipt and continued work. Both actors ignore SIGTERM and register30-
second timers; parent synchronous IPC still needs host supervision, not a timer-
based crash-safety claim. Child heartbeat is capped at1,500 bytes. Parent ignores cooperative
stop, forcing the existing owned Docker stop path. Linux namespace-init teardown
semantics: https://man7.org/linux/man-pages/man7/pid_namespaces.7.html.
Acceptance red first observed no advancing heartbeat with an inert fixture; green
observes activity, detached identity and `T.` then five100ms unchanged host samples
after stopped=true, with pending/unresolved inventory. This establishes only the
known fixture's shutdown trajectory; it cannot clear quiescence/reuse fences,
qualify arbitrary escaped actors or replace crash/daemon-loss reconciliation.
Final ordered split gates remain pending; no provider/SDK or new commit inferred.

**Detached-descendant final execution evidence:** final ordered split gates exit0:
native217 tests/3,300 assertions,100% functions/98.60% lines; three additional
physical1/21 descendant runs; portable199, focused14/131 three times, empty-/tmp
portable/preflight200 tests, drill and14-package audit. Production-module coverage
unchanged; aggregate98.60 versus98.61 is from two new observer-harness error/timeout
lines, not lost runtime coverage (timeout covered in acceptance red). No guards
removed/exclusions added to mask that difference. Snapshot264 labeled containers,
179 exited/85 created/0 running; all retained. Known actor's heartbeat ceased over
the bounded window after forced stop; no quiescence/reuse/task-completion or crash-
recovery qualification inferred. Exact evidence/limitations/root keys in SPEC.

**Supervisor-crash continuation after `9f0849c`:** owner requested “commit and
continue”; detached-stop slice committed. Add a test-only native controller driver
and post-start SIGKILL/reopen regression using the same bounded descendant fixture.
Driver receives one private synthetic envelope with explicitly constructed minimal
env/no stdio, invokes existing run API and owns no new recovery authority. Parent
test observes heartbeat growth, kills only its driver handle, reopens SQLite and
requires persisted ID/pending action/budget1/unresolved admission fence plus worker
activity after controller death. Cleanup reuses generic preflight and exact native
`assertDomainOwner` before one test-owned stop/inspect/unknown-observation attempt;
no adoption, replay/start, lease revival, delete or quiescence/reuse permission.
Engine1.56 docs confirm StdinOnce closes stdin on attach disconnect, not a cleanup
guarantee; stop204/304 statuses unchanged. Acceptance red used an inert driver and
failed on missing live heartbeat; actual driver green passes1 test/19 assertions.
This is crash-persistence and manual owned-stop evidence, not supported automatic
reconciliation, daemon-loss recovery, general quiescence or G2 qualification.
Final ordered split gates still pending; production source/profile/deps unchanged.

**Supervisor-crash final execution evidence:** ordered split gates exit0 with
native218 tests/3,319 assertions,100% functions/98.59% lines; three further1/19
crash repetitions; portable199, transport14/131 three times, empty-/tmp portable/
preflight200 tests, drill and14-package audit. Production coverage unchanged;
aggregate98.59 versus98.60 reflects new test cleanup/error guards, not lost runtime
coverage; not all harness faults are injected. Snapshot298 labeled containers,
203 exited/95 created/0 running, all preserved. Driver death demonstrably leaves
a live worker, so supported automatic crash cleanup remains absent. Reopened
inventory fences reuse; explicit test-owned identity-checked stop leaves unknown/
pending state. No production recovery/quiescence/G2 qualification follows. Exact
commands, fresh-root keys, retained effects and remaining gaps are in SPEC.

## [ADR-027] - 2026-10-26 (Explicit owned-domain stop recovery)

**Title:** Separate recovery stop authority from new execution and launch-file readiness.

**Status:** Accepted, implemented and locally verified within explicitly approved
offline scope; independent review and G2 remain open.

**Context & Problem Statement:** Crash tests at `e112478` show workers can survive
their supervisor while durable inventory correctly fences reuse. Current cleanup
is tied to the live launcher or a test-only manual helper. Full launch preflight
depends on intact worker/workspace paths, which can obstruct recovery of an
otherwise independently provable owned domain. Late-observation permission is
not by itself permission for a new native stop request.

**Options Evaluated:** Keep manual test cleanup only; reuse full launch preflight
for recovery and require repaired paths; or provide one explicit trusted-supervisor
stop operation sharing backend/image/ownership checks and the live launcher's stop
implementation. Recommend the third, with launch filesystem checks still mandatory
for create/start and unknown cleanup still blocking all reuse/reset.

**Decision & Rationale:** Existing nonroot controller with trusted
`authority.kind=root` (not host UID0) may stop only a validated inventory-bound
native ID for an unresolved domain after independent backend/image/ID/name/label proof, including after
kill/lease expiry or missing launch paths. No extra budget draw, new execution,
adoption by name, foreign stop, delete, lease revival or completion/quiescence.
Missing ID, corrupt ownership or unavailable backend remains unresolved. Explicit
call only; no daemon/startup automation, public CLI or untrusted caller access.

**Consequences & Tech Debt:** Under the accepted scope, factor current backend
validation and owned stop at their existing responsible modules; test the real
recovery interface instead of keeping manual cleanup as a parallel implementation.
No schema/pin/dependency change. Fresh negative/actual crash/kill/expiry/missing-
path/foreign/transport/inventory-write gates required before support. Independent
domain quiescence/reuse, uncertain-create reconciliation, daemon-loss recovery,
SDK/provider/production use and G2 remain separate unqualified work.

**Owner approval event:** selected “Approve stop-only recovery (Recommended)”.
Implement explicit trusted-root supervisor cleanup under the existing nonroot UID,
including kill/lease loss and missing launch paths, with independent backend/image/
identity proof. No create/start/adoption/deletion, extra budget, startup automation,
quiescence/reuse or completion. Exact module interface and seven-section test/gate
contract updated in active SPEC before tests/application changes. No public CLI,
schema/dependency or provider/production authority added by this approval.

**Implementation event — 2026-10-27:** `stopSyntheticDomain` strictly accepts only
trusted root authority/domain ID, validates immutable inventory and fresh backend/
image/native ownership, and shares owned stop plus unqualified-observation code
with the live launcher. Launch filesystem checks remain mandatory for execution,
not cleanup. Nonzero worker exit still blocks launch success; explicit cleanup
only reports observed stop and does not treat exit137 as task success. Unit red
first rejected the stub's lack of authority validation; actual crash red rejected
its lack of stop behavior. Both are green; repeated stop adds no POST/budget/event
and cannot clear unknown/action/reset/reuse fences. Kill/released lease plus
renamed retained launch directories succeeds without repairing them. Foreign,
unbound/resolved, backend and ignored-inventory-write cases remain fail-closed.
Final ordered gates pending; no startup reconciliation/CLI or schema/deps change.

**Lab restoration — 2026-10-27:** initial focused actual corpus failed before
dispatch because the approved mount was absent. Read-only checks found no loop
mapping and the same regular owner-held2 GiB image. Under existing restoration
approval, `udisksctl loop-setup --file <approved-image> --no-user-interaction`
exited0 and automounted it as returned `/dev/loop0`; explicit mount exited1/
AlreadyMounted. `findmnt` independently confirms ext4/rw/nosuid/nodev at the
approved target. No ordinary-directory fallback, format/delete, daemon change,
rootful fallback or permission repair; failed partial synthetic evidence retained.

**Final execution evidence — 2026-10-27:** approved explicit recovery passes the
restarted ordered split gates: native221 tests/3,454 assertions at100% functions/
98.61% lines (baseline100%/98.59%), launcher99.46% lines and preflight98.99%; core
module coverage unchanged. Portable201 tests, recovery2/85 three times, unit/
transport16/145 three times, empty-/tmp portable/preflight202 tests, drill and
14-package audit pass. Missing-path/killed-lease recovery stops only the bound
owned ID; repeated stop adds no POST, budget or event and leaves unknown/pending/
reuse/reset fences intact. Review consolidated normal/finally test cleanup through
the same stop wrapper after an intermediate99.88%-function report; final native
coverage100%, with no exclusions/guard removal. Exact attempts/roots in SPEC.
Final input review reproduced array-role/envelope shape acceptance before lookup;
strict rejection and red→green regressions added, then every ordered gate rerun.
Labeled snapshot431 containers,298 exited/133 created/0 running, all preserved.
No startup scheduler, adoption/create/start, automatic state repair, quiescence/
completion, public CLI, dependency/schema change, push, G2 or provider authority.

Pinned eight-file secret scans and scoped document/protected-file checks pass;
expired temporary scanner restored at the same verified8.30.1 release/hash outside
Loom, not upgraded or counted as an unavailable pass. Exact results in SPEC; new
implementation remains uncommitted pending a separate owner commit instruction.

**Commit/continuation — 2026-10-27:** owner requested “commit and continue”;
verified stop-only recovery committed as `5b67c49`. Continue with test-only live
backend-refusal/foreign-inspect proof, not new recovery authority or daemon changes.

**Active-worker refusal test strategy:** extend the existing private Unix proxy
with phase-local fault selection,503 refusal (including no upgrade forwarding)
and its existing synthetic ownership-label disagreement. After supervisor death,
actual heartbeat must keep advancing through refused recovery; original ID,
unknown/pending/fenced state and budget1 must survive, with zero added POSTs and
no raw sentinel exposure. Explicitly restore the same proxy, then stop the same
domain through the existing interface. Restore fixture mode before finally cleanup
even on failed assertions. Red observed an incorrectly successful stop with inert
unavailable mode; green passes1 test/128 assertions over four crash/recovery
scenarios. No production module, daemon, profile, state schema or dependency change;
this is transport/metadata refusal proof, not real daemon crash/restart conformance.
Final ordered gates pending; no code commit/push or G2 closure inferred.

**Active-refusal final execution — 2026-10-27:** ordered split gates pass: native
221 tests/3,528 assertions at100% functions/98.59% lines, recovery2/159 three times,
portable201, focused16/145 three times, empty-/tmp portable/preflight202, drill
and14-package audit. Production code/coverage unchanged;0.02-point aggregate line
change from the proxy's new defensive upgrade-refusal guard not exercised by
ordinary stop HTTP. No exclusion or guard removal. Refusal leaves actor live,
ID/unknown/pending/fences intact and adds no POST/budget; explicit same-proxy
restoration permits owned stop only. Snapshot483 labeled containers,340 exited/
143 created/0 running; all retained. This is not real daemon-loss/restart or
quiescence qualification. Exact roots, red/green and scoped evidence in SPEC.

**Commit/continuation — 2026-10-27:** owner requested “commit and continue”;
active-refusal tests/evidence committed as `0a37304`. Continue test-only with lost
stop acknowledgement, not daemon restart or new recovery authority.

**Lost-stop-reply strategy:** private proxy forwards the one owned stop, receives
native204/304, then closes the controller response connection instead of forwarding
success. Actual stop may have executed despite caller cleanup failure. Require
unknown/pending/fenced inventory and budget1, exactly one added stop POST, separate
native stopped-state/heartbeat observation, then a new explicit recovery call that
uses GET inspection only. Keep the response-loss fault armed through that call
and its repeat to detect blind stop replay; finally restores fixture mode before
owned cleanup. Red observed an unexpected successful result before fault injection;
green passes1 test/170 assertions across five crash/recovery scenarios. No production
code/actor/profile/schema/dependency change or actual daemon outage. Independent
quiescence/task completion and G2 remain open; final ordered gates pending.

**Lost-stop-reply final execution — 2026-10-27:** native221 tests/3,570 assertions
at100% functions/98.59% lines, recovery2/201 three times, portable201, focused16/
145 three times, empty-/tmp portable/preflight202, drill and14-package audit pass.
Production code/coverage unchanged. One actual stop executes but reply loss leaves
unknown/pending state; separate native/heartbeat observation and explicit GET-only
recovery establish observed stopped without replay while the fault stays armed.
Snapshot542 labeled containers,389 exited/153 created/0 running; all retained.
Exact red/green/roots/results in SPEC; no real daemon restart, general quiescence,
automatic retry/reuse/completion, push or G2 closure inferred.

## [ADR-028] - 2026-10-27 (Test-only kernel observer acquisition)

**Title:** Prove observer identity/access before implementing cleanup polling.

**Status:** Owner approved bounded development-only experiment; acquisition and
independent cleanup qualification pending. No production authority change.

**Context & Problem Statement:** Research at `bd17c45` separates pidfd termination,
cgroup emptiness and general quiescence. Keeper handles do not prove worker access.
Owner answered “continue” to the explicit test-only Python observer/one-owned-
container proposal with10-second bound and unchanged inventory/reuse authority.

**Options Evaluated:** Implement speculative polling first; guess inspect PID
provenance or elevate on access failure; or test native identity/access prerequisites
before any persistent integration. Select the last; no new dependency or API.

**Decision & Rationale:** Installed Python stdlib may connect only the selected
lab Unix socket, use kernel SO_PEERCRED to identify the exact peer, and compare
that peer's executable/PID namespace with the controller. This is not proof of
worker identity or pinned inspect-PID semantics. If this passes, one existing
synthetic lifecycle may provide a durably bound ownership-checked PID candidate
for read-only proc namespace access. Any ambiguity/access failure blocks further
acquisition. Scripts/logs remain private; no speculative persistent observer,
signals, permission repair, daemon change, host scan or authority/state write.

**Consequences & Tech Debt:** Stop early if blocked; preserve failure/evidence,
existing owned cleanup and unknown/pending/budget/reuse/reset invariants. Runtime
integration, independent quiescence and G2 remain unqualified. Scope/commands and
actual classified results belong in SPEC; do not convert blocked acquisition to
physical qualification or infer permission to run additional lifecycles.

**Acquisition execution:** socket-peer prerequisite passes for actual `dockerd`
(same controller PID namespace, readable nonterminal pidfd). One approved existing
fixture lifecycle then fails candidate acquisition before proc access because the
temporary Bun harness used `FileSink.end(payload)` instead of write then end.
Deterministic synthetic echo red reproduces0/18 bytes; corrected shared-sender
round-trip green and14 Python self-checks pass without another container. Corrected
private harness strict check passes matching repository flags. Original failed
script/log/manifest retained. Existing owned cleanup observes stopped, exact-ID
GET confirms not running/PID0, inventory/action/fences stay unknown/pending and
budget1. No kernel permission failure established. One lifecycle consumed, no
repeat: project owner must authorize another bounded lifecycle to test corrected
acquisition. No persistent code/polling or quiescence/G2 qualification follows.

**Corrected continuation — 2026-10-28:** owner requested “continue” after
`e48f31b` and the additional-lifecycle proposal. At sync old temporary scripts/
logs are unavailable; prior durable observer state/image still exist, mount absent.
Under existing approval, same-image loop setup succeeds and automount is
independently verified ext4/rw/nosuid/nodev. Reconstructed scripts are a new revision,
not recovered original evidence; retain copies/hashes/check manifests durably under
new private lab storage as well as temporary execution storage.

Fresh sender red/green,14 Python checks, matching strict typecheck and daemon-peer
prerequisite pass. Exactly one additional lifecycle returns candidate-access-only:
envelope accepted, mapped candidate UID/stat checks and distinct PID-namespace link
access succeed. Existing owned cleanup observes stopped, heartbeat stays unchanged;
pending action, budget1, unresolved inventory/successor/reset restrictions remain.
Fresh exact-ID ownership-checked GET confirms not running/not restarting/PID0.
No worker pidfd or cgroup acquisition/polling ran; full worker identity/provenance,
handle lifetime, independent quiescence and G2 remain unqualified. Do not repeat
this lifecycle or expand authority; next work must specify identity/cgroup binding
and handle-lifetime tests. Exact roots/commands/results are recorded in SPEC.

**Test-contract continuation — 2026-10-28:** owner requested “commit and continue”;
corrected candidate-access evidence committed as `53b2c93`. Prepare the proposed
`docs/p2-kernel-observer-test-contract.md` without another lifecycle or implementation.
Use full existing `assertDomainContainer` for future snapshots, not a parallel
partial owner/config validator. Proposed research-only Python module has one
bounded host-confirmed acquisition/observation interface, distinct pidfd/cgroup
facts, no DB/stop authority and a deadline covering pipe waits as well as polling.
Release-specific inspect-PID provenance and exact cgroup mapping remain admission
blockers; synthetic tests may not waive them. No master-source substitution, empty
on-stale inference or claimed atomic identity/ABA guarantee. Owner approval of the
test contract and a separately bounded physical gate remain pending; no code/G2
qualification follows from this design. This avoids speculative runtime integration
while giving the next slice concrete cases and honest failure behavior.

**Synthetic implementation slice — 2026-10-28:** owner requested “commit and
continue”; test contract committed as `75347b1`. Implement only pure identity
frames/kernel-snapshot consistency/populated parsing/poll-result classification
plus self-tests in the research probe. No native syscall/FD/pipe handler, worker
inspection or Docker dispatch; default CLI returns blocked/native-not-implemented
without reading stdin. Native provenance remains unresolved. Deterministic inert
classifier red fails2 tests by inventing terminal/empty; first green15 self-tests
passes on synthetic data only. This deliberately omits speculative native adapters
instead of pretending access-only evidence proves identity or handle lifetimes.
No new dependency or application integration; ordered final gates pending.

**Synthetic final gates:** ordered lint39 files/strict Bun typecheck, separate
Python syntax/15 self-tests/three native-disabled CLI cases, portable201 tests/
2,957 assertions, automated synthetic drill and14-package audit pass. Portable
95.88% function/91.73% line coverage matches baseline; Bun coverage does not
measure the Python module. Source review keeps validation shared rather than
serializing already parsed identities through JSON; only stdlib imports, no handle
access, loose identity flags, cleanup authority, default test exclusions or
package changes. Raw native/source provenance/FD lifecycle/deadline and physical
qualification remain deferred, not passed. Exact final evidence/limits in SPEC.

**Provenance continuation — 2026-10-28:** owner requested “commit and continue”;
synthetic core committed as `226d00f`. One selected read-only API1.56 GET reports
Engine29.9.2/GitCommit0367cbe, containerd2.4.2/full base revision
`b7a25261e029d68978bbf290df0a62fc819b3c51`, runc1.5.2 and RootlessKit3.3.0.
Package records agree on selected version numbers, not socket-serving binary
identity. Local ELF/Go metadata inspection executes no daemon/runtime target and
uses the existing Go tool offline without toolchain downloads. Local containerd
embeds that base plus `v2.4.2+dirty`/vcs.modified=true; no exact local delta or
running-peer byte equivalence is established. Dirty may be packaging/generated
files; it is not by itself an unsafe-change/tampering finding.

Background primary-source report `research/pi/19-p2-backend-pid-provenance.md`
resolves containerd base and runc/RootlessKit release sources, but Moby0367cbe
commit lookup returns422 and tag/raw lookups404. Parent independently rechecks
key source paths/release associations and adds local-build limitations. Base
containerd numeric PID/membership semantics and release RootlessKit namespace
options do not close the missing Moby/runtime/procfs/cgroup-view joins, dirty
dependency delta or atomic identity/FD-lifetime proof. No current-main substitution.

Native acquisition remains blocked. Next owner: selected-build/distribution owner
for authoritative full Moby source/build reference and containerd build inputs/
patchset, then re-trace exact paths/views before requesting physical qualification.
No confirmed runtime/security bug, novel-issue or tampering claim; deduplication
incomplete and no issue published. No native implementation/lifecycle, install,
upgrade, mount/image action, permission change, provider/SDK use or G2 closure.
Sanitized metadata/scripts/command manifests retained in new private durable
evidence; exact results/limits in SPEC. Scoped pinned secret/document/protected-file
gates pass (nine scans/32 local links), not native qualification. Provenance handoff
and G2 remain open; new report/governance evidence uncommitted.

**Selected artifact continuation — 2026-10-28:** owner requested “continue” after
provenance evidence commit `6a7d44a`. Two daemon-only read-only diagnostic socket
connections, no HTTP dispatch, compare a rechecked reported peer's anchored
executable FD with Docker-package-owned `/usr/bin/dockerd`. Peer SHA256
`3a6132d4d99c1437e3422599f802207a3def9ba4de00ec1004a8e40d2740b9b0` differs
from local package SHA256
`32023e4076bc3f3ca84fcab975687bda3c2983a48bfae1c7009feda208022608`, with distinct
file objects in both samples. Credential/proc/starttime/pidfd/executable rechecks
are diagnostic only; no SO_PEERPIDFD transfer or atomic socket/handler binding
claimed, and no guessed option number introduced. Matching package version is
therefore insufficient to assert the selected peer is that package artifact.

Second sample whitelists offline existing-Go build metadata through the same
hash-checked read-only executable FD, passed only to the metadata reader. Module
github.com/moby/moby/v2 is exposed, but no whitelisted full source/VCS/linker
revision or module version; no target execution, raw flags or launch data read.
This narrows the artifact handoff, not ownership, native readiness or source proof.
Do not replace/restart the daemon or substitute package recipes for this artifact.
Packaging source research/review remains in progress in research20; no worker/
cgroup access, lifecycle, credentials/cache, package install, SDK/provider use,
native mode, task-completion/reuse/reset authority or G2 change performed.

**Source-reference correction:** ordinary rechecks now resolve actual exact-version
Arch recipes; no Anubis challenge solved/bypassed. Docker's official packaging tag
is `1-29.9.2-1`, not the invalid colon-bearing Git ref candidate. Pinned packaging
commits are Docker73f823426870d8b4b6a98016b4e296f695583737 and
containerd813bc2edfa15d4677616b162ab60254786452bfc. Docker recipe names Moby's
`docker-v29.9.2` tag, resolving full release commit
`0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c` and matching reported prefix0367cbe.
Earlier422/404/challenge observations remain historical lookup limitations, not
current source nonexistence or permanent unavailability. Parent independently
verifies tag/commit associations and immutable recipe content.

Containerd recipe concretely rewrites paths in tracked containerd.service before
build. This intended edit is compatible with modified-tree metadata, but no
selected build-tree delta or reproducibility proof is obtained. Recipe checksums
are declarations only, not verified source/package artifact digests. Exact Arch
recipes still cannot qualify the different reported peer executable or identify
its actual runtime/shim/dependency binaries. No substitute daemon, downgrade or
upgrade authorized. Research20 records the narrowed next-owner handoff: selected
artifact source/build inputs and actual dependency identities, plus a separate
trace of now-resolved Moby state/PID/cgroup semantics. Native/G2 remain unqualified.

**Follow-up document gates:** pinned scanner identity/seven task/private-artifact
scans,31 local links/anchors, protected identities, seven active sections/unique
ADRs/canonical casing and whitespace checks pass. Original and extended diagnostic
scripts/results/exit manifests retained separately and verified. No fresh app/native
or coverage claim from research. New report/SPEC/ADR evidence remains uncommitted.

**Pinned Moby trace continuation — 2026-10-29:** owner requested “continue” after
`1bf0697`. Source-only research at resolved Moby release
0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c may close release-semantic gaps, not
the different peer's build/runtime or kernel-view joins. No new runtime requests,
proc/worker/cgroup inspection, native implementation or lifecycle. Parent contract
review separates existing systemd/cgroup-v2 preflight and Init=false/private-
namespace config validation from proof of the originally assigned kernel cgroup
root; payload leaves CgroupParent unset. Reuse existing validators, do not turn
them into a parallel pathname guess or source-proof flag. Research21 and final
source/document review pending; all native/reuse/reset/G2 authority unchanged.

**Pinned-source results:** research21 traces the exact Moby release's task PID
cache → SetRunning → inspect copy, daemon restore/events, Init=false distinction,
OCI cgroup parent/driver construction and subsequent rootless mutation. Parent
independently re-fetches critical state/restore/inspect/cgroup/source-version paths.
RestoreTask attaches without synchronizing persisted State.Pid; surviving restore
branches do not refresh it from task.Pid. Repeated inspect lifecycle tuples alone
therefore do not establish fresh init identity. StartedAt is container-start
bookkeeping, not kernel birth time. This is source behavior, not an observed
selected-daemon recovery bug or claim that every recovery changes the PID.

Rootless conversion can clear resources/CgroupsPath for no delegated controllers
after preliminary path creation. Existing systemd/v2/namespace/HostConfig checks
do not attest final OCI assignment or actual controller enforcement. Contract
adds these source-derived future admission negatives without changing frame
schema, code or authority. Vendored client v2.4.2/APIv1.12.0 is verified separately
from reported server/base and selected artifact equivalence. Release-semantic
gaps close only at source level; selected bytes/build inputs, actual runtime/shim
and namespace/mount views, independent init/root identity and FD lifetime remain
open. No fetched-source/daemon/worker execution, lifecycle or native-mode change.
Pinned document/secret/protected-file gates pass (four scans/36 local links);
no app/native/coverage pass implied. Source report/governance/contract uncommitted.

**Synthetic control-input continuation — 2026-10-29:** owner requested “commit
and continue”; source trace/contract clarification committed as `a9b35da`. Continue
at the existing host-only identity-protocol seam, not a new native observer.
`IdentityFrames.read_from` borrows a caller-owned stable nonblocking FIFO; it never
opens/closes/duplicates it or changes shared file-description flags. Read bounded
control bytes through standard poll/read, share one finite non-extendable absolute
deadline, return acquire before EOF, require EOF after confirm and poison on error.
Single-byte reads deliberately preserve the acquisition/confirmation handoff with
only two8KiB frames; no buffer/adapter hierarchy or new dependency needed.

Acceptance red uses a real self-owned pipe against an inert reader (16 tests,
one intended None-versus-frame failure), then green. Current28 stdlib self-tests
cover owned-pipe and scripted OS/clock cases including absent EOF, error masks,
EAGAIN/EINTR, late input, bounded repeats, size limits and borrowed-FD preservation.
One self-owned memfd is a rejected nonpipe fixture, not a worker or filesystem
probe. Native CLI still refuses without touching stdin; no backend request,
worker/cgroup handle, new lifecycle, selected-build waiver or state authority.
Full observer orchestration/acquisition/FD lifetime stays unqualified. Fresh
ordered gates pass: lint/TS check, Python syntax/28 self-tests, three native-disabled
CLI refusals with unread input, portable201 tests/2,957 assertions at unchanged
95.88%/91.73% coverage, drill and14-package audit. Python is not covered by Bun's
lint/typecheck/coverage. Final source/hash/command/exit logs are separate from red
under private key `observer-control-final-i803842o`. Owner again requested “commit
and continue”; scoped document/secret checks precede commit. Native authority and
all unresolved-domain fences remain unchanged.

**Post-commit boundary coverage:** reader committed as `665e5ce`. Owner's
continuation stays at the same synthetic read_from seam: two maximum-size frames
over an owned pipe and a handshake that consumes the remaining deadline. Reuse
the implementation; these are qualification tests, not new runtime behavior or
native orchestration. Final ordered rerun passes:30 Python tests, three unread-input
CLI refusals, portable201/2,957 and unchanged95.88%/91.73% coverage, lint/TS check,
Python syntax, drill and audit. Private key `observer-control-boundaries-4ryjmont`
retains fresh source/hash/command/exit logs. Leave continuation uncommitted; native
provenance/identity/root/handle evidence and G2 remain open.

**Synthetic sender transport blocker — 2026-10-29:** owner “commit and continue”
commits boundary coverage as `1162e0d`. Private assert-based FileSink qualification
uses fragmented acquire, write/flush then awaited end() without payload, an empty
child environment and isolated Python driver importing the unchanged reader.
It fails `control-fd` before accepting acquire. Two self-owned-child diagnostics
confirm valid AF_UNIX/SOCK_STREAM stdin, initially blocking and successfully made
nonblocking by its owner; S_ISFIFO is false. FIFO-only admission is the confirmed
local mismatch, not an invalid FD, failed flag change or OS read error.

Do not reinterpret Bun's abstract "pipe" option as S_IFIFO or declare an upstream
bug. Installed FileSink declarations and current official spawn docs describe the
write/flush/end API, not a FIFO guarantee. Limited official issue/PR lookup finds
related socketpair/pipe discussions but no verified selected-release fix for this
contract mismatch. No upgrade, descriptor-whitelist broadening, ownership wrapper
or pipe bridge is authorized by these results. The passing FIFO core is unchanged;
successful sender/confirm/EOF and its negative EOF case remain unqualified.

Private0700 key `observer-sender-w3nxszo3` retains original source/driver/sender
hashes, exact failing command/exit/log and diagnostic revisions/results (0600).
The initial diagnostic incorrectly expected stdin already nonblocking; preserve
its failed assertion separately. Corrected/refined diagnostics pass twice and
show the owner flag change works. No worker/proc/cgroup access, daemon request,
native CLI/implementation, lifecycle, provider/SDK or authority/fence change.
Next owner: choose bounded AF_UNIX/SOCK_STREAM qualification or retain FIFO-only
and explicitly select an inherited-pipe launch strategy. New notes uncommitted;
G2 open. Native provenance/identity/root/handle blockers remain separate.

**Approved narrow Unix stream input — 2026-10-29:** owner chose “do what you
recommend” after comparing direct support with anonymous/named pipes and bridges.
Extend only synthetic read_from admission to connected nonblocking AF_UNIX/
SOCK_STREAM alongside FIFOs. No arbitrary sockets, dialing/listening or native
handler/worker authority. Reuse the byte-bounded decoder/poll/read/deadline/EOF path.

Use socket.socket(fileno=fd) only as an autodetected metadata view and detach in
finally on admission/refusal/errors; never fromfd/dup, close or configure the FD.
Installed Python shim and CPython3.15.2 source at
5e58eaad7c58df58dfa8ea549c87996e01dd1077 confirm the existing-FD branch and detach
behavior. Constructor init can change flags (and close on initialization failure)
when a default timeout is configured. Refuse non-None default timeout before
wrapping; caller must keep descriptor/default configuration stable during the
synchronous call. Do not reset global defaults. This is source/API reasoning plus
local fixture tests, not a build-equivalence or concurrent mutation guarantee.

Real socketpair red:31 tests, one intended control-fd error against unchanged
FIFO-only reader. Narrow guard turns it green; current35 tests add real transport
failure/half-close checks, rejected datagram/seqpacket/AF_INET/unconnected/blocking
sockets, default-timeout refusal and metadata failures with exact borrowed-FD
state preserved. Negative sockets are self-owned, unbound and never dial/listen.
Preserve prior blocker notes and original failed sender; new private key
`observer-unix-stream-5fx3qz_8` retains starting diff, red bytes/hash/log and new
source/unchanged sender-driver copies. Fresh ordered gates pass: lint/strict TS
check, isolated Python syntax/35 self-tests, three CLI refusals with unread input,
unchanged Bun FileSink sender/driver against new source (write/end exit0 and missing
EOF timeout/exit2), portable201 tests/2,957 assertions at unchanged95.88% functions/
91.73% lines, human-flow drill and14-package audit. Python tests are separate from
Bun lint/types/coverage. Scoped secret/document/protected checks pass: four changed
files/19 private artifacts,33 local links, governance/review/source/fixture identities
and whitespace. Native-entry AST unchanged; no prohibited reader effect calls.
No production module/schema/dependency/CLI or provider/runtime effects; changes
uncommitted, native qualification/G2 still open.

**Approved daemon/runtime provenance — 2026-10-29:** Unix stream slice committed
as `aa0a6bb`; owner explicitly approved the proposed read-only daemon/runtime check
without workers or lifecycles. Fresh GET/version still reports selected29.9.2/
API1.56 and prior component versions/revisions. Rechecked peer executable retains
SHA3a6132d4… and differs from system dockerd32023e40…; controller and daemon-root
/usr/bin artifacts match each other. PID/cgroup namespaces match controller while
mount/user namespaces differ. These daemon-only diagnostic joins are non-atomic,
not handler binding, active-runtime or worker identity.

One follow-up zero-HTTP reanchor validates the exact proc-reported executable's
parent via no-symlink traversal and matching file object/hash, then reads only five
known sibling artifact names. Parent is under the controller-home prefix; no
recognized controller package owner recorded. Sibling containerd/shim and runc
have different hashes from /usr/bin; RootlessKit is present only in the peer
directory among these fixed paths. All four candidates report vcs.modified=false
at already resolved release revisions. System containerd/shim v2.4.2+dirty remains a
real system-artifact fact, not evidence that the selected runtime uses dirty code.

Existing ADR-006/G0 setup records owner-authorized official static Docker/extras
under HOME/bin. This explains why system Arch recipes are not the selected peer's
build authority; new location/bytes are consistent, not authenticated archive-member
or source/build equivalence. G0 bundle SHA records were explicitly unauthenticated;
no cache/archive access, package download, upgrade or runtime substitution used.
Actual active dependency chain/options and dockerd build provenance remain open.
Do not equate nearby clean metadata with live dependencies or trusted build inputs.

`research/pi/22-p2-selected-runtime-artifacts.md` records full hashes, observations,
historical versus fresh facts, source references and next-owner requirements.
Private key `selected-runtime-provenance-fmsp4o1d` retains exact collector/source/
command/result manifests; synthetic parser/hash/path checks pass before collection.
Total three daemon connections: two no-HTTP diagnostics and one GET/version, no
worker handles/proc scans/children/arguments/environment/config/caches read. Native
CLI, runtime objects, unknown inventory/actions/fences and G2 unchanged. Final
document/secret/protected-file gates pending; new notes/report uncommitted.

**Metadata-tool telemetry correction:** final evidence check finds Go1.27.3
created local counter directories/files in the freshly isolated tool HOME despite
GOTELEMETRY=off. Do not claim that variable disabled collection or that HOME stayed
empty. Existing user telemetry/config/caches were not read or changed. Installed
cmd/internal/telemetry and vendored telemetry source defaults missing mode to local
(uploads disabled), and returns before counter opening for mode off. No network
capture/upload verification was performed; source-level local-mode behavior is not
an observed egress proof. Preserve generated private tool state, never delete it or
present the failed empty-HOME assertion as passed. Verify explicit mode off in a
separate new private HOME before any further metadata-tool execution. Artifact
hash/revision observations remain diagnostic; native/G2 still blocked.
Explicit mode-off preflight subsequently passes in a separate private HOME with
no new counter/upload state. Only afterward add an off mode file to the original
collector-owned HOME for future reruns; original local counters are preserved.
The original executed sources/results still describe the earlier local-mode runs,
not retrospectively telemetry-off. No additional daemon connections or user-state
changes; final validator must distinguish this from its failed empty-HOME check.
Final scoped checks pass: pinned scanner identity, four document/20 private-artifact
scans,39 local links/anchors, seven active sections/unique ADRs, protected sources/
review hash, exact collection/self-test/result identities and whitespace. Initial
empty-HOME assertion stays failed/preserved; explicit-off future guard is separate.
Full report/governance/contract diff reviewed; leave new changes uncommitted.

**Publisher-metadata continuation — 2026-10-30:** owner “commit and continue”
commits verified research22 as `c57fc78`. Source-only first-party metadata legwork
for the exact static Docker/extras29.9.2 filenames/architecture and G0-recorded
archive hashes, never an archive GET/body or extraction. Research-skill delegate
writes only research23; parent independently reviews critical claims and owns
governance/security gates. No daemon/runtime/process/proc/cgroup/worker access or
Go execution, cache/credential read, install, native allowance or phase change.

Preserve trust layers: publisher HTTP record, advertised SHA256, verified signature,
source/build reproducibility, archive-member/current-file binding and active-runtime
identity are different evidence. A source archive, OCI image attestation, ETag or
matching version cannot stand in for these static bundles. Parent checks G0 and
research22 hashes agree and protected sources/old review remain unchanged; private
key `static-publisher-metadata-hcsusr6a` retains input/HEAD hashes. New source report,
independent metadata review and final scoped gates pending. No archive download,
runtime effects, push/publication or G2 closure authorized; new notes uncommitted.

**Publisher result and independent review:** research23 inspects exact publisher
index/archive HEADs, eight checksum/signature candidates, official install Markdown,
exact Moby release metadata and packaging tag discovery. No checked publisher
record authenticates either historical archive hash. Availability,32-hex ETags,
source/OCI metadata and empty release assets cannot substitute for archive SHA256,
signature/build or current member binding.404 candidates are tested guesses, not a
universal assertion that Docker never publishes checksums elsewhere.

Researcher reports21 requests; oversized rendered documentation was consumed before
its post-read cap rejection. Preserve that collection-limit exception and do not
claim it met the bounded-reader policy. Parent archives original return/hash and
independently performs15 metadata requests with an assert-tested hard body reader
(256KiB+1 ceiling, text/JSON identity encoding, no redirects, archive HEAD only).
Critical availability/HEAD/candidate/release/Markdown results corroborate. Parent
also reads the previously header-blocked tags first page safely (100 records,
no29.9.2 match); this closes that page-read gap, not all tags/source provenance.

No archive bodies or runtime access; mutable source/metadata is fetch-date evidence,
not historical notarization or reproducibility. Next owner remains selected-build/
distribution owner for authenticated exact-file publication and build evidence;
member comparison/download would need separate scope. No custom upload or trust-
policy weakening supplied. Final scoped gates pass: four document/11 private-
artifact scans,37 local links/anchors, seven active sections/unique ADRs, protected
sources/old review hash, returned-report/source/result identities and whitespace.
Collection-limit exception stays explicit; new report/contract/governance notes
uncommitted, native observer and G2 blocked. Full task diff reviewed.

**Approved bounded archive/member comparison — 2026-10-30:** publisher report
committed as `6254b25` under owner “commit and continue”. Owner separately selected
“Verify archives” for exactly two official29.9.2 Docker/extras archives (~94MiB),
recorded SHA/size checks and selected member hashes. No filesystem extraction,
installation/execution, daemon/worker inspection or lifecycle; compare only the
previously anchored2026-10-29 artifact snapshot, not a fresh process/file claim.

Private key `static-member-verification-7mvsdobo` retains copied snapshot/hash,
synthetic red/green and bounded stdlib verifier. Entire compressed SHA/size must
match before parsing; fixed TLS URLs, no redirects/retries,100MiB total bound.
Streaming gzip/tar uses768MiB decoded/256MiB member/64 header bounds and deadlines;
reject special records/unsafe paths before metadata processing, hash only selected
regular ELF members in memory, then drain gzip for completion/CRC. Installed
Python3.15.2 TarInfo dispatch source inspected; a narrow _proc_member subclass
guard is tested through the stream parser, not assumed from older frombuf hooks.
No generic extraction/download service or repository implementation introduced.

Intended red is an empty parser result failing the known synthetic ELF member
hash. Guard self-checks pass for valid data, missing/duplicates, traversal, links/
special metadata, count/size/deadline/decoded bounds, gzip CRC, wrong compressed
digest/size, fixed URLs and no redirect. Collection/real comparison and final
document/secret/protected-file gates pending. No signature/build proof or active
runtime authority follows from a future byte match; all native/G2 fences remain.

**Archive/member result:** exactly two approved GETs complete with no redirects/
retries,98,387,693 compressed bytes total. Both full SHA256 values equal the G0
records before parsing. All five selected regular ELF members equal the recorded
2026-10-29 peer-directory hashes (dockerd/containerd/shim/runc/rootlesskit).
Docker traverses9 entries/235,673,600 decoded bytes; extras4/23,992,320, within
bounds and with gzip completion/CRC checked. Original runtime files not reread.

This upgrades metadata-only evidence to current publisher HTTPS-byte/archive/
recorded-member continuity, not signing, original transport history, source-build
reproducibility or live runtime selection. Research24 records exact digests, bounds,
test-first evidence and remaining joins; prior negative metadata findings remain
historical, not silently rewritten. No filesystem member extraction/install/
execution, process/daemon/worker/mount/container effects, Go or provider/SDK use.
Private archives stay0600 evidence, never repository/commit artifacts. Final scoped
checks pass: four document/11 private-text secret scans,39 local links/anchors,
governance/protected-file/review hashes, red/source/result/snapshot identities,
independent compressed-archive rehash, private modes and whitespace. Binary archives
are not secret-scanned/release-qualified. Changes remain uncommitted and G2 open.

**Approved bounded daemon→containerd association — 2026-10-30:** archive report
committed as `be19fc2`. Owner separately selected “Check containerd” for one
zero-HTTP reanchor and bounded daemon thread/direct-child identity metadata,
maximum64 task directories/16 direct-child IDs. Same-owner/parent/containerd comm
is only a filter; retained executable bytes must match verified archive size/SHA
before a candidate runtime pidfd is opened, then relation/starttime/exe/ns/liveness
are rechecked. Skip other children; no raw arguments/environment/memory, worker
handles, shim/runc inspection, signals/config/lifecycle or process-tree recursion.

New private key `daemon-containerd-association-ncyh2vum` retains member-result
snapshot/hash, copied reviewed peer helpers, intended identity-parser red and
self-checks. Guards cover strict PID tokens, task/child/symlink/deadline bounds,
proc comm/PPID/starttime, owner/parent/role filtering and existing hash/pidfd logic.
No Go or downloaded code executes. Lookup/rechecks are non-atomic and cannot
prove daemon-handler/client selection, absence of PID ABA, full runtime chain or
worker identity; no cleanup/reuse/G2 authority. Live result and final gates pending;
new evidence/report/governance changes remain uncommitted.

**Association attempt blocked:** one zero-HTTP collector run exits2 at
bounded-daemon-children/daemon-thread-bound. After64 validated task entries, the
next entry triggers refusal before any thread-directory/children-file reads.
No child proc/containerd candidate/executable/pidfd/namespace inspection occurred;
no exact thread count or external-runtime inference made. Preliminary daemon
guards were reached, but final identity revalidation/association did not complete.
Do not turn this required failed check into a pass, silently raise the bound or
use the partial thread list. Research25 retains method/result and next owner
choice: explicitly approve a finite larger bound (e.g.256) and one read-only retry,
still16 child IDs/all exclusions, or pause. No new allowance inferred from failure.
Native observer/G2/actions/fences unchanged. Final scoped checks pass: four
document/12 private-text secret scans,39 local links/anchors, governance/protected
sources/review hash, source/red/result/input identities, private modes and whitespace.
Live exit2 remains failed/blocked. Notes uncommitted; full task diff reviewed.

**Explicit256-thread retry — 2026-10-30:** owner “commit and continue(Approved)”
commits preserved64-bound result as `5cce786` and approves exactly one read-only
retry with256 daemon task entries, unchanged16 child IDs/all exclusions. Copy
collector/inputs to private key `daemon-containerd-retry-sim5tg2d`; never edit the
original64-bound evidence. New65-entry synthetic acceptance fails against copied
old guard first; then exact256 acceptance/257 refusal and all prior self-checks
pass. AST comparison confirms only one non-test change:64→256 task-count guard;
helpers, expected members and all role/identity/owner/parent/hash/ns/pidfd checks
unchanged. Syntax and scoped source/input secret preflight pass before live retry.
No further bound increase/retry or worker/shim/runc/config/args/env/lifecycle work
authorized. Live result/final gates pending; new notes remain uncommitted.

**256 retry outcome:** the single approved zero-HTTP retry exits2, again
bounded-daemon-children/daemon-thread-bound. After256 validated task entries,
the next entry is rejected before any individual task-directory/children-file
access. No exact task total/child IDs or containerd candidate/exe/pidfd/ns read;
final revalidation not reached. No signals, recursive process walk or worker/
shim/runc inspection. Research26 records source delta, tests and blocked result.
Both64 and256 failures remain intact, not waived by successful synthetic tests.
Pause; no additional retry/bound expansion or locator workaround authorized.
Next owner must explicitly select another bounded discovery plan/limited check.
Final scoped checks pass: four document/12 private-text secret scans,40 local
links/anchors, governance/protected sources/review hash, source/red/result/input/
original64 identities, limit-only AST delta, private modes and whitespace. Live
exit2 remains failed/blocked; new notes uncommitted, native/G2/fences unchanged.

**Single-locator plan continuation — 2026-10-30:** owner “commit and continue”
commits the256-bound refusal as `14fa21c`. Continue source-only: identify a pinned
managed-containerd PID-file derivation/writer and safe future single-locator
contract instead of more/larger task walks. Research-skill delegate writes only
research27; parent owns independent review/governance. No actual locator/PID-file,
proc/daemon/runtime read, retry or new inspection allowance. Both live failures
remain preserved under new private key `containerd-locator-plan-u0607joa` with
input hashes and unchanged protected sources/review identity.

Source defaults, PID files, ownership and names are locator evidence only, not
runtime selection, fresh process identity, client binding or cleanup authority.
Any future read needs explicit owner approval of exact path/view and unchanged
role/UID/PPID/starttime/verified-byte/ns/liveness guards. Do not infer actual
exec-root/flags/environment, read raw config/args or try multiple guessed paths.
Pinned-source plan/independent review/final gates pending; new notes uncommitted,
native observer/G2/action/reset fences unchanged.

**Locator source result:** at pinned Moby0367cbeb…, only the managed supervisor
branch derives `Join(ExecRoot,"containerd","containerd.pid")`. Dockerd publishes
cmd.Process.Pid after Start via non-atomic0644 Write before health readiness;
startup can reuse a live number without rewriting. Embedded/external/override
branches can invalidate that locator premise. RootlessKit defaults depend on
actual XDG_RUNTIME_DIR, not UID/socket-derived synthesis; runtime versus persistent
state roots and dockerd --pidfile are separate. No actual branch/path/view was
read. Process/file/owner consistency alone cannot prove client selection or writer.

Research27 proposes strict no-symlink/ownership/write-authority/size/content/file-
identity bounds, then one guarded runtime candidate with existing parent/UID/
starttime/verified-byte/ns/liveness checks. Stale/reparented/reused PID or ambiguity
blocks, never authorizes fallback or relaxed PPID. Exact trusted view+absolute path
and separate bounded-read approval remain owner inputs; no locator read performed.

Collection exceptions remain explicit: researcher reports22 attempts versus the
approximate16-request budget, and initial fetches lack certified streaming caps.
Parent preserves original return/hash, independently fetches11 exact-commit files
under a tested256KiB+1 identity-encoding/no-redirect reader, and corroborates the
critical writer/path/default/override/recovery claims. No fetched source execution,
runtime/proc/PID-file, Go or worker access. Parent source/response/hash evidence
retained under `containerd-locator-plan-u0607joa`. Final scoped checks exit0:
four document/24 private-text pinned secret scans,42 local links/anchors, seven
sections/unique ADRs/canonical casing, protected input/review hashes, original
return/source/command/result identities, unchanged64/256 failures, private modes,
offline reader self-test and whitespace. Full diff reviewed; final document hashes
retained privately. Collection exceptions remain recorded, not waived.
New plan/contract/governance notes uncommitted; no native/G2 authority or retry.

**Approved self-discovered locator attempt — 2026-10-30:** following plan commit
`b15b72b`, owner asks whether discovery can be autonomous and answers “start” to
explicit scope: narrow read-only effective exec-root/filesystem-view discovery,
then one bounded PID-file read and existing guarded candidate identity check.
Owner need not supply the path; it must instead be established from bounded
anchored launch/configuration metadata. Raw argv/environment/config remain only
in collector memory; persist no secrets/raw values. Stop on ambiguity, denied
access or changing evidence; no broad scan, workers, runtime changes or retries.
Update active seven-section scope before collector work. Preserve both failed
thread attempts and source-plan exceptions; native observer/G2/fences unchanged.

**Discovery preflight/tooling:** use the existing anchored daemon/root capability
check before reading launch metadata or building a configuration reader. A root-
view permission refusal ends discovery, with no alternative filesystem view or
permission workaround. Offline root-open success/denial assertions first fail on
the inert implementation, then pass with prior helper tests. Temporary pinned
Gitleaks8.30.1 was absent: restored the same previously recorded release/checksum
bytes outside Loom, verified both known SHA256 values and extracted executable
member bytes. No project dependency/install/configuration change; preflight scan
must pass before the single live view-access check.

**View access and locator contract:** approved view preflight exits0 with anchored
daemon-root access available, no launch metadata or PID-file read. Private key
`containerd-locator-discovery-p63hoi94` preserves red/green/source/result evidence.
Six bounded exact-revision/source-index requests confirm RootlessKit detection,
honorXDG and daemon-config defaults against pinned Moby, not current main. Reuse
the previously retained path/writer sources. New launch-parser intended red and
offline checks pass before any live launch metadata. Unknown flags/duplicates,
relative/symlink paths, unsafe ownership/modes/ACLs, missing configuration or any
read/identity ambiguity stop; no guessed config or locator fallback. Filtered
current launch/config snapshots can derive a candidate path but cannot prove
startup configuration history or daemon client selection. Report that distinction
even on a matching candidate; retain all original PID/file ABA limits and fences.

**Approved discovery result:** view preflight exits0; one subsequent discovery
command exits2, stage daemon-configuration/reason ENOENT. Anchored daemon-root
access and RootlessKit-derived default inputs are observed; no explicit exec-root
flag. Resolving the derived configuration path fails; exact missing component is
not retained. No PID-file/candidate read or final full identity revalidation.
Current absence cannot prove startup absence or effective exec-root, and says
nothing about containerd presence. Do not relax missing-config refusal, try other
paths, retry, or infer runtime authority. Both commands use one socket connection
each and zero daemon HTTP requests; no task scan/workers/lifecycle/Go/provider.
Research28 records source/tests/outcomes. Next separate owner decision may approve
a default-derived candidate with explicit configuration-history uncertainty or
supply stronger layout evidence. Final scoped checks exit0: four document/30
private-text pinned secret scans,43 local links/anchors, governance/protected
input/review hashes, source/red/command/result identities, unchanged prior failures
and identity/executable guards, private modes, offline self-tests and whitespace.
Full diff reviewed and final document hashes retained privately; discovery exit2
remains blocked. Notes uncommitted; no new inspection/retry/G2 authority.

**Approved default-derived candidate — 2026-10-30:** owner “commit and continue”
commits preserved discovery refusal as `f9d13b4` and selects the next option from
research28: one default-derived candidate diagnostic with explicit startup-config
uncertainty. Reanchor/reparse actual launch inputs; permit only currently missing
non-explicit default config with RootlessKit defaults and no explicit exec-root.
Retain missing-component/parent capability and recheck absence before success;
appearance, changed directory, unsafe authority, explicit config, permissions or
symlinks still block. No alternate locator or further retry; all candidate PPID/
owner/role/ELF/pidfd/ns/liveness checks unchanged. Missing current config does not
prove effective startup configuration or client selection even on a match.
Seven-section scope updated before reader changes. New evidence/report uncommitted;
no provider/workers/runtime changes, push/publication, G2 or reuse/reset authority.

**Default-derived preflight:** new private key `containerd-default-locator-1sxgbikd`
copies immutable prior sources/inputs. Intended missing-component acceptance fails
with ENOENT before implementation, then passes with intermediate/leaf absence,
appearance, changed/unsafe parent, explicit-config/default eligibility and symlink
refusal cases plus prior full offline tests. AST confirms the collector changes
only its default-config conditional; reader changes only missing-path sentinel/
recheck/eligibility/tests. All other proc/role/parent/ELF/pidfd/ns guards and limits
unchanged. Isolated compile and pinned secret preflight pass before live attempt.

**Default-derived live refusal / offline diagnosis:** one live command exits2 at
single-locator-file, reason metadata-shape, with locatorRead=false. Missing default
config and startup-history uncertainty are explicit. Preserve executed sources and
result; no retry. A synthetic injected reader Blocked("filesystem-authority") at
the actual collector catch boundary reproduces metadata-shape offline (exit1,
intended assertion), with socket/open mocked and never called. Investigate shared
exception identity before any future diagnostic. The original live structured
reason was not retained and cannot be recovered from this reproduction; do not
claim it was filesystem-authority or weaken any trust check on that hypothesis.

**Classification cause and offline correction:** repeated real-catch-boundary
synthetic regression confirms distinct Blocked class identities from two independent
runpy helper loads. Reader failures are caught as ValueError but mislabeled;
fail-closed behavior remains. Preserve executed check.py and its hashes. New
offline-check.py shares the reader's helper namespace (only AST initialization
delta), passes reader/helper refusal and generic/errno redaction regression plus
all full offline tests. No live run of corrected copy; actual original refusal
cause remains unknown, not reconstructed from the synthetic error. Research29
records consumed one-attempt allowance, no PID-content/candidate access, retained
configuration-history uncertainty and all unchanged authority fences. Final scoped
checks exit0: four document/22 private-text pinned secret scans,43 local links/
anchors, governance/protected input/review identities, original evidence and
source/red/command/result/correction hashes, private modes, offline compile/
regression and whitespace. Full diff reviewed; final document hashes retained
privately. Original live exit2 remains blocked; no exact refusal cause recovered.
New notes remain uncommitted, no automatic retry or authority advancement.

**Approved prior-art research — 2026-10-30:** owner asks how the PID association
problem is handled elsewhere and names OMP and OpenCode. Research-only scope added
to all seven active sections before work. OMP identified as `can1357/oh-my-pi`
(Pi-derived); OpenCode is the session harness. Record exact commits; cite upstream
source, not prose. No runtime/locator/proc access, no implementation, dependency,
provider, installation or lifecycle authority; no new locator attempt is implied
by findings. Parent owns the single report and governance; delegates may only read
bounded public source. Prior refusals stay immutable; G2/fences unchanged.

**Prior-art finding and proposal — 2026-10-30:** four files re-fetched and verified
by the parent at the pinned commits; every load-bearing claim in the report traces to
them or is labelled delegate-read/unverified. Finding: OpenCode and OMP both keep
spawn-time handles in memory, persist no child PID, and do not re-identify or adopt
processes after their own death; OpenCode's PTY daemon uses a registration file plus
a `ping`/`pong` self-report (no peer credentials), OMP's pidfd+start-time covers only
its native shell path. Neither validates Loom's attach-to-foreign-runtime case;
systemd v262 calls PID files legacy and anchors identity in the cgroup. Proposal,
not an approved design: prefer Loom-as-supervisor; otherwise require `SO_PEERCRED`
or cgroup association with a retained pidfd; anchor containment in a group with a
self-pgid guard; do not persist PIDs for adoption. No locator attempt, code,
dependency or lifecycle change follows from this entry; G2 remains open.

**Approved association-plan start — 2026-10-30:** owner “Start” approves the
immediately proposed source-only course, not a live diagnostic. Correct research30:
spawn handles/pidfds do not contain descendants; peer credentials and shared
cgroup membership do not establish dockerd's selected containerd client. Trace
the pinned Moby endpoint assignment/client/dialer and state missing joins before
proposing one future bounded diagnostic. No Docker supervision redesign, live
runtime/proc/socket/PID-file/cgroup/worker read, implementation or new attempt.
Seven active sections updated first; preserve starting uncommitted docs and prior
refusals. Parent owns report31 and final gates; G2 and all authority fences remain.

**Prior-art correction (supersedes broad findings above):** OpenCode's persistent
PTY registration does contain a PID and its explicit handoff is cross-instance
adoption. OMP ptree's cancellation calls native Process.fromPid, so absence of
pidfds from the JS source does not prove absence on that path. Neither inspected
code nor unread mux/daemon paths supports project-wide “never attaches/persists”
claims. A spawn-bound handle tracks one process, not descendants; cgroup membership
is not atomic original identity; same-UID peer credentials cannot exclude a
same-UID impostor or identify dockerd's downstream client. Moby sd_notify support
was not researched and is no longer claimed absent. Report30 and contract corrected;
retain the original task-start hashes/diff. Runtime selection/ownership unchanged.

**Association-plan result — 2026-10-30:** pinned Moby exposes configured containerd
address/namespaces via SystemInfo; API router retains Containerd at1.56 (introduced
1.46). Parent independently checks address copy, API filtering, client construction,
embedded dialer override and ordinary Unix transport against exact source bytes.
Embedded can keep the address while using an in-memory pipe; field presence or
warning absence cannot select the actual branch. No supported read-only active-peer
binding interface established in inspected source. Report31 proposes one separately
approved bounded metadata GET only, discloses full response sensitivity and gives
preconditions/limits/refusals and future offline regression matrix. No collector,
live API/proc/PID-file/socket/cgroup/worker reads or lifecycle follow. Association
remains blocked; future active-transport evidence needs its own scope, not a new
probe connection substituted as proof. Prior refusals/G2/authority fences unchanged.

**Association-plan verification:** five changed-document/12 private-text pinned
Gitleaks8.30.1 scans,51 local links/anchors, seven active sections/28 unique ADRs/
canonical casing, protected review and research25–29/probe identities, source
hashes/bounds/private modes and whitespace all pass. Full diff reviewed; final
document hashes retained privately. Public lookup404/422 and unavailable local
manuals recorded explicitly. Collector/app/native/typecheck/coverage/dependency
gates N/A/not run for documentation; no live success or approval inferred. Notes
remain uncommitted; no push, publication, G2 closure or runtime ownership change.

**Approved API metadata slice — 2026-10-30:** owner “commit and start” commits the
verified prior-art/association plan as `1fdbf67`, then selects report31's one fixed
`/v1.56/info` request on the same controller-view Docker endpoint used in report29.
This includes bounded transient full-response receipt, never raw persistence. No
ambient context/env/cache discovery or containerd connection. Seven active sections
updated first; reanchor only endpoint/controller and its one peer daemon with
existing proc/pidfd/ns/expected-ELF checks, before GET and after response. Reuse
reader's shared helper namespace to avoid prior duplicate exception-class bug.
Offline parser/collector tests before one15-second internal/25-second outer command;
16KiB HTTP metadata/256KiB body, strict JSON/framing and allowlist limits. Any new
blocker stops, no retry. Metadata success grants no branch/client/handler identity,
native/G2 or lifecycle/reuse/reset/completion authority. No worker/config/env/argv/
PID-file/runtime reads, implementation in Loom app, dependency or provider changes.

**API collector preflight strategy:** private0700 key `containerd-api-info-tko7v15g`
copies corrected offline anchor namespace/reader/helpers and verified member input;
does not invoke their historical collect() functions. New collector reuses pure
identity/namespace/hash/trusted-directory operations. HTTP status/headers use the
installed Python3.15.2 standard library with a16KiB aggregate line/framing wrapper;
body policy accepts only exact bounded Content-Length or strict chunked framing,
rejecting extensions/trailers/close-delimited/compressed/ambiguous responses. Declared
oversized lengths/chunks refuse before payload allocation, no raw spill/overread.
This stricter collector compatibility limit may block a valid server; no fallback
or relaxation follows. Synthetic valid-response test first fails at unimplemented
parser; then parser/JSON/control/size/framing/classification and one-connect/GET
mocked collector regressions pass, including no raw output or authority promotion.
Installed stdlib behavior was inspected offline; no dependency change or download.

**API metadata outcome:** exactly one `python3 -I -B <evidence>/check.py` exits0,
one connection/one GET `/v1.56/info`. Address classified Unix path, containers/plugins
namespace strings validated, daemon/endpoint/proc/pidfd/ns/expected ELF guards
rechecked. Raw body/endpoint/namespace strings never persisted or exposed. Result
is configured-containerd-metadata-only; branch/actual downstream client/handler/
runtime-chain/native authority flags remain false. No launch/env/config/PID-file/
runtime/worker reads, second connection or retry. Report32/current contract record
successful metadata only, preserved prior refusals, and open active-transport
correlation blocker. Private evidence retains source/input/test/command/result
hashes and safe booleans/codes. Final scoped gates pending; new notes uncommitted,
no provider/lifecycle/publication/G2/reuse/reset/completion authority.

**API scope clarification:** “no runtime read” refers to direct collector access;
the approved broad SystemInfo request can itself trigger daemon-internal read-only
information queries (source includes image/plugin information). Client timeout is
not evidence that those internal operations ended. No operation-free, quiescence
or lifecycle guarantee is inferred from this metadata GET.

**API final verification:** four document/17 private-text verified Gitleaks8.30.1
scans,46 local links/anchors, seven active sections/28 unique ADRs/canonical casing,
protected research25–31/probe/review bytes, copied source/input/intended red/test/
command/result hashes, private modes, isolated compile/full offline regression and
whitespace all pass. Full diff reviewed; final document hashes retained privately.
No live rerun; metadata exit0 is not downstream association or G2 proof. App/native/
typecheck/coverage/dependency gates N/A by scope. New notes uncommitted; no push,
publication, lifecycle, reuse/reset or completion authority.

**Approved transport-peer feasibility review — 2026-10-31:** after report32 commit
`e9cfd67`, owner “yes” selects source-only investigation for a supported active
dockerd→runtime correlation interface or explicit blocker. Update seven active
sections first; research-skill delegate returns evidence privately, parent owns
report33/governance and independently checks critical source claims. Retain pinned
Moby/vendored sources, selected runtime and all prior evidence. Earlier temporary
sources unavailable: bounded relevant public HTTPS reads only, no redirects or
upstream execution/build/install. No live requests/process/FD/socket inspection,
new collector, ptrace/eBPF, supervision redesign or lifecycle. Metadata allowance
remains consumed; G2/containment/reuse/reset/completion authority unchanged.

**Feasibility tooling restoration:** prior temporary source and Gitleaks copies
are absent. Restore only the previously pinned Gitleaks8.30.1 scanner under new
`/tmp/opencode/loom-gitleaks-8.30.1`, not a Loom dependency/install. Archive SHA256
`551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb` and checksums
`061476c21adaf5441516f96f185c1a4706a83cd6329b9b38762271b3d4a52fae` verified before
execution. GitHub release redirects explicitly restricted to HTTPS github.com and
release-assets.githubusercontent.com; signed redirect URLs not retained. This
security-gate download is separate from bounded source reads; no runtime binaries
downloaded/executed or upstream source built. Existing evidence remains untouched.

**Transport-peer feasibility result — 2026-10-31:** source review establishes a
richer containerd introspection response (UUID/PID/PID-namespace inode); the public
Client.Server helper preserves UUID only. No supported external Docker bridge to
that RPC through its owned downstream client was established. Standard Channelz
service/admin packages are absent from M's vendor manifest; internal collection
is not external registration. Its transport addresses alone are not authenticated
process identity or interval continuity. Inspected system/debug/metrics/embedded
registrations supply no sufficient witness; scope is bounded, not global absence
or impossibility. Six critical delegate files independently re-fetched and matched;
tag-only upstream service explanation is not a compiled/vendored endpoint claim.
Report33 records explicit blocker and next owner choice of separately scoped
upstream observation contract or architecture design review, neither selected now.
No live request/inspection, new probe, implementation, redesign or runtime change;
all prior refusals/metadata-only success and G2/authority fences remain unchanged.

**Feasibility verification/disposition:** isolated private validation exits0 for
four document/53 private-text pinned Gitleaks scans,46 local links/anchors, seven
active sections/28 unique ADRs/canonical casing, protected reports/probe/review,
source bounds/hashes/independent matches, private modes and whitespace. Initial
scanner exit1 finds two generic-api-key matches in starting.json: exact unchanged
research-document SHA256 values, not credentials. Retain redacted report and
disposition; exact secret-value allowlist used only on that manifest with default
rules extended, no exclusions for other files. Scanner report created0644 and
corrected0600 before mode gate; no secret finding or original evidence removed.
Full diff reviewed; final document hashes retained privately after recheck.
Application/native/typecheck/tests/coverage/dependency checks N/A by source-only
scope. No live retry, implementation, push/publication, G2 advancement or human
sign-off; notes remain uncommitted.

## [ADR-029] - 2026-10-31 (Runtime ownership and recovery design)

**Title:** Prefer a platform-owned runtime lifetime over a second Loom supervisor.

**Status:** Proposed. Owner approved design review only after `08cdccb`; no
ownership change, service creation, implementation or provisioning approval.

**Context & Problem Statement:** Report33 establishes no supported exposed
dockerd-owned client→transport→process join in the inspected sources. Repeating
configuration/PID discovery cannot supply that evidence. Existing inventory binds
endpoint/full container ID but not a runtime lifetime; recovery must not silently
attach old rows to a replacement backend.

**Options Evaluated:** Keep the current externally selected backend and remain
blocked; use operator-provisioned platform management for a dedicated, explicit
rootless Docker topology; or make Loom directly supervise runtime processes.
Compare identity, transport, crash recovery, storage and lifecycle ownership before
choosing an implementation. No alternative is claimed to solve containment merely
by retaining a process handle or sharing a service cgroup.

**Decision & Rationale:** Investigate/recommend the platform-managed design first
to avoid adding another host process supervisor; recommendation and preconditions
belong in report34. Platform capability/topology/transport sufficiency must be
proved in a separately approved slice. Keep current architecture operative and
native admission blocked; no observer prerequisite is waived by this proposal.

**Consequences & Tech Debt:** Parent owns report34 and independently checked
research evidence. Owner must explicitly disposition the proposed design and any
future provisioning/migration/physical qualification. Performance/capacity benefit
not measured. Preserve current endpoint/data/images/history and prior refusals;
no automatic restart, new execution, deletion, budget draw or phase authority.

**Design review findings:** current DomainRecord/config hash binds endpoint but
not runtime lifetime; existing stop-only recovery is identity/config-checked and
deliberately records unknown, not quiescence. Report34 proposes keeping platform
lifecycle separate from Loom admission/cleanup, extending the existing preflight
responsibility rather than adding a generic supervisor module. A manager invocation,
child handle or service cgroup cannot replace actual transport/worker identity.
By-construction association is only a hypothesis until effective topology, sole
receiver authority, namespaces and all reconnect/restart invalidations are proved.
Durable references cannot serialize live handles. Old rows may not be backfilled
or rebound to replacement runtimes; lifecycle repair and cross-generation cleanup
need separate authority. Future unit/integration/physical matrices and all affected
callers/fixtures/exports are listed; none executed here. Recommendation remains
Proposed, not acceptance of topology, authority or an implementation package.

**Design source and verification:** seven pinned Moby source files/one listing
returned by delegate; all seven source bodies independently re-fetched/matched.
Rootless wrapper, template restart/delegation/kill settings, mode precedence,
managed-containerd reuse/replacement and shutdown/restore branches substantiate
separate lifetime/authority obligations. Installed manager/version/unit/capabilities
and RootlessKit forwarding remain unqualified, not assumed from templates.
`python3 -I -B <evidence>/validate.py` exits0: four document/24 private-text verified
Gitleaks8.30.1/default-rule scans without exclusions;58 local links/anchors/seven
code-line citations; seven sections/29 unique ADRs/canonical casing/Proposed status;
protected code/tests/fixtures/config/lock/roadmap/reports/probe/review hashes;
source bounds/manifests/independent matches, private modes and whitespace. Full diff
reviewed; final document hash manifest retained and separately scanned after recheck.
Application/native/typecheck/tests/coverage/dependency gates N/A (design only).
No runtime or data effects, implementation, push/publication, G2 advancement or
independent human sign-off. Owner disposition remains pending; notes uncommitted.

**Source-only feasibility continuation — 2026-10-31:** after design commit
`40a28c4`, owner “continue” selects report34's next source-only feasibility work.
ADR-029 remains Proposed; this is not adoption of platform ownership, embedded or
external mode. Update seven active sections; trace manager/rootless child identity
and topology transport claims against pinned source/reference documents. Delegate
returns evidence only; parent owns report35 and independent verification. No live
request/manager/proc/FD/socket inspection, feature activation, provisioning,
implementation, lifecycle, migration or runtime/authority change. Preserve all
prior evidence and G2/reuse/reset/completion fences.

**Owned-topology feasibility findings:** [Report35](research/pi/35-p2-owned-topology-feasibility.md)
finds pinned Moby's experimental embedded mode can, **if selected and proved
applicable**, remove the primary dockerd→separate-containerd process join: the
embedded object's bound `Dial` is installed as the client dialer and returns
`net.Pipe` connections queued on that object's listener. This is source-level
candidate evidence only, not current-runtime/build proof, activation or a contract
amendment; external Unix/ttrpc, shims, workers and cgroup/containment joins remain.
RootlessKit evidence shows `childPID` is the child supervisor, not inner dockerd;
activation rewrites `LISTEN_PID`/`LISTEN_PIDFDID`, not `MAINPID`; reviewed wrapper/
RootlessKit paths contain no inner-PID notification forwarding. Dockerd's own
emitter and installed manager behavior remain unknown. Manager/invocation/child/
readiness metadata stays a unit/launch anchor, never transport or worker proof.
Owner decision remains: assess the embedded candidate source-only, reject it and
retain the explicit external/managed association blocker, or commission an upstream
identity interface. No mode/ownership selection follows from this continuation.

**Owned-topology source and verification:** [Report35](research/pi/35-p2-owned-topology-feasibility.md)
records the pinned source chain: embedded startup installs its bound `Dial`, client
construction appends it as the gRPC context dialer, and the in-memory listener
accepts `net.Pipe` ends; the Linux libcontainerd wrapper passes the same client to
container creation. The claim is limited to that inspected primary path and remains
unproved on the selected build/host. RootlessKit ten bodies/126,863 bytes; five
critical files independently re-fetched/matched. `child_pid`/API `childPID` is the
child supervisor, not inner dockerd; activation rewrites listener PID/PIDFDID, not
MAINPID; wrapper/RootlessKit review shows no inner-PID notification forwarding.
Dockerd emitter/installed manager remain unknown, not disproved. `python3 -I -B
<evidence>/validate.py` exits0: four document/38 private-text verified Gitleaks8.30.1/
default-rule scans without exclusions;50 local links/anchors; seven sections/29 unique
ADRs/canonical casing/Proposed status; protected code/tests/fixtures/config/lock/
roadmap/reports/probe/review hashes; source bounds/manifests/independent/semantic
checks, private modes and whitespace. Full diff reviewed; final document hash manifest
retained and separately scanned after recheck. Application/native/typecheck/tests/
coverage/dependency gates N/A (source only). No runtime/data effects, feature
activation, implementation, push/publication, G2 advancement or human sign-off.
Owner disposition remains pending; notes uncommitted.

**Approved embedded-candidate assessment — 2026-11-04:** owner “Start with the
recommended approach” after `a612c20` approves source-only evaluation of the
experimental embedded mode, not adoption/activation or an observer-contract change.
Assess pinned build inclusion/rootless compatibility/test scope and recovery;
delegate returns private evidence, parent independently checks load-bearing claims
and writes report36/governance. Seven active sections updated before research.
No executable/runtime/manager/API/proc/FD/socket inspection, build/install/source
execution, lifecycle, provisioning, workspace/storage migration or spending.
Current backend/history/evidence and all worker/cgroup/authority gates unchanged;
ADR-029 remains Proposed. No commit/push/publication or G2 advancement authorized.

**Embedded assessment findings — 2026-11-04:** report36 is a conditional candidate,
not activation-ready. Inspected bake/build defaults allow embedded inclusion unless
overridden/excluded, but selected/release flags remain unproved. Parent reads four
embedded test bodies; graph test skips some startup failures and no read test proves
rootless end-to-end task/snapshot/events/resource/recovery. Delegate's bounded note
lacked these test bodies; parent filled that source gap, not a qualification gap.
Embedding removes one interprocess join conditionally, not the need for a trusted
effective-mode/client/server validity witness or independent worker/cgroup proof.
One failed server loop only logs in the wrapper; shutdown leaves shims untouched,
plugin closes/waits do not attest quiescence. State setup includes default runtime
state as well as selected directories; no future existing-storage reuse is implied.
Next bounded proposal is a trusted owned-launch/mode/health evidence contract;
it may conclude an upstream observation interface is needed. No automatic physical
experiment, contract adoption or native observer implementation follows.

**Evidence/tooling limits:** parent17 pinned source bodies, delegate11 retained
bodies/148,794 bytes, four load-bearing source exact matches independently checked.
Delegate's rejected recursive listing read262145 bytes including one overflow
sentinel byte above budget; not retained/used. Preserve deviation, do not report
perfect bounds compliance. Prior temporary sources/scanner unavailable; known
Gitleaks8.30.1 archive/checksums hash-verified/restored privately with bounded
GitHub release-assets redirect, signed URLs withheld. No dependency installation or
upstream runtime source execution. Documentation/security gates pending; current
backend/data/history/authority unchanged, no build/activation/lifecycle/inspection/
spend/commit/push/publication/G2 effects. ADR-029 remains Proposed.

**Embedded assessment verification — 2026-11-04:** [Report36](research/pi/36-p2-embedded-candidate-assessment.md)
records source-level suitability, recovery limits and an inactive draft evidence
alternative. `python3 -I -B /tmp/opencode/loom-embedded-assessment/validate.py` exits0:
four document/42 private-text Gitleaks8.30.1 scans;55 local links/anchors/24 upstream
source citation ranges;152 protected tracked hashes; seven sections/29 unique ADRs/
canonical casing/Proposed status; retained source bounds/hashes, four independent
delegate matches/four test bodies checked, private modes and whitespace. Initial
secret scan exit1 is six known protected-file SHA256 false positives in starting
manifest; hashes verified against actual bytes, exact values allowlisted only for
that manifest with default rules otherwise, redacted findings retained. No blanket
exclusion. Rejected one-byte source overflow remains recorded, not retroactively
qualified by gates. Full diff reviewed; final document hashes separately scanned/
retained. Application/native/lint/typecheck/tests/coverage/dependency gates N/A for
source-only documents. No physical or release qualification; notes uncommitted.

**Approved evidence-contract continuation — 2026-11-04:** owner “commit and
continue” commits report36 as `ff57e61`, then selects the proposed trusted owned-
launch/mode/health evidence contract. Draft report37, not runtime/contract adoption
or implementation. Update all seven active sections before research; delegate
returns narrowly scoped pinned config/reload/client-lifetime facts, parent checks
critical sources and owns report/governance. Existing backend/schema/profile/
worker/cgroup/unknown-outcome requirements unchanged. No live/artifact inspection,
provider/spend/build/install/source execution, physical experiment, lifecycle,
commit/push/publication or G2 advancement follows. ADR-029 remains Proposed.

**Evidence-contract design findings — 2026-11-04:** draft report37 locates the
future interface in existing backend/transport module; current `dockerJson` and
attach address endpoints independently and backend preflight returns image ID, not
a retained runtime capability. Therefore actual request connections need binding,
not only one successful probe. No new supervisor/generic registry/schema introduced.
Build/launch/handler/construction validity, sampled availability and effect outcome
are distinct: service failure need not mean a different identity, but closes new
dispatch and cannot prove a possibly dispatched effect absent. Precheck is not an
atomic remote guard, abort is not rollback, health success not a future lease.
Preserve immutable new-domain reference requirement/no legacy backfill, independently
authorized identity-qualified stop-only recovery and all worker/cgroup/writer gates.
No evidence acquisition method assumed; contract remains inactive until sources
and owner approve one. Source addendum/documentary checks pending.

**Reload evidence — 2026-11-04:** report37 records that inspected daemon reload
can replace feature maps while retaining startup-selected primary client/dialer/
address binding; not literal object immutability or global mutation proof. Current
feature values/log/reload notification cannot attest the actual startup branch;
false/absent startup feature may still embed after missing executable fallback.
Reload can alter runtime/default/namespace/live-restore/timeout assumptions without
changing primary transport; close affected admission on unknown/material drift.
Separate identity validity from availability and uncertain effects. Delegate16
reused/four new pinned sources; parent verifies20 hashes and independently matches
the four new bodies. No new exposed observation mechanism established. Next owner
choice: concrete supported acquisition design under owned platform launch for
startup/construction plus actual-request identity, or an upstream observation
contract. No generic metadata retry/provisioning/code/native experiment follows.

**Evidence-contract verification — 2026-11-04:** [Report37](research/pi/37-p2-owned-runtime-evidence-contract.md)
is an inactive draft, not an acquired capability or native observer change.
`python3 -I -B /tmp/opencode/loom-evidence-contract/validate.py` exits0: four
document/16 private-text verified Gitleaks8.30.1 scans;61 local links/anchors/six
repository code-line/eight upstream source citation ranges;153 protected tracked
hashes,20 source hashes/four independent matches; seven sections/29 unique ADRs/
Proposed status/canonical casing, private modes and whitespace. Starting manifest
only uses the same six exact verified SHA256 false-positive exceptions; default
rules everywhere else, no blanket exclusion. Full diff reviewed; final document
hashes separately scanned/retained. App lint/typecheck/tests/coverage/dependency/
native gates N/A (design only), no executed qualification. No live effects,
implementation, further commit/push/publication or G2/reuse/reset/phase authority.
Notes uncommitted; acquisition mechanism/owner decision remain open.

**Approved acquisition-design continuation — 2026-11-04:** owner “commit and
continue” commits report37 as `3eab2ec`, continues the owned-platform acquisition
design first, not upstream modification. Evaluate supported launch records and
actual-operation connection identity under current trust assumptions; return a
concrete construction or scoped blocker, not more native execution. Seven active
sections updated first. Delegate manager-reference evidence/parent Moby-listener
trace and independent verification; parent report38/governance ownership. No
live/artifact/process/manager/FD/socket inspection, collector/proxy/connection,
implementation, build/install/source execution, provisioning, lifecycle/spend or
phase authority. ADR-029 remains Proposed; no follow-on commit/push/publication.

**Acquisition-design findings — 2026-11-04:** report38 sketches conditional owned
dedicated launch with ordinary dockerd-created listener and same-owned-operation
connection checks before send; it is not current-runtime acquisition or a selected
implementation. Moby's socket/bind/listen/HTTP Serve branch differs from activation
FD acquisition; ordinary construction/no-handoff/namespace/handler applicability
must be proved rather than promoting peer credentials into stronger attestation.
Systemd reference-only v258 commit `781d9d0789379d1ea1f2ecefb804d41e9c8b6c38`
offers manager launch/status corroboration, not executed inner configuration/binary/
FD ownership or atomic join. Exact Unit InvocationID/lifecycle remains unverified.
Delegate8 bodies/189,728 bytes, no raw retained; parent independently matches five
critical ref/source bodies. Actual output directory `loom-acquisition-delegate0700`
has literal suffix, mode0700/files0600; harness spool outside directory disclosed.
Recorded Bun ref resolves to `38afee6c84fcf48c0edb2466aa4b27d287a59c30`; read
JS net/FFI sources do not establish safe public peer-qualified HTTP/attach adoption.
Native FD internals/full declarations/HTTP path unqualified; oversized type file
not fetched, guessed docs404 preserved. No claim Bun cannot support it; no private
_handle hack, FFI compilation, helper or dependency selected. Authenticated executed
launch and supported actual-request descriptor ownership remain concrete blockers.
Documentation/security verification pending; no implementation/live effects or
new physical/authority allowance follows. ADR-029 remains Proposed.

**Acquisition-design verification — 2026-11-04:** [Report38](research/pi/38-p2-owned-platform-acquisition-design.md)
retains conditional construction and specific acquisition blockers; no drop-in
mechanism or native experiment claimed. `python3 -I -B
/tmp/opencode/loom-acquisition-design/validate.py` exits0: four document/26 private-
text verified Gitleaks8.30.1 scans;60 local links/anchors/two code-line/14 pinned
source citation ranges;154 protected tracked hashes;14 retained source/reference
hashes/five independent manager/ref matches; seven active sections/29 unique ADRs/
Proposed status/canonical casing/private modes/whitespace. Starting manifest alone
uses six previously verified exact SHA256 false-positive exceptions; default rules
elsewhere. Manager reference-only, delegate raw-source/spool limits, refused large
declaration/manager file and docs404 remain explicit. Full diff reviewed; final
document hashes separately scanned/retained. App lint/typecheck/tests/coverage/
dependency/native gates N/A (design only). No lifecycle/provisioning/implementation,
phase/effect/authority advancement, commit/push/publication; notes uncommitted.

**Approved bounded Bun transport audit — 2026-11-04:** owner “start with 1” after
`d695ccb` selects one source-only native FD/HTTP ownership feasibility audit at
`38afee6c84fcf48c0edb2466aa4b27d287a59c30`, not implementation/upgrade. Stop if
only private internals, unqualified handoff or substantial custom bridge works.
Update seven active sections; delegate native descriptor semantics, parent HTTP/
attach/callers and independent verification; parent owns report39/governance.
No runtime/artifact/process/manager/FD/socket/config/env/credential/cache/user-data
inspection, new connection, FFI/build/install/source execution, lifecycle/provisioning,
provider/spend, commit/push/publication or phase authority. Launch provenance and
worker/init/cgroup/writer gates remain open; ADR-029 stays Proposed.

**Bun HTTP source findings — 2026-11-04:** report39's HTTP half finds a custom
`createConnection` callback/no-return path that can defer socket assignment, but
does not supply credentials or native ownership. Early socket return/truthy Promise
is not an async gate; `socket` event then flush does not await validation. Global
keep-alive agent may reuse sockets without invoking creation, so new request call
does not imply new connection. Pending factory needs its own deadline/cancellation
and descriptor cleanup; HTTP upgrade hands the same JS socket/head to the caller,
not stronger peer identity. No implementation selected/tested. Native audit and
documentary/security checks pending; current authority/architecture unchanged.

**Bun native source/disposition — 2026-11-04:** bounded audit stops local workaround
direction, not a global absence/impossibility finding. Delegate8 new bodies/nine
retained incl reused net; parent independently matches four native files and reads
four HTTP/four lower native bodies (parent12 successful). Connector passes through
private Rust and C/poll adoption. Lower C uses supplied descriptor/no explicit dup,
close routes through it; registration failure frees poll memory without close at
that C boundary. Pre-C FD conversion/all upper unwind/reconnect/GC and public
ownership/peer-credential lifecycle remain unqualified. `fdIsRawSocket` selects
Windows conversion, not Linux identity; truthy native fd selection excludes0.
Peer address is not UID/GID/PID; native FD getter existence does not establish
supported Node descriptor/credential API. Public declarations/docs/tests unread,
no universal absence claim. Positive HTTP factory cannot supply missing native
contract or trusted launch provenance. No private-handle/FFI/helper/bridge/code
selected; upstream evidence-contract direction needs separate owner choice.

**Bun audit verification — 2026-11-04:** [Report39](research/pi/39-p2-bun-transport-feasibility-audit.md)
preserves positive HTTP/native-ingress source facts without composing them into a
qualified transport. `python3 -I -B /tmp/opencode/loom-bun-transport-audit/validate.py`
exits0: four document/37 private-text verified Gitleaks8.30.1 scans;61 local links/
anchors/two code-line/26 source citation ranges;155 protected tracked hashes,
four HTTP/two reused/nine delegate/four lower-native source hashes/four independent
native matches; seven active sections/29 unique ADRs/Proposed status/canonical
casing/private modes/whitespace. Starting manifest alone uses six exact previously
verified protected-file SHA256 exceptions, default rules elsewhere; no blanket
exclusion. Full diff reviewed; final document hashes separately scanned/retained.
App lint/typecheck/tests/coverage/dependency/native gates N/A (source documents),
not ownership/cancellation/HTTP conformance. No implementation, live/artifact/runtime
inspection, native loading/build/install, lifecycle, spending, commit/push/publication
or G2/phase/authority advancement. Notes uncommitted; upstream direction unselected.

**Approved upstream-contract continuation — 2026-11-04:** owner “commit and
continue” commits report39 as `676e15c`, selects offered direction2 for source-only
upstream-supported evidence-contract assessment and sanitized draft, not submission
or code. Update all seven active sections; bounded official public dedup searches
across open/closed requests plus pinned source claims. Delegate Bun evidence only,
parent Moby/design/independent checks and repository deliverable ownership. No auth/
credential/cache lookup, host/runtime/artifact/FD/socket inspection, source execution,
build/install, FFI/helper/proxy, upstream patch/publication or phase/effect authority.
Current provider/runtime/storage/history unchanged; ADR-029 remains Proposed.

**Upstream-contract findings — 2026-11-04:** report40 separates Bun supported
same-owned Unix credential/descriptor cancellation/adoption/HTTP gate/upgrade from
Moby initialized-primary-client/startup-construction/reload/reconnect/lifetime
observations; controller trust/launch/handler/worker proofs remain independent.
Ask for existing documented mechanisms before new code; no FFI/raw-pointer/proxy/
endpoint/ABI/wire schema demanded. Two sanitized unsubmitted maintainer questions,
not reproduced bugs or independent attestation from nonce/UUID/address/self-report.
Parent Moby searches page1/per_page3 totals31/78/273/64 (last closed-only);
issue53900 open and PR53946 open/unmerged concern config customization/drop-ins,
not a selected identity contract. Delegate Bun page1/per_page5 totals0/0/43/2001; only
returned results, no closed-only pass,1000-result search window limits broad query.
Related PR45156 adopted half-close/PR44172 cluster wrong-kind ownership both open/
unmerged; parent independently matches description/status fields, not functional
correctness or tests. No shipped support/API absence/new-request novelty or complete
dedup claim. Parent8/delegate6 bounded unauthenticated public responses, all hashes/
limits/pagination/timestamps retained; public account metadata/raw logs stay private.
No current-main/pin change or external publication/implementation authority.
Documentary/security gates pending; local workaround stopped, ADR-029 Proposed.

**Upstream-contract verification — 2026-11-04:** [Report40](research/pi/40-p2-upstream-evidence-contract.md)
contains sanitized unsubmitted Bun/Moby guidance questions and an unexecuted
acceptance matrix, not implementation or proof of novel issues. `python3 -I -B
/tmp/opencode/loom-upstream-contract/validate.py` exits0: four document/25 private-
text verified Gitleaks8.30.1 scans;63 local links/anchors/two source citation ranges;
156 protected tracked hashes; eight parent/six delegate response hashes/two independent
PR description/status matches/two reused pinned sources; seven sections/29 unique
ADRs/Proposed status/canonical casing/private modes/whitespace. Starting manifest
alone uses six exact previously verified SHA256 exceptions, default rules elsewhere.
Sanitized draft blocks checked for local path/account leakage; raw responses private.
Full diff reviewed; final document hashes separately scanned/retained. Search
pagination/terminology/state limits and author assertions remain unverified beyond
reported metadata; app lint/typecheck/tests/coverage/dependency/native checks N/A
(source/design docs). No publication/contact/patch, live effects, pin/dependency
change, spending, commit/push, G2/phase/reuse/reset/authority advancement. Drafts
await owner review; notes uncommitted, local workaround direction still stopped.

**Approved upstream publication — 2026-12-09:** owner approves publishing both
report40 questions after collaboration PR #7 merged. Pre-post `gh` dedup: Bun
`SO_PEERCRED`/`getPeerCredentials`/“peer credentials” socket searches returned 0;
Moby bounded searches returned only unrelated/adjacent results. Created and read
back OPEN: [Bun #50322](https://github.com/oven-sh/bun/issues/50322) (same-owned
Unix credentials before HTTP delivery) and [Moby #54399](https://github.com/moby/moby/issues/54399)
(initialized containerd client observation/lifetime). Sanitized text only; no
local paths/configs/secrets/logs, code, pins, runtime inspection or authority
change. Replies remain untrusted until checked against pinned source; local
workaround direction stays stopped and ADR-029 remains Proposed.

**Image signature research — 2026-12-09:** [Report41](research/pi/41-p2-image-signature-verification.md)
finds the `oven/bun:1.4.4-slim` SLSA provenance attestation present but signature
verification not established. Pinned workflow has GPG asset signing only — no
cosign step, no OIDC `id-token`, plain build-push-action rather than GitHub
Builder signing — so no Fulcio identity can be pinned from source and
attestation-signature existence/Docker Hub discovery remain unknown. Command
shape recorded unexecuted with strict Rekor/SCT defaults; image stays
unqualified for untrusted runtime. No install/pull/run/commit authority implied.

**Startup-reconciliation design — 2026-12-09:** [Report42](research/pi/42-p2-startup-reconciliation-design.md)
recommends audit-and-fence at startup with explicit per-domain stop-only
recovery as the sole recovery effect. No automatic start/adopt/delete/retry,
batch dispatch, lease revival, budget draw, quiescence or fence release.
Implementation (read-only audit surface, eventual CLI verb) stays blocked
behind upstream transport evidence and a separate test-first/lab package;
existing busy-fence and `stopSyntheticDomain` semantics unchanged.

**Startup audit slice — 2026-12-09:** implemented test-first redacted
read-only `auditUnresolvedDomains` (store + index export; targeted 24 pass),
then the `loom audit` CLI verb test-first (read-only; absent DB creates
nothing; full suite 203 pass; lint/check/drill/audit pass). No dispatch,
schema or backend contact; explicit stop-only remains sole recovery effect.

**Vulnerability-scan research — 2026-12-10:** [Report43](research/pi/43-p2-image-vulnerability-scan-research.md)
defines digest-pinned Trivy/Grype procedures with DB freeze-first pinning
(tool/binary hash, DB snapshot, argv/env, exit code) but executes nothing.
DB signing and anonymous registry pull undocumented; Grype fail-on exit-code
docs conflict (1 vs 2, parent verified config side). Image remains
unqualified; an executed scan needs a separately approved pinned slice.

**Scan-research correction — 2026-12-10:** owner requests committing the
[c09ee2c review](research/reviews/2026-12-10-p2-image-scan-c09ee2c.md) and fixing
R-001–R-004. Supersede the original report43 procedure, not its historical
execution record: collect full inventory without fixed-only/severity filtering;
separately approve acceptance and unfixed/unknown exceptions; freeze a fresh
DB while preserving age/hash checks; isolate trusted config/environment inputs.
Retain revision-bound replacement citations, byte counts, hashes and excerpts
in [the source ledger](research/pi/43-p2-image-vulnerability-scan-sources.md);
the missing original bodies remain unavailable. Import checksum verification
is conditional; Java-content absence and DB signing are unestablished. Align
the contract and report44 scan step. These are documentation remedies, not
human review disposition, scanner qualification or permission to install,
fetch DBs/layers, scan, alter runtime or advance G2.

**WP-0a feasibility check — 2026-12-11:** owner “proceed with the recommended
solution” authorized only the read-only step. [Report45](research/pi/45-p2-direct-sandbox-feasibility.md)
finds this host conditionally favorable for a rootless-`crun` spike (KVM
present, `/dev/vsock`/Firecracker/jailer absent; `subuid`/`subgid` `100000:65536`;
cpu/memory/pids delegated, io not; user-writable `app.slice`). Bun's public
spawn API gives pid/exited/kill but no pidfd-from-birth, so ADR-031/report44
wording needs correction before acceptance; the cgroup leaf, placed before
exec, is the durable identity. WP-0b criteria include `--systemd-cgroup` vs
headless CI, `65532 -> 165531` ACLs, `bwrap` seccomp/swap parity, pre-unpacked
rootfs, and 100 ms heartbeat latency under disk I/O. ADR-006/031 statuses, code,
installs and G2 unchanged; spike needs separate owner approval.

**WP-2b-4 artifact pinning — 2026-12-11:** driver preflight now binds launch
to admitted bytes: `directRootfsManifest` (regular files only, path-part
order — verified byte-equal to WP-1g evidence hash `6883facd…` on the real
rootfs) must equal `artifactDigest`, and optional `seccompSha256` must equal
the canonical-JSON hash; mismatch fails `preflight` before admission.
Test-first (tamper/wrong-pin red → green); lab eval updated to compute real
pins (pass-path still mount-blocked). No schema change.

**ADR-033 Approved (allowance framework) — 2026-12-13:** owner instructed
"Record ADR-033 Allowed/Approved": design gate accepted, gateway
implementation may proceed; concrete allowance values (provider/model,
fixture, spend cap, expiry) remain to be recorded by owner before any
provider effect. Linger closed on this host separately (SPEC record);
second-host remains a P4 entry item.

**G3 CLOSED (offline profile) — 2026-12-13:** owner verdict APPROVES
REV-d52435c-G3preclosure (disposition signed by agent on owner's explicit
instruction, 2026-12-13T16:30Z) with R-001..R-004 discharged in `1576ec7`
(P4 entry gate established + supersession annotated; gitleaks 8.30.1 clean
in both modes on the candidate tree; matrix enumeration + handoff
qualifier in gate text; baseline wording corrected), and records **G3
closed** under the revised Option-A exit criteria: repeated goldens at
fixture/lab scale (17 drill lanes, 8-lane ×3-rep baseline), safety/negative
cases independent of model quality, crash/takeover repeats incl. real-crun
lab harnesses, explicit synthetic/unpriced cost recording with measured
durations, interventions and failed attempts, offline-framework handoff.
Scan DB (`b21f25ee…`) valid at recording (NextUpdate 2026-12-14T13:00:50Z).
Scope limits unchanged: synthetic/lab scale, single named sessionless host;
provider repeats/egress/metering, linger/second-host provisioning, rows 4–5
remainders, and full-driver/ext4 repeats sit at the P4 entry gate. No
provider/egress/deployment authorization is granted by this closure.

**G3 gate revision (report61 Option A) — 2026-12-13:** owner directed the
recommended path: G3 exit revised to the offline evidence class (repeated
goldens at fixture/lab scale, explicit synthetic cost, recorded
interventions/failed attempts); real-cost/provider repeats and
linger/second-host provisioning move to the P4 entry gate. No provider,
egress, or headless authorization granted. G3 closure recording follows
re-review of the amended revision.

**Scan refresh 2026-12-16:** DB `67f73478…` (NextUpdate
2026-12-17T01:11:48Z), 215 findings; 2 fixable, both UNKNOWN severity
(`CVE-2026-150246` login/passwd) — Decision 1 blocks only fixable
CRITICAL/HIGH, so reliance continues under unchanged policy. One new
unfixed HIGH named exception joins the manifest `9f233466…` list:
`CVE-2026-91094` (dpkg). Mechanical extension under unchanged
Decision 1 policy. Review date 2027-01-11 unchanged.

**Scan refresh 2026-12-27:** DB `a109e73f…` (`UpdatedAt
2026-12-27T01:17:07Z`, `NextUpdate 2026-12-28T01:17:07Z`), 229 findings
against manifest `0cdf75fb…` (CRITICAL 1, HIGH 11, MEDIUM 110, LOW 97,
UNKNOWN 10), 0 fixable — +2 new unfixed MEDIUM (`CVE-2026-120664` in
`libssl3`/`openssl`) and 2 unfixed MEDIUM→HIGH reclassifications
(`CVE-2026-146838` in `libc-bin`/`libc6`, joining named HIGH exceptions).
Decision 1 bar still passes (0 fixable); reliance extends to this DB
(supersedes `0f2f1ad7…`). Review date 2027-01-11 unchanged.

**Scan refresh 2026-12-20:** DB `0f2f1ad7…` (`UpdatedAt
2026-12-20T01:19:43Z`, `NextUpdate 2026-12-21T01:19:43Z`), 227 findings
against manifest `0cdf75fb…` (CRITICAL 1, HIGH 9, MEDIUM 110, LOW 97,
UNKNOWN 10), 0 fixable — Decision 1 bar still passes under unchanged policy;
reliance extends to this DB (supersedes `caf653d5…`). Review date 2027-01-11
unchanged.

**Scan refresh 2026-12-19 (later):** DB `caf653d5…` (`UpdatedAt
2026-12-19T13:11:26Z`, `NextUpdate 2026-12-20T13:11:26Z`), 227 findings
against manifest `0cdf75fb…` (CRITICAL 1, HIGH 9, MEDIUM 110, LOW 97,
UNKNOWN 10), 0 fixable — Decision 1 bar still passes under unchanged policy;
reliance extends to this DB (supersedes `f229158e…`). Review date 2027-01-11
unchanged.

**Scan refresh 2026-12-19:** DB `f229158e…` (NextUpdate
2026-12-19T19:11:35Z), 227 findings against manifest `0cdf75fb…`
(CRITICAL 1, HIGH 9, MEDIUM 110, LOW 97, UNKNOWN 10), 0 fixable —
Decision 1 bar still passes under unchanged policy; reliance extends
to this DB. Review date 2027-01-11 unchanged.

**Rootfs manifest superseded 2026-12-16:** snapshot-pinned rebuild
produces manifest `0cdf75fb…` (reproducible across hosts; replaces
`9f233466…` as the Decision 1 exception basis). Rescan under the
same DB: 227 findings, 0 fixable, CRITICAL/HIGH named-exception set
unchanged (now incl. `CVE-2026-91094` dpkg from the prior entry).

**Scan refresh 2026-12-14:** DB `364d7b6c…` (NextUpdate
2026-12-15T01:16:37Z), 207 findings, 0 fixable, same 9 named exceptions;
mechanical extension under unchanged Decision 1 policy. Review date
2027-01-11 unchanged.

**Scan refresh 2026-12-13 (later):** DB `b21f25ee…` (NextUpdate
2026-12-14T13:00:50Z), 207 findings, 0 fixable, same 9 named exceptions;
mechanical extension under unchanged Decision 1 policy (owner disposition via REV-641a9b8 review). Review date 2027-01-11 unchanged.

**Scan refresh 2026-12-13:** fresh Trivy DB `bd37b426…` (NextUpdate
2026-12-14T07:11:10Z) rescan of manifest `9f233466…`: 207 findings,
0 fixable, same 9 named CRITICAL/HIGH exceptions (UNKNOWN 16). Decision 1
validity extended to the new NextUpdate; review date 2027-01-11 unchanged.

**G2 CLOSED (offline direct-crun profile) — 2026-12-12:** owner verdict
APPROVES REV-50801a3-G2preclosure and the R-010/R-011 fixes in `58b1c86`,
accepts prior reports (`d888c73`, `b2b9e01`, `d7017c2`) via signed
disposition fields recorded by agent on owner's explicit instruction,
and records **G2 closed** under the revised (Option 2) exit criteria:
offline direct-crun slice with kill/restart at synthetic/lab scale on
the named sessionless target — pinned lab pass, anchored stop proof,
stop-only recovery lab, sessionless representative workload (reports57/59),
gitleaks clean, CI green. Scan DB (`d6256f91…`) valid at recording
(NextUpdate 2026-12-13T07:06:32Z). Scope limits unchanged: synthetic/lab
scale, single named host profile, providers/egress disabled and
unauthorized, linger/second-host + provider runs + rows 4–5 remainders
at the P3 entry gate. This closes G2 only; no phase advancement beyond
the recorded gate, deployment, or provider effect is authorized.

**Owner G2 decisions (report60 option 2) — 2026-12-12:** owner directed the
recommended path: (1) G2 gate revised to the offline direct profile —
ROADMAP step 8 moved to the P3 entry gate, G2 exit now the offline
direct-crun slice with kill/restart at synthetic/lab scale on the named
sessionless target; (2) linger/second-host production provisioning
deferred to P3/staging, not a G2 criterion; (3) WP-2b-8/9 recovery trust
boundaries accepted as implemented (supervisor-attested `controllerGone`,
sysfs-parent enforcement). Providers/egress remain disabled/unbuilt; no
live effect authorized. Final G2 closure recording follows re-review of
the amended revision.

**Owner disposition + WP-2b-10 CLI recovery/gitleaks — 2026-12-12:** owner
human-review verdict accepts `5240dce` as an accurate P2 offline-profile
milestone and holds G2 open pending owner decisions (report60 option,
linger scope) plus secret scan/CLI wiring (both done here). Review-file
PENDING fields are not altered by agent; this entry + SPEC record are the
attributable addendum. `loom recover` wires stop-only recovery with
`/sys/fs/cgroup` parent enforcement and supervisor-attested
`--controller-gone`. Gitleaks 8.30.1 (checksum-verified): 152 commits,
no leaks found.

**G2 step-8 decision brief — 2026-12-12:** report60 presents provider-run
authorization (with egress scope) vs recommended offline-profile gate
revision vs hold; advisory only, owner disposition pending, providers
remain disabled. Packet58 updated with post-review evidence (blockers
1–2 discharged on this host, 3 partial).

**Headless-sessionless workload qualification — 2026-12-12:** representative
offline workload on the named sessionless target (report59): confinement
probes denied (input/rootfs writes, network), candidate hash-verified,
descendant cleaned via anchored stop. Linger/second-host provisioning
remains blocker 3; scan DB valid to 2026-12-13T07:06:32Z.

**WP-2b-9 drain tightening + Loom recovery lab — 2026-12-12:** disappearance
counts as drained only with fd-level removal evidence (ENOENT/ENODEV +
pathname ENOENT + `(deleted)` symlink); recovery requires
`controllerGone:true`. Real-crun lab: driver `-9` at `populated 1`,
second-process recovery drains and records recovered-stopped `unknown`
(still unresolved). Plan step 1 complete; blockers 3–5 remain.

**Lab rerun pass + drain fix — 2026-12-12:** owner passwordless sudo;
pinned lab eval at current revision initially failed `cleanup`
(crun removes cgroup on exit before anchored fd sees `populated 0`).
Anchored-generation disappearance now counts as drained (removal only
when empty) in driver + recovery, test-first. Re-run passes:
`failure:null, stopped:true, candidateShaOk:true` (report57 lab
addendum). Blocker 1 discharged on this host profile.

**Scan refresh + headless spike — 2026-12-12:** fresh Trivy DB
(`d6256f91…`, NextUpdate 2026-12-13T07:06:32Z) rescan of manifest
`9f233466…`: 205 findings, 0 fixable, same 9 named exceptions (MEDIUM
93/UNKNOWN 14) — Decision 1 validity extended to new NextUpdate.
Controller-loss spike also passes sessionless (`setsid env -i`, no tty);
linger/second-host qualification remains blocker 3.

**WP-2b-8 leaf identity persistence + stop-only recovery — 2026-12-12:**
owner reported human review complete (`d888c73`/`b2b9e01` packets) and
directed push + continue. `started` evidenceRef persists leaf dev+ino;
`recoverDirectDomain` re-verifies generation cross-process, drains via
anchored fd, records recovered-stopped `unknown` — no quiescence/fence
release, workspace non-reusable while unresolved, mismatch/absence refuses
(report57 addendum in SPEC record). G2 unchanged; blockers 1, 3–5 remain.

**WP-2b-7 anchored stop proof + G2 packet — 2026-12-12:** owner approved the
G2-closure plan (steps 1–4). WP-2b-6 pathname fallback removed: anchoring
mandatory, leaf I/O only via held dirfd, unanchorable → `cleanup`/never
stopped, identity-checked (non-atomic) rmdir only, cosmetic (report57).
Controller-loss spike
(run 3): after driver+crun-client `-9`, cross-process recovery verified
dev+ino, killed via anchored fd, observed `populated 0`, rmdir ok; runs 1–2
record the orphaned-crun self-cleanup variant. Gap: dev+ino not yet
persisted in store (next slice). Fresh rescan 2026-12-12 (DB valid to
2026-12-13T01:13Z): 205 findings, 0 fixable, same 9 named exceptions —
Decision 1 policy holds until NextUpdate. Lab eval re-run BLOCKED
(interactive mount unavailable in agent session; commands in report57).
Report58 maps roadmap P2 to evidence/blockers; G2 unchanged, step-8
provider runs need separate authorization or gate-text revision.

**WP-2b-6 retained leaf identity — 2026-12-11:** driver stop proof now anchors
the cgroup leaf at creation (held dirfd, dev+ino via `fstat`); a recreated or
missing anchored leaf never counts as stopped and is never `rmdir`'d/killed
by the driver (mismatch → `cleanup` failure, domain stays fenced unknown).
Test-first recreated-leaf fake (red: stopped=true → green), full suite 218
pass; pinned lab eval re-run on real crun passes identically (mount via sudo
losetup, cleaned up after). Observer-contract pidfd generation proof remains
the fuller form for production profiles.

**WP-2b-3 lab pass — 2026-12-11:** owner enabled passwordless sudo; agent
mounted the 2 GiB workspace image (`/dev/loop0`, ext4 rw/nosuid/nodev) and ran
the pinned lab eval to completion: `failure:null, stopped:true,
candidateShaOk:true`, candidate owned 165531:165531, events mirror Docker
semantics, no leftover leaf (report52 pass addendum). Eval workspace dir
removed; mount/loop cleanly detached afterward. The WP-2b-3 condition on
ADR-031 acceptance below is therefore discharged on this host profile.

**Scan acceptance policy (owner Decision 1, Option 2) — 2026-12-11:** Owner
adopts Option 2 from report56 for the WP-1h artifact (rootfs manifest
`9f233466…`): (a) zero-fixable rule — any fixable CRITICAL/HIGH in the current
frozen-DB scan blocks qualification; (b) named unfixed exceptions tied to
that manifest: CRITICAL CVE-2023-45853 (zlib1g) and HIGH CVE-2026-41992
(gzip), CVE-2026-54369 (libacl1), CVE-2026-16742 (libsystemd0, libudev1),
CVE-2025-69720 (libtinfo6, ncurses-base, ncurses-bin), CVE-2026-9538
(perl-base) — 9 findings across 6 CVE IDs; (c) freshness — evidence is valid
only while the DB is within its NextUpdate at use time; mandatory rescan at
review date **2027-01-11** or earlier when any named CVE gains a fix or the
base is refreshed; (d) boundary — synthetic/offline P2 qualification only,
not untrusted production runtime; (e) future Bun upgrades require a
re-pinned GPG fingerprint corroborated in official sources (Robobun key
`F3DCC08A…` expired 2026-12-11). No clean-image claim.

**Decision brief — 2026-12-11:** consolidated WP-0/WP-1/WP-2 evidence into
[report56](research/pi/56-p2-adr031-decision-brief.md) for the two remaining
owner decisions (scan acceptance policy for the 205-finding/0-fixable
artifact; ADR-031 acceptance sequencing) plus the interactive workspace-mount
pass-path. Advisory only — ADR-031 stays Proposed, no policy adopted; Bun
#50322 / Moby #54399 rechecked OPEN with no comments.

**WP-2b-5 lab-eval pinning — 2026-12-11:** lab eval now requires explicit
`LOOM_LAB_DIRECT_ROOTFS_SHA256` + `LOOM_LAB_DIRECT_SECCOMP_SHA256` env pins
(64-hex, optional `sha256:` prefix) and admits only those digests — no longer
self-computes hashes from the artifacts under test, so a wrong rootfs/profile
fails driver preflight instead of being admitted. Eval-only change; still
mount-blocked here (no pins -> contract error; with pins -> ENOENT at the
absent workspace mount). No driver/store change.

**WP-1h reproducible build — 2026-12-11:** codified the WP-1d/e/g pipeline in
`scripts/build-direct-rootfs.ts` (pinned Debian digest + Bun SHA-256 fail
closed; blob SHA verify; mapped-userns apt upgrade; CA-after-apt with
dereference assert; volatile-file strip) and proved reproduction
([report55](research/pi/55-p2-wp1h-reproducible-build.md)): script manifest
`9f233466…` differs from manual WP-1g only by the two stripped volatile
files, zero differing common files; rescan identical 205/0-fixable, harness
trial passes. `tsconfig.json` includes `scripts/`. No policy/status change.

**WP-1g rootfs hygiene — 2026-12-11:** stripped apt state/logs (19 MiB lists,
archives, logs) and restored pristine Debian resolv.conf on a WP-1e copy
([report54](research/pi/54-p2-wp1g-rootfs-hygiene.md)): manifest `6883facd…`
(3275 files), rescan identical to WP-1e (205 findings, 0 fixable), harness
trial with WP-1f minimized profile passes (lab eval still mount-blocked).
Production hygiene candidate identified; acceptance policy still owner's.

**WP-1f seccomp minimization — 2026-12-11:** greedy group-removal against the
WP-1b trial ([report53](research/pi/53-p2-wp1f-seccomp-minimization.md)):
recommended profile canonical sha256 `4d3230dc…` (from `ecae3b49…`) prunes
ptrace/personality/arch-variant groups etc., clone3 stays ENOSYS-blocked.
Greedy `socket` removal rejected as false-prune (indistinguishable from
netns block; future egress needs it) and restored. Profile proven for the
synthetic flow only; re-trial per workload. No policy/status change.

**WP-2b-3 workspace validation — 2026-12-11:** ported ext4 workspace proof
into the direct driver: exported `inspectWorkspace` from `runner.ts` (reuse,
no logic change); real spawns now require `workspaceMount`/`workspaceImage`
and fail closed `preflight` before admission (fake-spawn test seam skips,
documented). Red-first tests green; full suite 216 pass. Lab pass-path
**blocked**: workspace image exists but is unmounted and this session cannot
authorize the loop mount (udisks polkit needs a controlling terminal; sudo
needs a password) — evidence in [report52](research/pi/52-p2-wp2b3-workspace-validation.md).
No policy/status change.

**WP-1e package refresh — 2026-12-11:** debian:12-slim pin rechecked
unchanged; apt-upgraded a copy in a multi-range mapped userns
(`--map-users=auto`; single-mapping failed on dpkg shadow-group chown)
([report51](research/pi/51-p2-wp1e-package-refresh.md)): 16 packages,
rootfs manifest `29fbdfc8…`, rescan 256→205 findings with **zero fixable**
remaining (1 CRITICAL + 8 HIGH, all no-fix-in-bookworm). Driver trial passes
on upgraded rootfs. Remaining is owner acceptance policy + apt-state hygiene
in the production build, not refresh mechanics.

**WP-1d package-carrying base — 2026-12-11:** digest-pinned Debian 12-slim
amd64 (`311f7a19…`, layer `b1dd3d11…` SHA-verified), unpacked + WP-1a verified
Bun overlay + 65532 entries + CA bundle (rootfs manifest `e5a88746…`).
Rescan with WP-1c frozen DB ([report50](research/pi/50-p2-wp1d-package-base-scan.md)):
Debian 12.15 detected, **256 findings (1 CRITICAL, 24 HIGH, 51 fixable)** —
base trails deb12u security updates; driver lab eval passes on this rootfs.
No acceptance policy adopted; refresh (newer pin or apt upgrade) and severity
disposition remain owner gates.

**WP-1c vulnerability scan — 2026-12-11:** executed pinned Trivy 0.77.0
(binary sha256 `ced1c210…`, tarball verified vs release checksums; Sigstore
bundle present but cosign absent — unverified, recorded) with frozen DB
(`trivy-db:2`, built 2026-12-11T07:12Z, db sha256 `432099b4…`) over the WP-1a
rootfs ([report49](research/pi/49-p2-wp1c-vulnerability-scan.md)): exit 0,
`Results: []` — zero findings **and zero coverage** (rootfs has no package
inventory/os-release). Procedure proven; artifact gate waits for a
package-carrying base (WP-1d) and an owner acceptance policy. No install
outside `/tmp/opencode/wp1scan`, no policy adopted.

**WP-2b-2 direct driver — 2026-12-11:** implemented `runDirectDomain` in
`src/runner-direct.ts` (test-first fake-launcher tests; lab eval on real crun
passes: candidate SHA ok, owned 165531, stopped with subtree proof, events
mirror Docker semantics). Preflight reuses exported `inspectInput`/`canonical`
from `runner.ts`; Docker paths unchanged and reject v2. Recorded gaps:
ext4 workspace-mount validation not ported, coverage dip from lab-only driver
branches. No schema change; ADR-031 stays Proposed.

**WP-2b-1 bundle builder — 2026-12-11:** added pure `buildDirectBundleConfig`
in `src/runner-direct.ts` (red: module missing; green: 2 tests, full suite
210 pass). Emits the exact OCI config trialed in WP-0b/WP-1 (caps dropped,
UID/GID mappings from hostUid/subuidBase, per-profile resources, per-backend
leaf path, seccomp passthrough, masked/readonly paths); rejects v1 domains
and invalid paths/leaf/seccomp. Writes/launches nothing; driver supervision
is WP-2b-2.

**WP-2a store profile-v2 — 2026-12-11:** implemented test-first additive
schema/profile v2 in `src/store.ts` (red: 6 intended failures; green: targeted
29, full 208 pass). Migration v7 rebuilds `domains` (FK-off + check inside
transaction), preserves v1 rows with null backend fields, `profile_version
IN (1,2)` + v1/v2 CHECK shape; v1 config hash frozen byte-for-byte, v2 hash
binds profile/backend/artifact/leaf; `crun://` endpoint scheme per version;
Docker launcher paths reject v2 (`backend`). No driver yet — WP-2b consumes
v2 admission. ADR-031 stays Proposed.

**WP-1b seccomp profile — 2026-12-11:** derived OCI profile from Docker
default (`docker/docker@311b9ff…` v24.0.7, source sha256 `5e799429…`), adapted
canonical sha256 `ecae3b49…`: capability-conditional groups resolved for this
container's empty cap set (verbatim copy would silently uncondition them).
A/B trial on verified rootfs ([report48](research/pi/48-p2-wp1b-seccomp-profile.md)):
profiled init `Seccomp: 2`, `clone3` ENOSYS vs control EINVAL, normal flow
identical. Profile breadth (Docker-default) accepted as recorded debt; scan
and WP-2 remain gated.

**WP-1a provenance/rootfs — 2026-12-11:** verified Bun 1.4.4 offline
([report47](research/pi/47-p2-wp1a-provenance-rootfs.md)): signed SHASUMS
assert-signer `F3DCC08A…A7B22B59` (Robobun; pinned-commit corroborated in
`upload-assets.ts:56` + Dockerfiles; key expires 2026-12-11, signature made
2026-10-22), zip SHA-256 matches, binary hashes record 1.4.4. Assembled
throwaway rootfs (manifest `2bc65748…`) ran UID 65532 with exact map
readback, candidate owned 165531, tmpfs `mode=1777` + default-ACL lessons.
Scan/seccomp/WP-2 remain gated; no install beyond release downloads in
`/tmp/opencode/wp1a`, no status change.

**WP-0b spike — 2026-12-11:** owner “commit and continue” executed the bounded
spike ([report46](research/pi/46-p2-wp0b-spike-results.md)): 10 rootless-crun
trials + controller-kill + jitter proxy, all gates pass at spike scale
(spawn-to-ready max 0.029 s, teardown max 0.051 s, tick max 17 ms final run).
Worker ran container UID 0 — 65532/ACL mapping, seccomp profile and DB-fence
integration remain WP-1/WP-2 gates. No `src/`/schema/ADR-status change.

**Readiness concerns — 2026-12-11:** owner directs addressing the seven verified
concerns before further readiness work. Synced ADR-031/report44 rationale
(pidfd/provenance/Firecracker-primary claims removed; ADR-031 stays Proposed),
specified the WP-2 store profile-v2 extension as a spike-gated prerequisite
(no speculative schema yet), enumerated WP-1 base-maintenance obligations,
limited WP-0b to one qualified host profile with cgroup-manager/AppArmor
preflight, set numeric spike gates derived from the existing profile anchors
(spawn-to-ready, teardown, heartbeat jitter), and deferred allowlisted egress
(no-network offline profile stands; pasta vs proxy-socket is a future ADR).
Docs/design only; no spike, code, schema or G2 change.

**WP-0a review corrections — 2026-12-11:** committed the
[dbfbf38 review](research/reviews/2026-12-11-p2-feasibility-dbfbf38.md)
(`fdf52c3`) and applied R-001–R-004 plus parent identity/collect findings:
sanitized `<operator>:100000:65536` evidence, narrowed the historical
validation claim (exact invocation/output unavailable), added report45's
revision-bound Sources, stated the crun automatic-mapping assumption with
actual-map readback before `65532 -> 165531` ACLs, qualified the cgroup leaf
as a locator requiring retained-handle/subtree proof, and replaced blind
`--collect` with failed-unit evidence retention. Documentation only; no
reprobe, install, launch, spike, ADR-status or G2 change.

**Direct-sandbox workaround plan — 2026-12-10:** [Report44](research/pi/44-p2-direct-sandbox-workaround-plan.md)
and Proposed [ADR-031](#adr-031---2026-12-10-direct-sandbox-workaround-and-gpg-verified-image-plan)
document an ordered implementation plan (WP-0 host capability check + spike,
WP-1 GPG-verified Bun artifact/rootfs + frozen-DB scan, WP-2 R-15 backend
seam + direct-child driver) plus an `ADR-006` fallback. Docs only; `ADR-006`
and native gating stay unchanged until owner approval.
## [ADR-030] - 2026-12-09 (Collaboration and multi-agent readiness)

**Title:** One integrator, one writer per worktree, AGENTS.md canonical.

**Status:** Accepted. Owner approved the recommended minimal package on
2026-12-09 after reviewing the plan. ADR numbers 022–029 are already used on the
in-flight `feat/p2-isolated-runner` branch, so this record uses ADR-030 to avoid
a numbering collision when both branches reach `master`.

**Context & Problem Statement:** Loom already has a strong agent playbook,
seven-section SPEC governance, ADRs, roadmap gates, an Ishan reviewer profile
and CI. It lacked a newcomer entry point, contributor workflow, PR/issue
templates, and explicit rules for parallel human/agent worktrees, shared-file
ownership, task packets and portable-vs-lab test separation. Without those,
parallel harnesses risk colliding on SPEC/decisions/schema/lockfiles or
presenting lab/advisory evidence as qualification.

**Options Evaluated:** (1) Recommended minimal package — README, CONTRIBUTING,
PR/bug templates, small CI hardening, one AGENTS pointer, SPEC record and this
ADR. (2) Docs-only — defer CI/templates/ADR; cheaper now but leaves PR evidence
and numbering implicit. (3) Full harness overhaul — new models/configs, several
custom agents, CODEOWNERS and scheduled automation; rejected as boilerplate
before any demonstrated need, and owners/permissions are not yet supplied.

**Decision & Rationale:** Adopt option 1. Keep `AGENTS.md` as the single
canonical instruction source for every harness; harnesses get thin pointers, not
copied rules. One integrator owns integration and shared governance (`SPEC.md`,
`decisions.md`, roadmap, CI, lockfiles, schema/store, public exports); every
writer gets one worktree/branch and an explicit path allowlist; researchers and
reviewers are read-only from a fixed SHA. Portable CI tests are the parallel-safe
default; lab-gated evals are integrator-only with dedicated private state. No
application, schema, dependency, runtime, provider or upstream-submission change
is authorized by this ADR.

**Consequences & Tech Debt:** New contributors/agents get a short orientation
path into the heavyweight governance corpus without weakening it. CODEOWNERS,
branch-protection settings and harness-specific adapters remain deferred until
maintainer handles and at least two supported harnesses are actually used;
adding them now would invent ownership and duplicate rules. Verification for
this package is recorded in the SPEC execution record; an exit-zero check is
never reported as phase/gate qualification.

**Verification — 2026-12-09:** on `chore/collaboration-readiness` from refreshed
`origin/master` `bd397e7`, lint/typecheck/143 portable tests (100% functions,
98.11% lines)/drill/audit and YAML/link checks pass as recorded in SPEC.
Lab-gated evals and Gitleaks were not run (no private lab state; scanner binary
unavailable) and are limitations, not passes. Local verification used Bun
1.4.5 while CI pins 1.4.4. No commit/push/PR or phase authority follows.

## [ADR-031] - 2026-12-10 (Direct-sandbox workaround and GPG-verified image plan)

**Title:** Bypass upstream Docker/Bun blockers via direct-child R-15 sandbox and GPG-signed Bun artifact.

**Status:** Accepted — owner accepted 2026-12-11 (Decision 2; see acceptance
record below) with ADR-006 amended for the direct-crun P2 profile (Docker
kept as fallback). Acceptance records WP-0/WP-1/WP-2 implementation evidence;
it does not by itself qualify any host profile or close G2 (WP-2b-3 lab
pass-path discharged separately, see acceptance record).

**Context & Problem Statement:** P2 native admission and `G2` remain blocked
across three external dependencies: [Bun #50322](https://github.com/oven-sh/bun/issues/50322)
(pre-send `SO_PEERCRED` and FD lifecycle in Bun `node:http`),
[Moby #54399](https://github.com/moby/moby/issues/54399) (initialized `dockerd ->
containerd` client observation), and unsigned `oven/bun:1.4.4-slim` builds
([report41](research/pi/41-p2-image-signature-verification.md)). Existing
synthetic Docker tests and `loom audit` work, but untrusted P2 execution and
independent quiescence remain stalled.

**Options Evaluated:**

1. Wait indefinitely for upstream `Bun #50322` / `Moby #54399` and Hub image
   signing (does not by itself close worker containment/quiescence).
2. Keep `ADR-006` rootless Docker and replace Bun `node:http` with an audited
   `SO_PEERCRED` transport subprocess talking to Loom-launched embedded
   `dockerd` (experimental mode, still leaves shim quiescence open).
3. Pivot worker isolation to a single direct-child R-15 domain
   (rootless `crun`/namespaces + cgroup v2 as the WP-0a spike candidate;
   `Firecracker + jailer` deferred — binaries absent on the WP-0a host and a
   guest agent is unapproved new surface) and build the worker artifact/rootfs
   from GPG-signed Bun release binaries + frozen-DB scan (`report43`), keeping
   existing Docker paths behind an internal `DomainBackend` seam.

**Decision & Rationale:** Propose Option 3 in
[report44](research/pi/44-p2-direct-sandbox-workaround-plan.md) as the
primary implementation path, with Option 2 retained as fallback if host or
deployment policy mandates `dockerd`. Direct-child spawning removes the Docker
HTTP/upgrade transport (`Bun #50322`) and the `dockerd -> containerd` hop
(`Moby #54399`) by construction. WP-0a found no pidfd-from-birth in Bun's public
spawn API, so supervision identity is a cgroup leaf placed before exec — a
locator only, requiring retained-handle/subtree proof (report45). WP-0b/WP-1
subsequently proved spike mechanics, GPG pinning (WP-1a) and pinned-artifact
provenance; driver quiescence rests on proc-exit + subtree-populated proof
(WP-2b-2), with retained-generation identity as recorded remaining work.

**Consequences & Tech Debt:** Existing `src/runner.ts` / `src/runner-launch.ts`
rootless Docker tests remain preserved behind the `DomainBackend` seam until
retired or retained as a secondary adapter. WP-0 host checks (`/dev/kvm`,
cgroup v2 delegation, `firecracker`/`crun`) and a passing spike are prerequisites
before `src/` refactoring. No runtime, schema, dependency, or `G2` state is
changed by this Proposed record; performance/latency impact is not measured.
Owner: project owner decides WP-0 authorization; developer owns spike/implementation.

**Acceptance record — 2026-12-11:** Owner accepted this ADR (Decision 2) and
amended ADR-006 for the direct-crun P2 profile (Docker retained as fallback).
Evidence: reports45–55 (feasibility, spike, provenance, seccomp, scans,
refresh, hygiene, reproducible build) and WP-2a/2b implementation (store v2,
builder, driver, artifact + lab-eval pinning). WP-2b-3 lab pass-path PASSED
2026-12-11 later same day (report52 addendum: mounted ext4 workspace,
pinned lab eval green, candidate 165531-owned); scan acceptance per the
owner Decision 1 policy recorded above. G2 remains open; retained-generation
identity, real-workload seccomp validation, and headless/production-host
qualification are subsequent slices.

## [ADR-032] - 2026-12-13 (Memory/retrieval governance for P3)

**Title:** Store-owned, provenance-bound memory records implementing R-24:
three scopes, write-time classification, append-only status, logged
cross-run reads.

**Status:** Accepted — owner approved revision `226084e` on 2026-12-13
(review of revised ADR-032), with residual notes 2–4 carried as required
inputs to the implementation SPEC packet: (2) de-flagging is orthogonal to
visibility status — visibility derives only from
{created, approved, quarantined, promoted-back} transitions while
instruction-bearing is tracked separately; (3) human governance transitions
(quarantine/approve/de-flag) must work after the author run ends or is
killed (gated on the caller's verdict/grants, never the author run's
lease/kill state), while ordinary writes still pass `writeGate`;
(4) thread-scratch retrieval enforces `record.runId === caller.runId` AND
scope `thread:<caller.threadId>` (threadIds like `main` recur across runs).
Implementation still requires the seven-section SPEC packet below.

**Context:** ROADMAP P3 item 5 requires retrieval with compaction-safe
decisions and source/provenance labels, memory scope/approval/quarantine,
rejecting unapproved cross-run knowledge **writes** (not only reads), and
critical state kept outside model summaries. Governing design:
[R-24 memory-write governance](research/phase-2/16-r24-memory.md)
(three scopes, content classification, mandatory provenance, quarantine
with blast-radius read receipts, governed consolidation). The current
store has grants, verdicts, and evidence references but no memory records;
context today derives from run transitions and evidence only.

**Options evaluated:**

1. **Store-owned memory records implementing R-24 (recommended).** Immutable
   records in SQLite; status changes are append-only transition rows (never
   UPDATE/DELETE). Worker-writable workspace files are rejected as the
   system of record: they sit inside the execution domain and cannot carry
   approval/quarantine authority.
2. **Workspace files (`tasks.json`-style).** Matches orchestrator-owned
   state files, but provenance/approval enforcement is weaker and drift is
   likely; rejected as system of record (may remain a derived export).
3. **No memory in P3.** Context derives only from transitions/evidence.
   Simplest and safe, but leaves ROADMAP item 5 unmet.

**Decision (proposed) — concrete boundary defaults:**

- **Scopes (R-18 ladder, exact grammar):** `thread:<threadId>` (own-thread
  scratch, standard tier, logged, no approval), `run:<runId>` (run-shared,
  high-risk, approval by holder thread or human per runbook), and
  `org:<orgId>` (cross-run shared KB, critical, human approval plus
  provenance review always; code-populated wherever possible, agent-direct
  writes are audited exceptions). Grammar:
  `^(thread|run|org):[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`. Every record also
  carries its author `runId` column; a record with a `run:` scope must have
  `scopeId === runId`, and `org:` scopeId is the workspace/org slug.
- **Write-time classification (every cross-boundary write; secret scan on
  all writes):** `instruction-bearing` (imperative/tool-shaped/prompt-like;
  sticky flag, only a human de-flags, consolidation never de-flags),
  `fact` (observations/results/hashes/links; lighter review, still
  scope-gated), `secret-shaped` (credential patterns: **denied at write for
  every scope, never stored**; denial receipt names the pattern class only,
  never matched text). Heuristics stay dumb and visible; the human approver
  is classifier of last resort.
- **Provenance (mandatory, structural):** causing action, author thread,
  timestamp, scope, classification on every record; unsourced shared entries
  are rejected at write. R-24's `link:<action_id>` maps to the existing
  evidence vocabulary as `trace:action:<runId>/<threadId>/<actionId>` to fit
  `checkedEvidence` (`cmd|file|session|url|trace|approval|archive:`).
- **Status (append-only):** records are immutable; lifecycle lives in
  `memory_transitions` rows (`created`, `approved`, `quarantined`,
  `de-flagged`, `promoted-back`) with actor + evidenceRef; current status is
  derived from the latest transition. Defaults: thread-scratch records are
  visible to their own thread immediately (no approval state needed);
  `run:`/`org:` records start `pending` and are invisible to retrieval until
  approved; quarantine is an explicit audited transition on suspicion
  (invisible to readers, retained for forensics; promotion back is a human
  audited action with reason, history preserved).
- **Reads and receipts:** thread/run reads within scope are free (debug
  retention). Org-KB and any cross-run read require approval (below) and
  append a `memory_read_receipts` row (reader run/thread, memory id,
  timestamp, evidenceRef) — the blast-radius trail for later quarantine.
- **Cross-run approval mechanics (fits existing seams, no new authority):**
  approvals run through native actions, **not** the legacy `appendAudit`
  table (no thread/actor/tier, unchecked evidence): `openAction` +
  `recordVerdict` in the *destination* run/thread for the memory operation,
  actor `human:<id>` for org/promotion approvals. Cross-run grants use
  existing `createGrant` in the destination run/thread (`tool` =
  `memory:read`/`memory:write`, `pattern` = exact scope key,
  `expiresAt` required and **≤ now + 24h** at mint, human/supervisor mint
  only, evidenceRef `approval:<...>`) — grants never span runs; the source
  run’s verdict is linked from the record provenance as
  `trace:action:<sourceRun>/<sourceThread>/<actionId>`. Unapproved
  cross-run writes are rejected; unapproved cross-run reads return nothing.
- **Retrieval bounds (explicit, rejected-not-truncated):** body ≤ 8192 bytes
  UTF-8 per record; retrieval defaults `maxRecords=20`,
  `maxBytes=32768` (sum of bodies), hard ceilings `maxRecords≤100`,
  `maxBytes≤131072` per call; over-limit requests are rejected naming the
  limit. Consolidation (`agent:consolidator`) merges/narrows only, flags
  propagate, no scope elevation — promotion is a fresh cross-boundary write
  with its own approval.
- **Authority:** summaries are views over records, never authoritative; no
  memory record may override transition/store facts. Mutations pass the
  existing lease/write-gate checks.

**Consequences:** A future slice adds schema (records/transitions/receipts
tables with append-only triggers, following existing ledger discipline),
write/approve/quarantine/retrieve APIs, and migration + acceptance tests
from the SPEC packet. Owner accepts/rejects these defaults at approval;
developer owns the schema/test packet after approval. Until approved:
Proposed, no schema, no code, no memory writes.

## [ADR-033] - 2026-12-13 (P4 provider egress and metering design)

**Title:** Supervisor-mediated provider egress; worker domains keep
network-none, metering is reserve/settle plus recorded actuals.

**Status:** Accepted / Approved as the P4 egress design gate (owner
approval recorded 2026-12-13, agent-recorded per owner instruction
"Record ADR-033 Allowed/Approved"). Gateway implementation may proceed
against this design. Tracks are separate: acceptance here does not block
on linger/second-host provisioning, and neither is satisfied by it.

**Allowance (recorded 2026-12-13; amended 2026-12-16):** provider
`openrouter.ai`, model `nvidia/nemotron-3.5-lightning:free` (amended
from `meta/muse-ember-1.1:free`, which began returning HTTP 404 on
2026-12-16 after serving the Dec 14 batch; the same-named base slug
is now paid, so the owner chose a current `:free` model instead —
Gemma 4 variants were tried first the same day but their upstreams
returned sustained HTTP 429s, while Nemotron Lightning answered
correctly at $0),
endpoint `POST /api/v1/chat/completions`,
fixture-only chat calls (max output 2000 tokens/call), local cost-tokens
budget cap **1,000,000,000** tokens for the allowance period (raised
from 200,000 by owner instruction 2026-12-14), expiry
**2027-01-08T00:00:00Z** (extended from 2026-12-31 by owner decision
2026-12-27; earlier extended from 2026-12-20 by owner decision
2026-12-16). Dec 14 batch evidence was gathered under the predecessor
model and is not retroactively restated.
**Real-cost repeats executed 2026-12-16:** 8 baseline lanes × 3 reps
with live gateway calls under the amended model — 24/24 applied,
5,352 tokens, gateway medians 1.8–2.9 s (golden outcomes
offline-asserted; responses shape-checked only). Model-churn failed
attempts (retired-model 404, Gemma upstream 429s) settled 15,000
tokens across 6 cancelled intents; nothing unresolved. The
repeated-goldens-with-real-costs P4 entry item is evidenced at
baseline-lane scope; rows 4–5 remainders and full-driver repeat
rollup remain open. **Rollup 2026-12-16 (report63):** full-driver
repeats evidenced at lab scale on both hosts (greenfield ×3 VM +
×2 host1, Docker suite 19/19 both); GLM free repeat deferred —
both GLM free slugs returned sustained upstream 429s across spaced
probes while Nemotron completed 24/24 + 22/24 (second run stopped
by the provider's free-models-per-day quota, all attempts
cancel-accounted, ledger clean at 857,945). Alpha remains barred
pending report63 remaining items. Long-run scope recorded
2026-12-16: packet 65 defines the 12-domain pilot (sampling,
kill/recovery, restore rehearsal) as the next full-driver slice;
production-profile stress stays a separate activation.
**Backup-key completion
2026-12-16:** after primary-key daily-quota exhaustion, the
completion set ran on Nemotron with the owner-supplied backup key
(exported as primary for the run; loader fallback is manual-toggle
only): 24/24 first-attempt, 5,056 tokens. GLM free slugs remained
upstream-429 on both keys; GLM repeat set still deferred.
**Update 2026-12-18:** owner removed the GLM repeat set — no longer
needed; Nemotron evidence stands.
**Update 2026-12-19 (P4 entry-gate closeout):** owner confirmed (1)
Packet 64 (Pi output-path redactor/exception paths) remains deferred
until a Pi integration consumer exists and is out-of-scope for the
non-Pi P4 path; (2) Packet 65's DoD is amended from both hosts to
staging VM-only, accepting the passing 12/12 pilot and full
production-profile stress runs (PR #48 / #52) and deferring host1
pilot parity. Ongoing maintenance remains Trivy DB rollover
(`2026-12-19T19:11:35Z`) and allowance expiry (`2026-12-31`). Credentials are supplied only
supervisor-side:
`OPENROUTER_API_KEY` environment variable, or the mode-600 env file
`~/.config/loom/openrouter.env` outside the repo (fixture script resolves
env first) — never in chat, repo, store rows, or domain mounts; the key is
created/rotated by the owner in the OpenRouter dashboard. A backup key
(`OPENROUTER_API_KEY_BACKUP`, same channels, owner-supplied 2026-12-16)
is the loader fallback when the primary is absent — note the loader
cannot detect primary-quota exhaustion, so fallback selection remains
an operator decision (toggle which variable is set), not automatic
rotation: no silent account substitution (SPEC provider boundary). No other
provider, model, or destination is within this allowance. Metering
accumulates in a supervisor-chosen persistent ledger DB via
`loom gateway call` (same key resolution, key checked before any DB
creation); throwaway fixture DBs from the first two calls are not
counted against the cap. **Execution 2026-12-14:** owner-directed
repeated calls exhausted the ledger to 198,229/200,000 tokens (97
applied intents; 1 transient unknown estimate-settled and fenced in its
thread, 1 pending never-dispatched, 1 cap-denied dispatch with no
settle); further calls require a new/extended allowance and trusted
reconciliation disposition for the unknown intents.
**Review hardening 2026-12-14:** post-implementation review at
`691fa1f` required success-path metering to fail closed (strict
`recordUsage` settle, invalid usage rejected, result withheld),
`redirect: "error"` on the HTTPS transport, per-Database in-flight
reservation scoping, and persistent cross-restart receipts —
`loom gateway call` now fences on unresolved gateway intents for the
run and `loom gateway reconcile` (human actor) exposes the existing
reconciliation API; credential env files with group/world permission
bits are refused. Hardcoded fixture allowance values in the CLI remain
an accepted limitation until a second provider/model is recorded.
**Second-host decision (owner, 2026-12-14):** the P4 second host is a
long-lived Ubuntu 24.04 VM on the separate Proxmox server (direct LAN
SSH, dedicated workstation-held keypair), doubling as the P4 staging
target; provisioning packet and acceptance criteria in
`research/pi/62-p4-second-host-provisioning.md`. The gate item is met
only when the packet's qualification criteria are evidenced on the
target; VM creation is owner-executed and qualification agent-run.
**Qualification executed 2026-12-14:** headless greenfield workload,
crun + Docker channel smokes (fake transport), full gates (309 tests,
drill), fresh scan, and reboot persistence all pass on the VM
(Ubuntu 24.04, HWE kernel 7.0, crun systemd cgroup manager required,
Docker CE pinned 29.9.2). The linger/second-host P4 entry item is
evidenced; provider-backed alpha still requires the remaining P4
entry items (repeated real-cost goldens, rows 4–5 remainders,
full-driver repeats) and a live allowance.
**Hardening follow-ups dispositioned (PR #36 review, applied
2026-12-16):** sudo tightening turned out unnecessary — no NOPASSWD
grant exists on the VM (password-required verified). The system-wide
`kernel.apparmor_restrict_unprivileged_userns=0` fallback was
replaced with scoped per-binary AppArmor profiles (committed under
`research/pi/probes/p4-second-host/apparmor/`), sysctl restored to 1,
and both runtimes re-verified. Still open: rootfs rebuild
reproducibility should stop depending on the host CA bundle copy and
the live apt snapshot (pinned bundle + snapshot) at the next rebuild,
which is also when the fixable UNKNOWN `login`/`passwd` item gets
fixed by the upgrade itself.
Implementation notes carried forward: (1) concurrent gateway calls sharing
one run's cost-tokens budget must track in-flight reserved estimates
(`used + inFlightReserved + estimate <= limit`), not `budgets.used` alone;
(2) chunked prompt transport counts against its own gateway byte counter,
not `OFFLINE_DOMAIN_PROFILE.maxOutputBytes` (64 KiB), or 128 KiB prompts
would trip the control-output ceiling.

**Context:** G2/G3 closed on the offline profile (network-none). The P4
entry gate (ROADMAP) requires declared-provider fixture/repository runs
with egress and metering/cancellation design before any provider-backed
alpha claim. Host facts (2026-12-13): `pasta` present at `/usr/bin/pasta`;
`slirp4netns` absent. Existing metering primitives: admission draws via
`drawBudget` (tool-calls at relay/driver admission), `recordUsage` for
post-spend actuals (records even over cap), explicit null limits are never
treated as capped, and in-flight overshoot is recorded rather than claimed
reversible (ROADMAP P3 item 4).

**Options evaluated:**

1. **Supervisor-mediated egress (recommended).** Worker domains stay
   network-none. A host-side gateway process (supervisor-owned, outside the
   domain) holds provider credentials and brokers allowlisted calls;
   workers reach it only through the existing bounded control protocol
   (no arbitrary sockets in-domain). Metering (reserve/settle —
   `drawBudget`+`recordUsage` on the same kind would double-count, since
   both increment `budgets.used`): pre-call read-only check
   `used + estimate <= limit` (no usage row; null limit = explicit unpriced,
   never capped), then exactly one `recordUsage(cost-tokens, actual)` on
   response — estimate is caller-declared max tokens in the allowlisted
   operation schema; cancellation stops new dispatches and records
   overshoot. Credential material never enters the domain writable surface;
   every call is audit-bound to run/thread/action evidence.
2. **In-namespace NAT (`pasta`/`slirp4netns`).** Give the worker netns a
   NAT path with firewall allowlist. Simpler wiring for arbitrary tools,
   but egress policy lives in packet filtering around an untrusted worker,
   credential delivery becomes per-domain injection, and audit trails are
   weaker. `slirp4netns` is also absent on this host.
3. **Defer provider access entirely.** Keep offline profile past P4 entry;
   honest but blocks every provider-backed claim the roadmap schedules.

**Gateway caps and guards (proposed, required before implementation):**
control frames keep the existing 4 KiB/64 KiB caps and carry only call
references (callId, request hash, outcome class); provider payloads travel
gateway-side with explicit caps — request body ≤128 KiB, response body
≤256 KiB — prompt transport chunked in ≤4 KiB frames reassembled
supervisor-side and hash-bound in the outbox intent payload
(`{gatewayCallId, requestHash, allowlistOp}`; lost ack ⇒ intent `unknown`
⇒ reconcile by gateway idempotency-key lookup, mirroring demo
reconciliation). Errors returned toward worker/store are scrubbed:
auth headers and raw provider error bodies never propagate (bounded error
class/code only). Outbound HTTPS bounded by a 30 s request timeout and the
response byte cap; allowance expiry and `isKilled(runId)` are rechecked
before **every** outbound request, not only at gateway startup. Linger/
second-host provisioning is a co-required P4 entry gate alongside Option 1
before any alpha claim; neither substitutes for the other.

**Decision (proposed):** Option 1, scoped to fixture-only provider calls
under a separately recorded owner allowance (spend cap, model/provider
identity, fixture identity, expiry). Implementation requires its own SPEC
packet (gateway protocol bounds, allowlist format, credential storage rule
— OS keyring/environment on the supervisor side only, never in fixtures or
the store — cancellation/overshoot semantics, and negative tests: worker
direct-egress attempts denied, over-budget dispatch denied, overshoot
recorded not hidden). Until owner approval: Proposed, no egress code, no
credentials, no allowance consumed.

**Consequences:** P4 entry work includes gateway implementation + review,
allowance recording in decisions, and repeated goldens with real
costs/durations before any provider-backed alpha claim. Linger/second-host
provisioning remains a parallel P4 entry item, not conflated with egress.

## [ADR-034] - 2026-12-16 (P4 lab restore authority)

**Title:** Require explicit reconciliation before successor admission.

**Status:** Proposed; repository owner decision pending.

**Context & Problem Statement:** The staging `--restore-fence` rehearsal
passed 3/3. Stop-only recovery recorded `unknown` for the exact cgroup
generation. A fresh workspace lease at epoch 2 still could not admit a
successor in the same ledger. The controller crash leaves execution and
effect outcomes distinct from process drain.

**Options Evaluated:**

1. Keep the fence and stop-only contract. This preserves current behavior
   but leaves same-ledger restore unavailable.
2. Add an explicit, per-domain reconciliation operation on the trusted
   supervisor side. This gives operators a supported restore path at the
   cost of a new authority and evidence contract. Automatically clearing the
   fence on stop or lease handoff is incompatible with the existing contract.

**Decision & Rationale:** Recommend option 2 for the offline direct lab
first. An authorized human operator approves the exact domain and recorded
generation; a trusted verifier must bind controller-death and anchored
drain proof to that generation and establish that no unresolved effects
remain. A missing path, lease takeover, worker output, or an `unknown`
event alone is insufficient. Record the disposition append-only and recheck
the current binding and evidence when committing it. Reconciliation does
not launch, replay, adopt, or complete the old run. A separate launch must
still pass normal admission under the successor lease with a new domain ID.

**Consequences & Tech Debt:** Until approved, keep the current fence and
implement no runtime change. If approved, specify proof persistence across
restarts, stale and concurrent disposition rejection, unresolved-effect
refusal, and a same-ledger successor rehearsal. This lab result does not
qualify deployment backup/restore.

**Human review disposition — 2026-12-16:** Option 2 approved in direction,
conditional on the follow-on SPEC pinning dirty workspace handling,
cross-restart generation proof, separate append-only reconciliation with
lease/kill semantics, and both pending action and outbox checks. The
[activation packet](SPEC.md#offline-direct-lab-restore-activation--adr-034)
records those conditions. This does not authorize deployment or a kill reset.

**Implementation status — 2026-12-16:** Schema v13 (`domain_reconciliations`),
proof-gated `commitDomainReconciliation` (`src/store.ts`), `reconcileDirectDomain`
(`src/runner-direct.ts`, with public `reconcileDomain` removed), and the
`--restore` rehearsal (`tests/evals/p4-long-run-crash.ts`) are implemented on
`feat/p4-lab-restore` with portable gates green (319/319 tests, 96.61% funcs /
93.12% lines), checksum-verified `gitleaks 8.30.1` clean (git and dir modes),
and staging VM rehearsals passing (`--restore` and `--restore-fence` under
recorded systemd/crun/rootfs/seccomp pins). Merged in PR #44 (`427c572`);
no deployment or kill reset is authorized.

## [ADR-035] - 2026-12-19 (P4 controlled delivery Slice 1 — T-18 / R-19)

**Status:** Slice 1 merged in PR #54 (`42a838d`); Slice 2 systemd
user-service staging adapter merged in PR #55 (`8b020e9`).

**Slice 3 disposition (owner-approved 2026-12-20):** follow recommended order
**Option B → Option A**, defer **Option C**:
1. **Option B (merged in PR #56, `286d01c`):** G4 evidence map
   (`research/pi/66-p4-g4-evidence-map.md`) plus double-failed rollback
   escalation and restart-failure reconciliation drills on
   `createSystemdDeployAdapter` (live VM verified).
2. **Option A (merged in PR #57, `109ad41`):** thin `loom deploy ...`
   operator CLI over `src/deploy.ts` and `src/deploy-systemd.ts` (zero schema
   or adapter behavior changes). Live active-unit staging VM CLI rehearsal
   (R-002) passed on `109ad41` (`0c37b5372199…`, unit `active`, HTTP 200).
   G4 closure awaits explicit owner disposition following AI review draft
   `G4-20261220-01-AI-01` (`research/reviews/2026-12-20-p4-g4-gate-109ad41.md`).
3. **G4 closure packet maintenance update (2026-12-27,
   `chore/trivy-refresh-2026-12-27`):** owner directed bumping CI/host Bun to
   `1.5.0` (verified green across 334 tests; pinned container rootfs
   `0cdf75fb…` stays at Bun `1.4.4` until rebuilt so rootfs manifest and scan
   basis remain intact), extending the OpenRouter fixture allowance to
   `2027-01-08T00:00:00Z`, and folding the `2026-12-27` Trivy DB refresh
   (`a109e73f…`, 229 findings, 0 fixable, +2 unfixed MEDIUM `CVE-2026-120664`,
   2 unfixed MEDIUM→HIGH `CVE-2026-146838`) into the G4 closure packet. On
   2026-12-27, Ishan Singh approved `G4-20261220-01-AI-01` for candidate
   `109ad41…`, confirming R-003/R-004/R-005 (Low) deferred to P5 / pre-pilot
   hardening and acknowledging the 2 reclassified unfixed HIGH
   `CVE-2026-146838` (`libc-bin`/`libc6`) findings as named exceptions for
   review by 2027-01-11.
4. **Option C (deferred):** G4 is scoped to **bundle-only** swaps for the first
   supported target profile; real app SQLite migration/backup-restore adapters
   remain deferred until a target profile ships app schema migrations.

**G4 closure approval — 2026-12-27 (owner-approved, effective upon merge of
`chore/trivy-refresh-2026-12-27`):** owner approved closing **G4** under five
binding conditions:
1. **Explicit scope:** bundle-only `systemd --user` staging profile; **Option C**
   app-schema migrations remain deferred.
2. **No production extension:** closure grants zero production authority; a
   production-like pilot still needs separate explicit owner authorization.
3. **Track LOW findings into P5 / pre-pilot:** CLI `promote`, unused `confirm
   --artifact-root`, missing safe deploy diagnostics (**R-003**);
   symlink-before-restart runbook wording and `fixture:`/`synthetic: true`
   retirement (**R-004**); future multi-store `deriveCurrentDeployHash` scoping,
   terminal `verify`/`authorize` hygiene, and `defaultProbe` body drain
   (**R-005**).
4. **Preserve CVE exception review date:** `2027-01-11` for the 2 reclassified
   unfixed HIGH `CVE-2026-146838` findings (`libc-bin`/`libc6`).
5. **Merge before finalizing:** merge `chore/trivy-refresh-2026-12-27` (Bun
   `1.5.0`, OpenRouter allowance extension to `2027-01-08T00:00:00Z`, Trivy DB
   `a109e73f…` refresh, and report disposition `6c7e953`) before the G4 closure
   statement is final. P5 kickoff remains a separate action after merge.

**G4 CLOSED & P5 kickoff — 2026-12-27:** PR #59 merged at `5d1fe24` (CI green
on Bun `1.5.0`), finalizing **G4 CLOSED** for the bundle-only `systemd --user`
staging profile under all five conditions above. Owner directed starting **P5**
with the recommended sequence: **Slice 1** (merged in PR #60, `644d4d6`:
R-003/R-005 fixes + `docs/runbooks.md` incl. R-004 symlink-before-restart
guidance) → **Slice 2** (merged in PR #61, `dcbd669`: read-only
operator projections / local loopback dashboard with zero write authority) →
**Slice 3** (merged in PR #62, `399f7c6`: install/upgrade/storage-failure
drills + G5 closure packet) → **Slice 4** (merged in PR #64, `06cf4b3`:
issue #63 dashboard/docs remediation; ADR-036). `ishan-reviewer` G5 advisory
report `G5-20261228-01-AI-01` persisted at
`research/reviews/2026-12-28-p5-g5-gate-06cf4b3.md` (`CHANGES REQUESTED`,
disposition `PENDING`). Production-
like pilot remains separately owner-authorized.

**Context & Problem Statement:** With P4 entry-gate items closed/dispositioned
(PR #53, `81f9eb3`), T-18 requires R-19's five deployment gates, immutable
artifact manifests, environment separation, outbox reconciliation, paired
migration down-step enforcement, and rollback with double-failed-restore
escalation.

**Decision & Rationale (owner-approved 2026-12-19, `C / A / A / A`):**
1. Defer choosing the first real staging target (systemd swap vs rootless
   Docker on the VM) until Slice 1 merges; keep Slice 1 decoupled behind
   `DeployTargetAdapter` on a local synthetic test target.
2. Require **human-only** Gate 3 (`authorize`) for both `staging` and `prod`
   in Slice 1 (distinct from proposer on `prod`), avoiding premature agent
   delegation logic.
3. Keep Slice 1 library-only (`src/deploy.ts` + `src/index.ts`; no `src/cli.ts`
   changes) until Slice 2 reveals real staging operator flags.
4. Reuse `src/store.ts` primitives (`openAction`, `recordVerdict`,
   `recordFinish`, `enqueueOutbox`, `relayBatch`, `reconcileOutbox`,
   `writeGate`, `getKillStatus`, `grants`) with additive schema **v14**
   (`deploy_artifacts`, `deploy_chains`, `deploy_gate_events`, append-only).
   Because `outbox` enforces `UNIQUE(run_id, action_id)`, each deploy step
   opens a deterministic child `deploy-step` action (`tier: "standard"`, linked
   to the parent deploy action via `trace:link:<chainActionId>`) while the
   parent chain keeps its environment risk tier (`high-risk` / `critical`).

**Consequences & Tech Debt:** Zero staging/prod deployment or credential
authority is granted by Slice 1. Slice 2 needs a separate activation packet
once the real staging target is selected.

## [ADR-036] - 2026-12-27 (P5 Slice 4 — Issue #63 remediation)

**Title:** Redact `DashboardSnapshot` to safe allowlists and enforce loopback `Host` validation.

**Status:** Accepted — merged in PR #64 (`06cf4b3`; issue #63 closed).

**Context & Problem Statement:** Review of PRs #58–#62 (`399f7c6`, tracked in
issue #63) confirmed that `src/dashboard.ts` returned `outbox[].payload`
(containing raw user `prompt` for `fixture:gateway-call`), `leases[].workspace`,
and `domains` host paths verbatim in `/api/snapshot`, and omitted HTTP `Host`
header validation — chaining into cross-origin DNS-rebinding exfiltration.

**Options Evaluated:**
1. Return full store records from `/api/snapshot` and rely on loopback bind +
   CSP alone. Rejected: CSP does not block same-origin DNS-rebinding reads, and
   raw payload/path exposure violates `SPEC.md:934`.
2. Project `outbox`, `leases`, and `domains` to explicit non-sensitive
   allowlists (omitting raw `payload` and absolute host paths; adding a hashed
   `workspaceRef`), enforce strict loopback `Host` header validation (`403`),
   and add additive `totals`/`truncated` metadata and legacy/killed run union.

**Decision & Rationale:** Choose option 2 as the smallest complete fix closing
R-001, R-002, R-003, R-005, and R-009 without schema migrations or modifying
`src/store.ts` / `src/runs.ts` contracts.

**Consequences & Tech Debt:** Breaking change to the TypeScript shape of
`DashboardSnapshot["selectedRun"]["outbox"]`, `["leases"]`, and `["domains"]`
(no external callers exist in-repo; exported types updated in `src/index.ts`).
No measured performance delta at PR #64 time; full 100k-audit benchmark
(R-006) and HTML projection expansion (R-004) were subsequently completed in
PR #65 (`3f0c4ad`). Owner: implementing developer; review/merge remains with
Ishan Singh.

## [ADR-037] - 2026-12-29 (P5 / G5 conditional closure)

**Title:** Close G5 at private-beta ceiling using the Git-checkout (`1A`) install profile.

**Status:** Accepted — owner-approved 2026-12-29, effective upon merge of `docs/p5-g5-disposition`.

**Context & Problem Statement:** Following PR #65 (`3f0c4ad`), G5 required
recording the supported private-beta install/update/uninstall profile,
clarifying provenance of the `2.5 s` CLI orientation walkthrough, recording
Ishan Singh's owner-relayed disposition on `G5-20261228-01-AI-01`
(`06cf4b3`), and defining explicit conditions for closing G5 without implying
P6 or production authorization.

**Options Evaluated:**
1. Hold G5 open until standalone binary/tarball packaging (`1B`) and an
   unassisted blind non-author operator drill complete. Safer against packaging
   and usability unknowns, but delays private-beta closure past P5's scope
   while `1B` and non-author pilot observation belong pre-GA / P6.
2. Close G5 at the private-beta ceiling on the verified Git-checkout install
   profile (`1A`, `dcbd669` → `63253a8`, Bun `1.5.0`, `LIFECYCLE_OK`), keeping
   `1B`, Option C, and unassisted blind runbook observation explicitly deferred
   under binding conditions and preserving separate P6 authorization.

**Decision & Rationale:** Owner approved option 2 under four binding
conditions:
1. **Beta install profile:** Git-checkout with `bun install --frozen-lockfile`
   (`1A`) only; standalone binary/tarball packaging (`1B`) deferred to pre-GA.
2. **No production / P6 extension:** **Option C** app SQLite migrations remain
   deferred; **P6** production-like pilot requires separate explicit owner
   authorization.
3. **Orientation follow-through:** owner relayed that the `2.5 s` scripted CLI
   walkthrough (`88f035f`) was performed by **Ishan Singh (Principal
   Developer)** using supplied step-by-step commands; unassisted blind
   runbook-only operator observation continues as part of P6.
4. **Maintenance dates preserved:** Trivy DB `07d60aea…`
   (`2026-12-29T13:15:19Z`), OpenRouter fixture allowance
   (`2027-01-08T00:00:00Z`), and `CVE-2026-146838` exception review
   (`2027-01-11`).

**Consequences & Tech Debt:** Owner relayed *"Approved by Ishan"* on
`2026-12-29` for `G5-20261228-01-AI-01` (appended in
`research/reviews/2026-12-28-p5-g5-gate-06cf4b3.md`, no direct cryptographic
signature claimed; distinct from subsequent remediation SHAs `3f0c4ad` and
`8659960`). PR #65 merged at `3f0c4ad`; follow-up `8659960` brings `1A` and
walkthrough provenance onto the branch. No measured runtime performance delta
in this docs-only decision. Owner: project owner / Ishan Singh for merge and
upcoming maintenance refreshes. **2026-12-29 maintenance (`31ab8b6`):**
Trivy `0.77.0` DB refreshed to `bfbb0142…` (`wp1scan8`, `NextUpdate
2026-12-30T07:14:17Z`, `scan8.json` `ecfa0beb…`: 231 findings, 0 fixable;
`+2` unfixed `UNKNOWN` in `perl-base`, `2` `MEDIUM→LOW` in `libssl3`/`openssl`);
`gitleaks 8.30.1` (`451 commits`) and `bun audit` (14 packages) clean.

## [ADR-038] - 2026-12-29 (P6 private pilot activation)

**Title:** Activate P6 private pilot on non-sensitive staging targets (`2026-12-30` start).

**Status:** Accepted — owner-approved `2026-12-29` (`1A, 2A, 3A, 4A, 5=2026-12-30`).

**Context & Problem Statement:** With G5 CLOSED (`ADR-037`, PR #66 `31ab8b6`),
[ROADMAP.md §P6](ROADMAP.md) requires separate explicit owner authorization
before beginning the ≥4-week / ≥30-attempt private pilot, plus resolution of
the OpenRouter fixture allowance expiring `2027-01-08T00:00:00Z` mid-pilot.

**Options Evaluated:**
1. Hold P6 until `1B` standalone packaging and Option C app SQLite migrations
   are built. Rejected: delays the 4-week operational clock without serving the
   non-sensitive staging pilot workloads.
2. Start P6 lean on `2026-12-30` (`4-week min >= 2027-01-27`) using (1A) Loom
   itself + 1 small greenfield TS/Bun utility repo + `systemd --user` staging
   deploy target; (2A) OpenRouter free-tier fixture allowance extended through
   `2027-02-05T00:00:00Z` with hard `cost-tokens` cap; (3A) blind non-author
   runbook drill scheduled in week 1; (4A) `G4 R-003` cleanup + rootfs
   `1.4.4`→`1.5.0` rebuild folded into RC prep, keeping `1B` and Option C
   deferred past 1.0.

**Decision & Rationale:** Owner approved option 2 (`1A / 2A / 3A / 4A /
5=2026-12-30`). Keeps zero cash spend, preserves continuity with P3–P5
baselines, and enforces non-sensitive staging isolation.

**Consequences & Tech Debt:** Grants **zero production traffic, PII, secret, or
paid-billing authority**. `GATEWAY_FIXTURE_ALLOWANCE_EXPIRES_AT` extended from
`2027-01-08T00:00:00Z` to `2027-02-05T00:00:00Z` (`src/gateway.ts`). Any safety
regression pauses pilot admission via `loom kill engage`. Owner: project
owner / Ishan Singh (blind drill + RC/G6 sign-off).

**Scan refresh 2026-12-30 (`wp1scan9`):** Trivy `0.77.0` DB
`c75e2e029219c485155279b0aaa13a5056faaafc23a1349d1429d949f1337a22` (`UpdatedAt
2026-12-30T07:18:06Z`, `NextUpdate 2026-12-31T07:18:06Z`), `scan9.json`
`799d35e6d2ccaaf1b2a84bf6e92bf835adff367a56d9c9d550d492cd78d37cc2`, against
manifest `0cdf75fb…`: 239 findings (`CRITICAL: 1, HIGH: 11, MEDIUM: 108, LOW:
99, UNKNOWN: 20`), 0 fixable (`+8` unfixed `UNKNOWN` in `libssl3`/`openssl`
`3.0.22-1~deb12u2`: `CVE-2026-72896`, `CVE-2026-107495`, `CVE-2026-133887`,
`CVE-2026-136763`; `0` removed, `0` reclassified vs `wp1scan8`). Decision 1
bar still passes; `CVE-2026-146838` review date `2027-01-11` unchanged.

## [ADR-039] - 2026-12-30 (Direct-domain rootfs rebuild to Bun 1.5.0)

**Title:** Rebuild and re-pin the direct-domain `crun` worker rootfs to Bun
`1.5.0` (`30952d98…`), superseding `0cdf75fb…`.

**Status:** Accepted — executed under `ADR-038` (`4A`) RC prep.

**Context & Problem Statement:** Control plane and CI run Bun `1.5.0`, while
the direct `crun` worker rootfs (`0cdf75fb…`) stayed on Bun `1.4.4` and the
`debian:12-slim` amd64 digest moved to `sha256:89752e4ca018…`. During rebuild,
`scripts/build-direct-rootfs.ts` also revealed a single-escaped `https\?` regex
bug in its template literal that caused `sed` to skip rewriting `deb.debian.org`
to `snapshot.debian.org`.

**Decision & Rationale:**
1. Fix `sed` rewrite in `scripts/build-direct-rootfs.ts` (`sed -i -E`, proper
   escaping, skip comment lines, fail closed if any non-snapshot Debian URL
   remains).
2. Re-pin `DEBIAN_DIGEST` (`sha256:89752e4ca018819124905ecbc6990f385c0e2aab3b7cf7ccb104d7ad3fc5ab5b`),
   `APT_SNAPSHOT_TS` (`20261230T000000Z`), and `BUN_SHA256`
   (`323303f7f3d43ff465f76d452a6a3a4a95c1493f76a4441b3f819f9a4e197f63`, matching
   official `bun-v1.5.0` `bun-linux-x64.zip`
   `a88270d43012c3dd0bf41f1977af753851c383b179c889ae1dba822c43533b8e`).
3. Verify manifest `30952d987282c94444905a946cfb5635b6fa04ddfb65d5c0dbe959a1a787e321`
   across two host builds and the staging VM (`/mnt/loom-data/loom-lab/wp1h-bun150/rootfs`).
4. Preserve old rootfs `0cdf75fb…` (`/mnt/loom-data/loom-lab/wp1h/rootfs`) for
   instant rollback. Keep `tests/fixtures/runner-access-worker.ts` and
   `tests/evals/runner-domain.ts` at `1.4.4` until the Docker `LOOM_LAB_IMAGE`
   is separately rebuilt and verified.

**Verification:** Trivy `0.77.0` offline scan `wp1scan10` (DB
`c75e2e029219c485155279b0aaa13a5056faaafc23a1349d1429d949f1337a22`,
`scan10.json` `35f15824458acbf99eabe5e264587ede38fa5309cf294d7a51f489cbfc1cc1de`):
239 findings (`CRITICAL: 1, HIGH: 11, MEDIUM: 108, LOW: 99, UNKNOWN: 20`),
0 fixable (`0` added/removed/reclassified vs `wp1scan9` in PR #70). Live `crun`
`greenfield-driver.ts` (`LOOM_LAB_CGROUP_MANAGER=systemd`, seccomp canonical
`ecae3b49b7034094d4f937d0e82bfe1bfa54d97856cc851d858b5736c009124b` — WP-1b
adapted; re-qual with WP-1f minimized `4d3230dc…` pending): `failure: null`,
`stopped: true`, `candidateShaOk: true`, `notesShaOk: true`,
`candidateUid/Gid: 165531`.

**Consequences & Tech Debt:** Because the prior `https\?` bug caused `sed` not
to match, the `2026-12-16` `0cdf75fb…` build (`744a6ed`) pulled live
`deb.debian.org` rather than `20251216T000000Z` (reproducing only same-day).
Minimized seccomp `4d3230dc6a11ce195e6659118816b236a66d2775ec1616b79a4bb962b8cdaa7c`
(`profile-rec.json`) was qualified on `30952d98…` **`2027-01-01`**
(`greenfield-driver.ts`, `LOOM_LAB_CGROUP_MANAGER=systemd`: `failure: null`,
`stopped: true`, `candidateShaOk: true`, `notesShaOk: true`,
`candidateUid/Gid: 165531`), closing that caveat. Docker `LOOM_LAB_IMAGE`
alignment (currently `1.4.4`, not running on VM during these sessions) remains
pending. `CVE-2026-146838` review date `2027-01-11` and Decision 1
zero-fixable-CRITICAL/HIGH bar are unchanged.

**Scan refresh 2027-01-01 (`wp1scan11`):** Trivy `0.77.0` DB
`8fc6aee6ac06632189d18e6b1a30ded7aec23b5baca0c7223c8a9976ed11a135` (`UpdatedAt
2026-12-31T07:08:14Z`, `NextUpdate 2027-01-01T07:08:14Z`, `DownloadedAt
2027-01-01T11:09:10Z`), `scan11.json`
`ff7696760f26fd1c340eedfb58b12e407fc089466ccdd12003a28e09bace38cb`, against
manifest `30952d98…`: 239 findings (`CRITICAL: 1, HIGH: 11, MEDIUM: 116, LOW:
99, UNKNOWN: 12`), 0 fixable (`0` added/removed, `8` reclassified
`UNKNOWN → MEDIUM` in `libssl3`/`openssl` `3.0.22-1~deb12u2`:
`CVE-2026-72896`, `CVE-2026-107495`, `CVE-2026-133887`, `CVE-2026-136763` vs
`wp1scan10`). Decision 1 bar still passes; `CVE-2026-146838` review date
`2027-01-11` unchanged.
