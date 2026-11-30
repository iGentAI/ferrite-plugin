# CLI artifacts

The plugin installer accepts only an artifact listed in `SHA256SUMS`, verifies
it before extraction, checks archive paths and the embedded CLI version, and
probes the required command surface before an atomic non-root install.

The directory keeps the archives of the current release (`../VERSION`) and of
the previous one, which a fleet still on that release may need. When a release
is cut, delete the archives two releases back together with their
`SHA256SUMS` rows; older archives remain in git history.

Release archive naming is:

```text
ferrite-cli-<version>-<target>.tar.gz
```

Supported target names are `darwin-arm64`, `darwin-x86_64`,
`linux-x86_64`, and `linux-arm64`. A plugin release contains only targets that
were built and verified against the plugin's required command surface; an
absent target fails explicitly and leaves MCP available. The current bundle is
verified for `darwin-arm64`, `linux-x86_64` and `linux-arm64`; all three
binaries expose the same versioned CLI and required command surface.

`ferrite-cli-runner.mjs` is the entry point for the npm-compatible archive on
the documentation site. It verifies the bundled archive, installs the selected
binary in a versioned user cache, verifies that cached binary on each run, and
forwards arguments and signals to the CLI.
