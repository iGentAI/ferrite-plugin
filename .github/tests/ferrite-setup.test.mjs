// @ts-check
// artifacts/ferrite-setup.mjs installs the CLI, copies the MCP bridge and
// registers it with each coding agent it finds. These tests run it against a
// throwaway package root and home directory, with fake CLIs and a loopback
// downloads server, so no real client configuration or network is touched.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { after, test } from "node:test";
import { VERSION, cleanup, hermeticEnv, packageRoot, pluginRoot, target } from "./fixture.mjs";

after(cleanup);

const SETUP = "artifacts/ferrite-setup.mjs";
const FILES = [SETUP, "lib/instance-urls.mjs", "mcp/bridge.mjs", "vendor/jsonc-parser"];
const skip = target ? false : `no Ferrite CLI archive for ${process.platform}/${process.arch}`;

/**
 * @param {Parameters<typeof packageRoot>[0]} [options]
 */
function fixture(options = {}) {
  const made = packageRoot({ files: FILES, ...options });
  const bin = path.join(made.base, "bin");
  const data = path.join(made.base, "share");
  const home = path.join(made.base, "home");
  return { ...made, bin, data, home };
}

/**
 * Run setup and collect its output. Asynchronous, so a loopback server in this
 * process keeps answering while it runs.
 * @param {ReturnType<typeof fixture>} where
 * @param {string[]} args
 * @param {Record<string, string>} [env]
 * @returns {Promise<{ status: number | null, stdout: string, stderr: string }>}
 */
function setup(where, args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(where.root, SETUP), ...args], {
      env: hermeticEnv(where.base, {
        FERRITE_SETUP_BIN_DIR: where.bin,
        FERRITE_SETUP_DATA_DIR: where.data,
        FERRITE_SETUP_CLIENTS: "",
        ...env,
      }),
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.on("error", reject);
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
  });
}

/** @param {ReturnType<typeof fixture>} where */
function receipt(where) {
  return JSON.parse(fs.readFileSync(path.join(where.home, ".config", "ferrite", "setup.json"), "utf8"));
}

/**
 * Write executable fake client commands that log their arguments.
 * @param {ReturnType<typeof fixture>} where
 * @param {string[]} names
 */
function fakeClients(where, names) {
  const directory = path.join(where.base, "clients");
  fs.mkdirSync(directory, { recursive: true });
  for (const name of names) {
    fs.writeFileSync(path.join(directory, name), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${path.join(where.base, `${name}.log`)}"\n`, { mode: 0o755 });
  }
  return `${directory}${path.delimiter}/usr/bin${path.delimiter}/bin`;
}

/**
 * A loopback downloads location answering each path from `routes` and 404 otherwise.
 * @param {Record<string, Buffer | string>} routes
 */
async function downloads(routes) {
  const server = http.createServer((request, response) => {
    const body = routes[request.url ?? ""];
    response.writeHead(body === undefined ? 404 : 200);
    response.end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return `http://127.0.0.1:${address.port}/releases/${VERSION}`;
}

test("prints help and refuses unknown options", { skip }, async () => {
  const where = fixture();
  const help = await setup(where, ["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^Install the Ferrite CLI/);
  const unknown = await setup(where, ["--frobnicate"]);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /Unknown option: --frobnicate/);
});

test("refuses to run while a bearer token is exported", { skip }, async () => {
  const where = fixture();
  const result = await setup(where, ["--bundled-cli"], { FERRITE_BASE_DOMAIN: "example.test", FERRITE_TOKEN: "t" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /unset FERRITE_TOKEN and FERRITE_MCP_TOKEN/);
  assert.ok(!fs.existsSync(where.bin));
});

test("refuses before installing anything when no instance is selected", { skip }, async () => {
  const where = fixture();
  const result = await setup(where, ["--bundled-cli", "--skip-login"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no instance is selected/);
  assert.ok(!fs.existsSync(where.bin));
});

test("refuses a plain-HTTP endpoint that is not loopback", { skip }, async () => {
  const where = fixture();
  const result = await setup(where, ["--bundled-cli", "--skip-login"], { FERRITE_MCP_ENDPOINT: "http://mcp.example.test/mcp" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /must be an HTTPS \/mcp URL/);
});

test("installs the bundled CLI and bridge and writes the receipt", { skip }, async () => {
  const where = fixture();
  const result = await setup(where, ["--bundled-cli", "--skip-login"], { FERRITE_BASE_DOMAIN: "example.test" });
  assert.equal(result.status, 0, result.stderr);
  const cli = path.join(where.bin, "ferrite");
  assert.equal(fs.statSync(cli).mode & 0o777, 0o755);
  const bridge = path.join(where.data, VERSION, "mcp", "bridge.mjs");
  assert.deepEqual(fs.readFileSync(bridge), fs.readFileSync(path.join(pluginRoot, "mcp", "bridge.mjs")));
  assert.ok(fs.existsSync(path.join(where.data, VERSION, "lib", "instance-urls.mjs")));
  const written = receipt(where);
  assert.equal(written.version, VERSION);
  assert.equal(written.cli, cli);
  assert.equal(written.cliSource, "bundled");
  assert.equal(written.bridge, bridge);
  assert.equal(written.endpoint, "https://mcp.example.test/mcp");
  assert.deepEqual(written.clients, []);
  assert.match(result.stdout, /No supported coding-agent command was detected/);
  assert.match(result.stdout, /Login skipped/);
});

test("refuses a bundled archive whose checksum does not match", { skip }, async () => {
  const where = fixture({ checksums: (line) => `${"0".repeat(64)}${line.slice(64)}` });
  const result = await setup(where, ["--bundled-cli", "--skip-login"], { FERRITE_BASE_DOMAIN: "example.test" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /checksum mismatch/);
  assert.ok(!fs.existsSync(path.join(where.bin, "ferrite")));
});

test("registers the bridge with Claude Code, OpenCode and Pi without losing their settings", { skip }, async () => {
  const where = fixture();
  const PATH = fakeClients(where, ["claude", "opencode"]);
  const config = path.join(where.base, "config");
  fs.mkdirSync(path.join(config, "opencode"), { recursive: true });
  fs.writeFileSync(path.join(config, "opencode", "opencode.jsonc"), '{\n  // keep this comment\n  "theme": "dark",\n}\n');
  fs.mkdirSync(path.join(config, "mcp"), { recursive: true });
  fs.writeFileSync(path.join(config, "mcp", "mcp.json"), JSON.stringify({ mcpServers: { other: { command: "other" } } }));
  const result = await setup(where, ["--bundled-cli", "--skip-login", "--skip-pi-adapter"], {
    FERRITE_BASE_DOMAIN: "example.test",
    FERRITE_SETUP_CLIENTS: "claude,opencode,pi",
    PATH,
  });
  assert.equal(result.status, 0, result.stderr);
  const bridge = path.join(where.data, VERSION, "mcp", "bridge.mjs");
  assert.deepEqual(fs.readFileSync(path.join(where.base, "claude.log"), "utf8").trim().split("\n"), [
    "mcp remove --scope user ferrite",
    `mcp add --scope user --transport stdio ferrite -- node ${bridge}`,
  ]);
  const opencode = fs.readFileSync(path.join(config, "opencode", "opencode.jsonc"), "utf8");
  assert.match(opencode, /\/\/ keep this comment/);
  assert.match(opencode, /"theme": "dark"/);
  assert.match(opencode, new RegExp(`"ferrite": \\{[^}]*"type": "local"[^}]*"command": \\[\\s*"node",\\s*"${bridge.replaceAll("/", "\\/").replaceAll(".", "\\.")}"`));
  const pi = JSON.parse(fs.readFileSync(path.join(config, "mcp", "mcp.json"), "utf8"));
  assert.deepEqual(pi.mcpServers, { other: { command: "other" }, ferrite: { command: "node", args: [bridge] } });
  assert.deepEqual(receipt(where).clients, ["claude", "opencode", "pi"]);
});

test("reports an unsupported client and a missing client command and exits 1", { skip }, async () => {
  const where = fixture();
  const result = await setup(where, ["--bundled-cli", "--skip-login"], {
    FERRITE_BASE_DOMAIN: "example.test",
    FERRITE_SETUP_CLIENTS: "emacs,codex",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /emacs: unsupported client name/);
  assert.match(result.stderr, /codex: Codex was requested but its command is not on PATH/);
});

test("signs in through the CLI for the selected instance", { skip }, async () => {
  const where = fixture();
  const result = await setup(where, ["--bundled-cli"], { FERRITE_BASE_DOMAIN: "example.test" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readFileSync(path.join(where.base, "ferrite.log"), "utf8").trim().split("\n").filter((line) => line !== "--version"), [
    "login --endpoint https://mcp.example.test/mcp --ephemeral",
    "account",
  ]);
  assert.match(result.stdout, /Shared account: acct_fake/);
});

test("preserves a stored login that belongs to another instance", { skip }, async () => {
  const where = fixture();
  const credentials = path.join(where.home, ".config", "ferrite", "credentials.toml");
  fs.mkdirSync(path.dirname(credentials), { recursive: true });
  fs.writeFileSync(credentials, 'endpoint = "https://mcp.other.test/mcp"\ntoken = "keep-me"\n');
  const result = await setup(where, ["--bundled-cli"], { FERRITE_BASE_DOMAIN: "example.test" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /existing login belongs to another instance/);
  assert.match(fs.readFileSync(credentials, "utf8"), /keep-me/);
});

test("refuses a credential document it cannot read", { skip }, async () => {
  const where = fixture();
  const credentials = path.join(where.home, ".config", "ferrite", "credentials.toml");
  fs.mkdirSync(path.dirname(credentials), { recursive: true });
  fs.writeFileSync(credentials, "endpoint = not a string\n");
  const result = await setup(where, ["--bundled-cli"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /not a credential document setup can read/);
});

test("uses the CLI install.sh already verified instead of downloading another", { skip }, async () => {
  const where = fixture();
  const installed = path.join(where.base, "installed-ferrite");
  fs.writeFileSync(installed, "#!/bin/sh\nprintf 'ferrite 4.5.6\\n'\n", { mode: 0o755 });
  const result = await setup(where, ["--skip-login"], { FERRITE_BASE_DOMAIN: "example.test", FERRITE_SETUP_INSTALLED_CLI: installed });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(receipt(where).cliSource, "install.sh");
  assert.equal(receipt(where).cliVersion, "4.5.6");
  assert.ok(!fs.existsSync(path.join(where.bin, "ferrite")));
});

test("falls back to the bundled CLI, with a warning, when the instance publishes none", { skip }, async () => {
  const where = fixture();
  const base = await downloads({});
  const result = await setup(where, ["--skip-login"], { FERRITE_BASE_DOMAIN: "example.test", FERRITE_DOWNLOADS_BASE: base });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /could not be installed .*HTTP 404/);
  assert.match(result.stderr, /Installing the CLI bundled with this plugin/);
  assert.equal(receipt(where).cliSource, "bundled");
  const strict = await setup(fixture(), ["--skip-login", "--require-published-cli"], { FERRITE_BASE_DOMAIN: "example.test", FERRITE_DOWNLOADS_BASE: base });
  assert.equal(strict.status, 1);
  assert.match(strict.stderr, /--require-published-cli forbids installing the bundled CLI/);
});

test("refuses an unsigned or wrongly signed published release instead of falling back", { skip }, async () => {
  const sums = `${"a".repeat(64)}  ferrite-x86_64-unknown-linux-gnu.gz\n`;
  const unsigned = await downloads({ [`/releases/${VERSION}/SHA256SUMS`]: sums });
  const where = fixture();
  const first = await setup(where, ["--skip-login"], { FERRITE_BASE_DOMAIN: "example.test", FERRITE_DOWNLOADS_BASE: unsigned });
  assert.equal(first.status, 1);
  assert.match(first.stderr, /refusing an unsigned release, so nothing was installed/);
  assert.ok(!fs.existsSync(path.join(where.bin, "ferrite")));
  const forged = await downloads({
    [`/releases/${VERSION}/SHA256SUMS`]: sums,
    [`/releases/${VERSION}/SHA256SUMS.sig`]: Buffer.from("not a signature"),
  });
  const second = await setup(fixture(), ["--skip-login"], { FERRITE_BASE_DOMAIN: "example.test", FERRITE_DOWNLOADS_BASE: forged });
  assert.equal(second.status, 1);
  assert.match(second.stderr, /does not verify against the release key; nothing was installed/);
});

test("refuses a downloads location with credentials or plain HTTP off loopback", { skip }, async () => {
  for (const location of ["https://user:pass@downloads.example.test", "http://downloads.example.test"]) {
    const result = await setup(fixture(), ["--skip-login"], { FERRITE_BASE_DOMAIN: "example.test", FERRITE_DOWNLOADS_BASE: location });
    assert.equal(result.status, 1, location);
    assert.match(result.stderr, /downloads location must be an HTTPS URL/);
  }
});

/** @param {ReturnType<typeof fixture>} where */
function storedLogin(where) {
  const credentials = path.join(where.home, ".config", "ferrite", "credentials.toml");
  fs.mkdirSync(path.dirname(credentials), { recursive: true });
  fs.writeFileSync(credentials, 'endpoint = "https://mcp.example.test/mcp"\naccount_id = "durable"\ntoken = "keep-me"\n', { mode: 0o600 });
  return () => fs.readFileSync(path.join(where.base, "ferrite.log"), "utf8").split("\n").filter((line) => line.startsWith("login"));
}

test("keeps a stored login that could not be checked, and starts no trial", { skip }, async () => {
  const where = fixture();
  const logins = storedLogin(where);
  const result = await setup(where, ["--bundled-cli"], { FERRITE_BASE_DOMAIN: "example.test", FAKE_FERRITE_ACCOUNT: "unavailable" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /could not be checked \(error: MCP HTTP 503\)\. It was kept, and no trial was started/);
  assert.deepEqual(logins(), []);
});

test("starts no trial over a login the platform does not know, and connects the agents all the same", { skip }, async () => {
  const where = fixture();
  const logins = storedLogin(where);
  const credentials = path.join(where.home, ".config", "ferrite", "credentials.toml");
  const before = fs.readFileSync(credentials, "utf8");
  const result = await setup(where, ["--bundled-cli"], {
    FERRITE_BASE_DOMAIN: "example.test",
    FAKE_FERRITE_ACCOUNT: "unknown",
    FERRITE_SETUP_CLIENTS: "opencode",
    PATH: fakeClients(where, ["opencode"]),
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(logins(), []);
  assert.equal(fs.readFileSync(credentials, "utf8"), before);
  assert.match(result.stdout, /It was kept, and no trial was started\. Run `ferrite login --sign-in`/);
  assert.doesNotMatch(result.stdout, /--ephemeral|Shared account/);
  assert.equal(receipt(where).clients.length, 1);
});

test("says that it starts a trial before it does, on a computer without a login", { skip }, async () => {
  const where = fixture();
  const started = await setup(where, ["--bundled-cli"], { FERRITE_BASE_DOMAIN: "example.test" });
  assert.equal(started.status, 0, started.stderr);
  assert.match(started.stdout, /has no Ferrite login, so setup starts a trial account now/);
  assert.match(started.stdout, /Shared account: acct_fake/);
  // Said before: it is there although the trial then fails.
  const refused = fixture();
  const cli = path.join(refused.base, "installed-ferrite");
  fs.writeFileSync(cli, "#!/bin/sh\ncase \"$1\" in --version) echo 'ferrite 4.5.6' ;; login) echo 'no more trials today' >&2; exit 1 ;; esac\n", { mode: 0o755 });
  const failed = await setup(refused, [], { FERRITE_BASE_DOMAIN: "example.test", FERRITE_SETUP_INSTALLED_CLI: cli });
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /so setup starts a trial account now/);
  assert.match(failed.stderr, /no more trials today/);
});

test("edits linked settings where they are and leaves the links", { skip }, async () => {
  const where = fixture();
  const dotfiles = path.join(where.base, "dotfiles");
  const opencode = path.join(where.base, "config", "opencode", "opencode.json");
  const zshrc = path.join(where.home, ".zshrc");
  for (const directory of [dotfiles, path.dirname(opencode), where.home]) fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(dotfiles, "zshrc"), "# mine\n");
  fs.writeFileSync(path.join(dotfiles, "opencode.json"), '{ "theme": "dark" }\n');
  fs.symlinkSync(path.join(dotfiles, "zshrc"), zshrc);
  fs.symlinkSync(path.join(dotfiles, "opencode.json"), opencode);
  const result = await setup(where, ["--bundled-cli", "--skip-login"], {
    FERRITE_BASE_DOMAIN: "example.test",
    FERRITE_SETUP_BIN_DIR: "",
    FERRITE_SETUP_CLIENTS: "opencode",
    PATH: fakeClients(where, ["opencode"]),
    SHELL: "/bin/zsh",
  });
  assert.equal(result.status, 0, result.stderr);
  for (const link of [zshrc, opencode]) assert.ok(fs.lstatSync(link).isSymbolicLink(), link);
  assert.equal(fs.readFileSync(path.join(dotfiles, "zshrc"), "utf8"), '# mine\n# Added by Ferrite setup\nexport PATH="$HOME/.local/bin:$PATH"\n');
  assert.ok(JSON.parse(fs.readFileSync(path.join(dotfiles, "opencode.json"), "utf8")).mcp.ferrite);
  assert.ok(result.stdout.includes(`${zshrc} puts ${path.join(where.home, ".local", "bin")} on your PATH`), result.stdout);
});

test("writes the profile each shell reads, and claims nothing for a shell it does not know", { skip }, async () => {
  const bash = process.platform === "darwin" ? ".bash_profile" : ".bashrc";
  for (const [shell, profile] of [["/bin/bash", bash], ["/usr/bin/fish", null]]) {
    const where = fixture();
    const result = await setup(where, ["--bundled-cli", "--skip-login"], { FERRITE_BASE_DOMAIN: "example.test", FERRITE_SETUP_BIN_DIR: "", SHELL: String(shell) });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(fs.readdirSync(where.home).filter((name) => /^\.(?:z|bash|profile)/.test(name)), profile ? [profile] : []);
    if (!profile) assert.match(result.stdout, /\.local\/bin is not on your PATH\. Add it in your shell's settings/);
  }
});
