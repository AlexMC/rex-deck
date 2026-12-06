// Prototype key designs for Rex Deck's visual identity. Not used by the plugin.
//   node design/prototypes.mjs  → artifacts/design/*.svg (then PNGs with rsvg-convert)
// Every concept draws the same deck: six thread keys, Inbox, Actions, and one touch strip.

import { mkdirSync, writeFileSync } from "node:fs";

const C = {
  bg: "#000000", panel: "#11111b", surface: "#1e1e2e", line: "#313244", muted: "#6c7086", sub: "#a6adc8", text: "#cdd6f4",
  working: "#89b4fa", blocked: "#f9e2af", done: "#a6e3a1", error: "#f38ba8", idle: "#7f849c", unknown: "#585b70", accent: "#cba6f7"
};
const WORD = { working: "WORKING", blocked: "NEEDS YOU", done: "DONE", error: "FAILED", idle: "IDLE", unknown: "SHELL" };

const agents = [
  { label: "rex-deck", status: "working", detail: "Build plugin", app: "omp", focused: true, progress: 0.62 },
  { label: "bytes-bolts", status: "blocked", detail: "Approve rm -rf?", app: "claude" },
  { label: "ignite", status: "done", detail: "Recap ready", app: "omp" },
  { label: "home-dash", status: "idle", detail: "Room plan", app: "omp" },
  { label: "cargo", status: "error", detail: "exit 101", app: "cargo" },
  { label: "retro", status: "working", detail: "Wizard audit", app: "omp" }
];
const tally = { blocked: 1, done: 1, working: 2, error: 1 };

// ── 5×7 pixel font ────────────────────────────────────────────────────────────
const FONT = {
  A: [" ### ", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"], B: ["#### ", "#   #", "#   #", "#### ", "#   #", "#   #", "#### "],
  C: [" ### ", "#   #", "#    ", "#    ", "#    ", "#   #", " ### "], D: ["#### ", "#   #", "#   #", "#   #", "#   #", "#   #", "#### "],
  E: ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#####"], F: ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#    "],
  G: [" ### ", "#   #", "#    ", "# ###", "#   #", "#   #", " ####"], H: ["#   #", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"],
  I: [" ### ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", " ### "], J: ["  ###", "   # ", "   # ", "   # ", "   # ", "#  # ", " ##  "],
  K: ["#   #", "#  # ", "# #  ", "##   ", "# #  ", "#  # ", "#   #"], L: ["#    ", "#    ", "#    ", "#    ", "#    ", "#    ", "#####"],
  M: ["#   #", "## ##", "# # #", "# # #", "#   #", "#   #", "#   #"], N: ["#   #", "##  #", "# # #", "#  ##", "#   #", "#   #", "#   #"],
  O: [" ### ", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "], P: ["#### ", "#   #", "#   #", "#### ", "#    ", "#    ", "#    "],
  Q: [" ### ", "#   #", "#   #", "#   #", "# # #", "#  # ", " ## #"], R: ["#### ", "#   #", "#   #", "#### ", "# #  ", "#  # ", "#   #"],
  S: [" ####", "#    ", "#    ", " ### ", "    #", "    #", "#### "], T: ["#####", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  "],
  U: ["#   #", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "], V: ["#   #", "#   #", "#   #", "#   #", "#   #", " # # ", "  #  "],
  W: ["#   #", "#   #", "#   #", "# # #", "# # #", "# # #", " # # "], X: ["#   #", "#   #", " # # ", "  #  ", " # # ", "#   #", "#   #"],
  Y: ["#   #", "#   #", " # # ", "  #  ", "  #  ", "  #  ", "  #  "], Z: ["#####", "    #", "   # ", "  #  ", " #   ", "#    ", "#####"],
  0: [" ### ", "#   #", "#  ##", "# # #", "##  #", "#   #", " ### "], 1: ["  #  ", " ##  ", "  #  ", "  #  ", "  #  ", "  #  ", " ### "],
  2: [" ### ", "#   #", "    #", "   # ", "  #  ", " #   ", "#####"], 3: ["#####", "   # ", "  #  ", "   # ", "    #", "#   #", " ### "],
  4: ["   # ", "  ## ", " # # ", "#  # ", "#####", "   # ", "   # "], 5: ["#####", "#    ", "#### ", "    #", "    #", "#   #", " ### "],
  6: ["  ## ", " #   ", "#    ", "#### ", "#   #", "#   #", " ### "], 7: ["#####", "    #", "   # ", "  #  ", " #   ", " #   ", " #   "],
  8: [" ### ", "#   #", "#   #", " ### ", "#   #", "#   #", " ### "], 9: [" ### ", "#   #", "#   #", " ####", "    #", "   # ", " ##  "],
  "-": ["     ", "     ", "     ", " ### ", "     ", "     ", "     "], ".": ["     ", "     ", "     ", "     ", "     ", "     ", "  #  "],
  "!": ["  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "     ", "  #  "], "?": [" ### ", "#   #", "    #", "   # ", "  #  ", "     ", "  #  "],
  ">": [" #   ", "  #  ", "   # ", "    #", "   # ", "  #  ", " #   "], "%": ["##  #", "##  #", "   # ", "  #  ", " #   ", "#  ##", "#  ##"],
  " ": ["     ", "     ", "     ", "     ", "     ", "     ", "     "],
  "_": ["     ", "     ", "     ", "     ", "     ", "     ", "#####"]
};

/** Pixel text as one path; every cell is a whole `scale` square, so it stays sharp at any size the deck uses. */
function pixelText(text, x, y, scale, fill, anchor = "middle") {
  const chars = [...text.toUpperCase()].map((c) => FONT[c] ?? FONT["?"]);
  const width = chars.length * 6 * scale - scale;
  let left = anchor === "middle" ? x - width / 2 : anchor === "end" ? x - width : x;
  left = Math.round(left);
  let d = "";
  chars.forEach((glyph, index) => {
    const ox = left + index * 6 * scale;
    glyph.forEach((row, r) => {
      let c = 0;
      while (c < 5) {
        if (row[c] !== "#") { c++; continue; }
        const start = c;
        while (row[c] === "#") c++;
        d += `M${ox + start * scale} ${y + r * scale}h${(c - start) * scale}v${scale}h${-(c - start) * scale}z`;
      }
    });
  });
  return `<path fill="${fill}" d="${d}"/>`;
}

function pixelLines(text, maxChars) {
  const words = text.toUpperCase().split(/([-_ ])/).filter(Boolean);
  const lines = [""];
  for (const word of words) {
    const current = lines[lines.length - 1];
    if ((current + word).trim().length > maxChars && current.trim()) lines.push(word.replace(/^[-_ ]/, ""));
    else lines[lines.length - 1] = current + word;
  }
  return lines.map((line) => line.replace(/[-_ ]+$/, "").slice(0, maxChars)).slice(0, 2);
}

// ── pixel dino (from scripts/dino-logo.mjs), facing right, 20×19 cells ───────
const DINO = `
...........########.
..........##.#######
..........##########
..........##########
..........#####.....
..........########..
#........#####......
#.......#######.....
##.....##########...
###...########.#....
#############.......
.###########........
..#########.........
...#######..........
....######..........
.....###.##.........
.....##...#.........
.....#....#.........
.....##...##........`.trim().split("\n");

function sprite(rows, x, y, cell, fill) {
  let d = "";
  rows.forEach((row, r) => {
    let c = 0;
    while (c < row.length) {
      if (row[c] !== "#") { c++; continue; }
      const start = c;
      while (row[c] === "#") c++;
      d += `M${x + start * cell} ${y + r * cell}h${(c - start) * cell}v${cell}h${-(c - start) * cell}z`;
    }
  });
  return `<path fill="${fill}" d="${d}"/>`;
}

// Small 7×7 badges that sit by the dino's head, one per state.
const BADGE = {
  working: ["  #    ", " ###   ", "#####  ", "  #  # ", "  # ###", "   ####", "     # "].map((r) => r.padEnd(7)),
  blocked: ["  ###  ", "  ###  ", "  ###  ", "  ###  ", "       ", "  ###  ", "  ###  "],
  done: ["      #", "     ##", "#   ## ", "## ##  ", " ###   ", "  #    ", "       "],
  idle: ["#####  ", "   #   ", "  #    ", " #  ###", "#####.#", "    #  ", "   ### "].map((r) => r.replace(".", " ")),
  error: ["#     #", " #   # ", "  # #  ", "   #   ", "  # #  ", " #   # ", "#     #"],
  unknown: ["       ", "       ", "       ", "       ", "       ", "       ", "       "]
};

// ── Concept A: Fossil — pixel dino reacts to each state ─────────────────────
function fossilKey(agent) {
  const color = C[agent.status];
  const dinoFill = agent.status === "idle" ? C.muted : color;
  const frame = steppedFrame(color, agent.status === "idle" ? 2 : 4);
  const dino = sprite(DINO, 30, 14, 2.4, dinoFill);
  const badge = sprite(BADGE[agent.status], 92, 12, 4, color);
  const lines = pixelLines(agent.label, 7);
  const label = lines.map((line, i) => pixelText(line, 72, 74 + i * 20, 2.6, C.text)).join("");
  const word = pixelText(WORD[agent.status], 72, 122, 2, color);
  const focus = agent.focused ? `<rect x="9" y="9" width="126" height="126" fill="none" stroke="${C.text}" stroke-width="2" stroke-dasharray="4 4"/>` : "";
  return key(`${frame}${focus}${dino}${badge}${label}${word}`);
}

function steppedFrame(color, width) {
  // A rounded square drawn in whole pixels, like an 8-bit window.
  const s = 6;
  return `<path fill="none" stroke="${color}" stroke-width="${width}" shape-rendering="crispEdges"
    d="M${4 + s} 4H${140 - s}V${4 + s / 2}H${140 - s / 2}V${4 + s}H140V${140 - s}H${140 - s / 2}V${140 - s / 2}H${140 - s}V140H${4 + s}V${140 - s / 2}H${4 + s / 2}V${140 - s}H4V${4 + s}H${4 + s / 2}V${4 + s / 2}H${4 + s}Z"/>`;
}

function fossilInbox() {
  const row = ["blocked", "done", "working"].map((s, i) => `${sprite(["##", "##"], 20 + i * 40, 120, 4, C[s])}${pixelText(String(tally[s]), 40 + i * 40, 119, 2, C.text, "start")}`).join("");
  return key(`${steppedFrame(C.blocked, 4)}${pixelText("INBOX", 72, 14, 2.4, C.text)}${pixelText("3", 72, 44, 9, C.blocked)}${row}`);
}

function fossilActions() {
  return key(`${steppedFrame(C.line, 2)}${pixelText(">", 72, 40, 5, C.accent)}${pixelText("ACTIONS", 72, 92, 2.4, C.text)}`);
}

function fossilStrip() {
  const big = pixelText("REX-DECK", 60, 44, 4.4, C.text, "start");
  return `<rect width="800" height="100" fill="#000"/>${pixelText("LIVE", 24, 14, 2.4, C.muted, "start")}${sprite(["##", "##"], 24, 50, 5, C.working)}${big}
    ${pixelText("BUILD PLUGIN", 660, 62, 2.4, C.sub, "end")}
    ${sprite(DINO.map((r) => [...r].reverse().join("")), 690, 10, 4.2, C.muted)}`;
}

// ── Concept B: Pane — every key is a tiny Rex terminal pane ─────────────────
const mono = `font-family="Menlo, SF Mono, Consolas, monospace" font-weight="700"`;
function paneKey(agent) {
  const color = C[agent.status];
  const tab = `<rect x="6" y="6" width="132" height="30" rx="8" fill="${C.surface}"/>
    <rect x="6" y="24" width="132" height="12" fill="${C.surface}"/>
    <circle cx="20" cy="21" r="5" fill="${color}"/><text x="32" y="27" ${mono} font-size="15" fill="${C.sub}">${esc(agent.app)}</text>`;
  const body = `<rect x="6" y="36" width="132" height="102" rx="2" fill="${C.panel}"/>`;
  const lines = wrapText(agent.label, 8);
  const label = lines.map((line, i) => `<text x="14" y="${64 + i * 22}" ${mono} font-size="20" fill="${C.text}"><tspan fill="${C.accent}">${i === 0 ? "❯" : " "}</tspan> ${esc(line)}</text>`).join("");
  const cursor = agent.status === "working" ? `<rect x="${32 + lines[lines.length - 1].length * 12}" y="${48 + (lines.length - 1) * 22}" width="11" height="20" fill="${C.text}" fill-opacity=".85"/>` : "";
  const status = `<text x="14" y="128" ${mono} font-size="15" fill="${color}">${esc(statusLine(agent))}</text>`;
  const progress = agent.progress ? `<rect x="6" y="134" width="${132 * agent.progress}" height="4" fill="${color}"/>` : "";
  const outline = `<rect x="6" y="6" width="132" height="132" rx="8" fill="none" stroke="${agent.focused ? C.text : color}" stroke-width="${agent.focused ? 3 : agent.status === "idle" ? 1.5 : 2.5}" stroke-opacity="${agent.status === "idle" ? .6 : 1}"/>`;
  return key(`${body}${tab}${label}${cursor}${status}${progress}${outline}`);
}

function statusLine(agent) {
  return { working: "● working", blocked: "▲ needs you", done: "✓ done", error: "✕ failed", idle: "○ idle", unknown: "  shell" }[agent.status];
}

function paneInbox() {
  const rows = [["▲", "blocked", 1], ["✓", "done", 1], ["●", "working", 2]].map(([g, s, n], i) =>
    `<text x="14" y="${82 + i * 20}" ${mono} font-size="16" fill="${C[s]}">${g} <tspan fill="${C.text}">${n}</tspan> <tspan fill="${C.muted}">${s}</tspan></text>`).join("");
  return key(`<rect x="6" y="6" width="132" height="132" rx="8" fill="${C.panel}" stroke="${C.blocked}" stroke-width="2.5"/>
    <text x="14" y="30" ${mono} font-size="15" fill="${C.sub}">inbox</text><text x="130" y="58" ${mono} font-size="40" fill="${C.blocked}" text-anchor="end">3</text>${rows}`);
}

function paneActions() {
  return key(`<rect x="6" y="6" width="132" height="132" rx="8" fill="${C.panel}" stroke="${C.line}" stroke-width="2"/>
    <text x="14" y="52" ${mono} font-size="20" fill="${C.accent}">❯ <tspan fill="${C.text}">do</tspan></text>
    <text x="14" y="80" ${mono} font-size="15" fill="${C.sub}">continue</text><text x="14" y="100" ${mono} font-size="15" fill="${C.sub}">status</text><text x="14" y="120" ${mono} font-size="15" fill="${C.sub}">stop…</text>`);
}

function paneStrip() {
  return `<rect width="800" height="100" fill="#000"/><rect x="0" y="0" width="800" height="26" fill="${C.surface}"/>
    ${["live", "page 1", "page 2"].map((t, i) => `<text x="${24 + i * 110}" y="18" ${mono} font-size="14" fill="${i ? C.muted : C.text}">${t}</text>`).join("")}
    <rect x="12" y="24" width="70" height="2" fill="${C.accent}"/>
    <text x="24" y="70" ${mono} font-size="34" fill="${C.text}"><tspan fill="${C.accent}">❯</tspan> rex-deck</text>
    <text x="24" y="92" ${mono} font-size="15" fill="${C.working}">● working · Build plugin</text>
    <text x="776" y="70" ${mono} font-size="15" fill="${C.sub}" text-anchor="end">6 agents · 1 needs you</text>`;
}

// ── Concept C: Glow — tinted tiles, a big glyph, a bold status word ─────────
function glowKey(agent) {
  const color = C[agent.status];
  const dim = agent.status === "idle";
  const tint = `<defs><radialGradient id="g-${agent.label}" cx="50%" cy="0%" r="110%"><stop offset="0" stop-color="${color}" stop-opacity="${dim ? .18 : .42}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient></defs>
    <rect x="4" y="4" width="136" height="136" rx="20" fill="#0b0b12"/><rect x="4" y="4" width="136" height="136" rx="20" fill="url(#g-${agent.label})"/>`;
  const glow = [10, 6, 3].map((w, i) => `<rect x="5" y="5" width="134" height="134" rx="19" fill="none" stroke="${color}" stroke-width="${w}" stroke-opacity="${[.08, .16, .9][i] * (dim ? .5 : 1)}"/>`).join("");
  const label = `<text x="72" y="34" ${mono} font-size="17" fill="${C.text}" text-anchor="middle">${esc(agent.label.toUpperCase().slice(0, 11))}</text>`;
  const word = `<text x="72" y="112" ${mono} font-size="15" fill="${color}" text-anchor="middle">${WORD[agent.status]}</text>`;
  const detail = `<text x="72" y="129" ${mono} font-size="12" fill="${C.sub}" text-anchor="middle">${esc(agent.detail)}</text>`;
  return key(`${tint}${glow}${label}${glyph(agent.status, color)}${word}${detail}`);
}

function glyph(status, color) {
  const at = (body) => `<g transform="translate(72 70)">${body}</g>`;
  switch (status) {
    case "working": return at([-18, 0, 18].map((x, i) => `<circle cx="${x}" cy="0" r="7" fill="${color}" fill-opacity="${[.45, .75, 1][i]}"/>`).join(""));
    case "blocked": return at(`<circle r="20" fill="none" stroke="${color}" stroke-width="5"/><rect x="-3" y="-12" width="6" height="14" rx="3" fill="${color}"/><circle cy="9" r="3.5" fill="${color}"/>`);
    case "done": return at(`<path d="M-17 1L-5 13L18 -12" fill="none" stroke="${color}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>`);
    case "error": return at(`<path d="M-13 -13L13 13M13 -13L-13 13" stroke="${color}" stroke-width="8" stroke-linecap="round"/>`);
    default: return at(`<rect x="-14" y="-3" width="28" height="6" rx="3" fill="${color}"/>`);
  }
}

function glowInbox() {
  const row = ["blocked", "done", "working"].map((s, i) => `<circle cx="${30 + i * 38}" cy="124" r="5" fill="${C[s]}"/><text x="${40 + i * 38}" y="129" ${mono} font-size="14" fill="${C.text}">${tally[s]}</text>`).join("");
  return key(`<rect x="4" y="4" width="136" height="136" rx="20" fill="#0b0b12"/>
    ${[10, 6, 3].map((w, i) => `<rect x="5" y="5" width="134" height="134" rx="19" fill="none" stroke="${C.blocked}" stroke-width="${w}" stroke-opacity="${[.08, .16, .9][i]}"/>`).join("")}
    <text x="72" y="34" ${mono} font-size="17" fill="${C.text}" text-anchor="middle">INBOX</text>
    <text x="72" y="92" ${mono} font-size="56" fill="${C.blocked}" text-anchor="middle">3</text>${row}`);
}

function glowActions() {
  return key(`<rect x="4" y="4" width="136" height="136" rx="20" fill="#0b0b12" stroke="${C.line}" stroke-width="2"/>
    <text x="72" y="80" ${mono} font-size="18" fill="${C.text}" text-anchor="middle">ACTIONS</text>`);
}

function glowStrip(right = 776) {
  return `<rect width="800" height="100" fill="#000"/>
    <defs><linearGradient id="sg" x1="0" x2="1"><stop offset="0" stop-color="${C.working}" stop-opacity=".35"/><stop offset=".6" stop-color="${C.working}" stop-opacity="0"/></linearGradient></defs>
    <rect width="800" height="100" fill="url(#sg)"/>
    <text x="24" y="28" ${mono} font-size="15" fill="${C.sub}">LIVE · 6 AGENTS</text>
    <text x="24" y="74" ${mono} font-size="40" fill="${C.text}">rex-deck</text>
    <text x="${right}" y="74" ${mono} font-size="18" fill="${C.working}" text-anchor="end">WORKING · Build plugin</text>`;
}

// ── deck mockup ──────────────────────────────────────────────────────────────
function key(body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144"><rect width="144" height="144" fill="#000"/>${body}</svg>`;
}

function deck(name, keyFn, inbox, actions, strip) {
  const keys = [keyFn(agents[0]), keyFn(agents[1]), keyFn(agents[2]), inbox(), keyFn(agents[3]), keyFn(agents[4]), keyFn(agents[5]), actions()];
  const placed = keys.map((svg, i) => svg.replace("<svg ", `<svg x="${88 + (i % 4) * 160}" y="${18 + Math.floor(i / 4) * 160}" `)).join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="490" viewBox="0 0 800 490">
    <rect width="800" height="490" rx="28" fill="#101015"/>${placed}
    <rect y="342" width="800" height="112" rx="10" fill="#050507"/><svg x="0" y="348" width="800" height="100" viewBox="0 0 800 100">${strip()}</svg>
    <text x="400" y="478" font-family="Helvetica" font-size="14" fill="#6c7086" text-anchor="middle">${name}</text></svg>`;
}

function wrapText(text, width) {
  const parts = text.split(/(?<=-)/);
  const lines = [""];
  for (const part of parts) {
    if ((lines[lines.length - 1] + part).length > width && lines[lines.length - 1]) lines.push(part);
    else lines[lines.length - 1] += part;
  }
  return lines.slice(0, 2);
}

function esc(value) {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);
}

// ── C variations: Glow with retro touches ───────────────────────────────────
// 11×11 pixel glyphs, drawn at 4px cells (44px) in the middle of a key.
const PIXEL_GLYPH = {
  working: ["           ", "           ", "           ", "           ", " ##  ##  ##", " ##  ##  ##", "           ", "           ", "           ", "           ", "           "],
  blocked: ["    ###    ", "    ###    ", "    ###    ", "    ###    ", "    ###    ", "    ###    ", "           ", "           ", "    ###    ", "    ###    ", "           "],
  done: ["           ", "          #", "         ##", "        ## ", "#      ##  ", "##    ##   ", " ##  ##    ", "  ####     ", "   ##      ", "           ", "           "],
  error: ["##       ##", " ##     ## ", "  ##   ##  ", "   ## ##   ", "    ###    ", "    ###    ", "   ## ##   ", "  ##   ##  ", " ##     ## ", "##       ##", "           "],
  idle: ["           ", "           ", "           ", "           ", "           ", " ######### ", "           ", "           ", "           ", "           ", "           "],
  unknown: ["           ", "           ", "           ", "           ", "           ", " #  #  #  #", "           ", "           ", "           ", "           ", "           "]
};

function tintedTile(id, color, dim, { radius = 20, stepped = false } = {}) {
  const tint = `<defs><radialGradient id="${id}" cx="50%" cy="0%" r="110%"><stop offset="0" stop-color="${color}" stop-opacity="${dim ? .18 : .42}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient></defs>`;
  if (stepped) {
    const frame = (w, o) => steppedFrame(color, w).replace('stroke="', `stroke-opacity="${o}" stroke="`);
    return `${tint}<rect x="4" y="4" width="136" height="136" fill="#0b0b12"/><rect x="4" y="4" width="136" height="136" fill="url(#${id})"/>${frame(10, dim ? .05 : .1)}${frame(4, dim ? .45 : .95)}`;
  }
  const glow = [10, 6, 3].map((w, i) => `<rect x="5" y="5" width="134" height="134" rx="${radius - 1}" fill="none" stroke="${color}" stroke-width="${w}" stroke-opacity="${[.08, .16, .9][i] * (dim ? .5 : 1)}"/>`).join("");
  return `${tint}<rect x="4" y="4" width="136" height="136" rx="${radius}" fill="#0b0b12"/><rect x="4" y="4" width="136" height="136" rx="${radius}" fill="url(#${id})"/>${glow}`;
}

/** Thin horizontal lines every 3px, like a CRT. */
function scanlines(opacity = .22) {
  let d = "";
  for (let y = 6; y < 140; y += 3) d += `M6 ${y}h132`;
  return `<path d="${d}" stroke="#000" stroke-width="1" stroke-opacity="${opacity}"/>`;
}

/** Phosphor text: a soft wide copy under the sharp one. */
function phosphor(text, x, y, size, color, anchor = "middle") {
  const base = `x="${x}" y="${y}" ${mono} font-size="${size}" text-anchor="${anchor}"`;
  return `<text ${base} fill="none" stroke="${color}" stroke-width="4" stroke-opacity=".22">${esc(text)}</text><text ${base} fill="${color}">${esc(text)}</text>`;
}

// C1 · Neon Pixel: C's tiles and words, with 8-bit glyphs and a pixel status word.
function neonPixelKey(agent) {
  const color = C[agent.status];
  const dim = agent.status === "idle";
  const label = `<text x="72" y="34" ${mono} font-size="17" fill="${C.text}" text-anchor="middle">${esc(agent.label.toUpperCase().slice(0, 11))}</text>`;
  const glyph = sprite(PIXEL_GLYPH[agent.status], 50, 46, 4, color);
  const word = pixelText(WORD[agent.status], 72, 100, 2, color);
  const detail = `<text x="72" y="129" ${mono} font-size="12" fill="${C.sub}" text-anchor="middle">${esc(agent.detail)}</text>`;
  return key(`${tintedTile(`np-${agent.label}`, color, dim)}${label}${glyph}${word}${detail}`);
}

function neonPixelInbox() {
  const row = ["blocked", "done", "working"].map((s, i) => `${sprite(["##", "##"], 24 + i * 38, 121, 4, C[s])}${pixelText(String(tally[s]), 37 + i * 38, 120, 1.6, C.text, "start")}`).join("");
  return key(`${tintedTile("np-inbox", C.blocked, false)}<text x="72" y="34" ${mono} font-size="17" fill="${C.text}" text-anchor="middle">INBOX</text>${pixelText("3", 72, 48, 7, C.blocked)}${row}`);
}

function neonPixelActions() {
  return key(`${tintedTile("np-act", C.accent, true)}${pixelText(">_", 72, 44, 5, C.accent)}<text x="72" y="112" ${mono} font-size="17" fill="${C.text}" text-anchor="middle">ACTIONS</text>`);
}

function neonPixelStrip() {
  return `${glowStrip(620)}${sprite(DINO.map((r) => [...r].reverse().join("")), 660, 18, 3.4, C.working)}`;
}

// C2 · CRT: C's tiles behind scanlines, phosphor-glow text, and a block cursor while working.
function crtKey(agent) {
  const color = C[agent.status];
  const dim = agent.status === "idle";
  const label = phosphor(agent.label.toUpperCase().slice(0, 11), 72, 34, 17, C.text);
  const word = phosphor(WORD[agent.status], 72, 112, 15, color);
  const cursor = agent.status === "working" ? `<rect x="${72 + WORD.working.length * 4.6 + 4}" y="100" width="9" height="14" fill="${color}"/>` : "";
  const detail = `<text x="72" y="129" ${mono} font-size="12" fill="${C.sub}" text-anchor="middle">${esc(agent.detail)}</text>`;
  return key(`${tintedTile(`crt-${agent.label}`, color, dim, { radius: 26 })}${label}${glyph(agent.status, color)}${word}${cursor}${detail}${scanlines()}`);
}

function crtInbox() {
  const row = ["blocked", "done", "working"].map((s, i) => `<circle cx="${30 + i * 38}" cy="124" r="5" fill="${C[s]}"/><text x="${40 + i * 38}" y="129" ${mono} font-size="14" fill="${C.text}">${tally[s]}</text>`).join("");
  return key(`${tintedTile("crt-inbox", C.blocked, false, { radius: 26 })}${phosphor("INBOX", 72, 34, 17, C.text)}${phosphor("3", 72, 92, 56, C.blocked)}${row}${scanlines()}`);
}

function crtActions() {
  return key(`${tintedTile("crt-act", C.accent, true, { radius: 26 })}${phosphor("> ACTIONS", 72, 80, 17, C.text)}<rect x="116" y="67" width="9" height="15" fill="${C.accent}"/>${scanlines()}`);
}

function crtStrip() {
  let lines = "";
  for (let y = 0; y < 100; y += 3) lines += `M0 ${y}h800`;
  return `${glowStrip()}<path d="${lines}" stroke="#000" stroke-opacity=".25"/>`;
}

// C3 · Arcade: stepped 8-bit frame with glow, a marquee bar with the agent's app, the dino as the working glyph.
function arcadeKey(agent) {
  const color = C[agent.status];
  const dim = agent.status === "idle";
  const marquee = `<rect x="8" y="8" width="128" height="20" fill="${color}" fill-opacity="${dim ? .35 : .9}"/>${pixelText(agent.app, 72, 12, 1.6, "#0b0b12")}`;
  const label = `<text x="72" y="49" ${mono} font-size="16" fill="${C.text}" text-anchor="middle">${esc(agent.label.toUpperCase().slice(0, 11))}</text>`;
  const centre = agent.status === "working"
    ? sprite(DINO, 50, 56, 2.2, color)
    : sprite(PIXEL_GLYPH[agent.status], 56, 58, 3, color);
  const word = pixelText(WORD[agent.status], 72, 105, 2, color);
  const detail = `<text x="72" y="131" ${mono} font-size="12" fill="${C.sub}" text-anchor="middle">${esc(agent.detail)}</text>`;
  return key(`${tintedTile(`ar-${agent.label}`, color, dim, { stepped: true })}${marquee}${label}${centre}${word}${detail}`);
}

function arcadeInbox() {
  const row = ["blocked", "done", "working"].map((s, i) => `${sprite(["##", "##"], 24 + i * 38, 121, 4, C[s])}${pixelText(String(tally[s]), 37 + i * 38, 120, 1.6, C.text, "start")}`).join("");
  return key(`${tintedTile("ar-inbox", C.blocked, false, { stepped: true })}<rect x="8" y="8" width="128" height="20" fill="${C.blocked}" fill-opacity=".9"/>${pixelText("INBOX", 72, 12, 1.6, "#0b0b12")}
    ${pixelText("3", 72, 44, 7, C.blocked)}${row}`);
}

function arcadeActions() {
  return key(`${tintedTile("ar-act", C.accent, true, { stepped: true })}<rect x="8" y="8" width="128" height="20" fill="${C.accent}" fill-opacity=".35"/>${pixelText("DO", 72, 12, 1.6, "#0b0b12")}
    ${pixelText("PRESS", 72, 56, 2.4, C.text)}${pixelText("START", 72, 82, 2.4, C.accent)}`);
}

function arcadeStrip() {
  return `${glowStrip(620)}${pixelText("1UP", 790, 12, 2, C.blocked, "end")}${sprite(DINO.map((r) => [...r].reverse().join("")), 690, 18, 3.4, C.working)}`;
}

const out = new URL("../artifacts/design/", import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL("concept-a-fossil.svg", out), deck("A · Fossil — pixel dino reacts to every state", fossilKey, fossilInbox, fossilActions, fossilStrip));
writeFileSync(new URL("concept-b-pane.svg", out), deck("B · Pane — every key is a tiny Rex terminal", paneKey, paneInbox, paneActions, paneStrip));
writeFileSync(new URL("concept-c-glow.svg", out), deck("C · Glow — tinted tiles, big glyph, bold status word", glowKey, glowInbox, glowActions, glowStrip));
writeFileSync(new URL("concept-c1-neon-pixel.svg", out), deck("C1 · Neon Pixel — Glow tiles with 8-bit glyphs and a pixel status word", neonPixelKey, neonPixelInbox, neonPixelActions, neonPixelStrip));
writeFileSync(new URL("concept-c2-crt.svg", out), deck("C2 · CRT — Glow tiles behind scanlines, phosphor text, a block cursor while working", crtKey, crtInbox, crtActions, crtStrip));
writeFileSync(new URL("concept-c3-arcade.svg", out), deck("C3 · Arcade — 8-bit glowing frame, marquee with the agent, the dino runs while working", arcadeKey, arcadeInbox, arcadeActions, arcadeStrip));
