# Contributing to Loom

This guide covers human contributors and coding agents/harnesses. It supplements
[AGENTS.md](AGENTS.md), which remains the canonical safety and execution
playbook. If this guide and `AGENTS.md` disagree, follow `AGENTS.md` and fix the
contradiction in the same PR.

## Start here

1. Read [AGENTS.md](AGENTS.md), the active phase in [SPEC.md](SPEC.md), relevant
   [ADRs](decisions.md) and [ROADMAP.md](ROADMAP.md).
2. Sync first: check branch, status and baseline; preserve unfamiliar changes.
3. For a new phase/scope, update all seven active SPEC sections before code.
4. Record significant dependency, authority, boundary or verification decisions
   as a new ADR before implementation obscures the alternatives.

## Branches and worktrees

- Base work on `origin/master`, never directly on `master`/`main`.
- Use one branch and one worktree per task: `feat/<scope>`, `fix/<scope>`,
  `chore/<scope>`, `docs/<scope>` or `test/<scope>`.
- **One writer per worktree.** Parallel agents must not share a checkout.
- Do not reset, stash or discard another contributor's work. If the tree is
  dirty, stop and hand off instead of cleaning it silently.

## Roles for multi-agent work

| Role | Owns | Must not |
| --- | --- | --- |
| Integrator (parent/maintainer) | Branch/PR, SPEC, ADRs, roadmap, CI, integration, final gates | Delegate final sign-off to a subagent |
| Writer agent | One task packet in its own worktree, with an explicit path allowlist | Commit/push/publish or edit shared governance unless expressly assigned |
| Researcher/explorer | Read-only evidence from a fixed revision | Edit files, run the system under test, or present search hits as shipped support |
| Reviewer | Advisory findings on a fixed SHA with supplied evidence | Impersonate a human approver or grant phase/release authority |

Built-in OpenCode `explore`/`general` agents and the project `ishan-reviewer`
fit the researcher/reviewer roles. Do not add harness-specific rule copies;
point every harness at `AGENTS.md`.

## Shared-file ownership

Only the integrator edits these without an explicit reservation in the task
packet: `SPEC.md`, `decisions.md`, `ROADMAP.md`, `package.json`, `bun.lock`,
`.github/workflows/`, schema/store migrations and public exports
(`src/index.ts`). Two tasks that both need a shared file are serialized through
the integrator, not edited in parallel.

## Task packet

Every writer/researcher task names:

```text
Objective:
Baseline SHA / branch / worktree:
Allowed paths:
Forbidden paths:
SPEC sections / ADRs:
Acceptance checks (exact commands):
Evidence to return (diff, red/green output, limits):
Handoff owner:
```

Completion means every allowed path is accounted for, every required check was
run or explicitly reported not-run, and unresolved risks are named. Subagents
return evidence to the parent; the parent verifies it before integration.

## Change workflow

1. **Discover** callers, tests, fixtures, config and exports before editing.
2. **Test first** for bugs and non-trivial behavior: smallest failing
   acceptance/regression test, confirmed red before the fix.
3. **Implement** in the responsible existing layer; update all callers/fixtures.
4. **Gatekeep** in order with package scripts: lint → strict typecheck →
   unit/integration/E2E and coverage → security/dependency review. Never turn a
   skipped or unavailable required check into a pass.
5. **Sign off** by recording exact commands/results/limits in SPEC, updating
   ADRs where required, and reviewing the full diff. Use Conventional Commits
   (`feat(scope):`, `fix(scope):`, `test(scope):`, `docs(scope):`,
   `chore(scope):`).

## Tests: portable vs lab-gated

Portable gate (safe default, used by CI):

```sh
bun install --frozen-lockfile
bun run lint
bun run check
bun test
bun run drill
bun audit   # no auto-fix, no --latest
```

Lab-gated evals (`tests/evals/runner-domain.ts`,
`tests/evals/runner-preflight.ts`) require explicit private `LOOM_LAB_*`
endpoint/mount/image/state values. Only the integrator runs them, with dedicated
private state, one at a time. Never use shared/default lab state in parallel and
never commit lab values or raw logs.

## Pull requests

These rules bind every human contributor, agent, delegated worker and
integrator. A task packet may narrow ownership or add gates; it cannot waive
these rules unless the repository owner or designated human maintainer records
an explicit exception for that task.

### Commits

- Use a task branch/worktree and the Conventional Commit format listed above.
  Each commit must be a coherent, buildable, independently reviewable change;
  keep unrelated work separate and include only task-owned files.
- Do not use empty, cosmetic, duplicate, or artificially split commits to meet
  a count. Do not rewrite or discard another contributor's commits.
- Before opening a PR, the branch must contain **at least five meaningful
  commits** beyond its target base. Verify the base and count with
  `git log --oneline <target-base>..HEAD`. Plan the task packet around natural
  units (for example tests, core behavior, integration, hardening, and
  documentation/evidence). If five genuine units do not fit the task, stop and
  obtain a written owner/maintainer waiver before opening the PR; record its
  reason and scope in the PR. Never pad to pass the gate.
- Follow [AGENTS.md](AGENTS.md#execution-loop) for end-of-task commits.
  Delegated workers without commit authority hand off their verified diff to
  the integrator. Commit authority does not authorize pushing, opening a PR,
  merging, deploying, or changing phase.

### Pull requests

- Open against the agreed target branch (normally `master`) only when authorized.
  Use the PR template and include: objective/scope, linked SPEC/ADR, notable
  design choices, exact checks and results, unavailable checks, risks/limits,
  rollback, and any waiver. Link evidence to the reviewed commit range.
- Before opening and before requesting final review, verify the target base,
  five-commit minimum (or recorded waiver), clean intended diff, no accidental
  secrets/private evidence, and current required checks. Re-run checks after
  resolving review comments or rebasing; report the resulting head SHA.
- Request a qualified human review for governance, schema/migrations, security,
  dependencies, CI, public contracts, and other high-impact changes. AI review
  is advisory and never counts as human approval. The author must resolve or
  explicitly disposition every blocking comment; do not self-approve.
- Keep PR scope stable. Scope changes that affect authority, security, data,
  billing, compatibility, or rollback require the appropriate SPEC/ADR update
  and human decision before implementation.

### Merge and release

- Only an explicitly authorized human maintainer may merge. Agents and
  contributors may prepare, review, and report a merge-ready PR; they do not
  merge, bypass branch protection, dismiss required reviews, or treat silence,
  an open PR, a green bot, or a prior task authorization as merge approval.
- Merge only the reviewed head SHA after required CI is green, required human
  approvals are present, all blocking comments are resolved, the target/base is
  current, and the PR description and evidence are complete. A failed, skipped,
  stale, or unavailable required check blocks merge unless the owner/maintainer
  records an explicit, scoped exception before merging.
- Use the repository's protected merge method and preserve the PR's reviewable
  commit history where supported. Never force-push shared branches or rewrite
  commits after approval without invalidating approval and re-running affected
  review/check gates.
- Merge is not deployment, publication, phase advancement, or production
  authorization. Each is a separate, explicit decision. After an authorized
  merge, verify the resulting target commit and report the merge SHA and any
  follow-up work.

Pushing, publishing, deploying, merging or advancing a phase each requires its
own applicable authorization; none follows implicitly from another.

Larger features and research start as a SPEC change in a PR, not as a bare
issue. Use the bug template only for defects with a sanitized reproduction.

## Secrets and evidence hygiene

- Never paste credentials, tokens, raw `.env` values, caches, private logs or
  customer data into issues, PRs, fixtures or commits.
- Use minimal synthetic inputs and throwaway state (for example under
  `/tmp/opencode` on this project's Linux lab hosts).
- Redact before exposure; when a check cannot run, record it as not run with
  the reason instead of substituting a weaker informal check.
