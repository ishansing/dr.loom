# P2 — WP-1g rootfs hygiene (strip apt state, rescan, trial)

Hygiene slice **2026-12-11**, following WP-1e. Copy under
`/tmp/opencode/wp1g/rootfs`; WP-1d/WP-1e evidence trees untouched.

## Stripped

From the refreshed WP-1e rootfs copy:

- `var/lib/apt/lists/*` (19 MiB of apt index state from the upgrade),
  `var/cache/apt/archives/*.deb`, `var/log/apt/*`, `var/log/dpkg.log*`.
  Remaining apt files are only lock/empty-state markers
  (`var/lib/apt/extended_states`, archive `lock`).
- `etc/resolv.conf` restored to the pristine WP-1d Debian file
  (the upgrade had copied the host resolver config, 920 B, over it).

Untouched: dpkg status/database, package contents, verified Bun binary,
65532 passwd/group entries, CA bundle.

## Identity and rescan

- 3275 regular files (was 3286). Manifest SHA-256 (same sorted
  `path␀file-sha256` method, symlinks excluded):
  `6883facdd548fb153c24bb656ad4862e2a9152e96e20fda1f6d15107964d55af`.
- Rescan with WP-1c frozen DB (built 2026-12-11T07:12Z; rescan
  2026-12-11T12:23Z, still within NextUpdate): exit 0, `scan.json`
  sha256 `12b699bc71acf437a6f504cde208430a9c283a6fbb8df07e878048dad081251b`.
  Counts **identical to WP-1e**: 205 total (CRITICAL 1, HIGH 8, MEDIUM 90,
  LOW 89, UNKNOWN 17), 0 fixable — stripping apt state did not change the
  package inventory, as expected; the equality is the evidence.

## Trial

Container trial via the WP-1b harness on this stripped rootfs with the
WP-1f recommended seccomp profile (`4d3230dc…`): spawn-to-ready 0.029 s,
UID/GID 65532, clone3 `errno38` under `Seccomp: 2`, input/rootfs write
denied, tmp writable, network blocked, candidate SHA ok and host-owned
165531, heartbeat grew, teardown 0.05 s, no leftover leaf. The gated lab
eval was not used (workspace mount still blocked per WP-2b-3); this trial
is harness-level, recorded as such.

## Disposition

WP-1g **passes**: production-hygiene rootfs candidate is identified by
manifest `6883facd…` with unchanged scan truth (205 / 0 fixable) and a
passing container trial. Remaining gates are unchanged owner decisions:
scan acceptance policy, ADR-031 acceptance, workspace-mount lab pass-path.
