# P2 — WP-2b-7 anchored stop proof + controller-loss spike

Slice **2026-12-12**, executing owner-approved G2-closure plan steps 1–2.
Artifacts rebuilt from recorded pins after `/tmp/opencode` loss:

- Rootfs: `scripts/build-direct-rootfs.ts` with Bun 1.4.4 binary
  SHA-256 `10702245766b225e70bbf6235fd6b47214fd94b4760d00ffaed8ab0df57ac235`
  (re-downloaded; hash matches WP-1a pin). Rebuilt manifest
  `9f233466951cdfc0f2ed25326a1c71e1c579386a0a262adbd4246dd5132f61e9`
  — byte-identical to WP-1h across days.
- Seccomp: regenerated from Docker v24.0.7 `default.json` (pinned commit,
  SHA-256 `5e799429…` verified), WP-1b cap-resolution adaptation reproduced
  canonical hash `ecae3b49…` (17 groups), WP-1f removals reproduced
  `4d3230dc…` (5 groups). Generator preserved at
  `research/pi/probes/p2-direct-controller-loss/regen-seccomp.py`.

## Step 1 — WP-2b-7 anchored stop proof (code)

`src/runner-direct.ts`: leaf anchoring is now mandatory for every spawn
(no pathname fallback). Anchor acquisition polls briefly after creation
(crun may create the leaf just after spawn returns); failure aborts to
`cleanup` with no stop proof. All leaf I/O (`cgroup.events` reads,
`cgroup.kill` writes) goes through the held dirfd via
`/proc/self/fd/<fd>/…`; only an identity-checked (non-atomic
check-then-remove) `rmdir` uses the pathname — cosmetic cleanup, never
proof (review R-002). Test-first:
`no-leaf` fake red (`stopped=true`) → green; recreated-leaf and happy
paths unchanged. Targeted count grew 11/11 (`d888c73`) → 13/13 (`b2b9e01`)
→ 15/15 (`dab72bf`) → 18/18 (WP-2b-8) → 20/20 (vanish) → 22/22 (WP-2b-9);
full gates in SPEC execution record.

**Lab eval re-run BLOCKED in this session:** the 2 GiB workspace image
mount needs interactive polkit or passwordless sudo; neither is available
here (`sudo -n` → password required, `udisksctl` →
`NotAuthorizedCanObtain`, user-namespace `losetup` → permission denied).
No pass claimed for the WP-2b-7 revision. Owner terminal commands:

```bash
sudo losetup -f --show ~/.local/share/loom-lab/workspace-2g.img
sudo mount -o rw,nosuid,nodev /dev/loop0 /run/media/$USER/loom-workspace
LOOM_LAB_DIRECT_ROOTFS=/tmp/opencode/wp1h/rootfs \
LOOM_LAB_DIRECT_SECCOMP=/tmp/opencode/seccomp/profile-rec.json \
LOOM_LAB_DIRECT_STATE=/tmp/opencode/wp1h/lab \
LOOM_LAB_WORKSPACE_MOUNT=/run/media/$USER/loom-workspace \
LOOM_LAB_WORKSPACE_IMAGE=$HOME/.local/share/loom-lab/workspace-2g.img \
LOOM_LAB_DIRECT_ROOTFS_SHA256=9f233466951cdfc0f2ed25326a1c71e1c579386a0a262adbd4246dd5132f61e9 \
LOOM_LAB_DIRECT_SECCOMP_SHA256=4d3230dc6a11ce195e6659118816b236a66d2775ec1616b79a4bb962b8cdaa7c \
bun tests/evals/runner-direct.ts
```

## Step 2 — controller-loss spike (mechanism proof)

Harness: `research/pi/probes/p2-direct-controller-loss/` (`driver-a.ts`
admits/builds/spawns a real crun domain whose init ignores SIGTERM and
spawns a detached descendant; records leaf dev+ino to a JSON file;
`recover.py` reopens cross-process). Runs 2026-12-12, this host:

| Run | Controller fate | Recovery observation |
| --- | --- | --- |
| 1 | driver `-9` | leaf still `populated 1`; recovery kill via fd drained it; crun (orphaned client) removed the leaf before the script's final stat (script error, evidence `leaf exists` after) |
| 2 | driver `-9` | `{"identityMatch":true,"populatedBefore":1,"populatedAfter":null,"leafPathAfter":"missing (removed by crun on exit)"}` — orphaned crun client removed the leaf before a `0` poll landed |
| 3 | driver **and** crun client `-9` | `{"identityMatch":true,"populatedBefore":1,"populatedAfter":0,"pathStillSameGeneration":true,"rmdir":"ok"}` — drain to `populated 0` directly observed on the anchored fd; `crun delete --force` rc 0; no leftover leaf |

Findings:

- Generation identity (dev+ino) survives controller death and can be
  re-established cross-process; kill + empty-proof then operate on the
  anchored generation only. This is the mechanism a persisted-identity
  recovery path needs.
- When the crun client survives, it removes the cgroup on container exit;
  an anchored reader then sees the events file vanish, not `populated 0`.
  Recovery must treat "leaf gone + client known-exited" separately from
  "anchored populated 0" — both observed here.
- **Gap (next slice, not this spike):** dev+ino is not yet persisted in
  the Loom store (driver holds it only in memory; the spike persisted it
  in a side file). A direct-profile recovery verb must record identity at
  `started`, refuse on mismatch/absence, and never reuse the workspace
  while generation state is unresolved. Startup audit already fences
  unknown domains; no fence release is claimed here.
- Contract limits carry over (observer contract §4): `populated 0` is
  this-subtree-has-no-live-tasks at observation time; migration/repopulation
  are not excluded. No pidfd witness is used — the leaf is the generation.

## Lab regression + fix addendum — 2026-12-12 (blocker 1 discharged)

First pinned lab eval at the WP-2b-7/8 revision **failed honestly**:
`failure:"cleanup", stopped:false` with anchor persisted
(`leaf:36:9609`) and candidate written. Cause: the live crun client
removes the cgroup on init exit (spike runs 1–2 variant) before the
anchored fd read sees `populated 0`; fd reads then stay null. Fix:
disappearance of the anchored generation (fd unreadable + pathname gone)
counts as drained — a cgroup can only be removed when empty. Same rule in
`recoverDirectDomain`. Test-first `vanish-leaf` fake (red→green) for both
driver wait and recovery. Re-run with owner passwordless sudo (loop mount
established by agent, detached afterward): eval exit 0,
`failure:null, stopped:true, candidateShaOk:true`, candidate
165531:165531, no leftover leaf. **Blocker 1 discharged for this host
profile at this revision** (mount re-established per run; state kept only
under `/tmp/opencode/wp1h/lab`).

## WP-2b-9 tightening + Loom recovery lab — 2026-12-12

Drain-by-disappearance hardened (review plan step 1): counts as drained
only with anchoredRemoval evidence — events lookup ENOENT/ENODEV +
pathname ENOENT + held-fd symlink ` (deleted)`; moved-leaf ambiguity
refuses (test-first). `recoverDirectDomain` refuses without caller
attestation `controllerGone:true` (`interrupted`, touches nothing).
Normal pinned lab eval passes under the strict rule.

Loom recovery lab (real crun, stubborn worker ignoring stop, descendant
spawned): driver process killed `-9` while leaf `populated 1`; second
process reopened the persisted DB and `recoverDirectDomain(...,
controllerGone:true)` returned `stopped:true, failure:null,
unresolved:true`, last event
`trace:direct-recovered-stopped:leaf:36:10135`. `crun delete --force`
rc 0, no leftover leaf. (Three prior attempts failed on lab-harness bugs
— short stop grace, then JS template-literal `\n` corruption of the
generated worker — diagnosed and fixed in the harness, not the driver.)

## Headless-sessionless addendum — 2026-12-12 (blocker 3 partial)

Same spike under `setsid env -i` (minimal PATH/USER/HOME + SPIKE_* only, no
controlling terminal, driver tty `?`): launch, driver+client `-9`,
cross-process recovery all reproduced run 3 exactly
(`identityMatch:true, populated 1→0`, rmdir ok, crun delete rc 0, leaf
`loom-spike-68e7ae96` dev 36 ino 9512). Boundary: still relies on the
running user systemd manager's delegated `app.slice`; a true headless
target needs linger/user-service provisioning and a second host —
blocker 3 remains open beyond this sessionless evidence.

## Disposition

Superseded by the addenda above: step-1 code complete and portable-green;
real-crun lab pass discharged on this host (lab addendum); step-2
mechanism proven and then implemented as persisted identity + Loom
stop-only recovery (WP-2b-8/9 addenda). Remaining open: headless
linger/second-host qualification (blocker 3), egress (blocker 4), and the
roadmap provider steps (blocker 5, report60). G2 unchanged.
