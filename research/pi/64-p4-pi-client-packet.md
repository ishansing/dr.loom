# P4 — Pi worker client + output handling packet (design only, 2026-12-16)
## Pi worker client + output handling packet (design only, 2026-12-16)

1. **Objective/scope.** When a Pi-based worker is integrated, it must
   reach providers **only** through the existing domain channel and
   its output must be treated as untrusted data through Loom's
   fail-closed output path. This repo currently contains no Pi code;
   this packet scopes the future integration surface without
   changing any current behavior or claiming Pi conformance.
2. **Environment/upstream.** Pi SDK remains uninstalled in this repo
   per ADR-010/026-era decisions; any adoption re-pins deliberately
   with its own review (startup/extension/import paths, settings
   loaders, cache warming) before code. The channel assumptions
   (frame caps, hash-bound requests, artifact delivery) are the
   already-qualified direct/Docker supervisor mechanics.
3. **Architecture (planned, no code in this packet).** An in-domain
   client shim encodes gateway frames (reuse
   `gatewayRequestFrames` semantics) and reads result artifacts;
   it holds no credentials, URLs, model names, or estimates.
   Supervisor-side, provider responses land as workspace artifacts
   and enter the candidate path only after: byte-cap enforcement
   (existing), artifact hash verification against the result frame
   (existing channel), secret-pattern scrubbing with denial on
   scrubber failure (fail-closed, never raw passthrough), and the
   existing verifier/candidate gates. Pi prose/tool output inside
   the domain is untrusted instructions-wise: instruction-bearing
   content can only enter governed memory via the ADR-032
   classification gates, never directly into tasks or completion.
4. **Test matrix (future, test-first at activation).** Worker
   completes an echo op end-to-end through the shim; oversized or
   hash-mismatched response artifacts withheld (candidate fails
   closed); secret-shaped artifact content denied with pattern
   class only (no matched text in logs); verifier/redactor throw
   paths leave task incomplete (no partial completion); kill
   mid-call fences dispatch and records the in-flight outcome;
   no ambient autoload/MCP/settings side channels in the domain
   profile (startup conformance checks per SPEC boundary 5).
5. **Security/observability.** Credentials remain supervisor-side
   (env/env-file resolution); domain env/mounts stay credential-free
   and network-none. Every transfer binds run/thread/action
   evidence refs; scrubber denials log pattern class + artifact
   hash only. SPEC boundaries 4 (fail-closed output) and 5
   (explicit startup/channels) are the governing requirements.
6. **Blast radius/rollback.** Additive shim behind the existing
   op registry (default deny); removing Pi integration removes the
   shim and its profile entries. No store schema change anticipated.
7. **Definition of done (future slice).** SPEC seven-section
   activation with pinned Pi revision; red tests first; lint/
   typecheck/coverage/drill/audit/gitleaks gates; fake-transport
   E2E in both runtimes, then one bounded live call only under a
   recorded allowance. This packet authorizes no Pi adoption or
   code by itself.

**Disposition (2026-12-19, reaffirming 2026-12-17):** Owner confirmed
that Pi adoption remains deferred until a real Pi integration consumer
exists. This packet is explicitly out-of-scope for the non-Pi P4 path
and does not block non-Pi P4 controlled-delivery work; no speculative
shim, redactor, or Pi SDK dependency is built here. Any future Pi
integration must reopen this packet with a pinned revision and a
seven-section `SPEC.md` activation before code.
