# Ferrite

Ferrite is the cloud for software written with AI agents. An application is a safe Rust service with one dependency, the SDK, and a manifest, `ferrite.json`, that declares its data services, routes and outbound destinations. Ferrite builds it from source, verifies the build before every start and serves it at its own HTTPS address.

The platform provides compute, a key-value database, transactions, queues, streams and object storage. Database reads are linearizable by default, and an acknowledged write is on disk on a majority of three replicas. `ferrite fork` clones a running application, with a consistent snapshot of its data at a single timestamp. The application reaches only the services and outbound hosts that `ferrite.json` names. Secrets are set separately, with `ferrite secrets set` or MCP `set_secret`. Usage draws on a prepaid balance.

## How to work with Ferrite

- **The guide is the skill.** Read `skills/ferrite/SKILL.md` before building, checking, deploying or operating a Ferrite application, and follow the references it names under `skills/ferrite/references/`.
- **Connect the hosted MCP server.** Add `https://mcp.ferrite.cloud/mcp` to your MCP configuration as a remote server named `ferrite` (Streamable HTTP). The first tool that needs an account opens Ferrite's connect page in the browser, where the person signs in to their Ferrite account or chooses **Try Ferrite without an account**. Never ask the person for a token.
- **If you cannot add an MCP server from this file**, read the setup document at https://dashboard.ferrite.cloud/agent-setup/SKILL.md and follow the path that fits what you can do.
- **Once installed**, verify with a read-only `account` check, summarise what Ferrite provides and what an application costs (`estimate_cost`). If the person hasn't named an application, ask what they want to build.
- **Browser links.** Whenever Ferrite needs a sign-in or produces a claim link (`claim_url`), send the link to the person and carry on once they finish.

Docs for agents: https://docs.ferrite.cloud/llms.txt (human docs: https://docs.ferrite.cloud/, terms: https://ferrite.cloud/terms, privacy: https://ferrite.cloud/privacy).
