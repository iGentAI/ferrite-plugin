# MCP operations

The Ferrite MCP server builds and deploys applications, clones them with their data, reads logs and costs, binds domains and rolls back releases. Clients that support elicitation ask the person to confirm destructive calls, and a new or increased estimate above $50 a month, before they run.

Ferrite's MCP surface is served at `/mcp`, is stateless, and answers each `tools/list` and `tools/call` request independently. Identify the target from `tools/list`: Ferrite's MCP server lists `deploy_source` and `build_status`. An endpoint that exposes `create_source`, `update_source`, `source_operation`, or `mint_token` is a different platform, so ask the person for the Ferrite endpoint.

This plugin connects the client straight to the hosted endpoint, and the
client signs in with OAuth when a tool needs an account. The plugin embeds no
credential and reads none from the machine.

The client manages authentication, which keeps raw credentials out of model context, tool arguments, URLs, source files, transcripts and logs.

### Ephemeral account authentication

Call `account` on the hosted connection. For a new trial, choose **Try Ferrite without an account** on the connect page. For an existing account, sign in and confirm the account ID before changing anything. The connector handles OAuth in the browser, so the person has no token to paste.

For a client without managed authentication, use the [CLI sign-in workflow](cli-workflows.md) when a shell is available, or a client that supports the hosted connection. On a conflicting or expired credential, reconnect to the same account and check its ID again.

In a standalone script with explicit provisioning authority, the script must capture any one-time credentials directly into private credential storage and supply authentication through the transport. Keep operating and transfer credentials separate: the operating credential makes routine calls and the transfer credential moves apps. Where a client would show either one to the agent, use the browser or CLI flow.

### Dashboard sign-in and durable transfer

When the person mentions an existing Ferrite account, wants to keep the work, wants Dashboard access, or wants Ferrite on another device, call `owner_status` as the current account; an account with no owner gets a fresh private `claim_url`, which works on every trial, including one a connector started. After Google or GitHub sign-in the link offers **Keep this as my account** (the trial becomes a new durable account of the person's own with the same apps, URLs and data and no deadline; its ID changes from `eph-…` to a readable one) or **Move it into** an account that identity already owns (the apps move with their data). Either way every connection and CLI login of the trial follows. If an agent asks you to sign in again, connect it to the new account. If the next call is refused once while the client refreshes its sign-in, repeat it and it acts as the new account. Confirm with `owner_status` and `account`, and use the new account ID. These choices appear for trials started by the CLI or by **Try Ferrite without an account**; a trial opened with `provision_ephemeral` keeps its deadline after an owner links, so move its apps with `claim`. Once an account has an owner, another agent joins it through **Sign in to your Ferrite account** on Ferrite's connect page, or `ferrite login --sign-in` with the CLI.

A connection that signs in through the browser (a connector, or the remote server added to Claude Code, Codex, Cursor, Gemini or OpenCode) opens Ferrite's connect page on its first account call: **Try Ferrite without an account** starts a trial with $5 of credit, enough to run an app or a few for 48 hours, with no account and no card, and **Sign in to your Ferrite account** reaches an existing one. The connect page gives the connection its account, so it never calls `provision` or `provision_ephemeral`. It is listed under **Connected agents** in the Dashboard, where the person moves it to another account they own or revokes it; to start a fresh trial or use another account, they disconnect Ferrite in the client and connect again.

To move trial applications with the transfer secret instead (a script holding `claim_token`), open a separate MCP connection to the same endpoint authenticated as the target durable account, with that durable credential **already securely stored**, verify its account ID, tier, and balance, and call `claim` with only the trial's private `claim_token` and no `owner_id`. Expect `ClaimedInto`. If the reply drops, keep both profiles and check the destination inventory, original app ID, host, and data before writing again. [Complete procedure](https://docs.ferrite.cloud/developers/mcp-only-operations/#keep-a-trial-app-past-its-48-hours).

## Protocol revisions

The MCP server supports two protocol modes selected per request. Handshake revisions using `initialize` are `2025-11-25`, `2025-06-18`, `2025-03-26`, and `2024-11-05` (unrecognized `initialize` revisions negotiate to `2025-11-25`, and omitted revisions default to `2025-03-26`). Stateless revision `2026-07-28` activates when `params._meta` declares protocol version and client capabilities and the `MCP-Protocol-Version`, `Mcp-Method`, and `Mcp-Name` headers mirror the body; `server/discover` runs under this revision. Unknown protocol revisions return HTTP 400 with `-32022` listing supported versions, and header/body mismatches return HTTP 400 with `-32020`. JSON-RPC batches fail with `-32600`, `GET /mcp` and `OPTIONS` return 405, and `tools/list` returns every tool on a single page and ignores `cursor`. Your MCP client
chooses the revision: it calls `server/discover` and stays on `2026-07-28`, or it negotiates an earlier revision with `initialize`. The features in "Skills, tasks, confirmations and files" below need `2026-07-28`; with an earlier revision every tool answers directly.

### Reading a reply

Most clients act on `resultType` before you see the reply: `task` means the work started and its result arrives when it ends, and `input_required` means the person is being asked something before anything happens. If you see either one yourself, let that call finish; see "Skills, tasks, confirmations and files".

In a completed reply, refusals return `isError: true`; every normal answer, including negative verdicts, returns `isError: false`. Evaluate replies in this order:

1. HTTP 401. `{"error":"unauthorized"}` means no bearer was sent. For `{"error":"invalid_token", ...}`, [check the account and endpoint](troubleshooting.md#find-the-account-that-owns-your-apps) before signing in again.
2. JSON-RPC `error`: `-32602 unknown tool or invalid arguments` signals a missing tool or bad parameters; `-32601` signals an unsupported method.
3. Tool refusal (`isError: true`), named by the payload's top-level field in `structuredContent` (mirrored as JSON text in `content[0].text`): `Error` (diagnostic message), `Unauthenticated` (an unrecognized `token` argument sent with no `Authorization` header), `NotOwner {app}` (nonexistent app or owned by another account), `Rejected {reasons}`, `QuotaExceeded {resource, requested, cap}`, or `InsufficientCredit`.
4. Lowercase `{"error": "missing 'app'"}`: malformed tool invocation.
5. `Cancelled {tool, reason}` (`isError: false`): the person declined, or the prompt was dismissed or never shown. The app stays as it was. Tell them where they can make the same change, and wait for their word before calling it again.
6. Negative answer (`isError: false`): a `false` verdict inside a success object (`passed`, `admitted`, `Estimate.spec_valid`, `DomainVerified.verified`), or `build_status` reporting `state` as `failed`, `rejected`, or `stuck`.

`AlreadyProvisioned`, `AlreadyReleased`, and `AlreadyFunded` indicate the state already holds. Use the credential you stored when the account was created.

### Skills, tasks, confirmations and files

- Skills: `skills/list` offers six, under `skill://ferrite/`: `build-web-app`, `build-full-stack-app`, `repair-and-iterate`, `fork-and-clone`, `operate-and-debug` and `ferrite-cli`. Load the one that matches the job; each carries its starter files and references.
- Tasks: `deploy_source`, `deploy_ref`, `test_ref`, `preview_ref`, `deploy_release`, `promote`, `rollback_release` and `fork` each have two possible answers. A client that negotiated Tasks can receive `resultType: "task"` with a `taskId`. The client polls `tasks/get` at the interval the task gives, shows the build phase, and hands you the finished result, so one call is all you need. Cancelling the task cancels a deploy; a test run or a preview finishes on its own. Otherwise the call returns `BuildStarted {app, build_id}` and you poll `build_status`. Either answer means that the submission was accepted, so submit once.
- Confirmations: a client that can show a form asks the person before `withdraw`, `delete_repository`, `delete_secret`, `remove_member`, `revoke_other_tokens`, `remove_dead_letters`, `rollback`, `rollback_release` and scaling to zero. Before `deploy_source` it shows the quote when the estimate is new or higher and above $50 a month. The person answers in that prompt, once, and the answer is theirs alone to give.
- Links: call `set_secret {app, name}` without `value` to let the person enter the value in the Dashboard. To add credit: open **Usage & billing** in the Dashboard. If card checkout isn't offered there, email support with your account ID. If the client shows links as text, give the owner the returned Dashboard URL privately.
- Files: `rcs_commit_file {app, path, file, message}` commits one text or binary file. Send up to 1 MiB inline: `file` takes `id`, `name`, `mimeType`, the byte `size` and base64 `data`. `rcs_checkout`, `logs` and `account_statement` attach a download to their result for clients that fetch files, which keeps a large reply out of the conversation.

### Create and deploy an application

1. Call `account` to verify the active identity. Follow [the authentication steps](#ephemeral-account-authentication) if sign-in is required. Keep this connection for the deployment and subsequent status checks.
2. Author the crate and InfraSpec. Use the files in the [bundled page-app starter](../starters/page-app/). Its browser page, OpenAPI and MCP routes match the [published starter](https://docs.ferrite.cloud/agent-setup/ferrite/starters/page-app.md). Clients limited to Ferrite tools can call `read_docs {doc: "page-app-starter"}` for a store-backed form example, or `read_docs {doc: "quickstart"}` for a minimal crate and exact argument shapes. Always serialize `spec` as a JSON string. Leave out the fields admission rejects (`auth`, `required_secrets`, `stream_mode`, `forward_headers` on `stream`/`ws` routes, `depends[].native`). Declare a `workload` only for a service that needs more than the default (small apps need none), for example `{"read_qps": 50, "write_qps": 50, "record_size_kb": 4, "keying": "PerKey", "hot_set_gib": 0}`. For random IDs, tokens, or passwords, pass `"packages": ["sha256-hmac"]` to `deploy_source` and use `crate::crypto::random_bytes` / `random_token`, or derive 32 OS-CSPRNG bytes inline with `ferrite_app::crypto::hmac_sha256(&ferrite_app::crypto::Ed25519SigningKey::generate_pkcs8(), b"my-app/token/v1")`. For per-route limits, use the `http-route-budget` package. If an existing spec carries `rate_limit_per_min`, keep it and deploy with `ferrite deploy`, which confirms gateway enforcement before it submits; with MCP alone, hold the `deploy_source` call and tell the user why.
3. Call `estimate_cost {spec}` before deployment, verify `spec_valid` is true, and report the monthly estimate and deploy fee to the user ahead of step 5 (`SKILL.md`, "Before you build"). Run `validate_spec {spec}` or `code_gate {files}` when you need admission diagnostics and resolve every violation. `deploy_source` runs admission itself, so a separate pre-call is optional. Admission reads the source and spec; your exact-revision tests and live HTTP checks cover how the app behaves, so keep both.
4. Set every secret the app reads via `set_secret {app, name}` (the person types the value on the Dashboard) or `set_secret {app, name, value}` ahead of the first deploy, and the build delivers it to the app. When a secret depends on the generated hostname (such as the `auth` package's `auth_public_origin`), call `app_host {app}` to get `origin` and `callback_urls` before deploying. If `tools/list` omits `app_host`, compute `<shortcode>.<domain>`, where `<domain>` is `ferrite.run` for apps on Ferrite Cloud and `<shortcode>` is the first 80 bits of `SHA-256(<account>/<name>)` (using the account ID from `account`), read big-endian and encoded as 16 lowercase base-36 digits (`0-9a-z`). You can also deploy once, read `host`, set secrets, and deploy again.
5. Save the request payload locally, then call `deploy_source {spec, files}` once. It runs the required tests before the build. Save the `taskId` or `BuildStarted.build_id` from the answer immediately. For a separate verdict on a committed revision, call `test_ref`.
6. If the call returned a task, wait for its result. Otherwise poll `build_status {build_id, wait_s: 50}` until `deployed`, `rejected`, `failed`, or `stuck`; each call waits up to 50 seconds for a state transition. If `tools/list` omits `wait_s` on `build_status`, poll every five seconds instead. A `failed` build is undone and refunded; inspect `reasons`. Placement refusals (`"no conductor peer ... standby"`, `"FULL on the rate axis"`) appear after compilation; correct the `workload` or wait for the build to end, then submit a new build.
7. Poll `status {app}` until `observed_generation` matches the new generation, `running` reaches `desired` and `last_error` is empty, then send a real HTTP request to `host`. A scaled-to-zero app starts when its address is requested. That reply is your acceptance.

### Repair an existing application

Keep the same account, application name, service names and security controls. Fetch the current source with `rcs_checkout {app}`. If your client saves a large response to disk, read only the files you need from that copy.

**Changing storage?** Move the records first. Keep the original service declared, add the replacement, copy and verify the records, and keep both through the rollback window. A release that removes or renames a service deletes it with all its data about a minute after the new version lands, and a rollback restores code only. Call `removed_services` with the deploy you are about to send, show the owner the exact service names and the running generation it returns, and get their consent. Then send the deploy with `removes` set to those values; Ferrite checks both again when it commits the release. A change of `primitive` under an existing name is refused, so give the replacement a new name. See [Remove or rename a service](https://docs.ferrite.cloud/developers/data/#remove-or-rename-a-service).

1. Modify only the authored files required for the fix. Leave unchanged vendored package files untouched in the repository and adapt behavior at the application boundary where possible.
2. Run applicable spec and source checks. `code_gate` checks source policy in seconds; the test build in step 4 checks compilation and behavior.
3. Commit only the modified files via `rcs_commit {app, files, message}`, with each changed file's complete contents. `rcs_commit` overlays the repository head: every file you leave out stays as it is. Keep the manifest intact unless a manifest edit is needed, and confirm its application name matches the target app.
4. Save `RcsCommitted.commit`. Run required tests against that exact commit using `test_ref {app, reference: commit}` and wait for `tested`. Check that the summary counts the tests you expect, since a commit with none also reads `tested`. Deploy on that verdict.
5. Call `deploy_ref {app, reference: commit}` once. It reads the committed manifest (`spec_path` defaults to `ferrite.json`) and builds the complete tree. Follow the returned task, or save `BuildStarted.build_id` and poll `build_status`, then verify both the fix and intact existing data at the live host.

Check that existing users can still sign in and complete the affected task. Keep the app online during a repair. If the response is interrupted, find the original build before trying again.

### When the `deploy_source` reply is lost

Your build is probably already running. Find it first, because a repeated `deploy_source` starts and charges a second build.

1. Call `app_deploys` with the app's name. Match the request time and submitted revision, then follow the original `build_id` with `build_status`. `recorded: false` means that this platform keeps no deployment records.
2. If deployment records are unavailable, check `rcs_log {app, limit: 20}` and `account_statement`. `deploy_source` commits changed source as `deploy <build_id>: n file(s)` when it accepts the request. Source identical to the previous commit, such as a deploy that delivers an updated secret, creates no commit, so look in `account_statement` for `deploy fee build=<id> sha=...`, which appears once the build is charged. A failed build shows a debit paired with a `deploy fee refund` credit.
3. Adopt a build ID only when its timestamp (`bj-<epoch ms>-<hex>`, with a 10-second margin on either side) falls inside your request window, no earlier attempt holds it, and `build_status {build_id}` names `<account>/<app>`. If two candidates qualify, ask the user to choose.
4. Resolve an uncertain result before submitting again. If no source shows the build, tell the user what you checked and ask before you submit a new one.

`preview_ref`, `deploy_release`, `promote` and `rollback_release` answer at once like `deploy_source`, with a task or `BuildStarted {app, build_id}`. Save the identifier and follow that build to the end. If an installation holds the request open through the build and it times out, check `list_apps` and `environments {app}` before calling again.

### Operating

- `scale {app, instances: 0}` halts traffic while retaining the app (requests get HTTP 503), unless the app's autoscale minimum is 0, in which case the next request starts it. Scaling back up restarts workers with the context of the last deploy.
- `rollback {app}` switches to the previous build and keeps current records in retained services. Check that both versions can read those records. To correct specific data, use a [point-in-time clone](https://docs.ferrite.cloud/developers/reliability/#copies-of-your-data) and compare the affected records. `Error: ... has no previous artifact` means this is the app's first build.
- `withdraw {app}` permanently deletes the app, its data and its secrets, and unpublishes its routes. The hosted repository and domain bindings stay, and the name stays reserved to your account. Copy out any records the owner wants, then confirm the app by name.
- `deploy_history`, `releases`, and `environments` track the release pipeline (`cut_release`, `deploy_release`) only; apps shipped via `deploy_source` record their history in `rcs_log` and `account_statement`.
- Domains: under `ferrite.run`, durable accounts claim account-suffixed `<slug>-<account_tag>.ferrite.run` names (subject to reserved-term, brand, punycode, and quota checks) with `claim_domain {domain}`, pass the saved `verify_token` unchanged to `verify_domain {domain, presented_token}` within 24 hours without a DNS TXT record, and call `bind_domain {domain, app}`. For an external custom domain you own, call `claim_domain {domain}` and save `verify_token` (returned once, so keep it), publish these DNS records (with `<base>` equal to `ferrite.cloud` on Ferrite Cloud) or hand them to the user: `<domain>` CNAME `<base>` (use ALIAS, ANAME, or a flattened CNAME at the apex), `_acme-challenge.<domain>` CNAME `_acme-challenge.<domain>.acme.<base>`, and `_ferrite-verify.<domain>` TXT `ferrite-verify=<verify_token>`, then run `verify_domain {domain, presented_token}` with the raw token until `verified: true` and call `bind_domain {domain, app}`. TLS certificates issue within roughly ten minutes once both CNAMEs resolve (retrying hourly on misses); confirm by fetching `https://<domain>/` as a visitor would. Claims are first come, first served, so claim the names that matter to the owner early, from the account that will keep them. With the CLI, `ferrite domains suggest <slug>`, `ferrite domains add <domain>`, `ferrite domains check <domain>`, and `ferrite domains list` handle the sequence.
- `set_member` gives a person a role in the organisation, and `members` lists them. To work on the organisation's apps over MCP, connect with the organisation's own credentials.

## Documentation, packages, hosts and app recovery

Use `tools/list` to check which operations are available on the connected installation.

- `search_docs {query, limit?}` searches developer docs and support guides; fetch matches with `read_docs {doc: "<id>"}`. Disambiguate colliding developer page IDs with the `developers/<id>` prefix (for example `developers/quickstart`).
- `list_packages {query?}` and `read_package {name, file?}` inspect published source packages and their guides. Passing `"packages": ["alloy"]` to `code_gate`, `deploy_source`, or `rcs_commit` adds those package files server-side.
- `app_host {app}` returns an application's hostname, origin, and auth callback URLs ahead of its first deploy.
- `describe_services {app}` lists the services attached to the active deployment.
- `build_status {build_id, wait_s}` accepts `wait_s` from 0 to 50 to long-poll until build state changes.
- `resume {app}` (or `retry_park {app}` where `tools/list` names it so) immediately retries a parked application. Expect `ParkRetryStarted {app, generation}` (follow via `status`), `ParkRetryBlocked {...}` (admission still refuses; check account credit and compute limits), `ParkedMutationRefused {...}` (retry already pending), or `Error` (the app has nothing to retry). For an app paused at a zero balance, see [resume a paused application](troubleshooting.md#resume-a-paused-application).
- Replies referencing an app, build, or account include dashboard `links` inside the top-level object. Hand those exact links to the user.

## Credentials

`credentials` lists an account's live credentials by digest prefix and marks the caller's active credential. `revoke_other_tokens` invalidates every other credential and ends all OAuth sessions. `rotate_token` stages a replacement token that activates only when `confirm_token` is called with the new token as bearer within 15 minutes. These three work from an account token; a browser-connected session manages its own sign-in. Each one changes who can reach the account, so state its impact and ask first.

## Working rules

Query `search_docs` and read the specific API, gate, or runtime limit you need for the current step.

Read before mutating. Before asking approval for a destructive tool, state the exact target, effect, idempotency behavior, and recovery path.
