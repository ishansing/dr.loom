# Scoped unprivileged-userns grant for the Loom direct-profile runtime
# (second-host hardening; replaces the system-wide sysctl fallback).
# Modeled on Ubuntu's shipped /etc/apparmor.d/crun profile, retargeted
# to the official crun 1.31 binary path used on this host.
abi <abi/4.0>,
include <tunables/global>

profile loom-crun /usr/local/bin/crun flags=(unconfined) {
  userns,
}
