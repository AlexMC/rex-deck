# Rex Deck

A Stream Deck+ panel for the agents running in [Rex](https://www.superlogical.com/rex). Pin panes to keys, see what each one is doing, jump to whatever needs you, and send common prompts without touching the keyboard.

It is a port of [herdr-streamdeck](https://github.com/Pimpmuckl/herdr-streamdeck) to Rex: same layout, same keys, same dials.

![Rex Deck on a Stream Deck+](artifacts/device-preview-dark.png)

## Install

Needs macOS, Rex with its `rex` CLI on `PATH`, the Stream Deck app 7.1+, a Stream Deck+, and Node.js 20+.

```sh
npm install
npm run install-plugin
```

This builds the plugin, links it into Stream Deck, restarts it, and offers the **Rex Deck+** profile for import on the first run (`sh scripts/install.sh --profile` offers it again). It also adds one line to `~/.config/rex/init.lua` that loads `rex/streamdeck.lua`, which puts **Pin Pane to Stream Deck** in Rex's command palette.

**Turn on Remote Control** in Rex (Settings → General). Rex.app keeps its own selected tab, so the deck asks the app to show a pane through a client action, and Rex only accepts those with Remote Control on. Without it, keys show "REMOTE CONTROL OFF".

## Use

```text
1  2  3  INBOX
4  5  6  ACTIONS
```

| Control | What it does |
| --- | --- |
| Thread keys 1–6 | Press a pinned key to focus its pane in Rex. Press an empty key to pin the focused pane. Hold to unpin. |
| Inbox | Count of panes that need you: blocked (approval, question, sign-in), then failed. Press to jump through them. Finished panes are left out because Rex keeps their "done" until you type in them; their keys still show a green ring. |
| Actions | Turn keys 1–6 into Continue, Status, Verify, Zoom, and Stop for the focused pane. Press Stop twice to confirm. |
| Dial 1 | Change the pinned page; while the Inbox is open, move through it. Press to return to page 1. |
| Dial 2 | Open the selected Inbox pane |
| Dial 3 | Preview recently focused panes; press to focus the previewed one |
| Dial 4 | Settings: animation, focus flash, theme, and whether pressing a key brings Rex to the front. Turn to browse, press to edit, hold to exit. |

Key rings show what the pane's program reports through Rex's [Program Status Protocol](https://www.superlogical.com/rex/docs/build/program-status): blue for working, yellow for blocked, green for finished, red for failed, grey for idle, and dashed grey for a terminal that reports nothing. Agents such as Claude Code and omp report this on their own.

Continue, Status, and Verify type a prompt into the pane and press Return. Stop sends Escape to coding agents, which interrupts them, and Ctrl+C to anything else.

A key shows the pane's tab name when the tab holds only that pane, otherwise its label or title. Emoji are dropped because the deck's font can't draw them.

## How it talks to Rex

The plugin runs `rex do me.alexcarvalho.rexdeck.sdPlugin/bridge/rex-bridge.lua --all`, a Lua script that prints one JSON line per change: session layouts, focus, and each terminal's status, title, and directory. Actions run the `rex` CLI: `focus`, `send`, `send-key`, `zoom`, and `do session.select` to switch the app's session.

## Develop

```sh
npm run check     # typecheck and tests
npm run preview   # render artifacts/device-preview-*.svg
npm run icons     # regenerate the dino icons (needs rsvg-convert)
npm run install-plugin
```

Logs are in `me.alexcarvalho.rexdeck.sdPlugin/logs/`.

## Credits

Rex Deck is built on [herdr-streamdeck](https://github.com/Pimpmuckl/herdr-streamdeck) by Jonathan Liebig and contributors, a Stream Deck+ plugin for [Herdr](https://herdr.dev). Its layout, key and touch-strip rendering, pinning, Inbox, Actions, and settings dial all come from that project; Rex Deck replaces the Herdr connection with Rex's and adds what Rex reports. The port started from commit `f09c463`.

Theme palettes come from Herdr, under Apache 2.0. Rex is made by [Superlogical](https://www.superlogical.com/rex); this project isn't affiliated with Superlogical or Herdr.

## License

MIT, see [LICENSE](LICENSE), which keeps herdr-streamdeck's copyright notice. Third-party material is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
