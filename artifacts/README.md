# Setup script and npm runner

Use the Ferrite installer to connect your local coding agent, or run the CLI from the npm-compatible archive. Both paths verify the executable before use.

- `ferrite-setup.mjs` installs the Ferrite CLI, copies the MCP bridge into the user's data directory, and registers it with Codex, Claude Code, OpenCode and Pi. `https://downloads.ferrite.cloud/install.sh` runs it. It accepts a published CLI only when the release key signed the checksum list, and a bundled one only when its checksum matches.
- `ferrite-cli-runner.mjs` is the entry point of the npm-compatible archive. It verifies the bundled archive, installs the binary in a versioned user cache, verifies that copy on each run, and forwards arguments and signals to the CLI.

The release bundle includes `ferrite-cli-<version>-<target>.tar.gz` and `SHA256SUMS`. The skill’s installer uses `skills/ferrite/scripts/SHA256SUMS`. Choose `darwin-arm64`, `linux-x86_64` or `linux-arm64` for your platform. On other systems, [connect your agent to hosted MCP](https://docs.ferrite.cloud/developers/plugin/).
