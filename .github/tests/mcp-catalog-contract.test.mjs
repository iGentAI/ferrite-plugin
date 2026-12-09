// @ts-check
// Every MCP tool and argument the skill, its references and rules/ cite must be
// a real tool and argument in the pinned catalog (.github/mcp-catalog.json).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { normalize, toolsOf } from "../refresh-mcp-catalog.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** @type {{ tools: Record<string, { arguments: string[], required: string[] }> }} */
const catalog = JSON.parse(readFileSync(join(root, ".github", "mcp-catalog.json"), "utf8"));
const tools = catalog.tools;
const argumentNames = new Set(Object.values(tools).flatMap((tool) => tool.arguments));

// Names shaped like tools (a verb prefix and an underscore) that the prose cites
// without claiming the hosted server serves them. Each entry says why; the test
// fails when an entry is no longer cited, or when a "not served" name appears in
// the catalog, so the list cannot silently go stale.
const NOT_TOOLS = new Map([
  ["create_source", "retired fork-era tool, cited as a sign of an incompatible endpoint"],
  ["update_source", "retired fork-era tool, cited as a sign of an incompatible endpoint"],
  ["mint_token", "retired fork-era tool, cited as a sign of an incompatible endpoint"],
  ["verify_token", "a field claim_domain returns, not a tool"],
  ["test_failed", "a build_status state, not a tool"],
]);
// Baseline of real mismatches found when this test was written (2026-12-09):
// commit 230e824 documents these as hosted MCP tools, but mcp.ferrite.cloud does
// not serve them. The local `ferrite mcp-serve` source has similarly named
// remote_* and local_* tools. Remove an entry once the prose or the server is fixed.
const UNSERVED_BASELINE = new Map([
  ["get_mcp_observability", "troubleshooting.md and mcp-operations.md"],
  ["get_observability_schema", "troubleshooting.md and mcp-operations.md"],
  ["query_observability_metrics", "troubleshooting.md and mcp-operations.md"],
  ["search_traces", "troubleshooting.md and mcp-operations.md"],
  ["get_trace", "troubleshooting.md and mcp-operations.md"],
]);
const TOOL_SHAPED = /^(?:get|list|search|query|set|delete|create|update|read|deploy|rcs|claim|remove|verify|bind|cancel|describe|estimate|provision|rollback|promote|mint|fund|rotate|revoke|confirm|cut|test|preview|retry|submit|explain|validate)_[a-z0-9_]+$/;

function documents() {
  const files = [join(root, "skills/ferrite/SKILL.md")];
  for (const directory of ["skills/ferrite/references", "rules"]) {
    for (const name of readdirSync(join(root, directory)).sort()) {
      if (name.endsWith(".md")) files.push(join(root, directory, name));
    }
  }
  return files.map((file) => ({
    file: relative(root, file),
    // Fenced blocks hold shell sessions and source, not tool citations.
    text: readFileSync(file, "utf8").replace(/^```[\s\S]*?^```/gm, ""),
  }));
}

/**
 * The argument names in a citation such as `{build_id, wait_s: 50}` or `{doc: "<id>"}`.
 * @param {string} body the text between the braces
 */
export function citedArguments(body) {
  /** @type {string[]} */
  const names = [];
  let depth = 0;
  let quote = "";
  let current = "";
  const flush = () => {
    const key = current.trim().split(":")[0].trim().replace(/^"(.*)"$/, "$1").replace(/\?$/, "");
    if (key && key !== "..." && key !== "…") names.push(key);
    current = "";
  };
  for (const ch of body) {
    if (quote) {
      if (ch === quote) quote = "";
      current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if ("[{(".includes(ch)) {
      depth++;
      current += ch;
    } else if ("]})".includes(ch)) {
      depth--;
      current += ch;
    } else if (ch === "," && depth === 0) {
      flush();
    } else {
      current += ch;
    }
  }
  flush();
  return names;
}

/** Every citation the documents make, with where it was made. */
function citations() {
  const found = { calls: /** @type {{ where: string, tool: string, args: string[] }[]} */ ([]), bare: /** @type {{ where: string, name: string }[]} */ ([]), argumentOn: /** @type {{ where: string, tool: string, arg: string }[]} */ ([]) };
  for (const { file, text } of documents()) {
    const lines = text.split("\n");
    lines.forEach((line, index) => {
      const where = `${file}:${index + 1}`;
      for (const match of line.matchAll(/`([^`]+)`/g)) {
        const span = match[1];
        const call = /^([a-z][a-z0-9_]*)\s*\{(.*)\}$/s.exec(span);
        if (call) {
          found.calls.push({ where, tool: call[1], args: citedArguments(call[2]) });
          continue;
        }
        if (/^[a-z][a-z0-9_]*$/.test(span)) found.bare.push({ where, name: span });
        // `"packages": [...]` to `code_gate`, `deploy_source`, or `rcs_commit`
        const keyed = /^"([a-z_]+)":/.exec(span);
        if (keyed) {
          const rest = line.slice((match.index ?? 0) + match[0].length);
          const clause = /^ to ((?:`[a-z_]+`(?:,? (?:or |and )?)?)+)/.exec(rest);
          for (const target of clause?.[1].matchAll(/`([a-z_]+)`/g) ?? []) {
            found.argumentOn.push({ where, tool: target[1], arg: keyed[1] });
          }
        }
      }
      // "omits `wait_s` on `build_status`". Only a served tool counts as the
      // target: "`forward_headers` on `stream`" names a route kind.
      for (const match of line.matchAll(/`([a-z_]+)` on `([a-z_]+)`/g)) {
        if (tools[match[2]]) found.argumentOn.push({ where, tool: match[2], arg: match[1] });
      }
    });
  }
  return found;
}

test("the pinned catalog is well formed", () => {
  assert.ok(Object.keys(tools).length >= 50, "the catalog lists the hosted tools");
  for (const [name, tool] of Object.entries(tools)) {
    assert.match(name, /^[a-z][a-z0-9_]*$/);
    for (const required of tool.required) assert.ok(tool.arguments.includes(required), `${name}: required ${required} is not an argument`);
  }
});

test("normalize reduces a tools/list result to the catalog shape", () => {
  const listed = Object.entries(tools).map(([name, tool]) => ({
    name,
    inputSchema: { type: "object", properties: Object.fromEntries(tool.arguments.map((arg) => [arg, { type: "string" }])), required: tool.required },
  }));
  assert.deepEqual(normalize(toolsOf({ jsonrpc: "2.0", id: 2, result: { tools: listed.reverse() } })), tools);
  assert.throws(() => normalize([{ name: "a" }, { name: "a" }]), /listed twice/);
});

test("argument lists in citations are parsed", () => {
  assert.deepEqual(citedArguments('build_id, wait_s: 50'), ["build_id", "wait_s"]);
  assert.deepEqual(citedArguments('doc: "<id>, x"'), ["doc"]);
  assert.deepEqual(citedArguments("query, limit?"), ["query", "limit"]);
  assert.deepEqual(citedArguments('"packages": ["a", "b"], spec'), ["packages", "spec"]);
  assert.deepEqual(citedArguments(""), []);
});

test("every `tool {args}` citation names a served tool and its real arguments", () => {
  const { calls } = citations();
  assert.ok(calls.length > 20, "the documents cite tools with arguments");
  const problems = [];
  for (const { where, tool, args } of calls) {
    if (!tools[tool]) {
      problems.push(`${where}: ${tool} is not a served tool`);
      continue;
    }
    for (const arg of args) {
      if (!tools[tool].arguments.includes(arg)) problems.push(`${where}: ${tool} has no argument ${arg}`);
    }
  }
  assert.deepEqual(problems, []);
});

test("arguments cited against a named tool exist on it", () => {
  const { argumentOn } = citations();
  assert.ok(argumentOn.length > 0, "the documents cite at least one argument against a tool");
  const problems = argumentOn
    .filter(({ tool, arg }) => !tools[tool]?.arguments.includes(arg))
    .map(({ where, tool, arg }) => `${where}: ${tool} has no argument ${arg}`);
  assert.deepEqual(problems, []);
});

test("every tool-shaped name the documents cite is served, an argument, or explained", () => {
  const { bare } = citations();
  const problems = [];
  const cited = new Set();
  for (const { where, name } of bare) {
    if (!TOOL_SHAPED.test(name)) continue;
    cited.add(name);
    if (tools[name] || argumentNames.has(name) || NOT_TOOLS.has(name) || UNSERVED_BASELINE.has(name)) continue;
    problems.push(`${where}: ${name} looks like a tool but is not in the pinned catalog`);
  }
  assert.deepEqual(problems, []);
  for (const name of [...NOT_TOOLS.keys(), ...UNSERVED_BASELINE.keys()]) {
    assert.ok(cited.has(name), `${name} is no longer cited; remove it from the exception lists`);
  }
  for (const name of UNSERVED_BASELINE.keys()) {
    assert.ok(!tools[name], `${name} is now served; remove it from UNSERVED_BASELINE`);
  }
});
