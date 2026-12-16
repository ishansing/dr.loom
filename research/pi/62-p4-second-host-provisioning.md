# P4 — Second-host provisioning packet (Proxmox VM)

**Status:** provisioned and qualified 2026-12-14/16 (owner-created
Ubuntu 24.04 VM on the separate Proxmox server; agent-executed
qualification evidence recorded in SPEC.md second-host entries and
decisions.md ADR-033). This packet is the provisioning/qualification
record, not a pending plan.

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

## VM parameters (owner-provisioned)

| Setting | Value |
|---|---|
| Name / ID | `loom-second` / next free VMID |
| CPU | 4 cores, type `host` (enables nested virt features guest kernel may use) |
| Memory | 8192 MiB |
| Disk | 30 GB virtio-scsi/qcow2 on the Proxmox datastore |
| Machine | q35 |
| Network | virtio on the LAN bridge (`vmbr0`), DHCP; requires outbound internet (apt, image pulls, later gateway HTTPS) |
| Boot | Ubuntu 24.04 cloud image (`ubuntu-24.04-server-cloudimg-amd64.img`) imported as the boot disk + a cloud-init drive |

CLI equivalent on the Proxmox host (adjust datastore name to the
local one, e.g. `local-lvm`):

```sh
qm create 210 --name loom-second --machine q35 --cpu host --cores 4 --memory 8192
qm importdisk 210 ubuntu-24.04-server-cloudimg-amd64.img local-lvm
qm set 210 --scsihw virtio-scsi-pci --scsi0 local-lvm:vm-210-disk-1 --boot order=scsi0
qm set 210 --net0 virtio,bridge=vmbr0
qm set 210 --cicustom "user=/root/loom-second-cloud-init.yaml"
qm set 210 --ipconfig0 ip=dhcp
qm start 210
```

Cloud-init (`loom-second-cloud-init.yaml`; the public key below is
safe to commit — the private key never leaves the workstation):

```yaml
#cloud-config
users:
  - name: loom
    groups: sudo
    shell: /bin/bash
    sudo: ALL=(ALL) NOPASSWD:ALL
    ssh_authorized_keys:
      - ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIArZADfhH03pXSjIYWrB3unQARTgVC/hEBzc4AE85cre loom-second-host
ssh_pwauth: false
packages:
  - openssh-server
  - curl
  - ca-certificates
  - acl
  - uidmap
  - dbus-user-session
package_update: true
package_upgrade: false
runcmd:
  - loginctl enable-linger loom
```

Notes: passwordless sudo is a provisioning convenience for the
single-purpose staging host — tighten after qualification (interactive
password or scoped sudoers) once agent provisioning is done. After
first boot, take a Proxmox snapshot (`pre-provision`) before any
further changes. Find the VM's LAN address from the Proxmox summary
page or the LAN DHCP table, then from this workstation verify:

```sh
ssh -i ~/.ssh/loom-second loom@<vm-lan-ip> true
```

Hand the agent that LAN address (chat is fine for an IP; key material
never transits chat).

## Qualification checklist (agent-executed over SSH)

Run in order; record sanitized results in SPEC/decisions. Any step
that cannot complete is recorded as a blocker with the exact failure
class — never silently skipped.

1. **Host facts:** kernel, systemd version, cgroup mode, AppArmor
   sysctl (`kernel.apparmor_restrict_unprivileged_userns`), subuid/
   subgid ranges after step 3.
2. **Subordinate IDs:** `/etc/subuid` and `/etc/subgid` entries
   `loom:100000:65536` (rootless runtimes map container uid 65532 to
   host 165531, matching the primary host card).
3. **AppArmor exception (Ubuntu):** applied procedure — install the
   scoped per-binary profiles from
   `research/pi/probes/p4-second-host/apparmor/` (`loom-crun` for
   `/usr/local/bin/crun`, `loom-rootlesskit` for
   `/usr/bin/rootlesskit`; each `flags=(unconfined)` plus `userns,`,
   modeled on Ubuntu's shipped crun profile) into `/etc/apparmor.d/`,
   load with `apparmor_parser -r`, and keep
   `kernel.apparmor_restrict_unprivileged_userns=1` (the Ubuntu
   default; unprofiled binaries such as `unshare` remain denied).
   The system-wide sysctl=0 fallback was used transiently during
   initial provisioning and removed once profiles verified.
4. **Toolchain pins:** Bun 1.4.4 (SHA-256 `10702245…` verified before
   execution), rootless Docker (`dockerd-rootless-setup` after
   linger), crun. Rebuild rootfs/seccomp artifacts and verify
   manifest/profile hashes equal the primary-host pins
   (`9f233466…` / `4d3230dc…`).
5. **Workspace:** 2 GiB ext4 loop image at `/mnt/loom-workspace`
   persisted via `/etc/fstab` (`loop,rw,nosuid,nodev,nofail`); verify
   mount + data survival across a reboot.
6. **Headless workload:** report59 representative workload under
   `systemd-run --user` with `env -i`-style minimal environment and
   no controlling terminal; confinement checks (input/rootfs write
   denial, network denial, anchored stop) recorded.
7. **Channel smokes:** crun channel fake-transport run and Docker
   channel run (harnesses as used for PR #30/#35); live-transport
   variants only while the recorded allowance is unexpired.
8. **Portable gates + scan:** clone at the then-current master,
   `bun run lint`, `bun run check`, `bun test --coverage`,
   `bun run drill`, `bun audit`, fresh Trivy DB rescan under
   Decision 1 (record DB hash + NextUpdate).
9. **Snapshot:** final Proxmox snapshot (`qualified-YYYY-MM-DD`)
   after the pass, per long-lived staging practice.

## Security constraints

- SSH key-only (`ssh_pwauth: false`), dedicated unprivileged user
  `loom`; no root SSH. The workstation private key stays mode 600 and
  is never copied to the VM, repo, or chat.
- LAN exposure only (no port forwards); consider host firewall rules
  limiting SSH to the workstation's LAN address after qualification.
- No provider credentials on the target beyond the supervisor-side
  env file pattern (`~/.config/loom/openrouter.env`, mode 600) if
  live smokes are run there; domain workspaces stay network-none.
- Evidence committed from the target is sanitized: versions and
  hashes yes; IPs, hostnames, usernames, and raw logs no.
