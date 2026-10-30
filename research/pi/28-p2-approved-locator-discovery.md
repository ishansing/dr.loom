# P2 — Approved self-discovered locator attempt

Checked **2026-10-30**, following plan commit `b15b72b` and owner “start”.
**Outcome: blocked during daemon-configuration discovery (`ENOENT`).** The
anchored daemon-root view is accessible and filtered launch inputs were parsed,
but no PID file or containerd candidate was read. No alternate path or retry ran.

## Authorization and scope

Owner approved narrow read-only effective exec-root/filesystem-view discovery,
then one bounded PID-file read and existing guarded candidate identity checks.
This replaces the [plan's](27-p2-containerd-locator-contract.md) owner-supplied-path
prerequisite for this attempt only. It does not authorize a broad process walk,
permission changes, worker/shim/runc inspection, signals or runtime lifecycle.

Two staged commands use the existing selected rootless socket and expected
verified dockerd bytes: a daemon-root capability preflight, then discovery with
at most one derived locator/candidate. Both use zero HTTP requests to the daemon;
each opens one socket connection. No task/child enumeration runs. The earlier
[64-bound](25-p2-daemon-containerd-association.md) and
[256-bound](26-p2-daemon-containerd-retry.md) failures are unchanged.

## Source and discovery contract

Existing pinned Moby path/writer evidence remains in research27. Six additional
bounded source/index requests at commit
`0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c`, all HTTP200 with identity encoding and
redirects disabled, establish the missing default-input semantics:

- [`RunningWithRootlessKit`](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/internal/rootless/rootless.go)
  tests whether actual `ROOTLESSKIT_STATE_DIR` is nonempty.
- [`init` / daemon flags](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/docker.go)
  set `honorXDG` from that predicate and expose `--config-file`.
- [`newDaemonOptions`](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/options.go)
  initializes the default daemon-config path.
- [`getDefaultDaemonConfigFile`](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon_unix.go#L25-L45)
  uses the XDG config home in RootlessKit mode, otherwise `/etc/docker`.
- [`GetConfigHome`](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/pkg/homedir/homedir_linux.go)
  uses nonempty `XDG_CONFIG_HOME`, otherwise the user's home plus `.config`.
  Upstream can consult the user database if HOME is unset; this collector instead
  refuses that case without additional lookups.

The six requests comprise the rootless helper, one narrow command-directory
index, and four command files (including the small Unix entry wrapper). Source
text is never executed; the reviewed bounded reader limits each body to256KiB+1
and refuses oversize. Prior researcher collection exceptions remain in research27.

The private collector borrows the previous daemon/expected-ELF/proc/pidfd guards.
After anchoring its daemon root, it checks trusted ownership/modes/ACLs and the
user-namespace root mapping. Bounded64KiB command-line/environment reads remain
only in memory. Only exec-root/config-file/mode/default inputs are retained for
computation; raw metadata, values, paths and PIDs are never emitted or persisted.
Unknown/ambiguous flag forms, duplicates, relative paths and external/embedded
selection refuse rather than silently guessing.

A derived configuration path must resolve component-by-component through the
retained daemon root without symlinks. Regular-file/mapped-owner/no-untrusted-
write/no-ACL/size checks precede content. Missing configuration blocks in this
attempt: the collector does **not** infer startup absence from current absence.
Current snapshots alone would not prove historical effective configuration even
if readable; this is a candidate-locator diagnostic, not configuration authority.

Only after this stage could the derived PID file receive a32+1-byte read and one
strict positive-decimal candidate check, followed by existing UID/PPID/comm/
starttime/ELF hash/pidfd/liveness/namespace and publication rechecks. None of those
locator/candidate operations was reached. Recovery/reparenting never waives PPID.

## Tests and tooling

New root-open success/permission-refusal acceptance first fails on the inert
implementation, then passes. A separate launch-parser acceptance likewise fails
on its inert implementation before implementation. Isolated compilation and all
previous helper/identity/boundary self-checks pass, plus launch NUL/size/duplicate/
unsupported-flag checks, defaults, strict paths/config/PID parsing, safe regular
files and symlink/FIFO/hardlink/ACL/write-authority/file-change/overflow refusals.
AST checks confirm the live path does not call task/child discovery.

The temporary scanner was absent. Restore only the same pinned external
Gitleaks8.30.1 archive/checksums, verify the recorded SHA256 values and executable
member bytes; no Loom dependency or runtime installation/configuration changes.
Scoped secret preflights pass before both live commands. No synthetic test is
reported as live runtime association or native admission.

## Actual results

`python3 -I -B <evidence>/view.py` exits **0**:

```json
{"result":"daemon-root-view-accessible","stage":"view-preflight-complete",
 "launchMetadataRead":false,"locatorRead":false,"daemonRootAccessible":true}
```

`python3 -I -B <evidence>/check.py` exits **2**:

```json
{"result":"blocked","stage":"daemon-configuration","reason":"ENOENT",
 "launchMetadataRead":true,"launchInputsParsed":true,
 "execRootSource":"conditional-default","rootlessDefaultsObserved":true,
 "locatorRead":false,"httpRequests":0,
 "workerShimRuncInspection":false,"nativeObserverOrLifecycle":false,
 "atomicHandlerOrProcPidfdBindingProven":false,
 "containerdClientSelectionProven":false,"activeFullRuntimeChainProven":false}
```

`ENOENT` occurred while resolving the derived configuration path; no exact
missing component is recorded. It does not prove that no daemon config existed
at startup, that a containerd PID file is missing, or that containerd is absent.
Launch inputs select RootlessKit-derived defaults rather than an explicit
exec-root flag, but the effective startup exec-root remains unproved. The blocked
command never reaches final end-to-end revalidation, PID-file access or a runtime
candidate. Preliminary daemon checks and successful root access are not a full
identity/association proof. Collector-owned handles close on exit.

## Disposition and evidence

Stop at this discovery refusal. Do not try alternate config/locator paths, assume
missing config means never configured, relax trust checks or automatically retry.
The next decision is whether to approve a default-derived candidate diagnostic
with this explicit configuration-history uncertainty, or provide stronger trusted
effective-layout evidence. No new attempt is authorized by this report.

Private0700 evidence key `containerd-locator-discovery-p63hoi94` retains original
input/source hashes, both intended reds/green checks, source copies/request
manifest, command/exit/result hashes and sanitized logs as0600 files. No raw
launch/configuration metadata is persisted. Final scoped checks pass: four
document/30 private-text pinned secret scans,43 local links/anchors, governance,
protected input/review hashes, source/red/command/result identities, unchanged
prior failures and identity/executable guards, private modes, offline self-tests
and whitespace. Full diff reviewed; final document hashes retained privately.
The live discovery exit2 remains blocked, not converted into a pass.
Application/native/coverage/drill/dependency reruns are N/A for this private
diagnostic/document-only slice, not fresh passes. No commit/push/publication,
provider/SDK, mount/container changes, completion/quiescence/reuse/reset authority
or G2 closure. PID/file ABA, proc/pidfd/socket-handler non-atomicity and client
selection remain unresolved.
