# Local installation with the Ferrite CLI and MCP bridge

The Ferrite CLI scaffolds, checks, tests, runs and deploys an application from your machine. A local MCP bridge gives your coding agent the same operations and shares the CLI's login, so both work on one account.

`ferrite dev` runs the application against a local emulator that implements the same SDK interfaces as the production data services. `ferrite check` and `ferrite cost` validate the manifest and quote the monthly cost before `ferrite deploy` submits a build.

## Install

Run the checksum-verified installer on macOS with Apple silicon, or on Linux with x86-64 or ARM64 (aarch64) and glibc 2.34 or newer:

```sh
curl -fsSL https://downloads.ferrite.cloud/install.sh | sh
```

With Node.js 18 or newer and `tar` installed, the installer sets up every Codex, Claude Code, OpenCode and Pi client it finds. Your login stays in one private file on disk, and your clients’ configuration files stay free of tokens. [Set up your agent](https://docs.ferrite.cloud/developers/plugin/).

## Choose your account

Run `ferrite account` to confirm the active login. Use `ferrite login --sign-in` to connect to an existing account. Without an account, open a trial with `ferrite login --ephemeral`. It includes $5 of credit for 48 hours, with no card required.

[Claim the trial](https://docs.ferrite.cloud/kb/guide/claim-an-agent-created-account/) within those 48 hours to keep your apps online. Keep it as your own account with the remaining credit, or move your apps to an account you already own.

## Estimate the cost

Run `ferrite cost` in the project directory to see the deployment fee and monthly estimate. A small always-on service costs about $8 a month. Usage is charged to a prepaid balance, with no plan or seat fees. [Track usage and add credit](https://docs.ferrite.cloud/kb/guide/usage-and-credits/).

## Requirements and updates

The bridge runs on Node.js 18 or newer. It reads the login that `ferrite login` stores in `~/.config/ferrite/credentials.toml` and sends it only to the endpoint it was issued for. Run the installer again to update the CLI and bridge together. It keeps your working login.

If your connection drops during a deployment, run `ferrite deploy resume` to follow the original build.

## Licence

The plugin's own files (the skill, the MCP bridge, and the installer scripts) are MIT-licensed. The hosted Ferrite platform is proprietary.

Each `ferrite-cli-<version>-<target>.tar.gz` archive contains the `ferrite` executable and the repository `LICENSE` file under the same MIT licence terms, with no separate end-user licence agreement.
