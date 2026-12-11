# P2 — WP-1d package-carrying base: digest pin, overlay, rescan, trial

Base slice **2026-12-11**, following WP-1c (zero-coverage scan). Throwaway
state under `/tmp/opencode/wp1d/`; WP-1c frozen DB reused same-day
(age recorded below). No acceptance policy adopted.

## Digest pin (Docker Hub, anonymous pull-by-digest only)

- Tag `library/debian:12-slim`, amd64 manifest
  `sha256:311f7a192fd9a92b165a86b32fa3aae9005b11849bfb1db2d4fd784559ee464f`
  (manifest bytes hash equals the tag digest). Config blob
  `sha256:b1cc73e64d14d8ef890b767427fe0cc67eb4b78ee513cc7166e739f25e2de095`
  (453 B; created 2026-11-23, debuerreotype bookworm).
- Single layer `sha256:b1dd3d113aab1041fd80cc61d9db7ffbc058f756bf46fc149a0d9aa8b85935f4`
  (28247960 B); downloaded by digest and SHA-256-verified per blob.
  Python's tar data-filter rejects Debian's absolute symlinks, so unpacking
  used GNU tar into the empty target dir (leading `/` stripped).
- Unpacked: `PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"`, dpkg status
  with 88 packages, no CA bundle in slim.

## Overlay (reusing WP-1a verified bytes)

- `/usr/local/bin/bun` = WP-1a GPG-verified 1.4.4 binary
  (sha256 `10702245…ac235`, mode 755).
- `etc/passwd`/`etc/group`: appended `worker` UID/GID 65532.
- `etc/ssl/certs/ca-certificates.crt`: host bundle copied (slim has none).
- Rootfs manifest (3267 regular files, sorted `path␀file-sha256`):
  `e5a88746ccdb0c28dbb170b1867d8c5cceaf9b242d5db00ba9b85b419b0d3abd`.

## Rescan (exact WP-1c procedure, frozen DB)

Same Trivy 0.77.0 + frozen cache (`--skip-db-update`, DB built
2026-12-11T07:12Z, scan same day). Exit 0. `scan.json` sha256
`0824643888d7f1120aa75f74f71c7f9d64ea00e5a1fdd5091b52368b19d7f76a`.
Metadata OS: **debian 12.15**. One result (`debuerreotype (debian 12.15)`,
os-pkgs): **256 vulnerabilities** — CRITICAL 1, HIGH 24, MEDIUM 115,
LOW 99, UNKNOWN 17; fixes available for 51.

CRITICAL+HIGH inventory (full JSON retained in `/tmp/opencode/wp1d/scan.json`):

- CRITICAL CVE-2023-45853 `zlib1g 1:1.2.13.dfsg-1` (no fix listed)
- HIGH, fix available: CVE-2026-53613 (util-linux family, fix `…deb12u4`),
  CVE-2026-136270 (`libc6/libc-bin`, fix `…deb12u15`),
  CVE-2025-6020 (libpam family, fix `…deb12u3`),
  CVE-2026-124851 (`libzstd1`, fix `…deb12u1`),
  CVE-2026-85091 (`zlib1g`, fix `1:1.2.13.dfsg-1+deb12u1`)
- HIGH, no fix listed: CVE-2026-41992 (gzip), CVE-2026-54369 (libacl1),
  CVE-2026-16742 (libsystemd0/libudev1), CVE-2025-69720 (libtinfo6/ncurses*),
  CVE-2026-9538 (perl-base)

Interpretation: the pinned slim base (built 2026-11-23) already trails
Debian security updates. Refresh options for a later WP-1 slice: newer
digest pin, or host-side `apt-get update/upgrade` into the rootfs (executes
maintainer scripts — heavier trust step, needs its own approval). No
severity/unfixed disposition is adopted here; that remains owner policy.

## Driver trial on the new rootfs

Lab eval (`LOOM_LAB_DIRECT_*` → this rootfs + WP-1b profile) passes:
`failure:null, stopped:true`, candidate SHA ok, host-owned 165531:165531,
events mirror Docker semantics, no leftover leaf. The verified Bun binary
runs on Debian 12 glibc in-rootfs without host libraries.

## Disposition

WP-1d **passes as coverage prerequisite**: artifact now carries real package
inventory and the scan gate measures it (256 findings, enumerated above).
Artifact acceptance still requires owner severity/unfixed policy and likely
a package refresh; nothing here qualifies the image for untrusted runtime.
