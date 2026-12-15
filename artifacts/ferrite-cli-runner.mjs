#!/usr/bin/env node
// @ts-check

import { createHash } from "node:crypto"
import { spawn, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
// package.json exists only in the synthesized npm tarball; the checkout and plugin archives carry VERSION.
const manifestFile = path.join(packageRoot, "package.json")
const version = fs.existsSync(manifestFile)
  ? JSON.parse(fs.readFileSync(manifestFile, "utf8")).version
  : fs.readFileSync(path.join(packageRoot, "VERSION"), "utf8").trim()
const target = new Map([
  ["darwin:arm64", "darwin-arm64"],
  ["linux:x64", "linux-x86_64"],
  ["linux:arm64", "linux-arm64"],
]).get(`${process.platform}:${process.arch}`)

if (!target) {
  process.stderr.write(
    `Ferrite CLI ${version} does not include ${process.platform}/${process.arch}.\n`,
  )
  process.exit(1)
}

/** @param {string} filename */
function sha256(filename) {
  return createHash("sha256").update(fs.readFileSync(filename)).digest("hex")
}

/** @param {string} stdout */
function reportedVersion(stdout) {
  return stdout.trim().split(/\r?\n/, 1)[0]
}

const archiveName = `ferrite-cli-${version}-${target}.tar.gz`
const archive = path.join(packageRoot, "artifacts", archiveName)
const checksums = fs.readFileSync(
  path.join(packageRoot, "artifacts", "SHA256SUMS"),
  "utf8",
)
const checksumLine = checksums
  .split("\n")
  .find((line) => line.endsWith(`  ${archiveName}`))

if (!checksumLine) {
  process.stderr.write(`Ferrite CLI checksum is missing for ${archiveName}.\n`)
  process.exit(1)
}

const archiveHash = sha256(archive)
if (archiveHash !== checksumLine.slice(0, 64)) {
  process.stderr.write(`Ferrite CLI checksum mismatch for ${archiveName}.\n`)
  process.exit(1)
}

// The digest the cached binary must have comes from the verified archive in
// this package, never from a file in the cache: a cache someone else can
// write could otherwise carry a binary and a matching digest beside it.
function trustedBinaryDigest() {
  const read = spawnSync("tar", ["-xzOf", archive, "ferrite"], {
    encoding: "buffer",
    maxBuffer: 512 * 1024 * 1024,
  })
  if (read.status !== 0 || !read.stdout?.length) {
    throw new Error(`could not read the ferrite binary from ${archiveName}`)
  }
  return createHash("sha256").update(read.stdout).digest("hex")
}

const cacheBase = process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache")
// Keyed by the archive digest too, so a changed archive for the same version
// never reuses an older cached binary.
const cacheDir = path.join(cacheBase, "ferrite-cli", version, target, archiveHash.slice(0, 16))
const executable = path.join(cacheDir, "ferrite")

/** @param {string} expected the trusted binary digest */
function cachedExecutableIsValid(expected) {
  let stat
  try {
    stat = fs.lstatSync(executable)
  } catch {
    return false
  }
  if (!stat.isFile()) return false
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) return false
  if (sha256(executable) !== expected) return false
  const probe = spawnSync(executable, ["--version"], { encoding: "utf8" })
  return probe.status === 0 && reportedVersion(probe.stdout) === `ferrite ${version}`
}

/** @param {string} expected the trusted binary digest */
function populateCache(expected) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "ferrite-cli-npx-"))
  try {
    const listing = spawnSync("tar", ["-tzf", archive], { encoding: "utf8" })
    // An archive holds the executable, optionally alongside the repository LICENSE.
    const members = (listing.stdout || "").split(/\r?\n/).filter(Boolean).sort().join("\n")
    if (listing.status !== 0 || (members !== "ferrite" && members !== "LICENSE\nferrite")) {
      throw new Error(`${archiveName} has an unexpected archive layout`)
    }
    const extraction = spawnSync("tar", ["-xzf", archive, "-C", temporary], {
      encoding: "utf8",
    })
    if (extraction.status !== 0) {
      throw new Error(extraction.stderr.trim() || `could not extract ${archiveName}`)
    }
    const candidate = path.join(temporary, "ferrite")
    if (sha256(candidate) !== expected) {
      throw new Error(`${archiveName} extracted a binary that does not match the archive`)
    }
    const probe = spawnSync(candidate, ["--version"], { encoding: "utf8" })
    if (probe.status !== 0 || reportedVersion(probe.stdout) !== `ferrite ${version}`) {
      throw new Error(`${archiveName} does not contain Ferrite CLI ${version}`)
    }
    fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 })
    const nextExecutable = path.join(cacheDir, `ferrite.${process.pid}.${createHash("sha256").update(String(Math.random())).digest("hex").slice(0, 12)}.tmp`)
    fs.copyFileSync(candidate, nextExecutable, fs.constants.COPYFILE_EXCL)
    fs.chmodSync(nextExecutable, 0o755)
    if (sha256(nextExecutable) !== expected) throw new Error("the cached copy does not match the archive")
    fs.renameSync(nextExecutable, executable)
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true })
  }
}

try {
  const expected = trustedBinaryDigest()
  if (!cachedExecutableIsValid(expected)) populateCache(expected)
  // Checked again just before it runs: the file executed is the one verified.
  if (!cachedExecutableIsValid(expected)) throw new Error("the cached Ferrite CLI does not match the archive")
} catch (error) {
  process.stderr.write(`Ferrite CLI setup failed: ${error instanceof Error ? error.message : error}\n`)
  process.exit(1)
}

// Listening starts before the CLI does, so no signal can stop only this process.
const forwarded = /** @type {const} */ (["SIGINT", "SIGTERM", "SIGHUP"])
for (const signal of forwarded) {
  process.on(signal, () => child.kill(signal))
}
const child = spawn(executable, process.argv.slice(2), { stdio: "inherit" })
child.on("error", (error) => {
  process.stderr.write(`Ferrite CLI failed to start: ${error.message}\n`)
  process.exit(1)
})
child.on("exit", (code, signal) => {
  if (!signal) process.exit(code ?? 1)
  // End the way the CLI ended. The listeners above would catch the signal and
  // leave a clean exit, which reads as success.
  for (const name of forwarded) process.removeAllListeners(name)
  process.exitCode = 128 + (os.constants.signals[signal] ?? 0)
  process.kill(process.pid, signal)
})
