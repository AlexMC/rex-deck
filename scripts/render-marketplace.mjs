// Renders the Marketplace listing's pictures to artifacts/marketplace/: a thumbnail and three gallery images, each
// 1920 × 960 PNG as Elgato asks, with made-up agents so no real project shows. The app icon comes from scripts/icons.sh.
// Elgato's branding rules spell the device "Stream Deck +", with a space, in anything on the Marketplace.
// Needs rsvg-convert. Run with `npm run marketplace`, which builds .preview/ first.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

import { pixelText } from "../.preview/pixel.js";
import { keySvg, logoMarkup, stripRegionSvg } from "../.preview/render.js";
import { themeNamed } from "../.preview/themes.js";

const theme = themeNamed("catppuccin");
if (!theme) throw new Error("The catppuccin theme is missing");
const dino = readFileSync("me.alexcarvalho.rexdeck.sdPlugin/imgs/rex_logo.svg", "utf8");
const logo = logoMarkup(dino, "#959391");

const tally = [{ status: "blocked", count: 1 }, { status: "done", count: 1 }, { status: "working", count: 2 }];
const inboxKey = { label: "INBOX", count: 3, status: "blocked", tally };
const agents = [
  { label: "site", slot: 0, status: "working", app: "omp", note: "Writing the page", selected: true, workingFrame: 5, workingMotion: "rainbow" },
  { label: "api", slot: 1, status: "done", app: "claude-code", note: "Tests pass" },
  { label: "infra", slot: 2, status: "blocked", app: "omp", note: "Approve deploy?" },
  inboxKey,
  { label: "docs", slot: 3, status: "working", app: "codex", note: "Updating the guide", workingFrame: 2 },
  { label: "notes", slot: 4, status: "idle", app: "omp", note: "Weekly plan" },
  { label: "build", slot: 5, status: "error", app: "cargo", note: "exit 101" },
  { label: "PRESS START", context: "ACTIONS" }
];
const commands = [
  { label: "CONTINUE", context: "PROMPT", slot: 0 },
  { label: "STATUS", context: "PROMPT", slot: 1 },
  { label: "VERIFY", context: "PROMPT", slot: 2 },
  inboxKey,
  { label: "ZOOM", context: "REX", slot: 3 },
  { label: "", blank: true },
  { label: "STOP", context: "ESC", slot: 5 },
  { label: "BACK" }
];
const strips = {
  home: { kind: "idle", logo, page: "Page 1", label: "site", status: "working", frame: 5 },
  inbox: { kind: "attention", heading: "NEEDS APPROVAL", status: "blocked", label: "infra", position: "1 / 3", focused: false, message: "Approve deploy?" },
  actions: { kind: "command", label: "site" }
};

const BACKGROUND = "#11111b";
const TEXT = "#cdd6f4";
const SUBTEXT = "#a6adc8";
const SANS = 'font-family="Helvetica Neue, Arial, sans-serif"';

const pictures = {
  thumbnail: frame(`
    <svg x="150" y="250" width="300" height="300" viewBox="0 0 ${viewBox(dino)}">${dinoShape("#a6e3a1")}</svg>
    ${pixelText("REX DECK", 300, 600, 9, TEXT)}
    <text x="300" y="730" ${SANS} font-size="40" fill="${SUBTEXT}" text-anchor="middle">for Rex and Stream Deck +</text>
    ${placeDevice(agents, strips.home, 680, 130, 1140)}`),
  "gallery-1-agents": gallery("Each key holds a Rex pane and shows what its agent is doing", agents, strips.home),
  "gallery-2-inbox": gallery("The Inbox takes you through every agent waiting on you", agents, strips.inbox),
  "gallery-3-actions": gallery("Actions send Continue, Status, Verify, Zoom or Stop", commands, strips.actions)
};

const out = "artifacts/marketplace";
mkdirSync(out, { recursive: true });
for (const [name, svg] of Object.entries(pictures)) {
  execFileSync("rsvg-convert", ["-w", "1920", "-h", "960", "-o", `${out}/${name}.png`], { input: svg });
}
console.log(`Wrote ${Object.keys(pictures).map((name) => `${out}/${name}.png`).join(", ")}`);

function frame(content) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="960" viewBox="0 0 1920 960">
    <rect width="1920" height="960" fill="${BACKGROUND}"/>
    ${content}
  </svg>`;
}

function gallery(caption, keys, strip) {
  return frame(`
    <text x="960" y="112" ${SANS} font-size="48" font-weight="700" fill="${TEXT}" text-anchor="middle">${caption}</text>
    ${placeDevice(keys, strip, 335, 170, 1250)}`);
}

// The deck as the plugin's own preview draws it, 800 × 466, scaled to `width`.
function placeDevice(keys, strip, x, y, width) {
  const placedKeys = keys.map((view, index) => image(keySvg(view, theme), 88 + (index % 4) * 160, 18 + Math.floor(index / 4) * 160)).join("");
  const placedStrip = [0, 1, 2, 3].map((region) => image(stripRegionSvg(region, strip, theme), region * 200, 348)).join("");
  return `<svg x="${x}" y="${y}" width="${width}" height="${Math.round((width * 466) / 800)}" viewBox="0 0 800 466">
    <rect width="800" height="466" rx="28" fill="#1e1e2e"/>
    ${placedKeys}
    <rect y="342" width="800" height="112" rx="10" fill="#050507"/>
    ${placedStrip}
  </svg>`;
}

// Each key is its own image: nested inline, the keys' gradients would share ids.
function image(svg, x, y) {
  const width = /width="(\d+)"/.exec(svg)?.[1];
  const height = /height="(\d+)"/.exec(svg)?.[1];
  return `<image x="${x}" y="${y}" width="${width}" height="${height}" href="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}"/>`;
}

function viewBox(svg) {
  const box = /viewBox="([^"]+)"/.exec(svg)?.[1];
  if (!box) throw new Error("rex_logo.svg has no viewBox");
  return box.split(/\s+/).slice(2).join(" ");
}

function dinoShape(fill) {
  return dino.replace(/<svg[^>]*>/, "").replace("</svg>", "").replaceAll("currentColor", fill);
}
