import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

import { keySvg, logoMarkup, stripRegionSvg } from "../.preview/render.js";
import { themeNamed } from "../.preview/themes.js";

const dark = themeNamed("catppuccin");
if (!dark) throw new Error("Preview theme is missing");
const logo = logoMarkup(readFileSync("me.alexcarvalho.rexdeck.sdPlugin/imgs/rex_logo.svg", "utf8"), "#959391");

// Each preview is written as SVG and as the PNG the README shows (needs rsvg-convert).
const out = "artifacts/preview";
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const [name, mode] of [["home", "dashboard"], ["actions", "command"], ["stop-armed", "stop"], ["inbox", "attention"], ["pages", "page"]]) {
  writeFileSync(`${out}/${name}.svg`, cleanSvg(devicePreview(dark, mode)));
  execFileSync("rsvg-convert", ["-w", "1000", `${out}/${name}.svg`, "-o", `${out}/${name}.png`]);
}

function devicePreview(activeTheme, mode = "dashboard") {
  const tally = [{ status: "blocked", count: 2 }, { status: "done", count: 1 }, { status: "working", count: 2 }];
  const dashboardKeys = [
    { label: "rex-deck", slot: 0, status: "working", app: "omp", note: "Build plugin", selected: true, workingFrame: 5, workingMotion: "rainbow" },
    { label: "ignite", slot: 1, status: "done", app: "omp", note: "Recap ready" },
    { label: "bytes-bolts", slot: 2, status: "blocked", app: "claude-code", note: "Approve rm -rf?" },
    { label: "INBOX", count: 3, status: "blocked", tally },
    { label: "", slot: 3, empty: true },
    { label: "home-dash", slot: 4, status: "idle", app: "omp", note: "Room plan" },
    { label: "cargo-build", slot: 5, status: "error", app: "cargo", note: "exit 101" },
    { label: "PRESS START", context: "ACTIONS" }
  ];
  const commandActions = ["CONTINUE", "STATUS", "VERIFY", "ZOOM", "", mode === "stop" ? "STOP AGAIN" : "STOP"]
    .map((label, slot) => slot === 4
      ? { label, blank: true }
      : { label, context: mode === "stop" && slot === 5 ? "PRESS AGAIN" : ["PROMPT", "PROMPT", "PROMPT", "REX", "", "ESC"][slot], slot, danger: mode === "stop" && slot === 5 });
  const commandKeys = [
    ...commandActions.slice(0, 3),
    { label: "INBOX", count: 2, status: "blocked", tally },
    ...commandActions.slice(3),
    { label: "BACK" }
  ];
  const keys = (["command", "stop"].includes(mode) ? commandKeys : dashboardKeys).map((view) => keySvg(view, activeTheme));
  const strip = mode === "attention"
    ? { kind: "attention", heading: "NEEDS APPROVAL", status: "blocked", label: "bytes-bolts", position: "1 / 3", focused: false, message: "Approve rm -rf build?" }
    : mode === "page"
      ? { kind: "page", name: "Page 1", position: "PINNED 1 / 3", logo,
          slots: ["working", "done", "blocked", null, "idle", "error"] }
    : mode === "dashboard"
      ? {
          kind: "idle", logo, page: "Page 1",
          label: "rex-deck", status: "working", frame: 5
        }
      : { kind: "command", label: "rex-deck" };
  const dials = [0, 1, 2, 3].map((region) => stripRegionSvg(region, strip, activeTheme));
  const placedKeys = keys.map((svg, index) => place(svg, 88 + (index % 4) * 160, 18 + Math.floor(index / 4) * 160)).join("\n");
  const placedDials = dials.map((svg, index) => place(svg, index * 200, 348)).join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="466" viewBox="0 0 800 466">
    <rect width="800" height="466" rx="28" fill="#101015"/>
    ${placedKeys}
    <rect y="342" width="800" height="112" rx="10" fill="#050507"/>
    ${placedDials}
  </svg>`;
}

function place(svg, x, y) {
  return svg.replace("<svg ", `<svg x="${x}" y="${y}" `);
}

function cleanSvg(svg) {
  return svg.replace(/[ \t]+$/gm, "");
}
