# P2 — WP-1a provenance verification and rootfs assembly (throwaway)

Provenance slice **2026-12-11**, following the WP-0b spike. Throwaway state
under `/tmp/opencode/wp1a/` only (`downloads/`, throwaway `gnupg/` home,
`bundle/rootfs`, `trial.py`, `trial-results.json`). No scanner installed or
run, no seccomp profile authored, no repo code/schema change.

## Pinned identity (officially corroborated)

- Signer fingerprint: `F3DCC08A8572C0749B3E18888EAB4D40A7B22B59`
  (“Robobun <robobun@oven.sh>”, Ed25519; key created 2023-01-25, expires
  **2026-12-11T10:32:55Z** — renewal is now due; the 1.4.4 signature below
  was made 2026-10-22 while the key was valid).
- Corroboration at the pinned Bun commit
  `38afee6c84fcf48c0edb2466aa4b27d287a59c30` (release `bun-v1.4.4`):
  `packages/bun-release/scripts/upload-assets.ts:56` lists the fingerprint
  (`// robobun@oven.sh`), and `dockerhub/debian-slim/Dockerfile:57` runs
  `gpg --assert-signer` with the same fingerprint. The workflow `sign` job
  (`release.yml:56-86`) imports the private key from secrets — no key ID is
  published there, so the fingerprint pin rests on those in-repo references
  plus the keyserver record fetched **by fingerprint** from
  `hkps://keys.openpgp.org` into the throwaway keyring.

## Verification performed (exact)

- Downloaded from `github.com/oven-sh/bun/releases/download/bun-v1.4.4/`:
  `SHASUMS256.txt` (3431 B, sha256 `86629f14…d3b8f65`),
  `SHASUMS256.txt.asc` (3709 B, sha256 `e7247485…61e99`),
  `bun-linux-x64.zip` (51794595 B, sha256
  `bf8ccbfb2b0b80159e0f9a6d15c55317add8077534dbc6130a3edb52fccb395c`).
- Armored clearsignature: extracted signed text equals `SHASUMS256.txt`;
  isolated-directory `gpg --assert-signer <FPR> --verify` exits 0 with
  `GOODSIG` + `VALIDSIG <FPR> 2026-10-22` + `ASSERT_SIGNER` (verified shortly
  before key expiry; an in-directory run exits 1 only due to GnuPG's
  clearsign-vs-detached ambiguity with the sibling file — recorded, not used).
- Zip SHA-256 matches the signed `SHASUMS256.txt` entry exactly.
- Extracted `bun-linux-x64/bun`: 107308936 B, sha256
  `10702245766b225e70bbf6235fd6b47214fd94b4760d00ffaed8ab0df57ac235`;
  `--version` prints `1.4.4` (local host Bun is 1.4.5, different hash — the
  artifact pins 1.4.4 per CI/profile).

## Assembled rootfs (throwaway)

Contents: verified `bun` at `/usr/local/bin/bun`; loader at both
`/lib64/ld-linux-x86-64.so.2` (ELF interpreter path — a real assembly trap
hit and fixed) and `/usr/lib/…`; `libc/libm/libdl/libpthread`; minimal
`etc/passwd`/`etc/group` with UID/GID 65532; host CA bundle copied to
`etc/ssl/certs/ca-certificates.crt`. Manifest SHA-256 over sorted
`path␀file-sha256` lines:
`2bc65748121cc1df95cd98bd8f53803825ba4357cc4003a8c29bcfd7858dfcf1`
(10 files; per-file hashes retained in `/tmp/opencode/wp1a/` output).

## UID-65532 trial (rootless crun, cgroupfs, same leaf pattern as WP-0b)

- Config UID/GID 65532; explicit mappings `[0→1000×1, 65532→165531×1]` for
  both uid and gid; actual `/proc/<init>/uid_map|gid_map` readback matches
  exactly.
- Probe: uid/gid 65532; `/input` write denied; rootfs write denied;
  `/tmp` writable after `mode=1777` (default tmpfs mode denied 65532 — real
  finding, fixed in trial config); network blocked.
- Candidate: written by UID 65532, host stat `165531:165531` mode 640,
  SHA-256 verified host-side via default ACL `u:1000:r--` on the workspace
  (supervisor readback path proven; without the default ACL the supervisor
  cannot read the candidate).
- Spawn-to-ready 0.031 s; heartbeat grew; `cgroup.kill` teardown 0.051 s.

Trial failures fixed en route: missing loader at interpreter path,
tmpfs mode, supervisor-read ACL. No leftover cgroup leaves or repo spike
files; trial workspace under repo `.wp1a-tmp/` was removed.

## Not done / next gates

- No vulnerability scan (scanner install/DB provenance is its own approval),
  no seccomp profile, no `--systemd-cgroup` trial, no WP-2 store/driver work.
- Signing-key expiry 2026-12-11: future Bun releases may re-sign under a
  renewed/rotated key — fingerprint pin must be re-corroborated before use.
- Rootfs is a throwaway assembly, not yet a deterministic reproducible build
  (host glibc/CA copies); WP-1 proper must pin base sources by digest.

## Disposition

WP-1a **passes**: Bun 1.4.4 provenance is GPG-verified against an officially
corroborated fingerprint, and the assembled rootfs runs the synthetic worker
as UID 65532 with correct mapping/ACL behavior. Scanner, seccomp and WP-2
remain separately gated.
