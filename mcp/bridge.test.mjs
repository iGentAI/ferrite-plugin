import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "ferrite-bridge-"));
process.env.HOME = home;
after(() => rmSync(home, { recursive: true, force: true }));
for (const name of ["FERRITE_TOKEN", "FERRITE_MCP_TOKEN", "FERRITE_MCP_ENDPOINT", "FERRITE_ENDPOINT", "FERRITE_BASE_DOMAIN", "FERRITE_PACKAGES_REGISTRY", "XDG_CONFIG_HOME"]) {
  delete process.env[name];
}
process.env.FERRITE_MCP_BUILD_POLL_MS = "5";
const { resetFaces, serve, subscriptionMessages, translateLine } = await import("./bridge.mjs");

const REVISION = "2026-07-28";
const PROTOCOL = "io.modelcontextprotocol/protocolVersion";
const CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";
const FILES = "io.modelcontextprotocol/files";
const TASKS = "io.modelcontextprotocol/tasks";
const meta = (capabilities = {}, version = REVISION) => ({ [PROTOCOL]: version, [CAPABILITIES]: capabilities });

const seen = [];
let hold = {};
let refuseDiscovery = false;
beforeEach(() => {
  seen.length = 0;
  hold = {};
  refuseDiscovery = false;
  resetFaces();
});
const server = createServer(async (request, response) => {
  let text = "";
  for await (const chunk of request) text += chunk;
  const body = JSON.parse(text);
  const name = body.params?.name;
  seen.push({ method: body.method, name, meta: body.params?._meta, headers: request.headers });
  const held = hold[name ?? body.method];
  if (held) await held;
  let result = { resultType: "complete" };
  if (body.method === "server/discover" && refuseDiscovery) {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "no method" } }));
    return;
  }
  if (body.method === "initialize") {
    result = { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "core", version: "1" } };
  } else if (body.method === "server/discover") {
    result = {
      resultType: "complete", supportedVersions: [REVISION], ttlMs: 1000, cacheScope: "public",
      capabilities: { tools: {}, extensions: { [FILES]: { maxInlineBytes: 1048576 }, [TASKS]: {} } },
      instructions: "Hosted instructions.",
    };
  } else if (body.method === "tools/list") {
    result = { tools: [{ name: "deploy_source" }, { name: "build_status" }] };
  } else if (body.method === "tools/call") {
    const state = name === "build_status" ? { BuildState: { state: "building" } } : { ok: name };
    result = { content: [], structuredContent: state, isError: false };
  }
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
after(() => server.close());
const target = `http://127.0.0.1:${server.address().port}/mcp`;
const ask = (method, params, id = 1) => translateLine(JSON.stringify({ jsonrpc: "2.0", id, method, params }), target);

/// Drive `serve` the way a client does: lines in, messages out.
function session() {
  const queue = [];
  let wake = () => {};
  const out = [];
  const waiting = [];
  async function* lines() {
    for (;;) {
      while (queue.length) {
        const line = queue.shift();
        if (line === null) return;
        yield line;
      }
      await new Promise((resolve) => { wake = resolve; });
    }
  }
  const push = (line) => { queue.push(line); wake(); };
  const done = serve(lines(), target, (message) => {
    out.push(message);
    for (const check of waiting.splice(0)) check();
  });
  return {
    out,
    send: (message) => push(typeof message === "string" ? message : JSON.stringify({ jsonrpc: "2.0", ...message })),
    close: () => { push(null); return done; },
    async until(predicate) {
      while (!out.some(predicate)) await new Promise((resolve) => waiting.push(resolve));
      return out.find(predicate);
    },
  };
}

test("a revision the bridge does not serve is refused by name, and half-filled protocol fields are malformed", async () => {
  const refused = await ask("tools/list", { _meta: meta({}, "2030-01-01") });
  assert.equal(refused.error.code, -32022);
  assert.equal(refused.error.data.requested, "2030-01-01");
  assert.equal(refused.error.data.supported[0], REVISION);
  for (const partial of [{ [PROTOCOL]: REVISION }, { [CAPABILITIES]: {} }, { [PROTOCOL]: 1, [CAPABILITIES]: {} }]) {
    assert.equal((await ask("tools/list", { _meta: partial })).error.code, -32602);
  }
  for (const method of ["server/discover", "skills/list", "skills/get", "resources/directory/read", "tasks/get", "tasks/update", "tasks/cancel"]) {
    assert.equal((await ask(method, {})).error.code, -32602, method);
  }
  assert.equal(seen.length, 0, "nothing malformed reaches the platform");
});

test("an earlier revision named per request is served as the legacy request it is", async () => {
  const legacy = { _meta: meta({ elicitation: { form: {} } }, "2025-11-25") };
  assert.ok((await ask("tools/list", legacy)).result.tools);
  assert.deepEqual(seen.at(-1).meta[CAPABILITIES], {}, "a legacy client cannot answer input_required");
  assert.equal((await ask("tasks/get", legacy)).error.code, -32601);
});

test("the Files extension stops at the bridge in both directions, and the client is named", async () => {
  const discovered = await ask("server/discover", {
    _meta: { ...meta({ extensions: { [FILES]: { upload: {} }, [TASKS]: {} } }), "io.modelcontextprotocol/clientInfo": { name: "a", version: "1" } },
  });
  assert.deepEqual(Object.keys(discovered.result.capabilities.extensions), [TASKS]);
  assert.deepEqual(seen[0].meta[CAPABILITIES], { extensions: { [TASKS]: {} } });
  assert.deepEqual(seen[0].meta["io.modelcontextprotocol/clientInfo"], { name: "a", version: "1" });
  const opened = await ask("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "b", version: "2" } });
  assert.deepEqual(Object.keys(opened.result.capabilities.extensions), [TASKS]);
  await ask("tools/list", {});
  assert.deepEqual(seen.at(-1).meta["io.modelcontextprotocol/clientInfo"], { name: "b", version: "2" });
});

test("server/discover carries the bridge's rules and who is signed in, and is private", async () => {
  const { result } = await ask("server/discover", { _meta: meta() });
  assert.match(result.instructions, /not idempotent/);
  assert.match(result.instructions, /unauthenticated/);
  assert.match(result.instructions, /Hosted instructions\./);
  assert.equal(result.cacheScope, "private");
});

test("initialize answers a revision the bridge serves", async () => {
  // 2026-07-28 has no handshake, so it is never what a handshake agrees on.
  for (const [requested, answered] of [["2025-03-26", "2025-03-26"], [REVISION, "2025-11-25"], ["1999-01-01", "2025-11-25"], [undefined, "2025-11-25"]]) {
    resetFaces();
    const { result } = await ask("initialize", { protocolVersion: requested, capabilities: {} });
    assert.equal(result.protocolVersion, answered);
  }
  assert.deepEqual((await ask("ping", {})).result, {});
});

test("the handshake with an older platform does not claim 2026-07-28", async () => {
  refuseDiscovery = true;
  const { result } = await ask("initialize", { protocolVersion: REVISION, capabilities: {} });
  assert.equal(result.protocolVersion, "2025-11-25");
  const handshake = seen.find((c) => c.method === "initialize");
  assert.equal(handshake.headers["mcp-protocol-version"], undefined);
  assert.equal(handshake.headers["mcp-method"], undefined);
});

test("a subscription is acknowledged before it closes", () => {
  const [acknowledged, closed] = subscriptionMessages({ id: 4, params: { _meta: meta(), notifications: { toolsListChanged: true } } });
  assert.equal(acknowledged.method, "notifications/subscriptions/acknowledged");
  assert.deepEqual(acknowledged.params.notifications, {});
  assert.equal(closed.id, 4);
  assert.equal(closed.result._meta["io.modelcontextprotocol/subscriptionId"], 4);
  const [refused] = subscriptionMessages({ id: 5, params: { _meta: meta(), notifications: { taskIds: ["t"] } } });
  assert.equal(refused.error.code, -32021);
});

test("a build watch blocks nothing, and is not answered once cancelled", async () => {
  const s = session();
  s.send({ id: "watch", method: "tools/call", params: { name: "build_status", arguments: { build_id: "b" } } });
  s.send({ id: 2, method: "tasks/get", params: { taskId: "t", _meta: meta({ extensions: { [TASKS]: {} } }) } });
  await s.until((m) => m.id === 2);
  s.send({ method: "notifications/cancelled", params: { requestId: "watch" } });
  s.send({ id: 3, method: "ping" });
  await s.until((m) => m.id === 3);
  const asked = seen.length;
  await s.close();
  assert.ok(!s.out.some((m) => m.id === "watch"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(seen.length <= asked + 1, "the watch stopped asking");
});

test("changes run one at a time in order, and a cancelled one still runs unanswered", async () => {
  let release;
  hold.scale = new Promise((resolve) => { release = resolve; });
  const s = session();
  s.send({ id: 1, method: "tools/call", params: { name: "scale", arguments: {} } });
  s.send({ id: 2, method: "tools/call", params: { name: "withdraw", arguments: {} } });
  s.send({ id: 3, method: "tools/call", params: { name: "status", arguments: {} } });
  await s.until((m) => m.id === 3);
  const changes = () => seen.filter((c) => c.method === "tools/call" && c.name !== "status").map((c) => c.name);
  assert.deepEqual(changes(), ["scale"]);
  s.send({ method: "notifications/cancelled", params: { requestId: 1 } });
  s.send({ id: 4, method: "ping" });
  await s.until((m) => m.id === 4);
  release();
  await s.until((m) => m.id === 2);
  assert.deepEqual(changes(), ["scale", "withdraw"]);
  await s.close();
  assert.ok(!s.out.some((m) => m.id === 1));
});

test("a task cancellation runs to its end even when its request is cancelled", async () => {
  let release;
  hold["tasks/cancel"] = new Promise((resolve) => { release = resolve; });
  const s = session();
  s.send({ id: 1, method: "tasks/cancel", params: { taskId: "ferrite-build-b", _meta: meta({ extensions: { [TASKS]: {} } }) } });
  s.send({ id: 2, method: "ping" });
  await s.until((m) => m.id === 2);
  while (!seen.some((c) => c.method === "tasks/cancel")) await new Promise((resolve) => setTimeout(resolve, 2));
  s.send({ method: "notifications/cancelled", params: { requestId: 1 } });
  s.send({ id: 3, method: "ping" });
  await s.until((m) => m.id === 3);
  let closed = false;
  const done = s.close().then(() => { closed = true; });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(closed, false, "the bridge waits for it to be recorded");
  release();
  await done;
  assert.ok(!s.out.some((m) => m.id === 1));
});

test("an id that is not a string or an integer is refused, and a null one cancels nothing", async () => {
  const s = session();
  for (const id of [null, true, 1.5, {}, []]) s.send({ id, method: "ping" });
  s.send({ id: "watch", method: "tools/call", params: { name: "build_status", arguments: { build_id: "b" } } });
  s.send({ id: null, method: "notifications/cancelled", params: { requestId: "watch" } });
  s.send({ id: "watch", method: "ping" });
  const reused = await s.until((m) => m.id === "watch");
  assert.match(reused.error.message, /already in flight/);
  assert.equal(s.out.filter((m) => m.error?.code === -32600 && m.id === undefined).length, 6);
  s.send({ method: "notifications/cancelled", params: { requestId: "watch" } });
  await s.close();
});

test("what is not a request is refused, and an id in flight is not reused", async () => {
  const s = session();
  s.send("{ not json");
  s.send("[]");
  assert.equal((await s.until((m) => m.error?.code === -32700)).id, undefined);
  assert.equal((await s.until((m) => m.error?.code === -32600)).id, undefined);
  s.send({ id: 9, method: "tools/call", params: { name: "build_status", arguments: { build_id: "b" } } });
  s.send({ id: 9, method: "ping" });
  assert.equal((await s.until((m) => m.id === 9)).error.code, -32600);
  s.send({ method: "notifications/cancelled", params: { requestId: 9 } });
  await s.close();
});
