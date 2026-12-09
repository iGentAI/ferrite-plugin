#!/bin/sh
# Check the bundled page-app starter with the installed `ferrite` CLI: the spec
# validator, the local admission gate against upstream Core, `cargo check`, and
# the starter's own unit tests. The starter names its SDK as ../ferrite-app (the
# layout Ferrite's build uses), so the SDK a fresh `ferrite new` scaffold
# vendors is placed beside a copy of it. The checkout is never written.
set -eu

root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/ferrite-starter.XXXXXX")
trap 'rm -rf "$work"' EXIT HUP INT TERM

ferrite --version
cp -R "$root/skills/ferrite/starters/page-app" "$work/page-app"
cp "$work/page-app/spec.json" "$work/page-app/ferrite.json"
(cd "$work" && ferrite new hello sdk-source >/dev/null)
cp -R "$work/sdk-source/vendor/ferrite-app" "$work/ferrite-app"

cd "$work/page-app"
ferrite validate --spec spec.json
ferrite check --no-cargo --target upstream
ferrite check
ferrite test
