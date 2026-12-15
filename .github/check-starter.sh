#!/bin/sh
# Follow the skill's fast path (skills/ferrite/SKILL.md, "Fast path") with the
# installed `ferrite` CLI, step for step: scaffold `hello`, put the bundled
# page-app starter's files in it, then validate, check against upstream Core,
# compile and test. Nothing here may be a step the skill does not give.
# The checkout is never written.
set -eu

root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
starter="$root/skills/ferrite/starters/page-app"
work=$(mktemp -d "${TMPDIR:-/tmp}/ferrite-starter.XXXXXX")
trap 'rm -rf "$work"' EXIT HUP INT TERM

ferrite --version
cd "$work"
ferrite new hello page-app >/dev/null
cp "$starter/src/main.rs" page-app/src/main.rs
printf '#![forbid(unsafe_code)]\n' > page-app/src/lib.rs
cp "$starter/spec.json" page-app/ferrite.json

cd page-app
ferrite validate
ferrite check --no-cargo --target upstream
ferrite check
ferrite test

# The three files as an agent without a shell submits them to `deploy_source`:
# the same source and spec, with the manifest that names ../ferrite-app.
cp -R "$starter" "$work/mcp"
cd "$work/mcp"
cp spec.json ferrite.json
ferrite check --no-cargo --target upstream
