#!/bin/sh
# Zips profiles/Rex Deck+.streamDeckProfile.contents into the profile the plugin installs on first load.
set -eu
root=$(CDPATH= cd "$(dirname "$0")/.." && pwd)
source="$root/profiles/Rex Deck+.streamDeckProfile.contents"
target="$root/me.alexcarvalho.rexdeck.sdPlugin/profiles/Rex Deck+.streamDeckProfile"
page=$(find "$source" -path '*/Profiles/*/manifest.json' | head -n 1)

# The plugin addresses keys by position: six thread slots, Inbox top right, Actions bottom right.
expected='["0,0:pin","0,1:pin","1,0:pin","1,1:pin","2,0:pin","2,1:pin","3,0:attention","3,1:command"]'
actual=$(jq -c '[.Controllers[] | select(.Type == "Keypad") | .Actions | to_entries[]
  | "\(.key):\(.value.UUID | sub("^me\\.alexcarvalho\\.rexdeck\\."; ""))"] | sort' "$page")
if [ "$actual" != "$expected" ]; then
  echo "Profile keys don't match the plugin's layout: $actual" >&2
  exit 1
fi
if jq -e '[.. | .UUID? // empty | select(startswith("me.alexcarvalho.rexdeck") | not)] | length > 0' "$page" >/dev/null; then
  echo "Profile references an action outside this plugin" >&2
  exit 1
fi

mkdir -p "$(dirname "$target")"
rm -f "$target"
(cd "$source" && zip -qrX "$target" . -x '.*')
echo "Wrote $target"
