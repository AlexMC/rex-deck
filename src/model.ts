export type RgbColor = { r: number; g: number; b: number };

export type ThemePalette = {
  accent: RgbColor;
  panel_bg: RgbColor;
  surface0: RgbColor;
  surface1: RgbColor;
  surface_dim: RgbColor;
  overlay0: RgbColor;
  overlay1: RgbColor;
  text: RgbColor;
  subtext0: RgbColor;
  mauve: RgbColor;
  green: RgbColor;
  yellow: RgbColor;
  red: RgbColor;
  blue: RgbColor;
  teal: RgbColor;
  peach: RgbColor;
};

export type ResolvedThemeSnapshot = {
  name: string;
  appearance: "dark" | "light";
  palette: ThemePalette;
};

/**
 * What a terminal's programs report through the Program Status Protocol (OSC 7501).
 * `unknown` marks a terminal whose programs report nothing, such as a plain shell.
 */
export type AgentStatus = "idle" | "working" | "blocked" | "done" | "error" | "unknown";
export type BlockedKind = "permission" | "question" | "auth";

/** One Rex terminal block, flattened for the deck. */
export type BlockSnapshot = {
  block_id: string;
  session_id: string;
  window_id: string;
  focused: boolean;
  status: AgentStatus;
  /** effective_app of the reporting record, such as `claude-code` or `omp`. */
  app?: string;
  kind?: BlockedKind;
  message?: string;
  /** When the reporting record last changed (its updated_at), to tell one "done" from the next. */
  since?: string;
  /** A label the user gave the block. Default labels such as `shell` are dropped. */
  label?: string;
  /** Terminal title without agent spinners and prompt glyphs. */
  title?: string;
  cwd?: string;
};

export type WindowSnapshot = { window_id: string; session_id: string; label?: string; number: number };
export type SessionSnapshot = { session_id: string; label?: string };

export type RexSnapshot = {
  current_session_id?: string;
  focused_block_id?: string;
  sessions: SessionSnapshot[];
  windows: WindowSnapshot[];
  blocks: BlockSnapshot[];
};

// Shapes printed by rex-bridge.lua. They mirror the Rex API results they come from.
export type RawStatusRecord = {
  id?: string;
  state: string;
  app?: string;
  effective_app?: string;
  kind?: string;
  msg?: string;
  updated_at?: string;
};
export type RawBlockState = { records?: RawStatusRecord[]; title?: string; pwd?: string };
export type RawViewBlock = { block_id: string; label?: string; creator_name?: string };
export type RawViewWindow = {
  window_id: string;
  label?: string;
  focused_block_id?: string;
  layers?: Array<{ blocks?: RawViewBlock[] }>;
};
export type RawView = { session_id: string; label?: string; active_window_id?: string; windows?: RawViewWindow[] };
export type RawSession = { session_id: string; label?: string; view?: RawView | null; blocks: Record<string, RawBlockState> };

export type BlockIdentity = { primary: string; context?: string };

export type PinRequest = { blockId: string; requestedAt: string };

export type CommandIntent =
  | { kind: "prompt"; text: string }
  | { kind: "zoom" }
  | { kind: "arm-stop" }
  | { kind: "stop" }
  | { kind: "unavailable" };

export const STOP_CONFIRM_TIMEOUT_MS = 3000;
export const TERMINAL_CREATOR = "com.superlogical.terminal";

export class CommandState {
  active = false;
  targetBlockId: string | null = null;
  targetLabel = "";
  stopArmed = false;
  private stopTimer: NodeJS.Timeout | undefined;
  private readonly listeners = new Set<() => void>();

  enter(blockId: string, label: string): void {
    this.clearStopTimer();
    this.active = true;
    this.targetBlockId = blockId;
    this.targetLabel = label;
    this.stopArmed = false;
    this.emit();
  }

  cancel(): void {
    this.clearStopTimer();
    if (!this.active) return;
    this.active = false;
    this.targetBlockId = null;
    this.targetLabel = "";
    this.stopArmed = false;
    this.emit();
  }

  armStop(): void {
    this.clearStopTimer();
    this.stopArmed = true;
    this.emit();
    this.stopTimer = setTimeout(() => {
      this.stopTimer = undefined;
      this.stopArmed = false;
      this.emit();
    }, STOP_CONFIRM_TIMEOUT_MS);
  }

  subscribe(listener: () => void): void {
    this.listeners.add(listener);
  }

  private clearStopTimer(): void {
    clearTimeout(this.stopTimer);
    this.stopTimer = undefined;
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

export type Pin = { blockId: string; label: string };
export type PinPage = { name: string; pins: Array<Pin | null> };
export type WorkingMotion = "darken" | "lighten" | "rainbow";
export const MOTION_BASE_SPEED = 0.35;
export const MOTION_BASE_WIDTH = 1.4;
export type DeckSettings = {
  pageIndex: number;
  pages: PinPage[];
  focusFeedback: boolean;
  raiseApp: boolean;
  theme: string;
  motionSpeed: number;
  workingMotion: WorkingMotion;
  motionWidth: number;
  motionIntensity: number;
  /** 2 since the rainbow became the default; motions saved before that were the old default, not a choice. */
  motionVersion: 2;
};

export const DEFAULT_SETTINGS: DeckSettings = {
  pageIndex: 0,
  pages: [1, 2, 3].map((page) => ({ name: `Page ${page}`, pins: Array(6).fill(null) })),
  focusFeedback: false,
  raiseApp: true,
  theme: "catppuccin",
  motionSpeed: MOTION_BASE_SPEED,
  workingMotion: "rainbow",
  motionWidth: 1,
  motionIntensity: 1,
  motionVersion: 2
};

export function normalizeSettings(value: unknown): DeckSettings {
  if (!value || typeof value !== "object") return structuredClone(DEFAULT_SETTINGS);
  const input = value as Partial<DeckSettings>;
  const pages = Array.isArray(input.pages)
    ? input.pages.flatMap((page, index) => {
        if (!page || typeof page !== "object") return [];
        const raw = page as Partial<PinPage>;
        const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : `Page ${index + 1}`;
        const source = Array.isArray(raw.pins) ? raw.pins : [];
        const pins = Array.from({ length: 6 }, (_, slot) => normalizePin(source[slot]));
        return [{ name, pins }];
      })
    : [];
  const safePages = pages.length ? pages : structuredClone(DEFAULT_SETTINGS.pages);
  const requested = Number.isInteger(input.pageIndex) ? Number(input.pageIndex) : 0;
  return {
    pageIndex: Math.max(LIVE_PAGE, Math.min(requested, safePages.length - 1)),
    pages: safePages,
    focusFeedback: input.focusFeedback === true,
    raiseApp: input.raiseApp !== false,
    theme: typeof input.theme === "string" && input.theme ? input.theme : DEFAULT_SETTINGS.theme,
    motionSpeed: typeof input.motionSpeed === "number" && Number.isFinite(input.motionSpeed)
      ? adjustMotionSpeed(input.motionSpeed, 0)
      : MOTION_BASE_SPEED,
    workingMotion: input.motionVersion === 2 && (input.workingMotion === "darken" || input.workingMotion === "lighten")
      ? input.workingMotion
      : "rainbow",
    motionWidth: typeof input.motionWidth === "number" && Number.isFinite(input.motionWidth)
      ? adjustMotionScale(input.motionWidth, 0)
      : 1,
    motionIntensity: typeof input.motionIntensity === "number" && Number.isFinite(input.motionIntensity)
      ? adjustMotionScale(input.motionIntensity, 0)
      : 1,
    motionVersion: 2
  };
}

export function adjustMotionSpeed(speed: number, ticks: number): number {
  const step = MOTION_BASE_SPEED * 0.1;
  const units = Math.max(2, Math.min(20, Math.round(speed / step) + ticks));
  return Math.round(units * step * 1000) / 1000;
}

export function adjustMotionScale(value: number, ticks: number): number {
  return Math.max(0.5, Math.min(2, Math.round((value + ticks * 0.1) * 10) / 10));
}

function normalizePin(value: unknown): Pin | null {
  if (!value || typeof value !== "object") return null;
  const pin = value as Partial<Pin>;
  if (typeof pin.blockId !== "string" || !pin.blockId.trim()) return null;
  return {
    blockId: pin.blockId,
    label: typeof pin.label === "string" && pin.label.trim() ? pin.label.trim() : pin.blockId
  };
}

export function slotForCoordinates(column: number, row: number): number | null {
  return column >= 0 && column < 3 && row >= 0 && row < 2 ? row * 3 + column : null;
}

export function wrappedIndex(index: number, ticks: number, length: number): number {
  if (length <= 0) return 0;
  return ((index + ticks) % length + length) % length;
}

export class RecentBlockHistory {
  private focusedBlockId: string | null | undefined;
  private blockIds: string[] = [];

  observe(snapshot: RexSnapshot | null): void {
    if (!snapshot) return;
    const focused = snapshot.focused_block_id ?? null;
    const liveBlockIds = new Set(snapshot.blocks.map((block) => block.block_id));
    this.blockIds = this.blockIds.filter((blockId) => liveBlockIds.has(blockId));
    if (this.focusedBlockId === undefined) {
      this.focusedBlockId = focused;
      return;
    }
    if (focused !== this.focusedBlockId) {
      const previous = this.focusedBlockId;
      this.blockIds = [...(previous && liveBlockIds.has(previous) ? [previous] : []), ...this.blockIds]
        .filter((blockId, index, blockIds) => blockId !== focused && blockIds.indexOf(blockId) === index)
        .slice(0, 12);
      this.focusedBlockId = focused;
    }
  }

  blocks(snapshot: RexSnapshot | null): BlockSnapshot[] {
    return this.blockIds.flatMap((blockId) => snapshot?.blocks.find((block) => block.block_id === blockId) ?? []);
  }
}

/** The Live page sits before Page 1 and fills its keys with whatever is happening now. */
export const LIVE_PAGE = -1;

export function navigatePages(settings: DeckSettings, ticks: number): void {
  const direction = Math.sign(ticks);
  for (let step = 0; step < Math.abs(ticks); step++) {
    if (direction < 0) {
      settings.pageIndex = Math.max(LIVE_PAGE, settings.pageIndex - 1);
      continue;
    }
    if (settings.pageIndex >= lastUsedPageIndex(settings) + 1) return;
    if (settings.pageIndex === settings.pages.length - 1) {
      settings.pages.push({ name: `Page ${settings.pages.length + 1}`, pins: Array(6).fill(null) });
    }
    settings.pageIndex++;
  }
}

export function visiblePageCount(settings: DeckSettings): number {
  return Math.max(settings.pageIndex + 1, lastUsedPageIndex(settings) + 2);
}

function lastUsedPageIndex(settings: DeckSettings): number {
  for (let index = settings.pages.length - 1; index >= 0; index--) {
    if (settings.pages[index].pins.some(Boolean)) return index;
  }
  return -1;
}

/** What one thread key shows: a pin and the block it resolves to, or on the Live page just a block. */
export type SlotView = { pin: Pin | null; block?: BlockSnapshot };

export function pageSlots(settings: DeckSettings, snapshot: RexSnapshot | null, recent: BlockSnapshot[]): SlotView[] {
  if (settings.pageIndex === LIVE_PAGE) {
    const blocks = liveBlocks(snapshot, recent);
    return Array.from({ length: 6 }, (_, slot) => ({ pin: null, ...(blocks[slot] ? { block: blocks[slot] } : {}) }));
  }
  return settings.pages[settings.pageIndex].pins.map((pin) => {
    const block = resolvePin(pin, snapshot);
    return { pin, ...(block ? { block } : {}) };
  });
}

/**
 * The six agents most worth a key right now: blocked, failed, finished, working, then idle ones
 * you used recently. Terminals that report no status (plain shells) never show.
 */
export function liveBlocks(snapshot: RexSnapshot | null, recent: BlockSnapshot[]): BlockSnapshot[] {
  const blocks = snapshot?.blocks ?? [];
  const busy = blocks
    .filter((block) => liveOrder[block.status] !== undefined)
    .sort((left, right) => (liveOrder[left.status] ?? 0) - (liveOrder[right.status] ?? 0));
  const focused = blocks.find((block) => block.focused);
  const idle = [focused, ...recent].filter((block): block is BlockSnapshot => block?.status === "idle");
  return [...busy, ...idle].filter((block, index, list) => list.indexOf(block) === index).slice(0, 6);
}

const liveOrder: Partial<Record<AgentStatus, number>> = { blocked: 0, error: 1, done: 2, working: 3 };

const statusRank: Record<AgentStatus, number> = { blocked: 5, error: 4, working: 3, done: 2, idle: 1, unknown: 0 };
const attentionStatuses: Partial<Record<AgentStatus, true>> = { blocked: true, error: true, done: true };

/** Finished records the user has already looked at: block ID → the `since` of the done record seen. */
export type SeenRecords = Record<string, string>;

/**
 * Rex keeps a "done" record until you type in its pane. The deck counts a finished pane as seen once it is the
 * selected pane while Rex is in view (`inView`: Rex is the front app), and shows it as idle from then on. A pane
 * that finishes while selected in a Rex you aren't looking at stays finished. `waiting` reports such a pane, so
 * the caller knows to watch for Rex coming into view. Opening a pane from the deck, or selecting it in any Rex,
 * counts as seeing it too (`markOpened`).
 */
export function applySeen(snapshot: RexSnapshot, seen: SeenRecords, inView: boolean): { changed: boolean; waiting: boolean } {
  let changed = false;
  let waiting = false;
  const live = new Set(snapshot.blocks.map((block) => block.block_id));
  for (const blockId of Object.keys(seen)) {
    if (live.has(blockId)) continue;
    delete seen[blockId];
    changed = true;
  }
  for (const block of snapshot.blocks) {
    if (block.status !== "done" || !block.since) continue;
    if (block.focused && seen[block.block_id] !== block.since) {
      if (inView) {
        seen[block.block_id] = block.since;
        changed = true;
      } else {
        waiting = true;
      }
    }
    if (seen[block.block_id] === block.since) block.status = "idle";
  }
  return { changed, waiting };
}

/**
 * A pane you opened from the deck (its key, the Inbox, the recent panes, another deck's link) or selected in a Rex
 * (on any Mac: the session's selection moved to it) counts as seen if it had finished: you chose to look at it. Rex
 * can't tell the deck which Mac's Rex is in front, so the front-app check alone missed panes looked at on another
 * Mac. Returns whether it changed.
 */
export function markOpened(block: BlockSnapshot | undefined, seen: SeenRecords): boolean {
  if (block?.status !== "done" || !block.since || seen[block.block_id] === block.since) return false;
  seen[block.block_id] = block.since;
  return true;
}

/** Blocks that wait on the user: blocked first, then failed, then finished and not yet looked at (see applySeen). */
export function attentionBlocks(snapshot: RexSnapshot | null): BlockSnapshot[] {
  return (snapshot?.blocks ?? [])
    .filter((block) => attentionStatuses[block.status])
    .sort((left, right) => statusRank[right.status] - statusRank[left.status]);
}

export function blockedLabel(block: BlockSnapshot): string {
  if (block.status === "error") return "FAILED";
  if (block.status === "done") return "FINISHED";
  switch (block.kind) {
    case "permission": return "NEEDS APPROVAL";
    case "question": return "NEEDS AN ANSWER";
    case "auth": return "NEEDS SIGN-IN";
    default: return "NEEDS YOU";
  }
}

export function resolvePinRequest(value: unknown, snapshot: RexSnapshot | null): BlockSnapshot | undefined {
  if (!value || typeof value !== "object" || !snapshot) return undefined;
  const request = value as Partial<PinRequest>;
  if (typeof request.blockId !== "string" || !request.blockId || typeof request.requestedAt !== "string") return undefined;
  return snapshot.blocks.find((block) => block.block_id === request.blockId);
}

export function commandIntent(slot: number, stopArmed: boolean): CommandIntent {
  if (slot === 3) return { kind: "zoom" };
  if (slot === 5) return { kind: stopArmed ? "stop" : "arm-stop" };
  const prompts = [
    "Continue with your best judgment.",
    "Report what is complete, what is next, and what is blocked.",
    "Run the relevant verification and report the result."
  ];
  return prompts[slot] ? { kind: "prompt", text: prompts[slot] } : { kind: "unavailable" };
}

// Coding agents treat Escape as "interrupt" and Ctrl+C as "clear input" or "quit" (twice).
const escapeInterruptApps: Record<string, true> = Object.fromEntries([
  "amp", "claude", "claude-code", "cline", "codex", "copilot", "cursor", "cursor-agent", "droid",
  "gemini", "goose", "grok", "kilo", "omp", "opencode", "pi", "qwen"
].map((app) => [app, true]));

export function interruptKey(block: BlockSnapshot | undefined): "escape" | "ctrl+c" {
  return block?.app && escapeInterruptApps[block.app.toLowerCase()] ? "escape" : "ctrl+c";
}

export function blockIdentity(block: BlockSnapshot | undefined, snapshot: RexSnapshot | null, fallback: string): BlockIdentity {
  if (!block) return { primary: fallback };
  const window = snapshot?.windows.find((item) => item.window_id === block.window_id);
  const session = snapshot?.sessions.find((item) => item.session_id === block.session_id);
  const windowLabel = cleanLabel(window?.label);
  const repo = block.cwd?.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
  // You name a tab group (a Rex window) for the work in it, so that names its panes; without one, a pane's own
  // label, its title, then its folder.
  const primary = firstDistinct(windowLabel, block.label, block.title, repo, fallback) || fallback;
  // Which pane in the group it is: its label, else its title.
  const pane = [block.label, cleanLabel(block.title)].find((value) => value && value !== primary);
  const sessionLabel = (snapshot?.sessions.length ?? 0) > 1 ? cleanLabel(session?.label) : undefined;
  const parts = [sessionLabel, pane].filter((value, index, values) => value && value !== primary && values.indexOf(value) === index);
  return { primary, ...(parts.length ? { context: parts.join(" › ") } : {}) };
}

export function resolvePin(pin: Pin | null, snapshot: RexSnapshot | null): BlockSnapshot | undefined {
  if (!pin || !snapshot) return undefined;
  const exact = snapshot.blocks.find((block) => block.block_id === pin.blockId);
  if (exact) return exact;
  // Rex keeps block IDs across restarts; a label match recovers a pin whose terminal was recreated.
  const byLabel = snapshot.blocks.filter((block) => blockIdentity(block, snapshot, block.block_id).primary === pin.label);
  return byLabel.length === 1 ? byLabel[0] : undefined;
}

export function statusFromRecords(records: RawStatusRecord[] | undefined): Pick<BlockSnapshot, "status" | "app" | "kind" | "message" | "since"> {
  if (!records?.length) return { status: "unknown" };
  let chosen: RawStatusRecord | undefined;
  let chosenStatus: AgentStatus = "unknown";
  for (const record of records) {
    const status = knownState(record.state);
    if (!chosen || statusRank[status] > statusRank[chosenStatus]) {
      chosen = record;
      chosenStatus = status;
    }
  }
  const app = chosen?.effective_app || records.find((record) => !record.id)?.effective_app || undefined;
  const kind = chosenStatus === "blocked" && (chosen?.kind === "permission" || chosen?.kind === "question" || chosen?.kind === "auth")
    ? chosen.kind
    : undefined;
  return {
    status: chosenStatus,
    ...(app ? { app } : {}),
    ...(kind ? { kind } : {}),
    ...(chosen?.msg ? { message: chosen.msg } : {}),
    ...(chosen?.updated_at ? { since: chosen.updated_at } : {})
  };
}

function knownState(state: string): AgentStatus {
  // The protocol says to read a state this deck doesn't know as idle.
  return state === "working" || state === "blocked" || state === "done" || state === "error" ? state : "idle";
}

// Agents prefix their titles with a spinner or a program glyph, such as "π ⠇ " or "✳ ".
const titleDecoration = /^(?:[\u2800-\u28ff✳✻✽✶✢✦·•*>›»|π]|\s)+/u;
// The deck's monospace font has no emoji, so "🎛️rex-deck" shows as "rex-deck".
const pictographs = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u200d\ufe0f\u20e3]/gu;

function plainLabel(value: string | undefined): string | undefined {
  return cleanLabel(value?.replace(pictographs, "").replace(/\s+/g, " "));
}

export function cleanTitle(title: string | undefined): string | undefined {
  return plainLabel(title?.replace(titleDecoration, ""));
}

const defaultBlockLabels: Record<string, true> = { shell: true, terminal: true };
const defaultWindowLabel = /^Window [0-9a-f]{8}$/;

export function snapshotFromSessions(sessions: Iterable<RawSession>, currentSessionId: string | undefined): RexSnapshot {
  const snapshot: RexSnapshot = { sessions: [], windows: [], blocks: [] };
  for (const session of sessions) {
    snapshot.sessions.push({ session_id: session.session_id, ...labelField(session.view?.label ?? session.label) });
    const view = session.view;
    if (!view) continue;
    const current = session.session_id === currentSessionId;
    const activeWindow = view.windows?.find((window) => window.window_id === view.active_window_id);
    if (current && activeWindow?.focused_block_id) snapshot.focused_block_id = activeWindow.focused_block_id;
    (view.windows ?? []).forEach((window, index) => {
      const windowLabel = window.label && !defaultWindowLabel.test(window.label) ? window.label : undefined;
      snapshot.windows.push({ window_id: window.window_id, session_id: session.session_id, number: index + 1, ...labelField(windowLabel) });
      for (const layer of window.layers ?? []) {
        for (const block of layer.blocks ?? []) {
          if (block.creator_name !== TERMINAL_CREATOR) continue;
          const state = session.blocks[block.block_id] ?? {};
          const label = block.label && !defaultBlockLabels[block.label.toLowerCase()] ? block.label : undefined;
          const title = cleanTitle(state.title);
          const cwd = pathFromFileUrl(state.pwd);
          snapshot.blocks.push({
            block_id: block.block_id,
            session_id: session.session_id,
            window_id: window.window_id,
            focused: current && view.active_window_id === window.window_id && window.focused_block_id === block.block_id,
            ...statusFromRecords(state.records),
            ...labelField(label),
            ...(title ? { title } : {}),
            ...(cwd ? { cwd } : {})
          });
        }
      }
    });
  }
  if (currentSessionId && snapshot.sessions.some((session) => session.session_id === currentSessionId)) {
    snapshot.current_session_id = currentSessionId;
  }
  return snapshot;
}

/** Identifies where a session's focus is, so the deck can tell which session the user is driving. */
export function focusSignature(view: RawView | null | undefined): string {
  if (!view) return "";
  const active = view.windows?.find((window) => window.window_id === view.active_window_id);
  return `${view.active_window_id ?? ""}|${active?.focused_block_id ?? ""}`;
}

/** The pane selected in a session: its active tab's focused pane, as every Rex app showing the session sets it. */
export function selectedBlock(view: RawView | null | undefined): string | undefined {
  if (!view) return undefined;
  return view.windows?.find((window) => window.window_id === view.active_window_id)?.focused_block_id;
}

export function pathFromFileUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (!value.startsWith("file:")) return value;
  try {
    return decodeURIComponent(new URL(value).pathname) || undefined;
  } catch {
    return undefined;
  }
}

function labelField(value: string | undefined): { label?: string } {
  const label = plainLabel(value);
  return label ? { label } : {};
}

function cleanLabel(value: string | undefined): string | undefined {
  return value?.trim() || undefined;
}

function firstDistinct(...values: Array<string | undefined>): string | undefined {
  return values.map(cleanLabel).find(Boolean);
}
