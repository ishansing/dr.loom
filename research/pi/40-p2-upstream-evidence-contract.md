# P2 — Upstream-supported evidence contract: research and unsubmitted draft

Source/design review **2026-11-04**, baseline `676e15c`. Owner “commit and continue”
commits [report39](39-p2-bun-transport-feasibility-audit.md), selects direction2
for research/drafting, **not publication or an upstream patch**. Current runtime,
dependencies, data, providers and independent worker/authority gates are unchanged.
[ADR-029](../../decisions.md#adr-029---2026-10-31-runtime-ownership-and-recovery-design)
remains Proposed. Drafts below have no maintainer/human acceptance or release status.

## Smallest useful ask: two contracts, not one attestation endpoint

The local audit found a useful HTTP factory, not a qualified native identity
interface. The remaining upstream question should be **“is there a documented
existing mechanism?”** before requesting new code. Do not prescribe FFI, private
`_handle`, a proxy, new wire schema or an all-purpose supervisor.

| Owner | Minimum capability or documentation needed | What it cannot promise |
| --- | --- | --- |
| Bun transport | Supported credential sampling on the exact owned connected Unix stream, before HTTP factory delivery; explicit descriptor ownership/error/cancel/close rules and preservation through HTTP upgrade. Document an existing supported mechanism first. | Credentials identify their documented kernel snapshot, not an arbitrary current handler after FD transfer. They do not prove startup inputs, downstream client selection, worker identity or containment. |
| Moby runtime selection | Supported source-backed observation of the **initialized primary client** and startup-selected embedded/external/managed construction, with daemon/client/server lifetime and reconnect/reload invalidation rules; distinguish it from current configuration. Document an existing supported mechanism first. | A target address, PID, UUID, feature value, nonce echo or startup hash is not independent authenticity/continuity/worker proof. A new self-report endpoint cannot authenticate an untrusted responder. |
| Loom trusted operator/controller | Independently qualify artifacts, executed-launch provenance, actual daemon/handler, connection ownership/views, policy/lease/deadline and worker domain; compose evidence with explicit limits and fail closed. | Cannot turn accepted upstream claims, manager metadata or an exit-zero test into atomic remote cancellation, all-writers-gone or task completion. |

These questions can be discussed separately; a Bun answer does not close the Moby
launch/construction join, and a Moby answer does not bind a later HTTP connection.
No hardware/remote-attestation system or stronger host-compromise threat model is
proposed. An assertion from a separately authenticated, source-qualified trusted
daemon can be useful evidence; the assertion does not itself establish that trust.

## Candidate contract obligations

### 1. Bun: exact socket, documented lifetime, before-send integration

1. Identify a supported operation on the actual connected Unix stream that obtains
   peer credential metadata without exposing unstable internals or reopening a
   pathname. Specify platform availability, values/views and unsupported/error
   behavior; do not silently substitute network peer-name/address fields.
2. State whether descriptor ingress borrows, consumes or duplicates at each success
   and failure boundary. Include native registration failure, constructor versus
   connect, abort before/after delivery, late callback, reconnect and GC/destroy.
   Numeric equality alone cannot bind a descriptor after reuse.
3. Specify whether the qualified object can be delivered through the existing
   `createConnection` callback without early return/send, and how pending native
   resources are cancelled before callback delivery. A Promise-returning factory
   or asynchronous `socket` listener is not the observed callback gate.
4. Explain pooled reuse and upgrade/hijack ownership: a new HTTP request is not
   necessarily a new connection, and removing a socket from an agent must not
   silently reopen/rebind it. A caller must retain the same identity/lifetime across
   the returned socket/head and duplex stream.
5. If a public contract does not exist, prefer a minimal supported credential/
   ownership interface or documentation decision over exposing arbitrary native
   pointers. No particular method name, FD ABI or implementation is demanded here.

This is a requested contract, not a claim the selected Bun revision satisfies it.
Source evidence remains [report39](39-p2-bun-transport-feasibility-audit.md): HTTP
callback gating and native descriptor ingress are separate partial positives.

### 2. Moby: actual initialized selection, not a reloadable feature map

1. Identify a supported way to observe the already-initialized primary container
   management client's transport/construction and bind the observation to the
   daemon invocation and client lifetime. This is not a fresh auxiliary client's
   own connection or a configured address returned in `/info`.
2. In embedded mode, describe the in-process server/client object relationship and
   validity boundaries, not a fictional separate-containerd PID. In external/
   managed modes, distinguish effective target from the server answering that
   client's active connection; reconnect/replacement may change the latter.
3. Distinguish startup-selected mode from current feature/configuration values.
   The inspected reload route can change the feature map without reselecting the
   initialized client/dialer; startup can also fall back to embedding. [P1]
4. State which observations remain valid on reload, connection loss/reconnect,
   server failure, internal restart, daemon restart and observer gaps. Unknown or
   unsupported must remain explicit, not be filled with guessed PIDs/default paths.
5. Preserve the trusted-transport/handler prerequisite: define what the daemon
   claims versus what the controller must verify independently. Limit returned
   data to necessary evidence; raw environment/configuration/credentials are not
   required, and a digest is not authenticity by itself.

This is not a demand for a new endpoint. Even if upstream supplies a supported
observation, selected-build applicability, independent handler/launch provenance
and original worker/cgroup/writer-domain evidence remain separate prerequisites.
The inspected bridge gap is [report33](33-p2-transport-peer-feasibility.md), not
proof that no supported interface can exist anywhere.

## Current public dedup: scoped, not proof of novelty

Queries omit a state filter unless shown, so open and closed issues/PRs are in the
search universe. Only returned page1 records were reviewed, not all matches; search
ranking/indexing and changing state can hide relevant prior art. `incomplete_results`
false does **not** mean this review paginated/exhausted the results. No auth, tokens,
contexts or caches were consulted. Exact query URLs/timestamps/page links/counts/
response hashes are retained privately, not replaced by unsupported absence claims.

### Moby — 2026-11-04 snapshot

| Query, page1/per_page3 | Reported total | Relevant inspected result / limit |
| --- | --- | --- |
| `repo:moby/moby "embedded-containerd"` | 31 | Open issue53900 and open/unmerged PR53946 concern configuration customization/drop-ins, not initialized-client/peer evidence. Both detail bodies read. |
| `repo:moby/moby containerd introspection` | 78 | Returned content-store/usage/install results; no applicable observation contract established from this page. |
| `repo:moby/moby containerd "peer"` | 273 | Returned policy/network/metadata traffic results; broad lexical matches, not association proof. |
| `repo:moby/moby containerd introspection is:closed` | 64 | Returned dependency-update and shutdown-log PRs; not proof no relevant closed request exists elsewhere. |

All four queries returned HTTP200 and `incomplete_results:false`; all have more
results than this page. [Issue53900](https://github.com/moby/moby/issues/53900)
requests managed/embedded configuration customization. [PR53946](https://github.com/moby/moby/pull/53946)
describes config drop-ins and was open/unmerged when checked. Those descriptions
are author claims/current proposal evidence, not selected pinned source semantics,
upstream endorsement or permission to add drop-ins. No PR diff/code/CI result was
audited. If later adopted, additional configuration inputs would need explicit
review; do not import them into the existing launch manifest automatically.

### Bun — 2026-11-04 snapshot

| Query, page1/per_page5, no state/type filter | Reported total / reviewed search items | Result / limit |
| --- | --- | --- |
| `repo:oven-sh/bun SO_PEERCRED` | 0 / 0 | No exact-term hit, not proof no supported mechanism exists. |
| `repo:oven-sh/bun getPeerCredentials` | 0 / 0 | Same terminology/indexing limit; no API-absence claim. |
| `repo:oven-sh/bun getsockopt unix` | 43 / 5 | Adjacent lifecycle/descriptor work; remaining pages unread. |
| `repo:oven-sh/bun socket fd close` | 2001 / 5 | Broad query, unread pages and GitHub's1000-result window; no complete cancellation/ownership search. |

All four queries returned HTTP200/`incomplete_results:false`; returned hits were
open PRs. Both states were eligible, but no closed-only Bun pass, documentation/
declarations, review comments or linked discussions were exhaustively searched.
No429/failure occurred; rate-limit/pagination headers and exact timestamps retained.

Two primary PR descriptions were read, then independently re-fetched by parent;
their number/state/merged/title/body fields matched. At both snapshots they were
**open and unmerged**, not selected-release support or maintainer acceptance:

- [PR45156](https://github.com/oven-sh/bun/pull/45156) discusses half-close ordering
  for a writable-only adopted stream descriptor, including end/destroy interaction.
  Its author's reported measurements/test counts and novelty assertions were not
  independently executed or adopted here.
- [PR44172](https://github.com/oven-sh/bun/pull/44172) discusses wrong-kind descriptor
  refusal and ownership in cluster/listener sharing. That is **not** proof about
  connected Unix client adoption, credentials or the pinned Bun implementation.

These are useful related requests to cite when asking for guidance, not drop-in
solutions or permission to merge/re-pin/build. No PR diff/commit/test run was
inspected. Dedup remains partial, novelty unestablished, and no supported complete
evidence path has been established by these returned results.

## Unsubmitted maintainer questions — sanitized draft only

These are discussion/feature-contract questions, **not reproduced bug reports**.
No runtime reproduction or executed regression is available. They intentionally
omit local paths, account names, raw configs, user/customer data and private logs.
Do not copy the entire internal research document into an external issue.

### Bun draft

> At source revision `38afee6c84fcf48c0edb2466aa4b27d287a59c30`, we traced the
> Node-compatible HTTP `createConnection` callback and native connected-FD ingress
> without executing either. Is there a documented supported way to obtain Unix
> peer credentials on that exact owned connection before releasing it to HTTP,
> with defined ownership on adoption failure, abort, destruction and upgrade?
>
> We are not asking to treat credentials as current-handler or containment
> attestation. We need a stable supported contract rather than `_handle`/FFI access.
> Existing API documentation or related issues would be preferable to new code.
> We found adjacent lifecycle/descriptor PRs45156 and44172, but our bounded search
> is incomplete and does not establish novelty or a complete supported path.
> If unsupported, what is the smallest contract upstream would consider supporting?

### Moby draft

> At source revision `0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c`, configured
> containerd metadata does not establish the initialized primary client's actual
> embedded/external/managed construction or active server relationship. Reloaded
> feature values can differ from startup selection. Is there an existing supported
> observation contract for that initialized client, scoped to daemon/client lifetime
> and documented across reconnect, reload and restart?
>
> We would authenticate the daemon transport and qualify artifacts independently;
> a PID/UUID/address/nonce alone is not the requested authenticity proof. Embedded
> mode should describe an in-process construction, not invent a separate PID.
> We are requesting guidance on an existing/minimal supported contract, not a new
> diagnostic connection, raw configuration disclosure or an all-writers-gone claim.

No tracker is selected for publication; related work and maintainer guidance need
review first. Submission, public reproduction and upstream patch work each require
separate approval. No maintainer message or issue/PR submission has been made.

## Acceptance/evidence matrix — proposed, not executed

| Owner | Evidence required before Loom could rely on a future supported contract |
| --- | --- |
| Bun | Public contract plus source/test evidence for same connected object, credential snapshot/platform/error semantics, success/failure FD ownership, no early HTTP send, pending cancellation, reuse and upgrade. Internal method existence or source tests alone are not physical qualification. |
| Moby | Source-backed initialized-client observation/construction and all lifetime/reload/reconnect boundaries; unknown/unsupported states and minimal exposure. Current config/feature/hash/self-report alone does not authenticate startup inputs. |
| Loom | Independently trusted artifact/daemon/handler/launch provenance and exact request binding; refuse before dispatch where possible, preserve uncertain effects after possible send, never replay or release worker fences on upstream metadata. |
| Release/integration | Identify the exact release/build carrying a reviewed contract, selected-platform applicability and regressions; no automatic dependency update/backport/install or acceptance from issue state. |

No omniscient continuous health or atomic remote check+effect is required or claimed.
A known server may fail without becoming a different identity; close new dispatch
and preserve uncertainty. No capability above grants lifecycle or execution rights.

## Pinned prior evidence and verification

- **P1:** [feature reload](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/reload.go#L304-L313), [startup selection/fallback](https://github.com/moby/moby/blob/0367cbeb49b9d98cb0b4f51e95f7b54b4803e76c/daemon/command/daemon_unix.go#L132-L148). Original reviewed manifests/hashes retained; current public requests do not supersede them.

Collection: parent four Moby search pages/two Moby detail bodies/two independent
Bun PR bodies; delegate four Bun search pages/two PR bodies. Every retained response
fits256KiB; identity encoding, no redirects/auth/proxy discovery,20-second operation
timeouts. Parent verifies all six delegate response hashes and independently matches
the two critical PR descriptions/status fields; this verifies what was reported,
not that author claims are functionally correct. Raw public account metadata/logs
remain private and are not copied into this draft. Source/scanner reuse is separately
hash-checked; GitHub current discussion cannot supersede pinned source evidence.

Scoped command `python3 -I -B /tmp/opencode/loom-upstream-contract/validate.py`
exits0: four document/25 private-text verified Gitleaks8.30.1 scans;63 local links/
anchors/two pinned source ranges;156 unchanged tracked-file hashes; eight parent/
six delegate public response hashes and two independent PR description/status
matches; two reused pinned source hashes; seven active sections/29 unique ADRs/
Proposed status/canonical casing/private modes and `git diff --check`. Starting
manifest alone uses the same six exact previously verified SHA256 false-positive
exceptions; default rules elsewhere. Sanitized draft blocks checked for local
path/account leakage; raw public responses remain private. Full task diff reviewed;
final document hashes retained and separately scanned after recheck. Search
pagination/terminology/state limits and unexecuted author claims remain explicit.
App lint/typecheck/tests/coverage/dependency/native gates N/A (source/design
documents only); no functional, acceptance or release qualification.

Local workaround direction remains stopped. No live/runtime/artifact/manager/
process/proc/FD/socket/config/env/credential/cache/user-data inspection, new runtime
connection, source
execution/build/install/FFI, dependency change, implementation, lifecycle/provisioning,
provider spend, commit/push/publication, human sign-off or G2/phase advancement.
