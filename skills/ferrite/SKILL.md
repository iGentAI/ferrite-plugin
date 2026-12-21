---
name: ferrite
description: Build, verify, deploy, and operate applications on Ferrite and Ferrite Cloud. Use when someone asks what Ferrite is, what an application costs, or whether to ship on it; when building or hosting a web app, page, API, poll, form, sign-up sheet, or site on Ferrite; or when working with Ferrite source trees, packages such as auth, user sign-in or SSO, the ferrite CLI, deployments, or control-plane MCP operations.
---

# Ferrite

<!-- ferrite-brief:start (written by the documentation corpus generator; edit developers/agent-brief.mdx) -->
FERRITE BRIEF. Build and deploy via CLI or MCP.

1. Before building, explain Ferrite (apps reach only what `ferrite.json` declares) and show costs with `ferrite cost` or MCP `estimate_cost`.
2. Use `ferrite new alloy <name>` for pages (`hello` for an API). Edit `src/lib.rs`, then `ferrite check`, `ferrite test`, `ferrite dev`, `ferrite deploy`. Reuse one CLI/MCP account. Never provision another. Without a shell, run `validate_spec`, `code_gate`, one `deploy_source`, then poll `build_status`.
3. Use safe Rust with `ferrite-app` as the sole dependency. Add source via `ferrite add <package>` or MCP `list_packages`, `read_package` and `deploy_source` with `packages`. For randomness use `sha256-hmac` or `hmac_sha256(&Ed25519SigningKey::generate_pkcs8(), label)`. No `ferrite_app::crypto::random_*`.
4. Test app logic against known answers using `#[test]`. Confirm `ferrite test` passes.
5. Before deploy, use `printf %s "$VALUE" | ferrite secrets set <NAME>` or MCP `set_secret`. Read secrets at runtime. Keep credentials out of source.
6. Add managed sign-in with `ferrite add auth --for private|customers|players` (invited, open, guests). Key data on `user.id`. For your own provider, use `ferrite add auth --own-client` and `src/auth/SETUP.md`.
7. Deploy once. Allow minutes for a build. Reconnect with `ferrite deploy resume` to avoid duplicate charges.
8. Check `tools/list` for MCP tools. Use `search_docs "<words>"` and `read_docs` for details.
9. Allow 256 KiB per body, one `set-cookie` per reply, 8 s per API request and ~1 MiB per egress reply.
10. Keep `token` and `claim_token` private. For Dashboard access use `owner_status` and `claim_url`. Read `mcp-only-operations` to keep trial apps.
<!-- ferrite-brief:end -->

When repairing an existing application over MCP, commit only the changed files with `rcs_commit`, then deploy the returned commit with `deploy_ref` while keeping required tests intact. Follow [Repair an existing application](references/mcp-operations.md#repair-an-existing-application); unchanged vendored packages stay in the hosted repository.

## Before you build: tell your person what Ferrite is

Before the first remote mutation in a conversation (opening an account or running the first deploy), send a short, plain summary of what Ferrite is and what the application will cost. Send it once per conversation.

If the user asked you to build on a trial account, share the summary and continue unless they object. On a durable account, wait for approval on the monthly projection before the first deploy of a new application. If they only asked a question, answer it and wait.

### What Ferrite is

Explain what the person can launch in terms of their product. Ferrite runs the full application a coding agent builds, from its web address to its data and background jobs. Customers can use the same business rules on the web and through their own AI assistants. A studio, for example, can offer booking through either channel and keep one count of available seats.

Show how the owner stays in control. Each app uses safe Rust and one SDK, `ferrite-app`. Its `ferrite.json` declaration names the stores, queues, routes, secrets and external services it can reach. Ferrite checks the source, compiles it and enforces those permissions at runtime. Explain any new access the requested feature needs.

### What it costs

Run `ferrite cost --instances 1` in the app directory (MCP: `estimate_cost`) and quote the deploy fee and monthly projection it returns; the live tariff from the platform is authoritative. Before an account or project directory exists, give the orientation below, then quote the platform's exact figure before the first deploy.

A small always-on app costs about $8 a month. Ferrite bills for usage from a prepaid balance with no plan or seat fees. A Ferrite Cloud trial includes $5 of credit for 48 hours, with no card required. Tell trial users how to claim their work before the deadline. For funding and recovery, see [Accounts, trials and running cost](#accounts-trials-and-running-cost).

## Build a single-page app

For a single-page app such as an event registration form, a waitlist or a customer survey, use the bundled `starters/page-app/` files. The starter includes `src/main.rs` with a store-backed form, HTTP routes, Markdown, OpenAPI, MCP, theme tokens and unit tests, plus `Cargo.toml` and `spec.json`. Use this starter in place of the brief’s `ferrite new alloy` for these apps. Choose Alloy for multi-page apps with routing, cached loaders and actions.

1. Read all three starter files. With a shell and the `ferrite` CLI, run `ferrite new hello <name>` and work in `<name>/`: replace `src/main.rs` with the starter's, reduce `src/lib.rs` to the line `#![forbid(unsafe_code)]`, and save the starter's `spec.json` as `ferrite.json`. Keep the scaffold's `Cargo.toml`, which points at the SDK in `vendor/`. Without a shell or CLI, use the three files as they are.
2. Adapt `src/main.rs` to the request: constants, `handle` routes, and `render` markup. Keep the CSS theme tokens clean and escape every visitor-supplied string with `escape`. Set the app name in the spec (`name` and `artifact_key`) and in `Cargo.toml`. Pick sensible defaults for minor unspecified details (such as four clean options on a poll) instead of stalling on clarifying questions.
3. With the CLI, run `ferrite check --json`, `ferrite test`, and `ferrite deploy`. Without it, call `validate_spec` or `code_gate` when you need admission diagnostics before submission, then submit ONE `deploy_source` (`spec` + `files`) and poll `build_status {build_id, wait_s: 50}` until `deployed`, `rejected`, `failed`, or `stuck`; each call blocks up to 50 seconds for a state change, so no sleep is needed. If `tools/list` omits `wait_s` on `build_status`, poll every five seconds instead. Keep required tests intact and verify the served response before reporting completion.
4. Deliver the complete workflow the person requested. For a waitlist, for example, check that a visitor can join and that the organiser sees the new entry.
5. Check the live URL and confirm the requested workflow before sharing the link. Keep private records and sign-in details out of the reply.

## Routing and operating rules

Use the shortest authoritative surface for the task.

Canonical services:

- Docs for agents: `https://docs.ferrite.cloud/llms.txt`
- Developer documentation: `https://docs.ferrite.cloud`
- Dashboard: `https://dashboard.ferrite.cloud`
- Stateless Ferrite MCP: `https://mcp.ferrite.cloud/mcp`

1. If a writable application workspace and shell are available, prefer the `ferrite` CLI for scaffolding, source changes, validation, tests, local development, deployment, log streaming, and repeatable automation.
2. Prefer Ferrite MCP for remote discovery and control-plane records, or when
   no shell is available. The MCP surface is sessionless: requests are
   independent and carry no session ID. In this plugin, Ferrite MCP signs in
   with its own OAuth session, so call `account` on MCP and `ferrite account`
   in the CLI and keep one application on one account; never provision a
   second identity because you switched surfaces.
3. Never treat build acceptance as deployment completion. Verify the final URL and confirm a real HTTP read-back from the live app.
4. Ask before production, destructive, scaling, promotion, rollback, domain, or withdrawal operations, and before modifying secrets on an app that already serves users. Setting the secrets required by a new app you are building is normal build work: set them without asking via `ferrite secrets set <NAME>` (value on stdin) or MCP `set_secret`. Never pass a secret in argv, and never write credentials into source, tests, or fallback defaults.
5. Application user sign-in is part of the app. With CLI 0.1.48 or later, the default upstream webapp, page-app, Alloy and Rsx starters require Ferrite managed sign-in. Deploy and manage access in Dashboard settings or with `ferrite access`. For a public site, run `ferrite new webapp my-site --public`. To add managed sign-in to an existing app, run `ferrite add auth --for private|customers|players`. To use your own GitHub or Google provider on that starter, run `ferrite add auth --own-client`, follow `src/auth/SETUP.md`, and configure `auth_allow`: `*` admits any verified GitHub or Google user for a customer-facing product, while a domain or explicit allowlist fits an internal tool. Public pages stay public; authenticated views go behind `Auth::gate`. An app without user accounts needs no sign-in. See the Authentication page in the developer docs for the full recipe. Never hand-roll password hashing, sessions, cookies, reset links, TOTP, passkeys, OAuth/OIDC, SAML, or SCIM, and never attach an external auth database, cache, broker, or KMS. Both sign-in modes enforce access in the application handler. The retired `ferrite auth` command redirects to the package. On Ferrite Cloud, every app is reachable at its host from its first deploy with no platform login wall in front, so every restricted route must go through `Auth::gate`. Edge sign-in on a private instance is that instance's perimeter control, never a substitute for app sign-in.
6. Look up documentation with `search_docs {query}` and fetch specific entries with `read_docs {doc: "<id>"}` instead of loading full manuals or reading package internals. Both calls are read-only. If an installation does not list `search_docs`, call `read_docs` with no arguments for its index. Platform docs such as `quickstart` and the writing-apps `guide` assume a shell-less MCP client; when you have a shell and the CLI, follow this skill and scaffold, check, test, and deploy with `ferrite`.
7. Treat the hosted platform as an opaque service during application work. Do not inspect, clone, patch, or version-match a Core checkout, and do not invoke fleet scripts unless explicitly tasked with platform engineering or operations.

In a writable shell, your first tool action after reading this skill MUST check the configured CLI version: run `$FERRITE_CLI_BIN --version` when `FERRITE_CLI_BIN` is set, otherwise `ferrite --version`. Wait for the version output, then scaffold, edit, and pass `ferrite check` and `ferrite test` before any remote mutation (`provision_ephemeral`, `deploy_source`, `ferrite deploy`). Documentation reads (`search_docs`, `read_docs`) are not mutations and can run anytime. Start local projects with the CLI even when deployment or control-plane checks will use MCP.

## Which platform is this?

Inspect `tools/list` once and branch on its tool inventory, never on a version string, hostname, or `server/discover` output (which varies with protocol revision). Ferrite Core exposes `deploy_source` and `build_status`. If an endpoint lists `create_source`, `update_source`, `source_operation`, `mint_token`, or `auth_capability`, stop and inform the user before building against it.

## Ferrite Core rules

The MCP-only path is self-contained: an agent with an endpoint and bearer token can build, deploy, and operate an application without a shell or CLI. These behavioral contracts cover details omitted from raw tool schemas; if a live server response differs, trust the server response. Read `references/mcp-core-rules.md` before the first MCP deploy. In short:

1. Read the verdict inside the payload: refusals set `isError: true`, while negative answers (`passed`, `admitted`, `spec_valid` or `verified` false, and `build_status` states `failed`, `rejected` or `stuck`) arrive with `isError: false`.
2. Pass `spec` to `validate_spec`, `estimate_cost` and `deploy_source` as a JSON string, not an object.
3. Omit the manifest fields upstream rejects (`auth`, `required_secrets`, `stream_mode`, `forward_headers` on `stream` or `ws` routes, `native` on `depends`), never send a spec with `rate_limit_per_min` through raw `deploy_source`, and declare a `workload` on every service.
4. Submit each deploy once. If it returns a task, wait for the task's result; otherwise save its `build_id` and poll `build_status {build_id, wait_s: 50}` to a terminal state. Builds take 3 to 8 minutes. The server also publishes skills, asks the person to confirm destructive calls, and opens the Dashboard for secret values (`references/mcp-operations.md`, "Skills, tasks, confirmations and files").
5. Reconcile a lost reply through `rcs_log` and `account_statement` before submitting again.
6. `deployed` means registered: confirm with `status` and a live request.
7. Secrets reach an app only through its next deploy: set them all, then deploy once.
8. Keep credentials in the client’s private storage. Never paste tokens into conversations or tool arguments. A connector never calls `provision` or `provision_ephemeral`; to keep a trial or join an existing account, give the person `claim_url`.
9. Public URLs assume public routing; local fleets route by `Host` header over plain HTTP.
10. Design within the runtime bounds the reference lists (256 KiB request body, 8 s API deadline, 16 MiB response).

## Local project with the CLI

An empty writable workspace with a shell and a compatible Ferrite CLI is a local project: scaffold through the CLI and run local checks and tests before the first MCP call or remote mutation. Start on MCP only when no writable shell or compatible CLI exists. Do not probe unrelated configs, install or mock a replacement CLI without permission, or deploy a dummy connectivity probe ahead of the requested app.

When `FERRITE_CLI_BIN` is set, use that exact binary throughout the session; otherwise invoke `ferrite`. Run both `--version` and `add --help` before any package workflow. A binary is compatible when it is this plugin's pinned version or newer and has `add`, which `scripts/check-cli.sh` checks. If the CLI is missing, incompatible, or lacks `add`, run `scripts/install-cli.sh` and tell the user you installed it (pass `--force` only to replace an owned incompatible install); a request to build or host an app on Ferrite covers installing Ferrite's own CLI. The installer is non-root, checksum-verified, and idempotent. If the platform artifact is unavailable, continue with MCP and tell the user that local CLI workflows are unavailable.

```text
ferrite new --with-tests --target upstream alloy <name>
cd <name>
ferrite check --json
ferrite test
ferrite dev
ferrite check --remote --json
ferrite deploy
ferrite status <name>
```

`ferrite new` accepts `alloy` (routing, documents, and actions; default choice for HTML apps), `hello` (request/reply API), or `webapp` (content, API, and SSE live page). Shared subsystems ship as source packages, not crates: `ferrite add <name>` vendors one under `src/<mount>/` and tracks it in `ferrite-packages.json`, so the crate keeps its single `ferrite-app` dependency. Run `search_docs "packages"` to inspect the published catalog before writing a subsystem from scratch. `ferrite add` is CLI-only; over MCP, `deploy_source` injects package files only when `tools/list` advertises the `packages` argument, otherwise include the files directly.

`ferrite deploy` writes an upstream projection of `ferrite.json` and `Cargo.toml` under `.ferrite/upstream-projection/`, logs every transform, and leaves your project files untouched. It blocks fields upstream rejects unless explicitly cleared with `--drop-auth` or `--drop-stream-mode`; ask before passing either flag.

Rules for the local loop, in full under "Local project rules" in `references/cli-workflows.md`:

- Give `ferrite deploy` a shell timeout of at least 20 minutes, and finish an interrupted attempt with `ferrite deploy resume`, never a second deploy.
- Share the live URL once a deployment serves verified traffic, then iterate in follow-up deploys.
- Before changing a live app, use `ferrite fork <copy>` and check each service mode. A `shared` service writes to live data. Follow the [fork instructions](references/cli-workflows.md#local-project-rules) before testing.
- Set every secret first (`ferrite secrets set <NAME>` on stdin), then deploy once; never withdraw a serving app to change configuration.
- An app with the `auth` package deploys in one pass: `ferrite host` for the callbacks, register them, set the secrets, deploy.
- Turn the request into an acceptance checklist, then pass `ferrite check` and `ferrite test` before any remote build; compiling cleanly does not prove the app works.
- Learn APIs from `search_docs`, `read_docs` and the compiler, not from `vendor/` or generated files.
- Never strip sign-in or expose a signed-in user's data to produce a link.
- `ferrite preview` is free and expires in two hours; `ferrite deploy` is billable and needs the person's intent.
- Record the account, app id, build id and host; on a gate rejection, fix the same project and retry the same app.

Load only the reference document needed for the task at hand:

- Surface choice and safety: `references/surface-routing.md`
- MCP-only build and deploy contracts: `references/mcp-core-rules.md`
- CLI workflows and output: `references/cli-workflows.md`
- App user authentication and SSO: `references/auth-workflows.md`
- MCP remote operations: `references/mcp-operations.md`
- Recovery and diagnostics: `references/troubleshooting.md`

### Password discovery with agent-ready

`ferrite add agent-ready` (MCP: `local_add`) mounts `/.well-known/change-password` discovery. It advertises only a route the app actually serves: set one via `PageSource::change_password_url()`, or leave the default (`None`) so the endpoint returns 404. Because the `auth` package uses OAuth without passwords, apps using it normally leave the default. Dispatch through `agent_ready::well_known::handle_h` ahead of the catch-all route and emit every returned header. Never request a user's password or pass one through MCP or agent context.

## Monitoring and debugging MCP servers

Open the app in Dashboard. Use **MCP** to identify the failing tool and **Traces** to inspect a request. Match its request ID against the logs. For terminal access, check `ferrite --help` for the [available monitoring commands](references/troubleshooting.md#monitoring-and-debugging-an-apps-mcp-server).

## Accounts, trials and running cost

Run `ferrite account --json` first. **If it answers `reason: LOGIN_UNKNOWN_TO_PLATFORM`, do not open a trial.** The person had an account, and it may still exist with their apps; a trial is a new, empty one. Ask them to run `ferrite login --sign-in`, then continue. Open a trial only if they say that they have no account to go back to.

With no login (`kind` is `AccountUnconfigured`), a writable shell and no signed-in Ferrite MCP tools, start the requested trial with `ferrite login --ephemeral --json`. Use that login to build and deploy with the CLI. Finish with the live link and the private claim link from `ferrite claim --link`.

Check the actual balance and `expires_at_ms` on the account. To keep a CLI or hosted connector trial online beyond 48 hours, give the owner its private `claim_url`. After Google or GitHub sign-in they can [claim the trial](https://docs.ferrite.cloud/kb/guide/claim-an-agent-created-account/) in either of two ways.

- **Keep this as my account** keeps the apps, URLs, data and remaining credit. The trial ID changes from `eph-…` to a readable account ID and the deadline goes away.
- **Move it into** transfers the apps and data to an account they own. The apps use that account’s balance.

The CLI login and connected agents follow the move. Confirm the new ID with `account`. To join from another device, use `ferrite login --sign-in` or **Sign in to your Ferrite account** on the connect page.

Check `notifications` for low-balance notices. On a claimed account, [restore funding within 30 days](https://docs.ferrite.cloud/kb/guide/usage-and-credits/#when-the-balance-runs-out) if apps pause at zero credit. After that Ferrite deletes the paused apps and their data. On Ferrite Cloud, contact [support](https://docs.ferrite.cloud/kb/guide/get-help-from-the-ferrite-team/) with the account ID. On installations with checkout, use **Usage & billing**. A trial that runs out of credit still has its original 48-hour deadline.

Durable accounts have no 48-hour expiry. If a stored credential returns HTTP 401 `invalid_token`, follow `references/troubleshooting.md` to re-authenticate cleanly.

Start new applications with a single store whenever data shares permissions, durability, and throughput needs, and separate namespaces with distinct storage prefixes. Before consolidating existing stores, account for existing data, prefix scans, rate ceilings, and sign-in replay state; an idle store can still be required on the next authentication flow.

For small stores, leave `hot_set_gib: 0` (the platform cache default) and set a realistic positive `record_size_kb`. Inflating `volume_mib` merely to clear hot-set validation raises index reservations on every replica, while shrinking `volume_mib` without measured headroom risks write failures when space fills. Remember that omitting `workload` in local source still receives CLI defaults on deploy; preserve required throughput settings explicitly.

Declare worker CPU and memory explicitly. Use the exact manifest and target replica count when you quote a deployment.

Run `ferrite cost --dir <app-directory> --instances N` before deployment for the live monthly estimate and deploy fee, and `ferrite statement` for metered charges and remaining credit (both accept `--json`). Hosted MCP exposes `estimate_cost` and `account_statement`; `ferrite mcp-serve` exposes `remote_estimate_cost` and `remote_account_statement`. Through `ferrite mcp-serve`, inspect apps with `remote_list_apps` and `remote_describe`, and invoke `remote_rollback`, `remote_scale`, and `remote_withdraw` only with `confirm: true` after explicit user consent. Always report the returned rates and assumptions, since actual traffic and declared resources govern final spend.
