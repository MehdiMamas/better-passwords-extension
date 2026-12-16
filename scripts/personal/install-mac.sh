#!/bin/sh
# Installs or updates the personal build (the fork's newest personal-v* release) for Chromium
# browsers on this Mac, into one fixed folder that "Load unpacked" points at. The first time, it
# also runs setup-mac.sh, which lets that build reach Apple's helper (skip with --no-setup if the
# companion app already connected the browser). Usage: sh install-mac.sh [--no-setup]
set -eu
REPO=MehdiMamas/better-passwords-extension
DIR="$HOME/Library/Application Support/Better Passwords Personal"
setup=1
[ "${1:-}" = "--no-setup" ] && setup=0

tag=$(curl -fsSL "https://api.github.com/repos/$REPO/releases?per_page=30" |
  grep -o '"tag_name": *"personal-v[^"]*"' | head -1 | sed 's/.*"\(personal-v[^"]*\)"/\1/')
[ -n "$tag" ] || { echo "No personal release found on $REPO." >&2; exit 1; }

mkdir -p "$DIR"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fsSL -o "$tmp/chrome.zip" "https://github.com/$REPO/releases/download/$tag/better-passwords-personal-chrome.zip"
mkdir "$tmp/chrome"
unzip -q "$tmp/chrome.zip" -d "$tmp/chrome"
[ -f "$tmp/chrome/manifest.json" ] || { echo "The release's ZIP has no manifest.json." >&2; exit 1; }
# swap the folder in place: Chrome keeps the same "Load unpacked" path across updates
rm -rf "$DIR/chrome.old"
[ -d "$DIR/chrome" ] && mv "$DIR/chrome" "$DIR/chrome.old"
mv "$tmp/chrome" "$DIR/chrome"
rm -rf "$DIR/chrome.old"
echo "$tag" > "$DIR/installed-tag"

if [ "$setup" -eq 1 ]; then
  curl -fsSL "https://raw.githubusercontent.com/$REPO/$tag/scripts/setup-mac.sh" | sh
fi

echo "Installed $tag in: $DIR/chrome"
echo "First time only: open chrome://extensions, turn on Developer mode, choose Load unpacked and pick that folder."
echo "After an update: click the reload arrow on Better Passwords in chrome://extensions."
