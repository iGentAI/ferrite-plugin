# Troubleshooting

## CLI unavailable or incompatible

Run `scripts/check-cli.sh`. `ready` and `newer` mean the installed CLI works with this plugin. If it returns `missing`, run `scripts/install-cli.sh` and tell the user you installed it. If it returns `version_mismatch` (an older binary) or `capability_mismatch` (the binary lacks `ferrite add`), install this plugin's pinned binary beside the older one and put its directory earlier on `PATH`. Unsupported platforms can still run the full workflow over MCP.

## Authentication

Check `ferrite account` first and keep the active account it reports. Only when no account is configured, sign in using one of the forms in `cli-workflows.md` ("Authenticate and deploy"). Missing MCP credentials are a client authentication problem, never a reason to edit `mcp.json` or embed a token. Never paste tokens into plugin files.

## Find the account that owns your apps

An HTTP 401 `invalid_token` or an empty `list_apps` response is a reason to check the endpoint and account ID first. Keep working sessions open and compare the Dashboard’s account selector with the intended account. A token may have expired or been revoked. For a trial, also check `expires_at_ms`.

The pinned CLI and `ferrite mcp-serve` detect this directly: they report an unrecognised login as `LOGIN_UNKNOWN_TO_PLATFORM` and give recovery commands in `next`. Run `ferrite account --json` to check. With the owner’s approval, reconnect using `ferrite login --sign-in` or **Sign in to your Ferrite account** in the connector. Confirm the account ID, then call `list_apps` and open the app’s URL.

If an app is still missing, [check the account and sign-in method](https://docs.ferrite.cloud/kb/guide/empty-workspace/) and [contact support](https://docs.ferrite.cloud/kb/guide/get-help-from-the-ferrite-team/) with the account ID and app URL before replacing a login, opening a trial or deploying again. For a changed endpoint, [reconnect after a migration](https://docs.ferrite.cloud/kb/guide/sign-in-stopped-working-after-a-platform-release/).

## Development server

Always use the exact local URL printed by `ferrite dev`. Passing an occupied port with `--port` exits with an error; when the default port `8787` is busy without `--port`, `ferrite dev` binds the next free port and prints it. Read compiler and child-process diagnostics before restarting. Stop the attached server with Ctrl-C and verify its child processes exited.

## Deployment

Record both the attempt ID printed by `ferrite deploy` and any returned build ID whenever a deploy fails or disconnects. Recover an interrupted deploy with `ferrite deploy resume --attempt <attempt-id>` (omitting `--attempt` selects the project's latest unfinished attempt) instead of submitting again: every fresh submission charges a build, whereas `resume` only reconciles. Treat a build verdict without a bound URL and live HTTP response as incomplete. Follow progress with `status`, `logs` (CLI or MCP), and `build_status` using the saved identifiers.

## Resume a paused application

Check `account`, `status {app}` and `notifications` to choose the recovery step.

**Startup failures.** If `status` reports `park_phase` and `park_retry_after_ms`, check `logs` for startup errors, correct the cause and use `resume {app}` (or `retry_park` when listed) to restart. For `ParkRetryBlocked`, resolve the reported credit or capacity issue before retrying.

**Zero credit.** On Ferrite Cloud, [contact support](https://docs.ferrite.cloud/kb/guide/get-help-from-the-ferrite-team/) with the claimed account ID and pause deadline from **Usage & billing**. On installations with card checkout, use that page to add credit. Restore funding within 30 days to keep the paused apps and their data. After 30 days Ferrite deletes them. To restart automatically, fund at least one day at the resumed rate, with a $1 minimum. Check the app URL once it restarts. Use `resume` only for startup failures.

**Trial credit.** [Claim the trial](https://docs.ferrite.cloud/kb/guide/claim-an-agent-created-account/) before its 48-hour deadline. Add credit to the claimed account or move the apps to an existing funded account.

## MCP revision

HTTP 400 with `-32022` ("Unsupported protocol version") means a request sent a revision the server does not accept; the error payload lists supported revisions. Confirm the plugin's MCP server URL is exactly
`https://mcp.ferrite.cloud/mcp`, and do not change the endpoint to a compatibility route. HTTP 400 with `-32020` indicates a mismatch between the `MCP-Protocol-Version` header and `_meta` in the request body.

`-32601 method not found: server/discover` is expected against an older Ferrite Core installation, and `initialize` serves instead. `-32602 unknown tool or invalid arguments` on `create_source`, `mint_token`, or `auth_capability` confirms you are talking to upstream Ferrite Core, where those fork-era tools do not exist; follow `mcp-operations.md`.

## Check the result of an MCP call

Refusals return `isError: true` with the payload's top-level field naming the cause: `Error`, `Unauthenticated`, `NotOwner`, `Rejected`, `QuotaExceeded`, or `InsufficientCredit`. Negative verdicts leave `isError: false`: `passed`, `admitted`, `spec_valid`, and `verified` can be `false` inside a normal reply, and `build_status` reports failures in `state`. Always inspect the returned payload.

## Recover a deployment after a disconnect

Use the [deployment history](mcp-operations.md#when-the-deploy_source-reply-is-lost) to find the original build ID in `rcs_log {app}` or `account_statement`. Follow it through `build_status` before considering another submission.

## Resolve a failed build

Check the build’s terminal `state` and `reasons`. A `failed` build is rolled back and its deploy fee refunded.

- For `FULL on the rate axis`, check that each service declares a `workload` sized for its actual traffic. `ferrite deploy` supplies defaults. For raw MCP calls, see the [workload fields](mcp-core-rules.md).
- For `conductor peer is a standby`, confirm the build has failed before starting another. If the problem persists, send support the build ID.

## Monitoring and debugging an app's MCP server

Every Ferrite app serving `/mcp` gets automatic MCP observability (100% sampled by default across every plan; structural metadata only—tool arguments, tool results, raw error messages, user IDs, and raw user agents are never logged). Applications built with `agent-ready` can return typed `ToolOutcome` error classes (`ToolOutcome::api_error`, `tool_error`, `request_error`, `execution_failure`, or `.with_failure(McpFailureOutcome::..., "<error_type>")`) and record child spans via `McpSpanRecorder`.

Open the app in Dashboard and use **MCP** and **Traces**. Match the request ID with `ferrite logs <app>`. Check `ferrite --help` and your server’s `tools/list` before using the optional commands below.

- **With a CLI that supports these commands** (pass `--local` to query a running `ferrite dev` server, or `--json` for machine-readable output):
  - `ferrite mcp stats [app] --since 12h` — compact terminal overview of tool calls, failure rate, P50/P75/P95 latency, top tools, and top clients.
  - `ferrite metrics` and `ferrite metrics schema` — query `ferrite.rpc.duration_ms` (and `ferrite.rpc.mcp_event_delivery.duration_ms`) with `--aggregation`, `-q` KQL, `--group-by`, and `--data` multi-metric formula expressions across 35 UTC days of rollups (renders Unicode sparklines).
  - `ferrite traces search` — filter retained spans (14 days on every Ferrite Cloud account) with structured flags or KQL (`-q`/`--query`), paginated with `--limit` and `--next`.
  - `ferrite traces inspect <trace-id>` — print a terminal waterfall with collapsed sibling spans, SEP-414 linked `traceparent`, and sanitized attributes (or `--open --view waterfall|timeline|tree`).
  - `ferrite traces create <path>` / `ferrite traces config <ls|set|remove>` — capture a forced session trace via `X-Ferrite-Trace-Session`, or manage per-app sampling rules.
- **Over an MCP server that lists these tools**:
  - `get_mcp_observability` — read the app's MCP summary, time series, top tools/clients, and `Tools | Errors | Clients | Events` breakdowns.
  - `get_observability_schema` and `query_observability_metrics` — inspect metric dimensions and run aggregated or formula queries.
  - `search_traces` and `get_trace` — filter spans by tool, status, error type, client, request ID, or KQL, then inspect one trace's full span tree.
- **Triage loop, where those commands or tools exist:** start with `get_mcp_observability` or `ferrite metrics` to isolate the failing tool and error reason, run `search_traces` or `ferrite traces search --status error` to pick a recent `trace_id`, inspect it with `get_trace` or `ferrite traces inspect`, and correlate its `ferrite.request.id` against `logs` / `ferrite logs` when stderr context is needed.

## Repeated gate or build loops

Save the first failing build ID and read its terminal `reasons`. Never resubmit unchanged source. Map each refusal to a targeted edit, re-run `code_gate` and `validate_spec`, and retry only after both pass. If the same code persists after a fix, inspect the exact submitted file text and manifest instead of rereading the entire guide or scaffolding a new app.

## Missing `ferrite_app::crypto::random_bytes` or `SDK_SYMBOL_ABSENT_UPSTREAM`

Ferrite Cloud's `ferrite_app::crypto` exports `sha256`, `hmac_sha256`, `ct_eq`, `hex`, base64, and JWT/signature keys only — it has no `random_bytes`, `random_fill`, `random_token`, `random_u64`, `EntropyHandle`, `password_*`, or `AppContext::entropy` (even if the local CLI SDK twin compiles them), and `code_gate` refuses `rand`, `getrandom`, and `std::fs`.

Fix any `E0432: unresolved import ferrite_app::crypto::random_bytes` or `SDK_SYMBOL_ABSENT_UPSTREAM` error by switching to one of:

- **Recommended (`sha256-hmac` package):** run `ferrite add sha256-hmac` (or pass `"packages": ["sha256-hmac"]` to MCP `deploy_source`) and call `crate::crypto::random_bytes` / `random_token` / `password_hash` / `constant_time_eq`.
- **Zero-package inline:** derive 32 OS-CSPRNG bytes directly with `ferrite_app::crypto::hmac_sha256(&ferrite_app::crypto::Ed25519SigningKey::generate_pkcs8(), b"my-app/token/v1")` (and encode with `ferrite_app::crypto::base64url_encode` or `ferrite_app::crypto::hex`).

Run `ferrite check --target upstream` before deploying to catch any local-twin-only SDK symbols offline.

## Oversized documentation output

When a tool saves an oversized documentation payload to disk, avoid reading the whole file. Search it for the exact method, type, or gate code blocking your current step and read only the surrounding section.
