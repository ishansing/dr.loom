# Loom

Loom is a mechanical enforcement harness for the idea-to-production framework.
The framework owns what skills do and how they compose; Loom owns authoritative
execution state, grants, leases, audit and completion. It is built over upstream
Pi rather than as a fork, with Loom's safety boundaries kept outside the agent
execution environment.

> **Status:** internal `0.1.0` scaffold. G1 core/synthetic conformance is closed
> in its recorded scope. P2 isolated execution is still in progress and G2 is
> open; do not treat this repository as production-ready or as providing live
> provider execution.

## Prerequisites

- Linux x64
- [Bun](https://bun.sh) 1.4.4
- Git

No production credentials or provider accounts are needed for the portable
checks below.

## Quick start

```sh
bun install --frozen-lockfile
bun run lint
bun run check
bun test
bun run drill
```

`bun run start -- --help` shows the current CLI surface. The package is marked
`"private": true` and is not published as an npm package.

## Tests

- **Portable gate (default/CI):** lint, strict typecheck, `bun test`, the
  synthetic operator drill (`bun run drill`) and `bun audit`. These tests use
  temporary synthetic fixtures and do not need a container lab.
- **Lab-gated evals:** `tests/evals/runner-domain.ts` and
  `tests/evals/runner-preflight.ts` require explicit private `LOOM_LAB_*`
  endpoint/mount/image/state values. Run them only through the integrator with
  dedicated private state; never point them at shared or default state and never
  commit their values or raw logs.

## Documentation map

| Document | Use it for |
| --- | --- |
| [SPEC.md](SPEC.md) | Canonical requirements and the active phase specification |
| [ROADMAP.md](ROADMAP.md) | Milestones, gates and sequencing |
| [decisions.md](decisions.md) | Append-only architecture decision records (ADRs) |
| [AGENTS.md](AGENTS.md) | Canonical agent/human engineering playbook and safety loop |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Branches, worktrees, task ownership, PR evidence and multi-agent workflow |
| [docs/cli.md](docs/cli.md) | Current CLI contract |
| [docs/g1-closeout.md](docs/g1-closeout.md) and [docs/p2-runner-kickoff.md](docs/p2-runner-kickoff.md) | G1 closeout record and P2 kickoff/baseline |

Historical research lives under `research/`; it is evidence, not current build
state and does not override the active request or SPEC gates.

## Safety rules

- Read `AGENTS.md`, the active SPEC phase and relevant ADRs before editing.
- Keep secrets out of prompts, fixtures, commits, PRs and logs; use synthetic
  inputs and throwaway state.
- AI reviews and green checks do not replace human disposition, phase gates or
  the independent verification Loom requires before completion.
- See [LICENSE](LICENSE).
