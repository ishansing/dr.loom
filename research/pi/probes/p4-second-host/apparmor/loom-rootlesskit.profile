# Scoped unprivileged-userns grant for Docker rootlesskit (see loom-crun).
abi <abi/4.0>,
include <tunables/global>

profile loom-rootlesskit /usr/bin/rootlesskit flags=(unconfined) {
  userns,
}
