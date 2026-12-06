#!/bin/sh
# Builds Rex Deck, links it into Stream Deck, and adds the "Pin Pane to Stream Deck" action to Rex.
#   sh scripts/install.sh            build, link, reload
#   sh scripts/install.sh --profile  also offer the Stream Deck+ profile for import
set -eu
root=$(CDPATH= cd "$(dirname "$0")/.." && pwd)
plugin="$root/me.alexcarvalho.rexdeck.sdPlugin"
uuid=me.alexcarvalho.rexdeck
installed="$HOME/Library/Application Support/com.elgato.StreamDeck/Plugins/$uuid.sdPlugin"
streamdeck="$root/node_modules/.bin/streamdeck"
offer_profile=false
[ "${1:-}" = "--profile" ] && offer_profile=true

if [ "$(uname -s)" != Darwin ]; then
  echo "Rex Deck runs on macOS, where both Rex and the Stream Deck app run." >&2
  exit 1
fi
rex_path=$(command -v rex || true)
if [ -z "$rex_path" ]; then
  echo "The rex command isn't on PATH. Open Rex once, or add its CLI to PATH, then rerun." >&2
  exit 1
fi

cd "$root"
[ -d node_modules ] || npm install --no-audit --no-fund
npm run --silent build
sh scripts/package-profile.sh
# Stream Deck starts plugins without your shell's PATH.
printf '%s' "$rex_path" > "$plugin/rex-path.txt"

# Developer mode lets the CLI restart a linked plugin after each build.
"$streamdeck" dev >/dev/null
if [ ! -e "$installed" ]; then
  "$streamdeck" link "$plugin"
  offer_profile=true
  # Stream Deck only discovers plugins when it starts.
  echo "Restarting Stream Deck to load the new plugin"
  old_pid=$(pgrep -x "Stream Deck" | head -n 1 || true)
  osascript -e 'quit app id "com.elgato.StreamDeck"' >/dev/null 2>&1 || true
  waited=0
  # Stream Deck may relaunch itself, so wait for the old process rather than for none.
  while [ -n "$old_pid" ] && kill -0 "$old_pid" 2>/dev/null; do
    if [ "$waited" -eq 40 ]; then
      echo "Stream Deck didn't quit; restart it yourself to load the plugin." >&2
      break
    fi
    sleep 0.5
    waited=$((waited + 1))
  done
  pgrep -xq "Stream Deck" || open -g -b com.elgato.StreamDeck
  sleep 5
else
  "$streamdeck" restart "$uuid" || echo "Restart Stream Deck to load the plugin." >&2
fi

config="${REX_CONFIG:-${XDG_CONFIG_HOME:-$HOME/.config}/rex/init.lua}"
line="dofile(\"$root/rex/streamdeck.lua\") -- Rex Deck: Pin Pane to Stream Deck"
if ! grep -Fqs "$root/rex/streamdeck.lua" "$config"; then
  mkdir -p "$(dirname "$config")"
  printf '%s\n' "$line" >> "$config"
  echo "Added the Pin Pane to Stream Deck action to $config"
fi
"$rex_path" config reload >/dev/null || echo "Run 'rex config reload' to load the Rex action." >&2

if $offer_profile; then
  # Importing while the plugin is still reloading makes Stream Deck drop the plugin until it restarts.
  sleep 5
  open "$plugin/profiles/Rex Deck+.streamDeckProfile"
  echo "Accept the profile import in Stream Deck, then pick 'Rex Deck+' on your Stream Deck+."
fi
echo "Rex Deck is installed."
