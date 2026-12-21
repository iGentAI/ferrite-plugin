# Ferrite for coding agents

Build a product with your coding agent and put it in front of customers on the web and in their AI assistants.

Ask your agent to launch a booking service for your studio. It can build the schedule, add customer sign-in and deploy the app to a live HTTPS address. When a customer asks their assistant for a place in Saturday’s class, your app can check the same availability and enforce the same cancellation rules as your website.

Ferrite runs your application, stores its data and manages deployments. You control which resources and external services the app can reach in `ferrite.json`. Your agent can show you that file and quote the cost before you ship.

## Install

Install Ferrite in your coding agent below. If your client supports remote MCP directly, connect to `https://mcp.ferrite.cloud/mcp`. The first tool that needs an account opens Ferrite’s connect page in your browser. Sign in to your existing account or choose **Try Ferrite without an account**.

### Install the skills separately

With skills.sh, run `npx skills add iGentAI/ferrite-plugin --skill ferrite rsx-app-development`. Choose `ferrite` for building and deploying apps or `rsx-app-development` for server-rendered Rust pages and actions. To install just one, include only its name after `--skill`. Connect the hosted MCP server separately.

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

Ask your agent to build the first version of a product you can use.

```text
Build a booking service for my pottery studio. Show the next four classes and the seats left in each. Let signed-in customers book or cancel on the website or through their assistant. Make sure two people can’t book the last seat. Show me the estimated cost and a preview before we go live.
```

[Build your first app](https://docs.ferrite.cloud/developers/quickstart/) or give your agent the [documentation index](https://docs.ferrite.cloud/llms.txt).

## Accounts and cost

Start with $5 of credit for 48 hours, with no card required. [Claim the trial](https://docs.ferrite.cloud/kb/guide/claim-an-agent-created-account/) before it ends to keep your apps online. Turn it into your own account to keep the remaining credit, or move your apps to an existing account and use its balance.

A small always-on app costs about $8 a month. You pay for usage from a prepaid balance, with no plan or seat fees. Ask your agent for the deployment fee and monthly estimate before you ship. [See pricing](https://ferrite.cloud/pricing) and [manage your balance](https://docs.ferrite.cloud/kb/guide/usage-and-credits/#when-the-balance-runs-out).

## What this plugin runs, sends and fetches

- **Hosted MCP.** Ferrite MCP (`https://mcp.ferrite.cloud/mcp`), operated by iGent AI, receives the files, application specifications and requests needed to check code, deploy apps and read logs. Your browser opens `mcp.ferrite.cloud` for sign-in with Google or GitHub or to start a trial. The connection reaches the one account you choose. You can end it in the [Dashboard](https://dashboard.ferrite.cloud/).
- **Ferrite CLI.** When your agent has a shell, it uses the CLI to develop and test your app locally. If the CLI is missing or too old, the skill tells the agent to run `skills/ferrite/scripts/install-cli.sh` and tell you it did. Your agent’s permission settings determine whether it asks first. The script downloads your platform’s archive from `https://downloads.ferrite.cloud/releases/<version>/`, checks its SHA-256 against `skills/ferrite/scripts/SHA256SUMS` and installs the CLI in `~/.local/bin` without root. `skills/ferrite/scripts/check-cli.sh` checks the installed version. `skills/ferrite/scripts/uninstall-cli.sh` removes the installation.
- **Local setup.** The hosted plugin has no hooks, starts nothing automatically and reads no credentials from your environment. It connects only to Ferrite hosts. For clients that use a local bridge, the [CLI installer](https://downloads.ferrite.cloud/install.sh) uses the bridge in `mcp/` and setup code in `artifacts/`. See [local installation](stdio/README.md) for how it shares your CLI login.

Ferrite's terms of service are at `https://ferrite.cloud/terms`, and its privacy policy at `https://ferrite.cloud/privacy` details what is recorded for visits and accounts. Developer documentation lives at `https://docs.ferrite.cloud`, and the dashboard at `https://dashboard.ferrite.cloud`.

## Licence

The plugin's files are MIT-licensed; see `LICENSE`. The hosted Ferrite platform is proprietary and not open source.

## Support

Write to info@igent.ai. Report a security problem to security@ferrite.cloud; `SECURITY.md` says what to include.
