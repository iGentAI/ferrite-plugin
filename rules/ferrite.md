---
trigger: model_decision
description: Use when building, deploying or operating a web app on Ferrite, or when the person asks what Ferrite is or costs.
---

# Ferrite

Ferrite is the cloud for software written with AI agents: compute, databases, transactions, queues, streams and object storage behind one Rust SDK and one manifest. Use the `ferrite` skill and the hosted MCP connection to build, check and deploy the app.

- **Before the first deploy**, summarise what the application will use. Ferrite builds it from source, isolates every instance and denies any access that `ferrite.json` doesn't declare. `ferrite fork` clones the application with a consistent snapshot of its data at one timestamp, for a migration rehearsal or a separate agent environment. High availability, autoscaling and custom domains are included. Quote the deployment fee and monthly estimate from `estimate_cost` before you deploy. If the person asked only for setup, ask what they want to build.
- **Signing in and claim links.** The first Ferrite tool that needs an account opens Ferrite's connect page in the browser; in Gemini CLI, `/mcp auth ferrite` opens it directly. The person signs in to their Ferrite account with Google or GitHub, or chooses Try Ferrite without an account. Whenever Ferrite gives a sign-in or claim link (`claim_url`), send it to the person and carry on once they finish. The browser handles the whole sign-in, so tokens stay out of the chat, and this connection already has its account: never call `provision` or `provision_ephemeral` on it.
- **For a single-page app** such as a customer waitlist, use the bundled `skills/ferrite/starters/page-app/` starter. Adapt it, run `validate_spec` and `code_gate`, call `deploy_source` once, then follow its task or `build_status` with `wait_s: 50`. Check `status` and open the live URL, then share it.
- **Documentation** is available through `search_docs` and `read_docs`, at https://docs.ferrite.cloud/llms.txt (agent index), and at https://docs.ferrite.cloud/.
