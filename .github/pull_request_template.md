## Summary

<!-- What changes and why. Link the SPEC work package / issue / ADR. -->

## SPEC / ADR

- SPEC sections updated:
- ADR added/updated (or why none is needed):
- Roadmap/gate impact:

## Verification

<!-- Exact commands and results. Mark anything not run as NOT RUN with the reason.
     Never report a skipped/unavailable check as a pass. -->

- [ ] `bun run lint` —
- [ ] `bun run check` —
- [ ] `bun test` —
- [ ] `bun run drill` (or N/A: reason) —
- [ ] `bun audit` (or N/A: reason) —
- [ ] Lab-gated evals (or N/A: portable-only change) —

## Risk and rollback

<!-- Blast radius, data/authority impact, and how to revert safely. -->

## Checklist

- [ ] At least five commits against `master` (verified via `git log --oneline origin/master..HEAD | wc -l`); no empty padding commits.
- [ ] No secrets, credentials, raw env values or private logs included.
- [ ] Tests/fixtures updated for every behavior change.
- [ ] Docs updated where commands, files or contracts changed.
- [ ] No phase, release or production authority claimed beyond the linked gate.
