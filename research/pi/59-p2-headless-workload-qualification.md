# P2 — Named headless target + representative offline workload (plan step 2)

Slice **2026-12-12**, G2-closure plan step 2. Lab-only harness derived
from `tests/evals/runner-direct.ts` (kept under `/tmp/opencode/labrec2/`
for this run; core driver unchanged).

## Named target profile (this host, sessionless execution)

- Kernel `7.3.6-17-omarchy`, rootless `crun` 1.31, cgroup v2 delegated
  `app.slice` via the user systemd manager, network-none namespaces,
  pinned rootfs `9f233466…` + seccomp `4d3230dc…`.
- Execution: `setsid env -i` (only PATH/USER/HOME + `LOOM_LAB_*` pins),
  no controlling terminal. This qualifies *sessionless execution*, not a
  distinct server: `loginctl` Linger=no, so the user manager still comes
  from the graphical session. A true headless target needs linger or a
  system service and ideally a second host — blocker 3 remains open
  beyond this evidence.
- Scan basis at run time: Trivy DB `d6256f91…`, NextUpdate
  `2026-12-13T07:06:32Z` (still valid; earlier “expired” notes in
  summaries were a misread of the date).

## Representative workload

Cooperative worker (fixture protocol): heartbeat descendant spawned on
`start`; pre-`ready` confinement probes recorded to `result.json`;
candidate written (0640) and SHA-proposed; owned stop kills heartbeat.

Result verbatim (exit 0, no leftover leaf):

```json
{"failure":null,"stopped":true,"candidateShaOk":true,"candidateUid":165531,"candidateGid":165531,"events":["admitted","created","started","stop-requested","stop-requested","unknown"],"checks":{"inputWriteDenied":true,"rootfsWriteDenied":true,"networkError":"ECONNREFUSED","networkDenied":true,"candidateSha256":"739879522c8546d8e01de6d33b0d0ef7142ba3286b207251aff1bf31c761599a"}}
```

Proven on this target/sessionless profile: read-only input+rootfs write
denial, network denial, descendant cleanup via anchored stop proof,
hash-bound candidate accepted host-side, kill via owned stop. Restart
semantics rest on the WP-2b-9 recovery lab (controller `-9` +
`recoverDirectDomain`) and portable tests, not this run. Effect-policy /
redactor corpus items remain framework-core (G1) evidence, unchanged.

## Disposition

Step 2 evidence recorded for the named sessionless profile. Open:
linger/system-service provisioning, second-host diversity, egress
decision (blocker 4), provider step/gate decision (blocker 5). G2
unchanged.
