import { MOTION_BASE_WIDTH, type AgentStatus, type BlockSnapshot, type ResolvedThemeSnapshot, type WorkingMotion } from "./model.js";
import {
  DINO_WIDTH,
  dinoRows,
  PIXEL_FONT_HEIGHT,
  pixelText,
  sprite,
  STATE_GLYPH_SIZE,
  STATE_GLYPHS,
  steppedFrame
} from "./pixel.js";
import type { DialGlance, Glance, Tone } from "./glance.js";

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** Bold system sans: Consolas never shipped on macOS, and without a stack WebKit fell back to Times. */
const sansFont = `font-family="-apple-system, 'SF Pro Text', 'Helvetica Neue', Helvetica, Arial, sans-serif" font-weight="700"`;

export const MOTION_CYCLE_FRAMES = 21;

type KeyStatus = AgentStatus | "offline";

export type KeyView = {
  label: string;
  blank?: boolean;
  /** A count key, such as Inbox: a big number with `label` in the marquee. */
  count?: number;
  /** The marquee of a text key, such as "PROMPT" over CONTINUE. */
  context?: string;
  /** The line under a text key's label. */
  detail?: string;
  slot?: number;
  status?: KeyStatus;
  /** The program in the pane, shown in a thread key's marquee. */
  app?: string;
  /** A thread key's bottom line: what the agent said, or its title. */
  note?: string;
  selected?: boolean;
  empty?: boolean;
  danger?: boolean;
  feedback?: "success";
  workingFrame?: number;
  workingMotion?: WorkingMotion;
  workingWidth?: number;
  workingIntensity?: number;
  /** Second frame of the blocked blink: the key fills with its status color. */
  flash?: boolean;
  /** Small per-status counts under a count key's number. */
  tally?: ReadonlyArray<{ status: AgentStatus; count: number }>;
  /** What a count key counts that waits for you, by status: its glance's tone and detail. */
  waiting?: Partial<Record<WaitingStatus, number>>;
};

export type StripView = (
  | {
      kind: "idle";
      logo: string;
      page: string;
      label: string;
      status: AgentStatus | "offline";
      frame: number;
      dinoFrame?: number;
      dinoRoars?: ReadonlyArray<{ frame: number; count: number }>;
    }
  | { kind: "page"; name: string; position: string; logo: string; slots: Array<AgentStatus | "offline" | null> }
  | {
      kind: "attention"; heading: string; status: AgentStatus; label: string; position: string; focused: boolean; message?: string;
      /** What to do next, bottom right; defaults to OPEN IN REX or PRESS DIAL 2, and "" shows nothing. */
      action?: string;
    }
  | { kind: "recent"; label: string; context?: string; position: string }
  | { kind: "clear" }
  | { kind: "command"; label: string }
  | { kind: "settings"; editing: boolean; name: string; value: string; position: string }
) & { timeout?: number };

const KEY = 144;
const FRAME = steppedFrame(KEY, 4, 6);
const MARQUEE = { x: 8, y: 8, width: 128, height: 20 };
const MARQUEE_SCALE = 1.6;
const DARK = "#0b0b12";
const STATUS_WORDS: Record<KeyStatus, string> = {
  working: "WORKING", blocked: "NEEDS YOU", done: "DONE", error: "FAILED", idle: "IDLE", unknown: "SHELL", offline: "OFFLINE"
};

/** The Arcade look: a glowing 8-bit frame, a marquee bar on top, pixel glyphs and words. */
export function keySvg(view: KeyView, theme?: ResolvedThemeSnapshot | null): string {
  if (view.blank) return svgKey(`<rect width="${KEY}" height="${KEY}" fill="#000000"/>`);
  const palette = theme?.palette;
  const text = oledForeground(theme, "text");
  const subtext = oledForeground(theme, "subtext");
  const red = palette ? oledColor(palette.red) : "#ffffff";
  const tone = view.feedback === "success"
    ? palette ? oledColor(palette.green) : "#ffffff"
    : view.danger
      ? red
      : view.empty
        ? subtext
        : statusAppearance(view.status, theme)?.color ?? (view.count !== undefined ? subtext : palette ? oledColor(palette.mauve, 3) : "#ffffff");
  const filled = view.feedback === "success" || (view.flash === true && view.status !== undefined);
  const dim = !filled && (view.empty === true || view.status === "idle" || view.status === "unknown" || view.count === 0);
  const ink = filled ? DARK : text;
  const inkSoft = filled ? DARK : subtext;
  const accent = filled ? DARK : tone;

  const tile = filled
    ? `<path d="${FRAME.path}" fill="${tone}"/>`
    : `<defs><radialGradient id="tint" cx="50%" cy="0%" r="110%"><stop offset="0" stop-color="${tone}" stop-opacity="${dim ? 0.16 : 0.4}"/><stop offset="1" stop-color="${tone}" stop-opacity="0"/></radialGradient></defs>
    <path d="${FRAME.path}" fill="${DARK}"/><path d="${FRAME.path}" fill="url(#tint)"/>
    <path d="${FRAME.path}" fill="none" stroke="${tone}" stroke-width="10" stroke-opacity="${dim ? 0.05 : 0.1}"/>
    <path d="${FRAME.path}" fill="none" stroke="${tone}" stroke-width="${view.danger ? 6 : 4}" stroke-opacity="${dim ? 0.45 : 0.95}"/>`;

  let body: string;
  let marqueeText: string;
  if (view.count !== undefined) {
    marqueeText = view.label;
    body = `${pixelText(String(view.count), KEY / 2, 40, 7, view.count ? accent : inkSoft)}${tallyRow(view.tally, filled ? DARK : undefined, theme)}`;
  } else if (view.status !== undefined || view.empty) {
    marqueeText = view.empty ? `SLOT ${(view.slot ?? 0) + 1}` : view.app || "REX";
    const status: KeyStatus = view.status ?? "idle";
    const glyph = view.status === "working"
      ? sprite(dinoRows(Math.floor((view.workingFrame ?? 0) / 2)), (KEY - DINO_WIDTH * 2.2) / 2, 56, 2.2, accent)
      : sprite(STATE_GLYPHS[view.empty ? "empty" : status], (KEY - STATE_GLYPH_SIZE * 3) / 2, 58, 3, accent);
    const word = view.empty ? "PIN" : STATUS_WORDS[status];
    const note = view.note
      ? `<text x="72" y="131" ${sansFont} font-size="12" fill="${inkSoft}" text-anchor="middle">${escapeXml(truncate(view.note, 17))}</text>`
      : "";
    body = `${view.empty ? "" : threadLabel(view.label, ink)}${glyph}${pixelText(word, KEY / 2, 104, 2, accent)}${note}`;
  } else {
    marqueeText = view.context ?? "";
    body = textKeyBody(view.label, view.detail, view.danger && !filled ? red : ink, inkSoft);
  }

  const marquee = `<rect x="${MARQUEE.x}" y="${MARQUEE.y}" width="${MARQUEE.width}" height="${MARQUEE.height}" fill="${filled ? DARK : tone}" fill-opacity="${filled ? 1 : dim ? 0.35 : 0.9}"/>
    ${pixelText(fitMarquee(marqueeText), KEY / 2, MARQUEE.y + (MARQUEE.height - PIXEL_FONT_HEIGHT * MARQUEE_SCALE) / 2, MARQUEE_SCALE, filled ? tone : DARK)}`;
  const selection = view.selected && !filled
    ? `${pixelText(">", 12, 12.4, MARQUEE_SCALE, DARK, "start")}${pixelText("<", 132, 12.4, MARQUEE_SCALE, DARK, "end")}`
    : "";
  return svgKey(`<rect width="${KEY}" height="${KEY}" fill="#000000"/>${tile}${workingAnimation(view, theme)}${marquee}${selection}${body}`);
}

function svgKey(body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${KEY}" height="${KEY}" viewBox="0 0 ${KEY} ${KEY}">${body}</svg>`;
}

/** The marquee holds 13 pixel characters; letters the pixel font lacks are dropped. */
function fitMarquee(value: string): string {
  const plain = value.toUpperCase().replace(/[^A-Z0-9 .!?<>/:+%_-]/g, "").trim();
  return plain.length > 13 ? `${plain.slice(0, 12)}.` : plain;
}

/** A thread key's name: one line, smaller for longer names, cut at 13 characters. */
function threadLabel(label: string, fill: string): string {
  const name = label.toUpperCase();
  const size = displayWidth(name) <= 10 ? 16 : 14;
  return `<text x="72" y="48" ${sansFont} font-size="${size}" fill="${fill}" text-anchor="middle">${escapeXml(truncate(name, 13))}</text>`;
}

/** A key that is only words, such as CONTINUE or PIN HERE: the label wrapped big, a pixel line under it. */
function textKeyBody(label: string, detail: string | undefined, fill: string, soft: string): string {
  const columns = displayWidth(label.trim() || "EMPTY") > 24 ? 12 : 9;
  const lines = splitLabel(label, columns);
  const size = Math.min(22, labelFontSize(lines));
  const middle = detail ? 66 : 74;
  const first = middle - ((lines.length - 1) * 26) / 2 + size / 3;
  const text = lines.map((line, index) =>
    `<text x="72" y="${(first + index * 26).toFixed(1)}" ${sansFont} font-size="${size}" fill="${fill}" text-anchor="middle">${escapeXml(line)}</text>`
  ).join("");
  return `${text}${detail ? pixelText(fitMarquee(detail), KEY / 2, 116, MARQUEE_SCALE, soft) : ""}`;
}

/** Pixel squares with counts along the bottom of a count key, such as blocked, done, and working. */
function tallyRow(
  tally: ReadonlyArray<{ status: AgentStatus; count: number }> | undefined,
  inverted: string | undefined,
  theme?: ResolvedThemeSnapshot | null
): string {
  if (!tally) return "";
  const subtext = inverted ?? oledForeground(theme, "subtext");
  return tally.map(({ status, count }, index) => {
    const x = 24 + index * 38;
    const color = inverted ?? statusAppearance(status, theme)?.color ?? subtext;
    const square = `<rect x="${x}" y="120" width="8" height="8" fill="${color}"${count ? "" : ' fill-opacity=".35"'}/>`;
    return `${square}${pixelText(String(count), x + 12, 119, MARQUEE_SCALE, count ? inverted ?? oledForeground(theme, "text") : subtext, "start")}`;
  }).join("");
}

export function dialSvg(
  title: string,
  value: string,
  theme: ResolvedThemeSnapshot | null | undefined,
  accentToken: keyof ResolvedThemeSnapshot["palette"] = "accent"
): string {
  const palette = theme?.palette;
  const text = oledForeground(theme, "text");
  const subtext = oledForeground(theme, "subtext");
  const accent = palette ? oledColor(palette[accentToken], 3) : "#ffffff";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">
    <rect width="200" height="100" fill="#000000"/>
    <rect x="0" y="0" width="5" height="100" fill="${accent}"/>
    <text x="18" y="32" ${sansFont} font-size="18" fill="${subtext}" letter-spacing=".2">${escapeXml(title.toUpperCase())}</text>
    <text x="18" y="73" ${sansFont} font-size="28" fill="${text}">${escapeXml(truncate(value, 10))}</text>
  </svg>`;
}

export function stripRegionSvg(
  region: number,
  view: StripView,
  theme?: ResolvedThemeSnapshot | null
): string {
  const palette = theme?.palette;
  const text = oledForeground(theme, "text");
  const subtext = oledForeground(theme, "subtext");
  const accent = palette ? oledColor(palette.accent, 3) : "#ffffff";
  const yellow = palette ? oledColor(palette.yellow, 3) : "#ffffff";
  let content: string;

  switch (view.kind) {
    case "idle":
      content = idleStrip(view, theme);
      break;
    case "page":
      content = `${stripWash(accent)}${stripHeading(view.position, 28, subtext)}
        <text x="28" y="74" ${sansFont} font-size="44" fill="${text}">${escapeXml(truncate(view.name, 13))}</text>
        ${pageStatusMap(view.slots, theme)}
        ${stripLogo(view.logo)}`;
      break;
    case "attention": {
      const tone = statusAppearance(view.status, theme)?.color ?? yellow;
      const action = view.action ?? (view.focused ? "OPEN IN REX" : "PRESS DIAL 2");
      content = `${stripWash(tone)}${stripHeading(view.heading, 28, tone)}
        <text x="28" y="74" ${sansFont} font-size="42" fill="${text}">${escapeXml(truncate(view.label, 16))}</text>
        ${stripHeading(view.position, 772, subtext, "end")}
        ${view.message ? `<text x="772" y="54" ${sansFont} font-size="18" fill="${subtext}" text-anchor="end">${escapeXml(truncate(view.message, 30))}</text>` : ""}
        ${action ? `<text x="772" y="80" ${sansFont} font-size="21" fill="${text}" text-anchor="end">${escapeXml(action)}</text>` : ""}`;
      break;
    }
    case "recent":
      content = `${stripWash(accent)}${stripHeading("RECENT THREAD", 28, accent)}
        <text x="28" y="74" ${sansFont} font-size="42" fill="${text}">${escapeXml(truncate(view.label, 18))}</text>
        ${stripHeading(view.position, 772, subtext, "end")}
        <text x="772" y="56" ${sansFont} font-size="18" fill="${subtext}" text-anchor="end">${escapeXml(truncate(view.context ?? "", 20))}</text>
        <text x="772" y="80" ${sansFont} font-size="21" fill="${text}" text-anchor="end">PRESS DIAL 3</text>`;
      break;
    case "clear":
      content = pixelText("ALL CLEAR", 400, 36, 4, text);
      break;
    case "command":
      content = `${stripWash(accent)}${stripHeading("ACTIONS FOR", 28, accent)}
        <text x="28" y="74" ${sansFont} font-size="42" fill="${text}">${escapeXml(truncate(view.label, 22))}</text>`;
      break;
    case "settings": {
      const control = view.editing
        ? [["DIAL TURN", "CHANGE"], ["DIAL PRESS", "DONE"], ["DIAL HOLD", "EXIT"]]
        : [["DIAL TURN", "BROWSE"], ["DIAL PRESS", "EDIT"], ["DIAL HOLD", "EXIT"]];
      content = `${stripHeading(`${view.editing ? "EDITING" : "SETTINGS"} ${view.position}`, 24, view.editing ? accent : subtext)}
        <text x="24" y="72" ${sansFont} font-size="34" fill="${text}">${escapeXml(truncate(view.name, 17))}</text>
        <text x="510" y="72" ${sansFont} font-size="34" fill="${view.editing ? accent : text}" text-anchor="end">${escapeXml(truncate(view.value, 12))}</text>
        <line x1="575" y1="0" x2="575" y2="100" stroke="${subtext}" stroke-opacity=".45"/>
        ${stripHeading("CONTROLS", 702, subtext, "middle")}
        <line x1="702" y1="29" x2="702" y2="92" stroke="${subtext}" stroke-opacity=".45"/>
        ${control.map(([input, action], index) => `<text x="590" y="${46 + index * 21}" ${sansFont} font-size="16" fill="${subtext}">${input}</text><text x="716" y="${46 + index * 21}" ${sansFont} font-size="16" fill="${index === 0 ? text : subtext}">${action}</text>`).join("")}`;
      break;
    }
  }

  const timeoutBar = view.timeout
    ? `<rect x="0" y="96" width="${(800 * view.timeout).toFixed(1)}" height="4" fill="${accent}"/>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="${region * 200} 0 200 100">
    <rect width="800" height="100" fill="#000000"/>
    ${content}${timeoutBar}
  </svg>`;
}

// ---- Glances: what a key or dial means, for Pocket Deck's skins. Built from the same views the pictures are.

type WaitingStatus = "blocked" | "error" | "done";

/** Which key a view is on: the Inbox and Open Rex Deck keys draw the same count view. */
export type GlanceKind = "pin" | "inbox" | "open" | "actions";

const WAITING_ORDER: readonly WaitingStatus[] = ["blocked", "error", "done"];
const WAITING_WORDS: Record<WaitingStatus, string> = { blocked: "needs you", error: "failed", done: "done" };
const STATUS_GLANCES: Record<KeyStatus, { tone: Tone; glyph: string }> = {
  working: { tone: "working", glyph: "»" },
  done: { tone: "done", glyph: "✓" },
  blocked: { tone: "blocked", glyph: "!" },
  error: { tone: "error", glyph: "✕" },
  idle: { tone: "idle", glyph: "–" },
  unknown: { tone: "idle", glyph: "–" },
  offline: { tone: "off", glyph: "⏻" }
};
const KIND_TAGS: Record<GlanceKind, string> = { pin: "rex", inbox: "inbox", open: "rex", actions: "actions" };
/** Pocket Deck drops glances with fields over 120 characters; agents' messages can be longer. */
const GLANCE_TEXT = 80;

/** A key's glance; null for a blank key. Animation frames and the blink's flash don't change it. */
export function keyGlance(view: KeyView, kind: GlanceKind): Glance | null {
  if (view.blank) return null;
  if (view.count !== undefined) {
    const waiting = WAITING_ORDER.filter((status) => view.waiting?.[status]);
    const detail = waiting.map((status) => `${view.waiting?.[status]} ${WAITING_WORDS[status]}`).join(" · ");
    return {
      tag: kind === "open" ? "rex" : "inbox",
      title: kind === "open" ? "Rex Deck" : "Inbox",
      state: view.count ? `${view.count} WAITING` : "CLEAR",
      ...(detail ? { detail } : {}),
      tone: waiting[0] ?? "idle",
      glyph: String(view.count),
      summary: true
    };
  }
  if (view.empty) {
    return {
      tag: `slot ${(view.slot ?? 0) + 1}`,
      title: "Pin a pane",
      state: "EMPTY",
      detail: "Press to pin the focused pane",
      tone: "empty",
      glyph: "+"
    };
  }
  if (view.status !== undefined) {
    const { tone, glyph } = STATUS_GLANCES[view.status];
    return {
      tag: view.app || "rex",
      title: truncate(view.label, GLANCE_TEXT),
      state: STATUS_WORDS[view.status],
      ...(view.note ? { detail: truncate(view.note, GLANCE_TEXT) } : {}),
      tone,
      glyph,
      ...(tone === "blocked" || tone === "error" ? { blink: true } : {})
    };
  }
  const success = view.feedback === "success";
  const tone: Tone = success ? "done" : view.danger ? "error" : "actions";
  const glyph = success ? "✓" : view.danger ? "!" : "▶";
  if (kind === "actions") {
    const detail = [view.context === "ACTIONS" ? undefined : view.context && sentenceCase(view.context), view.detail]
      .filter(Boolean)
      .join(" · ");
    return { tag: "actions", title: "Actions", state: view.label, ...(detail ? { detail: truncate(detail, GLANCE_TEXT) } : {}), tone, glyph };
  }
  const tag = view.context && view.detail ? view.context : view.slot !== undefined ? `slot ${view.slot + 1}` : KIND_TAGS[kind];
  return {
    tag: tag.toLowerCase(),
    title: sentenceCase(view.label),
    state: success ? "DONE" : (view.detail ?? view.context ?? view.label).toUpperCase(),
    tone,
    glyph
  };
}

/** The strip's status line, as the Pages dial reports it. Timeout bars and the dino don't change it. */
export function stripGlance(view: StripView): DialGlance {
  return { line: truncate(stripLine(view), 40) };
}

function stripLine(view: StripView): string {
  switch (view.kind) {
    case "idle": return `${view.page} · ${view.label}`;
    case "page": return view.name;
    case "attention": return `${view.heading} · ${view.label}`;
    case "recent": return `Recent · ${view.label}`;
    case "clear": return "All clear";
    case "command": return `Actions · ${view.label}`;
    case "settings": return `${sentenceCase(view.name)} · ${view.value}`;
  }
}

function sentenceCase(value: string): string {
  return `${value.charAt(0).toUpperCase()}${value.slice(1).toLowerCase()}`;
}

/** A wash of color fading out from the strip's left edge, like the keys' tint. */
function stripWash(color: string): string {
  return `<defs><linearGradient id="wash" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="520" y2="0"><stop offset="0" stop-color="${color}" stop-opacity=".32"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    <rect width="800" height="100" fill="url(#wash)"/>`;
}

/** Pixel-font headings along the strip's top edge. */
function stripHeading(text: string, x: number, color: string, anchor: "start" | "middle" | "end" = "start"): string {
  return pixelText(text.replaceAll("·", " ").replace(/\s+/g, " ").trim(), x, 11, 2.2, color, anchor);
}

function pageStatusMap(
  slots: Array<AgentStatus | "offline" | null>,
  theme?: ResolvedThemeSnapshot | null
): string {
  const empty = oledForeground(theme, "subtext");
  return Array.from({ length: 6 }, (_, slot) => {
    const status = slots[slot] ?? null;
    const visual = statusAppearance(status ?? undefined, theme);
    const x = 452 + (slot % 3) * 31;
    const y = 19 + Math.floor(slot / 3) * 41;
    return `<rect x="${x}" y="${y}" width="20" height="20" fill="${visual?.color ?? empty}" fill-opacity="${status ? 0.22 : 0}" stroke="${visual?.color ?? empty}" stroke-width="${Math.min(4, visual?.width ?? 2)}"${visual?.dash ? ` stroke-dasharray="${visual.dash}"` : ""}${status ? "" : ' stroke-opacity=".35"'}/>`;
  }).join("");
}

function idleStrip(view: Extract<StripView, { kind: "idle" }>, theme?: ResolvedThemeSnapshot | null): string {
  const text = oledForeground(theme, "text");
  const subtext = oledForeground(theme, "subtext");
  const tone = statusAppearance(view.status, theme)?.color ?? subtext;
  const indicator = threadStatusIndicator(view.status, view.frame, theme);
  return `${view.status === "idle" || view.status === "unknown" ? "" : stripWash(tone)}${stripHeading(truncate(view.page, 28), 24, subtext)}
    ${indicator}<text x="60" y="75" ${sansFont} font-size="44" fill="${text}">${escapeXml(truncate(view.label, 22))}</text>
    ${stripLogo(view.logo, view.dinoFrame, view.dinoRoars, theme)}`;
}

/**
 * Turns a square logo SVG into vector markup filling a 100×100 box, in the given color.
 * Drawing it inline keeps it sharp: an <image> of an SVG gets rasterized at the SVG's tiny viewBox size first.
 */
export function logoMarkup(svg: string, fill: string): string {
  const viewBox = svg.match(/viewBox="[\d.]+ [\d.]+ ([\d.]+) [\d.]+"/)?.[1];
  const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "").replaceAll("currentColor", fill);
  return `<g transform="scale(${100 / Number(viewBox ?? 100)})">${inner}</g>`;
}

function stripLogo(
  logo: string,
  frame?: number,
  roars: ReadonlyArray<{ frame: number; count: number }> = [],
  theme?: ResolvedThemeSnapshot | null
): string {
  if (frame === undefined) return `<g transform="translate(700 0)">${logo}</g>`;
  const running = Math.max(0, frame - 6);
  const oldX = 700 - 24 * running - 1.4 * running ** 2;
  const oldY = frame <= 6
    ? -18 * Math.sin(Math.PI * frame / 6)
    : -14 * Math.abs(Math.sin(Math.PI * running / 3));
  const oldTilt = frame <= 6 ? 5 * Math.sin(Math.PI * frame / 3) : 8 * Math.sin(Math.PI * running / 1.5);
  const oldDino = placedDino(logo, oldX, oldY, oldTilt);
  const replacementFrame = frame - 8;
  let replacement = "";
  if (replacementFrame >= 0) {
    const progress = Math.min(1, replacementFrame / 10);
    const eased = 1 - (1 - progress) ** 3;
    replacement = placedDino(logo, 800 - 100 * eased, -18 * Math.sin(Math.PI * progress), -6 * Math.sin(Math.PI * progress));
  }
  const burst = roars.find(({ frame: start }) => frame >= start && frame <= start + 1);
  const roar = dinoRoarBurst(frame >= 2 && frame <= 4 ? 1 : burst?.count ?? 0, oldX, theme);
  return `${oldDino}${replacement}${roar}`;
}

function dinoRoarBurst(count: number, dinoX: number, theme?: ResolvedThemeSnapshot | null): string {
  const layouts = [
    [],
    [[0, 0, 0]],
    [[-26, 8, -14], [26, 8, 14]],
    [[-46, 12, -18], [0, 0, 0], [46, 12, 18]]
  ];
  return layouts[count].map(([offset, drop, tilt]) => {
    const x = dinoX + 50 + offset;
    const y = 18 + drop;
    return `<text x="${x.toFixed(1)}" y="${y}" ${sansFont} font-size="18" fill="${oledForeground(theme, "text")}" text-anchor="middle" transform="rotate(${tilt} ${x.toFixed(1)} ${y})">RAWR!</text>`;
  }).join("");
}

function placedDino(logo: string, x: number, y: number, tilt: number): string {
  return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${tilt.toFixed(1)} 50 50)">${logo}</g>`;
}

function threadStatusIndicator(
  status: AgentStatus | "offline",
  frame: number,
  theme?: ResolvedThemeSnapshot | null
): string {
  const color = statusAppearance(status, theme)?.color ?? oledForeground(theme, "subtext");
  if (status === "working") {
    const positions = [[30, 49], [43, 49], [43, 62], [43, 75], [30, 75], [30, 62]];
    const head = Math.floor(frame) % positions.length;
    return positions.map(([x, y], index) => {
      const distance = (head - index + positions.length) % positions.length;
      return `<circle cx="${x}" cy="${y}" r="4" fill="${color}" fill-opacity="${[1, 0.55, 0.25][distance] ?? 0.08}"/>`;
    }).join("");
  }
  if (status === "blocked") {
    return `<circle cx="36.5" cy="62" r="9" fill="none" stroke="${color}" stroke-width="4"/>
      <circle cx="36.5" cy="62" r="3.5" fill="${color}"/>`;
  }
  if (status === "done") return `<circle cx="36.5" cy="62" r="8" fill="${color}"/>`;
  if (status === "error") return `<path d="M29 55L44 70M44 55L29 70" stroke="${color}" stroke-width="5" stroke-linecap="round"/>`;
  if (status === "idle") return `<path d="M27.5 62L34 68.5L46 54.5" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`;
  return `<circle cx="36.5" cy="62" r="8" fill="none" stroke="${color}" stroke-width="3"/>`;
}

/** A comet of short dashes that travels around the stepped frame while an agent works. */
function workingAnimation(view: KeyView, theme?: ResolvedThemeSnapshot | null): string {
  if (view.status !== "working" || view.workingFrame === undefined || view.flash) return "";
  const frame = Math.max(0, view.workingFrame);
  const motion = view.workingMotion ?? "lighten";
  const width = (view.workingWidth ?? 1) * MOTION_BASE_WIDTH;
  const baseIntensity = motion === "darken" ? 1.3 : motion === "lighten" ? 2 : 1.6;
  const intensityScale = (view.workingIntensity ?? 1) * baseIntensity;
  const perimeter = FRAME.length;
  const center = ((frame % MOTION_CYCLE_FRAMES) / MOTION_CYCLE_FRAMES) * perimeter;
  const segmentCount = Math.round(19 * width);
  const segmentLength = perimeter * 0.009;
  const segmentSpacing = perimeter * 0.008;
  return Array.from({ length: segmentCount }, (_, index) => {
    const progress = index / (segmentCount - 1);
    const intensity = Math.min(1, (0.02 + 0.43 * Math.sin(Math.PI * progress) ** 2) * intensityScale);
    const position = (center + (index - (segmentCount - 1) / 2) * segmentSpacing + perimeter) % perimeter;
    const color = motion === "darken"
      ? "#000000"
      : motion === "lighten"
        ? oledForeground(theme, "text")
        : rainbowSwooshColor(progress);
    return `<path d="${FRAME.path}" fill="none" stroke-width="4" stroke="${color}" stroke-opacity="${intensity.toFixed(2)}" stroke-dasharray="${segmentLength.toFixed(2)} ${(perimeter * 2 - segmentLength).toFixed(2)}" stroke-dashoffset="${(-(position - segmentLength / 2)).toFixed(1)}"/>`;
  }).join("");
}

const rainbowSwooshStops = [
  [175, 46, 255],
  [255, 51, 85],
  [255, 218, 83],
  [30, 228, 188]
] as const;

function rainbowSwooshColor(progress: number): string {
  const position = progress * (rainbowSwooshStops.length - 1);
  const index = Math.min(Math.floor(position), rainbowSwooshStops.length - 2);
  const amount = position - index;
  const start = rainbowSwooshStops[index];
  const end = rainbowSwooshStops[index + 1];
  return `rgb(${start.map((channel, channelIndex) => Math.round(channel + (end[channelIndex] - channel) * amount)).join(" ")})`;
}

function statusAppearance(status: KeyView["status"], theme?: ResolvedThemeSnapshot | null): { color: string; width: number; dash?: string } | null {
  const palette = theme?.palette;
  switch (status) {
    case "blocked": return { color: palette ? oledColor(palette.yellow) : "#ffffff", width: 5 };
    case "working": return { color: palette ? oledColor(palette.blue) : "#ffffff", width: 5 };
    case "done": return { color: palette ? oledColor(palette.green) : "#ffffff", width: 7 };
    case "offline": return { color: palette ? oledColor(palette.red) : "#ffffff", width: 5 };
    case "error": return { color: palette ? oledColor(palette.red) : "#ffffff", width: 7 };
    case "idle": return { color: palette ? oledColor(palette.overlay0) : "#9a9ca5", width: 3 };
    case "unknown": return { color: palette ? oledColor(palette.overlay0) : "#9a9ca5", width: 3, dash: "10 8" };
    default: return null;
  }
}

export function currentBlock(blocks: BlockSnapshot[], blockId?: string): BlockSnapshot | undefined {
  return blocks.find((block) => block.block_id === blockId);
}

function color(rgb: { r: number; g: number; b: number }): string {
  return `rgb(${rgb.r} ${rgb.g} ${rgb.b})`;
}

export function oledForeground(theme: ResolvedThemeSnapshot | null | undefined, role: "text" | "subtext"): string {
  if (!theme) return role === "text" ? "#ffffff" : "#9a9ca5";
  return oledColor(role === "text" ? theme.palette.text : theme.palette.subtext0);
}

function oledColor(rgb: { r: number; g: number; b: number }, minimumContrast = 4.5): string {
  if ((relativeLuminance(rgb) + 0.05) / 0.05 >= minimumContrast) return color(rgb);
  let low = 0;
  let high = 1;
  let adjusted = rgb;
  for (let step = 0; step < 8; step++) {
    const amount = (low + high) / 2;
    adjusted = {
      r: Math.round(rgb.r + (255 - rgb.r) * amount),
      g: Math.round(rgb.g + (255 - rgb.g) * amount),
      b: Math.round(rgb.b + (255 - rgb.b) * amount)
    };
    if ((relativeLuminance(adjusted) + 0.05) / 0.05 >= minimumContrast) high = amount;
    else low = amount;
  }
  return color({
    r: Math.round(rgb.r + (255 - rgb.r) * high),
    g: Math.round(rgb.g + (255 - rgb.g) * high),
    b: Math.round(rgb.b + (255 - rgb.b) * high)
  });
}

function relativeLuminance(rgb: { r: number; g: number; b: number }): number {
  const [r, g, b] = [rgb.r, rgb.g, rgb.b].map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function splitLabel(value: string, width: number): string[] {
  const clean = value.trim() || "EMPTY";
  if (displayWidth(clean) <= width) return [clean];
  const lines: string[] = [];
  let rest = clean;
  for (let remainingLines = 3; remainingLines > 1 && displayWidth(rest) > width; remainingLines--) {
    let [line, tail] = splitLabelLine(rest, width);
    if (displayWidth(tail) > width * (remainingLines - 1)) {
      [line, tail] = splitAtWidth(rest, width);
      tail = tail.replace(/^[-_\s]+/u, "").trim();
    }
    lines.push(line);
    rest = tail;
  }
  if (rest) lines.push(truncate(rest, width));
  return lines.map((line, index) => index < lines.length - 1 && line.endsWith("-") ? line.slice(0, -1) : line);
}

/** Shrinks with the longest line, so twelve bold capitals still fit inside the key's frame. */
function labelFontSize(lines: string[]): number {
  return Math.max(15, 36 - Math.max(...lines.map(displayWidth)) * 1.75);
}

function splitLabelLine(value: string, width: number): [string, string] {
  const characters = graphemes(value);
  const [hardLine] = splitAtWidth(value, width);
  const hardLength = graphemes(hardLine).length;
  let breakAt = -1;
  for (let index = hardLength - 1; index >= 0; index--) {
    if (/[-_\s]/u.test(characters[index])) {
      breakAt = index;
      break;
    }
  }
  if (breakAt > 0) {
    const keepSeparator = !/\s/u.test(characters[breakAt]);
    return [
      characters.slice(0, breakAt + Number(keepSeparator)).join("").trim(),
      characters.slice(breakAt + 1).join("").trim()
    ];
  }
  const rest = characters.slice(hardLength);
  if (rest[0] && /[-_\s]/u.test(rest[0])) rest.shift();
  return [hardLine, rest.join("").trim()];
}

function truncate(value: string, width: number): string {
  return displayWidth(value) <= width ? value : `${splitAtWidth(value, Math.max(1, width - 1))[0]}…`;
}

function graphemes(value: string): string[] {
  return Array.from(graphemeSegmenter.segment(value), ({ segment }) => segment);
}

function splitAtWidth(value: string, width: number): [string, string] {
  const characters = graphemes(value);
  let index = 0;
  let used = 0;
  while (index < characters.length && used + graphemeWidth(characters[index]) <= width) used += graphemeWidth(characters[index++]);
  return [characters.slice(0, index).join(""), characters.slice(index).join("")];
}

function displayWidth(value: string): number {
  return graphemes(value).reduce((width, character) => width + graphemeWidth(character), 0);
}

// ponytail: Device labels use terminal-style cell widths; measure the shipped font only if physical overflow proves this estimate insufficient.
function graphemeWidth(value: string): number {
  return /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u.test(value) ? 2 : 1;
}

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[character]!);
}
