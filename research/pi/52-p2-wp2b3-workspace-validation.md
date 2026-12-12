# P2 — WP-2b-3 direct-driver workspace validation (ported, pass-path blocked)

Validation slice **2026-12-11**, following WP-1e. Code landed; the lab
pass-path is **blocked on loop-mount authorization in this session** —
recorded verbatim below, not waived.

## Implementation

- `src/runner.ts`: exported existing `inspectWorkspace` (ext4 loop-mount
  inspector: canonical mount/image, workspace under mount, 2 GiB image
  owned by euid with no group/world-writable bits, mountinfo match on
  `mnt_id`, ext4 fstype on a `/dev/loopN` device, `rw,nosuid,nodev`
  options, backing-file identity + offset 0 + sizelimit 0 + 4194304-sector
  size, statfs ext4 ≤2 GiB, workspace dir on same device/mount, not
  other-writable). No logic change — reuse only.
- `src/runner-direct.ts`: `DirectRunOptions` gains `workspaceMount`/
  `workspaceImage`. `preflightDirect` now requires both for real spawns
  (no injected `spawnProcess`) and calls `inspectWorkspace` before
  admission; missing/invalid proof fails closed as `direct-launch:preflight`
  with nothing admitted. The fake-spawn seam (portable tests) skips mount
  validation — documented test-only seam, never a production path.
- `tests/evals/runner-direct.ts`: requires `LOOM_LAB_WORKSPACE_MOUNT` +
  `LOOM_LAB_WORKSPACE_IMAGE`, creates the workspace dir under the mount,
  passes both into the driver, and prints `{blocked}` JSON on driver throw.

## Tests (red first)

New test failed pre-implementation (real-mode run resolved without any
workspace proof), then passes: real mode without mount/image opts and with
bogus mount/image paths both reject `preflight` with zero admitted domains.
Full suite: **216 pass / 0 fail** (was 215), coverage 94.78% / 91.14%;
lint/typecheck/drill/audit/diff-check exit 0.

## Lab pass-path: BLOCKED (exact evidence)

Existing ADR-006 image `/home/zeref/.local/share/loom-lab/workspace-2g.img`
(2147483648 B) is present but **not mounted** (`/run/media/<user>/loom-workspace`
absent). Mount attempts this session:

- `udisksctl loop-setup -f …img --no-user-interaction` →
  `Error creating textual authentication agent: Error opening current
  controlling terminal … No such device or address`, then
  `NotAuthorizedCanObtain: Not authorized to perform operation`.
- Background `pkttyagent` attempt: same controlling-terminal failure.
- `sudo -n true` → `a password is required` (exit 1). Strace also absent.

Lab eval with `LOOM_LAB_WORKSPACE_MOUNT=/run/media/<user>/loom-workspace`
therefore fails at workspace creation (`ENOENT` on mkdtemp under the absent
mount) before the driver runs. No mount was established and no claim of
pass-path verification is made.

## Disposition

Validation port **implemented and fail-closed**; pass-path evidence waits on
an interactive session that can authorize the loop mount (or a pre-mounted
workspace). Until then the direct driver cannot launch real domains in this
environment — by design, not by omission. ADR-031 stays Proposed.

## Pass addendum — 2026-12-11 (later same day)

Owner enabled passwordless sudo in the agent session. Mount established by
the agent: `sudo losetup -f --show workspace-2g.img` → `/dev/loop0`;
`sudo mount -o rw,nosuid,nodev /dev/loop0 /run/media/zeref/loom-workspace`
(ext4, verified via findmnt). Pinned lab eval then run with
`LOOM_LAB_DIRECT_ROOTFS=/tmp/opencode/wp1h/rootfs`,
`LOOM_LAB_DIRECT_SECCOMP=/tmp/opencode/wp1f/profile-rec.json`, workspace
envs, and pins `9f233466…` / `4d3230dc…`. Result verbatim:

```json
{"failure":null,"stopped":true,"candidateShaOk":true,"candidateUid":165531,"candidateGid":165531,"events":["admitted","created","started","stop-requested","stop-requested","unknown"]}
```

Exit 0, no leftover cgroup leaf. This run's workspace dir
(`work-lFa4vE`, candidate owned 165531:165531 mode 640 via ACL) was removed;
pre-existing `domain-*` lab dirs on the image were not touched. Mount and
loop device were then cleanly unmounted/detached, restoring the prior
unmounted state. **WP-2b-3 pass-path: PASS recorded.**
