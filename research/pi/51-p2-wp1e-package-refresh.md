# P2 — WP-1e package refresh (rootless apt upgrade + rescan)

Refresh slice **2026-12-11**, following WP-1d. Work on a copy under
`/tmp/opencode/wp1e/rootfs`; WP-1d rootfs/scan evidence untouched. No
acceptance policy adopted.

## Pin recheck

`debian:12-slim` amd64 digest re-queried 2026-12-11: unchanged
(`sha256:311f7a19…`), so refresh is in-place package upgrade, not a re-pin.

## Upgrade method (exact)

- Copy WP-1d rootfs → `wp1e/rootfs`.
- `unshare -Urmpf --map-users=auto --map-groups=auto` (maps `0→1000×1` and
  `1→100000×65536` for uid+gid; plain `-r` single-mapping failed dpkg chown
  to unmapped system groups such as `shadow` — recorded first-attempt error).
- Inside: private mounts, proc + device binds, host resolv.conf copied,
  then chroot `apt-get -o APT::Sandbox::User=root update` and
  `apt-get -y upgrade` (confdef/confold), `DEBIAN_FRONTEND=noninteractive`.
  Maintainer scripts ran as namespace-root on the copied tree only.
- Result: exit 0, 16 packages set up, incl. `libc6 2.36-9+deb12u15`,
  util-linux family `2.38.1-5+deb12u4`, libpam `1.5.2-6+deb12u3`,
  `zlib1g 1:1.2.13.dfsg-1+deb12u1`.

## New rootfs identity

3286 regular files (apt lists/cache under `var/` included — artifact hygiene
note: a production build should strip apt state; recorded, not done here).
Manifest SHA-256 (sorted `path␀file-sha256`, symlinks excluded):
`29fbdfc835196a6edf8ebc60c7ee958499810efd04bcca1bd6dbf863df1433cb`.
Verified Bun binary unchanged: sha256 `10702245…ac235` (apt does not touch
`/usr/local/bin/bun`).

## Rescan (same frozen DB, age re-recorded)

Same Trivy 0.77.0 + WP-1c frozen cache (`--skip-db-update`); DB built
2026-12-11T07:12Z, rescan 2026-12-11T11:27Z (≈4 h old, NextUpdate
2026-12-12). Exit 0. `scan.json` sha256
`7d3b57ac9a23f2e9c6aba649635668c622413eef866df8a1bd991602c55a4372`.

| Severity | WP-1d base | After refresh |
| --- | --- | --- |
| CRITICAL | 1 | 1 |
| HIGH | 24 | 8 |
| MEDIUM | 115 | 90 |
| LOW | 99 | 89 |
| UNKNOWN | 17 | 17 |
| **Total** | **256** | **205** |
| Fix available | 51 | **0** |

Every remaining CRITICAL/HIGH has **no fix in Debian 12** at scan time:
CRITICAL CVE-2023-45853 (zlib1g); HIGH CVE-2026-41992 (gzip),
CVE-2026-54369 (libacl1), CVE-2026-16742 (libsystemd0/libudev1),
CVE-2025-69720 (libtinfo6/ncurses*), CVE-2026-9538 (perl-base).
The refresh cleared the entire fixable backlog; what remains is an
acceptance-policy decision (owner), not an engineering refresh gap.

## Driver trial

Lab eval on the upgraded rootfs passes identically: `failure:null,
stopped:true`, candidate SHA ok, candidate host-owned 165531:165531,
no leftover leaf.

## Disposition

WP-1e **passes**: refreshed artifact + same frozen-DB procedure yields
205 findings, zero fixable. Remaining gates are policy (severity/unfixed
acceptance, owner) and hygiene (strip apt state in the production build),
not further refresh mechanics. No clean-image claim is made.
