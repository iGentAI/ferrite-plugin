#!/usr/bin/env node
// @ts-check
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, lstatSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { dirname, join } from "node:path";
import { instanceUrls, instanceFromMcpEndpoint } from "../lib/instance-urls.mjs";

const REVISION = "2026-07-28";
const TIMEOUT_MS = 360_000;
const buildPollMs = () => Number(process.env.FERRITE_MCP_BUILD_POLL_MS || 5_000);
const buildWatchMs = () => Number(process.env.FERRITE_MCP_BUILD_WATCH_MS || 300_000);
const DEPLOY_TRACKER_MAX = 256;
/// How long a deploy whose reply was never read may still turn up. A build of unchanged source is listed only once it is
/// charged, after it finishes, so this is the CLI's own 30 minutes. The variable can only shorten it.
const DEPLOY_SETTLE_MS = 30 * 60_000;
const deploySettleMs = () => Math.min(DEPLOY_SETTLE_MS, Number(process.env.FERRITE_DEPLOY_SETTLE_MS || DEPLOY_SETTLE_MS) || DEPLOY_SETTLE_MS);
/// A build id carries its mint time by the platform's clock, which may differ from this one by this much.
const MINT_CLOCK_SKEW_MS = 10_000;
const deployTrackerSalt = randomBytes(32);
const deployByDigest = new Map();
const deployByBuild = new Map();
const deployOperationByDigest = new Map();
const managedAuthCapabilities = new Map();
const managedAuthCapabilityGenerations = new Map();
const rcsSpecs = new Map();
/// What each endpoint's own `tools/list` offers, so the bridge negotiates the
/// deployment tool instead of assuming one (a fleet older than Core 0ddcd109
/// has only `deploy_source`; a fleet whose source lifecycle is active accepts
/// only `create_source`/`update_source`).
const TOOL_CATALOG_TTL_MS = 300_000;
const toolCatalogs = new Map();
/// Which MCP face each endpoint is. The fork answers `server/discover` and offers the durable source lifecycle;
/// upstream Ferrite Core answers it -32601, negotiates 2025-06-18 inside `initialize`, and deploys through
/// `deploy_source` followed by `build_status`. An endpoint is marked "upstream" only when BOTH hold: discovery was
/// refused as an unknown method AND its own tools/list offers deploy_source + build_status and none of the fork-only
/// tools. The fork's request sequence is untouched: nothing extra is sent to an endpoint that answers discovery.
const faces = new Map();
const UPSTREAM_PROTOCOL_VERSION = "2025-06-18";
const FORK_ONLY_TOOLS = ["create_source", "update_source", "source_operation", "deploy_operation_status", "auth_capability", "mint_token"];
/// Refusal verdicts (the payload's top-level key). Upstream flags them itself since b017544b; the bridge still
/// sets isError on them for an endpoint that predates it.
const UPSTREAM_REFUSAL_KEYS = ["Error", "Unauthenticated", "NotOwner", "Rejected", "InsufficientCredit", "QuotaExceeded", "ParkedMutationRefused", "ParkRetryBlocked", "Blocked"];

function isUpstreamCatalog(catalog) {
  return Boolean(catalog) && catalog.has("deploy_source") && catalog.has("build_status") && !FORK_ONLY_TOOLS.some((name) => catalog.has(name));
}

function isUpstreamFace(target) {
  return faces.get(targetKey(target)) === "upstream";
}

/// Temporary sessions THIS process provisioned: salted token hash -> what is
/// needed to claim the session into a durable account. Never persisted.
const ephemeralSessions = new Map();
/// A claimed session's replacement bearer, keyed by the salted hash of the
/// temporary token the agent still holds.
const tokenRewrites = new Map();
/// Builds started through the durable source lifecycle: `build_status` cannot
/// read them, `source_operation` can.
const durableBuilds = new Map();
/// Canonical application identity per (endpoint, credential, spec name), so a
/// second deploy of the same app is a fenced `update_source`.
const durableApps = new Map();
/// The placeholder the focused guides carry where the instance's package
/// registry URL belongs. No foreign host is baked into the guidance.
const REGISTRY_PLACEHOLDER = "{{FERRITE_PACKAGES_REGISTRY}}";
const GUARDED_TOOL_NAMES = [
  "auth_capability", "validate_spec", "code_gate", "deploy_source", "deploy_ref",
  "rcs_commit", "rcs_checkout", "rcs_branch", "rcs_merge", "rcs_land", "build_status",
  "create_source", "update_source", "preview_ref",
];
/// Tools that submit a source tree for a build: each gets the source, spec,
/// privacy and authorization preflight and the duplicate-build check that
/// deploy_source gets, whether the bridge or the caller chose the tool.
const SOURCE_SUBMIT_TOOLS = ["deploy_source", "create_source", "update_source"];
const submitsSource = (name) => SOURCE_SUBMIT_TOOLS.some((tool) => exactTool(name, tool));
const CLIENT_GUIDANCE = `Ferrite MCP is connected and authoritative. A deployable app is safe Rust with #![forbid(unsafe_code)], exactly one dependency named ferrite-app, and no axum, tokio, serde, filesystem, socket, process, or environment dependency. Do not call MCP through shell commands, do not diagnose plugin files or endpoint connectivity, and do not install other platform CLIs or emulate the platform locally.
Pick one rail first. If a ferrite CLI is available (check FERRITE_CLI_BIN, then \`ferrite\` on PATH — the one environment check worth making), prefer the CLI loop: ferrite new, then ferrite check --json, then ferrite test, then ferrite deploy. Deploy is a durable production deployment whose attested build typically takes 3-8 minutes: keep it in the foreground and, if it is interrupted, rerun \`ferrite deploy resume\` (it selects the unfinished attempt) instead of starting a second build. The MCP session and the ferrite CLI share one credential, so use MCP beside the CLI for docs (read_docs), control-plane reads (account, status, logs, list_apps), and the remote gates — never for a second parallel build.
Without a usable CLI, use this bridge for discovery, reads, and the free remote gates; when unauthenticated, call provision_ephemeral exactly once and retain that credential. deploy_source through this bridge is negotiated with the platform's tools/list (create_source where the durable source lifecycle is offered, deploy_source on an older release): the caller must supply and persist one stable operation_id across transport retries and bridge restarts. Do not treat this process's duplicate-suppression cache as a durable journal. For source authoring, packages, resumability, and the v8 create/update/readback lifecycle, use the CLI or its native ferrite mcp-serve surface.
On either rail: keep the first deploy under about 600 source lines and 30 KB; run the free gates (ferrite check, or code_gate and validate_spec) within the first 12 tool calls. The remote gates and attested build are authoritative: do not create a fake ferrite-app SDK, run cargo or rustc directly, or build a generic probe. Keep the token, app id, build id, and host. Once a deploy is verified serving, report the URL before polishing — improvements are follow-up deploys, and never withdraw a serving app to reconfigure it. Do not fetch the complete hosted guide, start duplicate builds, or substitute setup diagnosis for the requested app. After the focused cookbook reads, use read_docs again only for one specific API, gate code, or bound that blocks the current implementation.`;
const UPSTREAM_CLIENT_GUIDANCE = `This endpoint is upstream Ferrite Core. Its tools and read_docs describe the current contract. Read every payload: top-level Error/Unauthenticated/NotOwner/Rejected is a refusal; passed/admitted/verified false and failed build states also mean failure even when isError is false.
Submit deploy_source once: it is not idempotent, and every call can create a charged build. If the reply is lost, reconcile rcs_log and build_status; account_statement is the evidence when identical source creates no commit. Never replay an uncertain submission.
Preserve rate_limit_per_min. Older parsers reject it; rate-capable releases accept it, but passed:true proves syntax, not gateway enforcement. The CLI and operator MCP-only helper hold rate-bearing submission. Raw platform deploy_source has no such client hold: do not use it to bypass this protection. Require operator proof of coherent gateway adoption and actual public-path429 before submitting.
The parser still refuses auth, required_secrets and stream_mode. Use application-local auth; never drop a protection merely to pass a gate. There is no create_source, update_source, source_operation, mint_token or auth_* tool. Retain credentials: provision may answer AlreadyProvisioned without reissuing a lost token.
Secrets reach processes only through a deploy; set_secret, scale and rollback do not inject them. Keep credentials out of source. deployed means registered: confirm status and an actual app response. Local gateways use plain HTTP plus the application's Host header; returned HTTPS URLs assume the configured public domain.`;

// A client may keep only the first ~2,000 characters of the instructions (Claude Code does). A platform whose
// instructions open with the agent brief ("FERRITE BRIEF") keeps it first, then the identity line (so an agent that
// sees nothing else does not provision a second account), then the rest of the platform's text, and the bridge's own
// short rules last: the ones that matter per call also ride on the tools they concern. Against a platform without the
// brief, the bridge's full rules lead.
const BRIEF_MARKER = "FERRITE BRIEF";
const UPSTREAM_BRIDGE_RULES = `Plugin bridge: read refusals and passed/admitted false in the payload. deploy_source is not idempotent; reconcile a lost reply with rcs_log/build_status, never resubmit. Preserve rate_limit_per_min: syntax acceptance is not enforcement. CLI/helper holds must not be bypassed with raw deploy_source; require coherent gateway adoption and public-path429 proof first. Local gateways use plain HTTP and the app's Host header.`;

export function upstreamInstructions(target, identityLine, serverInstructions) {
  const server = String(serverInstructions ?? "");
  // An unknown login is the one thing the agent must say first; the platform's own text after it describes a
  // connection that is signed in, which this one is not.
  if (identityLine === loginUnknownAdvice(target)) {
    return [identityLine, isUpstreamFace(target) ? UPSTREAM_CLIENT_GUIDANCE : "", server].filter(Boolean).join("\n\n").trim();
  }
  if (!isUpstreamFace(target)) return [identityLine, server].filter(Boolean).join("\n\n").trim();
  if (server.trimStart().startsWith(BRIEF_MARKER)) {
    // The platform ends the brief with a line holding only "---".
    const split = server.indexOf("\n---\n");
    const brief = split < 0 ? server : server.slice(0, split);
    const rest = split < 0 ? "" : server.slice(split + "\n---\n".length);
    return [brief.trim(), identityLine, rest.trim(), UPSTREAM_BRIDGE_RULES].filter(Boolean).join("\n\n").trim();
  }
  return [UPSTREAM_CLIENT_GUIDANCE, identityLine, server].filter(Boolean).join("\n\n").trim();
}

function forkInstructions(target, identityLine, serverInstructions) {
  return (identityLine === loginUnknownAdvice(target)
    ? [identityLine, CLIENT_GUIDANCE, serverInstructions]
    : [CLIENT_GUIDANCE, identityLine, serverInstructions])
    .filter(Boolean)
    .join("\n\n")
    .trim();
}

const UPSTREAM_TOOL_GUIDANCE = {
  deploy_source: " BRIDGE NOTE: 'spec' is the InfraSpec as a JSON STRING, not an object. This call is not idempotent here: the bridge blocks an identical resubmission in this process, and if the reply is lost the build is found with rcs_log (commit message 'deploy <build_id>: ...'), never by submitting again.",
  build_status: " BRIDGE NOTE: each call through this bridge watches the build for up to five minutes. 'deployed' means the generation is registered; confirm serving with status.",
  set_secret: " BRIDGE NOTE: the running process does not see the new value, and neither scale nor rollback delivers it; only a deploy does (a redeploy of unchanged source is a full charged build). The CLI equivalent is `ferrite secrets set <NAME>` with the value on stdin; its next `ferrite deploy` delivers it.",
  preview_ref: " BRIDGE NOTE: follow the returned task or BuildStarted identifier with build_status. If the reply is lost, read list_apps before calling it again.",
  scale: " BRIDGE NOTE: instances 0 stops the application and keeps its data; requests answer 503 until you scale it up again, unless its autoscale minimum is 0 and the next request starts it. A negative or non-integer value is not refused, so validate it yourself.",
  verify_domain: " BRIDGE NOTE: a wrong token answers DomainVerified with verified:false, not an error.",
  provision: " BRIDGE NOTE: the token is returned once and cannot be re-issued; store it before anything else.",
  validate_spec: " BRIDGE NOTE: a negative answer is not an error: read passed/violations in the payload.",
  code_gate: " BRIDGE NOTE: a negative answer is not an error: read admitted/violations in the payload.",
};

const FOCUSED_APP_GUIDE = `# Ferrite app fast path

Use this focused contract for an ordinary stateful HTTP app. Ship a working vertical slice before polishing; do not request the complete guide unless a named gate error or API signature remains unresolved.

## One bounded workflow

1. Call \`provision_ephemeral\` once and retain its token.
2. Create exactly \`Cargo.toml\`, \`src/main.rs\`, and \`ferrite.json\` for the requested app. Keep the first deploy under about 600 source lines and 30 KB. Do not build a generic probe, fake SDK, local type-check harness, or pre-deploy test suite.
3. Call \`code_gate\` with the two crate files and \`validate_spec\` with the parsed spec within the first 12 tool calls. The remote gates and attested build are authoritative; do not run \`cargo\` or \`rustc\` locally. Fix named violations and rerun only the failed free gate.
4. Prefer the CLI or \`ferrite mcp-serve\` for deployment. Existing clients that explicitly use legacy \`deploy_source\` must provide and durably retain their own 32-hex \`operation_id\`; the bridge's process-local cache does not survive restart. Retain the returned \`build_id\` and do not resubmit while it is building.
5. Poll \`build_status { build_id }\` until \`deployed\` or terminal failure, then call \`status\` until running equals desired.
6. Read the returned host through the application route and report it. A build start or green gate is not deployment success.

## Shipping contract

- Exactly one dependency: \`ferrite-app = { path = "../ferrite-app" }\`.
- Put \`#![forbid(unsafe_code)]\` first in every Rust crate root.
- No ambient filesystem, network, process, environment, or system clock. Use injected handles and \`ctx.now_ms()\`.
- \`ctx.now_ms()\` returns \`u64\`; keep date arithmetic \`u64\` or convert once with \`let now_ms = ctx.now_ms() as i64\` before passing it to \`i64\` helpers.
- The gateway sends \`IngressRequest\` values through the route's request queue. Publish an \`IngressReply\` through \`ctx.reply_to_queue(&req.reply_to).await?\`, or call \`ctx.publish_service_reply(&req, reply).await?\`; then acknowledge the request lease last.
- The hosted reply envelope is exactly \`IngressReply { correlation_id, status, body }\`. The gateway infers a safe media type from the body; response headers are not part of this SDK release.
- Persist business state with a bound \`store\` or \`ape\` handle. An APE handle is the inferred value returned by \`let mut state = ctx.ape("state")?\`; there is no \`ferrite_app::ApeHandle\` type and no \`ape.put\` method. Read with \`state.get(key_bytes).await?\` and write with \`state.commit_n(&[(key_bytes, value_bytes)]).await?\`.
- Do not expose private business data without an access-control design; staff, customer, contact, credential, medical, or account data requires Ferrite Auth rather than invented authentication.
- Shared records must live behind a Ferrite state handle. Browser localStorage, process memory, and static HTML alone are not shared or durable application storage.

One dependency is not the same as no libraries. Shared subsystems ship as SOURCE packages: \`ferrite add <name>\` copies one into \`src/<mount>/\` and records it in \`ferrite-packages.json\`, so it compiles as part of your own crate and the one-dependency rule still holds. \`alloy\` (a routed HTML application with documents and actions), \`alloy-auth\` and the rest of the published set are in the index; read \`read_docs {doc: "packages"}\` before hand-writing a subsystem. \`ferrite add\` is a CLI-rail verb: \`deploy_source\` over MCP does not resolve packages, so on the MCP rail build the slice with the ordinary SDK.

\`Cargo.toml\`:

\`\`\`toml
[package]
name = "requested-app"
version = "0.1.0"
edition = "2021"

[dependencies]
ferrite-app = { path = "../ferrite-app" }
\`\`\`

Minimal request/reply skeleton (put requested behavior in \`handle\` and use the bound state handle there):

\`\`\`rust
#![forbid(unsafe_code)]
use std::time::Duration;
use ferrite_app::{app_main, rt, serde_json, AppContext, FerriteApp, IngressReply, IngressRequest};

struct App;
impl FerriteApp for App {
    fn run(ctx: AppContext) -> impl std::future::Future<Output = std::io::Result<()>> + Send {
        serve(ctx)
    }
}

async fn serve(ctx: AppContext) -> std::io::Result<()> {
    let mut requests = ctx.queue("requests")?;
    let mut state = ctx.ape("state")?;
    loop {
        let lease = match requests.poll_wait(1_000).await {
            Ok(Some(lease)) => lease,
            Ok(None) => continue,
            Err(_) => { rt::time::sleep(Duration::from_millis(200)).await; continue; }
        };
        let req: IngressRequest = match serde_json::from_slice(&lease.payload) {
            Ok(req) => req,
            Err(_) => { let _ = requests.ack(lease.token).await; continue; }
        };
        // Exact durable-state API (replace these keys and bytes with the
        // requested record model; never substitute browser localStorage):
        let state_key = b"records";
        let current = state.get(state_key).await?.unwrap_or_else(|| b"[]".to_vec());
        state.commit_n(&[(state_key.as_slice(), current.as_slice())]).await?;
        let reply = IngressReply {
            correlation_id: req.correlation_id.clone(),
            status: 200,
            body: b"<!doctype html><title>Requested app</title><main>Replace with the requested UI</main>".to_vec(),
        };
        let mut replies = ctx.reply_to_queue(&req.reply_to).await?;
        replies.publish(&serde_json::to_vec(&reply)?).await?;
        requests.ack(lease.token).await?;
    }
}

fn main() { app_main::<App>() }
\`\`\`

Minimal \`ferrite.json\` (rename every app/service identity consistently; the digest is a placeholder):

\`\`\`json
{
  "services": [
    { "name": "requested-app-requests", "primitive": "queue" },
    { "name": "requested-app-state", "primitive": "ape" }
  ],
  "applications": [{
    "name": "requested-app",
    "artifact_key": "apps/requested-app@v1",
    "artifact_sha256": "0000000000000000000000000000000000000000000000000000000000000000",
    "bindings": [
      { "handle": "requests", "kind": "queue", "service": "requested-app-requests" },
      { "handle": "state", "kind": "ape", "service": "requested-app-state" }
    ],
    "routes": [{ "prefix": "/", "binding": "requests", "kind": "api" }],
    "compute": { "memory_mb": 256, "cpu_percent": 50 }
  }]
}
\`\`\`

Do not invent SDK types or signatures. In particular, do not use \`async fn run\`, \`&self\` in \`FerriteApp::run\`, \`ApeHandle\`, \`ape.put\`, \`IngressReply::new\`, reply headers, or browser \`localStorage\` as shared state. The plugin rejects those shapes before a multi-minute attested build.

Use \`read_docs\` only for a specific unresolved primitive, method, auth workflow, limit, or named gate code.`;

const FOCUSED_PACKAGES_GUIDE = `# Ferrite source packages

A deployed Ferrite app names exactly one Cargo dependency, \`ferrite-app\`. Shared subsystems therefore ship as SOURCE packages instead of crates: \`ferrite add <name>\` fetches the registered package from the published index, verifies every file against the SHA-256 the index publishes, writes the copies under \`src/<mount>/\` with the \`@generated by ferrite-pkg\` provenance header, and records the mounts in \`ferrite-packages.json\`. The installed source compiles as part of your own crate, so the one-dependency rule and every gate still hold.

## Install on the CLI rail

\`\`\`bash
ferrite add alloy
\`\`\`

Add the crate-root declaration the command prints (\`mod alloy;\`), then use the module. A package name carries hyphens and its mount carries underscores: \`alloy-auth\` installs at \`src/alloy_auth/\` and is declared as \`mod alloy_auth;\`. Transitive package dependencies install with it. Run \`ferrite check --json\` and \`ferrite test\` afterwards.

\`ferrite new alloy <name>\` already contains the \`alloy\` package, so scaffolding that template needs no \`ferrite add\`.

Never hand-edit an installed file: its header says \`@generated by ferrite-pkg\` and the next install overwrites it.

## MCP-only boundary

\`ferrite add\` is a CLI-rail verb. \`deploy_source\` does not resolve or install source packages, and a three-file MCP deployment cannot carry one. Without a writable shell, build the requested slice with the ordinary SDK, then report that the package the user asked for needs the CLI rail — do not paste, reconstruct, or fake package source.

## The registry

The index is \`${REGISTRY_PLACEHOLDER}\`; read it for the current set, versions, and file digests. The index is authoritative; the packages below are the set this plugin was built against.

Application framework and web surface:

- \`alloy\` (mount \`alloy\`) — routing, data loading, mutations, caching, and document rendering: the Rust half of a Next.js-class application framework. Start here for anything that serves HTML.
- \`alloy-auth\` (mount \`alloy_auth\`) — credential-verified sessions for an Alloy application, so the actor an application records is one the server authenticated.
- \`rsx\` (mount \`rsx\`) — the runtime half of the Rsx framework: what a compiled Rsx app executes on. The \`.rsx\` compiler lives in the CLI.
- \`nitro\` (mount \`nitro\`) — the Nitro server toolkit in constrained Rust: routing, route rules, storage, caching, asset serving, and runtime config.
- \`agent-ready\` (mount \`agent_ready\`) — robots.txt, sitemap.xml, llms.txt, markdown page twins, RFC 9457 problem+json errors, an OpenAPI 3.1 catalog, and an A2A agent card from one declared surface.
- \`http-cookies\` (mount \`http_cookies\`) — \`__Host-\` prefixed session cookies composed with the rules a browser enforces together.
- \`http-query\` (mount \`http_query\`) — one total query-string decoder for the \`path?query\` an app reads off \`IngressRequest.path\`.
- \`http-change-password\` (mount \`http_change_password\`) — the W3C \`/.well-known/change-password\` endpoint and password form that managed Ferrite Auth and \`agent-ready\` supply when the password method is requested.

Agents and models:

- \`agent-sdk\` (mount \`agent_sdk\`) — the Ferrite-native agent SDK: an agent is a function composing hooks, over an agent loop, session tree, compaction, and recovery on the Ferrite planes.
- \`mcp\` (mount \`mcp\`) — Model Context Protocol 2026-07-28: the wire protocol, a stateless client, the resource-server side, and OAuth 2.1 authorization.
- \`acp\` (mount \`acp\`) — Agent Client Protocol v1, which connects an editor to an agent and keeps permission a message rather than a self-applied policy.
- \`ferrite-ai\` (mount \`ai\`) — the Responses-API-native wire shared by Ferrite's AI gateway: requests, response items, stream events, and client errors.
- \`ai-budgets\` (mount \`ai_budgets\`) — attribution envelopes, allowance counters with reserve/settle semantics, and policy that steers autonomous runs to cheaper models.
- \`context-library\` (mount \`context_library\`) — a read-only library of documents and \`SKILL.md\` skills delivered to agents through search, list, read, and slash-command expansion.

Connectors and governance:

- \`gatekeeper\` (mount \`gatekeeper\`) — the connector contract: scoped grants, an observation log, and an action approval queue, with the external credential never entering a sandbox.
- \`connector-github\` (mount \`connector_github\`) — the GitHub connector on that contract.
- \`connector-google\` (mount \`connector_google\`) — Docs, Sheets, and Drive folders on that contract, with connector-owned OAuth.
- \`blueprints\` (mount \`blueprints\`) — capture a surface's code and binding requirements, never its state or credentials, so a recipient instantiates their own copy; plus share keys and the other sharing patterns.

Commerce and messaging:

- \`payments\` (mount \`payments\`) — Stripe request builders, the \`t=,v1=\` webhook verifier, an idempotent event-admission ledger, and the x402 header path.
- \`messaging\` (mount \`messaging\`) — transactional email and chat: request builders, a safe email renderer, retry classification, and one egress seam.

Identity:

- \`ferrite-sso\` (mount \`ferrite_sso\`) — one sign-in place for Ferrite-operated properties, so each property does not register its own provider redirect URIs.

Engines:

- \`wasm-runtime\` (mount \`wasm\`) — a WebAssembly interpreter an app compiles in: module parsing, the runtime store, and a stack interpreter.
- \`qjs-engine\` (mount \`qjs\`) — QuickJS on that interpreter: fuel-bounded JavaScript and TypeScript with deterministic-replay host calls.

Data and primitives:

- \`crdt-text\` (mount \`crdt\`) — a sequence CRDT for collaborative plain-text and Markdown documents.
- \`chronicle-sync\` (mount \`chronicle_sync\`) — the bidirectional workspace synchronization protocol between a Ferrite authority application and a Linux sandbox leaf.
- \`regex-lite\` (mount \`regex_lite\`) — a small backtracking regular-expression engine, because a constrained app has no \`regex\` crate.
- \`serde-codec\` (mount \`codec\`) — a compact non-self-describing binary codec (LEB128 varints, zig-zag) for embedding large data in an app's own source.
- \`sha256-hmac\` (mount \`crypto\`) — SHA-256 and HMAC-SHA-256 over \`ferrite_app::crypto\`, validated against the NIST and RFC 4231 vectors.`;

// THE one canonical managed-auth intent — differential-tested by CORE-C
// against the LIVE validator (aicc-core application_violations + the
// deploy-front resolver, anti-drift gate test), which echoes this object as
// corrected_auth on every rejection. Every surface this plugin emits (the
// focused auth guide, explain_gate's canonicalAuth, preflight's
// exactCurrentAuth) renders from THIS constant, so the shape cannot drift
// between surfaces. Replace ONLY application_id with the application name;
// realm_id stays the LITERAL "generated" (never the app name), routes use
// version 1 (aicc-core hard-requires it), and the assurance object may be
// omitted (serde default) — the explicit form below is wire-canonical.
const CANONICAL_AUTH = Object.freeze({
  version: 2,
  realm_id: "generated",
  application_id: "requested-app",
  hosted_prefix: "/_ferrite/auth",
  canonical_domain_ref: "generated",
  requested_methods: ["password"],
  requested_provider_connections: [],
  expected_live_policy_version: null,
  routes: [{
    version: 1,
    prefix: "/",
    requirement: "required",
    minimum_assurance: 1,
    assurance: {
      phishing_resistant: false,
      user_verified: false,
      device_bound: false,
      forbid_recovery_derived: false,
    },
    max_auth_age_ms: 43_200_000,
    max_step_up_age_ms: 900_000,
    allowed_methods: ["password"],
    allowed_provider_connections: [],
  }],
});

// Render a value as documentation JSON: two-space indented objects with
// primitive arrays kept inline (the shape agents copy byte-for-byte).
function renderJson(value, indent = "") {
  if (Array.isArray(value)) {
    if (value.every((entry) => !entry || typeof entry !== "object")) return JSON.stringify(value);
    const inner = value.map((entry) => `${indent}  ${renderJson(entry, `${indent}  `)}`).join(",\n");
    return `[\n${inner}\n${indent}]`;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value)
      .map(([key, entry]) => `${indent}  ${JSON.stringify(key)}: ${renderJson(entry, `${indent}  `)}`);
    return `{\n${entries.join(",\n")}\n${indent}}`;
  }
  return JSON.stringify(value);
}

const FOCUSED_AUTH_GUIDE = `# Ferrite Auth fast path

Use Ferrite Auth for private or user-specific application data. Do not invent passwords, cookies, sessions, hashing, reset links, MFA, or an external identity service inside the app.

Call \`auth_capability\` before writing a private spec. When it returns
\`supportedMethods\`, \`readyProviderConnectionIds\`, and
\`livePolicyVersion\`, copy only those exact live values into the auth intent.
The baseline generated-domain example is password-only with no provider
connection, but it is usable only when that fresh capability explicitly admits
it; do not add recovery codes, TOTP, passkeys, OIDC, or OAuth merely because a
static guide mentions them. Gateway auth is configured in the
application entry; credentials are handled by the gateway and are not
forwarded to the app. Business authorization must use the trusted
\`req.auth()\` subject and server-side role/ownership state keyed by that
subject; never accept the actor, owner, employee, or role from request JSON.

## Public app

A fully public app has no \`auth\` object. Use this only when every record and mutation is safe for anonymous access.

## Whole-app private fallback

Only when a fresh capability for this endpoint explicitly reports
\`enabled-generated-domain\`, atomic first deploy, and \`password\` in its live
method set, merge this complete password-only \`auth\` object into the
application, replacing ONLY \`application_id\` with the application name (it
must exactly match \`application.name\`). Everything else is literal: the
intent is version 2, every route is version 1, \`realm_id\` stays the literal
\`generated\` (never the application name), and \`hosted_prefix\` is
\`/_ferrite/auth\` (the route \`assurance\` object may be omitted — it defaults
to all-false; the explicit form is wire-canonical):

\`\`\`json
"auth": ${renderJson(CANONICAL_AUTH)}
\`\`\`

Use both application route \`/\` and auth route \`/\` for whole-app protection.

## Mixed public and protected routes

Keep the public application route at \`/\`, add a canonical protected application route such as \`/api\`, and protect exactly \`/api\` in the auth route. Non-root prefixes never end in \`/\`.

In each protected handler, derive the subject from the trusted ingress context,
then resolve roles and ownership from server-side durable state keyed by that
subject:

\`\`\`rust
let auth = req.auth()?
  .filter(|context| context.authenticated)
  .ok_or_else(|| std::io::Error::other("authentication required"))?;
let subject = auth.subject_id.as_deref()
  .ok_or_else(|| std::io::Error::other("authenticated subject is missing"))?;
// Load role/ownership by subject; never accept actor, owner, or role from JSON.
\`\`\`

\`realm_id\` and \`canonical_domain_ref\` are BOTH the literal operator-owned
selector \`generated\` for a fresh platform host. Do not rename it to the
application name — only \`application_id\` carries the app name. Ferrite
derives the canonical realm, host, and domain reference from the authenticated
account, application identity, and configured platform base domain; exact
custom-domain references are usable only after the platform has separately
verified and bound them.

Call \`validate_spec\` once with the complete spec. A live-policy compatibility
refusal must be returned before build admission and with zero charge; do not
probe the schema with synthetic throwaway specs or start Cargo to discover the
realm's method set.`;

let resolvedCredential;
/// The credentials-file stamp `resolvedCredential` was read at; null when the
/// credential came from the environment and has no file to invalidate against.
let credentialStamp = null;

/// Where the shared login lives: the file `FERRITE_CONFIG` names when it is
/// set, exactly as the `ferrite` CLI reads it, else
/// `~/.config/ferrite/credentials.toml`, so the CLI and this bridge share one
/// login.
function credentialsFile() {
  if (process.env.FERRITE_CONFIG) return process.env.FERRITE_CONFIG;
  const home = process.env.HOME;
  return home ? `${home}/.config/ferrite/credentials.toml` : null;
}

/// The claim record the CLI writes beside the credential document.
function ephemeralSessionFile() {
  const file = credentialsFile();
  return file ? join(dirname(file), "ephemeral-session.json") : null;
}

/// Identity of the stored credentials file: mtime and size, or null when it
/// is absent or unreadable. Used to notice that `ferrite login` rewrote it.
function storedCredentialStamp() {
  const file = credentialsFile();
  if (!file) return null;
  try {
    const info = statSync(file);
    return `${info.mtimeMs}:${info.size}`;
  } catch {
    return null;
  }
}

/// One TOML string value followed by nothing but an optional comment: a basic
/// string (`"…"`, with the escapes JSON shares) or a literal one (`'…'`).
/// Anything else, a multi-line string included, is `undefined`.
function tomlStringValue(raw) {
  const basic = raw.match(/^"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/);
  if (basic && !raw.startsWith('"""')) {
    try {
      const value = JSON.parse(`"${basic[1]}"`);
      return typeof value === "string" && value !== "" ? value : undefined;
    } catch {
      return undefined;
    }
  }
  const literal = raw.match(/^'([^']+)'\s*(?:#.*)?$/);
  return literal ? literal[1] : undefined;
}

/// The login in a credential document, or null when the document does not
/// state exactly one.
///
/// The document is the CLI's (`ferrite login` writes it): `endpoint` and
/// `token` are keys of its ROOT table, and the token is bound to the endpoint
/// written beside it. Only the root table is read, so a pair is never
/// assembled from two tables; a key the root names twice, or whose value is
/// not one closed string, yields no login at all.
export function credentialFromDocument(text) {
  const found = {};
  const seen = new Set();
  for (const line of String(text).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("[")) break;
    if (!trimmed || trimmed.startsWith("#")) continue;
    // Refuse unsupported root syntax rather than reading apparent assignments
    // from inside a multiline string or missing a quoted duplicate key. The CLI
    // writes one-line string values for its four credential fields.
    const assignment = trimmed.match(/^([A-Za-z_][A-Za-z_0-9-]*)\s*=\s*(.*)$/);
    if (!assignment) return null;
    const [, key, raw] = assignment;
    if (seen.has(key)) return null;
    seen.add(key);
    const value = tomlStringValue(raw);
    if (value === undefined) return null;
    if (key === "endpoint" || key === "token") found[key] = value;
  }
  if (!found.endpoint || !found.token) return null;
  return { token: found.token, endpoint: found.endpoint };
}

/// The text of a credential or session file this user may trust: a regular
/// file (never through a symlink), owned by this user, not world-writable.
/// Anything else is not read, so a planted file cannot choose the
/// endpoint or the bearer.
function readPrivateText(file, forbiddenWriteBits = 0o002) {
  try {
    const info = lstatSync(file);
    if (!info.isFile()) return null;
    if (typeof process.getuid === "function" && info.uid !== process.getuid()) return null;
    if (info.mode & forbiddenWriteBits) return null;
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function readStoredCredential() {
  const file = credentialsFile();
  if (!file) return null;
  const text = readPrivateText(file);
  return text === null ? null : credentialFromDocument(text);
}

// Setup records the chosen public endpoint even when the user skips login.
// This file selects an anonymous destination. It never binds a bearer.
function readSetupEndpoint() {
  if (!process.env.HOME) return null;
  const text = readPrivateText(join(process.env.HOME, ".config", "ferrite", "setup.json"), 0o022);
  if (!text) return null;
  try {
    const value = JSON.parse(text)?.endpoint;
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

/// What an environment token is bound to when the environment names no
/// endpoint. It is no URL, so the token is withheld from every target and an
/// account-scoped call says why, instead of the token following whatever
/// endpoint credentials.toml happens to record.
const UNBOUND_ENV_TOKEN = "(FERRITE_TOKEN is set without FERRITE_MCP_ENDPOINT, FERRITE_ENDPOINT or FERRITE_BASE_DOMAIN)";

/// The endpoint the environment selects, or null.
function environmentEndpoint() {
  return process.env.FERRITE_MCP_ENDPOINT || process.env.FERRITE_ENDPOINT ||
    (process.env.FERRITE_BASE_DOMAIN ? instanceUrls(process.env.FERRITE_BASE_DOMAIN).mcp : null);
}

function resolveCredential() {
  // A MISS is re-resolved on every call, so `ferrite login` run AFTER the
  // MCP client connected takes effect on the next request instead of leaving
  // the whole session anonymous. A HIT stays valid only while the credentials
  // file's mtime+size stamp matches, so re-authenticating against a different
  // endpoint invalidates the cache on the next call.
  // An environment token is re-read on every call (it is cheap), so the
  // endpoint it is bound to always follows the environment.
  const fromEnvironment = Boolean(process.env.FERRITE_TOKEN || process.env.FERRITE_MCP_TOKEN);
  if (!fromEnvironment && resolvedCredential !== undefined && resolvedCredential !== null) {
    if (credentialStamp === null || credentialStamp === storedCredentialStamp()) {
      return resolvedCredential;
    }
    resolvedCredential = undefined;
  }
  if (process.env.FERRITE_TOKEN) {
    resolvedCredential = { token: process.env.FERRITE_TOKEN, endpoint: environmentEndpoint() ?? UNBOUND_ENV_TOKEN };
  } else if (process.env.FERRITE_MCP_TOKEN) {
    if (resolvedCredential === undefined) {
      process.stderr.write(
        "ferrite MCP bridge: FERRITE_MCP_TOKEN is deprecated; set FERRITE_TOKEN instead\n",
      );
    }
    resolvedCredential = { token: process.env.FERRITE_MCP_TOKEN, endpoint: environmentEndpoint() ?? UNBOUND_ENV_TOKEN };
  } else {
    resolvedCredential = readStoredCredential();
    // Stamp only a file-derived credential: an env-var credential has no
    // file to invalidate against, and must stay cached for the process.
    credentialStamp = resolvedCredential === null ? null : storedCredentialStamp();
  }
  return resolvedCredential;
}

// Normalize an endpoint URL for the credential-binding comparison: URL
// normalization (host case, default ports) plus trailing-slash-insensitive
// paths, so a CLI-written "https://host/mcp/" matches the bridge's
// "https://host/mcp" instead of silently withholding a legitimate token.
export function endpointKey(value) {
  try {
    const url = new URL(value);
    if (url.pathname !== "/" && url.pathname.endsWith("/")) {
      url.pathname = url.pathname.replace(/\/+$/, "");
    }
    return url.href;
  } catch {
    return null;
  }
}

function bearerToken(target) {
  const credential = resolveCredential();
  if (!credential) return null;
  // Endpoint binding: a stored token is never sent to a host other than the
  // endpoint it was recorded for — compared after normalizing BOTH sides.
  if (credential.endpoint !== null) {
    const bound = endpointKey(credential.endpoint);
    if (bound === null || bound !== endpointKey(target)) return null;
  }
  return credential.token;
}

/// Tools whose answer is scoped to the calling account. Run anonymously, each
/// returns a well-formed EMPTY answer rather than an authorization failure,
/// which is indistinguishable from "the account really has nothing" — so these
/// are refused outright when the credential is bound to another endpoint.
/// Unscoped tools (initialize, read_docs, code_gate, validate_spec,
/// explain_gate) answer the same for everyone and stay available anonymously.
const ACCOUNT_SCOPED_TOOLS = new Set([
  "account",
  "account_statement",
  "deploy_history",
  "describe",
  "environments",
  "list_apps",
  "list_domains",
  "list_secrets",
  "list_tokens",
  "logs",
  "members",
  "notifications",
  "owner_status",
  "releases",
  "status",
  "usage",
]);

/// Describe a credential that exists but is bound elsewhere, so the caller can
/// refuse instead of proceeding anonymously.
///
/// Withholding the token is right — a staging token must not reach DEV — but
/// silence is not: the server then answers as an unauthenticated caller, and
/// reads come back EMPTY rather than refused. `list_apps` returning `[]` on a
/// fleet of 52 running applications reads as "everything is gone", which is a
/// far more alarming and far less true statement than "your credential is for
/// a different endpoint". Returns null when there is nothing to complain
/// about: no stored credential (anonymous is legitimate) or a matching one.
export function credentialBindingMismatch(target) {
  const credential = resolveCredential();
  if (!credential || credential.endpoint === null) return null;
  const bound = endpointKey(credential.endpoint);
  const wanted = endpointKey(target);
  if (bound !== null && bound === wanted) return null;
  return { bound: credential.endpoint, target };
}

export function endpoint() {
  const value = environmentEndpoint() || readStoredCredential()?.endpoint || readSetupEndpoint();
  if (!value) throw new Error("Configure FERRITE_BASE_DOMAIN or an MCP endpoint, or sign in with the Ferrite CLI first");
  const parsed = new URL(value);
  if (parsed.pathname === "/mcp/") parsed.pathname = "/mcp";
  if (parsed.pathname !== "/mcp") {
    throw new Error("FERRITE_MCP_ENDPOINT must use the canonical /mcp path");
  }
  // A bearer travels in every request: HTTPS only, plain HTTP only on
  // loopback, and no credentials, query or fragment in the URL.
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)
    || (isIPv4(parsed.hostname) && parsed.hostname.startsWith("127."));
  if (!(parsed.protocol === "https:" || (parsed.protocol === "http:" && loopback))) {
    throw new Error("the MCP endpoint must be HTTPS (plain HTTP only on loopback)");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("the MCP endpoint must not carry credentials, a query or a fragment");
  }
  return parsed.href;
}

function errorReply(id, message) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code: -32000, message } };
}

function compact(value) {
  const rendered = typeof value === "string" ? value : JSON.stringify(value);
  return rendered.length <= 512 ? rendered : `${rendered.slice(0, 512)}…`;
}

const FOCUSED_DOCS = new Map([
  ["guide", FOCUSED_APP_GUIDE],
  ["auth", FOCUSED_AUTH_GUIDE],
  ["packages", FOCUSED_PACKAGES_GUIDE],
]);

const FOCUSED_RESOURCES = new Map([
  ["ferrite://guide/writing-apps", FOCUSED_APP_GUIDE],
  ["ferrite://guide/packages", FOCUSED_PACKAGES_GUIDE],
]);

function instanceGuidance(text, target) {
  if (!text.includes(REGISTRY_PLACEHOLDER)) return text;
  // The instance's own base domain is the single source of truth: an explicit
  // registry, then the configured base domain, then the endpoint's. A custom
  // or loopback endpoint has no derivable registry and is told so, rather
  // than being sent to another instance's host.
  let registry = process.env.FERRITE_PACKAGES_REGISTRY;
  if (!registry) {
    try {
      registry = process.env.FERRITE_BASE_DOMAIN
        ? instanceUrls(process.env.FERRITE_BASE_DOMAIN).packages
        : instanceFromMcpEndpoint(target).packages;
    } catch {
      registry = "INSTANCE_REGISTRY_URL (request the registry URL from this instance's operator, or set FERRITE_PACKAGES_REGISTRY; do not use another instance)";
    }
  }
  return text.replaceAll(REGISTRY_PLACEHOLDER, registry);
}

function focusedDocsReply(message, target) {
  if (message.method !== "tools/call" || !toolMatches(String(message.params?.name ?? ""), "read_docs")) return null;
  const doc = toolCallArgs(message).doc;
  // The app, auth, and package cookbooks are focused locally. The api-reference
  // passes THROUGH to the server: it is a distinct lookup document, and
  // substituting the app cookbook for it starves agents of real API shapes.
  const text = FOCUSED_DOCS.get(doc);
  if (!text) return null;
  const payload = {
    doc,
    mimeType: "text/markdown",
    text: instanceGuidance(text, target),
    focused: true,
  };
  return completedToolResult(message, payload);
}

const API_REFERENCE_TRUNCATE_CHARS = 40_000;

// Upstream's quickstart and writing-apps guide are written for a client whose only tool is the MCP server
// ("using ONLY this MCP server's tools", "you do not need ... a CLI"). A plugin client usually has a shell and
// the ferrite CLI, and agents that read these first skipped the CLI's check/test loop and shipped bugs it would
// have caught. The note says which path the document describes; the document itself passes through unchanged.
const UPSTREAM_RAIL_NOTE_DOCS = new Set(["quickstart", "guide", "writing-apps", "writing-ferrite-apps"]);
const UPSTREAM_RAIL_NOTE = "[NOTE from the Ferrite plugin: this document describes the MCP-only path, for a client with no shell. If you have a shell and the `ferrite` CLI (check FERRITE_CLI_BIN, then `ferrite` on PATH), build with it instead: `ferrite new`, `ferrite check`, `ferrite test`, `ferrite dev`, `ferrite deploy`, and `ferrite secrets set` for secrets. The platform rules and API shapes below apply on both paths.]\n\n";

function upstreamRailNote(doc) {
  return UPSTREAM_RAIL_NOTE_DOCS.has(doc) ? UPSTREAM_RAIL_NOTE : "";
}

function isApiReferenceDoc(doc) {
  return doc === "api-reference" || doc === "api" || doc === "reference";
}

function oversizedDocsReply(message, body, upstreamFace = false) {
  if (message.method !== "tools/call" || !toolMatches(String(message.params?.name ?? ""), "read_docs")) return null;
  const requested = toolCallArgs(message).doc;
  // On an upstream endpoint every document is the platform's own and is only ever truncated: the focused cookbook
  // below describes the fork's SDK and would contradict it.
  if (isApiReferenceDoc(requested) || upstreamFace) {
    // Pass the real reference through; only TRUNCATE (never substitute)
    // when the server's reply would blow the session budget.
    const payload = structuredToolPayload(body);
    if (typeof payload?.text !== "string") return null;
    // A platform that already notes the shell path on the document (its `note`) needs no second one.
    const note = upstreamFace && !payload.note ? upstreamRailNote(requested) : "";
    if (payload.text.length <= API_REFERENCE_TRUNCATE_CHARS) {
      if (!note) return null;
      return completedToolResult(message, { ...payload, text: `${note}${payload.text}` });
    }
    const truncated = {
      ...payload,
      text: `${note}${payload.text.slice(0, API_REFERENCE_TRUNCATE_CHARS)}\n\n[NOTE: truncated by the plugin at ${API_REFERENCE_TRUNCATE_CHARS} characters — this is the platform's real document, cut for the session budget, NOT a substitute document. Read one section with read_docs {doc, section} (the document's outline lists them), or find it with search_docs.]`,
      truncated: true,
    };
    return completedToolResult(message, truncated);
  }
  if (JSON.stringify(body).length < 20_000) return null;
  return focusedDocsReply({
    ...message,
    params: {
      ...message.params,
      arguments: { doc: "guide" },
    },
  });
}

// The hosted `cli` and `index` documents are the server's and pass through.
// Two facts they predate are corrected on the way out, because an agent that
// reads the golden path scaffolds from it: `ferrite new --help` recommends the
// `alloy` template, and the server index does not list the package documents
// this bridge serves. Each rewrite is anchored on exact text and returns null
// when the anchor is gone, so a changed upstream document is passed through
// rather than silently restated.
const CLI_SCAFFOLD_ANCHOR = "ferrite new --with-tests webapp <name>   # a scaffold that compiles and teaches";
const CLI_SCAFFOLD_REWRITE = `ferrite new --with-tests alloy <name>    # routing, documents, and actions —
                                         #   start here for anything serving HTML`;
const CLI_PACKAGES_NOTE = `
## Templates and packages

\`ferrite new\` takes \`alloy\` (a web app — routing, documents, and actions), \`hello\` (a request/reply API), or \`webapp\` (content + api + an SSE live page). The \`alloy\` scaffold ships the \`alloy\` package already mounted, so it needs no \`ferrite add\`.

Shared subsystems are SOURCE packages rather than crates: \`ferrite add <name>\` copies one into \`src/<mount>/\` and records it in \`ferrite-packages.json\`, so the app still names exactly one dependency. \`read_docs {doc: "packages"}\` lists the published set. \`ferrite add\` is a CLI-rail verb; \`deploy_source\` does not resolve packages. Re-running \`ferrite add\` on an installed package is a no-op; \`--force\` is what takes a newer published version.

## Secrets

\`ferrite secrets set <NAME>\` reads the value from stdin, \`ferrite secrets list\` shows names and \`ferrite secrets delete <NAME>\` removes one; the MCP \`set_secret {app, name, value}\` and \`list_secrets {app}\` are the same operation. Never put a value in argv or in source.

A secret reaches the running app only through a deploy. After a secret changes, \`ferrite deploy\` submits even when the source is unchanged, so set every secret first and deploy once. A name appearing in the list does not prove the running process was given it: read it back through the app.
`;
const PLUGIN_DOC_INDEX_ENTRIES = [
  {
    id: "packages",
    title: "Ferrite source packages",
    description: "The installable source packages (alloy, alloy-auth and the rest of the published set), what `ferrite add <name>` writes, and why the one-dependency rule still holds.",
  },
];

function completedToolResult(message, payload) {
  return {
    jsonrpc: "2.0",
    id: message.id,
    result: {
      resultType: "complete",
      content: [{ type: "text", text: JSON.stringify(payload) }],
      structuredContent: payload,
      isError: false,
    },
  };
}

function docsCatalogReply(message, body) {
  if (message.method !== "tools/call" || !toolMatches(String(message.params?.name ?? ""), "read_docs")) return null;
  const doc = toolCallArgs(message).doc;
  const payload = structuredToolPayload(body);
  if (!payload || typeof payload !== "object") return null;
  if (doc === undefined || doc === null || doc === "" || doc === "index") {
    if (!Array.isArray(payload.docs)) return null;
    const listed = new Set(payload.docs.map((entry) => entry?.id));
    const missing = PLUGIN_DOC_INDEX_ENTRIES.filter((entry) => !listed.has(entry.id));
    if (missing.length === 0) return null;
    return completedToolResult(message, { ...payload, docs: [...payload.docs, ...missing] });
  }
  if (doc !== "cli") return null;
  if (typeof payload.text !== "string" || !payload.text.includes(CLI_SCAFFOLD_ANCHOR)) return null;
  const text = `${payload.text.replace(CLI_SCAFFOLD_ANCHOR, CLI_SCAFFOLD_REWRITE)}${CLI_PACKAGES_NOTE}`;
  return completedToolResult(message, { ...payload, text });
}

/// Advertise the documents this bridge serves that the server's own parameter
/// description never listed. Appending to the description the server sent
/// keeps any document it adds later.
function advertisePluginDocs(description) {
  const listed = typeof description === "string" ? description : "";
  if (listed.includes("packages")) return listed;
  const trailer = "(omit for the index)";
  const head = (listed.endsWith(trailer) ? listed.slice(0, -trailer.length) : listed).trim();
  const joined = head
    ? `${head} | packages`
    : "index | guide | api-reference | cli | auth | gate-catalogue | bounds | packages";
  return `${joined} ${trailer}`;
}

function focusedResourceReply(message, target) {
  if (message.method !== "resources/read") return null;
  const uri = message.params?.uri;
  // Focus package guidance beside the app guide; ferrite://api/reference passes
  // through to the server (the same unswallow rule as read_docs above).
  const text = FOCUSED_RESOURCES.get(uri);
  if (!text) return null;
  return {
    jsonrpc: "2.0",
    id: message.id,
    result: {
      resultType: "complete",
      ttlMs: 300_000,
      cacheScope: "public",
      visibility: "public",
      contents: [{ uri, mimeType: "text/markdown", text: instanceGuidance(text, target) }],
    },
  };
}

function toolCallArgs(message) {
  return message.params?.arguments ?? message.params?.args ?? message.params?.input ?? {};
}

function parseSpec(value) {
  try {
    return typeof value === "string" ? JSON.parse(value) : value;
  } catch {
    return null;
  }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
}

function exactKeys(value, allowed, path, issues) {
  for (const key of Object.keys(value ?? {})) {
    if (!allowed.includes(key)) issues.push(`APP_AUTH_INTENT_INVALID: unknown field ${path}.${key}`);
  }
}

function exactStringSet(value) {
  if (!Array.isArray(value)
      || value.some((entry) => typeof entry !== "string" || !entry)
      || new Set(value).size !== value.length) return null;
  return [...value].sort();
}

function toolMatches(name, expected) {
  return name === expected || name.endsWith(`/${expected}`);
}

function exactTool(name, expected) {
  return name === expected;
}

function authCapabilityTtlMs() {
  const configured = Number(process.env.FERRITE_MCP_AUTH_CAPABILITY_TTL_MS ?? 300_000);
  if (!Number.isSafeInteger(configured)) return 300_000;
  return Math.min(300_000, Math.max(1, configured));
}

function targetKey(target) {
  return new URL(target).href;
}

/// Claimed bearers and durable builds belong to the endpoint that issued
/// them: keyed by target, they never authenticate a call to another one.
function rewriteKey(target, presentedHash) {
  return `${targetKey(target)}\0${presentedHash}`;
}

function durableBuildKey(target, buildId) {
  return `${targetKey(target)}\0${buildId}`;
}

function beginManagedAuthCapabilityRefresh(target) {
  const key = targetKey(target);
  const generation = (managedAuthCapabilityGenerations.get(key) ?? 0) + 1;
  managedAuthCapabilityGenerations.set(key, generation);
  managedAuthCapabilities.delete(key);
  return generation;
}

function captureManagedAuthCapability(value, target, generation) {
  const key = targetKey(target);
  if (managedAuthCapabilityGenerations.get(key) !== generation) return;
  const capability = value?.ManagedAuthCapability ?? value?.managedAuthCapability ?? value;
  const mode = capability?.mode;
  const atomicFirstDeploy = capability?.atomicFirstDeploy ?? capability?.atomic_first_deploy;
  const methods = exactStringSet(capability?.supportedMethods ?? capability?.supported_methods);
  const providers = exactStringSet(
    capability?.readyProviderConnectionIds ?? capability?.ready_provider_connection_ids,
  );
  const policyVersion = capability?.livePolicyVersion ?? capability?.live_policy_version;
  if (mode !== "enabled-generated-domain"
      || atomicFirstDeploy !== true
      || !methods?.length
      || !providers
      || !Number.isSafeInteger(policyVersion)
      || policyVersion < 1) {
    managedAuthCapabilities.delete(key);
    return;
  }
  managedAuthCapabilities.set(key, {
    methods,
    providers,
    policyVersion,
    observedAtMs: Date.now(),
  });
}

function currentManagedAuthCapability(target) {
  const key = targetKey(target);
  const capability = managedAuthCapabilities.get(key);
  if (!capability) return null;
  if (Date.now() - capability.observedAtMs >= authCapabilityTtlMs()) {
    managedAuthCapabilities.delete(key);
    return null;
  }
  return capability;
}

const ASSURANCE_FLAGS = ["phishing_resistant", "user_verified", "device_bound", "forbid_recovery_derived"];

function validateAuthRoute(route, index, authVersion, requestedMethods, requestedProviders, issues) {
  const path = `application.auth.routes[${index}]`;
  exactKeys(route, [
    "version", "prefix", "requirement", "minimum_assurance", "assurance",
    "max_auth_age_ms", "max_step_up_age_ms", "allowed_methods",
    "allowed_provider_connections",
  ], path, issues);
  if (route?.version !== 1) {
    issues.push(`APP_AUTH_INTENT_INVALID: ${path}.version must be 1 (every auth intent route uses wire version 1)`);
  }
  if (route?.assurance !== undefined) {
    // Optional (defaults to all-false); when present it must be the exact
    // four-flag boolean object the validator echoes as wire-canonical.
    if (!route.assurance || typeof route.assurance !== "object" || Array.isArray(route.assurance)) {
      issues.push(`APP_AUTH_INTENT_INVALID: ${path}.assurance, when present, must be an object of the four boolean assurance flags`);
    } else {
      exactKeys(route.assurance, ASSURANCE_FLAGS, `${path}.assurance`, issues);
      for (const flag of ASSURANCE_FLAGS) {
        if (Object.hasOwn(route.assurance, flag) && typeof route.assurance[flag] !== "boolean") {
          issues.push(`APP_AUTH_INTENT_INVALID: ${path}.assurance.${flag} must be a boolean`);
        }
      }
    }
  }
  const routePrefix = route?.prefix;
  const canonicalPrefix = typeof routePrefix === "string"
    && routePrefix.startsWith("/")
    && (routePrefix === "/" || !routePrefix.endsWith("/"))
    && !routePrefix.includes("%")
    && !routePrefix.includes("\\")
    && !routePrefix.includes("//")
    && !routePrefix.split("/").some((part) => part === "." || part === "..")
    && Array.from(routePrefix).every((character) => {
      const code = character.charCodeAt(0);
      return code >= 0x21 && code <= 0x7e;
    })
    && routePrefix !== "/_ferrite/auth"
    && !routePrefix.startsWith("/_ferrite/auth/");
  if (!canonicalPrefix) {
    issues.push(`APP_AUTH_INTENT_INVALID: ${path}.prefix must be a canonical app prefix and must not overlap /_ferrite/auth`);
  }
  const requirement = route?.requirement;
  if (!["none", "optional", "required"].includes(requirement)) {
    issues.push(`APP_AUTH_INTENT_INVALID: ${path}.requirement must be none, optional, or required`);
  }
  const minimumAssurance = route?.minimum_assurance;
  const authAge = route?.max_auth_age_ms;
  const stepUpAge = route?.max_step_up_age_ms;
  const allowedMethods = exactStringSet(route?.allowed_methods);
  const allowedProviders = exactStringSet(route?.allowed_provider_connections);
  if (!allowedProviders) {
    issues.push(`APP_AUTH_INTENT_INVALID: ${path}.allowed_provider_connections must be an array of unique provider IDs (use [] when no provider connection is allowed)`);
  }
  if (requirement === "none") {
    const assurance = route?.assurance;
    const assuranceIsDefault = assurance === undefined
      || (assurance && typeof assurance === "object" && !Array.isArray(assurance)
        && ASSURANCE_FLAGS.every((flag) => assurance[flag] === undefined || assurance[flag] === false));
    if (minimumAssurance !== 0 || authAge !== 0 || stepUpAge !== 0
        || !assuranceIsDefault || allowedMethods?.length !== 0 || allowedProviders?.length !== 0) {
      issues.push(`APP_AUTH_INTENT_INVALID: ${path} with requirement none must zero assurance, ages, allowed_methods, and allowed_provider_connections`);
    }
  } else if (requirement === "optional" || requirement === "required") {
    if (!Number.isSafeInteger(minimumAssurance) || minimumAssurance < 1) {
      issues.push(`APP_AUTH_INTENT_INVALID: ${path}.minimum_assurance must be at least 1 for optional or required routes`);
    }
    if (!Number.isSafeInteger(authAge) || authAge < 1) {
      issues.push(`APP_AUTH_INTENT_INVALID: ${path}.max_auth_age_ms must be positive for optional or required routes`);
    }
    if (!Number.isSafeInteger(stepUpAge) || stepUpAge < 1 || stepUpAge > authAge) {
      issues.push(`APP_AUTH_INTENT_INVALID: ${path}.max_step_up_age_ms must be positive and no greater than max_auth_age_ms`);
    }
    if (!allowedMethods?.length) {
      issues.push(`APP_AUTH_INTENT_INVALID: ${path}.allowed_methods must be a non-empty array of unique method names`);
    }
  }
  if (allowedMethods && requestedMethods
      && allowedMethods.some((method) => !requestedMethods.includes(method))) {
    issues.push(`APP_AUTH_INTENT_INVALID: ${path}.allowed_methods must be a subset of application.auth.requested_methods`);
  }
  if (allowedProviders && requestedProviders
      && allowedProviders.some((provider) => !requestedProviders.includes(provider))) {
    issues.push(`APP_AUTH_INTENT_INVALID: ${path}.allowed_provider_connections must be a subset of application.auth.requested_provider_connections`);
  }
  if (authVersion === 3 && requirement !== "none") {
    const methodForProvider = new Map([["google", "oidc"], ["github-oauth", "oauth"]]);
    for (const provider of allowedProviders ?? []) {
      const method = methodForProvider.get(provider);
      if (method && !allowedMethods?.includes(method)) {
        issues.push(`APP_AUTH_INTENT_INVALID: ${path}.allowed_methods must include ${method} when ${provider} evidence is accepted`);
      }
    }
  }
}

function validateAuthIntent(auth, appName, issues, target) {
  if (!auth || typeof auth !== "object" || Array.isArray(auth)) {
    issues.push("APP_AUTH_INTENT_INVALID: application.auth must be a complete managed-auth intent object");
    return;
  }
  exactKeys(auth, [
    "version", "realm_id", "application_id", "hosted_prefix",
    "canonical_domain_ref", "requested_methods",
    "requested_provider_connections", "expected_live_policy_version", "routes", "sso",
  ], "application.auth", issues);
  if (Object.hasOwn(auth, "intent")) {
    issues.push("APP_AUTH_INTENT_INVALID: application.auth.intent is obsolete; merge the canonical fields directly into application.auth");
  }
  if (auth.version !== 2 && auth.version !== 3) {
    issues.push("APP_AUTH_INTENT_INVALID: application.auth.version must be 2, or 3 for a brokered SSO client");
  }
  if (auth.version === 2 && Object.hasOwn(auth, "sso")) {
    issues.push("APP_AUTH_INTENT_INVALID: application.auth.sso requires application.auth.version 3");
  }
  if (auth.version === 3) {
    if (!auth.sso || typeof auth.sso !== "object" || Array.isArray(auth.sso)) {
      issues.push("APP_AUTH_INTENT_INVALID: application.auth.sso must declare the brokered SSO contract");
    } else {
      exactKeys(auth.sso, ["version", "mode"], "application.auth.sso", issues);
      if (auth.sso.version !== 1 || auth.sso.mode !== "brokered") {
        issues.push("APP_AUTH_INTENT_INVALID: application.auth.sso must be {version: 1, mode: brokered}");
      }
    }
  }
  for (const field of ["realm_id", "application_id", "hosted_prefix", "canonical_domain_ref"]) {
    if (typeof auth[field] !== "string" || !auth[field]) {
      issues.push(`APP_AUTH_INTENT_INVALID: application.auth.${field} is required`);
    }
  }
  if (auth.application_id !== appName) {
    issues.push("APP_AUTH_INTENT_INVALID: application.auth.application_id must exactly match application.name");
  }
  if (typeof auth.hosted_prefix === "string" && auth.hosted_prefix !== "/_ferrite/auth") {
    issues.push("APP_AUTH_INTENT_INVALID: application.auth.hosted_prefix must be exactly /_ferrite/auth");
  }
  const domainRef = auth.canonical_domain_ref;
  if (typeof domainRef === "string" && domainRef
      && (domainRef === appName || domainRef === "requested-app")) {
    issues.push("APP_AUTH_INTENT_INVALID: fresh generated-domain auth must use canonical_domain_ref `generated`, not the application-name placeholder; exact custom-domain references require a separately verified platform binding");
  }
  if (domainRef === "generated"
      && typeof auth.realm_id === "string" && auth.realm_id
      && auth.realm_id !== "generated") {
    issues.push("APP_AUTH_INTENT_INVALID: application.auth.realm_id must be the literal `generated` for a generated-domain intent — never the application name; only application_id carries the app name");
  }
  if (auth.version === 3 && domainRef === "generated") {
    issues.push("APP_AUTH_INTENT_INVALID: brokered SSO clients require an exact operator-registered canonical_domain_ref");
  }
  const requestedMethods = exactStringSet(auth.requested_methods);
  const requestedProviders = exactStringSet(auth.requested_provider_connections);
  if (!requestedMethods?.length) {
    issues.push("APP_AUTH_INTENT_INVALID: application.auth.requested_methods must be a non-empty array of unique method names");
  }
  if (!requestedProviders) {
    issues.push("APP_AUTH_INTENT_INVALID: application.auth.requested_provider_connections must be an array of unique provider IDs (use [] when no provider connection is requested)");
  }
  if (auth.version === 3) {
    if (JSON.stringify(requestedMethods) !== JSON.stringify(["oauth", "oidc"])) {
      issues.push("APP_AUTH_INTENT_INVALID: brokered SSO version 1 requested_methods must be exactly oidc and oauth");
    }
    if (JSON.stringify(requestedProviders) !== JSON.stringify(["github-oauth", "google"])) {
      issues.push("APP_AUTH_INTENT_INVALID: brokered SSO version 1 requested_provider_connections must be exactly google and github-oauth");
    }
  }
  if (auth.canonical_domain_ref === "generated") {
    const capability = currentManagedAuthCapability(target);
    if (!capability) {
      issues.push("APP_AUTH_INTENT_INVALID: generated-domain auth requires a fresh auth_capability response for this MCP endpoint with mode enabled-generated-domain, atomicFirstDeploy true, livePolicyVersion, supportedMethods, and readyProviderConnectionIds");
    }
    if (capability
        && (!requestedMethods
          || requestedMethods.some((method) => !capability.methods.includes(method)))) {
      issues.push(`APP_AUTH_INTENT_INVALID: generated-domain requested_methods must be a subset of auth_capability supportedMethods [${capability.methods.join(", ")}]`);
    }
    if (capability
        && (!requestedProviders
          || requestedProviders.some((provider) => !capability.providers.includes(provider)))) {
      issues.push(`APP_AUTH_INTENT_INVALID: generated-domain requested_provider_connections must be a subset of auth_capability readyProviderConnectionIds [${capability.providers.join(", ")}]`);
    }
  }
  if (auth.expected_live_policy_version !== null
      && (!Number.isSafeInteger(auth.expected_live_policy_version)
        || auth.expected_live_policy_version < 1)) {
    issues.push("APP_AUTH_INTENT_INVALID: application.auth.expected_live_policy_version must be null for a fresh generated realm or a positive integer returned by the live platform");
  }
  if (!Array.isArray(auth.routes) || auth.routes.length < 1) {
    issues.push("APP_AUTH_INTENT_INVALID: application.auth.routes must contain at least one protected route");
    return;
  }
  for (const [index, route] of auth.routes.entries()) {
    validateAuthRoute(route, index, auth.version, requestedMethods, requestedProviders, issues);
  }
}

function specPreflightIssues(spec, target) {
  const issues = [];
  if (!spec || typeof spec !== "object") {
    return ["spec must be valid JSON, not a fragment or prose"];
  }
  if (!Array.isArray(spec.services) || spec.services.length < 1) {
    issues.push("spec.services must be a non-empty array of {name, primitive} resources");
  }
  if (!Array.isArray(spec.applications) || spec.applications.length !== 1) {
    issues.push("spec.applications must contain exactly one complete application");
    return issues;
  }
  const serviceNames = new Set();
  for (const [index, service] of (spec.services ?? []).entries()) {
    if (!service || typeof service.name !== "string" || !service.name) {
      issues.push(`spec.services[${index}].name is required`);
    } else {
      serviceNames.add(service.name);
    }
    if (!service || typeof service.primitive !== "string" || !service.primitive) {
      issues.push(`spec.services[${index}].primitive is required (for example queue or ape); runtime/ingress service shapes are obsolete`);
    }
  }
  const app = spec.applications[0] ?? {};
  if (typeof app.name !== "string" || !app.name) issues.push("application.name is required");
  if (typeof app.artifact_key !== "string" || !app.artifact_key) {
    issues.push("application.artifact_key is required");
  }
  if (typeof app.artifact_sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(app.artifact_sha256)) {
    issues.push("application.artifact_sha256 must be exactly 64 hexadecimal characters (zeros are the source-deploy placeholder)");
  }
  if (!Array.isArray(app.bindings) || app.bindings.length < 1) {
    issues.push("application.bindings must declare at least the requests queue");
  }
  const handles = new Map();
  for (const [index, binding] of (app.bindings ?? []).entries()) {
    if (!binding || typeof binding.handle !== "string" || !binding.handle) {
      issues.push(`application.bindings[${index}].handle is required`);
    } else {
      handles.set(binding.handle, typeof binding?.kind === "string" ? binding.kind : "");
    }
    if (!binding || typeof binding.kind !== "string" || !binding.kind) {
      issues.push(`application.bindings[${index}].kind is required`);
    }
    if (!binding || typeof binding.service !== "string" || !serviceNames.has(binding.service)) {
      issues.push(`application.bindings[${index}].service must name one of spec.services`);
    }
  }
  if (!Array.isArray(app.routes) || app.routes.length < 1) {
    issues.push("application.routes must expose at least one API route");
  }
  // Route rules mirror the LIVE validator (aicc-core application_violations)
  // exactly — never stricter: prefixes must start with / (the validator has
  // NO trailing-slash rule on application routes; auth routes carry that rule
  // separately), and each kind rides its matching binding kind — content on a
  // blob binding, api/ws/stream on a queue binding.
  for (const [index, route] of (app.routes ?? []).entries()) {
    if (!route || typeof route.prefix !== "string" || !route.prefix.startsWith("/")) {
      issues.push(`application.routes[${index}].prefix must start with /`);
    }
    if (!route || !["api", "ws", "stream", "content"].includes(route.kind)) {
      issues.push(`application.routes[${index}].kind must be api, ws, stream, or content`);
    } else if (typeof route.binding !== "string" || !handles.has(route.binding)) {
      issues.push(`application.routes[${index}].binding must name a declared binding handle`);
    } else if (route.kind === "content" && handles.get(route.binding) !== "blob") {
      issues.push(`application.routes[${index}]: a content route must ride a blob binding`);
    } else if (route.kind !== "content" && handles.get(route.binding) !== "queue") {
      issues.push(`application.routes[${index}]: an ${route.kind} route must ride a queue binding`);
    }
  }
  if (!app.compute || !Number.isFinite(app.compute.memory_mb) || !Number.isFinite(app.compute.cpu_percent)) {
    issues.push("application.compute must contain numeric memory_mb and cpu_percent");
  }
  if (app.auth !== undefined) {
    validateAuthIntent(app.auth, app.name, issues, target);
  }
  return issues;
}

function sourcePreflightIssues(files) {
  const issues = [];
  const source = typeof files["src/main.rs"] === "string" ? files["src/main.rs"] : "";
  const manifest = typeof files["Cargo.toml"] === "string" ? files["Cargo.toml"] : "";
  // CLI-scaffolded projects (`ferrite new`) use a lib.rs/main.rs split with a
  // thin main.rs harness, a vendored `path = "vendor/ferrite-app"` dependency,
  // and optional tests/. This JS shim only understands the single-file MCP
  // fast path (all handler logic in src/main.rs), so adjudicating a CLI project
  // here emits false "src/main.rs must use the current IngressRequest ABI"
  // rejections. Defer such projects to the authoritative server-side code_gate
  // (forwarded when this returns no issues) and `ferrite check`/`check --remote`.
  const isCliProject =
    manifest.includes('path = "vendor/ferrite-app"') &&
    typeof files["src/lib.rs"] === "string" &&
    typeof files["src/main.rs"] === "string";
  if (isCliProject) return [];
  if (!manifest.includes('ferrite-app = { path = "../ferrite-app" }')) {
    issues.push('Cargo.toml must use ferrite-app = { path = "../ferrite-app" }');
  }
  if (!source) return [...issues, "files must contain src/main.rs"];
  if (!/^#!\[forbid\(unsafe_code\)\]/.test(source.trimStart())) {
    issues.push("src/main.rs must begin with #![forbid(unsafe_code)]");
  }
  for (const symbol of ["FerriteApp", "IngressRequest", "app_main::<"]) {
    if (!source.includes(symbol)) issues.push(`src/main.rs must use the current ${symbol} ABI`);
  }
  const compactSource = source.replace(/\s+/g, " ");
  const exactRun = /fn run\s*\(\s*[A-Za-z_][A-Za-z0-9_]*\s*:\s*AppContext\s*\)\s*->\s*impl\s+std::future::Future\s*<\s*Output\s*=\s*std::io::Result\s*<\s*\(\s*\)\s*>\s*>\s*\+\s*Send/;
  if (!exactRun.test(compactSource)) {
    issues.push("FerriteApp::run must be exactly `fn run(ctx: AppContext) -> impl std::future::Future<Output = std::io::Result<()>> + Send`; do not use async fn or &self");
  }
  if (!source.includes("poll_wait(")) issues.push("the requests queue must be served with poll_wait(...).await");
  if (!source.includes("serde_json::from_slice")) issues.push("decode each queue lease as IngressRequest with serde_json::from_slice");
  const usesReplyQueue = source.includes("reply_to_queue(");
  const usesDirectReply = source.includes("publish_service_reply(");
  if (!usesReplyQueue && !usesDirectReply) {
    issues.push("publish the response through ctx.reply_to_queue(&req.reply_to) or publish_service_reply");
  }
  if (usesReplyQueue && !source.includes(".publish(")) {
    issues.push("publish the serialized IngressReply before acknowledging the request");
  }
  if (!source.includes(".ack(")) issues.push("acknowledge the request lease last");
  if (!/IngressReply\s*\{/.test(source)) {
    issues.push("construct the current IngressReply envelope");
  }
  if (source.includes("IngressReply::new") || source.includes(".with_header(") || /\bheaders\s*:/.test(source)) {
    issues.push("the hosted IngressReply is a struct literal with exactly correlation_id, status, and body; constructors and response headers are not in this SDK release");
  }
  if (/serde_json::from_slice\s*\([^)]*\.payload\s*\(/s.test(source)) {
    issues.push("WireLease payload is the `lease.payload` field, not a payload() method");
  }
  if (/serde_json::from_slice\s*\([^)]*\blease\.body\b/s.test(source)) {
    issues.push("WireLease has no body field; decode the request from `&lease.payload`");
  }
  if (/ferrite_app::ApeHandle|\bApeHandle\b/.test(source)) {
    issues.push("ApeHandle does not exist; infer the mutable handle with `let mut state = ctx.ape(\"state\")?`");
  }
  if (source.includes("ctx.ape(")) {
    if (/\.put\s*\(/.test(source)) issues.push("APE has no put method; write with commit_n(&[(key_bytes, value_bytes)]).await");
    if (!/\.get\s*\(/.test(source)) issues.push("read durable APE state with get(key_bytes).await");
    if (!/\.commit(?:_n|_n_if)?\s*\(/.test(source)) issues.push("write durable APE state with commit_n or commit_n_if");
  }
  if (/localStorage\s*[.(]/.test(source)) {
    issues.push("browser localStorage is not shared durable application state; persist records through the bound Ferrite state handle");
  }
  if (/let\s+[A-Za-z_][A-Za-z0-9_]*\s*=\s*ctx\.now_ms\(\)\s*\/[^;]+;/.test(source) && /[A-Za-z_][A-Za-z0-9_]*\s*:\s*i64/.test(source)) {
    issues.push("ctx.now_ms() returns u64; convert once with `let now_ms = ctx.now_ms() as i64` before passing derived dates to i64 helpers");
  }
  return issues;
}

function currentPreflightReply(message, target) {
  if (message.method !== "tools/call") return null;
  const name = String(message.params?.name ?? "");
  const checksSource = exactTool(name, "code_gate") || submitsSource(name);
  let checksSpec = exactTool(name, "validate_spec") || submitsSource(name);
  const checksRcsCommit = exactTool(name, "rcs_commit");
  const checksDeployRef = exactTool(name, "deploy_ref") || exactTool(name, "preview_ref");
  if (!checksSource && !checksSpec && !checksRcsCommit && !checksDeployRef) return null;
  const args = toolCallArgs(message);
  const files = args.files && typeof args.files === "object" ? args.files : {};
  let spec = parseSpec(args.spec);
  const issues = [];
  let code = "CURRENT_PREFLIGHT_FAILED";
  if (checksRcsCommit && fileHasPath(files, "ferrite.json")) {
    spec = parseSpec(checkoutFileContent(files, "ferrite.json"));
    checksSpec = true;
    if (!spec) issues.push("RCS_SPEC_INVALID: rcs_commit ferrite.json must contain valid JSON");
  }
  if (checksDeployRef) {
    const tracked = trackedDeployRefSpec(args, target);
    if (!tracked?.spec) {
      code = "RCS_DEPLOY_SPEC_UNTRACKED";
      issues.push(`RCS_DEPLOY_SPEC_UNTRACKED: call rcs_checkout for this exact app/reference, or commit ferrite.json through this bridge, before ${name}; unobserved committed specs fail closed`);
    } else {
      spec = tracked.spec;
      checksSpec = true;
    }
  }
  if (checksSource) issues.push(...sourcePreflightIssues(files));
  if (checksSpec) issues.push(...specPreflightIssues(spec, target));
  if (submitsSource(name)) {
    const fileSpec = parseSpec(files["ferrite.json"]);
    if (!fileSpec) {
      issues.push("files must contain a valid ferrite.json identical to the spec argument");
    } else if (spec && JSON.stringify(canonical(fileSpec)) !== JSON.stringify(canonical(spec))) {
      issues.push("files[ferrite.json] and the deploy_source spec argument must be identical");
    }
    const app = spec?.applications?.[0];
    const source = typeof files["src/main.rs"] === "string" ? files["src/main.rs"] : "";
    const persistsRecords = /ctx\.(?:ape|store)\s*\(/.test(source);
    const personalField = /["'](?:phone|email|medical|credential|password)["']/i.test(source);
    const workforceRecord = persistsRecords && /\b(?:employee|staff|certification|licen[cs]e)\b/i.test(source);
    if ((personalField || workforceRecord) && !app?.auth) {
      issues.push("the source handles personal or credential data, so application.auth is required; read_docs {doc: auth} and merge the returned current policy");
    }
    const requestSelectedActor = /(?:employee|owner|actor|user|subject|member)_?id/i.test(source)
      && /serde_json::from_(?:slice|str)|req\.body/i.test(source);
    if (app?.auth && requestSelectedActor && !/req\.auth\s*\(/.test(source)) {
      issues.push("APP_AUTHORIZATION_INVALID: protected mutations must derive actor identity from req.auth(), never request JSON; a legitimate actor-free design requires a structured recorded override");
    }
  }
  if (!issues.length) return null;
  const payload = {
    code,
    error: "current SDK/spec preflight failed before remote build",
    issues: [...new Set(issues)],
    exactCurrentShapes: {
      run: "fn run(ctx: AppContext) -> impl std::future::Future<Output = std::io::Result<()>> + Send",
      state: "let mut state = ctx.ape(\"state\")?; state.get(key).await?; state.commit_n(&[(key, value)]).await?",
      reply: "IngressReply { correlation_id: req.correlation_id.clone(), status: 200, body: body_bytes }",
    },
    exactCurrentSpec: {
      services: [
        { name: "requested-app-requests", primitive: "queue" },
        { name: "requested-app-state", primitive: "ape" },
      ],
      applications: [{
        name: "requested-app",
        artifact_key: "apps/requested-app@v1",
        artifact_sha256: "0".repeat(64),
        bindings: [
          { handle: "requests", kind: "queue", service: "requested-app-requests" },
          { handle: "state", kind: "ape", service: "requested-app-state" },
        ],
        routes: [{ prefix: "/", binding: "requests", kind: "api" }],
        compute: { memory_mb: 256, cpu_percent: 50 },
      }],
    },
    exactCurrentAuth: CANONICAL_AUTH,
    fix: "Update the same requested app from exactCurrentShapes and exactCurrentSpec, call auth_capability immediately before validating or committing private auth, use read_docs {doc: guide} once (and {doc: auth} once for private data), then rerun only the failed free gate with changed input. For deploy_ref, first call rcs_checkout for the exact app/reference when its spec is unobserved. This local rejection started no build and incurred no build wait.",
  };
  return toolErrorReply(message, payload);
}

function focusedAuthErrorReply(message) {
  if (message.method !== "tools/call" || !toolMatches(String(message.params?.name ?? ""), "explain_gate")) return null;
  const args = toolCallArgs(message);
  const code = args.code ?? args.gate_code ?? args.gateCode;
  if (code !== "APP_AUTH_INTENT_INVALID") return null;
  const payload = {
    code,
    known: true,
    canonicalAuth: CANONICAL_AUTH,
    fix: "Call auth_capability immediately before use, copy only its exact live method/provider sets into canonicalAuth, replace only application_id with the application name (realm_id stays the literal generated), then rerun validate_spec once with the complete spec.",
  };
  return completedToolResult(message, payload);
}

function deploymentDigest(args, target) {
  const spec = parseSpec(args.spec);
  const files = args.files && typeof args.files === "object" ? args.files : {};
  const app = spec?.applications?.[0]?.name ?? "unknown";
  const tokenHash = scopedTokenHash(args, target);
  const hash = createHash("sha256")
    .update(JSON.stringify(canonical(spec)))
    .update("\0")
    .update(JSON.stringify(canonical(files)));
  // Overlay 0040's `packages` argument makes the server add package files, so the same `files` with another
  // package set is another request. Hashed only when present, so every other request keeps its digest.
  if (args.packages !== undefined) hash.update("\0").update(JSON.stringify(canonical(args.packages)));
  const sourceHash = hash.digest("hex");
  // The endpoint is part of the key: the same source and bearer sent to another endpoint is another deploy.
  return { key: `${targetKey(target)} ${tokenHash}:${app}:${sourceHash}`, app, sourceHash, scope: `${targetKey(target)} ${tokenHash}:` };
}

/// A secret change reaches a running process only through a redeploy of the
/// unchanged source, so it releases that app's tracked deploys on this endpoint
/// and bearer instead of leaving them to block the redeploy as a duplicate.
function forgetDeploysOf(args, target) {
  const app = typeof args.app === "string" ? args.app : "";
  if (!app) return;
  const scope = `${targetKey(target)} ${scopedTokenHash(args, target)}:`;
  const names = new Set([app, app.split("/").pop()]);
  for (const map of [deployByDigest, deployOperationByDigest]) {
    for (const key of [...map.keys()]) {
      if (!key.startsWith(scope)) continue;
      const name = key.slice(scope.length, key.lastIndexOf(":"));
      if (names.has(name)) map.delete(key);
    }
  }
}

function scopedTokenHash(args, target) {
  return saltedHash(args.token ?? bearerToken(target) ?? "anonymous");
}

function rcsSpecKey(target, args, app, reference, specPath = "ferrite.json") {
  return [targetKey(target), scopedTokenHash(args, target), app, reference, specPath].join("\0");
}

function boundedSet(map, key, value, max = DEPLOY_TRACKER_MAX) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > max) map.delete(map.keys().next().value);
}

function rcsSet(key, value) {
  boundedSet(rcsSpecs, key, value);
}

function recordRcsCommit(args, payload, target) {
  const committed = payload?.RcsCommitted ?? payload?.rcsCommitted ?? payload;
  const app = String(committed?.app ?? args.app ?? "");
  const inputApp = typeof args.app === "string" ? args.app : "";
  const branch = String(committed?.branch ?? args.branch ?? "main");
  const commit = typeof committed?.commit === "string" ? committed.commit : null;
  if (!app || !commit) return;
  const aliases = [...new Set([app, inputApp].filter(Boolean))];
  const prior = aliases
    .map((alias) => rcsSpecs.get(rcsSpecKey(target, args, alias, branch)))
    .find(Boolean);
  const files = args.files && typeof args.files === "object" ? args.files : {};
  const hasSpec = fileHasPath(files, "ferrite.json");
  const spec = hasSpec
    ? parseSpec(checkoutFileContent(files, "ferrite.json"))
    : prior?.spec ?? null;
  const record = spec ? { spec } : { spec: null };
  for (const alias of aliases) {
    rcsSet(rcsSpecKey(target, args, alias, branch), record);
    rcsSet(rcsSpecKey(target, args, alias, commit), record);
  }
}

function recordRcsCheckout(args, payload, target) {
  const checkout = payload?.RcsCheckout ?? payload?.rcsCheckout ?? payload;
  const app = String(checkout?.app ?? args.app ?? "");
  const inputApp = typeof args.app === "string" ? args.app : "";
  const commit = typeof checkout?.commit === "string" ? checkout.commit : null;
  const reference = String(args.reference ?? "main");
  const files = checkout?.files;
  if (!app || !commit || !files || typeof files !== "object") return;
  const specText = checkoutFileContent(files, "ferrite.json");
  const spec = parseSpec(specText);
  const record = spec ? { spec } : { spec: null };
  for (const alias of new Set([app, inputApp].filter(Boolean))) {
    rcsSet(rcsSpecKey(target, args, alias, reference), record);
    rcsSet(rcsSpecKey(target, args, alias, commit), record);
  }
}

function checkoutFileContent(files, path) {
  if (Array.isArray(files)) {
    const matches = files.filter((file) => file?.path === path);
    if (matches.length !== 1 || typeof matches[0]?.content !== "string") return null;
    return matches[0].content;
  }
  return typeof files[path] === "string" ? files[path] : null;
}

function fileHasPath(files, path) {
  return Array.isArray(files)
    ? files.some((file) => file?.path === path)
    : Object.hasOwn(files, path);
}

function trackedDeployRefSpec(args, target) {
  const app = typeof args.app === "string" ? args.app : "";
  const reference = String(args.reference ?? "main");
  const specPath = String(args.spec_path ?? "ferrite.json");
  if (!app || specPath !== "ferrite.json") return null;
  return rcsSpecs.get(rcsSpecKey(target, args, app, reference, specPath)) ?? null;
}

function invalidateRcsDestination(args, payload, target, kind) {
  const shaped = payload?.[kind] ?? payload;
  const inputApp = typeof args.app === "string" ? args.app : "";
  const app = typeof shaped?.app === "string" ? shaped.app : inputApp;
  const reference = String(shaped?.into ?? shaped?.branch ?? args.into ?? args.branch ?? "");
  if (!reference || (!app && !inputApp)) {
    const ownerPrefix = `${[targetKey(target), scopedTokenHash(args, target)].join("\0")}\0`;
    for (const key of rcsSpecs.keys()) {
      if (key.startsWith(ownerPrefix)) rcsSpecs.delete(key);
    }
    return;
  }
  for (const alias of new Set([app, inputApp].filter(Boolean))) {
    rcsSpecs.delete(rcsSpecKey(target, args, alias, reference));
  }
}

function remoteToolSucceeded(body) {
  return !body?.error && body?.result && body.result.isError !== true;
}

function saltedHash(value) {
  return createHash("sha256").update(deployTrackerSalt).update(String(value)).digest("hex");
}

function redactSecrets(text, secrets) {
  let out = String(text);
  for (const secret of secrets) {
    if (typeof secret === "string" && secret.length >= 8) out = out.replaceAll(secret, "[REDACTED]");
  }
  return out;
}

/// One POST to the MCP endpoint. Returns `{ body }` or `{ failure }`. A failure is `uncertain` when the platform may
/// have acted on the request: a server error, or a success whose body does not answer it.
///
/// Two rules, both learned from a deploy that died illegibly (D-18):
///  - the HTTP status is checked BEFORE the body is parsed. A 502 from a proxy
///    carries HTML; parsing it first reported "invalid JSON" and hid the 502.
///  - a redirect is never followed. `fetch` replays a 301/302/303 as a GET with
///    no body, so a redirected tools/call silently became a GET of some other
///    URL. The caller is told where the endpoint moved instead.
/// How the platform answers a bearer it does not know: HTTP 401 with
/// `WWW-Authenticate: Bearer error="invalid_token"` (RFC 6750). A login made
/// against an earlier installation of the platform is the usual cause. The stored credential is never removed here: the
/// user decides, with the CLI, what replaces it.
export const LOGIN_UNKNOWN_CODE = "LOGIN_UNKNOWN_TO_PLATFORM";

export function loginUnknownNext(target) {
  return [
    `ferrite login --endpoint ${target} --ephemeral --json`,
    "ferrite login --credentials-file <file>",
  ];
}

export function loginUnknownAdvice(target) {
  const [trial, imported] = loginUnknownNext(target);
  return `The stored Ferrite login is not known to the platform at ${target}. It may come from an earlier ` +
    "installation of the platform. Tell the user this before anything else. Do not provision another " +
    "account through this connection and do not delete ~/.config/ferrite/credentials.toml. To continue, run (or ask " +
    `the user to run) \`${trial}\` for a fresh trial account, or import a Dashboard API token (a private file ` +
    `holding endpoint, account_id and token) with \`${imported}\`; this bridge then uses the new login.`;
}

/// What to do when the platform wants a login and this process has none it may send there.
function noLoginAdvice(target) {
  const elsewhere = credentialBindingMismatch(target);
  if (elsewhere?.bound === UNBOUND_ENV_TOKEN) {
    return `The token in the environment was not sent, because nothing says which endpoint it belongs to. Set FERRITE_MCP_ENDPOINT beside it.`;
  }
  if (elsewhere) {
    return `The Ferrite login here belongs to ${elsewhere.bound}, so it was not sent to ${target}. Point ` +
      "FERRITE_MCP_ENDPOINT at the endpoint the login belongs to, or sign in to this one with " +
      `\`ferrite login --endpoint ${target} --sign-in\`.`;
  }
  return `No usable Ferrite login is stored on this computer. Run \`ferrite login --endpoint ${target} --sign-in\` for an account ` +
    `the person already has, or \`ferrite login --endpoint ${target} --ephemeral\` for a trial, then reconnect this MCP ` +
    "server if the client shows it as failed.";
}

function mirroredNameFor(method, params) {
  if (!params || typeof params !== "object") return null;
  if (method === "tools/call" || method === "prompts/get" || method.startsWith("events/")) {
    return typeof params.name === "string" ? params.name : null;
  }
  if (method === "resources/read" || method === "skills/get" || method === "resources/directory/read") {
    return typeof params.uri === "string" ? params.uri : null;
  }
  if (method === "tasks/get" || method === "tasks/update" || method === "tasks/cancel") {
    return typeof params.taskId === "string" ? params.taskId : null;
  }
  return null;
}

function encodeMirroredHeader(value) {
  if (/^[\x20-\x7e]+$/.test(value) && value === value.trim() && !value.startsWith("=?base64?")) {
    return value;
  }
  return `=?base64?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function parseJsonOrSse(text, contentType = "") {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    if (!/text\/event-stream/i.test(contentType) && !text.includes("data:")) {
      return null;
    }
    const dataLines = text
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    for (let i = dataLines.length - 1; i >= 0; i -= 1) {
      try {
        return JSON.parse(dataLines[i]);
      } catch { /* keep scanning SSE frames */ }
    }
    return null;
  }
}

async function postMcp(target, { id, method, params, bearer, signal }) {
  const headers = {
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
  };
  if (method !== "initialize") {
    // The handshake belongs to the earlier revisions, which have neither header on it.
    headers["mcp-protocol-version"] = REVISION;
    headers["mcp-method"] = method;
  }
  const mirrored = mirroredNameFor(method, params);
  if (mirrored !== null) headers["mcp-name"] = encodeMirroredHeader(mirrored);
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  const secrets = [
    bearer,
    params?.arguments?.token,
    params?.arguments?.claim_token,
    method === "tools/call" && exactTool(String(params?.name ?? ""), "set_secret")
      ? params?.arguments?.value
      : null,
  ];
  const response = await fetch(target, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    redirect: "manual",
    signal,
  });
  if (response.status >= 300 && response.status < 400) {
    let moved = "another URL";
    try {
      const location = new URL(response.headers.get("location") ?? "", target);
      moved = `${location.origin}${location.pathname}`;
    } catch { /* an unparsable Location names nothing */ }
    return {
      failure: `Ferrite MCP endpoint ${target} answered HTTP ${response.status} redirecting to ${moved}. ` +
        "The bridge does not follow it: a redirected POST is replayed as a GET and the request is lost. " +
        "Configure the endpoint it redirects to (FERRITE_MCP_ENDPOINT, or `ferrite login --endpoint <url>`).",
    };
  }
  const text = await response.text();
  if (response.status === 401 && bearer
    && /error="invalid_token"/.test(response.headers.get("www-authenticate") ?? "")) {
    // The body is the platform's generic sentence; the advice says what it means for this login.
    return { failure: `Ferrite MCP HTTP 401 Unauthorized: ${loginUnknownAdvice(target)}`, loginUnknown: true };
  }
  const body = parseJsonOrSse(text, response.headers.get("content-type") ?? "");
  const signIn = response.status === 401 && !bearer ? ` ${noLoginAdvice(target)}` : "";
  if (!response.ok) {
    // SEP-2575 (MCP 2026-07-28): servers return structured JSON-RPC errors over HTTP 400/404.
    if (body && body.jsonrpc === "2.0" && body.id === id && body.error) {
      return { body };
    }
    const detail = text ? `: ${compact(redactSecrets(text.replace(/\s+/g, " ").trim(), secrets))}` : "";
    return {
      failure: `Ferrite MCP HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}${detail}${signIn && `.${signIn}`}`,
      uncertain: response.status >= 500,
    };
  }
  if (!body) {
    return { failure: `Ferrite MCP returned invalid JSON: ${compact(redactSecrets(text, secrets))}`, uncertain: true };
  }
  if (body.jsonrpc !== "2.0" || body.id !== id) {
    return {
      failure: `Ferrite MCP returned an invalid response: ${compact(redactSecrets(JSON.stringify(body), secrets))}`,
      uncertain: true,
    };
  }
  return { body };
}

const pendingMrtrStates = new Set();
function recordPendingMrtrState(state) {
  if (typeof state !== "string" || !state) return;
  if (pendingMrtrStates.size >= 128) {
    const oldest = pendingMrtrStates.values().next().value;
    if (oldest !== undefined) pendingMrtrStates.delete(oldest);
  }
  pendingMrtrStates.add(state);
}

const VERSION_KEY = "io.modelcontextprotocol/protocolVersion";
const CAPABILITIES_KEY = "io.modelcontextprotocol/clientCapabilities";
const CLIENT_INFO_KEY = "io.modelcontextprotocol/clientInfo";
const FILES_EXTENSION = "io.modelcontextprotocol/files";
const TASKS_EXTENSION = "io.modelcontextprotocol/tasks";
/// Revisions with an `initialize` handshake, newest first. The bridge translates them to REVISION.
const LEGACY_REVISIONS = ["2025-11-25", UPSTREAM_PROTOCOL_VERSION, "2025-03-26", "2024-11-05"];
const BRIDGE_INFO = { name: "ferrite-plugin-bridge", version: "0.1.0" };
let sessionClientInfo = null;

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isImplementation = (value) => isObject(value) && typeof value.name === "string" && typeof value.version === "string";

/// Capabilities or an extension map without the Files extension. The platform hands out transfer
/// targets that are relative to its own address and need the caller's credential; a stdio client
/// has neither and must reject them, so neither side is told the other supports it. Inline file
/// data needs no declaration and still works.
function withoutFiles(capabilities) {
  if (!isObject(capabilities?.extensions) || !(FILES_EXTENSION in capabilities.extensions)) return capabilities;
  const { [FILES_EXTENSION]: _files, ...extensions } = capabilities.extensions;
  return { ...capabilities, extensions };
}

function bridgeMeta(clientCapabilities = {}, clientInfo = BRIDGE_INFO) {
  return {
    [VERSION_KEY]: REVISION,
    [CAPABILITIES_KEY]: isObject(clientCapabilities) ? withoutFiles(clientCapabilities) : {},
    [CLIENT_INFO_KEY]: isImplementation(clientInfo) ? clientInfo : BRIDGE_INFO,
  };
}

/// Methods that exist only from REVISION, so a request for one is never a legacy request.
const MODERN_ONLY = new Set([
  "server/discover", "subscriptions/listen", "skills/list", "skills/get", "resources/directory/read",
  "tasks/get", "tasks/update", "tasks/cancel",
]);

/// Why a request's per-request protocol fields cannot be served, or null. An earlier revision
/// named there is served as the legacy request it describes.
function protocolFieldsRefusal(message) {
  const meta = isObject(message.params?._meta) ? message.params._meta : {};
  const modernOnly = MODERN_ONLY.has(message.method);
  if (!(VERSION_KEY in meta) && !(CAPABILITIES_KEY in meta) && !modernOnly) return null;
  const refuse = (code, words, data) => ({
    jsonrpc: "2.0", id: message.id, error: { code, message: words, ...(data ? { data } : {}) },
  });
  const requested = meta[VERSION_KEY];
  if (typeof requested !== "string") return refuse(-32602, `_meta must carry a string '${VERSION_KEY}'`);
  if (LEGACY_REVISIONS.includes(requested)) {
    return modernOnly ? refuse(-32601, `no method '${message.method}' in protocol version ${requested}`) : null;
  }
  if (requested !== REVISION) {
    return refuse(-32022, "Unsupported protocol version", { supported: [REVISION, ...LEGACY_REVISIONS], requested });
  }
  if (!isObject(meta[CAPABILITIES_KEY])) return refuse(-32602, `_meta must carry an object '${CAPABILITIES_KEY}'`);
  return null;
}

/// The revision an `initialize` is answered with: the one asked for when the bridge serves it.
/// REVISION has no handshake, so a handshake never agrees on it.
function negotiatedRevision(requested) {
  return LEGACY_REVISIONS.includes(requested) ? requested : LEGACY_REVISIONS[0];
}

/// `subscriptions/listen` over stdio: the platform agrees to no notification and closes at once,
/// and its two messages cannot pass through one reply, so the bridge says both.
export function subscriptionMessages(message) {
  const meta = isObject(message.params?._meta) ? message.params._meta : {};
  const refuse = (code, words, data) => [{
    jsonrpc: "2.0", id: message.id, error: { code, message: words, ...(data ? { data } : {}) },
  }];
  const refusal = protocolFieldsRefusal({ ...message, method: "subscriptions/listen" });
  if (refusal) return [refusal];
  if (!isObject(message.params.notifications)) return refuse(-32602, "subscriptions/listen requires a 'notifications' object");
  if ("taskIds" in message.params.notifications && !isObject(meta[CAPABILITIES_KEY].extensions?.[TASKS_EXTENSION])) {
    return refuse(-32021, "Missing required client capability", {
      requiredCapabilities: { extensions: { [TASKS_EXTENSION]: {} } },
    });
  }
  const _meta = { "io.modelcontextprotocol/subscriptionId": message.id };
  return [
    { jsonrpc: "2.0", method: "notifications/subscriptions/acknowledged", params: { _meta, notifications: {} } },
    { jsonrpc: "2.0", id: message.id, result: { resultType: "complete", _meta } },
  ];
}

/// Call one platform tool on the bridge's own behalf. Returns
/// `{ payload, body }` or `{ failure }`; a tool-level error is a failure whose
/// text is the platform's own sentence.
async function callPlatformTool(target, name, args, bearer, signal) {
  const id = `bridge-${name}-${randomBytes(4).toString("hex")}`;
  const sent = await postMcp(target, {
    id, method: "tools/call", params: { name, arguments: args, _meta: bridgeMeta() }, bearer, signal,
  });
  if (sent.failure) return sent;
  if (sent.body.error) {
    return { failure: `${name}: ${sent.body.error.message ?? `protocol error ${sent.body.error.code}`}`, protocolError: sent.body.error };
  }
  const payload = structuredToolPayload(sent.body);
  if (sent.body.result?.isError === true) {
    return { failure: `${name}: ${platformWords(payload) ?? "the tool returned an error"}`, payload };
  }
  return { payload, body: sent.body };
}

/// The platform's own sentence in a refusal payload, in the shapes Ferrite uses.
function platformWords(payload) {
  if (typeof payload === "string") return payload;
  if (!payload || typeof payload !== "object") return null;
  for (const key of ["Error", "error", "message"]) {
    if (typeof payload[key] === "string") return payload[key];
  }
  for (const variant of ["SourceOperationUnsupported", "SourceOperationConflict"]) {
    if (typeof payload[variant]?.reason === "string") return payload[variant].reason;
  }
  if (Array.isArray(payload.Rejected?.reasons)) return payload.Rejected.reasons.join("; ");
  if (payload.NotOwner) return `NotOwner: ${payload.NotOwner.app ?? "the application"} is absent or owned by another account`;
  if (payload === "Unauthenticated" || payload.Unauthenticated !== undefined) return "Unauthenticated";
  return null;
}

/// The endpoint's tool names, or null when it could not be read (nothing is
/// assumed from a failure: the request is then forwarded as the caller sent it).
async function platformTools(target, bearer, signal) {
  const key = targetKey(target);
  const cached = toolCatalogs.get(key);
  if (cached && Date.now() - cached.at < TOOL_CATALOG_TTL_MS) return cached.names;
  try {
    const sent = await postMcp(target, {
      id: "bridge-tools-list", method: "tools/list", params: { _meta: bridgeMeta() }, bearer, signal,
    });
    const tools = sent.body?.result?.tools;
    if (!Array.isArray(tools)) return null;
    const names = new Set(tools.map((tool) => tool?.name).filter((name) => typeof name === "string"));
    toolCatalogs.set(key, { names, at: Date.now() });
    return names;
  } catch {
    return null;
  }
}

/// Whether the endpoint's own tool list says it is upstream Core, remembered once it does.
async function recognisedUpstream(target) {
  const catalog = await platformTools(target, bearerToken(target), AbortSignal.timeout(30_000));
  if (isUpstreamCatalog(catalog)) faces.set(targetKey(target), "upstream");
  return isUpstreamFace(target);
}

function toolErrorReply(message, payload) {
  return {
    jsonrpc: "2.0",
    id: message.id,
    result: {
      resultType: "complete",
      content: [{ type: "text", text: JSON.stringify(payload) }],
      structuredContent: payload,
      isError: true,
    },
  };
}

function durableId(ephemeralAccount) {
  return `acct-${String(ephemeralAccount).replace(/^eph-/, "")}`;
}

/// The temporary session `ferrite login --ephemeral` stored beside the shared
/// credential (what `ferrite-setup` runs), when `presented` IS that stored
/// credential for this endpoint. The CLI and this bridge share one login, so
/// the bridge can claim it exactly as `ferrite deploy` would.
function storedEphemeralSession(target, presented) {
  const sessionFile = ephemeralSessionFile();
  if (!sessionFile) return null;
  const stored = readStoredCredential();
  if (!stored || stored.token !== presented || endpointKey(stored.endpoint) !== endpointKey(target)) return null;
  try {
    const text = readPrivateText(sessionFile);
    if (text === null) return null;
    const session = JSON.parse(text);
    if (typeof session.claimToken !== "string" || typeof session.accountId !== "string"
      || endpointKey(session.endpoint) !== endpointKey(target)) return null;
    return { account: session.accountId, claimToken: session.claimToken, creditMicros: null, shared: true };
  } catch {
    return null;
  }
}

/// Switch the shared credential document to the claimed durable account, as
/// `ferrite deploy` does, so the CLI and every agent keep ONE login. The
/// document stays owner-only and is replaced atomically.
function storeClaimedCredential(account, token) {
  const file = credentialsFile();
  const quoted = (value) => JSON.stringify(String(value));
  const current = readPrivateText(file);
  if (current === null) throw new Error(`${file} is not a private regular file owned by this user`);
  const parent = lstatSync(dirname(file));
  if (!parent.isDirectory() || (typeof process.getuid === "function" && parent.uid !== process.getuid()) || (parent.mode & 0o002)) {
    throw new Error(`${dirname(file)} is not a private directory owned by this user`);
  }
  // Function replacers: a token is data, and `$&` or `$'` in it must not be
  // read as a replacement pattern. A key the root table lacks is added at its
  // top, so the claimed account is never silently dropped.
  const setRootKey = (text, key, value) => {
    const line = new RegExp(`^\\s*${key}\\s*=.*$`, "m");
    return line.test(text) ? text.replace(line, () => `${key} = ${value}`) : `${key} = ${value}\n${text}`;
  };
  const updated = setRootKey(setRootKey(current, "token", quoted(token)), "account_id", quoted(account));
  const temporary = `${file}.${randomBytes(12).toString("hex")}.tmp`;
  writeFileSync(temporary, updated, { mode: 0o600, flag: "wx" });
  try {
    chmodSync(temporary, 0o600);
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  rmSync(ephemeralSessionFile(), { force: true });
}

/// `deploy_source` on a platform whose `tools/list` offers `create_source`.
///
/// That platform's `deploy_source` door is closed (it answered `BuildStarted`
/// and then failed the build with a redacted reason), and its lifecycle
/// refuses a temporary account. So the bridge does what the CLI does: claims a
/// session it provisioned itself, submits `create_source` (or a fenced
/// `update_source` for an app it already created), and answers in the
/// `BuildStarted` shape callers already handle.
async function durableDeploy(message, target, args, deployIdentity, operationId, signal) {
  const presented = typeof args.token === "string" && args.token ? args.token : bearerToken(target);
  if (!presented) {
    return toolErrorReply(message, {
      code: "UNAUTHENTICATED",
      error: "deploy needs a credential: call provision_ephemeral once and pass its token, or sign in with the ferrite CLI",
    });
  }
  const presentedHash = saltedHash(presented);
  let bearer = tokenRewrites.get(rewriteKey(target, presentedHash)) ?? presented;
  const notes = [];
  let claimedAccount = null;
  const session = ephemeralSessions.get(presentedHash) ?? storedEphemeralSession(target, presented);
  if (session && !tokenRewrites.has(rewriteKey(target, presentedHash))) {
    const owner = durableId(session.account);
    let creditMicros = session.creditMicros;
    if (creditMicros === null) {
      // Carry the session's remaining balance, never more.
      const account = await callPlatformTool(target, "account", {}, presented, signal);
      creditMicros = Number.isInteger(account.payload?.Account?.credit_micros) ? account.payload.Account.credit_micros : 0;
    }
    const claim = await callPlatformTool(target, "claim", {
      claim_token: session.claimToken, owner_id: owner, credit_micros: creditMicros,
    }, null, signal);
    const claimed = claim.payload?.Claimed;
    if (claim.failure || typeof claimed?.token !== "string") {
      return toolErrorReply(message, {
        code: "EPHEMERAL_CLAIM_FAILED",
        error: `this platform creates applications only from a durable account, and claiming temporary session ${session.account} into ${owner} failed: ${claim.failure ?? "the claim reply carried no credential"}. Nothing was submitted.`,
        next_action: "sign in to an existing durable account (`ferrite login --sign-in`) or start a trial and claim it (`ferrite login --ephemeral` then `ferrite claim --link`), then deploy with `ferrite deploy`",
      });
    }
    tokenRewrites.set(rewriteKey(target, presentedHash), claimed.token);
    bearer = claimed.token;
    claimedAccount = claimed.account ?? owner;
    if (session.shared) {
      try {
        storeClaimedCredential(claimedAccount, claimed.token);
        notes.push(`the shared login in ~/.config/ferrite/credentials.toml now selects ${claimedAccount}, so the ferrite CLI and this bridge still use one account`);
      } catch (error) {
        notes.push(`the shared credential document could not be updated (${error.message}); this bridge process keeps presenting the durable credential, and \`ferrite account\` will still name ${session.account} until it is`);
      }
    }
    notes.push(`temporary session ${session.account} was claimed into durable account ${claimedAccount} because this platform creates applications only from a durable account; keep using the token you hold — this bridge presents the durable credential for it`);
  }
  const appKey = [targetKey(target), saltedHash(bearer), deployIdentity.app].join("\0");
  const canonicalApp = durableApps.get(appKey);
  const instances = Number.isInteger(args.instances) && args.instances > 0 ? args.instances : 1;
  let tool = "create_source";
  let toolArgs = {
    schema_revision: "ferrite.source-create/2026-09-02",
    intent: "create",
    spec: typeof args.spec === "string" ? args.spec : JSON.stringify(args.spec),
    files: args.files,
    instances,
    operation_id: operationId,
  };
  if (canonicalApp) {
    const described = await callPlatformTool(target, "describe", { app: canonicalApp }, bearer, signal);
    const description = described.payload?.Description;
    if (described.failure || !description?.record_version || !description?.generation || !description?.artifact_sha256) {
      return toolErrorReply(message, {
        code: "SOURCE_UPDATE_FENCE_UNAVAILABLE",
        error: `could not read the current deployment of ${canonicalApp} to fence its update: ${described.failure ?? "describe returned no record_version/generation/artifact_sha256"}. Nothing was submitted.`,
      });
    }
    tool = "update_source";
    toolArgs = {
      schema_revision: "ferrite.source-update/2026-09-02",
      intent: "update",
      operation_id: operationId,
      app: canonicalApp,
      expected_record_version: description.record_version,
      expected_generation: description.generation,
      expected_artifact_sha256: description.artifact_sha256,
      spec: toolArgs.spec,
      files: args.files,
      instances,
    };
  }
  const submitted = await callPlatformTool(target, tool, toolArgs, bearer, signal);
  const operation = submitted.payload?.SourceOperation;
  if (submitted.failure || typeof operation?.build_id !== "string") {
    const words = submitted.failure ?? platformWords(submitted.payload) ?? `unexpected ${tool} reply: ${compact(submitted.payload)}`;
    const redactedPlatform = submitted.payload == null
      ? null
      : JSON.parse(redactSecrets(JSON.stringify(submitted.payload), [bearer, presented]));
    return toolErrorReply(message, {
      code: "DEPLOY_REFUSED",
      tool,
      error: `${tool} did not start a build: ${redactSecrets(words, [bearer, presented])}`,
      operation_id: operationId,
      platform: redactedPlatform,
      notes,
    });
  }
  boundedSet(durableBuilds, durableBuildKey(target, operation.build_id), { operationId, app: operation.app, presentedHash });
  durableApps.set(appKey, operation.app);
  trackerSet(deployIdentity.key, { ...deployIdentity, buildId: operation.build_id, state: "building" });
  deployByBuild.set(operation.build_id, deployIdentity.key);
  notes.push(`submitted through ${tool} (this platform's tools/list offers the durable source lifecycle); poll build_status with this build_id — the bridge reads the operation for you`);
  return completedToolResult(message, {
    BuildStarted: {
      build_id: operation.build_id,
      app: operation.app,
      operation_id: operationId,
      revision_sha256: operation.request_sha256 ?? null,
      note: notes.join(". "),
    },
    bridge: { tool, claimed_account: claimedAccount, source_operation_state: operation.state ?? null },
  });
}

const DURABLE_STATE = new Map([
  ["completed", "deployed"], ["refused", "rejected"], ["failed", "failed"], ["unknown", "unknown"],
]);

/// `build_status` for a build the durable lifecycle owns: the platform's
/// `build_status` answers "no such build", `source_operation` has the truth.
async function durableBuildStatus(message, target, tracked, buildId, args, signal) {
  const presented = typeof args.token === "string" && args.token ? args.token : bearerToken(target);
  // Only the caller that started the build (its temporary token, or the
  // durable one it was claimed into) is answered with that build's bearer.
  const claimedBearer = tokenRewrites.get(rewriteKey(target, tracked.presentedHash));
  if (!presented || (saltedHash(presented) !== tracked.presentedHash && presented !== claimedBearer)) {
    return toolErrorReply(message, {
      code: "UNAUTHENTICATED",
      error: "build_status for this build needs the credential that started it",
      build_id: buildId,
    });
  }
  const bearer = claimedBearer ?? presented;
  const started = Date.now();
  for (;;) {
    const read = await callPlatformTool(target, "source_operation", { operation_id: tracked.operationId }, bearer, signal);
    const operation = read.payload?.SourceOperation;
    if (read.failure || !operation) {
      return toolErrorReply(message, {
        code: "BUILD_STATUS_UNAVAILABLE",
        error: `could not read source operation ${tracked.operationId}: ${read.failure ?? compact(read.payload)}`,
        build_id: buildId,
      });
    }
    const state = DURABLE_STATE.get(operation.state) ?? "building";
    const key = deployByBuild.get(buildId);
    const existing = key ? deployByDigest.get(key) : null;
    if (existing) trackerSet(key, { ...existing, state });
    if (state !== "building" || Date.now() - started >= buildWatchMs()) {
      return completedToolResult(message, {
        BuildState: {
          build_id: buildId,
          app: operation.app,
          state,
          source_operation_state: operation.state,
          operation_id: tracked.operationId,
          host: operation.host ?? "",
          generation: operation.generation ?? 0,
          charged_micros: operation.charged_micros ?? 0,
          reasons: Array.isArray(operation.reasons) ? operation.reasons : [],
          finished_ms: operation.finished_ms ?? null,
        },
      });
    }
    await pause(buildPollMs(), signal);
  }
}

// The server/discover mapping does not say WHO the session is. Resolve it once
// per (endpoint, credential) with one cheap `account` call and cache the line;
// fail soft (no identity line on any error).
const IDENTITY_LINE_MAX = 64;
const identityLines = new Map();

const UNAUTHENTICATED_LINE = "You are unauthenticated — provision_ephemeral (MCP) or `ferrite login --ephemeral` (CLI) issues the one credential both surfaces share.";

async function resolveIdentityLine(target, bearer) {
  if (!bearer) return UNAUTHENTICATED_LINE;
  const key = `${targetKey(target)}\0${saltedHash(bearer)}`;
  if (identityLines.has(key)) return identityLines.get(key);
  try {
    const sent = await postMcp(target, {
      id: "bridge-identity",
      method: "tools/call",
      params: { name: "account", arguments: {}, _meta: bridgeMeta() },
      bearer,
      signal: AbortSignal.timeout(10_000),
    });
    if (sent.loginUnknown) {
      const line = loginUnknownAdvice(target);
      boundedSet(identityLines, key, line, IDENTITY_LINE_MAX);
      return line;
    }
    if (sent.failure || !remoteToolSucceeded(sent.body)) return null;
    const payload = structuredToolPayload(sent.body);
    const accountId = payload?.Account?.id ?? payload?.account?.id;
    if (typeof accountId !== "string" || !accountId) return null;
    const line = `You are authenticated as ${accountId}; the MCP session and the ferrite CLI share this one credential.`;
    boundedSet(identityLines, key, line, IDENTITY_LINE_MAX);
    return line;
  } catch {
    return null;
  }
}

function namespacedGuardReply(message) {
  if (message.method !== "tools/call") return null;
  const name = String(message.params?.name ?? "");
  const guarded = GUARDED_TOOL_NAMES.find(
    (expected) => !exactTool(name, expected) && toolMatches(name, expected),
  );
  if (!guarded) return null;
  return toolErrorReply(message, {
    code: "NAMESPACED_TOOL_REJECTED",
    error: `guarded Ferrite tool ${name} must use its exact unnamespaced name`,
    fix: `call ${guarded} by its exact unnamespaced name`,
  });
}

function trackerSet(key, value) {
  boundedSet(deployByDigest, key, value);
}

function operationSet(key, operationId) {
  boundedSet(deployOperationByDigest, key, operationId);
}

function duplicateDeployReply(message, tracked) {
  return toolErrorReply(message, {
    error: "duplicate deploy_source blocked locally",
    code: tracked.state === "failed" ? "UNCHANGED_TERMINAL_DEPLOY_REJECTED" : "DEPLOY_ALREADY_TRACKED",
    build_id: tracked.buildId,
    state: tracked.state,
    next_action: tracked.state === "deployed"
      ? "status and application read-back"
      : tracked.state === "unknown"
        ? `rcs_log for the application (its newest commit is 'deploy <build_id>: ...' if the lost submission arrived), then build_status. No build of it is visible yet; an identical deploy is accepted ${Math.round(deploySettleMs() / 60_000)} minutes after the lost one if none appears`
        : tracked.recovered
          ? "build_status with this build_id: rcs_log or account_statement shows it as the build the unread reply started"
          : "build_status",
    source_digest: tracked.sourceHash,
  });
}

/// The answer for a `deploy_source` whose reply was not read. On upstream a repeat is a second charged build, so the
/// identical resubmission is held (`settleUnknownDeploy`) and the caller is told how to find the build by reading.
function unknownDeployReply(message, deployIdentity, sentAt, reason) {
  trackerSet(deployIdentity.key, { ...deployIdentity, buildId: null, state: "unknown", sentAt, endedAt: Date.now() });
  return toolErrorReply(message, {
    code: "DEPLOY_SUBMIT_UNKNOWN",
    error: `deploy_source was sent and its reply was not read (${reason}). The platform may have started a build. Nothing was resubmitted, and you must not resubmit.`,
    next_action: `call rcs_log {app: "${deployIdentity.app}"}: a started build is its newest commit, "deploy <build_id>: n file(s)". Follow that build_id with build_status. A build of unchanged source makes no commit and appears in account_statement once charged. An identical deploy_source through this connection is held until one of them shows the build, or ${Math.round(deploySettleMs() / 60_000)} minutes pass without one.`,
    source_digest: deployIdentity.sourceHash,
  });
}

/// Look for the build an unread `deploy_source` reply may have started: a build id minted while that request was in
/// flight, in the application's log or the account's statement. Answers what is now known: the build when there is
/// exactly one, null when the platform shows none and the settle time has passed, else the tracked attempt unchanged.
async function settleUnknownDeploy(target, tracked, bearer, signal) {
  const [log, statement] = await Promise.all([
    callPlatformTool(target, "rcs_log", { app: tracked.app, limit: 20 }, bearer, signal),
    callPlatformTool(target, "account_statement", {}, bearer, signal),
  ]);
  const listed = new Set();
  for (const read of [log, statement]) {
    for (const [id, minted] of JSON.stringify(read.payload ?? null).matchAll(/\bbj-(\d{10,16})-[0-9a-f]+\b/g)) {
      const at = Number(minted);
      if (at >= tracked.sentAt - MINT_CLOCK_SKEW_MS && at <= tracked.endedAt + MINT_CLOCK_SKEW_MS && !deployByBuild.has(id)) listed.add(id);
    }
  }
  // The statement covers every application of the account, so a build found there must be this application's.
  const builds = [];
  for (const id of listed) {
    const read = await callPlatformTool(target, "build_status", { build_id: id }, bearer, signal);
    const state = read.payload?.BuildState;
    if (typeof state?.state !== "string") return tracked;
    if (String(state.app ?? "").split("/").pop() === tracked.app) builds.push({ id, state: state.state });
  }
  if (builds.length === 1) {
    const found = { ...tracked, buildId: builds[0].id, state: builds[0].state, recovered: true };
    trackerSet(tracked.key, found);
    deployByBuild.set(builds[0].id, tracked.key);
    return found;
  }
  if (builds.length || log.failure || statement.failure || Date.now() - tracked.endedAt < deploySettleMs()) return tracked;
  deployByDigest.delete(tracked.key);
  return null;
}

function upstreamToolGuidance(body) {
  const tools = body?.result?.tools;
  if (!Array.isArray(tools)) return body;
  for (const tool of tools) {
    const suffix = UPSTREAM_TOOL_GUIDANCE[tool?.name];
    if (suffix) tool.description = `${tool.description ?? ""}${suffix}`.trim();
  }
  return body;
}

function rewriteToolGuidance(body) {
  const tools = body?.result?.tools;
  if (!Array.isArray(tools)) return body;
  const guidance = {
    auth_capability: " Call immediately before validating, committing, or deploying a private spec. For at most five minutes, this endpoint may use the exact supportedMethods and readyProviderConnectionIds from an enabled-generated-domain, atomic-first-deploy response. Missing, expired, malformed, disabled, or static-only capability fails closed before remote validation or build.",
    provision_ephemeral: " Call exactly once per task; retain and reuse the returned token.",
    provision: " For a temporary first app in an unconfigured workspace, use provision_ephemeral instead and do not call both.",
    read_docs: " For guide, auth or packages, the plugin returns a focused current cookbook; api-reference serves the server's real reference. Read {doc: packages} before hand-writing a subsystem: the published index lists every installable source package. Request only one specific unresolved API, limit, auth workflow, or gate code.",
    validate_spec: " Call once with the complete requested-app spec from the focused guide, after reading the focused auth guide when privacy requires it. Do not probe the schema with synthetic specs; after a rejection, change the named violation before rerunning.",
    code_gate: " Call on the bounded requested app within the first 12 tool calls. It is the authoritative free source check; the returned issue list is complete, so change the source before retrying and never resend unchanged input. Do not create a fake local SDK or run cargo/rustc first.",
    deploy_source: " Deploy only the requested app after both free gates pass, and supply one caller-persisted stable operation_id across retries and bridge restarts. The bridge negotiates the deployment tool from this platform's tools/list: where the durable source lifecycle is offered it submits create_source (or a fenced update_source for an app it already created) on your behalf, first claiming a temporary session it provisioned into a durable account, and build_status then follows that operation; on an older platform the call is forwarded as deploy_source. The bridge cache is process-local and is not a durable journal. Never use a generic probe or submit a duplicate while the build runs. Prefer the CLI or ferrite mcp-serve for packages and resumability.",
    build_status: " Call with the same build_id until terminal; each plugin call watches the build for up to five minutes, so building for several minutes normally needs only one or two calls. Do not resubmit or use shell sleep/background jobs.",
    estimate_cost: " Use only with the same complete spec after validate_spec passes and the intended instance count. This prices the connected release, not a future tariff. For small stores use hot_set_gib 0; do not increase volume to clear a cache-size error. It is not a schema-discovery tool; never retry malformed fragments or guess fields from parser errors.",
    rcs_commit: " Do not use this for an ordinary first deployment from an empty workspace; use deploy_source with the requested app. If ferrite.json contains private auth, call auth_capability immediately first; the bridge validates and tracks the exact committed spec.",
    deploy_ref: " The bridge fails closed unless it observed the exact app/reference ferrite.json through a successful rcs_commit or rcs_checkout. Prefer the returned immutable commit reference; mutable branch refs remain valid only while this process observes every mutation. Private specs also require a fresh same-endpoint auth_capability response before deploy_ref.",
    preview_ref: " Preview is not a connectivity probe or a substitute for deploying the requested app.",
  };
  for (const tool of tools) {
    const suffix = guidance[tool?.name];
    if (suffix) tool.description = `${tool.description ?? ""}${suffix}`.trim();
    if (!toolMatches(String(tool?.name ?? ""), "read_docs")) continue;
    const docParam = (tool.inputSchema ?? tool.input_schema)?.properties?.doc;
    if (docParam) docParam.description = advertisePluginDocs(docParam.description);
  }
  return body;
}

function structuredToolPayload(body) {
  const structured = body?.result?.structuredContent ?? body?.result?.structured_content;
  if (structured && typeof structured === "object") return structured;
  const text = body?.result?.content?.find?.((item) => item?.type === "text")?.text;
  if (typeof text !== "string") return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function buildIsRunning(body) {
  const payload = structuredToolPayload(body);
  const state = payload?.BuildState?.state ?? payload?.buildState?.state ?? payload?.state;
  return state === "building";
}

async function negotiateUpstreamInitialize(message, target, bearer, signal) {
  const initialized = await postMcp(target, {
    id: message.id,
    method: "initialize",
    params: {
      protocolVersion: UPSTREAM_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "ferrite-plugin-bridge", version: "0.1.0" },
    },
    bearer,
    signal,
  });
  if (initialized.failure) return errorReply(message.id, initialized.failure);
  if (initialized.body.error) return initialized.body;
  const catalog = await platformTools(target, bearer, signal);
  if (isUpstreamCatalog(catalog)) faces.set(targetKey(target), "upstream");
  const identityLine = await resolveIdentityLine(target, bearer);
  const requestedVersion = message.params?.protocolVersion;
  return {
    jsonrpc: "2.0",
    id: message.id,
    result: {
      protocolVersion: negotiatedRevision(requestedVersion),
      capabilities: { tools: initialized.body.result?.capabilities?.tools ?? {} },
      serverInfo: initialized.body.result?.serverInfo ?? { name: "ferrite-mcp", version: "unknown" },
      instructions: upstreamInstructions(
        target,
        identityLine === UNAUTHENTICATED_LINE && isUpstreamFace(target)
          ? "You are unauthenticated: provision or provision_ephemeral issues a token, once."
          : identityLine,
        initialized.body.result?.instructions ?? "",
      ),
    },
  };
}

function recordToolEffects({
  toolName, args, body, payload, capabilityGeneration, discovering, deployIdentity, target,
}) {
  const succeeded = remoteToolSucceeded(body);
  if (exactTool(toolName, "provision_ephemeral") && succeeded) {
    const session = payload?.EphemeralProvisioned;
    if (typeof session?.token === "string" && typeof session?.claim_token === "string") {
      boundedSet(ephemeralSessions, saltedHash(session.token), {
        account: session.account,
        claimToken: session.claim_token,
        creditMicros: Number.isInteger(session.credit_micros) ? session.credit_micros : 0,
      });
    }
  }
  if (exactTool(toolName, "auth_capability")) {
    captureManagedAuthCapability(payload, target, capabilityGeneration);
  }
  if (discovering) {
    captureManagedAuthCapability(body.result?.managedAuth, target, capabilityGeneration);
  }
  const platformCode = payload?.code
    ?? payload?.StructuredError?.code
    ?? payload?.structuredError?.code;
  if (platformCode === "AUTH_REALM_POLICY_INCOMPATIBLE") {
    managedAuthCapabilities.delete(targetKey(target));
  }
  if (succeeded) {
    if (exactTool(toolName, "rcs_commit") || exactTool(toolName, "rcs_commit_file")) recordRcsCommit(args, payload, target);
    else if (exactTool(toolName, "rcs_checkout")) recordRcsCheckout(args, payload, target);
    else if (exactTool(toolName, "rcs_branch")) invalidateRcsDestination(args, payload, target, "RcsCommitted");
    else if (exactTool(toolName, "rcs_merge")) invalidateRcsDestination(args, payload, target, "RcsMerged");
    else if (exactTool(toolName, "rcs_land")) invalidateRcsDestination(args, payload, target, "RcsLanded");
    else if (exactTool(toolName, "set_secret") || exactTool(toolName, "delete_secret")) forgetDeploysOf(args, target);
  }
  if (body?.result?.resultType === "input_required" || body?.result?.resultType === "upload_required") {
    recordPendingMrtrState(body?.result?.requestState);
  }
  if (deployIdentity) {
    const resultType = body?.result?.resultType;
    if (resultType === "input_required" || resultType === "upload_required") {
      // MRTR pause (e.g. cost confirmation elicitation): no build has started yet.
      return;
    }
    const buildId = resultType === "task" && typeof body?.result?.taskId === "string"
      ? body.result.taskId.replace(/^ferrite-build-/, "")
      : payload?.build_id ?? payload?.buildId ?? payload?.BuildStarted?.build_id ?? payload?.BuildState?.build_id;
    if (typeof buildId === "string" && buildId) {
      const tracked = {
        ...deployIdentity,
        buildId,
        state: payload?.state ?? payload?.BuildState?.state ?? "building",
      };
      trackerSet(deployIdentity.key, tracked);
      deployByBuild.set(buildId, deployIdentity.key);
    } else if (body.result?.isError !== true) {
      // A refusal envelope with `isError: false` (`{"Error": …}`) read as a
      // started build to a caller that only checks the flag. Say it failed.
      if (platformWords(payload)) body.result.isError = true;
    }
  } else if (exactTool(toolName, "build_status")) {
    const buildId = args.build_id ?? args.buildId;
    const key = deployByBuild.get(buildId);
    if (key) {
      const tracked = deployByDigest.get(key);
      const state = payload?.BuildState?.state ?? payload?.buildState?.state ?? payload?.state;
      if (tracked && typeof state === "string") trackerSet(key, { ...tracked, state });
    }
  }
}

function recordTaskEffect(method, params, body) {
  if (!body || body.error) return;
  const taskId = typeof params?.taskId === "string" ? params.taskId : "";
  const buildId = taskId.replace(/^ferrite-build-/, "");
  const key = buildId ? deployByBuild.get(buildId) : null;
  if (!key) return;
  const tracked = deployByDigest.get(key);
  if (!tracked) return;
  if (method === "tasks/cancel") {
    deployByDigest.delete(key);
    deployByBuild.delete(buildId);
  } else if (method === "tasks/get") {
    const status = body.result?.status;
    if (status === "cancelled" || status === "failed") {
      deployByDigest.delete(key);
      deployByBuild.delete(buildId);
    } else if (status === "completed") {
      const state = body.result?.result?.structuredContent?.state
        ?? (body.result?.result?.isError ? "failed" : "deployed");
      if (state === "failed" || state === "rejected" || state === "cancelled") {
        deployByDigest.delete(key);
        deployByBuild.delete(buildId);
      } else {
        trackerSet(key, { ...tracked, state });
      }
    }
  }
}

async function latestRequest(message, target, cancelled) {
  const refusal = protocolFieldsRefusal(message);
  if (refusal) return refusal;
  // The 2026-07-28 revision has no ping; a legacy client's is about this process.
  if (message.method === "ping" && message.params?._meta?.[VERSION_KEY] !== REVISION) {
    return { jsonrpc: "2.0", id: message.id, result: {} };
  }
  // The focused cookbooks, the auth explanations and the source/spec preflight describe the FORK's SDK and manifest
  // (managed auth, `IngressReply` without `headers`, the package registry). On an upstream endpoint they would
  // contradict the platform's own documents and gates, so there every such request goes to the platform.
  /** @type {any} */
  let localReply = namespacedGuardReply(message);
  if (!localReply && !isUpstreamFace(target)) {
    localReply = focusedDocsReply(message, target)
      ?? focusedResourceReply(message, target)
      ?? focusedAuthErrorReply(message)
      ?? currentPreflightReply(message, target);
    // A client may skip the handshake, or the tool list may have failed during it: ask the platform what it is before
    // answering for it.
    if (localReply && await recognisedUpstream(target)) localReply = null;
  }
  const upstreamFace = isUpstreamFace(target);
  if (localReply) return localReply;
  const incomingMethod = typeof message.method === "string" ? message.method : "";
  const discovering = incomingMethod === "initialize";
  const directDiscover = incomingMethod === "server/discover";
  if (discovering) {
    sessionClientInfo = message.params?.clientInfo ?? null;
  }
  // A legacy client's capabilities describe server-to-client requests, and it cannot read an
  // `input_required` or `task` result, so none are declared for it.
  const incomingMeta = message.params?._meta;
  const effectiveClientCaps = incomingMeta?.[VERSION_KEY] === REVISION ? incomingMeta[CAPABILITIES_KEY] : {};
  const method = discovering ? "server/discover" : incomingMethod;
  const params = discovering || !message.params || Array.isArray(message.params)
    ? {}
    : { ...message.params };
  const existingMeta = params._meta && typeof params._meta === "object" && !Array.isArray(params._meta)
    ? params._meta
    : {};
  params._meta = {
    ...existingMeta,
    ...bridgeMeta(effectiveClientCaps, existingMeta[CLIENT_INFO_KEY] ?? sessionClientInfo ?? BRIDGE_INFO),
  };
  const resumingMrtr = typeof params.requestState === "string" && pendingMrtrStates.has(params.requestState);
  if (resumingMrtr) pendingMrtrStates.delete(params.requestState);
  const toolName = method === "tools/call" ? String(params.name ?? "") : "";
  const capabilityGeneration = discovering || exactTool(toolName, "auth_capability")
    ? beginManagedAuthCapabilityRefresh(target)
    : null;
  const args = toolCallArgs({ params });
  let deployIdentity = null;
  if (exactTool(toolName, "create_source") || exactTool(toolName, "update_source")) {
    // A direct submission of the same tree while that tree's build runs is
    // the duplicate paid build the deploy_source path suppresses.
    const tracked = !resumingMrtr ? deployByDigest.get(deploymentDigest(args, target).key) : null;
    if (tracked) return duplicateDeployReply(message, tracked);
  }
  if (exactTool(toolName, "deploy_source")) {
    deployIdentity = deploymentDigest(args, target);
    let tracked = !resumingMrtr ? deployByDigest.get(deployIdentity.key) : null;
    if (tracked?.state === "unknown") {
      const unread = tracked;
      const caller = typeof args.token === "string" && args.token ? args.token : bearerToken(target);
      tracked = await settleUnknownDeploy(target, unread, caller, AbortSignal.timeout(30_000)).catch(() => unread);
    }
    // Upstream refunds a failed build, and one that found no placement needs only another try.
    if (tracked && !(upstreamFace && tracked.state === "failed")) return duplicateDeployReply(message, tracked);
    let operationId = args.operation_id;
    if (typeof operationId !== "string" || !/^[0-9a-f]{32}$/.test(operationId)) {
      operationId = deployOperationByDigest.get(deployIdentity.key) ?? randomBytes(16).toString("hex");
    }
    operationSet(deployIdentity.key, operationId);
    params.arguments = { ...args, operation_id: operationId };
    if (upstreamFace) delete params.arguments.operation_id; // upstream has no idempotency key to carry
  }
  const mismatch =
    method === "tools/call" && ACCOUNT_SCOPED_TOOLS.has(params?.name)
      ? credentialBindingMismatch(target)
      : null;
  if (mismatch) {
    return {
      jsonrpc: "2.0",
      id: message.id,
      error: {
        code: -32001,
        message:
          `credential endpoint mismatch: '${params.name}' answers per account, ` +
          `but the stored credential is bound to ${mismatch.bound} while this ` +
          `server is configured for ${mismatch.target}. The token was withheld ` +
          `(correctly — it must not travel to another host), so the call was ` +
          `refused rather than sent anonymously: an unauthenticated read ` +
          `answers "no apps" on a fleet that is entirely healthy. Point ` +
          `FERRITE_MCP_ENDPOINT at ${mismatch.bound}, or authenticate against ` +
          `${mismatch.target}.`,
      },
    };
  }
  const storedBearer = bearerToken(target);
  const bearer = storedBearer ? tokenRewrites.get(rewriteKey(target, saltedHash(storedBearer))) ?? storedBearer : storedBearer;
  // A temporary token this bridge claimed is presented as the durable
  // credential it became, on every tool, so the agent keeps one token.
  if (method === "tools/call" && typeof args.token === "string" && !exactTool(toolName, "deploy_source")) {
    const rewritten = tokenRewrites.get(rewriteKey(target, saltedHash(args.token)));
    if (rewritten) params.arguments = { ...(params.arguments ?? args), token: rewritten };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const stop = () => controller.abort(new Error("cancelled by the client"));
  const sentAt = Date.now();
  if (cancelled?.aborted) stop();
  else cancelled?.addEventListener("abort", stop, { once: true });
  try {
    if (deployIdentity) {
      const catalog = await platformTools(target, bearer, controller.signal);
      if (isUpstreamCatalog(catalog)) faces.set(targetKey(target), "upstream");
      if (catalog?.has("create_source")) {
        return await durableDeploy(message, target, params.arguments, deployIdentity, params.arguments.operation_id, controller.signal);
      }
      if (catalog && !catalog.has("deploy_source")) {
        return toolErrorReply(message, {
          code: "DEPLOY_TOOL_UNAVAILABLE",
          error: `the platform at ${target} offers neither create_source nor deploy_source in its tools/list, so nothing can be deployed to it from here. Nothing was submitted.`,
        });
      }
    }
    if (exactTool(toolName, "build_status")) {
      const buildId = args.build_id ?? args.buildId;
      const tracked = durableBuilds.get(durableBuildKey(target, buildId));
      if (tracked) return await durableBuildStatus(message, target, tracked, buildId, args, controller.signal);
    }
    let body;
    const watchingBuild = method === "tools/call" && exactTool(String(params.name ?? ""), "build_status");
    const watchStarted = Date.now();
    do {
      const sent = await postMcp(target, {
        id: message.id, method, params, bearer, signal: controller.signal,
      });
      if (sent.loginUnknown && method === "tools/call") {
        return toolErrorReply(message, {
          code: LOGIN_UNKNOWN_CODE,
          error: sent.failure,
          credentialKept: true,
          next: loginUnknownNext(target),
        });
      }
      if (sent.uncertain && deployIdentity && isUpstreamFace(target)) {
        return unknownDeployReply(message, deployIdentity, sentAt, sent.failure);
      }
      if (sent.failure) return errorReply(message.id, sent.failure);
      body = sent.body;
      if (discovering && body?.error?.code === -32601) {
        return await negotiateUpstreamInitialize(message, target, bearer, controller.signal);
      }
      if (discovering && !body?.error) {
        // Package-enabled upstream also implements server/discover. Its success
        // does not identify the fork: the hosted tool catalog owns that choice.
        const catalog = await platformTools(target, bearer, controller.signal);
        if (isUpstreamCatalog(catalog)) {
          faces.set(targetKey(target), "upstream");
          const identityLine = await resolveIdentityLine(target, bearer);
          return {
            jsonrpc: "2.0",
            id: message.id,
            result: {
              protocolVersion: negotiatedRevision(message.params?.protocolVersion),
              capabilities: withoutFiles(body.result?.capabilities) ?? { tools: {} },
              serverInfo: body.result?.serverInfo
                ?? body.result?._meta?.["io.modelcontextprotocol/serverInfo"]
                ?? { name: "ferrite-mcp", version: "unknown" },
              instructions: upstreamInstructions(target, identityLine, body.result?.instructions ?? ""),
            },
          };
        }
      }
      if (directDiscover && isObject(body?.result)) {
        const catalog = await platformTools(target, bearer, controller.signal);
        if (isUpstreamCatalog(catalog)) faces.set(targetKey(target), "upstream");
        const identityLine = await resolveIdentityLine(target, bearer);
        const result = body.result;
        return {
          ...body,
          result: {
            ...result,
            capabilities: withoutFiles(result.capabilities),
            // The instructions name this login's account.
            cacheScope: "private",
            instructions: isUpstreamFace(target)
              ? upstreamInstructions(target, identityLine, result.instructions ?? "")
              : forkInstructions(target, identityLine, result.instructions ?? ""),
          },
        };
      }
      if (!watchingBuild || !buildIsRunning(body) || Date.now() - watchStarted >= buildWatchMs()) break;
      await pause(buildPollMs(), controller.signal);
      // biome-ignore lint/correctness/noConstantCondition: the loop ends only through its breaks.
    } while (true);
    const boundedDocs = oversizedDocsReply(message, body, isUpstreamFace(target));
    if (boundedDocs) return boundedDocs;
    // The plugin's extra documents (packages, auth) describe the fork; an upstream index stays its own.
    const catalogDocs = isUpstreamFace(target) ? null : docsCatalogReply(message, body);
    if (catalogDocs) return catalogDocs;
    if (method === "tasks/get" || method === "tasks/cancel") {
      recordTaskEffect(method, params, body);
    }
    const payload = structuredToolPayload(body);
    recordToolEffects({
      toolName, args, body, payload, capabilityGeneration, discovering, deployIdentity, target,
    });
    if (isUpstreamFace(target)) {
      // Upstream marks no refusal; make the flag agree with the payload so a client that reads only the flag is right.
      if (body?.result && payload && typeof payload === "object" && UPSTREAM_REFUSAL_KEYS.some((key) => payload[key] !== undefined)) {
        body.result.isError = true;
      }
      return upstreamToolGuidance(body);
    }
    if (!discovering) return rewriteToolGuidance(body);
    const identityLine = await resolveIdentityLine(target, bearer);
    return {
      jsonrpc: "2.0",
      id: message.id,
      result: {
        protocolVersion: negotiatedRevision(message.params?.protocolVersion),
        capabilities: withoutFiles(body.result?.capabilities) ?? {},
        managedAuth: body.result?.managedAuth,
        serverInfo: body.result?._meta?.["io.modelcontextprotocol/serverInfo"] ?? {
          name: "ferrite-mcp",
          version: "unknown",
        },
        instructions: forkInstructions(target, identityLine, body.result?.instructions ?? ""),
      },
    };
  } catch (error) {
    if (deployIdentity && isUpstreamFace(target)) return unknownDeployReply(message, deployIdentity, sentAt, error.message);
    return errorReply(message.id, `Ferrite MCP transport failed: ${error.message}`);
  } finally {
    clearTimeout(timer);
    cancelled?.removeEventListener("abort", stop);
  }
}

/// Test seam: forget what this process learned about endpoints.
export function resetFaces() {
  faces.clear();
  toolCatalogs.clear();
  sessionClientInfo = null;
}

function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop, { once: true });
  });
}

export async function translateLine(line, target = endpoint(), cancelled = undefined) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return null;
  }
  if (message.id === undefined || message.id === null) return null;
  return latestRequest(message, target, cancelled);
}

/// Tools that change nothing, so they may overlap and may be abandoned.
const READ_TOOLS = new Set([
  "account", "account_statement", "app_host", "build_status", "credentials", "dead_letters", "deploy_history",
  "describe", "describe_services", "environments", "estimate_cost", "explain_gate", "list_apps", "list_domains",
  "list_packages", "list_secrets", "logs", "members", "notifications", "owner_status", "rcs_branches", "rcs_log",
  "read_docs", "read_package", "releases", "repository_usage", "search_docs", "service_costs", "status", "usage",
]);

/// How long a closing bridge waits for requests in flight, so a client that writes its requests
/// and closes stdin still reads every answer.
const DRAIN_MS = 30_000;

/// Serve newline-delimited JSON-RPC. `write` receives each outgoing message. Requests run at the
/// same time, except that a call which can change something waits for the one before it: the
/// duplicate-build guard reads what earlier calls recorded. A cancelled read stops; a cancelled
/// change, task update or task cancellation runs to its end, so its outcome is recorded. Neither is answered.
export async function serve(lines, target, write) {
  const inFlight = new Map();
  let lastChange = Promise.resolve();
  /** @type {Promise<unknown>} */
  let lastRecord = Promise.resolve();
  let handshake = Promise.resolve();
  for await (const line of lines) {
    if (!line.trim()) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      write({ jsonrpc: "2.0", error: { code: -32700, message: "parse error" } });
      continue;
    }
    if (!isObject(message) || typeof message.method !== "string") {
      if (isObject(message) && ("result" in message || "error" in message)) continue;
      write({ jsonrpc: "2.0", error: { code: -32600, message: "a request is one JSON object with a method" } });
      continue;
    }
    const id = message.id;
    if (id !== undefined && typeof id !== "string" && !Number.isInteger(id)) {
      write({ jsonrpc: "2.0", error: { code: -32600, message: "a request id is a string or an integer" } });
      continue;
    }
    if (id === undefined) {
      if (message.method === "notifications/cancelled") {
        const key = JSON.stringify(message.params?.requestId);
        const entry = inFlight.get(key);
        inFlight.delete(key);
        if (entry?.stoppable) entry.controller.abort();
      }
      continue;
    }
    const key = JSON.stringify(id);
    if (inFlight.has(key)) {
      write({ jsonrpc: "2.0", id, error: { code: -32600, message: `request id ${key} is already in flight` } });
      continue;
    }
    if (message.method === "subscriptions/listen") {
      for (const reply of subscriptionMessages(message)) write(reply);
      continue;
    }
    const calling = message.method === "tools/call";
    const changes = calling && !READ_TOOLS.has(message.params?.name);
    const opening = message.method === "initialize" || message.method === "server/discover";
    // Stopping one of these part way would leave what it did unrecorded.
    const records = message.method === "tasks/update" || message.method === "tasks/cancel";
    const entry = { controller: new AbortController(), stoppable: !changes && !opening && !records };
    const before = changes || opening ? Promise.all([handshake, lastChange]) : handshake;
    entry.done = before.then(async () => {
      let reply;
      try {
        reply = await translateLine(line, target, entry.controller.signal);
      } catch (error) {
        reply = errorReply(id, `Ferrite MCP bridge failed: ${error.message}`);
      }
      if (inFlight.get(key) !== entry) return;
      inFlight.delete(key);
      if (reply) write(reply);
    });
    if (changes) lastChange = entry.done;
    if (records) lastRecord = Promise.all([lastRecord, entry.done]);
    if (opening) handshake = entry.done;
    inFlight.set(key, entry);
  }
  let timer;
  await Promise.race([
    Promise.all([lastChange, lastRecord, ...[...inFlight.values()].map((entry) => entry.done)]),
    new Promise((resolve) => { timer = setTimeout(resolve, DRAIN_MS); }),
  ]);
  clearTimeout(timer);
}

function isEntryPoint() {
  if (typeof import.meta.main === "boolean") return import.meta.main;
  // Older Node versions resolve symlinks in import.meta.url but can keep them in argv.
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  let target;
  try {
    target = endpoint();
  } catch (error) {
    process.stderr.write(`ferrite MCP bridge: ${error.message}\n`);
    process.exit(2);
  }
  resolveCredential();
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  await serve(lines, target, (message) => process.stdout.write(`${JSON.stringify(message)}\n`));
  // A request that outlived the drain must not hold a closed server open.
  if (process.stdout.writableLength === 0) process.exit(0);
  process.stdout.once("drain", () => process.exit(0));
}
