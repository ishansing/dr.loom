# P2 — Default-derived locator diagnostic

Checked **2026-10-30** after owner “commit and continue”. Research28's discovery
refusal was committed as `f9d13b4`; this separate attempt preserves it.
**Outcome: blocked before PID-content reading, at `single-locator-file`.** The
generic refusal also exposed a private collector error-classification defect,
reproduced and corrected in an offline copy only. No live retry followed.

## Approved uncertainty and unchanged limits

Owner selected the next option from
[research28](28-p2-approved-locator-discovery.md): one default-derived candidate
diagnostic despite explicitly unknown startup configuration history. Only a
currently missing, non-explicit default config path with observed RootlessKit
defaults and no explicit exec-root may proceed. Absence is not evidence that the
default configuration was active at startup or that the daemon uses this runtime.

The source formulas remain those in
[research27](27-p2-containerd-locator-contract.md). Reanchor the same endpoint,
daemon/proc/pidfd/root view and expected archive ELF bytes; rederive from actual
bounded filtered launch inputs, never reuse a historical PID/path. No new source
fetch, package download, provider/SDK, worker/shim/runc inspection, task/child walk,
signal, permission change or runtime/container/mount lifecycle.

## Small reader change and test-first evidence

New private0700 key `containerd-default-locator-1sxgbikd` copies the previous
collector, reader, pure helpers and verified-member input. Original sources/results
remain immutable. Intended synthetic acceptance fails with ENOENT before the
missing-default handling is implemented; no runtime access during this test.

The responsible anchored path walker now optionally returns a missing-component
sentinel, retaining its trusted parent and preceding directory FDs. Only the
eligible default-config resolution uses this option. Explicit config, permissions,
ACL/ownership/write-authority checks, symlinks and every locator/candidate check
remain strict. Final rechecks must find the same trusted chain and still-missing
component; appearance or changed parents block. No alternate path is tried.

Offline tests pass intermediate/leaf absence, appearance, unsafe/changed parent,
explicit-config/default eligibility and symlink refusals plus all prior parser,
PID/regular-file/hardlink/FIFO/ACL/size/change and identity/hash tests. Compile and
pinned secret preflight pass. AST comparison confirms the executed collector
changes only its default-config conditional; reader changes only the path walker,
missing recheck, eligibility helper and tests. Other safety/timeout guards match
the prior collector. No application/probe/dependency/config/CI changes.

## Actual command and refusal

`python3 -I -B <evidence>/check.py` exits **2**, one socket connection, zero daemon
HTTP requests:

```json
{
  "result": "blocked",
  "stage": "single-locator-file",
  "reason": "metadata-shape",
  "launchMetadataRead": true,
  "launchInputsParsed": true,
  "rootlessDefaultsObserved": true,
  "execRootSource": "conditional-default",
  "defaultConfigurationCurrentlyMissing": true,
  "startupConfigurationHistoryUnknown": true,
  "effectiveStartupConfigurationProven": false,
  "locatorRead": false,
  "httpRequests": 0,
  "workerShimRuncInspection": false,
  "nativeObserverOrLifecycle": false,
  "atomicHandlerOrProcPidfdBindingProven": false,
  "containerdClientSelectionProven": false,
  "activeFullRuntimeChainProven": false
}
```

The command reaches locator path resolution/authority checks but never calls its
PID-content reader. It may have opened directory/file metadata before refusing;
the exact failing component and original exception subtype were not retained.
Do not infer a missing locator, malicious file, permission defect or specific
owner/mode/ACL failure from this result. No runtime candidate/executable/pidfd/
namespace access occurs, and final complete identity revalidation is not reached.
All collector-owned handles close. Both earlier thread refusals and the discovery
refusal stay unchanged; this is not a runtime-selection or admission pass.

## Offline error-classification defect

`classify.py` injects a synthetic reader `Blocked("filesystem-authority")` at the
actual collector catch boundary. Socket/open calls are mocked and asserted unused.
It deterministically fails the intended assertion because the executed collector
reports `metadata-shape`; repeat reproduces the same result without live IO.

Confirmed cause: collector and reader independently `runpy`-load `helpers.py`,
creating distinct `Blocked` classes. Reader refusals satisfy `ValueError` and are
caught, but fail the collector's `isinstance(error, Blocked)` check. This is a
loss of precise refusal reporting, **not a fail-open bypass**. It does not recover
the actual live exception or prove that the synthetic filesystem refusal was the
live cause. No additional live observation is used to guess that cause.

Preserve executed `check.py`; make `offline-check.py` reuse the reader's already
loaded helper namespace. This is the only AST change in the corrected copy.
The real-boundary regression then passes reader/helper structured refusals, safe
generic ValueError handling and errno-only OSError handling; full offline safety
tests also pass. The corrected copy has **not** been run against the daemon and
is not a newly qualified live collector. No debug/raw runtime logging is added.

## Disposition and evidence

The one newly approved attempt is consumed. Pause rather than automatically run
the corrected collector, relax trust checks or try another locator. Any further
live attempt needs separate owner scope and the offline classification correction;
first retain this original refusal and unknown-cause limitation.

Private0600 artifacts retain original/new source/input hashes, intended red/green,
executed command/result, offline diagnosis/regression/correction and sanitized
logs. Raw argv/environment/configuration, paths and numeric PIDs are not persisted.
Final scoped checks pass: four document/22 private-text pinned secret scans,
43 local links/anchors, governance/protected input/review identities, original
evidence and source/red/command/result/correction hashes, private modes, offline
compile/regression and whitespace. Full diff reviewed; final document hashes
retained privately. Live exit2 remains blocked and its exact refusal unknown.
New report/contract/SPEC/ADR notes remain uncommitted.
Application/native/coverage/drill/dependency reruns are N/A to this private
diagnostic/document slice, not fresh passes. No push/publication or G2/phase,
completion/quiescence/reuse/reset authority. Startup configuration/client selection,
PID/file ABA and proc/pidfd/socket-handler atomicity remain unproved.
