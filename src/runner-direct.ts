import { createHash } from "node:crypto";
import {
	closeSync,
	constants,
	existsSync,
	fstatSync,
	lstatSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	readSync,
	rmdirSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { isAbsolute, join, normalize } from "node:path";
import { GATEWAY_REQUEST_MAX_BYTES } from "./gateway.ts";
import {
	createGatewayChannel,
	deliverWorkspaceResponse,
	GATEWAY_CHUNK_BYTES,
	type GatewayChannelOptions,
	type GatewayChunkFrame,
	type GatewayRequestFrame,
} from "./gateway-channel.ts";
import type { PolicyConfig } from "./policy.ts";
import {
	canonical,
	type DomainPreflightInput,
	inspectInput,
	inspectWorkspace,
} from "./runner.ts";
import {
	admitDomain,
	type DomainLaunchInput,
	type DomainRecord,
	drawBudget,
	type EffectDecision,
	getAction,
	getBudget,
	getDomain,
	isDomainAdmissionFenced,
	listDomains,
	reconcileDomain,
	recordDomainObservation,
	recordFinish,
	recordUsage,
	type WriteContext,
	writeGate,
} from "./store.ts";

/** Canonical-JSON SHA-256 (sorted object keys, arrays preserved). */
export function canonicalJsonSha256(value: unknown): string {
	const canonical = (v: unknown): unknown => {
		if (Array.isArray(v)) return v.map(canonical);
		if (v && typeof v === "object") {
			const out: Record<string, unknown> = {};
			for (const k of Object.keys(v as Record<string, unknown>).sort())
				out[k] = canonical((v as Record<string, unknown>)[k]);
			return out;
		}
		return v;
	};
	return createHash("sha256")
		.update(JSON.stringify(canonical(value)))
		.digest("hex");
}

/**
 * Manifest over regular files only (symlinks neither followed nor hashed):
 * sorted `relative-path␀sha256\n` lines hashed together.
 */
export function directRootfsManifest(rootfsPath: string): string {
	const files: string[] = [];
	const walk = (dir: string, prefix: string): void => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
			if (entry.isDirectory()) walk(join(dir, entry.name), rel);
			else if (entry.isFile()) files.push(rel);
		}
	};
	walk(rootfsPath, "");
	// Path-part lexicographic order (matches the WP-1 manifest method).
	files.sort((a, b) => {
		const pa = a.split("/");
		const pb = b.split("/");
		for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
			if (pa[i]! < pb[i]!) return -1;
			if (pa[i]! > pb[i]!) return 1;
		}
		return pa.length - pb.length;
	});
	const manifest = createHash("sha256");
	for (const rel of files) {
		const fileHash = createHash("sha256");
		const fd = openSync(join(rootfsPath, rel), "r");
		try {
			const buf = Buffer.alloc(1 << 20);
			let read = 0;
			while ((read = readSync(fd, buf, 0, buf.length, null)) > 0)
				fileHash.update(buf.subarray(0, read));
		} finally {
			closeSync(fd);
		}
		manifest.update(`${rel}\0${fileHash.digest("hex")}\n`);
	}
	return manifest.digest("hex");
}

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
	/**
	 * Cgroup manager for real spawns. "systemd" (default "cgroupfs")
	 * creates the container scope via the user manager — required on
	 * hosts (e.g. Ubuntu systemd 255) where unprivileged cgroupfs
	 * procs writes to a user-created leaf are denied.
	 */
	cgroupManager?: "cgroupfs" | "systemd";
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
	const hostUid = checkedUid(options.hostUid, "host uid");
	const subuidBase = checkedUid(options.subuidBase, "subuid base");
	const subordinateHostId = subuidBase + (CONTAINER_UID - 1);
	if (subordinateHostId > 4294967295)
		throw new Error("Invalid direct bundle subuid base");
	const seccomp = checkedSeccomp(options.seccompProfile);
	const profile = domain.profile;
	// Parents outside the cgroup mount (test fakes) map to a root-relative
	// leaf; preflightDirect enforces a real sysfs parent for real spawns.
	const leafPath =
		cgroupParent === CGROUP_MOUNT ||
		!cgroupParent.startsWith(`${CGROUP_MOUNT}/`)
			? `/${domain.cgroupLeaf}`
			: `${cgroupParent.slice(CGROUP_MOUNT.length)}/${domain.cgroupLeaf}`;
	// Systemd-manager crun interprets cgroupsPath as a parent slice
	// unit name and creates the container scope beneath it.
	const systemdSlice = cgroupParent.split("/").at(-1);
	if (
		options.cgroupManager === "systemd" &&
		(!systemdSlice || !systemdSlice.endsWith(".slice"))
	)
		throw new Error("Invalid direct bundle cgroup parent for systemd manager");
	const effectiveCgroupsPath =
		options.cgroupManager === "systemd"
			? `${systemdSlice}:${domain.cgroupLeaf}`
			: leafPath;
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
			cgroupsPath: effectiveCgroupsPath,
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

export interface DirectProcess {
	pid: number;
	stdin: { write(data: Uint8Array): unknown };
	stdout: ReadableStream<Uint8Array> | null;
	stderr?: ReadableStream<Uint8Array> | null;
	exited: Promise<number>;
	kill(signal?: string): void;
}

export interface DirectRunOptions extends DirectBundleOptions {
	/** Absolute host directory for per-domain bundle/state (created). */
	stateRoot: string;
	/** Ext4 workspace loop mount + image; required for real spawns. */
	workspaceMount?: string;
	workspaceImage?: string;
	/** Expected canonical seccomp hash (bare hex or sha256:-prefixed). */
	seccompSha256?: string;
	crunPath?: string;
	spawnProcess?: (
		argv: string[],
		init: { cwd: string; env: Record<string, string> },
	) => DirectProcess;
	timeouts?: {
		readyTimeoutMs?: number;
		stopGraceMs?: number;
		leafEmptyTimeoutMs?: number;
	};
	/** Domain->supervisor gateway channel; absent = gateway frames denied. */
	gateway?: GatewayChannelOptions;
}

export type DirectLaunchInput = Omit<DomainLaunchInput, "authority"> & {
	authority: { kind: "root" };
};

export interface DirectCandidate {
	version: 1;
	type: "candidate-proposed";
	seq: number;
	path: "candidate.txt";
	sha256: string;
}

export interface DirectDomainResult {
	decision: EffectDecision;
	domain: DomainRecord | null;
	candidate: DirectCandidate | null;
	failure: string | null;
	stopped: boolean;
}

export class DirectLaunchError extends Error {
	readonly code: string;
	constructor(code: string) {
		super(`direct-launch:${code}`);
		this.code = code;
	}
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Removal evidence for an anchored generation: events lookup fails with
 * ENOENT/ENODEV, the pathname is ENOENT, and the held fd's symlink reports
 * ` (deleted)`. Merely unreadable or malformed events, or a missing
 * pathname with the generation merely moved, do not qualify.
 */
function anchoredRemoval(fd: number, leafDir: string): boolean {
	try {
		readFileSync(`/proc/self/fd/${fd}/cgroup.events`, "utf8");
		return false;
	} catch (e) {
		const code = (e as { code?: string }).code;
		if (code !== "ENOENT" && code !== "ENODEV") return false;
	}
	try {
		lstatSync(leafDir, { bigint: true });
		return false;
	} catch (e) {
		if ((e as { code?: string }).code !== "ENOENT") return false;
	}
	try {
		return readlinkSync(`/proc/self/fd/${fd}`).endsWith(" (deleted)");
	} catch {
		return false;
	}
}

/** Strict populated read on an anchored leaf fd (observer contract §4):
 * exactly one well-formed `populated 0|1` line; anything else is null. */
function populatedFromFd(fd: number): number | null {
	try {
		const rows = readFileSync(`/proc/self/fd/${fd}/cgroup.events`, "utf8")
			.split("\n")
			.map((r) => r.trim())
			.filter((r) => r.startsWith("populated"));
		if (rows.length !== 1) return null;
		const m = /^populated ([01])$/.exec(rows[0]!);
		return m ? Number(m[1]) : null;
	} catch {}
	return null;
}

function live(
	db: import("bun:sqlite").Database,
	context: WriteContext,
	domain: DomainRecord,
): void {
	if (Date.now() >= domain.deadlineMs) throw new DirectLaunchError("deadline");
	try {
		db.transaction(() =>
			writeGate(db, { ...context, nowMs: Date.now() }),
		).immediate();
	} catch {
		throw new DirectLaunchError("interrupted");
	}
}

function preflightDirect(
	input: DirectLaunchInput,
	options: DirectRunOptions,
): void {
	try {
		inspectInput(input.config);
		// systemd-manager crun needs a slice parent; fail before any
		// budget draw or admission (review PR #36 follow-up).
		if (options.cgroupManager === "systemd") {
			const slice = options.cgroupParent.split("/").at(-1);
			if (!slice?.endsWith(".slice"))
				throw new Error("systemd cgroup parent must be a slice");
		}
		if (readdirSync(input.config.workspaceRoot).length > 0)
			throw new Error("workspace not empty");
		canonical(absolutePath(options.artifactRootfs, "rootfs"));
		if (!statSync(options.artifactRootfs).isDirectory())
			throw new Error("rootfs not a directory");
		const expectedArtifact = input.artifactDigest?.startsWith("sha256:")
			? input.artifactDigest.slice(7)
			: null;
		if (
			!expectedArtifact ||
			directRootfsManifest(options.artifactRootfs) !== expectedArtifact
		)
			throw new Error("artifact digest mismatch");
		if (options.seccompSha256 !== undefined) {
			const pin = options.seccompSha256.startsWith("sha256:")
				? options.seccompSha256.slice(7)
				: options.seccompSha256;
			if (
				!/^[a-f0-9]{64}$/.test(pin) ||
				canonicalJsonSha256(options.seccompProfile) !== pin
			)
				throw new Error("seccomp pin mismatch");
		}
		canonical(absolutePath(options.cgroupParent, "cgroup parent"));
		if (!statSync(options.cgroupParent).isDirectory())
			throw new Error("cgroup parent not a directory");
		if (
			!options.spawnProcess &&
			options.cgroupParent !== CGROUP_MOUNT &&
			!options.cgroupParent.startsWith(`${CGROUP_MOUNT}/`)
		)
			throw new Error("cgroup parent outside cgroup mount");
		// Real spawns must prove the ext4 workspace profile (ADR-006);
		// the fake-spawn seam (tests) skips mount validation.
		if (!options.spawnProcess) {
			if (!options.workspaceMount || !options.workspaceImage)
				throw new Error("workspace mount/image required");
			const wsInput: DomainPreflightInput = {
				endpoint: input.endpoint,
				config: input.config,
				workspaceMount: options.workspaceMount,
				workspaceImage: options.workspaceImage,
			};
			inspectWorkspace(wsInput);
		}
		absolutePath(options.stateRoot, "state root");
		for (const value of [
			options.timeouts?.readyTimeoutMs,
			options.timeouts?.stopGraceMs,
		])
			if (value !== undefined && (!Number.isSafeInteger(value) || value <= 0))
				throw new Error("invalid timeout");
		if (!options.spawnProcess) {
			const crunPath = options.crunPath ?? "crun";
			const found = crunPath.includes("/")
				? existsSync(crunPath)
				: Bun.which(crunPath);
			if (!found) throw new Error("crun not found");
		}
	} catch {
		throw new DirectLaunchError("preflight");
	}
}

function exactKeys(value: Record<string, unknown>, keys: string[]): boolean {
	const actual = Object.keys(value).sort();
	const expected = [...keys].sort();
	return (
		actual.length === expected.length &&
		actual.every((k, i) => k === expected[i])
	);
}

export async function runDirectDomain(
	db: import("bun:sqlite").Database,
	context: WriteContext,
	input: DirectLaunchInput,
	policy: PolicyConfig,
	options: DirectRunOptions,
): Promise<DirectDomainResult> {
	try {
		context = structuredClone(context);
		input = structuredClone(input);
		policy = structuredClone(policy);
	} catch {
		throw new DirectLaunchError("input");
	}
	if (input?.authority?.kind !== "root")
		throw new DirectLaunchError("authority");
	if (input?.profileVersion !== 2) throw new DirectLaunchError("backend");
	preflightDirect(input, options);
	// Metering (P3 item 4): a direct launch draws one tool-call against the
	// run budget before admission. Charge-per-attempt semantics: a
	// successful draw stays spent even if admission then denies (busy,
	// lease, policy) — no refund; over-limit draws themselves do not
	// increment but write a breach audit, unconfigured budgets throw
	// before any audit row. Unconfigured or exhausted budgets fail
	// closed here — unattended profiles must not masquerade as capped.
	const launchedAt = Date.now();
	try {
		const draw = drawBudget(db, {
			runId: context.runId,
			threadId: context.threadId,
			kind: "tool-calls",
			amount: 1,
			evidenceRef: `trace:direct-launch:${input.domainId}`,
		});
		if (!draw.ok) throw new DirectLaunchError("budget");
	} catch (e) {
		if (e instanceof DirectLaunchError) throw e;
		throw new DirectLaunchError("budget");
	}
	let admitted;
	try {
		admitted = db
			.transaction(() => {
				if (listDomains(db).some((domain) => isDomainAdmissionFenced(domain)))
					throw new DirectLaunchError("busy");
				return admitDomain(
					db,
					{ ...context, nowMs: Date.now() },
					input,
					policy,
				);
			})
			.immediate();
	} catch {
		throw new DirectLaunchError("admission");
	}
	if (!admitted.domain)
		return {
			decision: admitted.decision,
			domain: null,
			candidate: null,
			failure: null,
			stopped: false,
		};
	const domain = admitted.domain;
	const profile = domain.profile;
	const readyTimeoutMs =
		options.timeouts?.readyTimeoutMs ?? profile.readyTimeoutMs;
	const stopGraceMs = options.timeouts?.stopGraceMs ?? profile.stopGraceMs;
	const leaf = domain.cgroupLeaf!;
	const containerId = createHash("sha256")
		.update(domain.domainId)
		.digest("hex");
	// systemd-manager crun creates <leaf>.scope under the parent slice
	// instead of a cgroupfs leaf directory (verified on Ubuntu 24.04:
	// cgroupsPath="app.slice:<leaf>" yields <leaf>.scope per domain).
	const leafDir =
		options.cgroupManager === "systemd"
			? join(options.cgroupParent, `${leaf}.scope`)
			: join(options.cgroupParent, leaf);
	const domainRoot = join(options.stateRoot, domain.domainId);
	const bundleDir = join(domainRoot, "bundle");
	const crunState = join(domainRoot, "crun-state");
	let proc: DirectProcess | null = null;
	let exitCode: number | null = null;
	let exitPromise: Promise<number> | null = null;
	let createdRecorded = false;
	let leafAnchor: { fd: number; dev: bigint; ino: bigint } | null = null;
	let candidate: DirectCandidate | null = null;
	let failure: string | null = null;
	let stopped = false;

	// All leaf I/O goes through the held dirfd, never the pathname: a
	// recreated leaf is a different generation and must not be read/killed.
	const leafPath = (name: string): string | null =>
		leafAnchor ? `/proc/self/fd/${leafAnchor.fd}/${name}` : null;
	const populated = (): number | null =>
		leafAnchor ? populatedFromFd(leafAnchor.fd) : null;
	const leafIdentityIntact = (): boolean => {
		if (!leafAnchor) return false;
		try {
			const now = lstatSync(leafDir, { bigint: true });
			return now.dev === leafAnchor.dev && now.ino === leafAnchor.ino;
		} catch {
			return false;
		}
	};
	const killLeaf = (): void => {
		const path = leafPath("cgroup.kill");
		if (!path) return;
		try {
			writeFileSync(path, "1");
		} catch {}
	};
	const waitLeafEmpty = async (ms: number): Promise<boolean> => {
		if (!leafAnchor) return false;
		const anchorFd = leafAnchor.fd;
		// Drained means: populated 0 on the anchored generation, or the
		// anchored generation itself was removed (anchoredRemoval evidence).
		// A cgroup can only be removed when empty, so crun's teardown
		// removal on container exit also proves drain; a replaced or merely
		// moved pathname never counts.
		const drained = (): boolean => {
			const value = populated();
			if (value === 0) return true;
			return value === null && anchoredRemoval(anchorFd, leafDir);
		};
		const deadline = Date.now() + ms;
		while (Date.now() < deadline) {
			if (drained()) return true;
			await sleep(25);
		}
		return drained();
	};
	const recordUnknown = (): DomainRecord => {
		const recorded = recordDomainObservation(db, domain.domainId, {
			kind: "unknown",
			evidenceRef: stopped
				? "trace:direct-stopped-unqualified"
				: "trace:direct-cleanup-unresolved",
		});
		return recorded;
	};

	try {
		live(db, context, domain);
		mkdirSync(bundleDir, { recursive: true });
		mkdirSync(crunState, { recursive: true });
		writeFileSync(
			join(bundleDir, "config.json"),
			JSON.stringify(buildDirectBundleConfig(domain, options)),
		);
		const crunPath = options.crunPath ?? "crun";
		const argv = [
			crunPath,
			"--root",
			crunState,
			...(options.cgroupManager === "systemd"
				? ["--cgroup-manager=systemd"]
				: []),
			"run",
			"--bundle",
			bundleDir,
			containerId,
		];
		const env = {
			PATH: "/usr/local/bin:/usr/bin:/bin",
			...(options.cgroupManager === "systemd"
				? {
						XDG_RUNTIME_DIR: `/run/user/${options.hostUid}`,
						DBUS_SESSION_BUS_ADDRESS: `unix:path=/run/user/${options.hostUid}/bus`,
					}
				: {}),
		};
		// The leaf must not pre-exist: anchoring a stale generation would
		// prove stop for the wrong domain (review R-001).
		if (existsSync(leafDir)) throw new DirectLaunchError("cleanup");
		try {
			proc = options.spawnProcess
				? options.spawnProcess(argv, { cwd: bundleDir, env })
				: (Bun.spawn(argv, {
						stdin: "pipe",
						stdout: "pipe",
						stderr: "pipe",
						cwd: bundleDir,
						env,
					}) as unknown as DirectProcess);
		} catch {
			throw new DirectLaunchError("create");
		}
		exitPromise = proc.exited.then((code) => {
			exitCode = code;
			return code;
		});
		if (proc.stderr) {
			void (async () => {
				const reader = proc!.stderr!.getReader();
				for (;;) {
					const { done } = await reader.read();
					if (done) return;
				}
			})().catch(() => {});
		}
		recordDomainObservation(db, domain.domainId, {
			kind: "created",
			containerId,
			evidenceRef: "trace:direct-created",
		});
		createdRecorded = true;
		// Anchor is mandatory: crun may create the leaf just after spawn
		// returns, so poll briefly; no anchor means no stop proof, ever.
		for (let attempt = 0; attempt < 50 && !leafAnchor; attempt++) {
			try {
				const fd = openSync(
					leafDir,
					constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
				);
				const st = fstatSync(fd, { bigint: true });
				leafAnchor = { fd, dev: st.dev, ino: st.ino };
			} catch {
				await sleep(20);
			}
		}
		if (!leafAnchor) throw new DirectLaunchError("cleanup");
		recordDomainObservation(db, domain.domainId, {
			kind: "started",
			// Persist generation identity so a later stop-only recovery can
			// re-verify it cross-process (WP-2b-8).
			evidenceRef: `trace:direct-started:leaf:${leafAnchor.dev}:${leafAnchor.ino}`,
		});
		live(db, context, domain);

		const supervised = await new Promise<{
			candidate: DirectCandidate | null;
			failure: string | null;
		}>((resolve) => {
			let finished = false;
			let sequence = 0;
			let readyReceived = false;
			let buffer = "";
			const startedAt = performance.now();
			let readyTimer: ReturnType<typeof setTimeout> | undefined;
			let wallTimer: ReturnType<typeof setTimeout> | undefined;
			let stopTimer: ReturnType<typeof setTimeout> | undefined;
			let watch: ReturnType<typeof setInterval> | undefined;
			const finish = (f: string | null) => {
				if (finished) return;
				finished = true;
				if (readyTimer) clearTimeout(readyTimer);
				if (wallTimer) clearTimeout(wallTimer);
				if (stopTimer) clearTimeout(stopTimer);
				if (watch) clearInterval(watch);
				// Abort any in-flight gateway call and drain its settle
				// (usage recording) before resolving, while the DB is open.
				gatewayChannel?.abortInFlight();
				if (gatewayPromise)
					void gatewayPromise.finally(() => resolve({ candidate, failure: f }));
				else resolve({ candidate, failure: f });
			};
			const writeLine = (value: unknown) => {
				try {
					const out = proc!.stdin.write(
						new TextEncoder().encode(JSON.stringify(value) + "\n"),
					);
					if (out instanceof Promise) void out.catch(() => finish("backend"));
				} catch {
					finish("backend");
				}
			};
			const writeControl = (type: "start" | "stop") => {
				writeLine({ version: 1, type });
			};
			const gatewayChannel = options.gateway
				? createGatewayChannel({
						db,
						ctx: context,
						...options.gateway,
						deliverResponse: (callId, body) =>
							deliverWorkspaceResponse(
								domain.config.workspaceRoot,
								callId,
								body,
								options.subuidBase
									? [String(options.subuidBase + CONTAINER_UID - 1)]
									: [],
							),
					})
				: null;
			let gatewayInFlight = false;
			let gatewayPromise: Promise<unknown> | null = null;
			// Cumulative stdout accounting: gateway envelopes get their own
			// cap (128 KiB assembled + per-frame framing), control frames
			// keep the profile output budget. Neither resets per line.
			let controlBytes = 0;
			let gatewayBytes = 0;
			const gatewayEnvelopeMaxBytes =
				(Math.ceil(GATEWAY_REQUEST_MAX_BYTES / GATEWAY_CHUNK_BYTES) + 1) *
				(profile.maxFrameBytes + 1);
			readyTimer = setTimeout(
				() => finish("ready"),
				Math.max(0, readyTimeoutMs - (performance.now() - startedAt)),
			);
			wallTimer = setTimeout(
				() => finish("deadline"),
				Math.max(
					0,
					Math.min(profile.maxWallMs, domain.deadlineMs - Date.now()),
				),
			);
			watch = setInterval(() => {
				try {
					live(db, context, domain);
				} catch (error) {
					finish(
						error instanceof DirectLaunchError ? error.code : "interrupted",
					);
				}
			}, 100);
			void proc!.exited.then(() => {
				setTimeout(() => finish(candidate ? null : "worker"), 100);
			});
			const handleLine = (text: string) => {
				if (finished) return;
				let value: unknown;
				try {
					value = JSON.parse(text);
				} catch {
					finish("protocol");
					return;
				}
				if (!value || typeof value !== "object" || Array.isArray(value)) {
					finish("protocol");
					return;
				}
				const v = value as Record<string, unknown>;
				if (v.type === "gateway-chunk" || v.type === "gateway-request") {
					gatewayBytes += text.length + 1;
					if (gatewayBytes > gatewayEnvelopeMaxBytes) return finish("protocol");
				} else {
					controlBytes += text.length + 1;
					if (controlBytes > profile.maxOutputBytes) return finish("protocol");
				}
				if (
					sequence === 0 &&
					v.version === 1 &&
					v.type === "ready" &&
					v.seq === 1 &&
					exactKeys(v, ["version", "type", "seq"])
				) {
					if (readyReceived) return finish("protocol");
					readyReceived = true;
					sequence = 1;
					if (readyTimer) clearTimeout(readyTimer);
					try {
						live(db, context, domain);
					} catch (error) {
						finish(
							error instanceof DirectLaunchError ? error.code : "interrupted",
						);
						return;
					}
					writeControl("start");
					return;
				}
				if (
					sequence >= 1 &&
					gatewayChannel &&
					v.version === 1 &&
					v.type === "gateway-chunk" &&
					v.seq === sequence + 1 &&
					typeof v.callId === "string" &&
					/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(v.callId) &&
					Number.isSafeInteger(v.index) &&
					(v.index as number) >= 0 &&
					typeof v.data === "string" &&
					/^[A-Za-z0-9+/]+={0,2}$/.test(v.data) &&
					exactKeys(v, ["version", "type", "seq", "callId", "index", "data"])
				) {
					sequence++;
					const frame: GatewayChunkFrame = {
						version: 1,
						type: "gateway-chunk",
						seq: sequence,
						callId: v.callId,
						index: v.index as number,
						data: v.data,
					};
					const deniedFrame = gatewayChannel.handleChunk(frame);
					if (deniedFrame) writeLine(deniedFrame);
					return;
				}
				if (
					sequence >= 1 &&
					gatewayChannel &&
					v.version === 1 &&
					v.type === "gateway-request" &&
					v.seq === sequence + 1 &&
					typeof v.callId === "string" &&
					/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(v.callId) &&
					typeof v.operationId === "string" &&
					/^[a-z][a-z0-9.:_-]{0,127}$/.test(v.operationId) &&
					Number.isSafeInteger(v.chunks) &&
					(v.chunks as number) >= 1 &&
					(v.chunks as number) <= 64 &&
					Number.isSafeInteger(v.totalBytes) &&
					(v.totalBytes as number) >= 1 &&
					(v.totalBytes as number) <= 131072 &&
					typeof v.requestHash === "string" &&
					/^[a-f0-9]{64}$/.test(v.requestHash) &&
					exactKeys(v, [
						"version",
						"type",
						"seq",
						"callId",
						"operationId",
						"chunks",
						"totalBytes",
						"requestHash",
					])
				) {
					sequence++;
					if (gatewayInFlight) return finish("protocol");
					const frame: GatewayRequestFrame = {
						version: 1,
						type: "gateway-request",
						seq: sequence,
						callId: v.callId,
						operationId: v.operationId,
						chunks: v.chunks as number,
						totalBytes: v.totalBytes as number,
						requestHash: v.requestHash,
					};
					gatewayInFlight = true;
					gatewayPromise = gatewayChannel.handleRequest(frame);
					void gatewayPromise
						.then((result) => {
							gatewayInFlight = false;
							if (!finished) writeLine(result);
						})
						.catch(() => {
							gatewayInFlight = false;
							if (!finished)
								writeLine({
									version: 1,
									type: "gateway-result",
									callId: frame.callId,
									outcome: "failed",
									reason: "gateway-error",
								});
						});
					return;
				}
				if (
					sequence >= 1 &&
					!gatewayInFlight &&
					v.version === 1 &&
					v.type === "candidate-proposed" &&
					v.seq === sequence + 1 &&
					v.path === "candidate.txt" &&
					typeof v.sha256 === "string" &&
					/^[a-f0-9]{64}$/.test(v.sha256) &&
					exactKeys(v, ["version", "type", "seq", "path", "sha256"])
				) {
					sequence++;
					candidate = {
						version: 1,
						type: "candidate-proposed",
						seq: sequence,
						path: "candidate.txt",
						sha256: v.sha256,
					};
					try {
						recordDomainObservation(db, domain.domainId, {
							kind: "stop-requested",
							evidenceRef: "trace:direct-cooperative-stop",
						});
					} catch {
						finish("inventory");
						return;
					}
					writeControl("stop");
					stopTimer = setTimeout(() => finish("cleanup"), stopGraceMs);
					return;
				}
				finish("protocol");
			};
			void (async () => {
				const reader = proc!.stdout?.getReader();
				if (!reader) return finish("backend");
				const decoder = new TextDecoder();
				try {
					for (;;) {
						const { done, value } = await reader.read();
						if (done) {
							finish(candidate ? null : "worker");
							return;
						}
						buffer += decoder.decode(value, { stream: true });
						let idx = buffer.indexOf("\n");
						while (idx >= 0) {
							const text = buffer.slice(0, idx);
							buffer = buffer.slice(idx + 1);
							if (text.length > profile.maxFrameBytes) {
								finish("protocol");
								return;
							}
							handleLine(text);
							if (finished) return;
							idx = buffer.indexOf("\n");
						}
						// Residual partial line already exceeds the frame cap:
						// it can never become a valid frame.
						if (buffer.length > profile.maxFrameBytes) {
							finish("protocol");
							return;
						}
					}
				} catch {
					finish("backend");
				}
			})();
		});
		candidate = supervised.candidate;
		failure = supervised.failure;
	} catch (error) {
		failure = error instanceof DirectLaunchError ? error.code : "backend";
	} finally {
		if (proc && createdRecorded) {
			try {
				recordDomainObservation(db, domain.domainId, {
					kind: "stop-requested",
					evidenceRef: "trace:direct-owned-stop",
				});
			} catch {
				failure ??= "inventory";
			}
			try {
				if (exitCode === null) {
					killLeaf();
					proc.kill("SIGKILL");
				}
				const exited = await Promise.race([
					exitPromise!.then(() => true),
					sleep(3000).then(() => false),
				]);
				if (!exited) {
					proc.kill("SIGKILL");
					await Promise.race([exitPromise, sleep(1000)]);
				}
				killLeaf();
				const empty = await waitLeafEmpty(
					options.timeouts?.leafEmptyTimeoutMs ?? 3000,
				);
				stopped = exited && empty;
				// Post-spend actuals (recorded even over cap): time-ms when
				// configured for this run; unconfigured kinds stay unmetered.
				try {
					if (getBudget(db, context.runId, "time-ms"))
						recordUsage(db, {
							runId: context.runId,
							threadId: context.threadId,
							kind: "time-ms",
							amount: Math.max(1, Date.now() - launchedAt),
							evidenceRef: `trace:direct-usage:${domain.domainId}`,
						});
				} catch {
					failure ??= "backend";
				}
				if (!failure && !stopped) failure = "cleanup";
				else if (!failure && stopped && !candidate && exitCode !== 0)
					failure = "worker";
				if (!options.spawnProcess) {
					try {
						Bun.spawnSync(
							[
								options.crunPath ?? "crun",
								"--root",
								crunState,
								"delete",
								"--force",
								containerId,
							],
							{ stdout: "ignore", stderr: "ignore" },
						);
					} catch {}
				}
				if (leafIdentityIntact()) {
					try {
						rmdirSync(leafDir);
					} catch {}
				}
			} catch {
				failure ??= "cleanup";
				stopped = false;
			}
			if (leafAnchor) {
				try {
					closeSync(leafAnchor.fd);
				} catch {}
				leafAnchor = null;
			}
		}
		try {
			rmSync(domainRoot, { recursive: true, force: true });
		} catch {}
	}
	let finalDomain: DomainRecord;
	try {
		finalDomain = recordUnknown();
	} catch {
		throw new DirectLaunchError("inventory");
	}
	return {
		decision: admitted.decision,
		domain: finalDomain,
		candidate: failure ? null : candidate,
		failure,
		stopped,
	};
}

export interface DirectRecoveryResult {
	domain: DomainRecord;
	stopped: boolean;
	failure: string | null;
}

/**
 * Stop-only recovery for a direct domain whose controller is gone
 * (WP-2b-8). Re-verifies the persisted leaf generation (dev+ino from the
 * `started` evidenceRef) cross-process, drains the anchored subtree via
 * its dirfd, and records a recovered-stopped `unknown` observation.
 * Never records quiescence, releases the fence, or touches a mismatched
 * or missing generation; the domain stays unresolved (non-reusable).
 */
export async function recoverDirectDomain(
	db: import("bun:sqlite").Database,
	domainId: string,
	options: {
		cgroupParent: string;
		timeoutMs?: number;
		controllerGone?: boolean;
		/** Test seam only (fake sysfs parents); production/CLI never set it. */
		allowFakeParent?: boolean;
	},
): Promise<DirectRecoveryResult> {
	const refuse = (domain: DomainRecord, failure: string) => ({
		domain,
		stopped: false,
		failure,
	});
	const domain = getDomain(db, domainId);
	if (!domain) throw new DirectLaunchError("backend");
	if (
		domain.profileVersion !== 2 ||
		domain.backend !== "crun" ||
		typeof domain.cgroupLeaf !== "string"
	)
		return refuse(domain, "backend");
	// Production recovery only ever targets the real cgroup mount
	// (mirrors preflightDirect); fake parents stay behind the test seam.
	if (
		!options.allowFakeParent &&
		options.cgroupParent !== CGROUP_MOUNT &&
		!options.cgroupParent.startsWith(`${CGROUP_MOUNT}/`)
	)
		return refuse(domain, "backend");
	// The store cannot prove controller death (no heartbeat); the trusted
	// caller must attest it. Without attestation, touch nothing.
	if (options.controllerGone !== true) return refuse(domain, "interrupted");
	const startedRef = domain.events.find(
		(e) => e.kind === "started",
	)?.evidenceRef;
	const m = /^trace:direct-started:leaf:(\d+):(\d+)$/.exec(startedRef ?? "");
	if (!m) return refuse(domain, "cleanup");
	// systemd-manager launches anchor the <leaf>.scope cgroup instead
	// of the cgroupfs leaf; try that generation when the leaf is absent
	// (identity is still verified against started evidence).
	const leafCandidates = [
		join(options.cgroupParent, domain.cgroupLeaf),
		join(options.cgroupParent, `${domain.cgroupLeaf}.scope`),
	];
	let fd: number | undefined;
	let leafDir = leafCandidates[0]!;
	for (const candidate of leafCandidates) {
		try {
			fd = openSync(
				candidate,
				constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
			);
			leafDir = candidate;
			break;
		} catch {}
	}
	if (fd === undefined) return refuse(domain, "cleanup");
	try {
		const st = fstatSync(fd, { bigint: true });
		if (String(st.dev) !== m[1] || String(st.ino) !== m[2])
			return refuse(domain, "cleanup");
		try {
			writeFileSync(`/proc/self/fd/${fd}/cgroup.kill`, "1");
		} catch {}
		const deadline = Date.now() + (options.timeoutMs ?? 3000);
		// Identity was verified at open; a generation that then shows
		// anchoredRemoval evidence was removed only when empty.
		const drained = (): boolean => {
			const value = populatedFromFd(fd);
			return value === 0 || (value === null && anchoredRemoval(fd, leafDir));
		};
		let empty = drained();
		while (!empty && Date.now() < deadline) {
			await sleep(25);
			empty = drained();
		}
		if (!empty) return refuse(domain, "cleanup");
		const evidenceRef = `trace:direct-recovered-stopped:leaf:${m[1]}:${m[2]}`;
		const recorded = db
			.transaction(() => {
				const updated = recordDomainObservation(db, domainId, {
					kind: "unknown",
					evidenceRef,
				});
				const action = getAction(db, {
					runId: domain.runId,
					threadId: domain.threadId,
					actionId: domainId,
				});
				if (action?.outcome === "pending") {
					recordFinish(db, {
						runId: domain.runId,
						threadId: domain.threadId,
						actionId: domainId,
						actor: "system:supervisor",
						outcome: "interrupted",
						evidenceRef,
					});
				}
				return updated;
			})
			.immediate();
		return { domain: recorded, stopped: true, failure: null };
	} catch {
		return refuse(domain, "cleanup");
	} finally {
		try {
			closeSync(fd);
		} catch {}
	}
}

export interface DirectReconcileOptions {
	cgroupParent: string;
	controllerGone?: boolean;
	actor: string;
	evidenceRef: string;
	successorOwner: string;
	successorEpoch: number;
	nowMs?: number;
	/** Test seam only (fake sysfs parents); production/CLI never set it. */
	allowFakeParent?: boolean;
}

/**
 * Trusted supervisor verification and human-approved reconciliation of an
 * interrupted v2 direct domain (ADR-034). Confirms controller death,
 * matches persisted started/recovered-stopped device+inode, requires
 * absence of both leaf and scope, and records the disposition atomically.
 */
export function reconcileDirectDomain(
	db: import("bun:sqlite").Database,
	domainId: string,
	options: DirectReconcileOptions,
): DomainRecord {
	if (options.controllerGone !== true)
		throw new Error("Controller death must be attested");
	if (
		!options.allowFakeParent &&
		options.cgroupParent !== CGROUP_MOUNT &&
		!options.cgroupParent.startsWith(`${CGROUP_MOUNT}/`)
	)
		throw new Error("Invalid cgroup parent");
	let parentStat: ReturnType<typeof lstatSync>;
	try {
		parentStat = lstatSync(options.cgroupParent);
	} catch {
		throw new Error("Cgroup parent inspection failed");
	}
	if (!parentStat.isDirectory())
		throw new Error("Cgroup parent is not a directory");
	const domain = getDomain(db, domainId);
	if (!domain) throw new Error("No such domain");
	if (
		domain.profileVersion !== 2 ||
		domain.backend !== "crun" ||
		typeof domain.cgroupLeaf !== "string"
	)
		throw new Error("Domain reconciliation requires profile v2 crun");
	const started = domain.events.find((e) => e.kind === "started");
	const startMatch = /^trace:direct-started:leaf:(\d+):(\d+)$/.exec(
		started?.evidenceRef ?? "",
	);
	const last = domain.events.at(-1);
	const recMatch = /^trace:direct-recovered-stopped:leaf:(\d+):(\d+)$/.exec(
		last?.evidenceRef ?? "",
	);
	if (
		!started ||
		!startMatch ||
		!last ||
		last.kind !== "unknown" ||
		!recMatch ||
		last.id <= started.id ||
		recMatch[1] !== startMatch[1] ||
		recMatch[2] !== startMatch[2]
	)
		throw new Error("Missing or mismatched domain recovery proof");
	for (const candidate of [
		join(options.cgroupParent, domain.cgroupLeaf),
		join(options.cgroupParent, `${domain.cgroupLeaf}.scope`),
	]) {
		try {
			lstatSync(candidate, { bigint: true });
		} catch (error) {
			if ((error as { code?: string }).code === "ENOENT") continue;
			throw new Error("Cgroup absence check failed");
		}
		throw new Error("Cgroup leaf or scope still exists; recover first");
	}
	return reconcileDomain(db, {
		domainId,
		startedEventId: started.id,
		recoveryEventId: last.id,
		dev: startMatch[1]!,
		ino: startMatch[2]!,
		actor: options.actor,
		evidenceRef: options.evidenceRef,
		successorOwner: options.successorOwner,
		successorEpoch: options.successorEpoch,
		...(options.nowMs !== undefined ? { nowMs: options.nowMs } : {}),
	});
}
