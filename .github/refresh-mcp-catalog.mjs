#!/usr/bin/env node
// @ts-check
// Refresh .github/mcp-catalog.json, the pinned tool catalog the contract test
// checks the skill and rules against.
//
//   node .github/refresh-mcp-catalog.mjs [--endpoint URL] [--from TOOLS.json] [--check]
//
// Without --from it sends one `tools/list` to the hosted endpoint, which wants a
// signed-in account: run `ferrite login` first. It calls no tool. --from reads a saved
// tools/list result instead: a JSON-RPC reply, its `result`, or a bare array of
// tools. --check compares and exits 1 on drift without writing. Review the diff
// before committing a refreshed catalog: a removed tool or argument usually
// means the skill's prose must change too.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const catalogFile = join(here, "mcp-catalog.json");
const DEFAULT_ENDPOINT = "https://mcp.ferrite.cloud/mcp";

/**
 * @typedef {{ name: string, inputSchema?: { properties?: Record<string, unknown>, required?: string[] } }} Tool
 * @typedef {{ arguments: string[], required: string[] }} CatalogEntry
 */

/**
 * Reduce a tools/list result to tool names, argument names and required arguments.
 * @param {Tool[]} tools
 * @returns {Record<string, CatalogEntry>}
 */
export function normalize(tools) {
  /** @type {Record<string, CatalogEntry>} */
  const out = {};
  for (const tool of [...tools].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (typeof tool?.name !== "string" || !tool.name) throw new Error("a tool without a name");
    if (out[tool.name]) throw new Error(`tool ${tool.name} is listed twice`);
    const schema = tool.inputSchema ?? {};
    out[tool.name] = {
      arguments: Object.keys(schema.properties ?? {}).sort(),
      required: [...(schema.required ?? [])].sort(),
    };
  }
  return out;
}

/**
 * @param {unknown} document
 * @returns {Tool[]}
 */
export function toolsOf(document) {
  if (Array.isArray(document)) return document;
  const value = /** @type {any} */ (document);
  const tools = value?.result?.tools ?? value?.tools;
  if (!Array.isArray(tools)) throw new Error("no tools array in the saved tools/list result");
  return tools;
}

/**
 * Ask through the bundled MCP bridge, which sends the login `ferrite login`
 * stored, and only when that login belongs to this endpoint.
 * @param {string} endpoint
 */
async function fetchTools(endpoint) {
  const { translateLine } = await import(new URL("../mcp/bridge.mjs", import.meta.url).href);
  const reply = await translateLine(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }), endpoint);
  if (reply.error) throw new Error(`${reply.error.message} Or save a tools/list result and pass it with --from.`);
  return toolsOf(reply);
}

async function main() {
  const argv = process.argv.slice(2);
  /** @param {string} flag */
  const value = (flag) => {
    const index = argv.indexOf(flag);
    if (index === -1) return undefined;
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) throw new Error(`${flag} needs a value`);
    return next;
  };
  const from = value("--from");
  const endpoint = value("--endpoint") ?? DEFAULT_ENDPOINT;
  const tools = from ? toolsOf(JSON.parse(readFileSync(from, "utf8"))) : await fetchTools(endpoint);
  const current = JSON.parse(readFileSync(catalogFile, "utf8"));
  const next = {
    ...current,
    source: from ? `saved tools/list result ${from}` : `tools/list served by ${endpoint} to a signed-in account`,
    capturedAt: new Date().toISOString().slice(0, 10),
    tools: normalize(tools),
  };
  const same = JSON.stringify(current.tools) === JSON.stringify(next.tools);
  if (argv.includes("--check")) {
    if (!same) {
      const before = new Set(Object.keys(current.tools));
      const after = new Set(Object.keys(next.tools));
      const added = [...after].filter((name) => !before.has(name));
      const removed = [...before].filter((name) => !after.has(name));
      process.stderr.write(`MCP catalog drift: added ${JSON.stringify(added)}, removed ${JSON.stringify(removed)}, or argument changes\n`);
      process.exit(1);
    }
    process.stdout.write(`MCP catalog matches: ${Object.keys(next.tools).length} tools\n`);
    return;
  }
  writeFileSync(catalogFile, `${JSON.stringify(next, null, 2)}\n`);
  process.stdout.write(`${same ? "unchanged" : "updated"}: ${Object.keys(next.tools).length} tools written to ${catalogFile}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    process.stderr.write(`refresh-mcp-catalog: ${error.message}\n`);
    process.exit(1);
  });
}
