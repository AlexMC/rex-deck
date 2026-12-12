#!/bin/sh
# Regenerates the plugin's images, and the Marketplace app icon, from the pixel dino in scripts/dino-logo.mjs.
# Needs rsvg-convert.
set -eu
root=$(CDPATH= cd "$(dirname "$0")/.." && pwd)
imgs="$root/me.alexcarvalho.rexdeck.sdPlugin/imgs"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT HUP INT TERM

node "$root/scripts/dino-logo.mjs" "$work"
cp "$work/rex_logo.svg" "$imgs/rex_logo.svg"
cp "$work/dino-white.svg" "$imgs/action-icon.svg"

dino=$(sed -e 's/<svg [^>]*>//' -e 's#</svg>##' "$work/dino-white.svg")
cat > "$work/plugin-icon.svg" <<SVG
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 144 144">
  <rect width="144" height="144" rx="30" fill="#11111b"/>
  <svg x="22" y="18" width="100" height="100" viewBox="0 0 20 20">$(printf '%s' "$dino" | sed 's/#ffffff/#a6e3a1/')</svg>
  <text x="72" y="132" font-family="Menlo" font-weight="700" font-size="22" fill="#cdd6f4" text-anchor="middle">rex</text>
</svg>
SVG
# Elgato's guidelines: a 256 px plugin icon with a 512 px high-DPI one, and a 288 px app icon for the Marketplace listing.
rsvg-convert -w 256 -h 256 "$work/plugin-icon.svg" -o "$imgs/plugin-icon.png"
rsvg-convert -w 512 -h 512 "$work/plugin-icon.svg" -o "$imgs/plugin-icon@2x.png"
mkdir -p "$root/artifacts/marketplace"
rsvg-convert -w 288 -h 288 "$work/plugin-icon.svg" -o "$root/artifacts/marketplace/app-icon.png"
rsvg-convert -w 28 -h 28 "$work/dino-white.svg" -o "$imgs/category-icon.png"
rsvg-convert -w 56 -h 56 "$work/dino-white.svg" -o "$imgs/category-icon@2x.png"
echo "Wrote icons to $imgs"
