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
