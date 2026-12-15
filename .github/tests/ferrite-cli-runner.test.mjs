// @ts-check
// artifacts/ferrite-cli-runner.mjs is `npx ferrite`: it verifies the bundled
// archive against SHA256SUMS, caches the binary keyed by the archive digest, and
// runs it with the caller's arguments and exit status.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { VERSION, archiveName, cleanup, fakeCli, hermeticEnv, packageRoot, target } from "./fixture.mjs";

after(cleanup);

const RUNNER = "artifacts/ferrite-cli-runner.mjs";
const skip = target ? false : `no Ferrite CLI archive for ${process.platform}/${process.arch}`;

/**
 * @param {{ base: string, root: string }} fixture
 * @param {string[]} args
 */
function run(fixture, args) {
  return spawnSync(process.execPath, [path.join(fixture.root, RUNNER), ...args], {
    encoding: "utf8",
    env: hermeticEnv(fixture.base),
    timeout: 60_000,
  });
}

/** @param {string} base */
function cachedBinaries(base) {
  /** @type {string[]} */
  const found = [];
  const walk = (/** @type {string} */ directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const child = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(child);
      else if (entry.name === "ferrite") found.push(child);
    }
  };
  walk(path.join(base, "cache", "ferrite-cli"));
  return found;
}

test("verifies, caches and runs the bundled CLI with the caller's arguments", { skip }, () => {
  const fixture = packageRoot({ files: [RUNNER] });
  const first = run(fixture, ["deploy", "--json"]);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(first.stdout, "fake ferrite ran with: deploy --json\n");
  const [cached] = cachedBinaries(fixture.base);
  assert.ok(cached, "the binary is cached under XDG_CACHE_HOME");
  assert.match(cached, new RegExp(`ferrite-cli/${VERSION}/${target}/[0-9a-f]{16}/ferrite$`));
  assert.equal(fs.statSync(cached).mode & 0o777, 0o755);
  const second = run(fixture, ["status"]);
  assert.equal(second.status, 0, second.stderr);
  assert.equal(second.stdout, "fake ferrite ran with: status\n");
});

test("passes the CLI's exit status through", { skip }, () => {
  const fixture = packageRoot({ files: [RUNNER] });
  assert.equal(run(fixture, ["exit-with", "7"]).status, 7);
});

test("ends by the signal that stopped the CLI, and leaves no CLI running", { skip }, async () => {
  const fixture = packageRoot({ files: [RUNNER] });
  for (const signal of /** @type {const} */ (["SIGINT", "SIGTERM", "SIGHUP"])) {
    const runner = spawn(process.execPath, [path.join(fixture.root, RUNNER), "wait"], { env: hermeticEnv(fixture.base), stdio: ["ignore", "pipe", "inherit"] });
    const ended = new Promise((resolve) => runner.on("exit", (status, by) => resolve({ status, by })));
    const cli = await new Promise((resolve) => runner.stdout.once("data", (chunk) => resolve(Number(String(chunk)))));
    runner.kill(signal);
    assert.deepEqual(await ended, { status: null, by: signal });
    assert.throws(() => process.kill(cli, 0), { code: "ESRCH" });
  }
});

test("replaces a tampered cached binary with the verified one", { skip }, () => {
  const fixture = packageRoot({ files: [RUNNER] });
  assert.equal(run(fixture, ["--version"]).status, 0);
  const [cached] = cachedBinaries(fixture.base);
  fs.writeFileSync(cached, "#!/bin/sh\necho tampered\n", { mode: 0o755 });
  const result = run(fixture, ["hello"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "fake ferrite ran with: hello\n");
  assert.doesNotMatch(fs.readFileSync(cached, "utf8"), /tampered/);
});

test("refuses an archive whose checksum does not match", { skip }, () => {
  const fixture = packageRoot({ files: [RUNNER], checksums: (line) => `${"0".repeat(64)}${line.slice(64)}` });
  const result = run(fixture, ["--version"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /checksum mismatch/);
  assert.equal(result.stdout, "");
});

test("refuses when SHA256SUMS does not list the archive", { skip }, () => {
  const fixture = packageRoot({ files: [RUNNER], checksums: () => `${"a".repeat(64)}  some-other.tar.gz\n` });
  const result = run(fixture, ["--version"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, new RegExp(`checksum is missing for ${archiveName().replaceAll(".", "\\.")}`));
});

test("refuses an archive with members beyond the binary and its licence", { skip }, () => {
  const fixture = packageRoot({ files: [RUNNER], members: { ferrite: fakeCli(), "extra.sh": "echo extra\n" } });
  const result = run(fixture, ["--version"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /unexpected archive layout/);
});

test("refuses an archive holding a different CLI version", { skip }, () => {
  const fixture = packageRoot({ files: [RUNNER], cliVersion: "9.9.9" });
  const result = run(fixture, ["--version"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, new RegExp(`does not contain Ferrite CLI ${VERSION.replaceAll(".", "\\.")}`));
});
