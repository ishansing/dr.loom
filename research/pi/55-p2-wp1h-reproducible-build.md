# P2 — WP-1h reproducible rootfs build script

Build slice **2026-12-11**, following WP-1g. `scripts/build-direct-rootfs.ts`
codifies the manual WP-1d/e/g pipeline; outputs under
`/tmp/opencode/wp1h/` for this run. No runtime/driver code change.

## Script contract

- Pins are constants that fail closed on drift: Debian digest
  `sha256:311f7a19…` (tag re-queried and compared), Bun binary SHA-256
  `10702245…` (verified `--bun-binary` input required).
- Steps: tag→digest check → token/manifest fetch (manifest bytes hash ==
  pinned digest) → blob download by digest with per-blob SHA-256 verify
  (cache reuse when hash matches) → GNU-tar unpack → save pristine
  resolv.conf → Bun overlay (65532 passwd/group, CA bundle after apt with
  dereference + symlink assert) → rootless apt upgrade
  (`unshare -Urmpf --map-users=auto --map-groups=auto`, sandbox-user=root;
  single-mapping chown failure is why multi-range mapping is required) →
  hygiene strip (apt lists/archives/logs, `alternatives.log`,
  ldconfig `aux-cache`, pristine resolv.conf restored) → manifest via the
  driver's own `directRootfsManifest`.
- `tsconfig.json` now includes `scripts/` so lint/typecheck cover it.

## Reproduction result

Three script runs this slice (two fixed real bugs found by diffing):
(1) CA bundle copied before apt became a symlink under the ca-certificates
trigger; (2) Node `cpSync` preserved the host symlink — fixed by copying
after apt with `dereference:true` plus a loud symlink assert.
Final run exit 0, manifest `9f233466951cdfc0f2ed25326a1c71e1c579386a0a262adbd4246dd5132f61e9`.

Per-file diff vs the manual WP-1g rootfs (`6883facd…`): **zero differing
common files**; the only wp1g-only entries are the two volatile files the
script now strips by design (`var/cache/ldconfig/aux-cache`,
`var/log/alternatives.log`). Package contents are byte-identical.

## Rescan + trial

Same frozen DB (built 2026-12-11T07:12Z; rescan 13:21Z, still fresh):
205 findings, 0 fixable — identical counts to WP-1e/WP-1g
(`scan.json` sha256 `bc231748…`). Harness trial on the script-built rootfs
with the WP-1f minimized profile passes (clone3 ENOSYS, candidate SHA ok,
165531-owned, teardown 0.051 s). Lab eval still mount-blocked (WP-2b-3).

## Disposition

WP-1h **passes**: the artifact is now reproducible from a pinned script,
with drift confined to two stripped volatile files by design. Remaining
gates are unchanged owner decisions: scan acceptance policy, ADR-031
acceptance, workspace-mount lab pass-path.
