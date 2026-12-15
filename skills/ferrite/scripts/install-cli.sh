#!/bin/sh
set -eu

usage() {
  printf '%s\n' 'usage: install-cli.sh [--bin-dir DIR] [--force]'
}

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PLUGIN_ROOT=$(CDPATH= cd -- "$SCRIPT_DIR/../../.." && pwd)
VERSION=$(sed -n '1p' "$PLUGIN_ROOT/VERSION")
BIN_DIR=${FERRITE_CLI_BIN_DIR:-${XDG_BIN_HOME:-$HOME/.local/bin}}
FORCE=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --bin-dir)
      [ "$#" -ge 2 ] || { usage >&2; exit 64; }
      BIN_DIR=$2
      shift 2
      ;;
    --force)
      FORCE=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      usage >&2
      exit 64
      ;;
  esac
done

case "$(uname -s):$(uname -m)" in
  Darwin:arm64) TARGET=darwin-arm64 ;;
  Linux:x86_64) TARGET=linux-x86_64 ;;
  Linux:aarch64|Linux:arm64) TARGET=linux-arm64 ;;
  *)
    printf 'ferrite installer: unsupported platform %s/%s\n' "$(uname -s)" "$(uname -m)" >&2
    exit 65
    ;;
esac

DEST="$BIN_DIR/ferrite"
RECEIPT="$BIN_DIR/.ferrite-plugin-receipt"
# Whether version $1 is a later release than $2, comparing x.y.z as numbers.
is_newer() {
  awk -v a="$1" -v b="$2" 'BEGIN {
    if (a !~ /^[0-9]+\.[0-9]+\.[0-9]+$/) exit 1
    split(a, x, "."); split(b, y, ".")
    for (i = 1; i <= 3; i++) if (x[i] + 0 != y[i] + 0) exit !(x[i] + 0 > y[i] + 0)
    exit 1
  }'
}
if [ -x "$DEST" ] && [ "$FORCE" -eq 0 ]; then
  INSTALLED=$("$DEST" --version 2>/dev/null | awk 'NR == 1 { print $2 }')
  if [ "$INSTALLED" = "$VERSION" ] || is_newer "$INSTALLED" "$VERSION"; then
    if ! "$DEST" add --help >/dev/null 2>&1; then
      printf 'ferrite installer: %s has version %s but lacks the required command surface; rerun with --force to replace it\n' \
        "$DEST" "$INSTALLED" >&2
      exit 73
    fi
    if [ "$INSTALLED" = "$VERSION" ]; then
      printf 'Ferrite CLI %s is already installed at %s\n' "$VERSION" "$DEST"
    else
      printf 'Ferrite CLI %s at %s is newer than %s, so it was kept\n' "$INSTALLED" "$DEST" "$VERSION"
    fi
    exit 0
  fi
  printf 'ferrite installer: %s contains version %s; rerun with --force to replace it\n' \
    "$DEST" "${INSTALLED:-unknown}" >&2
  exit 73
fi

ARCHIVE_NAME="ferrite-cli-$VERSION-$TARGET.tar.gz"
LOCAL_ARCHIVE="$PLUGIN_ROOT/artifacts/$ARCHIVE_NAME"
LOCAL_CHECKSUMS="$PLUGIN_ROOT/artifacts/SHA256SUMS"
FETCH_DIR=
CANDIDATE_DIR=
cleanup() {
  [ -n "$CANDIDATE_DIR" ] && find "$CANDIDATE_DIR" -depth -delete 2>/dev/null || true
  [ -n "${FETCH_DIR:-}" ] && find "$FETCH_DIR" -depth -delete 2>/dev/null || true
}
trap cleanup EXIT HUP INT TERM

if [ -f "$LOCAL_ARCHIVE" ]; then
  ARCHIVE="$LOCAL_ARCHIVE"
  CHECKSUMS="$LOCAL_CHECKSUMS"
  if [ ! -f "$CHECKSUMS" ]; then
    printf '%s\n' 'ferrite installer: checksum manifest is missing' >&2
    exit 67
  fi
  EXPECTED=$(awk -v name="$ARCHIVE_NAME" '$2 == name { print $1 }' "$CHECKSUMS")
  if [ -z "$EXPECTED" ]; then
    printf 'ferrite installer: no pinned checksum for %s\n' "$ARCHIVE_NAME" >&2
    exit 67
  fi
else
  # Hosted plugin installs carry no binary; fetch from Ferrite's download host
  # and verify against the checksum pinned in this plugin's SHA256SUMS.
  DOWNLOAD_URL="https://downloads.ferrite.cloud/releases/$VERSION/$ARCHIVE_NAME"
  CHECKSUMS="$SCRIPT_DIR/SHA256SUMS"
  if [ ! -f "$CHECKSUMS" ]; then
    printf 'ferrite installer: this plugin has no CLI artifact for %s\n' "$TARGET" >&2
    exit 66
  fi
  command -v curl >/dev/null 2>&1 || { printf '%s\n' 'ferrite installer: curl is required' >&2; exit 69; }
  EXPECTED=$(awk -v name="$ARCHIVE_NAME" '$2 == name { print $1 }' "$CHECKSUMS")
  if [ -z "$EXPECTED" ]; then
    printf 'ferrite installer: no pinned checksum for %s\n' "$ARCHIVE_NAME" >&2
    exit 67
  fi
  FETCH_DIR=$(mktemp -d "${TMPDIR:-/tmp}/ferrite-cli-fetch.XXXXXX")
  ARCHIVE="$FETCH_DIR/$ARCHIVE_NAME"
  if ! curl -fsSL --proto '=https' --tlsv1.2 --max-filesize 67108864 -o "$ARCHIVE" "$DOWNLOAD_URL"; then
    printf 'ferrite installer: could not download %s\n' "$DOWNLOAD_URL" >&2
    exit 66
  fi
fi
if command -v sha256sum >/dev/null 2>&1; then
  ACTUAL=$(sha256sum "$ARCHIVE" | awk '{ print $1 }')
elif command -v shasum >/dev/null 2>&1; then
  ACTUAL=$(shasum -a 256 "$ARCHIVE" | awk '{ print $1 }')
else
  printf '%s\n' 'ferrite installer: shasum or sha256sum is required' >&2
  exit 69
fi
if [ "$ACTUAL" != "$EXPECTED" ]; then
  printf 'ferrite installer: checksum mismatch for %s\n' "$ARCHIVE_NAME" >&2
  exit 68
fi

if tar -tzf "$ARCHIVE" | awk '/(^\/|(^|\/)\.\.($|\/))/ { bad=1 } END { exit bad ? 0 : 1 }'; then
  printf '%s\n' 'ferrite installer: archive contains an unsafe path' >&2
  exit 70
fi
# Unpack beside the destination: a temporary directory may be mounted noexec.
mkdir -p "$BIN_DIR"
CANDIDATE_DIR=$(mktemp -d "$BIN_DIR/.ferrite-install.XXXXXX")
tar -xzf "$ARCHIVE" -C "$CANDIDATE_DIR"
if [ ! -f "$CANDIDATE_DIR/ferrite" ] || [ -L "$CANDIDATE_DIR/ferrite" ]; then
  printf '%s\n' 'ferrite installer: archive does not contain a regular ferrite binary' >&2
  exit 70
fi
if ! REPORTED=$("$CANDIDATE_DIR/ferrite" --version); then
  printf '%s\n' 'ferrite installer: the CLI does not run on this machine, so nothing was installed' >&2
  if [ "$(uname -s)" = Linux ]; then
    printf '%s\n' 'The Linux build needs glibc 2.34 or newer (Ubuntu 22.04, Debian 12 or later). musl systems such as Alpine are not supported.' >&2
  fi
  exit 71
fi
ACTUAL_VERSION=$(printf '%s\n' "$REPORTED" | awk 'NR == 1 { print $2 }')
if [ "$ACTUAL_VERSION" != "$VERSION" ]; then
  printf 'ferrite installer: artifact version %s does not match pinned version %s\n' \
    "${ACTUAL_VERSION:-unknown}" "$VERSION" >&2
  exit 71
fi
if ! "$CANDIDATE_DIR/ferrite" add --help >/dev/null 2>&1; then
  printf 'ferrite installer: artifact %s lacks the required command surface\n' "$ARCHIVE_NAME" >&2
  exit 71
fi

install -m 0755 "$CANDIDATE_DIR/ferrite" "$DEST.tmp.$$"
mv -f "$DEST.tmp.$$" "$DEST"
# The archive carries the licence the binary is distributed under; keep it
# beside the receipt so the terms travel with the installation.
LICENSE_DEST="$BIN_DIR/.ferrite-LICENSE"
if [ -f "$CANDIDATE_DIR/LICENSE" ] && [ ! -L "$CANDIDATE_DIR/LICENSE" ]; then
  install -m 0644 "$CANDIDATE_DIR/LICENSE" "$LICENSE_DEST.tmp.$$"
  mv -f "$LICENSE_DEST.tmp.$$" "$LICENSE_DEST"
else
  LICENSE_DEST=
  rm -f "$BIN_DIR/.ferrite-LICENSE"
fi
printf 'version=%s\nsha256=%s\npath=%s\nlicense=%s\n' "$VERSION" "$EXPECTED" "$DEST" "$LICENSE_DEST" > "$RECEIPT.tmp.$$"
chmod 0600 "$RECEIPT.tmp.$$"
mv -f "$RECEIPT.tmp.$$" "$RECEIPT"
printf 'Installed Ferrite CLI %s at %s\n' "$VERSION" "$DEST"
