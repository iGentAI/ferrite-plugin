#!/bin/sh
set -eu

EXPECTED_VERSION=$(sed -n '1p' "$(CDPATH= cd -- "$(dirname -- "$0")/../../.." && pwd)/VERSION")
if ! command -v ferrite >/dev/null 2>&1; then
  printf '%s\n' '{"status":"missing","compatible":false}'
  exit 1
fi

CLI_PATH=$(command -v ferrite)
ACTUAL_VERSION=$("$CLI_PATH" --version 2>/dev/null | awk 'NR == 1 { print $2 }')
STATUS=ready
if [ "$ACTUAL_VERSION" != "$EXPECTED_VERSION" ]; then
  # A later release than this plugin's pin is kept: plugins update less often than the CLI.
  STATUS=$(awk -v a="$ACTUAL_VERSION" -v b="$EXPECTED_VERSION" 'BEGIN {
    newer = 0
    if (a ~ /^[0-9]+\.[0-9]+\.[0-9]+$/) {
      split(a, x, "."); split(b, y, ".")
      for (i = 1; i <= 3; i++) if (x[i] + 0 != y[i] + 0) { newer = x[i] + 0 > y[i] + 0; break }
    }
    print newer ? "newer" : "version_mismatch"
  }')
fi
if [ "$STATUS" = version_mismatch ]; then
  printf '{"status":"version_mismatch","compatible":false,"expected":"%s","actual":"%s","path":"%s"}\n' \
    "$EXPECTED_VERSION" "$ACTUAL_VERSION" "$CLI_PATH"
  exit 2
fi
if ! "$CLI_PATH" add --help >/dev/null 2>&1; then
  printf '{"status":"capability_mismatch","compatible":false,"expected":"%s","actual":"%s","path":"%s","missing":"add"}\n' \
    "$EXPECTED_VERSION" "$ACTUAL_VERSION" "$CLI_PATH"
  exit 2
fi
printf '{"status":"%s","compatible":true,"expected":"%s","actual":"%s","path":"%s"}\n' \
  "$STATUS" "$EXPECTED_VERSION" "$ACTUAL_VERSION" "$CLI_PATH"
