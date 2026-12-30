#!/bin/sh
# Installs love, lovecode's coding agent for the terminal:
#   curl -fsSL https://ai-agent.fireclaw.in/install.sh | sh
# It goes in ~/.local/bin (or LOVE_DIR) and needs no sudo. After that it keeps
# itself new; LOVE_NO_UPDATE=1 turns that off.
set -eu

releases="${LOVE_RELEASES:-https://github.com/akashmahlaz/LoveCode/releases}"
dir="${LOVE_DIR:-$HOME/.local/bin}"

stop() { printf '%s\n' "$1" >&2; exit 1; }
get() { curl -fsSL --retry 3 --connect-timeout 10 "$1" -o "$2"; }

main() {
  command -v curl >/dev/null || stop "love's installer needs curl."
  case "$(uname -s)" in
    Darwin) system=apple-darwin ;;
    Linux) system=unknown-linux-musl ;;
    *) stop "love runs on macOS and Linux. On Windows, use it inside WSL." ;;
  esac
  case "$(uname -m)" in
    arm64 | aarch64) arch=aarch64 ;;
    x86_64 | amd64) arch=x86_64 ;;
    *) stop "There is no love for $(uname -m) yet." ;;
  esac
  # A terminal running through Rosetta says x86_64 on an Apple silicon Mac.
  if [ "$system" = apple-darwin ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then arch=aarch64; fi

  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  name="love-$arch-$system"
  get "$releases/latest/download/VERSION" "$tmp/VERSION" || stop "Couldn't reach the releases. Try again in a moment."
  version="$(tr -d '[:space:]' < "$tmp/VERSION")"
  case "$version" in '' | *[!0-9.]*) stop "The releases gave no version. Try again in a moment." ;; esac
  printf 'Getting love %s\n' "$version"
  get "$releases/download/love-v$version/SHA256SUMS" "$tmp/SHA256SUMS" || stop "Couldn't get the checksums."
  get "$releases/download/love-v$version/$name" "$tmp/$name" || stop "Couldn't get $name."

  want="$(awk -v n="$name" '$2 == n { print $1 }' "$tmp/SHA256SUMS")"
  if command -v sha256sum >/dev/null; then is="$(sha256sum "$tmp/$name")"; else is="$(shasum -a 256 "$tmp/$name")"; fi
  [ -n "$want" ] && [ "${is%% *}" = "$want" ] || stop "The download came broken; nothing was installed."

  mkdir -p "$dir"
  chmod 755 "$tmp/$name"
  "$tmp/$name" --version >/dev/null || stop "love doesn't run on this computer."
  # Through a name of its own, so a love that is open isn't disturbed.
  cp "$tmp/$name" "$dir/.love-new"
  mv -f "$dir/.love-new" "$dir/love"
  printf 'love %s is in %s\n' "$version" "$dir"

  if [ "$system" = unknown-linux-musl ] && ! command -v bwrap >/dev/null; then
    printf '%s\n' "Install bubblewrap too (apt, dnf or pacman): love runs commands inside it."
  fi
  case ":$PATH:" in
    *":$dir:"*) printf '\n  cd your/project\n  love\n' ;;
    *) printf '\nAdd it to your PATH, then start love in a project:\n\n  export PATH="%s:$PATH"\n' "$dir" ;;
  esac
}

main
