#!/usr/bin/env bun
// Reproducible direct-domain rootfs builder (WP-1h).
// Pins: debian:12-slim amd64 manifest digest + verified Bun 1.4.4 binary
// SHA-256. Fails closed on any drift. Outputs a stripped rootfs + manifest.
import { createHash } from "node:crypto";
import {
	closeSync,
	cpSync,
	existsSync,
	lstatSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	readSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { directRootfsManifest } from "../src/runner-direct.ts";

const DEBIAN_DIGEST =
	"sha256:311f7a192fd9a92b165a86b32fa3aae9005b11849bfb1db2d4fd784559ee464f";
const BUN_SHA256 =
	"10702245766b225e70bbf6235fd6b47214fd94b4760d00ffaed8ab0df57ac235";
// Pinned Debian snapshot for the in-chroot apt upgrade: freezing the
// archive timestamp makes package versions (and the CA bundle from
// the ca-certificates package) reproducible across hosts and time.
// Bumping this timestamp is a deliberate re-pin (new rootfs manifest).
const APT_SNAPSHOT_TS = "20251216T000000Z";
const HUB_TAG_URL =
	"https://hub.docker.com/v2/repositories/library/debian/tags/12-slim";
const TOKEN_URL =
	"https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/debian:pull";
const REGISTRY = "https://registry-1.docker.io/v2/library/debian";

function sha256File(path: string): string {
	const hash = createHash("sha256");
	const fd = openSync(path, "r");
	try {
		const buf = Buffer.alloc(1 << 20);
		let read = 0;
		while ((read = readSync(fd, buf, 0, buf.length, null)) > 0)
			hash.update(buf.subarray(0, read));
	} finally {
		closeSync(fd);
	}
	return hash.digest("hex");
}

function arg(name: string): string | undefined {
	const i = process.argv.indexOf(`--${name}`);
	return i >= 0 ? process.argv[i + 1] : undefined;
}

async function fetchJson(url: string, headers: Record<string, string> = {}) {
	const res = await fetch(url, {
		headers: { "User-Agent": "Loom-WP1h", ...headers },
	});
	if (!res.ok) throw new Error(`fetch failed ${res.status}: ${url}`);
	return res.json();
}

async function downloadBlob(digest: string, cacheDir: string): Promise<string> {
	const hex = digest.slice("sha256:".length);
	const dest = join(cacheDir, `${hex}.blob`);
	if (existsSync(dest) && sha256File(dest) === hex) return dest;
	const tokenBody = (await fetchJson(TOKEN_URL)) as { token: string };
	const res = await fetch(`${REGISTRY}/blobs/${digest}`, {
		headers: { Authorization: `Bearer ${tokenBody.token}` },
	});
	if (!res.ok) throw new Error(`blob fetch failed ${res.status}: ${digest}`);
	const bytes = new Uint8Array(await res.arrayBuffer());
	writeFileSync(dest, bytes);
	if (sha256File(dest) !== hex)
		throw new Error(`blob hash mismatch: ${digest}`);
	return dest;
}

function run(cmd: string[], what: string): void {
	const child = Bun.spawnSync(cmd, { stdout: "inherit", stderr: "inherit" });
	if (child.exitCode !== 0)
		throw new Error(`${what} failed (${child.exitCode})`);
}

async function main(): Promise<void> {
	const out = arg("out") ?? "/tmp/opencode/wp1h/rootfs";
	const cache = arg("cache") ?? "/tmp/opencode/wp1h/cache";
	const bunBinary = arg("bun-binary");
	const skipApt = process.argv.includes("--skip-apt");
	if (!bunBinary)
		throw new Error("--bun-binary <path-to-verified-bun> is required");
	if (!out.startsWith("/")) throw new Error("--out must be an absolute path");
	rmSync(out, { recursive: true, force: true });
	mkdirSync(out, { recursive: true });
	mkdirSync(cache, { recursive: true });

	const tag = (await fetchJson(HUB_TAG_URL)) as {
		images: { architecture: string; digest: string }[];
	};
	const amd64 = tag.images.find((i) => i.architecture === "amd64");
	if (!amd64 || amd64.digest !== DEBIAN_DIGEST)
		throw new Error(`debian:12-slim digest drift: ${amd64?.digest}`);

	const tokenBody = (await fetchJson(TOKEN_URL)) as { token: string };
	const manifestRes = await fetch(`${REGISTRY}/manifests/${DEBIAN_DIGEST}`, {
		headers: {
			Authorization: `Bearer ${tokenBody.token}`,
			Accept:
				"application/vnd.oci.image.manifest.v1+json,application/vnd.docker.distribution.manifest.v2+json",
			"User-Agent": "Loom-WP1h",
		},
	});
	if (!manifestRes.ok)
		throw new Error(`manifest fetch failed ${manifestRes.status}`);
	const manifestBytes = new Uint8Array(await manifestRes.arrayBuffer());
	const manifestHash = createHash("sha256").update(manifestBytes).digest("hex");
	if (`sha256:${manifestHash}` !== DEBIAN_DIGEST)
		throw new Error("manifest digest mismatch");
	const manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as {
		config: { digest: string };
		layers: { digest: string }[];
	};

	await downloadBlob(manifest.config.digest, cache);
	for (const layer of manifest.layers) {
		const blob = await downloadBlob(layer.digest, cache);
		run(["tar", "--no-same-owner", "-xzf", blob, "-C", out], "unpack layer");
	}

	// Pristine resolv.conf is restored after the apt step (host copy leaks in).
	const pristineResolv = readFileSync(join(out, "etc/resolv.conf"));

	if (sha256File(bunBinary) !== BUN_SHA256)
		throw new Error("bun binary sha256 mismatch (pin BUN_SHA256)");
	mkdirSync(join(out, "usr/local/bin"), { recursive: true });
	cpSync(bunBinary, join(out, "usr/local/bin/bun"));
	// cpSync preserves mode from source extraction; force executable.
	const { chmodSync } = await import("node:fs");
	chmodSync(join(out, "usr/local/bin/bun"), 0o755);

	const passwdPath = join(out, "etc/passwd");
	const passwd = readFileSync(passwdPath, "utf8");
	if (!passwd.includes(":65532:"))
		writeFileSync(
			passwdPath,
			`${passwd.trimEnd()}\nworker:x:65532:65532:worker:/workspace:/usr/sbin/nologin\n`,
		);
	const groupPath = join(out, "etc/group");
	const group = readFileSync(groupPath, "utf8");
	if (!group.includes(":65532:"))
		writeFileSync(groupPath, `${group.trimEnd()}\nworker:x:65532:\n`);
	if (!skipApt) {
		const scriptPath = join(cache, "upgrade.sh");
		const q = (p: string) => `'${p.replaceAll("'", "'\\''")}'`;
		writeFileSync(
			scriptPath,
			`#!/usr/bin/env bash
set -euo pipefail
ROOT=${q(out)}
mount --make-rprivate /
mount -t proc proc "$ROOT/proc"
for d in null zero full random urandom tty; do
  touch "$ROOT/dev/$d"
  mount --bind "/dev/$d" "$ROOT/dev/$d"
done
mkdir -p "$ROOT/dev/pts" "$ROOT/dev/shm"
mount -t devpts devpts "$ROOT/dev/pts" || true
cp -L /etc/resolv.conf "$ROOT/etc/resolv.conf" || true
for f in "$ROOT"/etc/apt/sources.list "$ROOT"/etc/apt/sources.list.d/*.sources; do
  [ -f "$f" ] || continue
  sed -i -e "s|https\?://deb.debian.org/debian|http://snapshot.debian.org/archive/debian/${APT_SNAPSHOT_TS}|g" -e "s|https\?://security.debian.org/debian-security|http://snapshot.debian.org/archive/debian-security/${APT_SNAPSHOT_TS}|g" "$f"
done
aptget() {
  chroot "$ROOT" /usr/bin/env -i PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin DEBIAN_FRONTEND=noninteractive HOME=/root /usr/bin/apt-get -o APT::Sandbox::User=root -o Acquire::Check-Valid-Until=false "$@"
}
aptget update
aptget -y -o Dpkg::Options::="--force-confdef" -o Dpkg::Options::="--force-confold" install -y ca-certificates
aptget -y -o Dpkg::Options::="--force-confdef" -o Dpkg::Options::="--force-confold" upgrade
chroot "$ROOT" /usr/bin/env -i PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin HOME=/root /usr/sbin/update-ca-certificates --fresh
`,
		);
		run(
			[
				"unshare",
				"-Urmpf",
				"--map-users=auto",
				"--map-groups=auto",
				"bash",
				scriptPath,
			],
			"apt upgrade",
		);
	}

	// CA bundle after apt: generated inside the chroot by
	// update-ca-certificates from the snapshot-pinned ca-certificates
	// package (never the host bundle — that made the manifest
	// host-dependent). Materialize a regular file if it is a symlink.
	const etcBundle = join(out, "etc/ssl/certs/ca-certificates.crt");
	if (lstatSync(etcBundle).isSymbolicLink()) {
		const target = readlinkSync(etcBundle);
		const resolved = join(
			out,
			target.startsWith("/") ? target.slice(1) : target,
		);
		const contents = readFileSync(resolved);
		rmSync(etcBundle, { force: true });
		writeFileSync(etcBundle, contents);
	}
	if (
		lstatSync(join(out, "etc/ssl/certs/ca-certificates.crt")).isSymbolicLink()
	)
		throw new Error("ca bundle copy remained a symlink");

	// Hygiene strip (WP-1g): apt state/logs out, pristine resolv.conf back.
	// Volatile logs/caches (alternatives.log timestamps, ldconfig aux-cache)
	// are stripped too so the manifest is reproducible run-to-run.
	for (const dir of ["var/lib/apt/lists", "var/log/apt"]) {
		const abs = join(out, dir);
		if (existsSync(abs))
			for (const entry of readdirSync(abs))
				rmSync(join(abs, entry), { recursive: true, force: true });
	}
	const archives = join(out, "var/cache/apt/archives");
	if (existsSync(archives))
		for (const entry of readdirSync(archives))
			if (entry.endsWith(".deb"))
				rmSync(join(archives, entry), { force: true });
	for (const entry of readdirSync(join(out, "var/log")))
		if (entry.startsWith("dpkg.log") || entry === "alternatives.log")
			rmSync(join(out, "var/log", entry), { force: true });
	rmSync(join(out, "var/cache/ldconfig/aux-cache"), { force: true });
	writeFileSync(join(out, "etc/resolv.conf"), pristineResolv);

	console.log(
		JSON.stringify(
			{
				debianDigest: DEBIAN_DIGEST,
				bunSha256: BUN_SHA256,
				rootfsManifestSha256: directRootfsManifest(out),
				out,
			},
			null,
			1,
		),
	);
}

main().catch((error) => {
	console.error(`build-direct-rootfs: ${String(error)}`);
	process.exit(1);
});
