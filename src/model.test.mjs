import assert from "node:assert/strict";
import test from "node:test";

import {
  adjustMotionScale,
  adjustMotionSpeed,
  attentionBlocks,
  blockedLabel,
  blockIdentity,
  cleanTitle,
  CommandState,
  commandIntent,
  focusSignature,
  interruptKey,
  navigatePages,
  normalizeSettings,
  pathFromFileUrl,
  RecentBlockHistory,
  resolvePin,
  resolvePinRequest,
  slotForCoordinates,
  snapshotFromSessions,
  statusFromRecords,
  STOP_CONFIRM_TIMEOUT_MS,
  visiblePageCount,
  wrappedIndex
} from "./model.ts";
import { themeNamed, themeNames } from "../.preview/themes.js";
import { dialSvg, keySvg, logoMarkup, stripRegionSvg } from "../.preview/render.js";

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

test("identity prefers user labels, then a single-pane tab, then the title", () => {
  const snapshot = snapshotFromSessions([devSession], "session:dev");
  const [ignite, agent, logs, named] = snapshot.blocks;
  assert.deepEqual(blockIdentity(ignite, snapshot, "x"), { primary: "ignite", context: "STATUS: Recap workouts project status" });
  assert.deepEqual(blockIdentity(agent, snapshot, "x"), { primary: "Build deck", context: "rex-deck" });
  assert.deepEqual(blockIdentity(logs, snapshot, "x"), { primary: "tail -f app.log", context: "rex-deck" });
  assert.deepEqual(blockIdentity(named, snapshot, "x"), { primary: "tests" });
  assert.deepEqual(blockIdentity(undefined, snapshot, "fallback"), { primary: "fallback" });

  const work = rawSession("session:work", "work", [{ window_id: "window:w", label: "api", blocks: ["block:w"] }], {});
  const twoSessions = snapshotFromSessions([devSession, work], "session:dev");
  const workBlock = twoSessions.blocks.find((block) => block.block_id === "block:w");
  assert.deepEqual(blockIdentity(workBlock, twoSessions, "x"), { primary: "api", context: "work" });
});

test("the inbox lists blocked, then failed panes, but not finished ones", () => {
  const snapshot = snapshotFromSessions([devSession], "session:dev");
  assert.deepEqual(attentionBlocks(snapshot).map((block) => block.block_id), ["block:agent", "block:named"]);
  assert.deepEqual(attentionBlocks(null), []);
  const [, agent, , named] = snapshot.blocks;
  assert.equal(blockedLabel(agent), "NEEDS APPROVAL");
  assert.equal(blockedLabel({ ...agent, kind: "auth" }), "NEEDS SIGN-IN");
  assert.equal(blockedLabel({ ...agent, kind: undefined }), "NEEDS YOU");
  assert.equal(blockedLabel(named), "FAILED");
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

test("focus signatures change when the active tab or its focused pane changes", () => {
  const moved = structuredClone(devSession.view);
  assert.equal(focusSignature(devSession.view), "window:deck|block:logs");
  moved.windows[1].focused_block_id = "block:agent";
  assert.notEqual(focusSignature(moved), focusSignature(devSession.view));
  moved.active_window_id = "window:ignite";
  assert.equal(focusSignature(moved), "window:ignite|block:ignite");
  assert.equal(focusSignature(null), "");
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
  assert.equal(paged.pageIndex, 0);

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

test("keys and the touch strip render device-ready SVG", () => {
  const nordTheme = themeNamed("nord");
  const palette = nordTheme.palette;
  const wrappedKey = keySvg({ label: "ABCDEFGHIJ" });
  assert.match(wrappedKey, />ABCDEFGH<\/text>/);
  assert.match(wrappedKey, />IJ<\/text>/);
  const mixedKey = keySvg({ label: "ABCDEFGHIJ-K" });
  assert.match(mixedKey, />ABCDEFGH<\/text>/);
  assert.match(mixedKey, />IJ-K<\/text>/);
  assert.match(keySvg({ label: "daedalus-architect" }), /font-size="22\.5"[^>]*>daedalus<\/text>.*font-size="22\.5"[^>]*>architect<\/text>/su);
  const wrappedPluginKey = keySvg({ label: "hello-streamdeck", selected: true });
  assert.match(wrappedPluginKey, /x="72"[^>]*font-size="21"[^>]*letter-spacing="-0\.04em"[^>]*>hello<\/text>.*x="72"[^>]*font-size="21"[^>]*letter-spacing="-0\.04em"[^>]*>streamdeck<\/text>/su);
  assert.doesNotMatch(wrappedPluginKey, /x="76"/);
  assert.match(keySvg({ label: "nextide-saas-vod-kraken" }), />nextide<\/text>.*>saas-vod<\/text>.*>kraken<\/text>/su);
  assert.match(keySvg({ label: "ABCDEFGHIJKLMNOPQRSTUVWXY" }), /font-size="18"[^>]*>ABCDEFGHIJKL<\/text>.*>MNOPQRSTUVWX<\/text>.*>Y<\/text>/su);
  assert.match(keySvg({ label: "nextide-saas-vod-intelligence" }), /font-size="18"[^>]*>nextide<\/text>.*>saas-vod<\/text>.*>intelligence<\/text>/su);
  assert.match(keySvg({ label: "ends-" }), />ends-<\/text>/);
  assert.match(keySvg({ label: "1234567😀" }), />1234567<\/text>.*>😀<\/text>/su);
  assert.match(keySvg({ label: "1234567e\u0301" }), />1234567é<\/text>/u);
  assert.match(keySvg({ label: "😀😀😀😀😀😀😀😀" }), />😀😀😀😀<\/text>.*>😀😀😀😀<\/text>/su);
  assert.match(keySvg({ label: "1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣8️⃣" }), />1️⃣2️⃣3️⃣4️⃣<\/text>.*>5️⃣6️⃣7️⃣8️⃣<\/text>/su);
  assert.match(keySvg({ label: "𠀀𠀀𠀀𠀀𠀀𠀀𠀀𠀀" }), />𠀀𠀀𠀀𠀀<\/text>.*>𠀀𠀀𠀀𠀀<\/text>/su);
  assert.match(keySvg({ label: "PANE", context: "VOD RESEARCH › T5" }), />VOD RE… · T5<\/text>/);
  assert.match(keySvg({ label: "PANE", context: "WORK › IMPLEMENTATION" }), />IMPLEMENTAT…<\/text>/);

  const threadKey = keySvg({ label: "research-vodint-graph", context: "VOD-INTELLIGENCE › T1", slot: 0, status: "working", selected: true });
  assert.match(threadKey, /y="47"[^>]*>research<\/text>.*y="76"[^>]*>vodint<\/text>.*y="105"[^>]*>graph<\/text>/s);
  assert.doesNotMatch(threadKey, /letter-spacing="-0\.04em"/);
  assert.doesNotMatch(threadKey, /<tspan/);
  assert.match(threadKey, /<rect x="4" y="4" width="136" height="136" rx="18"[^>]*stroke="#ffffff" stroke-width="5"/);
  assert.match(threadKey, /<rect x="11" y="11" width="122" height="122" rx="11"[^>]*stroke="#ffffff" stroke-width="3"/);
  assert.equal(threadKey.match(/stroke="#ffffff"/g)?.length, 2);
  assert.doesNotMatch(threadKey, /<circle|#202020/);
  assert.match(threadKey, /<rect width="144" height="144" fill="#000000"/);
  assert.doesNotMatch(threadKey, />1<\/text>/);
  assert.match(keySvg({ label: "idle" }), /<rect width="144" height="144" fill="#000000"/);
  const inboxKey = keySvg({ label: "INBOX", count: 12, status: "blocked" });
  assert.match(inboxKey, /y="36"[^>]*font-size="22"[^>]*>INBOX<\/text>/);
  assert.match(inboxKey, /y="116"[^>]*font-size="72"[^>]*>12<\/text>/);
  assert.match(keySvg({ label: "idle", status: "idle" }), /stroke-width="3"/);
  assert.match(keySvg({ label: "unknown", status: "unknown" }), /stroke-width="3" stroke-dasharray="10 8"/);
  assert.match(keySvg({ label: "done", status: "done" }), /stroke-width="7"/);
  const successKey = keySvg({ label: "THREAD UNPINNED", feedback: "success" }, nordTheme);
  assert.match(successKey, /<rect width="144" height="144" fill="rgb\(\d+ \d+ \d+\)"/);
  assert.match(successKey, /fill="#000000"[^>]*>THREAD<\/text>.*fill="#000000"[^>]*>UNPINNED<\/text>/s);
  assert.doesNotMatch(successKey, /stroke-width=/);
  assert.match(keySvg({ label: "STOP", danger: true }), /stroke-width="7"/);
  const darkSwoosh = keySvg({ label: "working", status: "working", workingFrame: 4, workingMotion: "darken" });
  const lightSwoosh = keySvg({ label: "working", status: "working", workingFrame: 4, workingMotion: "lighten" });
  assert.equal(darkSwoosh.match(/stroke="#000000" stroke-opacity=/g)?.length, 27);
  assert.equal(lightSwoosh.match(/stroke-dasharray="4\.62 1021\.58"/g)?.length, 27);
  assert.match(darkSwoosh, /stroke-opacity="0\.59"/);
  assert.match(lightSwoosh, /stroke-opacity="0\.90"/);
  assert.doesNotMatch(lightSwoosh, /pathLength=/);
  const rainbowKey = keySvg({ label: "working", status: "working", workingFrame: 4, workingMotion: "rainbow" });
  assert.equal(rainbowKey.match(/stroke-dasharray="4\.62 1021\.58"/g)?.length, 27);
  assert.match(rainbowKey, /stroke-opacity="0\.72"/);
  for (const color of ["rgb(175 46 255)", "rgb(30 228 188)"]) assert.match(rainbowKey, new RegExp(`stroke="${color.replace(/[()]/g, "\\$&")}"`));
  assert.match(rainbowKey, /stroke="rgb\(255 \d+ 8[3-5]\)"/);
  const narrowSwoosh = keySvg({ label: "working", status: "working", workingFrame: 4, workingMotion: "rainbow", workingWidth: 0.5 });
  const wideSwoosh = keySvg({ label: "working", status: "working", workingFrame: 4, workingMotion: "rainbow", workingWidth: 2 });
  const strongSwoosh = keySvg({ label: "working", status: "working", workingFrame: 4, workingMotion: "rainbow", workingIntensity: 2 });
  assert.equal(narrowSwoosh.match(/stroke-dasharray=/g)?.length, 13);
  assert.equal(wideSwoosh.match(/stroke-dasharray=/g)?.length, 53);
  assert.match(strongSwoosh, /stroke-opacity="1\.00"/);
  assert.match(keySvg({ label: "", slot: 0, empty: true }), />1<\/text>/);
  const blankKey = keySvg({ label: "", blank: true });
  assert.match(blankKey, /fill="#000000"/);
  assert.doesNotMatch(blankKey, /<text|<path|stroke=/);

  const lowContrastTheme = {
    name: "custom", appearance: "light",
    palette: { ...palette, text: { r: 10, g: 10, b: 10 }, subtext0: { r: 20, g: 20, b: 20 }, red: { r: 157, g: 0, b: 6 } }
  };
  const oledKey = keySvg({ label: "STOP", detail: "CONFIRM", danger: true }, lowContrastTheme);
  const customKey = keySvg({ label: "CUSTOM", detail: "DETAIL" }, lowContrastTheme);
  const hardwareDial = dialSvg("CURRENT", "review-suite", lowContrastTheme);
  assert.match(oledKey, /fill="#000000"/);
  assert.match(customKey, /font-size="27"/);
  assert.match(customKey, /font-size="18"/);
  assert.match(hardwareDial, /font-size="20"/);
  assert.match(hardwareDial, /font-size="28"/);
  assert.doesNotMatch(`${customKey}${hardwareDial}`, /<style|class=|font:/);
  assert.doesNotMatch(oledKey, /rgb\((?:10 10 10|20 20 20|157 0 6)\)/);
  assert.doesNotMatch(customKey, /rgb\((?:10 10 10|20 20 20)\)/);
  const pageStrip = [0, 1, 2, 3].map((region) => stripRegionSvg(region, {
    kind: "page", name: "Page 1", position: "1 / 3", logo: "<path id=\"dino\"/>",
    slots: ["working", "blocked", "done", null, "idle", "offline"]
  }, lowContrastTheme));
  assert.match(pageStrip[0], /viewBox="0 0 200 100"/);
  assert.match(pageStrip[1], /viewBox="200 0 200 100"/);
  assert.match(pageStrip[3], /viewBox="600 0 200 100"/);
  assert.match(pageStrip.join(""), />PINNED · 1 \/ 3<\/text>.*font-size="44"[^>]*>Page 1<\/text>.*<g transform="translate\(700 0\)"><path id="dino"\/><\/g>/s);
  assert.doesNotMatch(pageStrip.join(""), /RUNNING|NEED YOU|ALL CLEAR/);
  assert.equal(pageStrip[0].match(/r="10"/g)?.length, 6);
  assert.match(pageStrip[0], /cx="462" cy="29"[^>]*stroke-width="5"/);
  assert.match(pageStrip[0], /cx="524" cy="29"[^>]*stroke-width="7"/);
  assert.match(pageStrip[0], /cx="462" cy="70"[^>]*stroke-width="2"[^>]*stroke-opacity="\.35"/);
  assert.match(pageStrip[0], /cx="524" cy="70"[^>]*stroke-width="5"/);
  const idleBase = {
    kind: "idle", logo: "<path id=\"dino\"/>", page: "Page 1", label: "hello-streamdeck",
    status: "working", frame: 5
  };
  const idleDashboard = stripRegionSvg(0, idleBase, lowContrastTheme);
  assert.match(idleDashboard, />Page 1<\/text>.*>hello-streamdeck<\/text>/s);
  assert.doesNotMatch(idleDashboard, /1\/3|RUNNING|NEED YOU|ALL CLEAR|CURRENT/);
  assert.equal(idleDashboard.match(/r="4"/g)?.length, 6);
  assert.doesNotMatch(idleDashboard, />WORKING<\/text>/);
  assert.match(idleDashboard, /cx="30" cy="62" r="4"[^>]*fill-opacity="1"/);
  const indicatorFrames = Array.from({ length: 7 }, (_, frame) => stripRegionSvg(0, { ...idleBase, frame }, lowContrastTheme));
  assert.equal(new Set(indicatorFrames.slice(0, 6)).size, 6);
  assert.equal(indicatorFrames[6], indicatorFrames[0]);
  const idleStrip = stripRegionSvg(0, { ...idleBase, status: "idle" }, lowContrastTheme);
  assert.match(idleStrip, /d="M27\.5 62L34 68\.5L46 54\.5"/);
  assert.match(idleStrip, /<text x="60" y="75"[^>]*>hello-streamdeck<\/text>/);
  assert.match(stripRegionSvg(0, { ...idleBase, status: "blocked" }, lowContrastTheme), /r="9"[^>]*fill="none".*r="3\.5"/s);
  assert.match(stripRegionSvg(0, { ...idleBase, status: "done" }, lowContrastTheme), /r="8"[^>]*fill="rgb/);
  assert.match(stripRegionSvg(0, { ...idleBase, status: "unknown" }, lowContrastTheme), /r="8"[^>]*fill="none"/);
  assert.match(idleDashboard, /<g transform="translate\(700 0\)"><path id="dino"\/><\/g>/);
  assert.doesNotMatch(idleDashboard, /<image/, "an <image> of an SVG gets rasterized small and blurs");
  assert.equal(
    logoMarkup(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path fill="currentColor" d="M0 0h1v1h-1z"/></svg>\n`, "#fff"),
    `<g transform="scale(5)"><path fill="#fff" d="M0 0h1v1h-1z"/></g>`
  );
  const dinoHop = stripRegionSvg(3, { ...idleBase, dinoFrame: 3 }, lowContrastTheme);
  const dinoHandoff = stripRegionSvg(3, { ...idleBase, dinoFrame: 9 }, lowContrastTheme);
  const dinoRoarBursts = [0, 1, 2, 3].map((count) => stripRegionSvg(3, {
    ...idleBase, dinoFrame: 9, dinoRoars: [{ frame: 8, count }]
  }, lowContrastTheme));
  assert.match(dinoHop, />RAWR!<\/text>/);
  assert.equal(dinoHop.match(/<path id="dino"\/>/g)?.length, 1);
  assert.equal(dinoHandoff.match(/<path id="dino"\/>/g)?.length, 2);
  assert.doesNotMatch(dinoHandoff, />RAWR!<\/text>/);
  for (const [count, svg] of dinoRoarBursts.entries()) assert.equal(svg.match(/>RAWR!<\/text>/g)?.length ?? 0, count);
  assert.match(dinoRoarBursts[3], /rotate\(-18 619\.4 30\).*rotate\(0 665\.4 18\).*rotate\(18 711\.4 30\)/s);
  const settingsBrowse = stripRegionSvg(0, {
    kind: "settings", editing: false, name: "WORKING MOTION", value: "RAINBOW", position: "2/7", timeout: 0.5
  }, lowContrastTheme);
  assert.match(settingsBrowse, />SETTINGS · 2\/7<\/text>.*>WORKING MOTION<\/text>.*>RAINBOW<\/text>.*>CONTROLS<\/text>.*>DIAL TURN<\/text><text[^>]*>BROWSE<\/text>.*>DIAL PRESS<\/text><text[^>]*>EDIT<\/text>.*>DIAL HOLD<\/text><text[^>]*>EXIT<\/text>/s);
  assert.match(settingsBrowse, /<rect x="0" y="96" width="400\.0" height="4"/);
  const settingsEdit = stripRegionSvg(3, {
    kind: "settings", editing: true, name: "FOCUS FEEDBACK", value: "ON", position: "5/7"
  }, lowContrastTheme);
  assert.match(settingsEdit, /viewBox="600 0 200 100".*>EDITING · 5\/7<\/text>.*>DIAL TURN<\/text><text[^>]*>CHANGE<\/text>.*>DIAL PRESS<\/text><text[^>]*>DONE<\/text>.*>DIAL HOLD<\/text><text[^>]*>EXIT<\/text>/s);
  assert.match(stripRegionSvg(0, { kind: "command", label: "review-suite" }, lowContrastTheme), />ACTIONS FOR<\/text>.*>review-suite<\/text>/s);
  const attentionStrip = stripRegionSvg(0, { kind: "attention", heading: "NEEDS APPROVAL", status: "blocked", label: "api-rewrite", position: "1 \/ 2", focused: true }, lowContrastTheme);
  assert.match(attentionStrip, />NEEDS APPROVAL<\/text>/);
  assert.match(attentionStrip, />OPEN IN REX<\/text>/);
  assert.match(stripRegionSvg(0, { kind: "attention", heading: "NEEDS APPROVAL", status: "blocked", label: "api-rewrite", position: "1 \/ 2", focused: false }, lowContrastTheme), />PRESS DIAL 2<\/text>/);
  const recentStrip = stripRegionSvg(0, { kind: "recent", label: "review-suite", context: "TOOLS › T2", position: "1 / 3", timeout: 0.5 }, lowContrastTheme);
  assert.match(recentStrip, />RECENT THREAD<\/text>.*>review-suite<\/text>.*>TOOLS › T2<\/text>.*>PRESS DIAL 3<\/text>/s);
  assert.match(recentStrip, /<rect x="0" y="96" width="400\.0" height="4"/);
  assert.doesNotMatch(`${pageStrip.join("")}${attentionStrip}${recentStrip}${settingsBrowse}${settingsEdit}`, /<style|class=|font:|<tspan/);
  const [, red, green, blue] = oledKey.match(/font-size="[^"]+" fill="rgb\((\d+) (\d+) (\d+)\)"/).map(Number);
  const luminance = [red, green, blue].map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  assert.ok((0.2126 * luminance[0] + 0.7152 * luminance[1] + 0.0722 * luminance[2] + 0.05) / 0.05 >= 4.5);
});
