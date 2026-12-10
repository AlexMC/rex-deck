import assert from "node:assert/strict";
import test from "node:test";

import {
  adjustMotionScale,
  adjustMotionSpeed,
  applySeen,
  attentionBlocks,
  blockedLabel,
  blockIdentity,
  cleanTitle,
  CommandState,
  commandIntent,
  focusSignature,
  interruptKey,
  LIVE_PAGE,
  liveBlocks,
  markOpened,
  navigatePages,
  normalizeSettings,
  pageSlots,
  pathFromFileUrl,
  RecentBlockHistory,
  resolvePin,
  resolvePinRequest,
  selectedBlock,
  slotForCoordinates,
  snapshotFromSessions,
  statusFromRecords,
  STOP_CONFIRM_TIMEOUT_MS,
  visiblePageCount,
  wrappedIndex
} from "./model.ts";
import { themeNamed, themeNames } from "../.preview/themes.js";
import { dialSvg, keyGlance, keySvg, logoMarkup, stripGlance, stripRegionSvg } from "../.preview/render.js";
import { DINO_WIDTH, dinoRows, pixelText, pixelTextCells, sprite, steppedFrame } from "../.preview/pixel.js";

const TERMINAL = "com.superlogical.terminal";

function terminal(block_id, label = "shell") {
  return { block_id, label, creator_name: TERMINAL, flavor: `${TERMINAL}.shell` };
}

function rawSession(session_id, label, windows, blocks, active = windows[0]?.window_id) {
  return {
    session_id,
    label,
    blocks,
    view: {
      session_id,
      label,
      active_window_id: active,
      windows: windows.map(({ window_id, label: windowLabel, focused, blocks: ids }) => ({
        window_id,
        label: windowLabel,
        focused_block_id: focused ?? ids[0],
        layers: [{ blocks: ids.map((id) => typeof id === "string" ? terminal(id) : id) }]
      }))
    }
  };
}

const devSession = rawSession("session:dev", "dev", [
  { window_id: "window:ignite", label: "👟ignite", blocks: ["block:ignite"] },
  { window_id: "window:deck", label: "🎛️rex-deck", blocks: ["block:agent", "block:logs"], focused: "block:logs" },
  { window_id: "window:new", label: "Window 0a1b2c3d", blocks: [terminal("block:named", "tests"), { block_id: "block:fs", creator_name: "com.superlogical.fs" }] }
], {
  "block:ignite": {
    records: [{ state: "done", app: "omp", effective_app: "omp" }],
    title: "π > 📍 STATUS: Recap workouts project status",
    pwd: "file://mac.local/Users/me/Projects/workouts"
  },
  "block:agent": {
    records: [
      { state: "working", app: "claude-code", effective_app: "claude-code" },
      { id: "tool", state: "blocked", kind: "permission", effective_app: "claude-code", msg: "Run rm -rf build?" }
    ],
    title: "✳ Build deck",
    pwd: "file://mac.local/Users/me/Projects/rex%20deck"
  },
  "block:logs": { records: [], title: "tail -f app.log" },
  "block:named": { records: [{ state: "error", effective_app: "cargo" }] }
}, "window:deck");

test("bridge sessions become one flat snapshot of terminal blocks", () => {
  const snapshot = snapshotFromSessions([devSession], "session:dev");
  assert.deepEqual(snapshot.blocks.map((block) => block.block_id), ["block:ignite", "block:agent", "block:logs", "block:named"]);
  assert.equal(snapshot.focused_block_id, "block:logs");
  assert.equal(snapshot.current_session_id, "session:dev");
  assert.deepEqual(snapshot.windows.map((window) => [window.number, window.label]), [[1, "ignite"], [2, "rex-deck"], [3, undefined]]);

  const [ignite, agent, logs, named] = snapshot.blocks;
  assert.equal(ignite.status, "done");
  assert.equal(ignite.app, "omp");
  assert.equal(ignite.title, "STATUS: Recap workouts project status");
  assert.equal(ignite.cwd, "/Users/me/Projects/workouts");
  assert.equal(ignite.label, undefined, "default shell labels are dropped");
  assert.equal(ignite.focused, false);
  assert.deepEqual(
    { status: agent.status, kind: agent.kind, message: agent.message, cwd: agent.cwd, title: agent.title },
    { status: "blocked", kind: "permission", message: "Run rm -rf build?", cwd: "/Users/me/Projects/rex deck", title: "Build deck" }
  );
  assert.equal(logs.status, "unknown");
  assert.equal(logs.focused, true);
  assert.equal(named.status, "error");
  assert.equal(named.label, "tests");

  const elsewhere = snapshotFromSessions([devSession], "session:other");
  assert.equal(elsewhere.focused_block_id, undefined);
  assert.equal(elsewhere.current_session_id, undefined);
  assert.ok(elsewhere.blocks.every((block) => !block.focused));
  assert.deepEqual(snapshotFromSessions([{ session_id: "session:empty", blocks: {} }], undefined).blocks, []);
});

test("status records pick the most urgent state and read unknown states as idle", () => {
  assert.deepEqual(statusFromRecords(undefined), { status: "unknown" });
  assert.deepEqual(statusFromRecords([{ state: "idle", effective_app: "omp" }]), { status: "idle", app: "omp" });
  assert.deepEqual(statusFromRecords([{ state: "paused-in-a-future-revision" }]), { status: "idle" });
  assert.deepEqual(
    statusFromRecords([{ state: "working", effective_app: "deploy" }, { id: "eu", state: "blocked", kind: "telepathy", effective_app: "deploy" }]),
    { status: "blocked", app: "deploy" },
    "an unknown blocked kind is treated as absent"
  );
  assert.equal(statusFromRecords([{ state: "done" }, { id: "x", state: "error" }]).status, "error");
  assert.equal(statusFromRecords([{ state: "done", kind: "question" }]).kind, undefined, "kind only applies to blocked");
});

test("titles lose agent spinners and glyphs but keep their words", () => {
  assert.equal(cleanTitle("π ⠇ 🎛️ REX: Build Rex Stream Deck plugin"), "REX: Build Rex Stream Deck plugin");
  assert.equal(cleanTitle("π > 📍 STATUS: Recap"), "STATUS: Recap");
  assert.equal(cleanTitle("1️⃣ build 🇵🇹 ok"), "1 build ok");
  assert.equal(cleanTitle("✳ Project review"), "Project review");
  assert.equal(cleanTitle("vim README.md"), "vim README.md");
  assert.equal(cleanTitle("⠋ "), undefined);
  assert.equal(pathFromFileUrl("file://host/a%20b/c"), "/a b/c");
  assert.equal(pathFromFileUrl("/plain/path"), "/plain/path");
  assert.equal(pathFromFileUrl(undefined), undefined);
});

test("a pane is named by its tab group, then by its own label or title", () => {
  const snapshot = snapshotFromSessions([devSession], "session:dev");
  const [ignite, agent, logs, named] = snapshot.blocks;
  assert.deepEqual(blockIdentity(ignite, snapshot, "x"), { primary: "ignite", context: "STATUS: Recap workouts project status" });
  // Two panes in the "rex-deck" group: both named by it, told apart by their label and their title.
  assert.deepEqual(blockIdentity(agent, snapshot, "x"), { primary: "rex-deck", context: "Build deck" });
  assert.deepEqual(blockIdentity(logs, snapshot, "x"), { primary: "rex-deck", context: "tail -f app.log" });
  assert.deepEqual(blockIdentity(named, snapshot, "x"), { primary: "tests" });
  assert.deepEqual(blockIdentity(undefined, snapshot, "fallback"), { primary: "fallback" });

  const work = rawSession("session:work", "work", [{ window_id: "window:w", label: "api", blocks: ["block:w"] }], {});
  const twoSessions = snapshotFromSessions([devSession, work], "session:dev");
  const workBlock = twoSessions.blocks.find((block) => block.block_id === "block:w");
  assert.deepEqual(blockIdentity(workBlock, twoSessions, "x"), { primary: "api", context: "work" });
});

test("the inbox lists blocked, then failed, then finished panes", () => {
  const snapshot = snapshotFromSessions([devSession], "session:dev");
  assert.deepEqual(attentionBlocks(snapshot).map((block) => block.block_id), ["block:agent", "block:named", "block:ignite"]);
  assert.deepEqual(attentionBlocks(null), []);
  const [ignite, agent, , named] = snapshot.blocks;
  assert.equal(blockedLabel(agent), "NEEDS APPROVAL");
  assert.equal(blockedLabel({ ...agent, kind: "auth" }), "NEEDS SIGN-IN");
  assert.equal(blockedLabel({ ...agent, kind: undefined }), "NEEDS YOU");
  assert.equal(blockedLabel(named), "FAILED");
  assert.equal(blockedLabel(ignite), "FINISHED");
});

test("a finished pane turns idle once you have looked at it, until it finishes again", () => {
  const block = (block_id, status, since, focused = false) => ({ block_id, session_id: "s", window_id: "w", status, since, focused });
  const seen = { "block:closed": "old" };
  const away = { sessions: [], windows: [], blocks: [block("block:a", "done", "t1"), block("block:b", "done", "t1", true)] };
  assert.deepEqual(applySeen(away, seen, false), { changed: true, waiting: true }, "the closed pane is forgotten");
  assert.deepEqual(seen, {}, "selected in a Rex you aren't looking at is not seen");
  assert.deepEqual(away.blocks.map((item) => item.status), ["done", "done"]);

  const back = { sessions: [], windows: [], blocks: [block("block:a", "done", "t1"), block("block:b", "done", "t1", true)] };
  assert.deepEqual(applySeen(back, seen, true), { changed: true, waiting: false });
  assert.deepEqual(seen, { "block:b": "t1" }, "it is seen once Rex comes into view with it selected");
  assert.deepEqual(back.blocks.map((item) => item.status), ["done", "idle"]);

  const later = { sessions: [], windows: [], blocks: [block("block:a", "done", "t1"), block("block:b", "done", "t1")] };
  assert.deepEqual(applySeen(later, seen, false), { changed: false, waiting: false });
  assert.deepEqual(later.blocks.map((item) => item.status), ["done", "idle"], "looking away keeps it seen");

  const again = { sessions: [], windows: [], blocks: [block("block:a", "done", "t1"), block("block:b", "done", "t2")] };
  applySeen(again, seen, true);
  assert.deepEqual(again.blocks.map((item) => item.status), ["done", "done"], "a new done record needs a new look");
  assert.equal(statusFromRecords([{ state: "done", updated_at: "t9" }]).since, "t9");
});

test("a finished pane you open from the deck is seen, wherever Rex is showing it", () => {
  const block = (block_id, status, since) => ({ block_id, session_id: "s", window_id: "w", status, since, focused: false });
  const seen = {};
  assert.equal(markOpened(block("block:a", "done", "t1"), seen), true);
  assert.deepEqual(seen, { "block:a": "t1" });
  assert.equal(markOpened(block("block:a", "done", "t1"), seen), false, "already seen");
  assert.equal(markOpened(block("block:w", "working", "t1"), seen), false, "only a finished pane can be seen");
  assert.equal(markOpened(undefined, seen), false);
  // Seen though Rex isn't in front on this Mac: the next snapshot shows it idle.
  const later = { sessions: [], windows: [], blocks: [block("block:a", "done", "t1")] };
  applySeen(later, seen, false);
  assert.equal(later.blocks[0].status, "idle");
});

test("the Live page fills its keys with the most urgent agents, then recent idle ones", () => {
  const block = (block_id, status, focused = false) => ({ block_id, session_id: "s", window_id: block_id, status, focused });
  const snapshot = {
    sessions: [],
    windows: [],
    blocks: [
      block("shell", "unknown"), block("idle-old", "idle"), block("working", "working"), block("done", "done"),
      block("idle-focused", "idle", true), block("blocked", "blocked"), block("idle-recent", "idle"), block("failed", "error")
    ]
  };
  const recent = [snapshot.blocks[6], snapshot.blocks[1]];
  assert.deepEqual(
    liveBlocks(snapshot, recent).map((item) => item.block_id),
    ["blocked", "failed", "done", "working", "idle-focused", "idle-recent"]
  );
  const settings = normalizeSettings({ pageIndex: LIVE_PAGE, pages: [{ name: "Page 1", pins: [{ blockId: "working", label: "w" }] }] });
  assert.equal(settings.pageIndex, LIVE_PAGE);
  const live = pageSlots(settings, snapshot, recent);
  assert.equal(live.length, 6);
  assert.ok(live.every((slot) => slot.pin === null && slot.block));
  settings.pageIndex = 0;
  const pinned = pageSlots(settings, snapshot, recent);
  assert.equal(pinned[0].block?.block_id, "working");
  assert.equal(pinned[1].block, undefined);
  navigatePages(settings, -5);
  assert.equal(settings.pageIndex, LIVE_PAGE, "turning left from Page 1 reaches Live and stops");
  navigatePages(settings, 1);
  assert.equal(settings.pageIndex, 0);
  assert.deepEqual(pageSlots({ ...settings, pageIndex: LIVE_PAGE }, null, []).map((slot) => slot.block), Array(6).fill(undefined));
});

test("pins follow block IDs and fall back to a unique label", () => {
  const snapshot = snapshotFromSessions([devSession], "session:dev");
  assert.equal(resolvePin({ blockId: "block:agent", label: "anything" }, snapshot)?.block_id, "block:agent");
  assert.equal(resolvePin({ blockId: "block:gone", label: "ignite" }, snapshot)?.block_id, "block:ignite");
  assert.equal(resolvePin({ blockId: "block:gone", label: "nothing" }, snapshot), undefined);
  assert.equal(resolvePin(null, snapshot), undefined);
  assert.equal(resolvePin({ blockId: "block:agent", label: "x" }, null), undefined);
  assert.equal(resolvePinRequest({ blockId: "block:logs", requestedAt: "2026-12-06T12:00:00Z" }, snapshot)?.block_id, "block:logs");
  assert.equal(resolvePinRequest({ blockId: "block:logs" }, snapshot), undefined);
  assert.equal(resolvePinRequest({ blockId: "block:missing", requestedAt: "2026-12-06T12:00:00Z" }, snapshot), undefined);
});

test("focus signatures and the selected pane follow the active tab and its focused pane", () => {
  const moved = structuredClone(devSession.view);
  assert.equal(focusSignature(devSession.view), "window:deck|block:logs");
  assert.equal(selectedBlock(devSession.view), "block:logs");
  moved.windows[1].focused_block_id = "block:agent";
  assert.notEqual(focusSignature(moved), focusSignature(devSession.view));
  assert.equal(selectedBlock(moved), "block:agent");
  moved.active_window_id = "window:ignite";
  assert.equal(focusSignature(moved), "window:ignite|block:ignite");
  assert.equal(selectedBlock(moved), "block:ignite", "another tab selected: its focused pane");
  assert.equal(focusSignature(null), "");
  assert.equal(selectedBlock(null), undefined);
});

test("agents get Escape to interrupt, everything else Ctrl+C", () => {
  assert.equal(interruptKey({ app: "claude-code" }), "escape");
  assert.equal(interruptKey({ app: "OMP" }), "escape");
  assert.equal(interruptKey({ app: "cargo" }), "ctrl+c");
  assert.equal(interruptKey({}), "ctrl+c");
  assert.equal(interruptKey(undefined), "ctrl+c");
});

test("deck settings, pages, and recent history stay coherent", () => {
  const settings = normalizeSettings({
    pageIndex: 8,
    pages: [{ name: "WORK", pins: [{ blockId: "block:1", label: "api" }, { paneId: "herdr-pin" }] }]
  });
  assert.equal(settings.pageIndex, 0);
  assert.equal(settings.focusFeedback, false);
  assert.equal(settings.raiseApp, true);
  assert.equal(settings.theme, "catppuccin");
  assert.equal(settings.pages[0].name, "WORK");
  assert.equal(settings.pages[0].pins.length, 6);
  assert.deepEqual(settings.pages[0].pins[0], { blockId: "block:1", label: "api" });
  assert.equal(settings.pages[0].pins[1], null);
  assert.equal(normalizeSettings({ raiseApp: false, theme: "nord" }).raiseApp, false);
  assert.equal(normalizeSettings({ theme: "nord" }).theme, "nord");
  assert.equal(normalizeSettings({ motionSpeed: 0.5 }).motionSpeed, 0.49);
  assert.equal(settings.workingMotion, "rainbow");
  assert.equal(normalizeSettings({ workingMotion: "nope", motionVersion: 2 }).workingMotion, "rainbow");
  assert.equal(normalizeSettings({ workingMotion: "lighten", motionVersion: 2 }).workingMotion, "lighten");
  assert.equal(normalizeSettings({ workingMotion: "darken" }).workingMotion, "rainbow", "a darken saved before version 2 was only the old default");
  assert.equal(adjustMotionSpeed(0.35, 2), 0.42);
  assert.equal(adjustMotionSpeed(0.07, -1), 0.07);
  assert.equal(adjustMotionScale(1, 3), 1.3);
  assert.equal(adjustMotionScale(2, 1), 2);
  assert.equal(slotForCoordinates(2, 1), 5);
  assert.equal(slotForCoordinates(3, 0), null);
  assert.equal(wrappedIndex(0, -1, 3), 2);
  assert.ok(themeNames.includes("catppuccin") && !themeNames.includes("catppuccin-latte"));
  assert.equal(themeNamed("Tokyo Night")?.name, "tokyo-night");

  const paged = normalizeSettings({ pages: [{ name: "Page 1", pins: [{ blockId: "b1", label: "one" }] }] });
  navigatePages(paged, 2);
  assert.equal(paged.pageIndex, 1);
  assert.equal(visiblePageCount(paged), 2);
  paged.pages[1].pins[0] = { blockId: "b2", label: "two" };
  navigatePages(paged, 1);
  assert.equal(paged.pageIndex, 2);
  navigatePages(paged, -99);
  assert.equal(paged.pageIndex, LIVE_PAGE);

  const recent = new RecentBlockHistory();
  const recentSnapshot = (focused, ids = ["one", "two", "three"]) => ({
    focused_block_id: focused,
    sessions: [],
    windows: [],
    blocks: ids.map((block_id) => ({ block_id, focused: block_id === focused, status: "idle" }))
  });
  recent.observe(recentSnapshot("one"));
  recent.observe(recentSnapshot("two"));
  recent.observe(recentSnapshot("three"));
  recent.observe(recentSnapshot("two"));
  assert.deepEqual(recent.blocks(recentSnapshot("two")).map((block) => block.block_id), ["three", "one"]);
  recent.observe(null);
  assert.deepEqual(recent.blocks(recentSnapshot("two", ["two", "one"])).map((block) => block.block_id), ["one"]);
  assert.deepEqual(commandIntent(0, false), { kind: "prompt", text: "Continue with your best judgment." });
  assert.deepEqual(commandIntent(4, false), { kind: "unavailable" });
  assert.deepEqual(commandIntent(5, true), { kind: "stop" });
});

test("Stop confirmation disarms after its confirmation window", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const command = new CommandState();
  command.enter("block", "thread");
  command.armStop();
  context.mock.timers.tick(STOP_CONFIRM_TIMEOUT_MS - 1);
  assert.equal(command.stopArmed, true);
  context.mock.timers.tick(1);
  assert.equal(command.stopArmed, false);
});

test("pixel text and the stepped frame are whole-cell geometry", () => {
  assert.equal(pixelTextCells("AB"), 11);
  assert.equal(pixelText("", 0, 0, 1, "#fff"), "");
  assert.equal(pixelText("I", 0, 0, 1, "#fff", "start"), '<path fill="#fff" d="M1 0h3v1h-3zM2 1h1v1h-1zM2 2h1v1h-1zM2 3h1v1h-1zM2 4h1v1h-1zM2 5h1v1h-1zM1 6h3v1h-3z"/>');
  assert.equal(pixelText("ā", 0, 0, 1, "#fff"), pixelText("?", 0, 0, 1, "#fff"), "letters the font lacks print as ?");
  assert.notEqual(dinoRows(0).join(), dinoRows(1).join(), "the dino has two leg poses");
  const frame = steppedFrame(144, 4, 6);
  assert.match(frame.path, /^M10 4L134 4L134 7L137 7L137 10L140 10L140 134/);
  assert.equal(frame.length, 4 * (136 - 12) + 4 * 4 * 3, "four sides plus four stepped corners");
});

test("thread keys follow the Arcade layout for every state", () => {
  const blocked = keySvg({ label: "bytes-bolts", status: "blocked", app: "claude-code", note: "Approve rm -rf?" });
  assert.ok(blocked.includes(pixelText("CLAUDE-CODE", 72, 12.4, 1.6, "#0b0b12")), "the marquee names the agent");
  assert.match(blocked, /font-size="14"[^>]*>BYTES-BOLTS<\/text>/);
  assert.ok(blocked.includes(pixelText("NEEDS YOU", 72, 104, 2, "#ffffff")));
  assert.match(blocked, />Approve rm -rf\?<\/text>/);
  assert.match(blocked, /<radialGradient id="tint"/);
  assert.match(keySvg({ label: "short", status: "done" }), /font-size="16"[^>]*>SHORT<\/text>/);
  assert.match(keySvg({ label: "a-very-long-pane-name", status: "idle" }), />A-VERY-LONG-…<\/text>/);
  assert.ok(keySvg({ label: "x", status: "idle" }).includes(pixelText("REX", 72, 12.4, 1.6, "#0b0b12")), "a pane with no app says REX");
  for (const [status, word] of [["working", "WORKING"], ["done", "DONE"], ["error", "FAILED"], ["idle", "IDLE"], ["unknown", "SHELL"], ["offline", "OFFLINE"]]) {
    assert.ok(keySvg({ label: "x", status }).includes(pixelText(word, 72, 104, 2, status === "idle" || status === "unknown" ? "#9a9ca5" : "#ffffff")), word);
  }

  const working = (frame) => keySvg({ label: "w", status: "working", workingFrame: frame, workingMotion: "rainbow" });
  const dino = (pose) => sprite(dinoRows(pose), (144 - DINO_WIDTH * 2.2) / 2, 56, 2.2, "#ffffff");
  assert.ok(working(0).includes(dino(0)) && working(2).includes(dino(1)) && !working(2).includes(dino(0)), "the dino's legs move");
  assert.equal(working(4).match(/stroke-dasharray=/g)?.length, 27, "the comet travels the stepped frame");
  assert.equal(keySvg({ label: "w", status: "working", workingFrame: 4, workingWidth: 2 }).match(/stroke-dasharray=/g)?.length, 53);
  assert.doesNotMatch(keySvg({ label: "w", status: "working" }), /stroke-dasharray/, "no comet without a frame");

  const flashed = keySvg({ label: "api", status: "blocked", flash: true });
  assert.match(flashed, /<path d="M10 4[^"]+" fill="#ffffff"\/>/, "the flash frame fills the tile with the status color");
  assert.match(flashed, /fill="#0b0b12"[^>]*>API<\/text>/);
  assert.doesNotMatch(flashed, /radialGradient/);

  const selected = keySvg({ label: "x", status: "idle", selected: true });
  assert.ok(selected.includes(pixelText(">", 12, 12.4, 1.6, "#0b0b12", "start")) && selected.includes(pixelText("<", 132, 12.4, 1.6, "#0b0b12", "end")));
  assert.ok(!keySvg({ label: "x", status: "idle" }).includes(pixelText(">", 12, 12.4, 1.6, "#0b0b12", "start")));

  const empty = keySvg({ label: "", slot: 3, empty: true });
  assert.ok(empty.includes(pixelText("SLOT 4", 72, 12.4, 1.6, "#0b0b12")) && empty.includes(pixelText("PIN", 72, 104, 2, "#9a9ca5")));
  assert.doesNotMatch(empty, /<text/);
});

test("count, text, feedback, and blank keys", () => {
  const inbox = keySvg({
    label: "INBOX", count: 3, status: "blocked",
    tally: [{ status: "blocked", count: 1 }, { status: "done", count: 2 }, { status: "working", count: 0 }]
  });
  assert.ok(inbox.includes(pixelText("INBOX", 72, 12.4, 1.6, "#0b0b12")) && inbox.includes(pixelText("3", 72, 40, 7, "#ffffff")));
  assert.equal(inbox.match(/<rect x="\d+" y="120" width="8" height="8"/g)?.length, 3);
  assert.match(inbox, /width="8" height="8" fill="[^"]+" fill-opacity="\.35"\/>/, "an empty count is dimmed");
  assert.ok(keySvg({ label: "INBOX", count: 0 }).includes(pixelText("0", 72, 40, 7, "#9a9ca5")), "nothing waiting reads quiet");

  const prompt = keySvg({ label: "CONTINUE", context: "PROMPT" });
  assert.ok(prompt.includes(pixelText("PROMPT", 72, 12.4, 1.6, "#0b0b12")));
  assert.match(prompt, />CONTINUE<\/text>/);
  assert.match(keySvg({ label: "nextide-saas-vod-intelligence" }), />nextide<\/text>.*>saas-vod<\/text>.*>intelligence<\/text>/su);
  assert.ok(keySvg({ label: "SLOT BUSY", detail: "UNPIN FIRST", danger: true }).includes(pixelText("UNPIN FIRST", 72, 116, 1.6, "#9a9ca5")));

  const success = keySvg({ label: "THREAD UNPINNED", feedback: "success" }, themeNamed("nord"));
  assert.match(success, /<path d="M10 4[^"]+" fill="rgb\(\d+ \d+ \d+\)"\/>/);
  assert.match(success, /fill="#0b0b12"[^>]*>THREAD<\/text>.*fill="#0b0b12"[^>]*>UNPINNED<\/text>/s);

  const blank = keySvg({ label: "", blank: true });
  assert.doesNotMatch(blank, /<text|<path|stroke=/);

  const all = [inbox, prompt, success, keySvg({ label: "w", status: "working", workingFrame: 3, app: "omp", note: "n", selected: true })].join("");
  assert.doesNotMatch(all, /<image|<filter|<style|class=|<tspan|foreignObject/, "only plain shapes and text, for Stream Deck's renderer");

  const lowContrast = {
    name: "custom", appearance: "light",
    palette: { ...themeNamed("nord").palette, text: { r: 10, g: 10, b: 10 }, subtext0: { r: 20, g: 20, b: 20 }, red: { r: 157, g: 0, b: 6 } }
  };
  const danger = keySvg({ label: "STOP", detail: "CONFIRM", danger: true }, lowContrast);
  assert.doesNotMatch(danger, /rgb\((?:10 10 10|20 20 20|157 0 6)\)/, "colors are lifted for the black OLED keys");
  const [, red, green, blue] = danger.match(/<text[^>]*fill="rgb\((\d+) (\d+) (\d+)\)"[^>]*>STOP<\/text>/).map(Number);
  const luminance = [red, green, blue].map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  assert.ok((0.2126 * luminance[0] + 0.7152 * luminance[1] + 0.0722 * luminance[2] + 0.05) / 0.05 >= 4.5);
  const dial = dialSvg("CURRENT", "review-suite", lowContrast);
  assert.match(dial, />CURRENT<\/text>/);
});

test("the touch strip shows each view with pixel headings", () => {
  const heading = (text, x, color, anchor = "start") => pixelText(text, x, 11, 2.2, color, anchor);
  const pageStrip = [0, 1, 2, 3].map((region) => stripRegionSvg(region, {
    kind: "page", name: "Page 1", position: "PINNED · 1 / 3", logo: "<path id=\"dino\"/>",
    slots: ["working", "blocked", "done", null, "idle", "offline"]
  }));
  assert.match(pageStrip[0], /viewBox="0 0 200 100"/);
  assert.match(pageStrip[3], /viewBox="600 0 200 100"/);
  const page = pageStrip.join("");
  assert.ok(page.includes(heading("PINNED 1 / 3", 28, "#9a9ca5")));
  assert.match(page, /font-size="44"[^>]*>Page 1<\/text>.*<g transform="translate\(700 0\)"><path id="dino"\/><\/g>/s);
  assert.equal(pageStrip[0].match(/<rect x="\d+" y="\d+" width="20" height="20"/g)?.length, 6);
  assert.match(pageStrip[0], /width="20" height="20" fill="#9a9ca5" fill-opacity="0"[^>]*stroke-opacity="\.35"/, "an empty slot is a faint square");

  const idleBase = { kind: "idle", logo: "<path id=\"dino\"/>", page: "Page 1", label: "hello-streamdeck", status: "working", frame: 5 };
  const idle = stripRegionSvg(0, idleBase);
  assert.ok(idle.includes(heading("PAGE 1", 24, "#9a9ca5")));
  assert.match(idle, /<text x="60" y="75"[^>]*>hello-streamdeck<\/text>/);
  assert.match(idle, /<linearGradient id="wash"/, "a working pane washes the strip");
  assert.doesNotMatch(stripRegionSvg(0, { ...idleBase, status: "idle" }), /id="wash"/);
  assert.equal(idle.match(/r="4"/g)?.length, 6);
  const frames = Array.from({ length: 7 }, (_, frame) => stripRegionSvg(0, { ...idleBase, frame }));
  assert.equal(new Set(frames.slice(0, 6)).size, 6);
  assert.equal(frames[6], frames[0]);
  assert.doesNotMatch(idle, /<image/, "an <image> of an SVG gets rasterized small and blurs");
  assert.equal(
    logoMarkup(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path fill="currentColor" d="M0 0h1v1h-1z"/></svg>\n`, "#fff"),
    `<g transform="scale(5)"><path fill="#fff" d="M0 0h1v1h-1z"/></g>`
  );
  const roars = [0, 1, 2, 3].map((count) => stripRegionSvg(3, { ...idleBase, dinoFrame: 9, dinoRoars: [{ frame: 8, count }] }));
  for (const [count, svg] of roars.entries()) assert.equal(svg.match(/>RAWR!<\/text>/g)?.length ?? 0, count);
  assert.equal(stripRegionSvg(3, { ...idleBase, dinoFrame: 9 }).match(/<path id="dino"\/>/g)?.length, 2);

  const attention = stripRegionSvg(0, { kind: "attention", heading: "NEEDS APPROVAL", status: "blocked", label: "api-rewrite", position: "1 / 2", focused: true, message: "Run rm -rf build?" });
  assert.ok(attention.includes(heading("NEEDS APPROVAL", 28, "#ffffff")) && attention.includes(heading("1 / 2", 772, "#9a9ca5", "end")));
  assert.match(attention, />api-rewrite<\/text>.*>Run rm -rf build\?<\/text>.*>OPEN IN REX<\/text>/s);
  assert.match(stripRegionSvg(0, { kind: "attention", heading: "NEEDS YOU", status: "blocked", label: "a", position: "1 / 1", focused: false }), />PRESS DIAL 2<\/text>/);

  const recent = stripRegionSvg(0, { kind: "recent", label: "review-suite", context: "TOOLS › T2", position: "1 / 3", timeout: 0.5 });
  assert.ok(recent.includes(heading("RECENT THREAD", 28, "#ffffff")));
  assert.match(recent, />review-suite<\/text>.*>TOOLS › T2<\/text>.*>PRESS DIAL 3<\/text>/s);
  assert.match(recent, /<rect x="0" y="96" width="400\.0" height="4"/);
  assert.ok(stripRegionSvg(0, { kind: "clear" }).includes(pixelText("ALL CLEAR", 400, 36, 4, "#ffffff")));
  assert.ok(stripRegionSvg(0, { kind: "command", label: "review-suite" }).includes(heading("ACTIONS FOR", 28, "#ffffff")));

  const settings = stripRegionSvg(0, { kind: "settings", editing: false, name: "WORKING MOTION", value: "RAINBOW", position: "2/7" });
  assert.ok(settings.includes(heading("SETTINGS 2/7", 24, "#9a9ca5")) && settings.includes(heading("CONTROLS", 702, "#9a9ca5", "middle")));
  assert.match(settings, />WORKING MOTION<\/text>.*>RAINBOW<\/text>.*>DIAL TURN<\/text><text[^>]*>BROWSE<\/text>.*>DIAL HOLD<\/text><text[^>]*>EXIT<\/text>/s);
  assert.ok(stripRegionSvg(3, { kind: "settings", editing: true, name: "THEME", value: "NORD", position: "6/7" }).includes(heading("EDITING 6/7", 24, "#ffffff")));
  assert.doesNotMatch(`${page}${attention}${recent}${settings}`, /<style|class=|font:|<tspan|<filter/);
});

test("glances describe each key from the view it is drawn from", () => {
  const blocked = { label: "bytes-bolts", slot: 2, status: "blocked", app: "claude-code", note: "Approve rm -rf?" };
  const expected = { tag: "claude-code", title: "bytes-bolts", state: "NEEDS YOU", detail: "Approve rm -rf?", tone: "blocked", glyph: "!", blink: true };
  assert.deepEqual(keyGlance(blocked, "pin"), expected);
  assert.deepEqual(keyGlance({ ...blocked, flash: true }, "pin"), expected, "the blink's flash frame is the same glance");
  const working = { label: "rex-deck", slot: 0, status: "working", app: "omp", note: "Build plugin" };
  assert.deepEqual(keyGlance({ ...working, workingFrame: 3 }, "pin"), keyGlance({ ...working, workingFrame: 9 }, "pin"), "animation frames don't resend");
  assert.deepEqual(keyGlance({ label: "cargo-build", status: "error", app: "cargo" }, "pin"), { tag: "cargo", title: "cargo-build", state: "FAILED", tone: "error", glyph: "✕", blink: true });
  assert.equal(keyGlance({ label: "gone", status: "offline" }, "pin").tone, "off");
  assert.equal(keyGlance({ label: "x".repeat(200), status: "idle", note: "y".repeat(200) }, "pin").detail.length, 80, "long messages fit Pocket Deck's limit");
  assert.deepEqual(keyGlance({ label: "", slot: 3, empty: true }, "pin"), {
    tag: "slot 4", title: "Pin a pane", state: "EMPTY", detail: "Press to pin the focused pane", tone: "empty", glyph: "+"
  });
  assert.equal(keyGlance({ label: "", blank: true }, "pin"), null, "a blank key clears its glance");

  const inbox = { label: "INBOX", count: 3, status: "blocked", tally: [], waiting: { done: 1, error: 1, blocked: 1 } };
  assert.deepEqual(keyGlance(inbox, "inbox"), {
    tag: "inbox", title: "Inbox", state: "3 WAITING", detail: "1 needs you · 1 failed · 1 done", tone: "blocked", glyph: "3", summary: true
  });
  assert.equal(keyGlance({ ...inbox, waiting: { done: 2 } }, "inbox").tone, "done");
  assert.deepEqual(keyGlance({ label: "REX DECK", count: 0, waiting: {} }, "open"), {
    tag: "rex", title: "Rex Deck", state: "CLEAR", tone: "idle", glyph: "0", summary: true
  });

  assert.deepEqual(keyGlance({ label: "PRESS START", context: "ACTIONS" }, "actions"), {
    tag: "actions", title: "Actions", state: "PRESS START", tone: "actions", glyph: "▶"
  });
  assert.deepEqual(keyGlance({ label: "CONTINUE", context: "PROMPT", slot: 0 }, "pin"), {
    tag: "slot 1", title: "Continue", state: "PROMPT", tone: "actions", glyph: "▶"
  });
  assert.equal(keyGlance({ label: "NO TARGET", detail: "FOCUS THREAD", danger: true }, "actions").tone, "error");
});

test("the Pages dial's glance is the strip's status line", () => {
  const idle = { kind: "idle", logo: "", page: "Page 1", label: "rex-deck", status: "working", frame: 2, timeout: 0.4 };
  assert.deepEqual(stripGlance(idle), { line: "Page 1 · rex-deck" });
  assert.deepEqual(stripGlance({ ...idle, frame: 5, timeout: 0 }), stripGlance(idle), "animation and timeout bars don't resend");
  assert.ok(stripGlance({ ...idle, label: "a-very-long-pane-title-that-keeps-going-on" }).line.length <= 40);
  assert.deepEqual(stripGlance({ kind: "settings", editing: false, name: "WORKING MOTION", value: "RAINBOW", position: "2/7" }), { line: "Working motion · RAINBOW" });
});
