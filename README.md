# Ferrite

Where what your coding agent builds goes to live.

Ferrite is production hosting designed for software built by coding agents. Every application ships as safe Rust against a single SDK (`ferrite-app`) alongside a short `ferrite.json` declaration. The platform checks and compiles the source, then grants capability handles strictly for the stores, queues, routes, secrets, and outbound destinations that manifest names, with no ambient filesystem, environment, shell, or open sockets. Operations declared once serve web pages, Markdown twins, OpenAPI, MCP, and A2A through the same handlers, so human users and their AI assistants share one set of rules.

This plugin teaches your coding agent to build, verify, deploy, and operate Ferrite applications and connects it to Ferrite's hosted MCP server. Before the first remote deployment, the agent explains how Ferrite works and quotes the monthly cost from the live tariff.

## Install

One repository serves every agent. Each step below installs the Ferrite skill and the hosted MCP server where the agent has a plugin format, and the hosted MCP server alone where it does not. The first Ferrite tool that needs an account opens Ferrite's connect page in your browser.

### Install the skills separately

For an agent that supports skills.sh, run `npx skills add iGentAI/ferrite-plugin --skill ferrite rsx-app-development`. Choose `ferrite` for general app development and deployment, or `rsx-app-development` for server-rendered Rust pages and actions. You can install either skill by naming just that one. A skills-only install leaves the MCP connection to your agent.

### Claude Code (app or terminal)

Paste inside Claude Code chat:

```text
/plugin marketplace add iGentAI/ferrite-plugin
/plugin install ferrite@ferrite
```

Or run in a terminal:

```sh
claude plugin marketplace add iGentAI/ferrite-plugin && claude plugin install ferrite@ferrite
```

### claude.ai and the Claude desktop app

Open **Customize > Plugins**, choose **Add > Add marketplace**, enter `iGentAI/ferrite-plugin` and add Ferrite. Then open the plugin's **Connectors** tab and connect Ferrite. To use Ferrite without the skill, add `https://mcp.ferrite.cloud/mcp` as a custom connector under **Customize > Connectors**.

### Codex (desktop app or CLI)

In the **Codex desktop app**, open **Plugins > Add > Import Marketplace**, paste `https://github.com/iGentAI/ferrite-plugin`, and install **Ferrite** (registers both the Ferrite skill and hosted MCP server).

To install the plugin from a terminal:

```sh
codex plugin marketplace add iGentAI/ferrite-plugin && codex plugin add ferrite@ferrite
```

### GitHub Copilot CLI and VS Code

```sh
copilot plugin marketplace add iGentAI/ferrite-plugin
copilot plugin install ferrite@ferrite
```

In VS Code, run **Chat: Install Plugin from Source** from the Command Palette and enter `https://github.com/iGentAI/ferrite-plugin`, or open this link:

```text
vscode://chat-plugin/install?source=iGentAI%2Fferrite-plugin&plugin=ferrite
```

### Cursor

Open this link, and Cursor asks to add the hosted Ferrite MCP server:

```text
cursor://anysphere.cursor-deeplink/mcp/install?name=ferrite&config=eyJ1cmwiOiJodHRwczovL21jcC5mZXJyaXRlLmNsb3VkL21jcCJ9
```

The link writes the same entry you can add by hand to `~/.cursor/mcp.json`:

```json
{"mcpServers": {"ferrite": {"url": "https://mcp.ferrite.cloud/mcp"}}}
```

### Antigravity

```sh
agy plugin install https://github.com/iGentAI/ferrite-plugin
```

### Gemini CLI

```sh
gemini extensions install https://github.com/iGentAI/ferrite-plugin
```

### Devin

```sh
devin plugins install iGentAI/ferrite-plugin
```

### OpenCode

```sh
opencode mcp add ferrite --url https://mcp.ferrite.cloud/mcp
opencode mcp auth ferrite
```

### Cline

```sh
cline mcp add ferrite https://mcp.ferrite.cloud/mcp --transport http --yes
```

### Any other agent

Add `https://mcp.ferrite.cloud/mcp` as a remote MCP server (Streamable HTTP, with OAuth sign-in in the browser). You can also paste this prompt directly into any coding agent:

```text
Connect Ferrite (https://mcp.ferrite.cloud/mcp) as a remote MCP server to start a $5, 48-hour trial (no card required). Once connected, verify the account with a read-only check, briefly explain in plain words what Ferrite does, why apps on it are safe by construction and ready for AI assistants, and what one costs a month. Then suggest three concrete things you could build and deploy for me right now and ask which to try.
Docs: https://docs.ferrite.cloud/llms.txt
```

## Your first prompt

Once Ferrite is connected, paste this into chat to verify your $5 trial and get tailored ideas to build:

```text
Check my Ferrite account with a read-only check, briefly explain in plain words what Ferrite does, why apps on it are safe by construction and ready for AI assistants, and what one costs a month. Then suggest three concrete things you could build and deploy for me right now and ask which to try.
```

Agents can also read the full documentation index at `https://docs.ferrite.cloud/llms.txt`.

## Accounts and cost

Ferrite bills a prepaid balance at metered rates with no plan fees and no seat fees, and quotes the deploy fee and monthly projection before you ship. A small always-on application costs about $8 a month.

A trial gets $5 of credit, enough to run an app or a few for 48 hours, with no account and no card. After 48 hours its apps go offline unless the person signs in, which keeps the account and its apps. When a prepaid balance reaches zero, running applications stop and remain recoverable for 30 days before permanent deletion.

## What this plugin runs, sends and fetches

- Ferrite MCP (`https://mcp.ferrite.cloud/mcp`), operated by iGent AI, receives the source files, application specifications, and control-plane requests needed for the operations you request, such as code checks, deployments, and log reads. On the first tool call that needs an account, your browser opens Ferrite's connect page at `mcp.ferrite.cloud`. Choose **Sign in to your Ferrite account** to connect the account you already have with Google or GitHub, or **Try Ferrite without an account** for a trial with $5 of credit, enough to run an app or a few for 48 hours, with no account and no card; sign in from its claim link to keep it. The connection reaches that one Ferrite account and nothing else, and you can end it from the dashboard.
- The Ferrite command-line tool, when you ask the agent to build or host an app. Where the agent has a shell, the skill prefers the `ferrite` CLI. If it is missing or too old, the skill tells the agent to run `skills/ferrite/scripts/install-cli.sh` and to tell you it did. Your agent's own permission settings decide whether it asks you first. The script downloads the CLI archive for your platform from `https://downloads.ferrite.cloud/releases/<version>/`, refuses it unless its SHA-256 matches the checksum pinned in `skills/ferrite/scripts/SHA256SUMS`, and installs it in `~/.local/bin` without root. `skills/ferrite/scripts/check-cli.sh` only reads the installed version. `skills/ferrite/scripts/uninstall-cli.sh` removes what the installer placed. This repository carries no executable and no archive.
- The plugin defines no hooks and runs nothing on its own. It reads no credentials from your environment and communicates only with Ferrite hosts.
- The repository also carries the source of a separate local setup: an MCP bridge (`mcp/`), a setup script and an npm runner (`artifacts/`). The plugin does not start them. Ferrite's CLI installer at `https://downloads.ferrite.cloud/install.sh` uses them, and `stdio/README.md` says what they do.

Ferrite's terms of service are at `https://ferrite.cloud/terms`, and its privacy policy at `https://ferrite.cloud/privacy` details what is recorded for visits and accounts. Developer documentation lives at `https://docs.ferrite.cloud`, and the dashboard at `https://dashboard.ferrite.cloud`.

## Licence

The plugin's files are MIT-licensed; see `LICENSE`. The hosted Ferrite platform is proprietary and not open source.

## Support

Write to info@igent.ai. Report a security problem to security@ferrite.cloud; `SECURITY.md` says what to include.
