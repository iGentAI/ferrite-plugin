// @ts-check
// A throwaway package root that looks like the published plugin or npm
// package: VERSION, the scripts under test, and a CLI archive holding a fake
// `ferrite` shell script, with SHA256SUMS pinning it. Nothing here touches the
// network or the caller's home directory.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const VERSION = "1.2.3";

/** The archive target the scripts compute for this machine, or null where none is published. */
export const target = new Map([
  ["darwin:arm64", "darwin-arm64"],
  ["linux:x64", "linux-x86_64"],
  ["linux:arm64", "linux-arm64"],
]).get(`${process.platform}:${process.arch}`) ?? null;

export const archiveName = (version = VERSION) => `ferrite-cli-${version}-${target}.tar.gz`;

const created = new Set();

/** @param {string} prefix */
export function temporaryDirectory(prefix) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), `ferrite-plugin-${prefix}-`));
  created.add(directory);
  return directory;
}

/** Remove every directory this module created; register with node:test's `after`. */
export function cleanup() {
  for (const directory of created) fs.rmSync(directory, { recursive: true, force: true });
  created.clear();
}

/** @param {string | Buffer} bytes */
export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * A POSIX shell script standing in for the CLI. Every call is appended to
 * $FAKE_FERRITE_LOG; `exit-with N` exits N so a test can see the exit status
 * pass through, and `wait` prints its process id and waits to be stopped.
 * $FAKE_FERRITE_ACCOUNT makes `account` fail: `unavailable` as a server error
 * does, `unknown` as a login the platform does not know, until `login` runs.
 * @param {string} version the version `--version` reports
 */
export function fakeCli(version = VERSION) {
  return `#!/bin/sh
if [ -n "\${FAKE_FERRITE_LOG:-}" ]; then printf '%s\\n' "$*" >> "$FAKE_FERRITE_LOG"; fi
case "\${1:-}" in
  --version) printf 'ferrite ${version}\\nsdk-twin: sha256:${"0".repeat(64)}\\n' ;;
  add) exit 0 ;;
  login) : > "$HOME/signed-in"; printf 'the previous login was kept at /backup/credentials\\n' ;;
  account)
    case "\${FAKE_FERRITE_ACCOUNT:-}" in
      unavailable) printf 'error: MCP HTTP 503\\n' >&2; exit 2 ;;
      unknown)
        if [ ! -f "$HOME/signed-in" ]; then
          if [ "\${2:-}" = "--json" ]; then printf '{"reason":"LOGIN_UNKNOWN_TO_PLATFORM"}\\n'; exit 3; fi
          printf 'error: this login is not known to the platform\\n' >&2; exit 2
        fi ;;
    esac
    printf 'account: acct_fake\\n' ;;
  wait) printf '%s\\n' "$$"; exec sleep 60 ;;
  exit-with) exit "$2" ;;
  *) printf 'fake ferrite ran with: %s\\n' "$*" ;;
esac
`;
}

/**
 * Pack `members` (name to contents) into a gzip tarball with the system tar.
 * @param {string} destination
 * @param {Record<string, string>} members
 */
export function packArchive(destination, members) {
  const staging = temporaryDirectory("archive");
  try {
    for (const [name, contents] of Object.entries(members)) {
      fs.writeFileSync(path.join(staging, name), contents, { mode: 0o755 });
    }
    const packed = spawnSync("tar", ["-czf", destination, "-C", staging, ...Object.keys(members).sort()], { encoding: "utf8" });
    if (packed.status !== 0) throw new Error(`tar failed: ${packed.stderr}`);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * Build a package root under a fresh temporary directory.
 * @param {{ files?: string[], cliVersion?: string, members?: Record<string, string>, checksums?: (line: string) => string }} [options]
 *   files: plugin paths copied in; cliVersion: what the fake CLI reports;
 *   members: archive members in place of the default; checksums: rewrites the SHA256SUMS text.
 */
export function packageRoot(options = {}) {
  const base = temporaryDirectory("root");
  const root = path.join(base, "package");
  fs.mkdirSync(path.join(root, "artifacts"), { recursive: true });
  fs.writeFileSync(path.join(root, "VERSION"), `${VERSION}\n`);
  for (const file of options.files ?? []) {
    const source = path.join(pluginRoot, file);
    const destination = path.join(root, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.cpSync(source, destination, { recursive: true });
  }
  const archive = path.join(root, "artifacts", archiveName());
  packArchive(archive, options.members ?? { ferrite: fakeCli(options.cliVersion), LICENSE: "MIT\n" });
  const line = `${sha256(fs.readFileSync(archive))}  ${archiveName()}\n`;
  fs.writeFileSync(path.join(root, "artifacts", "SHA256SUMS"), options.checksums ? options.checksums(line) : line);
  return { base, root, archive };
}

/**
 * An environment for a child that cannot reach the caller's home, credentials,
 * proxies or real CLIs.
 * @param {string} base
 * @param {Record<string, string>} [extra]
 */
export function hermeticEnv(base, extra = {}) {
  const home = path.join(base, "home");
  fs.mkdirSync(home, { recursive: true });
  /** @type {Record<string, string>} */
  const env = {
    HOME: home,
    PATH: ["/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(path.delimiter),
    TMPDIR: os.tmpdir(),
    XDG_CACHE_HOME: path.join(base, "cache"),
    XDG_CONFIG_HOME: path.join(base, "config"),
    XDG_DATA_HOME: path.join(base, "data"),
    FAKE_FERRITE_LOG: path.join(base, "ferrite.log"),
  };
  return { ...env, ...extra };
}
