#!/usr/bin/env node
// @ts-check

import { createHash, createPublicKey, verify as verifySignature } from "node:crypto"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { gunzipSync } from "node:zlib"
import { instanceUrls, instanceFromMcpEndpoint } from "../lib/instance-urls.mjs"

const require = createRequire(import.meta.url)
const { applyEdits, modify, parse, printParseErrorCode } = require("../vendor/jsonc-parser/main.js")

const PI_ADAPTER = "pi-mcp-adapter@2.23.0"
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const manifestFile = path.join(packageRoot, "package.json")
const version = fs.existsSync(manifestFile)
  ? JSON.parse(fs.readFileSync(manifestFile, "utf8")).version
  : fs.readFileSync(path.join(packageRoot, "VERSION"), "utf8").trim()
const home = os.homedir()
const args = new Set(process.argv.slice(2))

if (args.has("--help") || args.has("-h")) {
  process.stdout.write(`Install the Ferrite CLI and connect detected coding agents to Ferrite MCP.

Usage: ferrite-setup [OPTIONS]

Options:
  --skip-login            Install and configure Ferrite without creating or checking an account
  --skip-pi-adapter       Configure Pi's shared MCP file without installing its MCP adapter
  --require-published-cli Fail instead of installing the bundled CLI when the selected
                          instance's downloads cannot be read
  --bundled-cli           Install the CLI bundled with this plugin without asking the instance
  -h, --help              Print help

The CLI comes from the selected instance: https://downloads.<base-domain>/ (derived from
FERRITE_BASE_DOMAIN or the MCP endpoint), or FERRITE_DOWNLOADS_BASE when set. That
location's SHA256SUMS must carry a valid release signature (SHA256SUMS.sig) and the CLI
must match it before it is installed; a location named /releases/<version> must serve
exactly that version, and no location may serve one older than this plugin's.
FERRITE_SETUP_INSTALLED_CLI names a CLI already verified and installed (install.sh sets
it) to use instead of downloading another.
`)
  process.exit(0)
}

const KNOWN_OPTIONS = ["--skip-login", "--skip-pi-adapter", "--require-published-cli", "--bundled-cli"]
for (const arg of args) {
  if (!KNOWN_OPTIONS.includes(arg)) {
    process.stderr.write(`Unknown option: ${arg}\nRun ferrite-setup --help for usage.\n`)
    process.exit(2)
  }
}

// The release signing key's public half: the same constant the public
// installer, install.sh, pins (readiness audit INST-3). The
// archive and SHA256SUMS come from one host, so a checksum alone cannot stop
// someone who can write to that host; a SHA256SUMS this key did not sign is
// never trusted (audit finding ferrite-setup-unsigned-published-cli).
const RELEASE_PUBKEY_PEM = `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEYpcwn2PKI1/SOP5z2fX9MRF3MlEp
kUPHOOyCkYKZXDnvX8nK0A0EPu29xS8hJiIAzsuE27GluxlPF+8a+5gQmA==
-----END PUBLIC KEY-----`

// An installation refused for its integrity: never answered with the bundled
// fallback, which would hide the refusal.
function refusal(message) {
  /** @type {Error & { integrity?: boolean }} */
  const error = new Error(message)
  error.integrity = true
  return error
}

// The release a downloads location names (`.../releases/0.1.37`), if any.
function releaseVersionOf(base) {
  return new URL(base).pathname.match(/\/releases\/(\d+\.\d+\.\d+[^/]*)$/)?.[1] ?? null
}

// Compare the numeric x.y.z of two versions; a pre-release suffix is ignored.
function compareVersions(a, b) {
  const parts = (v) => v.split(/[-+]/, 1)[0].split(".").map((n) => Number.parseInt(n, 10) || 0)
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0) ? -1 : 1
  }
  return 0
}

const target = new Map([
  ["darwin:arm64", "darwin-arm64"],
  ["linux:x64", "linux-x86_64"],
  ["linux:arm64", "linux-arm64"],
]).get(`${process.platform}:${process.arch}`)


function sha256(filename) {
  return createHash("sha256").update(fs.readFileSync(filename)).digest("hex")
}

// A linked file (settings kept in a dotfiles repository) is replaced where it
// really is, so the link stays.
function atomicWrite(filename, content, mode = 0o600) {
  fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 })
  let destination = filename
  if (fs.lstatSync(filename, { throwIfNoEntry: false })?.isSymbolicLink()) {
    try {
      destination = fs.realpathSync(filename)
    } catch {
      throw new Error(`${filename} is a link to a file that does not exist; fix or remove it and run setup again`)
    }
  }
  const temporary = `${destination}.${process.pid}.tmp`
  fs.writeFileSync(temporary, content, { mode })
  fs.chmodSync(temporary, mode)
  fs.renameSync(temporary, destination)
}

function commandPath(name) {
  for (const directory of (process.env.PATH || "").split(path.delimiter)) {
    if (!directory) continue
    const candidate = path.join(directory, name)
    try {
      // X_OK also passes for a directory; only an executable file is a command.
      if (!fs.statSync(candidate).isFile()) continue
      fs.accessSync(candidate, fs.constants.X_OK)
      return candidate
    } catch {}
  }
  return null
}

function run(command, commandArgs, { allowFailure = false, inherit = false } = {}) {
  const result = spawnSync(command, commandArgs, {
    encoding: "utf8",
    env: process.env,
    stdio: inherit ? "inherit" : "pipe",
  })
  if (result.error) {
    if (allowFailure) return result
    throw result.error
  }
  if (result.status !== 0 && !allowFailure) {
    const detail = [result.stderr, result.stdout].filter(Boolean).join("\n").trim()
    throw new Error(`${path.basename(command)} ${commandArgs.slice(0, 3).join(" ")} failed${detail ? `: ${detail}` : ""}`)
  }
  return result
}

function verifyArchive() {
  // Only the bundled archive is per-platform; an instance-published CLI (PUBLISHED_ASSET)
  // may exist for a platform an older bundle omits.
  if (!target) {
    process.stderr.write(
      `Ferrite CLI ${version} does not include ${process.platform}/${process.arch}.\n`,
    )
    process.exit(1)
  }
  const archiveName = `ferrite-cli-${version}-${target}.tar.gz`
  const archive = path.join(packageRoot, "artifacts", archiveName)
  const checksums = fs.readFileSync(path.join(packageRoot, "artifacts", "SHA256SUMS"), "utf8")
  const checksumLine = checksums.split("\n").find((line) => line.endsWith(`  ${archiveName}`))
  if (!checksumLine || checksumLine.slice(0, 64) !== sha256(archive)) {
    throw new Error(`Ferrite CLI checksum mismatch for ${archiveName}`)
  }
  return archive
}

function installCli(archive) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "ferrite-setup-cli-"))
  try {
    const listing = run("tar", ["-tzf", archive])
    // An archive holds the executable, optionally alongside the repository LICENSE.
    const members = listing.stdout.split(/\r?\n/).filter(Boolean).sort().join("\n")
    if (members !== "ferrite" && members !== "LICENSE\nferrite") {
      throw new Error("Ferrite CLI archive has an unexpected layout")
    }
    run("tar", ["-xzf", archive, "-C", temporary])
    const candidate = path.join(temporary, "ferrite")
    const probe = run(candidate, ["--version"])
    if (probe.stdout.trim().split(/\r?\n/, 1)[0] !== `ferrite ${version}`) {
      throw new Error(`Ferrite CLI archive does not contain version ${version}`)
    }
    return placeExecutable(candidate)
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true })
  }
}

// Where the selected instance publishes its CLI. The instance's own base
// domain is the single source of truth; nothing here names a fixed host.
function downloadsBase(endpoint) {
  const explicit = process.env.FERRITE_DOWNLOADS_BASE
  // The selected endpoint decides first (selectedEndpoint already preferred an
  // explicit endpoint to FERRITE_BASE_DOMAIN), so the CLI is fetched from the
  // same instance the login and setup.json are bound to.
  const base = explicit
    || (() => { try { return instanceFromMcpEndpoint(endpoint).downloads } catch { return null } })()
    || (process.env.FERRITE_BASE_DOMAIN && !process.env.FERRITE_MCP_ENDPOINT && !process.env.FERRITE_ENDPOINT
      ? instanceUrls(process.env.FERRITE_BASE_DOMAIN).downloads
      : null)
  if (!base) return null
  const url = new URL(base)
  if (url.username || url.password || url.search || url.hash
    || !(url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.hostname)))) {
    throw new Error("The CLI downloads location must be an HTTPS URL (HTTP only on loopback) without credentials, query, or fragment")
  }
  return url.href.replace(/\/+$/, "")
}

const PUBLISHED_ASSET = new Map([
  ["darwin:arm64", "ferrite-aarch64-apple-darwin.gz"],
  ["linux:x64", "ferrite-x86_64-unknown-linux-gnu.gz"],
  ["linux:arm64", "ferrite-aarch64-unknown-linux-gnu.gz"],
]).get(`${process.platform}:${process.arch}`)

async function download(url) {
  // A redirect to another host would make "the instance's CLI" somebody
  // else's; a published location answers directly.
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(120_000) })
  if (!response.ok) throw new Error(`${url} answered HTTP ${response.status}`)
  return Buffer.from(await response.arrayBuffer())
}

// Install the CLI the selected instance publishes: `<base>/<asset>` verified
// against `<base>/SHA256SUMS`, the same contract as the instance's `install.sh`.
async function installPublishedCli(base) {
  if (!PUBLISHED_ASSET) throw new Error(`the instance publishes no CLI for ${process.platform}/${process.arch}`)
  const sumsBytes = await download(`${base}/SHA256SUMS`)
  // The checksum list must be signed by the release key before anything it
  // names is trusted; an unsigned or wrongly signed release is refused, not
  // replaced by the bundled CLI.
  let signature
  try {
    signature = await download(`${base}/SHA256SUMS.sig`)
  } catch (error) {
    throw refusal(`${base}/SHA256SUMS.sig could not be read (${error.message}); refusing an unsigned release, so nothing was installed`)
  }
  let signed = false
  try {
    signed = verifySignature("sha256", sumsBytes, createPublicKey(RELEASE_PUBKEY_PEM), signature)
  } catch {}
  if (!signed) {
    throw refusal(`${base}/SHA256SUMS.sig does not verify against the release key; nothing was installed`)
  }
  const sums = sumsBytes.toString("utf8")
  const expected = sums.split("\n").map((line) => line.trim().split(/\s+/))
    .find((parts) => parts.length === 2 && parts[1].replace(/^\*/, "") === PUBLISHED_ASSET)?.[0]
  if (!expected || !/^[0-9a-f]{64}$/.test(expected)) {
    throw new Error(`${base}/SHA256SUMS publishes no checksum for ${PUBLISHED_ASSET}`)
  }
  const compressed = await download(`${base}/${PUBLISHED_ASSET}`)
  const actual = createHash("sha256").update(compressed).digest("hex")
  if (actual !== expected) {
    throw new Error(`checksum mismatch for ${base}/${PUBLISHED_ASSET} (expected ${expected}, got ${actual}); nothing was installed`)
  }
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "ferrite-setup-cli-"))
  try {
    const candidate = path.join(temporary, "ferrite")
    fs.writeFileSync(candidate, gunzipSync(compressed), { mode: 0o755 })
    const probe = run(candidate, ["--version"], { allowFailure: true })
    const first = (probe.stdout || "").trim().split(/\r?\n/, 1)[0]
    const cliVersion = first.match(/^ferrite (\S+)$/)?.[1]
    if (probe.status !== 0 || !cliVersion) {
      throw new Error(`the CLI published at ${base} does not run on this machine; nothing was installed`)
    }
    // An older signed release replayed from the same host verifies too, so the
    // version is bound: a location that names a release must serve exactly it,
    // and none may serve a CLI older than this plugin's.
    const pinned = releaseVersionOf(base)
    if (pinned ? cliVersion !== pinned : compareVersions(cliVersion, version) < 0) {
      throw refusal(`the CLI published at ${base} reports version ${cliVersion}, ${pinned ? `not the release ${pinned} its location names` : `older than this plugin's ${version}`}; nothing was installed`)
    }
    return { executable: placeExecutable(candidate), cliVersion, source: `${base}/${PUBLISHED_ASSET}` }
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true })
  }
}

// Prefer the selected instance's own published CLI so the installed binary
// matches the release the instance runs; fall back to the bundled archive only
// with an explicit warning unless `--require-published-cli` is set.
async function installCliForInstance(endpoint) {
  const bundled = (why) => {
    if (args.has("--require-published-cli")) {
      throw new Error(`${why}; --require-published-cli forbids installing the bundled CLI ${version}`)
    }
    process.stderr.write(`! ${why}.\n! Installing the CLI bundled with this plugin (${version}) instead. It may not match the release this instance runs; \`ferrite deploy\` negotiates the deployment tool with the instance, and \`ferrite --version\` shows what is installed.\n`)
    return { executable: installCli(verifyArchive()), cliVersion: version, source: "bundled" }
  }
  // install.sh verified its CLI against the signed SHA256SUMS and installed it;
  // downloading another here would replace that binary with one nothing signed.
  const installed = process.env.FERRITE_SETUP_INSTALLED_CLI
  if (installed) {
    const probe = run(installed, ["--version"], { allowFailure: true })
    const cliVersion = (probe.stdout || "").trim().split(/\r?\n/, 1)[0].match(/^ferrite (\S+)$/)?.[1]
    if (probe.status !== 0 || !cliVersion) {
      throw new Error(`${installed} (FERRITE_SETUP_INSTALLED_CLI) is not a working Ferrite CLI`)
    }
    return { executable: installed, cliVersion, source: "install.sh" }
  }
  if (args.has("--bundled-cli")) {
    return { executable: installCli(verifyArchive()), cliVersion: version, source: "bundled" }
  }
  const base = downloadsBase(endpoint)
  if (!base) {
    return bundled(`no CLI downloads location can be derived from ${endpoint} (set FERRITE_BASE_DOMAIN or FERRITE_DOWNLOADS_BASE)`)
  }
  try {
    return await installPublishedCli(base)
  } catch (error) {
    if (error.integrity || /checksum mismatch/.test(error.message)) throw error
    return bundled(`the CLI published by the selected instance could not be installed (${error.message})`)
  }
}

function isOnShellPath(directory) {
  const targetDir = path.resolve(directory)
  return (process.env.PATH || "")
    .split(path.delimiter)
    .filter(Boolean)
    .some((entry) => path.resolve(entry) === targetDir)
}

function placeExecutable(candidate) {
  const binDir = process.env.FERRITE_SETUP_BIN_DIR || path.join(home, ".local", "bin")
  const executable = path.join(binDir, "ferrite")
  if (fs.existsSync(executable)) {
    const existing = run(executable, ["--version"], { allowFailure: true })
    if (existing.status !== 0 || !/^ferrite\s/.test(existing.stdout.trim())) {
      throw new Error(`${executable} exists and is not a Ferrite CLI; move it and run setup again`)
    }
  }

  fs.mkdirSync(binDir, { recursive: true, mode: 0o755 })
  const next = path.join(binDir, `.ferrite.${process.pid}.tmp`)
  fs.copyFileSync(candidate, next)
  fs.chmodSync(next, 0o755)
  fs.renameSync(next, executable)

  return executable
}

function isLoopback(hostname) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1"
}

// The file the person's shell reads in a new terminal, or null for a shell
// whose syntax setup does not write. A macOS terminal starts bash as a login
// shell, which reads the first of three profiles and not .bashrc.
function shellProfile() {
  const shell = path.basename(process.env.SHELL || "")
  if (shell === "zsh") return path.join(home, ".zshrc")
  if (shell !== "bash") return null
  if (process.platform !== "darwin") return path.join(home, ".bashrc")
  const profiles = [".bash_profile", ".bash_login", ".profile"].map((name) => path.join(home, name))
  return profiles.find((profile) => fs.existsSync(profile)) ?? profiles[0]
}

// Returns the profile that puts `binDir` on the PATH, or null when none does.
function addBinDirToShell(binDir) {
  const profile = shellProfile()
  if (!profile) return null
  const marker = "# Added by Ferrite setup"
  const exportLine = `export PATH="${binDir.replace(home, "$HOME")}:$PATH"`
  const current = fs.existsSync(profile) ? fs.readFileSync(profile, "utf8") : ""
  if (current.includes(exportLine)) return profile
  const separator = current.length === 0 || current.endsWith("\n") ? "" : "\n"
  const mode = fs.existsSync(profile) ? fs.statSync(profile).mode & 0o777 : 0o600
  atomicWrite(profile, `${current}${separator}${marker}\n${exportLine}\n`, mode)
  return profile
}

function installBridge() {
  const dataRoot = process.env.FERRITE_SETUP_DATA_DIR
    || path.join(process.env.XDG_DATA_HOME || path.join(home, ".local", "share"), "ferrite")
  const bridgeDir = path.join(dataRoot, version, "mcp")
  const bridge = path.join(bridgeDir, "bridge.mjs")
  const source = path.join(packageRoot, "mcp", "bridge.mjs")
  fs.mkdirSync(bridgeDir, { recursive: true, mode: 0o755 })
  atomicWrite(bridge, fs.readFileSync(source), 0o644)
  atomicWrite(path.join(dataRoot, version, "lib", "instance-urls.mjs"),
    fs.readFileSync(path.join(packageRoot, "lib", "instance-urls.mjs")), 0o644)
  return bridge
}

function requestedClients() {
  const override = process.env.FERRITE_SETUP_CLIENTS
  if (override !== undefined) {
    return override.split(",").map((value) => value.trim()).filter(Boolean)
  }
  return ["codex", "claude", "opencode", "pi"].filter((name) => commandPath(name))
}

function requireClientCommand(binary, label) {
  const command = commandPath(binary)
  if (!command) throw new Error(`${label} was requested but its command is not on PATH`)
  return command
}

function configureCodex(bridge) {
  const command = requireClientCommand("codex", "Codex")
  run(command, ["mcp", "remove", "ferrite"], { allowFailure: true })
  run(command, ["mcp", "add", "ferrite", "--", "node", bridge])
}

function configureClaude(bridge) {
  const command = requireClientCommand("claude", "Claude Code")
  run(command, ["mcp", "remove", "--scope", "user", "ferrite"], { allowFailure: true })
  run(command, ["mcp", "add", "--scope", "user", "--transport", "stdio", "ferrite", "--", "node", bridge])
}

function configureOpenCode(bridge) {
  requireClientCommand("opencode", "OpenCode")

  // OpenCode documents its global config as the supported way to manage MCPs.
  // Writing it directly also avoids local database migration failures in
  // `opencode mcp add`, while preserving JSONC comments and unrelated config.
  const configRoot = process.env.XDG_CONFIG_HOME || path.join(home, ".config")
  const jsonFile = path.join(configRoot, "opencode", "opencode.json")
  const jsoncFile = path.join(configRoot, "opencode", "opencode.jsonc")
  const configFile = fs.existsSync(jsonFile) ? jsonFile : fs.existsSync(jsoncFile) ? jsoncFile : jsonFile
  const original = fs.existsSync(configFile)
    ? fs.readFileSync(configFile, "utf8")
    : `{
  "$schema": "https://opencode.ai/config.json"
}
`
  const errors = []
  const current = parse(original, errors, { allowTrailingComma: true })
  if (errors.length) {
    const first = errors[0]
    throw new Error(
      `${configFile} is not valid JSONC (${printParseErrorCode(first.error)} at offset ${first.offset}); fix it before Ferrite changes it`,
    )
  }
  if (!current || typeof current !== "object" || Array.isArray(current)) {
    throw new Error(`${configFile} must contain a JSON object; fix it before Ferrite changes it`)
  }

  const edits = modify(
    original,
    ["mcp", "ferrite"],
    { type: "local", command: ["node", bridge], enabled: true },
    { formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" } },
  )
  const updated = applyEdits(original, edits)
  const validationErrors = []
  parse(updated, validationErrors, { allowTrailingComma: true })
  if (validationErrors.length) throw new Error(`could not safely update ${configFile}`)
  const mode = fs.existsSync(configFile) ? fs.statSync(configFile).mode & 0o777 : 0o600
  atomicWrite(configFile, updated.endsWith("\n") ? updated : `${updated}\n`, mode)
}

function configurePi(bridge) {
  const configRoot = process.env.XDG_CONFIG_HOME || path.join(home, ".config")
  const configFile = path.join(configRoot, "mcp", "mcp.json")
  /** @type {any} */
  let config = {}
  if (fs.existsSync(configFile)) {
    try {
      config = JSON.parse(fs.readFileSync(configFile, "utf8"))
    } catch {
      throw new Error(`${configFile} is not valid JSON; fix it before Ferrite changes it`)
    }
  }
  if (!config || typeof config !== "object" || Array.isArray(config)) config = {}
  if (!config.mcpServers || typeof config.mcpServers !== "object" || Array.isArray(config.mcpServers)) {
    config.mcpServers = {}
  }
  config.mcpServers.ferrite = { command: "node", args: [bridge] }
  atomicWrite(configFile, `${JSON.stringify(config, null, 2)}\n`, 0o600)

  if (args.has("--skip-pi-adapter")) return
  const command = requireClientCommand("pi", "Pi")
  // Pi 0.99 and later has MCP built in (`pi mcp add|list|login`) and reads ~/.pi/agent/mcp.json; installing
  // pi-mcp-adapter turns that client off, so it is installed only for an older Pi. The shared file above stays
  // for a Pi that already runs the adapter.
  if (run(command, ["mcp", "--help"], { allowFailure: true }).status === 0) {
    const agentFile = path.join(home, ".pi", "agent", "mcp.json")
    let agent = {}
    if (fs.existsSync(agentFile)) {
      try {
        agent = JSON.parse(fs.readFileSync(agentFile, "utf8"))
      } catch {
        throw new Error(`${agentFile} is not valid JSON; fix it before Ferrite changes it`)
      }
    }
    if (!agent || typeof agent !== "object" || Array.isArray(agent)) agent = {}
    if (!agent.mcpServers || typeof agent.mcpServers !== "object" || Array.isArray(agent.mcpServers)) {
      agent.mcpServers = {}
    }
    agent.mcpServers.ferrite = { command: "node", args: [bridge] }
    atomicWrite(agentFile, `${JSON.stringify(agent, null, 2)}\n`, 0o600)
    return
  }
  const listed = run(command, ["list"], { allowFailure: true })
  // Another program named `pi` (cln's /usr/bin/pi prints digits of pi) does
  // not answer the Pi agent's `list`; it is never asked to install a package.
  if (listed.status !== 0) {
    throw new Error(`${command} did not answer \`pi list\` as the Pi coding agent does; its MCP adapter was not installed (rerun with --skip-pi-adapter to configure only the shared MCP file)`)
  }
  if (!`${listed.stdout}\n${listed.stderr}`.includes("pi-mcp-adapter")) {
    run(command, ["install", `npm:${PI_ADAPTER}`], { inherit: true })
  }
}

function configureClients(bridge) {
  const clients = requestedClients()
  const configured = []
  const failures = []
  const installers = {
    codex: configureCodex,
    claude: configureClaude,
    opencode: configureOpenCode,
    pi: configurePi,
  }
  for (const client of clients) {
    if (!installers[client]) {
      failures.push(`${client}: unsupported client name`)
      continue
    }
    try {
      installers[client](bridge)
      configured.push(client)
    } catch (error) {
      failures.push(`${client}: ${error.message}`)
    }
  }
  return { clients, configured, failures }
}

function endpointKey(value) {
  try {
    const url = new URL(value)
    if (url.pathname !== "/" && url.pathname.endsWith("/")) {
      url.pathname = url.pathname.replace(/\/+$/, "")
    }
    return url.href
  } catch {
    return null
  }
}

// The credential document the CLI and the MCP bridge use: FERRITE_CONFIG when
// set, else ~/.config/ferrite/credentials.toml.
function credentialsFile() {
  return process.env.FERRITE_CONFIG || path.join(home, ".config", "ferrite", "credentials.toml")
}

function tomlString(raw) {
  const basic = raw.match(/^"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/)
  if (basic && !raw.startsWith('"""')) {
    try {
      const value = JSON.parse(`"${basic[1]}"`)
      return typeof value === "string" ? value : undefined
    } catch {
      return undefined
    }
  }
  const literal = raw.match(/^'([^']*)'\s*(?:#.*)?$/)
  return literal ? literal[1] : undefined
}

// The endpoint in the stored credential document's root table, null when
// there is no document, and an error when a document exists that cannot be
// read as one: a login may be in it, and it must never be replaced unseen.
function endpointFromDocument(text) {
  const seen = new Set()
  let endpoint = null
  for (const line of String(text).split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed.startsWith("[")) break
    if (!trimmed || trimmed.startsWith("#")) continue
    const assignment = trimmed.match(/^([A-Za-z_][A-Za-z_0-9-]*)\s*=\s*(.*)$/)
    if (!assignment || seen.has(assignment[1])) throw new Error("unreadable")
    seen.add(assignment[1])
    const value = tomlString(assignment[2])
    if (value === undefined) throw new Error("unreadable")
    if (assignment[1] === "endpoint") endpoint = value || null
  }
  return endpoint
}

function storedEndpoint() {
  const filename = credentialsFile()
  let text
  try {
    text = fs.readFileSync(filename, "utf8")
  } catch (error) {
    if (error?.code === "ENOENT") return null
    throw new Error(`${filename} could not be read (${error?.code || error}); it was preserved. Fix or move it before setup.`)
  }
  try {
    return endpointFromDocument(text)
  } catch {
    throw new Error(`${filename} is not a credential document setup can read; it was preserved. Fix or move it before setup.`)
  }
}

function selectedEndpoint() {
  const endpoint = process.env.FERRITE_MCP_ENDPOINT || process.env.FERRITE_ENDPOINT ||
    (process.env.FERRITE_BASE_DOMAIN ? instanceUrls(process.env.FERRITE_BASE_DOMAIN).mcp : null) || storedEndpoint()
  if (!endpoint) throw new Error("Set FERRITE_BASE_DOMAIN or an explicit MCP endpoint before setup; no instance is selected")
  const url = new URL(endpoint)
  // A local fleet serves plain HTTP on loopback; every other instance is HTTPS.
  const secure = url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.hostname))
  if (!secure || url.username || url.password || url.search || url.hash || url.pathname !== "/mcp") {
    throw new Error("The selected MCP endpoint must be an HTTPS /mcp URL (HTTP only on loopback) without credentials, query, or fragment")
  }
  return url.href
}

// Whether the platform itself says it does not know the stored login. Any other
// failure says nothing about the login.
function loginIsUnknown(executable) {
  const read = run(executable, ["account", "--json"], { allowFailure: true })
  try {
    return JSON.parse(read.stdout).reason === "LOGIN_UNKNOWN_TO_PLATFORM"
  } catch {
    return false
  }
}

/**
 * The account the CLI and the agents use, or what the person has to do to get one.
 * @param {string} executable
 * @returns {{ account: string } | { next: string }}
 */
function ensureLogin(executable) {
  if (args.has("--skip-login")) return { next: "Login skipped; run ferrite login --ephemeral before using cloud tools." }
  const ENDPOINT = selectedEndpoint()
  if (storedEndpoint() && endpointKey(storedEndpoint()) !== endpointKey(ENDPOINT)) {
    throw new Error("The existing login belongs to another instance. It was preserved; select the intended account explicitly before setup.")
  }
  let account
  if (endpointKey(storedEndpoint()) === endpointKey(ENDPOINT)) {
    account = run(executable, ["account"], { allowFailure: true })
    // The account may still exist although this login does not reach it. A trial would put the CLI and the
    // agents in a new, empty one.
    if (account.status !== 0 && loginIsUnknown(executable)) {
      return { next: "Ferrite does not know the login stored on this computer. It was kept, and no trial was started. Run `ferrite login --sign-in` to sign in to your account." }
    }
    if (account.status !== 0) {
      const detail = account.stderr.trim() || account.stdout.trim() || "no reason given"
      throw new Error(`the stored login could not be checked (${detail}). It was kept, and no trial was started. Run setup again, or use --skip-login to finish without checking it.`)
    }
  }
  if (!account) {
    process.stdout.write("This computer has no Ferrite login, so setup starts a trial account now. If you already have an account, run `ferrite login --sign-in --replace` afterwards.\n")
    const login = run(executable, ["login", "--endpoint", ENDPOINT, "--ephemeral"], { allowFailure: true })
    if (login.status !== 0) {
      throw new Error(login.stderr.trim() || "Ferrite login failed")
    }
    account = run(executable, ["account"], { allowFailure: true })
  }
  if (account.status !== 0) {
    throw new Error(account.stderr.trim() || "Ferrite account verification failed")
  }
  const output = account.stdout.trim()
  try {
    const payload = JSON.parse(output)
    return { account: payload?.Account?.id || payload?.account?.id || "verified" }
  } catch {
    // `ferrite account` prints `account: <id>`; the summary line adds its own label.
    return { account: (output.split("\n")[0] || "verified").replace(/^account:\s*/, "") }
  }
}

try {
  if (process.env.FERRITE_TOKEN || process.env.FERRITE_MCP_TOKEN) {
    throw new Error(
      "unset FERRITE_TOKEN and FERRITE_MCP_TOKEN so the CLI and agents can use one stored login",
    )
  }
  process.stdout.write(`Setting up Ferrite ${version}…\n`)
  const endpoint = selectedEndpoint() // Refuse an unselected instance before installing or changing client files.
  const cli = await installCliForInstance(endpoint)
  const executable = cli.executable
  const binDir = path.dirname(executable)
  const needsPath = !process.env.FERRITE_SETUP_BIN_DIR && !isOnShellPath(binDir)
  let profile = null
  if (needsPath && cli.source !== "install.sh") {
    try {
      profile = addBinDirToShell(binDir)
    } catch (error) {
      process.stderr.write(`! ${error.message}\n`)
    }
  }
  const bridge = installBridge()
  const result = configureClients(bridge)
  const login = ensureLogin(executable)

  const receiptFile = path.join(home, ".config", "ferrite", "setup.json")
  atomicWrite(receiptFile, `${JSON.stringify({
    version,
    cli: executable,
    cliVersion: cli.cliVersion,
    cliSource: cli.source,
    bridge,
    endpoint: selectedEndpoint(),
    clients: result.configured,
    updatedAt: new Date().toISOString(),
  }, null, 2)}\n`)

  process.stdout.write(`✓ Ferrite CLI ${cli.cliVersion}: ${executable} (${cli.source === "bundled" ? "bundled with this plugin" : cli.source === "install.sh" ? "verified and installed by install.sh" : `published by the selected instance: ${cli.source}`})\n`)
  if (result.configured.length) {
    process.stdout.write(`✓ Ferrite MCP: ${result.configured.join(", ")}\n`)
  } else {
    process.stdout.write("! No supported coding-agent command was detected; the Ferrite CLI is ready.\n")
  }
  process.stdout.write("account" in login ? `✓ Shared account: ${login.account}\n` : `! ${login.next}\n`)
  if (needsPath) {
    process.stdout.write(profile
      ? `✓ ${profile} puts ${binDir} on your PATH; open a new terminal before running ferrite.\n`
      : `! ${binDir} is not on your PATH. Add it in your shell's settings before running ferrite.\n`)
  }
  for (const failure of result.failures) process.stderr.write(`! ${failure}\n`)
  if (result.failures.length) process.exit(1)
} catch (error) {
  process.stderr.write(`Ferrite setup failed: ${error.message}\n`)
  process.exit(1)
}
