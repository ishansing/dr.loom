#!/usr/bin/env python3
"""Step-2 spike recovery (lab only, see report57).

Usage: recover.py <identity.json written by driver-a.ts>
Reopens the recorded leaf by path with O_NOFOLLOW, verifies dev+ino against
the recorded generation, reads populated via the held dirfd
(/proc/self/fd/<fd>/cgroup.events), writes cgroup.kill via the same fd,
polls populated on the anchored generation until 0, and rmdirs the leaf by
path only if the path still denotes the recorded generation.
"""
import json
import os
import sys
import time

ident = json.load(open(sys.argv[1]))
leaf = ident["leafDir"]
fd = os.open(leaf, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
st = os.fstat(fd)


def populated():
    try:
        for row in open(f"/proc/self/fd/{fd}/cgroup.events").read().splitlines():
            if row.startswith("populated"):
                return int(row.split()[1])
    except OSError:
        return None
    return None


before = populated()
match = str(st.st_dev) == ident["dev"] and str(st.st_ino) == ident["ino"]
result = {"identityMatch": match, "populatedBefore": before}
if match and before == 1:
    open(f"/proc/self/fd/{fd}/cgroup.kill", "w").write("1")
    deadline = time.time() + 10
    after = None
    while time.time() < deadline:
        after = populated()
        if after == 0:
            break
        time.sleep(0.01)
    result["populatedAfter"] = after
    try:
        path_st = os.stat(leaf)
        result["pathStillSameGeneration"] = (
            str(path_st.st_dev) == ident["dev"] and str(path_st.st_ino) == ident["ino"]
        )
        if after == 0 and result["pathStillSameGeneration"]:
            os.rmdir(leaf)
            result["rmdir"] = "ok"
    except FileNotFoundError:
        # crun client observed container exit and removed the leaf itself.
        result["pathStillSameGeneration"] = None
        result["leafPathAfter"] = "missing (removed by crun on exit)"
print(json.dumps(result))
os.close(fd)
