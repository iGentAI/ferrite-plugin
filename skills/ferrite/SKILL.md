---
name: ferrite
description: Build, verify, deploy, clone and operate applications on Ferrite, the cloud for software written with AI agents. Use when someone asks what Ferrite is, what an application costs, or whether to ship on it; when building or hosting a web app, page, API, poll, form, sign-up sheet, or site on Ferrite; when copying a live app with its data; or when working with Ferrite source trees, packages such as auth, user sign-in or SSO, the ferrite CLI, deployments, or control-plane MCP operations.
---

# Ferrite

<!-- ferrite-brief:start (written by the documentation corpus generator; edit developers/agent-brief.mdx) -->
FERRITE BRIEF. Build, deploy and operate applications on Ferrite Cloud with the CLI or MCP.

1. Before the first deployment, tell the user which services, outbound hosts and access `ferrite.json` declares, and what the application is expected to cost (`ferrite cost` or MCP `estimate_cost`).
2. Use `ferrite new alloy <name>` for pages (`hello` for an API). Edit `src/lib.rs`, then `ferrite check`, `ferrite test`, `ferrite dev`, `ferrite deploy`. Reuse one CLI/MCP account; never provision another. Without a shell: `validate_spec`, `code_gate`, one `deploy_source`, then follow the returned task with `tasks/get` or its build ID with `build_status`.
3. Write safe Rust with `ferrite-app` as the sole dependency. Add source with `ferrite add <package>` or MCP `list_packages`, `read_package` and `packages` on `deploy_source`. Random tokens: `packages: ["sha256-hmac"]`.
4. Test app logic with `#[test]`; pass `ferrite test`.
5. Before deploy, set secrets with `printf %s "$VALUE" | ferrite secrets set <NAME>` or MCP `set_secret`. Read them at runtime; keep them out of source.
6. Sign-in: `ferrite add auth --for private|customers|players` (invited, open, guests). Key data on `user.id`. Own provider: `--own-client` and `src/auth/SETUP.md`.
7. Deploy once; builds take minutes. Reconnect with `ferrite deploy resume` to pay once.
8. Details: `tools/list`, `search_docs "<words>"`, `read_docs`.
9. Request bodies hold 256 KiB; raise with `max_body_bytes`. Budget 8 s per API request and memory for large replies (`limits`).
10. Keep `token` and `claim_token` private. Dashboard access: `owner_status`, `claim_url`. To keep a trial, read `mcp-only-operations`.
<!-- ferrite-brief:end -->

When repairing an existing application over MCP, commit only the changed files with `rcs_commit`, then deploy the returned commit with `deploy_ref` while keeping required tests intact. Follow [Repair an existing application](references/mcp-operations.md#repair-an-existing-application); unchanged vendored packages stay in the hosted repository.

## Before you build: explain the platform and its cost

Before the first remote mutation in a conversation (opening an account or running the first deploy), send a short summary of the platform features the application will use and what it will cost. Send it once per conversation.

If the user asked you to build on a trial account, share the summary and continue unless they object. On a durable account, wait for approval on the monthly projection before the first deploy of a new application. If they only asked a question, answer it and wait.

### What Ferrite is

Ferrite is the cloud for software written with AI agents. It runs native Rust services beside their own database, transactional store, queues, streams and object storage. Choose the points below that matter to the application, and explain each through its mechanism:

- **Permissions in one manifest.** `ferrite.json` declares the application's stores, queues, routes and outbound destinations, and the platform enforces it at run time. An agent can change application code freely, but giving that code a new service or destination requires a change to the manifest, which the owner can review. Secrets are set separately and stay out of the source.
- **Verified, isolated builds.** Ferrite compiles the application and its packages from source, offline, in safe Rust, and checks the build against its digest before every start. Each instance runs with an unprivileged identity, a read-only root, a syscall filter and no routed network interface, and reaches its services with capability tokens signed with Ed25519 and ML-DSA-87.
- **Consistent clones.** `ferrite fork <copy>` captures the database, transactional records, queues, streams and objects at a single timestamp, without pausing writes. The snapshot respects cause and effect across services, so it never holds an effect without its cause. Use a clone to rehearse a migration on production data, to give each agent its own environment, or to open the data as it was up to 14 days back, while every service still retains that moment.
- **Strong consistency and durability.** Database reads are linearizable by default. Transactions are atomic across up to 16,384 keys. Every write is on disk on a majority of three replicas before it's confirmed, so the recovery point objective is zero.
- **Sizing from requirements.** State requests per second, latency and failure domain in `serves`, and a monthly compute cap in `monthly_nte_usd`. Ferrite derives the instance size for the quote, admission and the kernel limits, and refuses a load that the cap can't cover.
- **Scale to zero with open connections.** Instances lease requests from a replicated queue. With `hibernate` on a route, WebSockets and event streams stay connected while the application is at zero instances.
- **MCP for the product itself.** The `agent-ready` package serves an application's operations over MCP through the same handlers and access rules as its HTTP API.

High availability, autoscaling, zero-downtime releases and custom domains are included.

When a feature needs new access, say what it is for as you add it to `ferrite.json`. Before a release that removes or renames a data service, show the owner the exact service names and the running generation that MCP `removed_services` returns, and get their consent: that release deletes the service with its data. Ferrite checks the names and the generation again when it commits the release. It refuses a change of `primitive` under an existing name.

### What it costs

Run `ferrite cost --instances 1` in the app directory (MCP: `estimate_cost`) and quote the deploy fee and monthly projection it returns, which use the platform's live tariff. Before an account or project directory exists, give the orientation below, then quote the exact figure before the first deploy.

A small always-on app costs about $8 a month. Ferrite bills for usage from a prepaid balance with no plan or seat fees. A Ferrite Cloud trial includes $5 of credit for 48 hours, with no card required. Show trial users how to claim their work within those 48 hours. For funding and recovery, see [Accounts, trials and running cost](#accounts-trials-and-running-cost).

## Build a single-page app

For a single-page app such as an event registration form, a waitlist or a customer survey, use the bundled `starters/page-app/` files. The starter includes `src/main.rs` with a store-backed form, HTTP routes, Markdown, OpenAPI, MCP, theme tokens and unit tests, plus `Cargo.toml` and `spec.json`. Use this starter in place of the brief’s `ferrite new alloy` for these apps. Choose Alloy for multi-page apps with routing, cached loaders and actions.

The bundled poll accepts anonymous requests. For a page restricted to invited users, start with `ferrite new page-app <name>`. For public registration, protect the organiser's view with managed sign-in.

1. Read all three starter files. With a shell and the `ferrite` CLI, run `ferrite new hello <name>` and work in `<name>/`: replace `src/main.rs` with the starter's, reduce `src/lib.rs` to the line `#![forbid(unsafe_code)]`, and save the starter's `spec.json` as `ferrite.json`. Keep the scaffold's `Cargo.toml`, which points at the SDK in `vendor/`. Without a shell or CLI, use the three files as they are.
2. Adapt `src/main.rs` to the request: constants, `handle` routes, and `render` markup. Keep the CSS theme tokens clean and escape every visitor-supplied string with `escape`. Set the app name in the spec (`name` and `artifact_key`) and in `Cargo.toml`. Choose defaults for minor details, such as four options on a poll, and continue.
3. With the CLI, run `ferrite check --json`, `ferrite test`, and `ferrite deploy`. Without it, call `validate_spec` or `code_gate` when you want admission diagnostics first, then submit `deploy_source` (`spec` + `files`) once and poll `build_status {build_id, wait_s: 50}` until `deployed`, `rejected`, `failed`, or `stuck`. Each call waits up to 50 seconds for a state change. If `tools/list` omits `wait_s` on `build_status`, poll every five seconds.
4. Deliver the complete workflow the person requested, with its tests passing. For a waitlist, for example, check that a visitor can join and that the organiser sees the new entry.
5. Open the live URL, confirm that workflow, then share the link. Keep private records and sign-in details out of the reply.

## Routing and operating rules

- Docs for agents: `https://docs.ferrite.cloud/llms.txt`
- Developer documentation: `https://docs.ferrite.cloud`
- Dashboard: `https://dashboard.ferrite.cloud`
- Stateless Ferrite MCP: `https://mcp.ferrite.cloud/mcp`

1. If a writable application workspace and shell are available, use the `ferrite` CLI for scaffolding, source changes, validation, tests, local development, deployment, log streaming, and repeatable automation.
2. Use Ferrite MCP for remote discovery and control-plane records, or when
   no shell is available. The MCP surface is sessionless: requests are
   independent and carry no session ID. In this plugin, Ferrite MCP signs in
   with its own OAuth session, so call `account` on MCP and `ferrite account`
   in the CLI and keep one application on one account; never provision a
   second identity because you switched surfaces.
3. A deployment is complete when the live app answers. Open the final URL and read back a real HTTP response before you report success.
4. Ask before production, destructive, scaling, promotion, rollback, domain, or withdrawal operations, and before modifying secrets on an app that already serves users. Setting the secrets required by a new app you are building is normal build work: use `ferrite secrets set <NAME>` (value on stdin) or MCP `set_secret`. Keep credentials there and out of argv, source, tests and fallback defaults.
5. Projects that `ferrite new` creates from `webapp`, `page-app`, `alloy` or `rsx` come with Ferrite managed sign-in. Deploy, then manage access in Dashboard settings or with `ferrite access`. For a public site, run `ferrite new webapp my-site --public`. To add managed sign-in to an existing app, run `ferrite add auth --for private|customers|players`. To use your own GitHub or Google provider on a public starter, run `ferrite add auth --own-client`, follow `src/auth/SETUP.md`, and configure `auth_allow`: `*` admits any verified GitHub or Google user for a customer-facing product, while a domain or explicit allowlist fits an internal tool. An app answers at its public address from its first deploy, so place every restricted route behind `Auth::gate`. Let the package own sign-in, sessions, cookies and OAuth, with accounts in the app's own store. If the person asks for passwords, passkeys, SAML or SCIM, look up the current options with `search_docs` before writing any. `ferrite add auth` replaces the older `ferrite auth` command. See `references/auth-workflows.md`.
6. Look up documentation with `search_docs {query}` and fetch one entry with `read_docs {doc: "<id>"}`. If an installation does not list `search_docs`, call `read_docs` with no arguments for its index. Platform docs such as `quickstart` and the writing-apps `guide` are written for MCP clients without a shell; with a shell and the CLI, follow this skill.
7. Ferrite runs the platform for you. Work from the app's source, the CLI and the MCP tools; application work never needs access to the platform's own source or servers.

In a writable shell, your first tool action after reading this skill MUST check the configured CLI version: run `$FERRITE_CLI_BIN --version` when `FERRITE_CLI_BIN` is set, otherwise `ferrite --version`. Wait for the version output, then scaffold, edit, and pass `ferrite check` and `ferrite test` before any remote mutation (`provision_ephemeral`, `deploy_source`, `ferrite deploy`). Documentation reads (`search_docs`, `read_docs`) can run anytime. Start local projects with the CLI even when deployment or control-plane checks will use MCP.

## Which platform is this?

Inspect `tools/list` once and branch on its tool inventory. Ferrite's MCP server lists `deploy_source` and `build_status`, and this skill applies to it. If an endpoint lists `create_source`, `update_source`, `source_operation`, `mint_token`, or `auth_capability`, stop and ask the user for the Ferrite endpoint.

## Rules for MCP deploys

An agent with an MCP connection can build, deploy and operate a whole application from the conversation. Read `references/mcp-core-rules.md` before the first MCP deploy, and trust the live server response wherever it differs. In short:

1. Read the verdict inside the payload: refusals set `isError: true`, while negative answers (`passed`, `admitted`, `spec_valid` or `verified` false, and `build_status` states `failed`, `rejected` or `stuck`) arrive with `isError: false`.
2. Pass `spec` to `validate_spec`, `estimate_cost` and `deploy_source` as a JSON string.
3. Declare a `workload` only for a service that needs more than the default (small apps need none). Leave out the fields admission rejects (`auth`, `required_secrets`, `stream_mode`, `forward_headers` on `stream` or `ws` routes, `native` on `depends`). Keep any `rate_limit_per_min` and deploy that spec through the CLI, which confirms gateway enforcement first.
4. Submit each deploy once. The answer is a task, whose result you wait for, or `BuildStarted`, whose `build_id` you save and poll with `build_status {build_id, wait_s: 50}` to a terminal state. Either means that the submission was accepted. A first `deploy_source` runs the required tests itself; `test_ref` gives a separate verdict on a committed revision. Builds take 3 to 8 minutes. The server also publishes skills, asks the person to confirm destructive calls and a new or increased estimate above $50 a month, and opens the Dashboard for secret values (`references/mcp-operations.md`, "Skills, tasks, confirmations and files").
5. If a reply is lost, call `app_deploys` with the app's name. Match the request time and submitted revision, then follow the original `build_id` with `build_status`. If deployment records are unavailable, check `rcs_log` and `account_statement`. Resolve an uncertain result before submitting again, so you pay for one build.
6. `deployed` means registered. Call `status` until `observed_generation` matches the new generation, `running` reaches `desired` and `last_error` is empty, then send a live request. A scaled-to-zero app starts when its address is requested.
7. Secrets reach an app through its next deploy: set them all, then deploy once.
8. Keep credentials in the client’s private storage, out of conversations and tool arguments. A connector already has its account, so it never calls `provision` or `provision_ephemeral`; to keep a trial or join an existing account, give the person `claim_url`.
9. Public URLs use public routing; local fleets route by `Host` header over plain HTTP.
10. Design within the runtime bounds the reference lists (256 KiB request body by default, 8 s API deadline, 16 MiB response).

## Local project with the CLI

An empty writable workspace with a shell and a compatible Ferrite CLI is a local project: scaffold through the CLI and run local checks and tests before the first MCP call or remote mutation. Make the requested app your first deploy.

When `FERRITE_CLI_BIN` is set, use that exact binary throughout the session; otherwise invoke `ferrite`. Run both `--version` and `add --help` before any package workflow. A binary is compatible when it is this plugin's pinned version or newer and has `add`, which `scripts/check-cli.sh` checks. If the CLI is missing, older, or lacks `add`, run `scripts/install-cli.sh` and tell the user you installed it (pass `--force` only to replace an owned incompatible install); a request to build or host an app on Ferrite covers installing Ferrite's own CLI. The installer is non-root, checksum-verified, and idempotent. If the platform artifact is unavailable, continue with MCP and tell the user you are building without the local CLI.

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

`ferrite new` accepts `alloy` (routing, documents and actions; the default choice for HTML apps), `page-app` (one page with a stored form, in one Rust file), `hello` (request/reply API), `webapp` (content, an API and a live page over SSE) and `rsx` (file-based routes and `.rsx` templates). Shared subsystems ship as source packages: `ferrite add <name>` vendors one under `src/<mount>/` and tracks it in `ferrite-packages.json`, so the crate keeps its single `ferrite-app` dependency. Run `search_docs "packages"` before writing a subsystem from scratch. Over MCP, pass `packages` to `deploy_source` when `tools/list` advertises it, otherwise include the files directly.

`ferrite deploy` writes the `ferrite.json` and `Cargo.toml` that it submits under `.ferrite/upstream-projection/`, logs every transform, and leaves your project files untouched. Ask the person before passing `--drop-auth` or `--drop-stream-mode`, which remove a field from the deployed manifest.

Rules for the local loop, in full under "Local project rules" in `references/cli-workflows.md`:

- Give `ferrite deploy` a shell timeout of at least 20 minutes, and finish an interrupted attempt with `ferrite deploy resume`, which follows the build you already paid for.
- Share the live URL once a deployment serves verified traffic, then iterate in follow-up deploys.
- Try a big change on a clone of the live app: run `ferrite fork <copy>`, which gives the clone its own data. Follow the [fork instructions](references/cli-workflows.md#local-project-rules).
- Set every secret first (`ferrite secrets set <NAME>` on stdin), then deploy once. Keep a serving app online while you change its configuration.
- An app with the `auth` package deploys in one pass: `ferrite host` for the callbacks, register them, set the secrets, deploy.
- Turn the request into an acceptance checklist, then pass `ferrite check` and `ferrite test` before any remote build.
- Learn APIs from `search_docs`, `read_docs` and the compiler.
- Keep sign-in in place on every version you share, so each user's data stays theirs.
- `ferrite preview` is free and expires in two hours; `ferrite deploy` is billable and needs the person's intent.
- Record the account, app id, build id and host; on a gate rejection, fix the same project and retry the same app.

Load only the reference document needed for the task at hand:

- Surface choice and safety: `references/surface-routing.md`
- MCP-only build and deploy contracts: `references/mcp-core-rules.md`
- CLI workflows and output: `references/cli-workflows.md`
- App user authentication and SSO: `references/auth-workflows.md`
- MCP remote operations: `references/mcp-operations.md`
- Recovery and diagnostics: `references/troubleshooting.md`

## Monitoring and debugging MCP servers

Open the app in Dashboard. Use **MCP** to identify the failing tool and **Traces** to inspect a request. Match its request ID against the logs. For terminal access, check `ferrite --help` for the [available monitoring commands](references/troubleshooting.md#monitoring-and-debugging-an-apps-mcp-server).

## Accounts, trials and running cost

Run `ferrite account --json` first. **If it answers `reason: LOGIN_UNKNOWN_TO_PLATFORM`, ask the person to run `ferrite login --sign-in`,** which takes them back to their own account and apps, then continue. A trial is a new, empty account: open one only if they say they have no account to go back to.

With no login (`kind` is `AccountUnconfigured`), a writable shell and no signed-in Ferrite MCP tools, start the requested trial with `ferrite login --ephemeral --json`. Use that login to build and deploy with the CLI. Finish with the live link and the private claim link from `ferrite claim --link`.

Check the actual balance and `expires_at_ms` on the account. To keep a CLI or hosted connector trial online beyond 48 hours, give the owner its private `claim_url`. After Google or GitHub sign-in they can [claim the trial](https://docs.ferrite.cloud/kb/guide/claim-an-agent-created-account/) in either of two ways.

- **Keep this as my account** keeps the apps, URLs, data and remaining credit. The trial ID changes from `eph-…` to a readable account ID and the deadline goes away.
- **Move it into** transfers the apps and data to an account they own. The apps use that account’s balance.

The CLI login and connected agents follow the move. If an agent asks you to sign in again, connect it to the new account. Confirm the new ID with `account`. To join from another device, use `ferrite login --sign-in` or **Sign in to your Ferrite account** on the connect page.

Check `notifications` for low-balance notices so the owner can add credit before the balance runs out. On a claimed account, apps pause at zero credit and Ferrite keeps them and their data for 30 days, then deletes them. [Add funds within those 30 days](https://docs.ferrite.cloud/kb/guide/usage-and-credits/#when-the-balance-runs-out) to bring them back. To add credit: open **Usage & billing** in the Dashboard. If card checkout isn't offered there, email support with your account ID. MCP `billing_portal` returns the link. A trial keeps its 48-hour deadline whatever its credit.

If a stored credential returns HTTP 401 `invalid_token`, follow `references/troubleshooting.md` to sign in again.

Start new applications with a single store whenever data shares permissions, durability, and throughput needs, and separate namespaces with distinct storage prefixes. Before consolidating existing stores, account for existing data, prefix scans, rate ceilings, and sign-in replay state, which the next sign-in reads.

For small stores, leave `hot_set_gib: 0` (the platform cache default) and set a realistic positive `record_size_kb`. Size `volume_mib` from measured use, with headroom so writes keep succeeding; every replica reserves index space for it. The CLI fills in a `workload` when local source omits one, so state the throughput the app needs. Declare worker CPU and memory explicitly.

Run `ferrite cost --dir <app-directory> --instances N` before deployment for the live monthly estimate and deploy fee, using the exact manifest and replica count, and `ferrite statement` for metered charges and remaining credit (both accept `--json`). Hosted MCP exposes `estimate_cost` and `account_statement`; `ferrite mcp-serve` exposes `remote_estimate_cost` and `remote_account_statement`. Through `ferrite mcp-serve`, inspect apps with `remote_list_apps` and `remote_describe`, and invoke `remote_rollback`, `remote_scale`, and `remote_withdraw` with `confirm: true` after explicit user consent. Report the returned rates and assumptions with the quote; actual traffic and declared resources set the final spend.
