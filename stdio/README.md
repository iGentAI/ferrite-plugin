# Ferrite plugin for coding agents

Ferrite is production hosting designed for software built by coding agents. Every application ships as safe Rust against a single SDK (`ferrite-app`) alongside a short `ferrite.json` declaration. The platform checks and compiles the source, then grants capability handles strictly for the stores, queues, routes, secrets, and outbound destinations that manifest names. The running process has no ambient filesystem, environment, shell, or open sockets. Operations declared once serve web pages, Markdown twins, OpenAPI, MCP, and A2A through the same handlers, so human users and their AI assistants share one set of business rules.

This plugin teaches coding agents to build, verify, deploy, and operate applications on Ferrite. It bundles the Ferrite agent skill, a local stdio bridge to Ferrite's hosted MCP server, and a checksum-verified installer for the `ferrite` CLI. Before the first remote deployment, the agent explains how Ferrite works and quotes the monthly cost from the live tariff.

## What it costs

Ferrite bills a prepaid balance at metered rates with no plan fees and no seat fees, and quotes the deploy fee and monthly projection before you ship. A small always-on application costs about $8 a month.

A trial gets $5 of credit, enough to run an app or a few for 48 hours, with no account and no card. After 48 hours its apps go offline unless the person signs in, which keeps the account and its apps. When a prepaid balance reaches zero, running applications stop and remain recoverable for 30 days before permanent deletion.

## Install

Run the checksum-verified installer on macOS with Apple silicon, or on Linux with x86-64 or ARM64 (aarch64) and glibc 2.34 or newer:

```sh
curl -fsSL https://downloads.ferrite.cloud/install.sh | sh
```

When Node.js 18 or newer and `tar` are present, the installer also registers this plugin's MCP bridge in each Codex, Claude Code, OpenCode, and Pi client it finds, and opens a trial account via `ferrite login --ephemeral` if no working login is stored. The CLI and MCP bridge share one stored credential on disk, so bearer tokens stay out of agent configuration files. [Agent setup](https://docs.ferrite.cloud/developers/plugin/) covers each client, sign-in, and troubleshooting, and account management lives at [dashboard.ferrite.cloud](https://dashboard.ferrite.cloud).

## Licence

The plugin's own files (the skill, the MCP bridge, and the installer scripts) are MIT-licensed. The hosted Ferrite platform is proprietary and not open source.

Each `ferrite-cli-<version>-<target>.tar.gz` archive contains the `ferrite` executable and the repository `LICENSE` file under the same MIT licence terms, with no separate end-user licence agreement.

## Packaging and versions

Validate and package release archives from the Ferrite Labs repository root. A release publishes `darwin-arm64`, `linux-x86_64`, and `linux-arm64`; distributable bundles are cut once all three archives are packaged. Pass `--cross` when the binary was cross-built and cannot run on the packaging host:

```sh
node scripts/validate-ferrite-plugin.mjs
scripts/package-ferrite-plugin.sh /path/to/ferrite-binary darwin-arm64
```

Use the packaged 0.1.50 CLI: its local deploy journal lets `ferrite deploy resume` recover an interrupted deployment without submitting a duplicate build. Against upstream Ferrite Core, start a trial account with `ferrite login --ephemeral` (kept through the link `ferrite claim --link` prints), join an account the person already has with `ferrite login --sign-in`, or create a durable account by name for a script with `ferrite login --id <name>`; `ferrite agent connect` and `ferrite agent recover` depend on dashboard tools upstream Core does not serve. Preserve the configured instance endpoint and account during installation.

See [Ferrite Agent Plugin](../../docs/ferrite-agent-plugin.md) for client installation, authentication, compatibility, updates, and troubleshooting.
