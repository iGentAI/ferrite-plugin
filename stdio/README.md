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

## Requirements and updates

The bridge needs Node.js 18 or newer. It reads the login that `ferrite login` stores in `~/.config/ferrite/credentials.toml` and sends it only to the endpoint it was issued for. Run the installer again to update the CLI and the bridge together; it keeps a login that still works.

To start without the trial the installer opens, sign in to an account you already have with `ferrite login --sign-in`. `ferrite deploy resume` picks up an interrupted deployment without submitting it again.
