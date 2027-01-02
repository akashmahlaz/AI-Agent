#!/usr/bin/env bash
# Makes the kit: what new apps run on, ready before anyone asks. It holds
# `bin/oj` (github.com/lovablelabs/oj, runs and checks an app without Node),
# the packages of server/templates/tanstack-start, and `stamp`, which says
# which of both, and on Linux `chrome`, the browser the agents look at pages
# with (Chrome for Testing, without a window). The server reads it from LOVECODE_KIT_DIR.
# Run it on the kind of machine that will use it: some packages are built for
# one system. Needs curl, tar, unzip and npm (npm only here, not where it is used).
# Usage: bash ops/kit.sh <folder>        make it there
#        bash ops/kit.sh --stamp         only say which one this would be
set -euo pipefail
OJ=0.5.21
CHROME=159.0.8154.112
HERE=$(cd "$(dirname "$0")/.." && pwd)
APP=$HERE/server/templates/tanstack-start
sum() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi | awk '{print $1}'; }
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) NAME=aarch64-apple-darwin SUM=f9a4f685cf15b17c0a8f302208057ea0138feab7a38222ffb3bb2ab52287f0d4 ;;
  Linux-x86_64) NAME=x86_64-unknown-linux-gnu SUM=da7d7b274aa24740599f9265d8fa5e2218b9d61753657ff7e1d864048cda46d0
    CHROME_NAME=linux64 CHROME_SUM=698e182d4e1144476a76e1453057a7cd8b4a5532270ff8813942df620b02a802 ;;
  Linux-aarch64) NAME=aarch64-unknown-linux-gnu SUM=b3485ac5442657365878054f8de00b7f01247aea2e3f8357fab4db03f9c7095e
    CHROME_NAME=linux-arm64 CHROME_SUM=c9133d3f2ab193c266b6b5611e65d30813c8168896e15d00440df4030757bd00 ;;
  *) echo "OJ has no build for $(uname -sm)" >&2; exit 1 ;;
esac
STAMP="$OJ-$NAME-$(cat "$APP/package-lock.json" "$HERE/ops/kit.sh" > /tmp/kit.$$; sum /tmp/kit.$$; rm -f /tmp/kit.$$)"
if [[ "${1:?folder}" == "--stamp" ]]; then echo "$STAMP"; exit 0; fi

TO=$1
if [[ -f "$TO/stamp" && "$(cat "$TO/stamp")" == "$STAMP" ]]; then echo "The kit in $TO is this one already."; exit 0; fi
NEW=$(mktemp -d)
trap 'rm -rf "$NEW"' EXIT
mkdir -p "$NEW/bin" "$NEW/oj"
# OJ_TARBALL: one that is here already, checked the same way.
if [[ -n "${OJ_TARBALL:-}" ]]; then cp "$OJ_TARBALL" "$NEW/oj.tgz"; else
  curl -fsSL --retry 5 --retry-all-errors -o "$NEW/oj.tgz" "https://github.com/lovablelabs/oj/releases/download/v$OJ/oj-$NAME.tar.gz"
fi
[[ "$(sum "$NEW/oj.tgz")" == "$SUM" ]] || { echo "OJ's file isn't the one we know. Nothing was installed." >&2; exit 1; }
tar -xzf "$NEW/oj.tgz" -C "$NEW/oj"
install -m 0755 "$(find "$NEW/oj" -type f -name oj | head -1)" "$NEW/bin/oj"
rm -rf "$NEW/oj" "$NEW/oj.tgz"
# A Mac has its own Chrome.
if [[ -n "${CHROME_NAME:-}" ]]; then
  curl -fsSL --retry 5 --retry-all-errors -o "$NEW/chrome.zip" "https://storage.googleapis.com/chrome-for-testing-public/$CHROME/$CHROME_NAME/chrome-headless-shell-$CHROME_NAME.zip"
  [[ "$(sum "$NEW/chrome.zip")" == "$CHROME_SUM" ]] || { echo "The browser's file isn't the one we know. Nothing was installed." >&2; exit 1; }
  unzip -q "$NEW/chrome.zip" -d "$NEW/unzip"
  mv "$NEW/unzip/chrome-headless-shell-$CHROME_NAME" "$NEW/chrome"
  rm -rf "$NEW/unzip" "$NEW/chrome.zip"
fi
cp "$APP/package.json" "$APP/package-lock.json" "$NEW/"
(cd "$NEW" && npm ci --ignore-scripts --no-audit --no-fund --loglevel=error)
echo "$STAMP" > "$NEW/stamp"
chmod -R a+rX "$NEW"
mkdir -p "$(dirname "$TO")"
rm -rf "$TO.old"; if [[ -e "$TO" ]]; then mv "$TO" "$TO.old"; fi
mv "$NEW" "$TO"; rm -rf "$TO.old"
trap - EXIT
echo "The kit is in $TO ($(du -sh "$TO" | awk '{print $1}'))."
