# P2 — G2 step-8 decision brief (provider runs vs gate revision)

Owner decision brief **2026-12-12**, G2 plan step 3. Advisory only: this
brief decides nothing and authorizes no provider, credential, spend, or
egress effect. Live providers remain disabled.

## Context

ROADMAP P2 ordered-work step 8 requires running the declared provider
against an isolated fixture, then a disposable representative repository
(ROADMAP.md:526–527), and the G2 exit text requires the first usable
slice including kill/restart on the actual supported backend
(ROADMAP.md:537–539). Current evidence (reports57–59) qualifies the
direct-`crun` profile offline only: network-none namespaces, no
allowlisted egress (undecided; `pasta` present locally, `slirp4netns`
absent), no provider credentials, no spend. Blocker 5 in packet58 is
exactly this gap.

## Options

1. **Authorize bounded provider runs (keep gate text).** Owner separately
   authorizes: fixture-only provider calls under a stated allowance,
   credential delivery that never enters the domain writable surface,
   and the minimal egress path those calls need (decides blocker 4 for
   that path). Work includes egress implementation + review before any
   call. Largest scope; first real-provider evidence; spend risk bounded
   by the authorization.
2. **Revise the G2 gate to the offline direct profile (recommended).**
   Owner amends ROADMAP/G2 exit text: G2 = offline direct-profile
   qualification (reports57–59 evidence class: containment, anchored
   stop/recovery, hash-bound candidate, sessionless target), with
   step 8 provider runs moved to the P3 entry gate where egress +
   provider access are designed together. No silent waiver: the
   amendment text itself is the decision, and packet58's mapping is
   updated to match.
3. **Hold.** Leave G2 open indefinitely on step 8. Preserves the status
   quo; blocks the 0.1 alpha label despite offline evidence.

## Recommendation

Option 2, because the direct profile is network-none by construction:
bolting provider egress onto it for one fixture run creates a second,
throwaway network path to review, while P3 must design provider access,
metering, and cancellation anyway. Option 1 remains valid if the owner
wants real-provider evidence sooner and accepts the egress scope.

## Owner decision — 2026-12-12

Owner chose **Option 2** (recommended path): ROADMAP amended so G2 closes
on the offline direct profile and step-8 provider runs move to the P3
entry gate. Companion decisions: linger/second-host provisioning deferred
to P3/staging; recovery trust boundaries accepted as implemented. No
provider/egress authorization granted. Final G2 closure recording follows
re-review of the amended revision.

## Needed from owner (satisfied 2026-12-12)

Owner recorded Option 2 above (amendment text approved and applied to
ROADMAP in `50801a3`). Earlier pending state (“blocker 5 open”) is
superseded by the owner-decision section above; providers remain
disabled and no egress work is authorized.
