#!/usr/bin/env node
// @ts-check
// Every `ferrite` command and flag the skills, rules and READMEs cite must be
// one the installed CLI lists in its own help.
//
//   node .github/check-cli-citations.mjs      `ferrite`, or FERRITE_CLI_BIN, on PATH
//
// It reads `--help` only: nothing is run, signed in or sent.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// Commands the prose cites although the CLI does not list them. Each says why.
// The check fails when the CLI lists one or no document cites it, so an entry
// cannot outlive its reason.
const UNLISTED = new Map([
  ["auth", "retired; the prose sends readers to `ferrite add auth`"],
  ["agent", "retired; the prose says not to run it"],
  ["metrics", "not in CLI 0.1.57; the prose says to look in the help first"],
  ["traces", "not in CLI 0.1.57; the prose says to look in the help first"],
  ["mcp stats", "not in CLI 0.1.57; the prose says to look in the help first"],
]);

/** @returns {{ file: string, text: string }[]} */
function documents() {
  const files = ["README.md", "stdio/README.md", "rules/ferrite.md", "skills/ferrite/SKILL.md", "skills/rsx-app-development/SKILL.md"];
  for (const name of readdirSync(join(root, "skills/ferrite/references")).sort()) files.push(`skills/ferrite/references/${name}`);
  return files.map((file) => ({ file, text: readFileSync(join(root, file), "utf8") }));
}

/**
 * The `ferrite` command lines in a Markdown text: inline code, and the lines of
 * fenced blocks. Each is split into words, up to a pipe, separator or comment.
 * @param {string} text
 * @returns {{ line: number, words: string[] }[]}
 */
export function commandLines(text) {
  /** @type {{ line: number, words: string[] }[]} */
  const found = [];
  let fenced = false;
  text.split("\n").forEach((content, index) => {
    if (content.startsWith("```")) {
      fenced = !fenced;
      return;
    }
    const spans = fenced ? [content.trim()] : [...content.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
    for (const span of spans) {
      for (const match of span.matchAll(/(?:^|[|&;]\s*)ferrite ([^|&;#]+)/g)) {
        found.push({ line: index + 1, words: match[1].trim().split(/\s+/) });
      }
    }
  });
  return found;
}

/**
 * The subcommands a help text lists.
 * @param {string} help
 */
export function subcommands(help) {
  const block = /^Commands:\n((?: {2}.*\n?)+)/m.exec(help)?.[1] ?? "";
  return [...block.matchAll(/^ {2}(\S+)/gm)].map((match) => match[1]);
}

/**
 * What is wrong with one cited command line, and the unlisted command it names.
 * @param {string[]} words
 * @param {(path: string[]) => string} help the help text of a subcommand path
 * @returns {{ problem?: string, unlisted?: string }}
 */
export function judge(words, help) {
  /** @type {string[]} */
  const path = [];
  const rest = [...words];
  for (;;) {
    const listed = subcommands(help(path));
    const next = rest[0];
    // A placeholder or a flag ends the path, and so does a command that takes arguments instead of subcommands.
    if (!listed.length || !next || !/^[a-z][a-z-]*$/.test(next)) break;
    const named = [...path, next].join(" ");
    if (!listed.includes(next)) return { problem: `the CLI lists no \`ferrite ${named}\``, unlisted: named };
    path.push(next);
    rest.shift();
  }
  const text = help(path);
  for (const word of rest) {
    const flag = /^\[?(--[a-z][a-z-]*)/.exec(word)?.[1];
    if (flag && !new RegExp(`(?:^|[\\s,])${flag}(?![a-z-])`, "m").test(text)) return { problem: `\`ferrite ${path.join(" ")}\` has no ${flag}` };
  }
  return {};
}

/**
 * @param {{ file: string, text: string }[]} texts
 * @param {(path: string[]) => string} help
 * @param {Map<string, string>} unlisted
 */
export function check(texts, help, unlisted) {
  /** @type {string[]} */
  const problems = [];
  const cited = new Set();
  let count = 0;
  for (const { file, text } of texts) {
    for (const { line, words } of commandLines(text)) {
      count += 1;
      const verdict = judge(words, help);
      if (verdict.unlisted && unlisted.has(verdict.unlisted)) cited.add(verdict.unlisted);
      else if (verdict.problem) problems.push(`${file}:${line}: ${verdict.problem}`);
    }
  }
  for (const name of unlisted.keys()) {
    if (!cited.has(name)) problems.push(`\`ferrite ${name}\` is now listed by the CLI, or no document cites it: remove it from UNLISTED`);
  }
  return { problems, count };
}

function main() {
  const cli = process.env.FERRITE_CLI_BIN || "ferrite";
  /** @type {Map<string, string>} */
  const texts = new Map();
  const help = (/** @type {string[]} */ path) => {
    const key = path.join(" ");
    let text = texts.get(key);
    if (text === undefined) {
      const run = spawnSync(cli, [...path, "--help"], { encoding: "utf8" });
      if (run.status !== 0) throw new Error(`\`ferrite ${key} --help\` failed: ${run.error?.message ?? run.stderr.trim()}`);
      text = run.stdout;
      texts.set(key, text);
    }
    return text;
  };
  const { problems, count } = check(documents(), help, UNLISTED);
  if (problems.length) {
    process.stderr.write(`${problems.join("\n")}\n`);
    process.exit(1);
  }
  process.stdout.write(`${count} cited ferrite commands match the CLI's help\n`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
