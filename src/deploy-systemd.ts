import { randomUUID } from "node:crypto";
import {
	cpSync,
	existsSync,
	lstatSync,
	mkdirSync,
	readlinkSync,
	realpathSync,
	renameSync,
	rmSync,
	symlinkSync,
} from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import {
	assertPinnedArtifactHash,
	buildDeployManifest,
	type DeployTargetAdapter,
	type DeployTargetInspection,
	type DeployTargetStep,
} from "./deploy.ts";

export interface SystemdDeployAdapterOptions {
	targetStore: string;
	targetDir: string;
	serviceName: string;
	healthUrl?: string;
	resolveArtifactDir: (manifestSha256: string) => string;
	runCommand?: (argv: string[]) => number;
	probe?: (healthUrl: string) => Promise<boolean>;
	healthTimeoutMs?: number;
}

const SERVICE_RE = /^[a-z0-9][a-z0-9._-]{0,63}\.service$/;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]", "::1"]);

function assertRealDir(dir: string, label: string): string {
	if (typeof dir !== "string" || !isAbsolute(dir))
		throw new Error(`${label} must be an absolute path`);
	const st = lstatSync(dir);
	if (st.isSymbolicLink() || !st.isDirectory())
		throw new Error(`${label} must be a real directory (no symlink)`);
	const real = realpathSync(dir);
	if (real !== resolve(dir))
		throw new Error(`${label} path contains a symlink component`);
	return real;
}

function validateHealthUrl(url: string): string {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		throw new Error("Invalid health URL");
	}
	if (
		(parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
		!LOOPBACK_HOSTS.has(parsed.hostname)
	)
		throw new Error("Health URL must target a loopback address");
	return parsed.toString();
}

function defaultRunCommand(argv: string[]): number {
	const proc = Bun.spawnSync(argv, {
		stdout: "ignore",
		stderr: "ignore",
		stdin: "ignore",
	});
	return proc.exitCode ?? 1;
}

async function defaultProbe(url: string, timeoutMs: number): Promise<boolean> {
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), timeoutMs);
	try {
		const res = await fetch(url, { signal: ctrl.signal, redirect: "error" });
		return res.ok;
	} catch {
		return false;
	} finally {
		clearTimeout(timer);
	}
}

export function createSystemdDeployAdapter(
	options: SystemdDeployAdapterOptions,
): DeployTargetAdapter {
	if (
		typeof options.targetStore !== "string" ||
		options.targetStore.trim().length === 0
	)
		throw new Error("Invalid targetStore");
	if (
		typeof options.serviceName !== "string" ||
		!SERVICE_RE.test(options.serviceName)
	)
		throw new Error("Invalid systemd service name");
	const targetDir = assertRealDir(options.targetDir, "targetDir");
	const healthUrl = options.healthUrl
		? validateHealthUrl(options.healthUrl)
		: null;
	const timeoutMs = options.healthTimeoutMs ?? 5000;
	const runCommand = options.runCommand ?? defaultRunCommand;
	const probe =
		options.probe ?? ((url: string) => defaultProbe(url, timeoutMs));
	const releasesDir = join(targetDir, "releases");
	const currentLink = join(targetDir, "current");

	const assertStore = (targetStore: string): void => {
		if (targetStore !== options.targetStore)
			throw new Error("Target store does not match systemd adapter binding");
	};

	const stageRelease = (manifestSha256: string): string => {
		mkdirSync(releasesDir, { recursive: true, mode: 0o750 });
		const releaseDir = join(releasesDir, manifestSha256);
		if (existsSync(releaseDir)) {
			const existing = buildDeployManifest(releaseDir);
			if (existing.manifestSha256 !== manifestSha256)
				throw new Error("Existing release directory hash conflict");
			return releaseDir;
		}
		const sourceDir = assertRealDir(
			options.resolveArtifactDir(manifestSha256),
			"artifactDir",
		);
		const srcManifest = buildDeployManifest(sourceDir);
		if (srcManifest.manifestSha256 !== manifestSha256)
			throw new Error("Source artifact digest mismatch");
		const tmpDir = join(releasesDir, `.tmp-${manifestSha256}-${randomUUID()}`);
		try {
			cpSync(sourceDir, tmpDir, {
				recursive: true,
				dereference: false,
				preserveTimestamps: true,
			});
			const staged = buildDeployManifest(tmpDir);
			if (staged.manifestSha256 !== manifestSha256)
				throw new Error("Staged release digest mismatch");
			renameSync(tmpDir, releaseDir);
		} catch (err) {
			rmSync(tmpDir, { recursive: true, force: true });
			throw err;
		}
		return releaseDir;
	};

	const atomicSwapCurrent = (releaseDir: string): void => {
		const tmpLink = join(targetDir, `.current-${randomUUID()}`);
		try {
			symlinkSync(releaseDir, tmpLink);
			renameSync(tmpLink, currentLink);
		} catch (err) {
			rmSync(tmpLink, { force: true });
			throw err;
		}
	};

	return {
		applyStep: async (step: DeployTargetStep) => {
			assertStore(step.targetStore);
			if (step.stepId !== "bundle")
				throw new Error("Systemd adapter supports bundle step only");
			const sha = assertPinnedArtifactHash(step.manifestSha256);
			const releaseDir = stageRelease(sha);
			atomicSwapCurrent(releaseDir);
			const exit = runCommand([
				"systemctl",
				"--user",
				"restart",
				options.serviceName,
			]);
			if (exit !== 0) {
				return {
					outcome: "unknown",
					receiptRef: `trace:systemd:${options.serviceName}:${sha.slice(0, 12)}:restart-exit-${exit}`,
				};
			}
			return {
				outcome: "applied",
				receiptRef: `trace:systemd:${options.serviceName}:${sha.slice(0, 12)}`,
			};
		},
		inspect: async (targetStore: string): Promise<DeployTargetInspection> => {
			assertStore(targetStore);
			if (!existsSync(currentLink))
				return { healthy: false, manifestSha256: null };
			const st = lstatSync(currentLink);
			if (!st.isSymbolicLink()) return { healthy: false, manifestSha256: null };
			const linkTarget = resolve(targetDir, readlinkSync(currentLink));
			const releasesPrefix = `${releasesDir}/`;
			if (!linkTarget.startsWith(releasesPrefix))
				return { healthy: false, manifestSha256: null };
			const leaf = linkTarget.slice(releasesPrefix.length);
			if (!/^[a-f0-9]{64}$/.test(leaf))
				return { healthy: false, manifestSha256: null };
			const live = buildDeployManifest(linkTarget);
			if (live.manifestSha256 !== leaf)
				throw new Error("Live release directory failed hash verification");
			const active =
				runCommand([
					"systemctl",
					"--user",
					"is-active",
					"--quiet",
					options.serviceName,
				]) === 0;
			const probed = healthUrl ? await probe(healthUrl) : true;
			return {
				healthy: active && probed,
				manifestSha256: live.manifestSha256,
			};
		},
	};
}
