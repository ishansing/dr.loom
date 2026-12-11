import { isAbsolute, normalize } from "node:path";
import type { DomainRecord } from "./store.ts";

export interface DirectBundleOptions {
	/** Absolute path of the verified artifact rootfs on the host. */
	artifactRootfs: string;
	/** Absolute cgroup2 parent under /sys/fs/cgroup for the domain leaf. */
	cgroupParent: string;
	/** Parsed OCI seccomp profile object (hash-pinned by the caller). */
	seccompProfile: unknown;
	/** Host UID of the supervisor (container UID 0 mapping). */
	hostUid: number;
	/** First subordinate host UID from /etc/subuid for this operator. */
	subuidBase: number;
}

const CGROUP_MOUNT = "/sys/fs/cgroup";
const CONTAINER_UID = 65532;

function absolutePath(value: unknown, label: string): string {
	if (
		typeof value !== "string" ||
		!value ||
		!isAbsolute(value) ||
		normalize(value) !== value ||
		value === "/"
	)
		throw new Error(`Invalid direct bundle ${label}`);
	return value;
}

function checkedUid(value: unknown, label: string): number {
	if (!Number.isSafeInteger(value) || (value as number) < 0)
		throw new Error(`Invalid direct bundle ${label}`);
	return value as number;
}

function checkedSeccomp(value: unknown): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new Error("Invalid direct bundle seccomp profile");
	const profile = value as Record<string, unknown>;
	if (typeof profile.defaultAction !== "string" || !profile.defaultAction)
		throw new Error("Invalid direct bundle seccomp profile");
	if (
		!Array.isArray(profile.architectures) ||
		profile.architectures.some((a) => typeof a !== "string")
	)
		throw new Error("Invalid direct bundle seccomp profile");
	if (!Array.isArray(profile.syscalls) || profile.syscalls.length === 0)
		throw new Error("Invalid direct bundle seccomp profile");
	return profile;
}

/**
 * Pure OCI bundle config for one admitted profile-v2 direct domain.
 * Writes nothing and launches nothing; the WP-2b driver consumes this.
 */
export function buildDirectBundleConfig(
	domain: DomainRecord,
	options: DirectBundleOptions,
): Record<string, unknown> {
	if (
		domain.profileVersion !== 2 ||
		domain.backend !== "crun" ||
		typeof domain.cgroupLeaf !== "string" ||
		!/^[a-z0-9][a-z0-9-]{0,63}$/.test(domain.cgroupLeaf)
	)
		throw new Error("Invalid direct domain");
	const artifactRootfs = absolutePath(options.artifactRootfs, "rootfs");
	const cgroupParent = absolutePath(options.cgroupParent, "cgroup parent");
	if (
		cgroupParent !== CGROUP_MOUNT &&
		!cgroupParent.startsWith(`${CGROUP_MOUNT}/`)
	)
		throw new Error("Invalid direct bundle cgroup parent");
	const hostUid = checkedUid(options.hostUid, "host uid");
	const subuidBase = checkedUid(options.subuidBase, "subuid base");
	const subordinateHostId = subuidBase + (CONTAINER_UID - 1);
	if (subordinateHostId > 4294967295)
		throw new Error("Invalid direct bundle subuid base");
	const seccomp = checkedSeccomp(options.seccompProfile);
	const profile = domain.profile;
	const leafPath =
		cgroupParent === CGROUP_MOUNT
			? `/${domain.cgroupLeaf}`
			: `${cgroupParent.slice(CGROUP_MOUNT.length)}/${domain.cgroupLeaf}`;
	const mapping = [
		{ containerID: 0, hostID: hostUid, size: 1 },
		{ containerID: CONTAINER_UID, hostID: subordinateHostId, size: 1 },
	];
	return {
		ociVersion: "1.2.1",
		hostname: "loom-direct",
		process: {
			terminal: false,
			user: { uid: CONTAINER_UID, gid: CONTAINER_UID },
			args: ["/usr/local/bin/bun", "--no-env-file", "/input/worker.ts"],
			env: ["PATH=/usr/local/bin:/usr/bin:/bin", "HOME=/tmp"],
			cwd: "/workspace",
			capabilities: {
				bounding: [],
				effective: [],
				inheritable: [],
				permitted: [],
				ambient: [],
			},
			rlimits: [{ type: "RLIMIT_NOFILE", hard: 256, soft: 256 }],
			noNewPrivileges: true,
		},
		root: { path: artifactRootfs, readonly: true },
		mounts: [
			{ destination: "/proc", type: "proc", source: "proc" },
			{
				destination: "/dev",
				type: "tmpfs",
				source: "tmpfs",
				options: ["nosuid", "strictatime", "mode=755", "size=65536k"],
			},
			{
				destination: "/dev/pts",
				type: "devpts",
				source: "devpts",
				options: [
					"nosuid",
					"noexec",
					"newinstance",
					"ptmxmode=0666",
					"mode=0620",
				],
			},
			{
				destination: "/dev/shm",
				type: "tmpfs",
				source: "shm",
				options: [
					"nosuid",
					"nodev",
					"noexec",
					"mode=1777",
					`size=${profile.shmMiB * 1024}k`,
				],
			},
			{
				destination: "/dev/mqueue",
				type: "mqueue",
				source: "mqueue",
				options: ["nosuid", "nodev", "noexec"],
			},
			{
				destination: "/sys",
				type: "sysfs",
				source: "sysfs",
				options: ["nosuid", "noexec", "nodev", "ro"],
			},
			{
				destination: "/sys/fs/cgroup",
				type: "cgroup",
				source: "cgroup",
				options: ["nosuid", "nodev", "noexec", "relatime", "ro"],
			},
			{
				destination: "/tmp",
				type: "tmpfs",
				source: "tmpfs",
				options: [
					"nosuid",
					"nodev",
					"noexec",
					"mode=1777",
					`size=${profile.tmpMiB * 1024}k`,
				],
			},
			{
				destination: "/workspace",
				type: "bind",
				source: domain.config.workspaceRoot,
				options: ["bind", "rprivate"],
			},
			{
				destination: "/input",
				type: "bind",
				source: domain.config.inputRoot,
				options: ["bind", "ro", "rprivate"],
			},
		],
		linux: {
			uidMappings: mapping,
			gidMappings: mapping,
			namespaces: [
				{ type: "pid" },
				{ type: "network" },
				{ type: "mount" },
				{ type: "ipc" },
				{ type: "uts" },
				{ type: "user" },
				{ type: "cgroup" },
			],
			resources: {
				memory: {
					limit: profile.memoryMiB * 1048576,
					swap: profile.memoryMiB * 1048576,
				},
				cpu: { quota: profile.cpus * 100000, period: 100000 },
				pids: { limit: profile.pids },
			},
			cgroupsPath: leafPath,
			rootfsPropagation: "private",
			seccomp,
			maskedPaths: [
				"/proc/acpi",
				"/proc/asound",
				"/proc/kcore",
				"/proc/keys",
				"/proc/latency_stats",
				"/proc/timer_list",
				"/proc/timer_stats",
				"/proc/sched_debug",
				"/sys/firmware",
				"/proc/scsi",
			],
			readonlyPaths: [
				"/proc/bus",
				"/proc/fs",
				"/proc/sys",
				"/proc/sysrq-trigger",
			],
		},
	};
}
