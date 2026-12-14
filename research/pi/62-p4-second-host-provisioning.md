# P4 — Second-host provisioning packet (Proxmox VM)

**Status:** decision recorded 2026-12-14 (owner); VM provisioning
pending owner creation on the Proxmox server. Qualification runs
(agent-executed) start once SSH access from this workstation works.

## Decision

The second host is a **VM on the owner's separate Proxmox server**
(separate physical hardware from this workstation), provisioned
long-lived as the P4 staging target:

| Axis | Choice |
|---|---|
| Platform | Proxmox VE VM (KVM), q35, host CPU |
| Distro | Ubuntu 24.04 (cloud image) — deliberately exercises the AppArmor unprivileged-userns restriction |
| Access | Direct LAN SSH as user `loom` with a dedicated keypair generated on this workstation (private key stays at `~/.ssh/loom-second`, mode 600; only the public key enters the VM) |
| Longevity | Long-lived staging target; snapshots taken before risky provisioning steps |

This satisfies the ROADMAP P4 entry-gate item "production headless
provisioning (linger/second host)" as a *provisioning* decision; the
gate item is met only when the acceptance criteria below are evidenced
on the target. It authorizes no provider-backed alpha claim by itself.

## Acceptance criteria (qualification evidence)

1. **Distinct host:** separate physical server; kernel/userspace
   diversity vs the primary host (Ubuntu 24.04 kernel vs Omarchy
   7.3.6) recorded from sanitized host facts.
2. **Headless lifecycle:** linger enabled for `loom`; representative
   workload (report59 shape) passes sessionless via
   `systemd-run --user` with no controlling terminal, including after
   a reboot (no console/graphical session involved).
3. **Rootless runtimes:** rootless crun and rootless Docker work for
   `loom`, i.e. unprivileged user namespaces are permitted (Ubuntu
   AppArmor exception applied minimally and documented; see checklist).
4. **Pin portability:** Bun 1.4.4 binary hash, rootfs manifest
   `9f233466…`, and regenerated seccomp `4d3230dc…` verify identical
   on the target (artifact rebuild is hash-identical by design).
5. **Workspace persistence:** ext4 workspace (loop image + fstab, as
   on the primary host) survives reboot with data intact.
6. **Channel proofs:** crun and Docker gateway-channel smokes
   (fake transport; live transport only if the recorded allowance is
   unexpired at run time — currently to 2026-12-20).
7. **Portable gates:** lint/typecheck/test/drill/audit green on the
   target clone; fresh Trivy DB scan at use time under Decision 1.
8. **Evidence hygiene:** committed evidence is sanitized (no LAN IPs,
   hostnames, usernames, or key material); raw logs stay off-repo.
