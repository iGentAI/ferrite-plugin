# Surface routing

## Before you build

Before the first deploy of any new application, follow `SKILL.md` ("Before you build"): summarise what the application will use and quote the monthly projection and deploy fee from `ferrite cost` or `estimate_cost`.

The CLI and MCP work on the same account and the same apps, so you can use either for a given task.

## Use the CLI

Reach for `ferrite` whenever a shell and local project tree are present:

- scaffolding, vendoring packages, editing source, validating, explaining gate codes, building, and running tests;
- `ferrite dev`, hot reload, local diagnostics, and browser verification;
- deployments, previews, and safe recovery via journaled attempt IDs;
- streaming logs and deterministic `--json` automation;
- local RCS commands and source-heavy or iterative workflows.

## Use MCP

Reach for Ferrite MCP for:

- structured remote discovery across accounts, apps, builds, releases, routes, domains, usage, and notifications;
- full remote lifecycle operations in environments without a shell;
- compact control-plane reads where structured tool output beats parsing terminal text.

When the source is on disk, let the CLI inspect and submit it. When MCP has already returned structured JSON, read it as it is.

A connected MCP client can build, deploy, operate and recover apps. For CLI workflows use the pinned version or newer (`scripts/check-cli.sh` reports `ready` or `newer`), which reconnects to an interrupted build at no extra charge.

## Safety

- Use `ferrite preview` for a free, two-hour review of the current workspace or `preview_ref` for a committed revision. Both use the deployment build and admission checks, and give the app a temporary host. Previews skip the test-verdict gate, so run `ferrite test` or `test_ref` first. The preview uses the base app’s secrets, so point payments and email at test accounts before you exercise them. Use `ferrite deploy` or `deploy_source` to publish to the live host.
- Ship a new application once the user has seen the cost quote (`SKILL.md`, "Before you build"). Ask first before redeploying an app that already serves users, and before any destructive or externally visible change (`scale`, `rollback`, `withdraw`, custom domains, promotion, or updating secrets on a serving app). `ferrite withdraw <app>` prompts for the app name interactively and takes `--yes` non-interactively, once the user has given explicit consent. It deletes the app, its data and its secrets; the hosted repository and domain bindings stay. `ferrite usage [app]` is a read-only view of requests, errors, and latency.
- Write secrets through `ferrite secrets set <NAME>` (value on stdin) or MCP `set_secret`. That keeps values out of command arguments, source files, prompts, transcripts and logs. Ferrite hands them to the app at runtime, and application code uses them in place without logging, returning or storing them. If `ferrite secrets` is missing, run `scripts/check-cli.sh` and install the pinned CLI.
- Track build, release, deployment, route binding, and served HTTP response as distinct milestones.
- Preserve correlation, build, release, deployment, and revision identifiers across turns.
