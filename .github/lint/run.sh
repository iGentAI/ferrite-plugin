#!/bin/sh
# Type-check (tsc --checkJs over files that opt in with // @ts-check) and lint
# (biome) this repository's JavaScript. The pinned tools install from
# package-lock.json into a directory outside the checkout, so nothing here is a
# runtime dependency and no node_modules lands in the published tree.
#
#   .github/lint/run.sh             type-check and lint
#   LINT_TOOLS_DIR=/path run.sh     reuse an install directory
set -eu

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
root=$(CDPATH='' cd -- "$here/../.." && pwd)
tools=${LINT_TOOLS_DIR:-${RUNNER_TEMP:-${TMPDIR:-/tmp}}/$(basename "$root")-lint-tools}

if ! cmp -s "$here/package-lock.json" "$tools/package-lock.json" 2>/dev/null || [ ! -x "$tools/node_modules/.bin/tsc" ]; then
  rm -rf "$tools"
  mkdir -p "$tools"
  cp "$here/package.json" "$here/package-lock.json" "$tools/"
  (cd "$tools" && npm ci --ignore-scripts --no-audit --no-fund --loglevel=error)
fi

for config in "$here"/tsconfig.json "$here"/tsconfig.strict.json; do
  [ -f "$config" ] || continue
  printf 'tsc -p %s\n' "${config#"$root"/}"
  "$tools/node_modules/.bin/tsc" -p "$config" --typeRoots "$tools/node_modules/@types"
done

cd "$root"
set --
while IFS= read -r path; do
  [ -n "$path" ] && set -- "$@" "$path"
done < "$here/lint-paths"
printf 'biome lint %s\n' "$*"
"$tools/node_modules/.bin/biome" lint --config-path="$here/biome.json" --error-on-warnings "$@"
