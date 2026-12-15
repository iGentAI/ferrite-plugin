# Setup script and npm runner

This directory holds source only. The CLI archives and their `SHA256SUMS` are added when a release bundle is packaged, and the checksums the skill's installer uses are in `skills/ferrite/scripts/SHA256SUMS`.

- `ferrite-setup.mjs` installs the Ferrite CLI, copies the MCP bridge into the user's data directory, and registers it with Codex, Claude Code, OpenCode and Pi. `https://downloads.ferrite.cloud/install.sh` runs it. It accepts a published CLI only when the release key signed the checksum list, and a bundled one only when its checksum matches.
- `ferrite-cli-runner.mjs` is the entry point of the npm-compatible archive. It verifies the bundled archive, installs the binary in a versioned user cache, verifies that copy on each run, and forwards arguments and signals to the CLI.

An archive is named `ferrite-cli-<version>-<target>.tar.gz`. Releases cover `darwin-arm64`, `linux-x86_64` and `linux-arm64`. On another platform both scripts stop with a message, and the hosted MCP server still works.
