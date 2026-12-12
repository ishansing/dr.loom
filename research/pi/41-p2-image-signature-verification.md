# P2 — Image signature/provenance verification research

Source-only research **2026-12-09**, following owner selection. No image pull,
container run, tool install/execution, registry write or trust decision.
Baseline registry facts are from the 2026-12-09 re-check recorded in
[report40](40-p2-upstream-evidence-contract.md) follow-up and the P2 contract:
`oven/bun:1.4.4-slim` index `sha256:1846adf2…`, amd64 manifest
`sha256:13b43f8b…`, one referrer attestation `sha256:c6981b34…` (in-toto SLSA
provenance v1 layer `sha256:88031daa…`, builder Actions run `39761233959`
attempt 1). That run now shows attempt 3 / `failure` at the pinned head SHA,
so provenance is present-but-unverified, not a pass.

## Question

Can Loom obtain **signature verification** (not merely attestation presence)
for this image from primary sources, with a pinned identity/policy, without
installing tools or pulling/running the image in this research slice?

## Parent-traced pinned workflow facts

At Bun `38afee6c84fcf48c0edb2466aa4b27d287a59c30`, `.github/workflows/release.yml`:

- The `sign` job GPG-signs release assets (`ghaction-import-gpg`, contents:write).
  It is not a cosign/image-signing step and requests no OIDC `id-token` permission.
- The `docker` job (contents:read only) pushes via `docker/build-push-action`
  v7.4.0 for `oven/bun` with tags/labels/build-args only — no explicit
  `provenance:`, `sbom:` or cosign step in the inspected inputs.

Source evidence (parent-fetched pinned workflow via GitHub API; full text
retained privately during research, line references to that pinned file):
`sign` job lines 56–86; `docker` job lines 219–281.

Implication to confirm against Sigstore/BuildKit docs (delegate addendum):
BuildKit provenance attestations attached as OCI referrers are not by
themselves Sigstore-signed image signatures. If no cosign signing step or
OIDC permission exists in the pinned workflow, keyless `cosign
verify-attestation` policy may have no certificate identity to pin, and the
honest result is a scoped blocker: provenance present, signature verification
not established. Do not invent an identity string or fetch a signing key from
an untrusted source.

## Sigstore/cosign policy addendum (delegate research, parent hash-checked)

Delegate researched official Sigstore/cosign command docs and Docker/BuildKit
attestation docs (8 successful bodies, hashes retained privately; parent
re-fetched `cosign_verify-attestation.md` and matched its SHA-256). Key facts:

- The predicate is SLSA provenance v1 (`https://slsa.dev/provenance/v1`); cosign
  token is `--type slsaprovenance1` (or the full URI). Omitting `--type`
  defaults to `custom` and is wrong for this attestation.
- BuildKit stores the attestation as a separate manifest attached to the index
  with `artifactType=application/vnd.docker.attestation.manifest.v1+json`,
  subject = platform (amd64) manifest, layer media type
  `application/vnd.in-toto+json` — matching the registry facts above.
- `docker/build-push-action` adds provenance by default for registry pushes
  (max for public repos), but **signing is separate**: sourced signing is
  established for Docker's reusable GitHub Builder (`sign: auto`, job
  `id-token: write`), not for plain build-push-action builds. A signed
  attestation still is not a `cosign sign` image signature.
- Keyless verification needs exactly one cert-identity form (exact SAN or
  anchored regexp) **and** one issuer form (e.g.
  `https://token.actions.githubusercontent.com`); Rekor threshold defaults to
  1 and SCT checking is on by default. Do not use `--rekor-threshold 0` or
  `--insecure-ignore-sct` without reviewed justification.
- Offline matrix is unconfirmed in fetched docs: remote verify needs registry
  network at minimum; `--trusted-root`/bundle/`cosign save --local-image` may
  enable offline transparency checks, but that must be demonstrated.

Command shape (**not executed**, identity intentionally unbound):

```bash
cosign verify-attestation --type slsaprovenance1 \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity '<PARENT_BOUND_FULCIO_IDENTITY>' \
  'oven/bun@sha256:13b43f8bb2c63f5d89c56205c4279b85620363296a00ada33ff7ad568f3688e7'
```

## Disposition: signature verification not established (scoped blocker)

Binding the delegate policy to the parent-traced workflow closes the question
negatively for this research slice:

1. The pinned workflow has **no cosign step and no `id-token: write`**, and uses
   `setup-buildx-action` + `build-push-action`, not Docker's reusable GitHub
   Builder signing path. Sourced signing therefore does not apply.
2. Consequently there is **no parent-bound Fulcio identity** to pin: the exact
   SAN/workflow identity cannot be derived from the workflow, and no
   certificate was inspected (no tool execution authorized).
3. Whether the registry attestation blob carries any BuildKit/Docker Hub
   signature, and whether cosign would discover it via referrers API vs legacy
   tags on Docker Hub, remains unknown from inspected sources.

So: provenance attestation **present**, signature verification **not
established**, image signature existence **unknown**. A future separately
approved slice would need: pinned cosign version/checksum, certificate/bundle
inspection to learn the actual signer identity, discovery-path recording, and
strict Rekor/SCT defaults — refusing on any mismatch. Until then the image
remains unqualified for untrusted runtime; no pull/run/install in this slice.

Unknowns preserved: cosign version pinning (delegate read current docs), exact
SAN format/caller-vs-reusable identity, Docker Hub referrers discovery order,
Rekor-v2/timestamp behavior for this bundle, and the builder run's later
attempt failure. Final documentary checks pending.
