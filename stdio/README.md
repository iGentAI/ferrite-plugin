# Use Ferrite with a local coding agent

Build and test an app on your machine, then ask your agent to deploy it to Ferrite. The CLI and the local MCP bridge share your Ferrite login. You can switch between your editor and terminal and keep working on the same app.

For example, add pickup windows to your online store. Your agent can test the checkout flow locally, quote the cost of the updated app and deploy it to the same address your customers already use.

## Install

Run the checksum-verified installer on macOS with Apple silicon, or on Linux with x86-64 or ARM64 (aarch64) and glibc 2.34 or newer:

```sh
curl -fsSL https://downloads.ferrite.cloud/install.sh | sh
```

With Node.js 18 or newer and `tar` installed, the installer registers the local MCP bridge in each Codex, Claude Code, OpenCode and Pi client it finds. The CLI and bridge share a credential on disk, keeping bearer tokens out of client configuration files. [Set up your agent](https://docs.ferrite.cloud/developers/plugin/).

## Choose your account

Run `ferrite account` to confirm the active login. Use `ferrite login --sign-in` to connect to an existing account. If you start with no login, setup can open a trial with `ferrite login --ephemeral`. You get $5 of credit for 48 hours, with no card required.

[Claim the trial](https://docs.ferrite.cloud/kb/guide/claim-an-agent-created-account/) before it expires to keep your apps online. Keep the trial as your own account to retain the remaining credit, or move your apps to an account you already own.

## Estimate a deployment

Run `ferrite cost` in the project directory to see the deployment fee and monthly estimate. A small always-on app costs about $8 a month. You pay for usage from a prepaid balance, with no plan or seat fees. [Track usage and add credit](https://docs.ferrite.cloud/kb/guide/usage-and-credits/).

## Licence

The plugin's own files (the skill, the MCP bridge, and the installer scripts) are MIT-licensed. The hosted Ferrite platform is proprietary and not open source.

Each `ferrite-cli-<version>-<target>.tar.gz` archive contains the `ferrite` executable and the repository `LICENSE` file under the same MIT licence terms, with no separate end-user licence agreement.

## Requirements and updates

The bridge needs Node.js 18 or newer. It reads the login that `ferrite login` stores in `~/.config/ferrite/credentials.toml` and sends it only to the endpoint it was issued for. Run the installer again to update the CLI and bridge together. It keeps your working login.

If a deployment is interrupted, run `ferrite deploy resume` to follow the original build.
