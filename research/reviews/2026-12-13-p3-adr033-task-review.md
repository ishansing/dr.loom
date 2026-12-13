# Human review: ADR-033 revision requirements + P3 polish — 2026-12-13

Source: owner review message 2026-12-13 covering ADR-033 (`5e574be`/`0747112`/
`9982335` master) and P3 implementation through `e35a773`. Recorded by agent;
fixes applied in the same commit as this file. Human disposition fields for
prior AI reports were signed 2026-12-12; this record is the owner's later
review text.

## 1. ADR-033 review — KEEP Proposed until fixed

Direction endorsed (worker domains network-none behind host-side supervisor
gateway). Four design issues required in ADR-033 + SPEC packet before approval:

1. **cost-tokens double-count**: `drawBudget` + `recordUsage` both increment
   `budgets.used`; estimate+actual would sum (~50% premature exhaustion).
   Fix: reserve/settle — read-only `used + estimate <= limit` pre-check, one
   `recordUsage(actual)` post-response.
2. **Control caps reject real payloads**: existing 4 KiB frame / 64 KiB output
   caps vs real provider payloads. Fix: explicit gateway caps separate from
   control frames; specify outbox wrapping for lost-ack reconciliation.
3. **Unspecified guards**: error redaction (auth headers/provider bodies),
   explicit HTTPS timeout + response byte cap, per-request allowance-expiry
   and `isKilled` rechecks.
4. **Linger/second-host**: keep explicitly gated alongside Option 1 before
   any alpha claim.

## 2. P3 implementation review — ACCEPT/SHIP e35a773 (offline profile)

Verified baseline at `e35a773`: lint (58 files), typecheck, 260 tests,
drill 17/17. Minor polish items:

1. `completeTask` bypasses claim `maxParallel`/`deadlineMs` for unclaimed tasks.
2. CLI task errors collapse to generic message (not in safeErrors/prefixes).
3. `taskDepth` shared-seen-set instead of memoization.

## Fixes applied (this commit)

- ADR-033 + SPEC P4 packet: reserve/settle metering, gateway caps
  (128 KiB request / 256 KiB response; hash-bound intent payload +
  idempotency reconciliation), redaction/timeout/per-request rechecks,
  linger co-required gate language.
- `completeTask`: unclaimed completion past deadline denied (claimed-before-
  deadline completion still allowed); test-first.
- `taskDepth`: memoized DFS with stack guard.
- CLI: task error prefixes surfaced (deadline/parallelism/segregation/etc.);
  past-deadline claim denial asserted by message.

G3 remains closed (offline profile) per 2026-12-12 recording; P4 entry
items stay gated on ADR-033 approval + allowance.
