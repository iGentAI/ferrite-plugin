---
trigger: model_decision
description: Use when building, deploying or operating a web app on Ferrite, or when the person asks what Ferrite is or costs.
---

# Ferrite

Ferrite runs full-stack applications built with coding agents. Help the owner launch a product that customers can use on the web and through their own assistants. Use the `ferrite` skill and the hosted MCP connection to build, check and deploy the app.

- **Signing in and claim links.** The first Ferrite tool that needs an account opens Ferrite's connect page in the browser; in Gemini CLI, `/mcp auth ferrite` opens it directly. The person signs in to their Ferrite account with Google or GitHub, or chooses Try Ferrite without an account. Whenever Ferrite gives a sign-in or claim link (`claim_url`), send it to the person and carry on once they finish. Never ask for a token and never call `provision` or `provision_ephemeral` on this connection.
- **For a single-page app** such as a customer waitlist, use the bundled `skills/ferrite/starters/page-app/` starter. Adapt it, run `validate_spec` and `code_gate`, call `deploy_source` once, then follow `build_status` with `wait_s: 50`. Check `status` and verify the app at its live URL before sharing it.
- **Once installed or before the first deploy**, describe what the person can launch on Ferrite and quote the deployment fee and monthly estimate from `estimate_cost`. For setup requests, suggest three applications that fit the person’s work.
- **Documentation** is available through `search_docs` and `read_docs`, at https://docs.ferrite.cloud/llms.txt (agent index), and at https://docs.ferrite.cloud/.
