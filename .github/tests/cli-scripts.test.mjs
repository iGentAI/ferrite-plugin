// @ts-check
// Smoke tests for skills/ferrite/scripts/{install,check,uninstall}-cli.sh
// against a bundled archive in a throwaway plugin root. The hosted download
// path is exercised only up to the point where it would reach the network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { VERSION, archiveName, cleanup, fakeCli, hermeticEnv, packageRoot, sha256, target } from "./fixture.mjs";

after(cleanup);

const SCRIPTS = ["install-cli.sh", "check-cli.sh", "uninstall-cli.sh"].map((name) => `skills/ferrite/scripts/${name}`);
const skip = target ? false : `no Ferrite CLI archive for ${process.platform}/${process.arch}`;

/** @param {Parameters<typeof packageRoot>[0]} [options] */
function plugin(options = {}) {
  const made = packageRoot({ files: SCRIPTS, ...options });
  return { ...made, bin: path.join(made.base, "bin") };
}

/**
 * @param {ReturnType<typeof plugin>} where
 * @param {string} script
 * @param {string[]} [args]
 * @param {Record<string, string>} [env]
 */
function sh(where, script, args = [], env = {}) {
  return spawnSync("/bin/sh", [path.join(where.root, "skills/ferrite/scripts", script), ...args], {
    encoding: "utf8",
    env: hermeticEnv(where.base, { FERRITE_CLI_BIN_DIR: where.bin, ...env }),
    timeout: 60_000,
  });
}

test("installs, reports ready, reinstalls idempotently and uninstalls", { skip }, () => {
  const where = plugin();
  const installed = sh(where, "install-cli.sh", ["--bin-dir", where.bin]);
  assert.equal(installed.status, 0, installed.stderr);
  assert.equal(installed.stdout, `Installed Ferrite CLI ${VERSION} at ${where.bin}/ferrite\n`);
  assert.equal(fs.statSync(path.join(where.bin, "ferrite")).mode & 0o777, 0o755);
  assert.equal(fs.readFileSync(path.join(where.bin, ".ferrite-LICENSE"), "utf8"), "MIT\n");
  const receipt = fs.readFileSync(path.join(where.bin, ".ferrite-plugin-receipt"), "utf8");
  assert.equal(receipt, `version=${VERSION}\nsha256=${sha256(fs.readFileSync(where.archive))}\npath=${where.bin}/ferrite\nlicense=${where.bin}/.ferrite-LICENSE\n`);

  const again = sh(where, "install-cli.sh", ["--bin-dir", where.bin]);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /is already installed/);

  const PATH = `${where.bin}${path.delimiter}/usr/bin${path.delimiter}/bin`;
  const ready = sh(where, "check-cli.sh", [], { PATH });
  assert.equal(ready.status, 0, ready.stderr);
  assert.deepEqual(JSON.parse(ready.stdout), { status: "ready", compatible: true, expected: VERSION, actual: VERSION, path: `${where.bin}/ferrite` });

  const removed = sh(where, "uninstall-cli.sh");
  assert.equal(removed.status, 0, removed.stderr);
  assert.deepEqual(fs.readdirSync(where.bin), []);
});

test("check-cli.sh reports a missing CLI and a version mismatch", { skip }, () => {
  const where = plugin();
  const missing = sh(where, "check-cli.sh");
  assert.equal(missing.status, 1);
  assert.deepEqual(JSON.parse(missing.stdout), { status: "missing", compatible: false });
  fs.mkdirSync(where.bin);
  fs.writeFileSync(path.join(where.bin, "ferrite"), fakeCli("0.0.1"), { mode: 0o755 });
  const mismatch = sh(where, "check-cli.sh", [], { PATH: `${where.bin}${path.delimiter}/usr/bin${path.delimiter}/bin` });
  assert.equal(mismatch.status, 2);
  assert.equal(JSON.parse(mismatch.stdout).status, "version_mismatch");
});

test("install-cli.sh refuses a checksum mismatch and a mismatched archive version", { skip }, () => {
  const tampered = plugin({ checksums: (line) => `${"0".repeat(64)}${line.slice(64)}` });
  const refused = sh(tampered, "install-cli.sh");
  assert.equal(refused.status, 68);
  assert.match(refused.stderr, /checksum mismatch/);
  assert.ok(!fs.existsSync(tampered.bin));

  const wrongVersion = plugin({ cliVersion: "9.9.9" });
  const refusedVersion = sh(wrongVersion, "install-cli.sh");
  assert.equal(refusedVersion.status, 71);
  assert.match(refusedVersion.stderr, /artifact version 9\.9\.9 does not match pinned version/);
});

test("install-cli.sh will not replace a different CLI without --force", { skip }, () => {
  const where = plugin();
  fs.mkdirSync(where.bin);
  fs.writeFileSync(path.join(where.bin, "ferrite"), fakeCli("0.0.1"), { mode: 0o755 });
  const refused = sh(where, "install-cli.sh");
  assert.equal(refused.status, 73);
  assert.match(refused.stderr, /contains version 0\.0\.1; rerun with --force/);
  const forced = sh(where, "install-cli.sh", ["--force"]);
  assert.equal(forced.status, 0, forced.stderr);
});

test("install-cli.sh without a bundled archive needs a pinned checksum before any download", { skip }, () => {
  const where = plugin();
  fs.rmSync(where.archive);
  fs.writeFileSync(path.join(where.root, "skills/ferrite/scripts/SHA256SUMS"), `${"a".repeat(64)}  ${archiveName("0.0.0")}\n`);
  const result = sh(where, "install-cli.sh");
  assert.equal(result.status, 67);
  assert.match(result.stderr, /no pinned checksum for/);
});

test("uninstall-cli.sh refuses a binary it did not install", { skip }, () => {
  const where = plugin();
  fs.mkdirSync(where.bin);
  fs.writeFileSync(path.join(where.bin, "ferrite"), fakeCli(), { mode: 0o755 });
  const result = sh(where, "uninstall-cli.sh");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /refusing to remove an unowned binary/);
  assert.ok(fs.existsSync(path.join(where.bin, "ferrite")));
});

test("install-cli.sh rejects unknown arguments", { skip }, () => {
  const result = sh(plugin(), "install-cli.sh", ["--bogus"]);
  assert.equal(result.status, 64);
  assert.match(result.stderr, /^usage: install-cli\.sh/);
});

test("install-cli.sh says a binary cannot run here, and leaves nothing behind", { skip }, () => {
  const where = plugin({ members: { ferrite: "#!/bin/sh\necho 'no such loader' >&2\nexit 127\n", LICENSE: "MIT\n" } });
  const result = sh(where, "install-cli.sh");
  assert.equal(result.status, 71);
  assert.match(result.stderr, /no such loader\n.*does not run on this machine, so nothing was installed/);
  assert.doesNotMatch(result.stderr, /does not match pinned version/);
  assert.deepEqual(fs.readdirSync(where.bin), []);
});

test("a CLI newer than the pin is compatible and is not replaced", { skip }, () => {
  for (const [version, newer] of /** @type {const} */ ([["1.2.4", true], ["1.10.0", true], ["2.0.0", true], ["1.2.2", false], ["0.9.9", false], ["unknown", false]])) {
    const where = plugin();
    fs.rmSync(where.archive);
    fs.mkdirSync(where.bin);
    const cli = path.join(where.bin, "ferrite");
    fs.writeFileSync(cli, fakeCli(version), { mode: 0o755 });
    const installed = sh(where, "install-cli.sh");
    assert.equal(installed.status, newer ? 0 : 73, `${version}: ${installed.stderr}`);
    assert.equal(fs.readFileSync(cli, "utf8"), fakeCli(version));
    const checked = sh(where, "check-cli.sh", [], { PATH: `${where.bin}${path.delimiter}/usr/bin${path.delimiter}/bin` });
    assert.equal(checked.status, newer ? 0 : 2, version);
    assert.deepEqual(JSON.parse(checked.stdout), { status: newer ? "newer" : "version_mismatch", compatible: newer, expected: VERSION, actual: version, path: cli });
  }
});
