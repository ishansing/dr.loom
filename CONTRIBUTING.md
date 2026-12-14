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

Open PRs against `master` using the PR template. Every PR carries at
least five commits (owner preference, 2026-12-14) — verify with
`git log --oneline origin/master..HEAD | wc -l` before opening it.
Natural splits that reach five without padding: failing tests,
core implementation, integration/callers and fixtures, hardening or
error-path fixes, and docs/evidence (SPEC/ADR records). Size task
packets accordingly instead of landing one squashed change.
Include SPEC/ADR links, exact
verification commands and results, known limitations, risk and rollback.
Governance, schema, security, dependency and CI changes need maintainer/human
review; an AI review is advisory only. Publishing issues, pushing, deploying,
merging or advancing a phase each needs its applicable authorization — none is
implied by an open PR.

Larger features and research start as a SPEC change in a PR, not as a bare
issue. Use the bug template only for defects with a sanitized reproduction.

## Secrets and evidence hygiene

- Never paste credentials, tokens, raw `.env` values, caches, private logs or
  customer data into issues, PRs, fixtures or commits.
- Use minimal synthetic inputs and throwaway state (for example under
  `/tmp/opencode` on this project's Linux lab hosts).
- Redact before exposure; when a check cannot run, record it as not run with
  the reason instead of substituting a weaker informal check.
