# Rex Deck

A Stream Deck+ panel for the agents running in [Rex](https://www.superlogical.com/rex). Pin panes to keys, see what each one is doing, jump to whatever needs you, and send common prompts without touching the keyboard.

It is a port of herdr-streamdeck to Rex: same layout, same keys, same dials, drawn in an 8-bit arcade style.

![Rex Deck on a Stream Deck+: six agents, the Inbox, and the Actions key](artifacts/preview/home.png)

## Install

Needs macOS, Rex, the Stream Deck app 7.1+ and a Stream Deck+.

1. Download `me.alexcarvalho.rexdeck.streamDeckPlugin` from the [latest release](https://github.com/AlexMC/rex-deck/releases/latest) and open it. Stream Deck installs the plugin and the **Rex Deck+** profile.
2. To put **Pin Pane to Stream Deck** in Rex's command palette, save `streamdeck.lua` from the same release in `~/.config/rex/`, add this line to `~/.config/rex/init.lua`, and run `rex config reload`:

   ```lua
   dofile(os.getenv("HOME") .. "/.config/rex/streamdeck.lua")
   ```

### From source

Also needs Node.js 20+, and the `rex` command on `PATH`.

```sh
npm install
npm run install-plugin
```

This builds the plugin, links it into Stream Deck, restarts it, and offers the **Rex Deck+** profile for import on the first run (`sh scripts/install.sh --profile` offers it again). It also adds one line to `~/.config/rex/init.lua` that loads `rex/streamdeck.lua`.

### Remote Control

**Turn on Remote Control** in Rex (Settings → General). Rex.app keeps its own selected tab, so the deck asks the app to show a pane through a client action, and Rex only accepts those with Remote Control on. Every Rex app connected to your Rex server is asked, so a Rex on another Mac (where you use the deck through Pocket Deck) shows the pane too; turn Remote Control on there as well. Keys show "REMOTE CONTROL OFF" only when no app accepts.

## Use

```text
1  2  3  INBOX
4  5  6  ACTIONS
```

| Control | What it does |
| --- | --- |
| Thread keys 1–6 | Press a pinned key to focus its pane in Rex. Press an empty key to pin the focused pane. Hold to unpin. A blocked agent's key blinks until you look at it. |
| Inbox | The big number counts panes that need you: blocked (approval, question, sign-in), failed, and finished ones you haven't looked at yet, then what other decks report through [deck-attention](https://github.com/AlexMC/deck-attention), such as a finished print. The row underneath counts blocked, finished, and working agents. Press to jump through them; the strip shows what the agent said, or which deck an item comes from. |
| Actions | Turn keys 1–6 into Continue, Status, Verify, Zoom, and Stop for the focused pane. Press Stop twice to confirm. |
| Dial 1 | Change the page; while the Inbox is open, move through it. Press to return to page 1. Hold to go back to the profile you opened Rex Deck+ from (see below). Turn left past page 1 for **Live**, which fills its keys with the agents that matter now: blocked, failed, finished, working, then the idle ones you used last. |
| Dial 2 | Open the selected Inbox pane; for another deck's item, that deck switches the Stream Deck to its own profile and shows it |
| Dial 3 | Preview recently focused panes; press to focus the previewed one |
| Dial 4 | Settings: animation, focus flash, theme, and whether pressing a key brings Rex to the front. Turn to browse, press to edit, hold to exit. |

To move between Rex Deck+ and your other Stream Deck profiles, put the **Open Rex Deck** key (in the Rex Deck category) on them. It shows how many of Rex's panes wait on you (not other decks' items, which their own keys show) and opens Rex Deck+; holding dial 1 there takes you back. Stream Deck only goes back from a profile the plugin opened, so entering Rex Deck+ any other way (the profile menu, a Switch Profile key) leaves dial 1 saying NO WAY BACK.

| Inbox: the strip shows what the blocked agent asked | Actions for the focused pane |
| --- | --- |
| ![The Inbox open on a blocked agent](artifacts/preview/inbox.png) | ![The Actions keys](artifacts/preview/actions.png) |

Each thread key is a small arcade cabinet: the bar on top names the program in the pane (OMP, CLAUDE-CODE), under it the pane's name, a pixel picture and word for its state, and the last thing the agent said. The frame's color is what the program reports through Rex's [Program Status Protocol](https://www.superlogical.com/rex/docs/build/program-status): blue with a running dino for working, yellow for NEEDS YOU, green for DONE, red for FAILED, grey for IDLE, and dim grey SHELL for a terminal that reports nothing. Agents such as Claude Code and omp report this on their own.

Rex keeps a pane "finished" until you type in it. The deck counts it as seen once you select it in Rex, in any Rex connected to your server (a Rex on another Mac included), or open it from the deck (its key, the Inbox, the recent panes, or another deck's link): Rex can't tell the deck which Mac's Rex is in front, so choosing a pane is what counts. A pane that finishes while it's already selected counts once Rex is the front app on this Mac's unlocked screen, or once you select it again. It shows it as idle from then on, until it finishes again. What it has seen is kept in `~/.local/state/rex-deck/seen.json`.

Continue, Status, and Verify type a prompt into the pane and press Return. Stop sends Escape to coding agents, which interrupts them, and Ctrl+C to anything else.

A key names its pane by the tab group it's in, the name you gave that tab in Rex; panes in a group with no name of its own go by their label, else their title. When a pane isn't the only one in its group, the line under the picture says which it is (its label or title) until the agent says something. Emoji are dropped because the deck's font can't draw them.

## Other decks

Rex Deck takes part in [deck-attention](https://github.com/AlexMC/deck-attention), a small local bus for what needs you. Its Inbox lists the other decks' items after Rex's panes, and other decks can open Rex's panes: Rex Deck switches to Rex Deck+ and focuses the pane, and holding dial 1 takes you back. For Rex's panes to show in other decks, Rex publishes them itself: run `sh publishers/rex/install.sh` in deck-attention.

Rex Deck also runs in Pocket Deck, a floating Stream Deck+ window for when the hardware isn't connected. While no Stream Deck+ is connected, the copy Stream Deck runs stops offering Rex's panes on the bus, so Pocket Deck's copy can; it picks the bus up again when one connects. Pocket Deck also serves remote panels on other Macs; its copy then runs alongside Stream Deck's, leaves the bus to it, and opens other decks' items in their Pocket Deck copies.

## How it talks to Rex

The plugin runs `rex do ~/.local/state/rex-deck/rex-bridge.lua --all`, a Lua script that prints one JSON line per change: session layouts, focus, and each terminal's status, title, and directory. The script's source is `src/rex-bridge.lua`; it's bundled into the plugin and written out before each start, because files shipped in a Marketplace plugin are encrypted and `rex` couldn't read them. Actions run the `rex` CLI: `focus`, `send`, `send-key`, `zoom`, and `do session.select` to switch the app's session. Stream Deck starts plugins without your shell's `PATH`, so the plugin runs the `rex` that Rex's server installs, in `~/Library/Application Support/com.superlogical.rex/`; `npm run install-plugin` records the one on your `PATH` instead.

## Develop

```sh
npm run check     # typecheck and tests
npm run preview   # render artifacts/preview/*.svg and .png (needs rsvg-convert)
npm run icons     # regenerate the dino icons (needs rsvg-convert)
npm run pack      # build dist/me.alexcarvalho.rexdeck.streamDeckPlugin, as a release ships it
npm run marketplace  # render the Marketplace listing's pictures into artifacts/marketplace/ (needs rsvg-convert)
npm run install-plugin
```

Logs are in `me.alexcarvalho.rexdeck.sdPlugin/logs/`.

## Credits

Rex Deck is built on herdr-streamdeck by Jonathan Liebig and contributors (its repository is no longer public), a Stream Deck+ plugin for [Herdr](https://herdr.dev). Its layout, pinning, Inbox, Actions, settings dial, and touch-strip animations all come from that project; Rex Deck replaces the Herdr connection with Rex's, adds what Rex reports, and redraws the keys in its own arcade style. The port started from commit `f09c463`. The Live page, blinking blocked keys, seen-tracking for finished agents, and the Inbox counts follow ideas from [herdr-deck](https://github.com/Toxicalleh/herdr-deck) by Toxicalleh.

Theme palettes come from Herdr, under Apache 2.0. Rex is made by [Superlogical](https://www.superlogical.com/rex); this project isn't affiliated with Superlogical or Herdr.

## License

MIT, see [LICENSE](LICENSE), which keeps herdr-streamdeck's copyright notice. Third-party material is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
