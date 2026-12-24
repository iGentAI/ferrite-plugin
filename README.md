# Ferrite plugin for coding agents

This plugin connects a coding agent to Ferrite, the cloud for software written with AI agents. It configures Ferrite's hosted MCP server and adds the `ferrite` skill. When the agent has a shell, the skill installs a checksum-verified CLI, so that it can scaffold, test and deploy a Rust application from your workspace.

- **One manifest.** `ferrite.json` declares an application's data services, routes and outbound destinations. The platform enforces it at run time, so code that needs a new service or destination needs a change to that file, and a reviewer sees it in one place. Secrets are set separately and stay out of the source. Removing a service requires approval of its exact name and the running generation. If another deployment changes that generation, Ferrite requires a new decision.
- **Consistent clones.** `ferrite fork` runs the deployed version of an application a second time, at its own address, on a snapshot of its database, transactional records, queues, streams and objects at a single timestamp. The snapshot respects cause and effect across services, so one that holds a queue acknowledgement also holds the database write that preceded it. The clone and the original share unchanged data. You can also clone the data as it was up to 14 days back, while every service still retains that moment.
- **Five data services on one replicated core.** Key-value database, transactions, queues, streams and object storage commit every write to disk on a majority of three replicas, each in its own zone, before they confirm it. Database reads are linearizable by default: in steady state the primary answers in one round trip, without consulting the other replicas. A transaction commits up to 16,384 keys atomically, with version guards. When the SDK retries a write with its request identity, the write is applied at most once and the retry returns the original result. The services' production code is tested in a deterministic simulator that injects partitions, crashes and restarts.
- **Sizing from requirements.** State requests per second, a latency target and a failure domain in `serves`, and a monthly compute cap in `monthly_nte_usd`. Ferrite derives the instance size once and uses it for the quote, for admission and for the kernel's resource limits. It refuses a load that the cap can't cover before it builds anything.
- **Pull-based ingress.** The gateway writes each request to a replicated queue, and an instance leases it when it has capacity, so an application opens no inbound port. With `hibernate` set on a route, WebSockets and event streams stay connected at the gateway while the application is scaled to zero, and the next message starts an instance.
- **Verified builds.** The source gate parses every file to a syntax tree and admits safe Rust with one dependency, the SDK. Ferrite compiles it offline in an isolated builder and checks the result against its digest before every start. Shared packages arrive as source from a signed registry index, which the CLI verifies before it writes a file. A deployment is a durable task, so an agent that loses its connection reconnects and follows the same build.
- **Isolated instances.** Each instance has an unprivileged identity, a read-only root, a system-call filter and no routed network interface. It reaches its data services with capability tokens scoped to its own resources. Each token carries two signatures, Ed25519 and ML-DSA-87, and both must verify.
- **MCP for your product.** The `agent-ready` package serves the application's own operations to assistants over MCP, through the same handlers and access rules as its HTTP API.

High availability, autoscaling, zero-downtime releases and custom domains are included.

## Install

Choose your client below. The first tool call that needs an account opens Ferrite's connect page in the browser. Sign in there, or choose **Try Ferrite without an account**. Any client that supports remote MCP can also connect directly to `https://mcp.ferrite.cloud/mcp`.

### Install the skills separately

With skills.sh, run `npx skills add iGentAI/ferrite-plugin --skill ferrite rsx-app-development`. Choose `ferrite` for building and deploying apps or `rsx-app-development` for server-rendered Rust pages and actions. To install just one, include only its name after `--skill`. Then connect the hosted MCP server at `https://mcp.ferrite.cloud/mcp`.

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

Open **Customize > Plugins**, choose **Add > Add marketplace**, enter `iGentAI/ferrite-plugin` and add Ferrite. Then open the plugin's **Connectors** tab and connect Ferrite. To connect the tools on their own, add `https://mcp.ferrite.cloud/mcp` as a custom connector under **Customize > Connectors**.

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

Add `https://mcp.ferrite.cloud/mcp` as a remote MCP server (Streamable HTTP, with OAuth sign-in in the browser), or give the agent this prompt:

```text
Connect Ferrite (https://mcp.ferrite.cloud/mcp) as a remote MCP server and start a trial ($5 of credit, 48 hours, no card). Build an order API with an idempotent checkout and a background worker. Before you deploy, show me the manifest, the outbound destinations and the estimated monthly cost.
Docs: https://docs.ferrite.cloud/llms.txt
```

## First deployment

With Ferrite connected, describe the application and ask to see its permissions and cost before the release:

```text
Verify my Ferrite account with a read-only call. Build an order API with an idempotent checkout and a background worker. Before you deploy, show me the manifest, the outbound destinations and the estimated monthly cost.
```

Then test a change against a consistent copy of the running application:

```text
Clone the order API with its data. On the clone, add partial refunds, run the migration and show me the result before you change the original.
```

Two agents can work on the same production application at once, each on its own clone. Each one changes the schema, processes queued work and tests a release against its own data while the original serves traffic, and you review both changes by their manifests and quoted costs.

Read the [quickstart](https://docs.ferrite.cloud/developers/quickstart/), or give the agent the [documentation index](https://docs.ferrite.cloud/llms.txt).

## Accounts and cost

A trial includes $5 of credit for 48 hours, with no card required. [Claim the trial](https://docs.ferrite.cloud/kb/guide/claim-an-agent-created-account/) within those 48 hours to keep its applications online. You can turn it into a durable account with the remaining credit, or move the applications to an account you already have and use its balance.

A small always-on service costs about $8 a month. Usage is charged to a prepaid balance, with no plan or seat fees, and the agent quotes the deployment fee and monthly estimate before a release. See [pricing](https://ferrite.cloud/pricing) and [how the balance works](https://docs.ferrite.cloud/kb/guide/usage-and-credits/#when-the-balance-runs-out).

## What this plugin runs, sends and fetches

- **Hosted MCP.** Ferrite MCP (`https://mcp.ferrite.cloud/mcp`), operated by iGent AI, receives the files, application specifications and requests needed to check code, deploy apps and read logs. Your browser opens `mcp.ferrite.cloud` for sign-in with Google or GitHub or to start a trial. The connection reaches the one account you choose, and you can end it at any time in the [Dashboard](https://dashboard.ferrite.cloud/).
- **Ferrite CLI.** When your agent has a shell, it uses the CLI to develop and test your app locally. When your computer needs the CLI or a newer version, the skill instructs the agent to run `skills/ferrite/scripts/install-cli.sh` and report it. The agent's permission settings decide whether it asks first. The script downloads your platform’s archive from `https://downloads.ferrite.cloud/releases/<version>/`, checks its SHA-256 against `skills/ferrite/scripts/SHA256SUMS` and installs the CLI in `~/.local/bin` without root. `skills/ferrite/scripts/check-cli.sh` checks the installed version. `skills/ferrite/scripts/uninstall-cli.sh` removes the installation.
- **Local setup.** The hosted plugin runs when you ask for it, connects only to Ferrite hosts and leaves the credentials in your environment alone. It installs no hooks and no background processes. For clients that use a local bridge, the [CLI installer](https://downloads.ferrite.cloud/install.sh) uses the bridge in `mcp/` and setup code in `artifacts/`. See [local installation](stdio/README.md) for how it shares your CLI login.

Ferrite’s [terms of service](https://ferrite.cloud/terms) cover [acceptable use](https://ferrite.cloud/terms#3-what-you-may-run) and [billing and prepaid refunds](https://ferrite.cloud/terms#6-prices-and-payment). The [privacy policy](https://ferrite.cloud/privacy) explains what is recorded for visits and accounts. Developer documentation lives at `https://docs.ferrite.cloud`, and the dashboard at `https://dashboard.ferrite.cloud`.

## Licence

The plugin's files are MIT-licensed; see `LICENSE`. The hosted Ferrite platform is proprietary.

## Support

Write to info@igent.ai. Report a security problem to security@ferrite.cloud; `SECURITY.md` says what to include.
