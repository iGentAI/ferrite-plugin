# CLI workflows

The `ferrite` CLI scaffolds an application, runs it against a local emulator of the data services, tests it, quotes its cost, deploys it and clones it with its data.

## Discover

Run `ferrite --help` and `<subcommand> --help` for the exact command surface; the installed binary is authoritative. Use `ferrite` for all application work; `ferritectl` is for platform operators.

## Create and develop

```sh
ferrite new --with-tests alloy my-app
cd my-app
ferrite check --json
ferrite test
ferrite dev
```

Choose `alloy` for a website with routes and actions, `page-app` for one page with a stored form, `hello` for a request/reply API or `webapp` for content, an API and a live page with SSE. Keep the default target. For an Rsx application, scaffold with `ferrite rsx new <name> --with-tests`, then use `ferrite rsx sync` and `ferrite rsx check` on the `app/` tree.

Add shared subsystems with `ferrite add <name>`, which vendors a registry source package under `src/<mount>/` and records it in `ferrite-packages.json`. Run `search_docs "packages"` or MCP `list_packages` (when present in `tools/list`) to browse published packages. Pass `--registry <url>` or `--path <checkout>` to select an alternate source, and `--force` to overwrite modified files (on its own, the command lists the files that differ and leaves your edits in place). The CLI verifies the registry index signature before writing any file and trusts the `https://packages.ferrite.cloud` signing identity (`key_id` `a2802db62e77cf7a`) automatically. If it reports `SIGNATURE CHECK FAILED` or an untrusted signer, stop and report it to security@ferrite.cloud, leaving `--allow-unsigned-registry` and `FERRITE_REGISTRY_KEYS` unset.

`ferrite dev` prints its local URL alongside Rust compilation, content refresh, restart, and readiness events. Its gateway binds `127.0.0.1`; use `ferrite preview` for a shareable address. When you name a `--port`, you get exactly that port or an error that it is in use. Pass `--json` for one lifecycle event per line. Keep the process attached: during an agent build, start it at most once, verify valid and invalid paths, and stop that exact process before deploying. On a compile error, edit the source and hot reload picks it up in the same server.

## Streaming replies

For SSE or WebSocket replies, import `ferrite_app::FramePublish` and invoke `frames.publish_frame(&frame).await` on the queue bound for `reply_to`. Send typed `StreamFrame` values; the SDK tracks sequence numbers and resolves uncertain publications before advancing to the next frame. Standard HTTP responses use the regular reply path. Send `done: true` as the last frame to close the stream. Run `ferrite twin` to compare a scaffold's SDK with the one bundled in the current CLI.

## Authenticate and deploy

```sh
ferrite account
ferrite check --target upstream --remote --json
ferrite cost --instances 1
ferrite deploy
ferrite status my-app
```

Share the monthly estimate and deploy fee returned by `ferrite cost` with the user before running `ferrite deploy` (`SKILL.md`, "Before you build"). The quote uses the connected installation's live tariff. Usage sets the actual charges, which draw from the prepaid balance; follow them with `ferrite statement`.

Keep the working account from `ferrite account`. If no login is configured, use `ferrite login --sign-in` for an existing account or `ferrite login --endpoint <url> --ephemeral` for a trial. Use `ferrite login --endpoint <url> --id <account>` for a new durable account or `ferrite login --credentials-file <path>` to import an owner-only TOML credential. Check the endpoint before changing a login.

`ferrite check --remote` executes the authoritative remote code and spec gates free of charge, while `ferrite check --target upstream` checks every manifest field and SDK symbol offline, against the release that Ferrite Cloud runs. `ferrite deploy` writes the `ferrite.json` and `Cargo.toml` that it submits under `.ferrite/upstream-projection/` (leaving your files untouched), submits source once via `deploy_source`, follows `build_status`, and waits on `status` until the new generation serves. It takes care of `required_secrets` for you, and asks for your consent (`--drop-auth` or `--drop-stream-mode`) before it leaves out `auth` or `stream_mode`. Check with the owner first, and keep sign-in in the app. For per-route limits, use the `http-route-budget` package. If a manifest carries `rate_limit_per_min`, keep it: the CLI holds the deploy until it has confirmed that the gateway enforces the limit. When the deploy finishes, fetch a live route yourself, then report success. An unchanged tree skips submission; pass `--force` to rebuild it. Deploy a local workspace through the CLI, one build at a time, since each submission charges a build.

Allow at least 20 minutes for `ferrite deploy` in a shell. Follow the original command through completion. If the command is interrupted, [resume the deployment](#local-project-rules) and it follows the build you already paid for.

## Observe and operate

Start in the app’s **MCP** and **Traces** tabs in Dashboard. For terminal options, check `ferrite --help` and the [monitoring guide](troubleshooting.md#monitoring-and-debugging-an-apps-mcp-server).

CLI read commands include `account`, `status <app>`, `logs <app>`, `usage [app]`, `host` (public origin and OAuth callbacks, known ahead of first deploy), `cost` (pre-deploy quote), `statement` (metered charges and remaining balance), `domains list` / `domains check` / `domains suggest <slug>`, `access show`, `connectors list`, and `apps list` / `apps search` / `apps describe`. Remote write commands are `deploy`, `preview`, `fork`, `withdraw <app>`, `domains add`, `secrets`, `access` (`set`, `add`, `remove`, `groups`, `invite`, `invitations`, `page`), `connectors` (`grant`, `revoke`), `apps` (`call`, `execute`, `resume`), `mcp login`, `tasks`, `claim`, and `ferrite rcs` (`clone`, `pull`, `checkout`, `status`, `commit`, `push`, `log`, `branch`, `branches`, `merge`, `land`, `remote`) for the hosted repository. Ferrite MCP covers any other control-plane read or action. Read the command's help and confirm the impact before running a remote mutation.

Secrets use `ferrite secrets set <NAME>` reading from stdin (or `--value-file <path>`), `ferrite secrets list` (names only, never values), and `ferrite secrets delete <NAME>`, each accepting `--app` just like `status`. MCP `set_secret {app, name, value}`, `list_secrets {app}`, and `delete_secret {app, name}` perform the same actions. Stored values are write-only: Ferrite hands them straight to the app process, which can connect only to the hosts its manifest declares. Keep secret values out of argv, source, logs, replies and stored records. Updated secrets arrive with the next deploy, which runs a full build, so set all of them first, then deploy once.

To connect another computer, run `ferrite login --sign-in` and choose the account in the browser after Google or GitHub sign-in. Select **Allow**. The CLI saves a named login that the owner can revoke in the Dashboard. This one command replaces `ferrite agent connect` and `ferrite agent recover`, which answer `AGENT_SETUP_UNSUPPORTED_PLATFORM`.

A trial from `ferrite login --ephemeral` can deploy immediately. Check `ferrite account` for `expires_at_ms` and the current credit, then give the owner the private claim link in good time before the deadline. Add credit to a new account from `ferrite login --id <name>` before its first deploy. See [Accounts, trials and running cost](../SKILL.md#accounts-trials-and-running-cost).

MCP `claim_url` issues a single-use browser link for an account with no owner. After Google or GitHub sign-in it offers **Keep this as my account**, which makes an `eph-` trial a permanent account of the person's own (same apps, URLs and data, no deadline; the account ID changes from `eph-…` to a readable one), or **Move it into** an account that identity already owns. Either way the trial's CLI login follows: `ferrite account --json` then answers for the new account and reports `trialFollow`, and `ferrite mcp-serve` answers one call with `TRIAL_LOGIN_FOLLOWED` as it switches; repeat that call. If an agent asks you to sign in again, connect it to the new account. To move a trial's apps from the terminal instead, run `ferrite claim` from the trial profile: it provisions a durable account, migrates the apps, stores the new credential privately, and prints the dashboard link (`--json` returns the account, app IDs, and link). Pass `--into <path>` with a private credential file to move apps into an existing durable account. Without the CLI, follow the [hosted MCP transfer](mcp-operations.md#dashboard-sign-in-and-durable-transfer). Durable accounts stay open with no expiry. An account's first credential goes once to the caller that provisioned it, so store it privately; another computer joins with `ferrite login --sign-in`.

## Add app user authentication

Keep `ferrite login` (your developer Ferrite Cloud account) distinct from end-user sign-in inside the application. For application users, read `auth-workflows.md` and run `ferrite add auth`, which adds sign-in, sessions and access rules (it replaces the older `ferrite auth`).

`ferrite add agent-ready` serves the application's operations over MCP and adds password-change discovery for its routes. Dispatch through `handle_h`, forward all headers it returns, and follow [Auth workflows](auth-workflows.md). In local MCP, `local_add` installs the package and returns the source wiring steps for the agent to apply.

## Local project rules

Set the shell timeout for `ferrite deploy` to at least 20 minutes. Attested builds typically run 3 to 8 minutes, longer than the two-minute default of many agent tools. If the shell tool returns a running process handle, keep polling it until it exits; that exit is the result. If the command is interrupted or detached, run `ferrite deploy resume --attempt ATTEMPT_ID` using the journaled attempt ID printed at submission (or omit `--attempt` for the latest unfinished attempt in the project). The `--attempt` value is the attempt ID, which is separate from the build ID. Use `ferrite deploy status` for a single read and `ferrite deploy wait` to follow progress. Exit code `3` means the outcome is still open: run `resume`, which finds the original build through `rcs_log` and `account_statement` and submits nothing twice. Keep the source tree, project journal, endpoint, and account as they are while it works.

Share the URL after verifying the requested workflow on the live app. Keep the same account, app name and storage declarations for follow-up deployments.

Rehearse large changes on a clone. `ferrite fork <copy>` (MCP `fork`, or `remote_fork` with `ferrite mcp-serve`) takes a consistent snapshot of every data service at a single timestamp, without pausing writes to the original, and serves the currently deployed version on it at the clone's own address. Create one for each migration, experiment or agent. To clone earlier data, pass `--as-of <time>`: up to 14 days back, while every service still retains that moment.

1. Quote the cost first, since each clone is billed as its own app until you withdraw it. Check what the app's workers and scheduled jobs would call: the clone picks up pending jobs as soon as it starts. Point its writes to other systems and its external calls at test destinations first, including calls that need no credential.
2. Read each service in the result. `forked` holds the data at the selected time, copied on write. `empty` starts without data. The queues behind public routes start empty, so the clone does not replay requests sent to the original.
3. The clone starts without the original's secrets. Give it test credentials, and [point external services at test accounts](https://docs.ferrite.cloud/developers/environments/#state-forks) before you add them.
4. To change its code, edit a clean copy of the workspace excluding `.ferrite/` and `target/`. Set `ferrite.json` to the clone’s name, then run `ferrite test` and `ferrite deploy` there. Clone first and deploy second: the clone brings the data, and the deploy brings your change.
5. Once the change is approved, make it in the original project and deploy it there with their approval.

Manage secrets with `ferrite secrets set <NAME>` (value via stdin, for example `printf %s "$VALUE" | ferrite secrets set auth_allow`), `ferrite secrets list`, and `ferrite secrets delete <NAME>` (MCP: `set_secret {app, name, value}`, `list_secrets {app}`, and `delete_secret {app, name}`). New values reach the app through a full charged build, so set all secrets first and deploy once. Verify with `ferrite secrets list` and test that the live app reads them. To rotate or update configuration, redeploy in place and the app stays online with its data.

The webapp, page-app, Alloy and Rsx starters come with Ferrite managed sign-in. Deploy, claim a trial if needed, and sign in as the owner. Configure access and the sign-in page in Dashboard settings or with `ferrite access`. For a public site, run `ferrite new webapp my-site --public`. To add managed sign-in to an existing app, run `ferrite add auth --for private|customers|players`. To configure your own GitHub or Google provider, run `ferrite add auth --own-client` before deploying. You know the app's address ahead of deployment: run `ferrite host` to print the origin and callback URLs, register those callbacks with the OAuth provider, set every secret listed by `ferrite add auth --own-client` (`ferrite secrets set <NAME>` on stdin; generate a fresh session secret via `openssl rand -base64 48 | ferrite secrets set auth_session_key`), and run `ferrite deploy` once. If it reports `DEPLOY_AUTH_SECRETS_MISSING`, set the secrets it names and run it again. Over MCP without `app_host`, derive the hostname as documented in `mcp-operations.md`, or deploy once to read the host, set secrets, and deploy once more.

Use the local loop for compiler and test feedback. Pass `ferrite check` and `ferrite test` before the first remote build, and run `ferrite dev` when runtime or browser behavior needs verification. The local CLI catches Rust, SDK, gate, and manifest errors in seconds, for free. The remote gates and a live read-back give the final verdict.

Before running `check` and `test`, turn the user's request into a brief acceptance checklist and audit the implementation against it. Include every requested input, choice, output, optional control ("optional" means optional to fill, so it still appears), privacy rule, and invalid or boundary case. For forms and calculators, isolate pure business logic so unit tests in `src/` cover valid cases alongside every named invalid and boundary class. For invalid input, stop the computation, say what to fix and clear any earlier result. Native HTML `min`, `required`, and `type` checks count, but verify interactions carefully: `min="0.01"` paired with `step="0.1"` marks `10` invalid because step increments count from `min`; use `step="any"` for measurements. When extending integration tests, use the scaffold's own `ferrite-app-test` types and methods. Run `ferrite test` directly and fix every failure before deploying. When `ferrite dev` is warranted, start it once, test both valid and invalid inputs on the rendered page, and stop that exact process before deploying. Walk the finished checklist against the running app.

Edit `src/`, `site/`, tests, and `ferrite.json`. Leave `vendor/`, generated build files, Cargo output, and lockfiles to the toolchain, and learn APIs from `search_docs`, `read_docs`, and compiler diagnostics. For vendored packages (`src/auth/`, `src/alloy/`), read their `SETUP.md` or README before reading their source. For the minimal application and its manifest, call `read_docs {doc: "quickstart"}`; its `IngressReply` carries `correlation_id`, `status`, `body`, and `headers`.

When an application has user sign-in, keep it on every deploy and every copy you share, so each user's data stays theirs. If the OAuth configuration needs something from the owner, finish the local loop, then tell them exactly what to supply.

`ferrite preview` commits the workspace and deploys it to a temporary host, with its own data and the app's secrets, so use test accounts for payments and messages. Previews are free, run the same build and admission checks as deploys, and expire automatically after two hours. Run `ferrite test` first, since a preview goes up without waiting for a test verdict. Treat `ferrite deploy` as a billable remote mutation that requires user intent. In automated scripts, pass `--json` wherever the command supports it.

Record the account ID, app ID, build ID and returned host. Keep tokens in private credential storage. Follow one build at a time. On a gate rejection, inspect the error code (`ferrite explain CODE` or `explain_gate`), patch the existing project, run both free checks and retry the same app.
