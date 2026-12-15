import { test } from "node:test";
import assert from "node:assert/strict";
import { instanceUrls, instanceFromMcpEndpoint, renderInstanceText } from "./instance-urls.mjs";
import { translateLine } from "../mcp/bridge.mjs";

test("authored documentation renders only exact service domains", () => {
  const rendered = renderInstanceText("https://docs.ferrite.cloud/agent-setup/SKILL.md https://mcp.ferrite.cloud/mcp https://downloads.ferrite.cloud/install.sh https://docs.ferrite.cloud.attacker.example/", "foo.bar.com");
  assert.equal(rendered, "https://dashboard.foo.bar.com/agent-setup/SKILL.md https://mcp.foo.bar.com/mcp https://downloads.foo.bar.com/install.sh https://docs.ferrite.cloud.attacker.example/");
});

test("arbitrary selected MCP instance owns the registry", () => {
  assert.equal(instanceFromMcpEndpoint("https://mcp.foo.bar.com/mcp").packages, "https://packages.foo.bar.com/registry.json");
  assert.throws(() => instanceUrls("foo.bar.com/other"));
  assert.throws(() => instanceFromMcpEndpoint("https://user@mcp.foo.bar.com/mcp"));
});

test("MCP focused package guidance follows the target instance", async (t) => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("no network in this test"); });
  const result = await translateLine(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_docs", arguments: { doc: "packages" } } }), "https://mcp.foo.bar.com/mcp");
  assert.match(JSON.stringify(result), /packages\.foo\.bar\.com/);
  assert.doesNotMatch(JSON.stringify(result), /packages\.ferrite\.cloud/);
});
