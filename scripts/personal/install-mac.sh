#!/bin/sh
# Installs or updates the personal build (the fork's newest personal-v* release) for Chromium
# browsers on this Mac, into one fixed folder that "Load unpacked" points at. The first time, it
# also runs setup-mac.sh, which lets that build reach Apple's helper. It installs bp-agent too
# (agent sign-in and updates for this build) (skip with --no-setup if the
# companion app already connected the browser). Usage: sh install-mac.sh [--no-setup]
set -eu
REPO=MehdiMamas/better-passwords-extension
DIR="$HOME/Library/Application Support/Better Passwords Personal"
setup=1
[ "${1:-}" = "--no-setup" ] && setup=0

tag=$(curl -fsSL "https://api.github.com/repos/$REPO/releases?per_page=30" |
  grep -o '"tag_name": *"personal-v[^"]*"' | sed 's/.*"\(personal-v[^"]*\)"/\1/' | sort -V | tail -1)
# sort -V: GitHub lists 2.10.3.9 before 2.10.3.10, so "first" isn't "newest"
[ -n "$tag" ] || { echo "No personal release found on $REPO." >&2; exit 1; }

mkdir -p "$DIR"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fsSL -o "$tmp/release.json" "https://api.github.com/repos/$REPO/releases/tags/$tag"
# each download must match the SHA-256 GitHub lists for that asset (plutil reads JSON)
verify() {
  i=0
  while name=$(plutil -extract "assets.$i.name" raw -o - "$tmp/release.json" 2>/dev/null); do
    if [ "$name" = "$1" ]; then
      want=$(plutil -extract "assets.$i.digest" raw -o - "$tmp/release.json")
      got="sha256:$(shasum -a 256 "$2" | cut -d' ' -f1)"
      [ "$want" = "$got" ] && return 0
      echo "$1 does not match its checksum; nothing was installed." >&2
      exit 1
    fi
    i=$((i + 1))
  done
  echo "$1 is not in release $tag." >&2
  exit 1
}
curl -fsSL -o "$tmp/chrome.zip" "https://github.com/$REPO/releases/download/$tag/better-passwords-personal-chrome.zip"
verify better-passwords-personal-chrome.zip "$tmp/chrome.zip"
mkdir "$tmp/chrome"
unzip -q "$tmp/chrome.zip" -d "$tmp/chrome"
[ -f "$tmp/chrome/manifest.json" ] || { echo "The release's ZIP has no manifest.json." >&2; exit 1; }
# swap the folder in place: Chrome keeps the same "Load unpacked" path across updates
rm -rf "$DIR/chrome.old"
[ -d "$DIR/chrome" ] && mv "$DIR/chrome" "$DIR/chrome.old"
mv "$tmp/chrome" "$DIR/chrome"
rm -rf "$DIR/chrome.old"
echo "$tag" > "$DIR/installed-tag"

# bp-agent: agent sign-in's relay and the updater (it swaps new releases into the folder above)
arch=$(uname -m); [ "$arch" = "arm64" ] || arch=x64
curl -fsSL -o "$tmp/bp-agent" "https://github.com/$REPO/releases/download/$tag/bp-agent-darwin-$arch"
verify "bp-agent-darwin-$arch" "$tmp/bp-agent"
chmod +x "$tmp/bp-agent"
"$tmp/bp-agent" install
DATA="$HOME/Library/Application Support/Better Passwords"
mkdir -p "$DATA"
printf '%s\n' "$DIR/chrome" > "$DATA/extension-dir"

if [ "$setup" -eq 1 ]; then
  curl -fsSL "https://raw.githubusercontent.com/$REPO/$tag/scripts/setup-mac.sh" | sh
fi

echo "Installed $tag in: $DIR/chrome"
echo "First time only: open chrome://extensions, turn on Developer mode, choose Load unpacked and pick that folder."
echo "After an update: click the reload arrow on Better Passwords in chrome://extensions."
