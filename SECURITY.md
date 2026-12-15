# Security

Report a security problem in this plugin, in the Ferrite command-line tool or in the hosted Ferrite platform to security@ferrite.cloud. Please do not open a public issue for it.

Include what you found, the steps that reproduce it, the plugin version from `VERSION`, and the agent and operating system you used. If the report concerns a deployed application, name its address.

This repository holds no binaries other than its icons. It contains the skills, the agent manifests, three shell scripts under `skills/ferrite/scripts/`, and the source of the local setup: the MCP bridge in `mcp/` and `lib/`, the setup script and npm runner in `artifacts/`, and a vendored JSON parser in `vendor/`. The skill's installer downloads the Ferrite CLI from `https://downloads.ferrite.cloud` and refuses an archive whose SHA-256 differs from the checksum pinned in `skills/ferrite/scripts/SHA256SUMS`. A mismatch between a published archive and that file is worth a report.
