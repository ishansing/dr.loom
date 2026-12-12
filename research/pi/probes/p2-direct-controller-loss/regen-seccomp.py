import json, hashlib

def canon(v):
    return hashlib.sha256(json.dumps(v, sort_keys=True, separators=(",", ":")).encode()).hexdigest()

raw = open("/tmp/opencode/seccomp/default.json", "rb").read()
assert hashlib.sha256(raw).hexdigest() == "5e7994296d55cc3623fa4bd8e5682c36220c94e69b70ff2e923d3948d3a9995e", "source hash drift"
src = json.loads(raw)

# WP-1b adaptation: resolve ONLY cap conditions for the empty cap set
# (drop includes.caps ALLOW groups; keep excludes.caps groups), keep all
# other groups verbatim incl. args/arch groups. Absent action -> ALLOW.
groups = []
for g in src["syscalls"]:
    if (g.get("includes") or {}).get("caps"):
        continue
    out = {"names": list(g["names"]), "action": g.get("action", "SCMP_ACT_ALLOW")}
    if g.get("errnoRet") is not None: out["errnoRet"] = g["errnoRet"]
    if g.get("args") is not None: out["args"] = g["args"]
    groups.append(out)

adapted = {"defaultAction": "SCMP_ACT_ERRNO", "defaultErrnoRet": 1,
           "architectures": ["SCMP_ARCH_X86_64"], "syscalls": groups}
print("adapted groups:", len(groups), "hash:", canon(adapted))
print("expected       : ecae3b49b7034094d4f937d0e82bfe1bfa54d97856cc851d858b5736c009124b")
json.dump(adapted, open("/tmp/opencode/seccomp/profile-adapted.json", "w"), indent=1)

# WP-1f removals per report53: 16 unique names + whole personality/clone-dup groups
remove_names = {"process_vm_readv","process_vm_writev","ptrace","sync_file_range2","swapcontext",
  "arm_fadvise64_64","arm_sync_file_range","breakpoint","cacheflush","set_tls",
  "modify_ldt","s390_pci_mmio_read","s390_pci_mmio_write","s390_runtime_instr","riscv_flush_icache"}
mini_groups = []
seen_clone = False
for g in groups:
    if g["names"] == ["personality"]:
        continue
    if g["names"] == ["clone"]:
        if seen_clone: continue
        seen_clone = True
    kept = [n for n in g["names"] if n not in remove_names]
    if kept:
        ng = dict(g); ng["names"] = kept; mini_groups.append(ng)

mini = dict(adapted); mini["syscalls"] = mini_groups
print("minimized groups:", len(mini_groups), "hash:", canon(mini))
print("expected         : 4d3230dc6a11ce195e6659118816b236a66d2775ec1616b79a4bb962b8cdaa7c")
json.dump(mini, open("/tmp/opencode/seccomp/profile-rec.json", "w"), indent=1)
