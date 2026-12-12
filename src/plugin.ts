import streamDeck, {
  action,
  type DialAction,
  type DialDownEvent,
  type DialRotateEvent,
  DeviceType,
  type DialUpEvent,
  type KeyAction,
  type KeyDownEvent,
  type KeyUpEvent,
  SingletonAction,
  type TouchTapEvent,
  type WillAppearEvent
} from "@elgato/streamdeck";
import { AttentionBoard, AttentionPublisher, type BoardItem, type Level, openItem } from "deck-attention";
// The SDK sends a property-inspector message only while its inspector shows; Pocket Deck's glances need the raw command.
import { connection } from "../node_modules/@elgato/streamdeck/dist/plugin/connection.js";
import { setTimeout as sleep } from "node:timers/promises";

// Bundled rather than read at runtime: files shipped in a Marketplace plugin are encrypted.
import logoSvg from "../me.alexcarvalho.rexdeck.sdPlugin/imgs/rex_logo.svg";
import {
  adjustMotionScale,
  adjustMotionSpeed,
  type AgentStatus,
  attentionBlocks,
  blockedLabel,
  type BlockSnapshot,
  blockIdentity,
  CommandState,
  commandIntent,
  type DeckSettings,
  interruptKey,
  LIVE_PAGE,
  MOTION_BASE_SPEED,
  navigatePages,
  normalizeSettings,
  pageSlots,
  type Pin,
  type PinPage,
  RecentBlockHistory,
  type ResolvedThemeSnapshot,
  resolvePin,
  type RexSnapshot,
  slotForCoordinates,
  type SlotView,
  visiblePageCount,
  type WorkingMotion,
  wrappedIndex
} from "./model.js";
import { RemoteControlOffError, RexBridge } from "./rex.js";
import { DEFAULT_THEME, themeNamed, themeNames } from "./themes.js";
import type { DialGlance, Glance } from "./glance.js";
import {
  currentBlock,
  dialSvg,
  type GlanceKind,
  keyGlance,
  keySvg,
  type KeyView,
  logoMarkup,
  MOTION_CYCLE_FRAMES,
  oledForeground,
  stripGlance,
  stripRegionSvg,
  type StripView
} from "./render.js";

const HOLD_MS = 650;
/** The bundled profile, named as in the manifest. */
const REX_DECK_PROFILE = "profiles/Rex Deck+";
const PLUGIN = "me.alexcarvalho.rexdeck";
/** Rex's own publisher (deck-attention's rex-attention.lua) names its items with this source. */
const REX_SOURCE = "com.superlogical.rex";
/** How long after a hold on dial 1 the deck should have left Rex Deck+; still here means there was nowhere to go. */
const PROFILE_SWITCH_GRACE_MS = 1500;
const LCD_TIMEOUT_BAR_MS = 2000;
const LCD_PANEL_TIMEOUT_MS = 5000;
const LCD_SETTINGS_TIMEOUT_MS = 15000;
const KEY_ANIMATION_MS = 128;
const DINO_ANIMATION_FRAMES = 26;
const DINO_ANIMATION_MS = 96;
let cachedLogoColor = "";
let cachedLogo = "";
const rex = new RexBridge({
  info: (message) => streamDeck.logger.info(message),
  error: (message) => streamDeck.logger.error(message)
});
let theme: ResolvedThemeSnapshot | null = themeNamed(DEFAULT_THEME) ?? null;
const transientKeyFeedback = new Set<string>();
const transientDialFeedback = new Set<string>();
const lastKeyImage = new Map<string, string>();
/** The glance last sent to Pocket Deck for each action, as JSON. */
const lastGlance = new Map<string, string>();
const motionVariants = [
  { id: "darken", name: "DARK" },
  { id: "lighten", name: "LIGHT" },
  { id: "rainbow", name: "RAINBOW" }
] satisfies Array<{ id: WorkingMotion; name: string }>;
const settingNames = [
  "WORKING SPEED", "WORKING MOTION", "WORKING WIDTH", "WORKING INTENSITY", "FOCUS FEEDBACK", "THEME", "RAISE REX"
] as const;
let pendingSettingsSave: DeckSettings | null = null;
let settingsSaveTask: Promise<void> | null = null;

type Listener = () => void;

function applyTheme(settings: DeckSettings): void {
  theme = themeNamed(settings.theme) ?? themeNamed(DEFAULT_THEME) ?? null;
}

function loadSettings(value: unknown): DeckSettings {
  const settings = normalizeSettings(value);
  applyTheme(settings);
  return settings;
}

class DeckStore {
  private loadPromise: Promise<DeckSettings> | null = null;
  private updatePromise = Promise.resolve();
  private readonly listeners = new Set<Listener>();

  constructor() {
    streamDeck.settings.onDidReceiveGlobalSettings<DeckSettings>((event) => {
      this.loadPromise = Promise.resolve(loadSettings(event.settings));
      for (const listener of this.listeners) listener();
    });
  }

  get(): Promise<DeckSettings> {
    this.loadPromise ??= streamDeck.settings.getGlobalSettings<DeckSettings>().then(loadSettings);
    return this.loadPromise;
  }

  async reload(): Promise<DeckSettings> {
    const previous = this.loadPromise;
    const request = streamDeck.settings.getGlobalSettings<DeckSettings>().then(loadSettings);
    this.loadPromise = request;
    try {
      return await request;
    } catch (error) {
      if (this.loadPromise === request) this.loadPromise = previous;
      throw error;
    }
  }

  update(change: (settings: DeckSettings) => void): Promise<void> {
    const update = this.updatePromise.then(async () => {
      const settings = structuredClone(await this.get());
      change(settings);
      applyTheme(settings);
      this.loadPromise = Promise.resolve(settings);
      await streamDeck.settings.setGlobalSettings(settings);
      for (const listener of this.listeners) listener();
    });
    this.updatePromise = update.catch(() => undefined);
    return update;
  }

  subscribe(listener: Listener): void {
    this.listeners.add(listener);
  }
}

class PinChooserState {
  block: BlockSnapshot | null = null;
  private readonly listeners = new Set<Listener>();

  enter(block: BlockSnapshot): void {
    command.cancel();
    this.block = block;
    this.emit();
  }

  cancel(): void {
    if (!this.block) return;
    this.block = null;
    this.emit();
  }

  subscribe(listener: Listener): void {
    this.listeners.add(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

class InboxState {
  active = false;
  blockId: string | null = null;
  expiresAt = 0;
  private timer: NodeJS.Timeout | undefined;
  private readonly listeners = new Set<Listener>();

  open(blockId: string | null): void {
    clearTimeout(this.timer);
    this.active = true;
    this.blockId = blockId;
    this.expiresAt = Date.now() + LCD_PANEL_TIMEOUT_MS;
    this.emit();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.cancel();
    }, LCD_PANEL_TIMEOUT_MS);
  }

  cancel(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.expiresAt = 0;
    if (!this.active) return;
    this.active = false;
    this.blockId = null;
    this.emit();
  }

  subscribe(listener: Listener): void {
    this.listeners.add(listener);
  }

  /** Redraws whoever shows the Inbox, when items from other decks change. */
  refresh(): void {
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

// ---- deck-attention: Rex's panes are this deck's own Inbox; other sources' items follow them.

const STREAM_DECK_LINKS = "streamdeck://plugins/message";
/** Pocket Deck sets its own deep-link prefix when it runs this plugin. */
const POCKET_LINKS = process.env.POCKET_DECK_LINKS;
/** Deep links start here. */
const LINKS = POCKET_LINKS || STREAM_DECK_LINKS;
/** Pocket Deck sets 0 when it runs this copy alongside Stream Deck's, which publishes. */
const PUBLISH = process.env.POCKET_DECK_PUBLISH !== "0";

/**
 * Rex Deck publishes no items of its own: Rex does. It offers to open Rex's panes, through its deep link.
 * It does so only while a Stream Deck+ is connected: otherwise Pocket Deck runs its own copy, which owns the source file.
 */
let attentionHandler: AttentionPublisher | undefined;

function followStreamDeckPlus(): void {
  const connected = PUBLISH && streamDeck.devices.find((item) => item.type === DeviceType.StreamDeckPlus && item.isConnected) !== undefined;
  if (connected && !attentionHandler) {
    attentionHandler = new AttentionPublisher(PLUGIN, "Rex Deck", {
      handles: { [REX_SOURCE]: `${LINKS}/${PLUGIN}/attention/open?ref={ref}&streamdeck=hidden` }
    });
    streamDeck.logger.info("deck-attention: offering Rex's panes while a Stream Deck+ is connected");
  } else if (!connected && attentionHandler) {
    // A closed publisher can't reopen; the next connect makes a new one.
    attentionHandler.close();
    attentionHandler = undefined;
    streamDeck.logger.info("deck-attention: no Stream Deck+ connected, left the bus to Pocket Deck");
  }
}

/** Under Pocket Deck, another deck's Stream Deck link opens that deck's Pocket Deck copy instead. */
function openBoardItem(item: BoardItem): Promise<void> {
  const prefix = `${STREAM_DECK_LINKS}/`;
  if (!POCKET_LINKS || !item.openUrl?.startsWith(prefix)) return openItem(item);
  return openItem({ ...item, openUrl: `${POCKET_LINKS}/${item.openUrl.slice(prefix.length)}` });
}

const board = new AttentionBoard({ exclude: [PLUGIN, REX_SOURCE] });

type InboxEntry = { kind: "block"; id: string; block: BlockSnapshot } | { kind: "remote"; id: string; item: BoardItem };

const LEVEL_STATUS: Record<Level, AgentStatus> = { "needs-you": "blocked", failed: "error", done: "done", info: "idle" };
const LEVEL_WORDS: Record<Level, string> = { "needs-you": "NEEDS YOU", failed: "FAILED", done: "DONE", info: "INFO" };

function inboxEntries(): InboxEntry[] {
  return [
    ...attentionBlocks(rex.snapshot).map((block): InboxEntry => ({ kind: "block", id: block.block_id, block })),
    ...board.items.map((item): InboxEntry => ({ kind: "remote", id: `remote:${item.source}/${item.id}`, item }))
  ];
}

function selectedInboxEntry(): InboxEntry | undefined {
  return inboxEntries().find((entry) => entry.id === inbox.blockId);
}

class StripState {
  takeover: "page" | "recent" | null = null;
  recentBlockId: string | null = null;
  idleFrame = 0;
  dinoFrame: number | null = null;
  dinoRoars: Array<{ frame: number; count: number }> = [];
  expiresAt = 0;
  private dinoRun = 0;
  private timer: NodeJS.Timeout | undefined;
  private readonly listeners = new Map<number, () => Promise<void>>();

  show(takeover: "page"): void {
    this.cancelDino();
    clearTimeout(this.timer);
    this.takeover = takeover;
    this.recentBlockId = null;
    this.expiresAt = Date.now() + LCD_PANEL_TIMEOUT_MS;
    void this.emit();
    this.timer = setTimeout(() => {
      this.takeover = null;
      this.recentBlockId = null;
      this.expiresAt = 0;
      void this.emit();
    }, LCD_PANEL_TIMEOUT_MS);
  }

  showRecent(blockId: string): void {
    this.cancelDino();
    clearTimeout(this.timer);
    this.takeover = "recent";
    this.recentBlockId = blockId;
    this.expiresAt = Date.now() + LCD_PANEL_TIMEOUT_MS;
    void this.emit();
    this.timer = setTimeout(() => this.showIdle(), LCD_PANEL_TIMEOUT_MS);
  }

  showIdle(): void {
    this.cancelDino();
    clearTimeout(this.timer);
    this.timer = undefined;
    this.takeover = null;
    this.recentBlockId = null;
    this.expiresAt = 0;
    void this.emit();
  }

  async tickIdle(regions: readonly number[]): Promise<void> {
    await this.emit(regions);
    this.idleFrame = (this.idleFrame + 1) % 6;
  }

  refresh(regions: readonly number[]): Promise<void> {
    return this.emit(regions);
  }

  async playDino(): Promise<void> {
    if (this.dinoFrame !== null) return;
    const run = ++this.dinoRun;
    this.dinoRoars = [8, 11, 14, 17, 20].map((frame) => ({ frame, count: Math.floor(Math.random() * 4) }));
    try {
      for (let frame = 0; frame < DINO_ANIMATION_FRAMES && run === this.dinoRun; frame++) {
        this.dinoFrame = frame;
        await this.emit([0, 1, 2, 3]);
        await sleep(DINO_ANIMATION_MS);
      }
    } finally {
      if (run === this.dinoRun) {
        this.dinoFrame = null;
        this.dinoRoars = [];
      }
    }
    if (run !== this.dinoRun) return;
    await this.emit([0, 1, 2, 3]);
  }

  subscribe(region: number, listener: () => Promise<void>): void {
    this.listeners.set(region, listener);
  }

  private cancelDino(): void {
    if (this.dinoFrame === null) return;
    this.dinoRun++;
    this.dinoFrame = null;
    this.dinoRoars = [];
  }

  private async emit(regions?: readonly number[]): Promise<void> {
    const listeners = regions
      ? regions.flatMap((region) => this.listeners.get(region) ?? [])
      : Array.from(this.listeners.values());
    await Promise.all(listeners.map((listener) => listener()));
  }
}

class SettingsMenuState {
  active = false;
  editing = false;
  index = 0;
  draft: DeckSettings | null = null;
  expiresAt = 0;
  private timer: NodeJS.Timeout | undefined;
  private readonly listeners = new Set<Listener>();

  enter(): void {
    this.active = true;
    this.editing = false;
    this.draft = null;
    this.resetTimeout();
    this.emit();
  }

  move(ticks: number): void {
    this.index = Math.max(0, Math.min(settingNames.length - 1, this.index + ticks));
    this.resetTimeout();
    this.emit();
  }

  begin(settings: DeckSettings): void {
    this.editing = true;
    this.draft ??= structuredClone(settings);
    this.resetTimeout();
    this.emit();
  }

  change(ticks: number): DeckSettings | null {
    if (!this.draft) return null;
    adjustSetting(this.draft, this.index, ticks);
    applyTheme(this.draft);
    this.resetTimeout();
    this.emit();
    return structuredClone(this.draft);
  }

  done(): void {
    this.editing = false;
    this.resetTimeout();
    this.emit();
  }

  exit(): void {
    if (!this.active) return;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.expiresAt = 0;
    this.active = false;
    this.editing = false;
    this.draft = null;
    this.emit();
  }

  subscribe(listener: Listener): void {
    this.listeners.add(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private resetTimeout(): void {
    clearTimeout(this.timer);
    this.expiresAt = Date.now() + LCD_SETTINGS_TIMEOUT_MS;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.exit();
    }, LCD_SETTINGS_TIMEOUT_MS);
  }
}

const deck = new DeckStore();
const command = new CommandState();
const pinChooser = new PinChooserState();
const inbox = new InboxState();
const strip = new StripState();
const settingsMenu = new SettingsMenuState();
const recent = new RecentBlockHistory();

const BLINK_MS = 700;

/** Blocked agents blink on their keys until you look at them. */
class BlinkState {
  on = false;
  private timer: NodeJS.Timeout | undefined;
  private readonly listeners = new Set<Listener>();

  update(snapshot: RexSnapshot | null): void {
    const wanted = snapshot?.blocks.some((block) => block.status === "blocked" && !block.focused) ?? false;
    if (wanted && !this.timer) {
      this.timer = setInterval(() => {
        this.on = !this.on;
        this.emit();
      }, BLINK_MS);
    } else if (!wanted && this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
      this.on = false;
      this.emit();
    }
  }

  subscribe(listener: Listener): void {
    this.listeners.add(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

const blink = new BlinkState();

function slotView(settings: DeckSettings, slot: number): SlotView {
  return pageSlots(settings, rex.snapshot, recent.blocks(rex.snapshot))[slot];
}

/** The page pins go on: the current page, or Page 1 while the Live page shows. */
function pinnedPage(settings: DeckSettings): PinPage {
  return settings.pages[Math.max(0, settings.pageIndex)];
}

function pageName(settings: DeckSettings): string {
  return settings.pageIndex === LIVE_PAGE ? "Live" : settings.pages[settings.pageIndex].name;
}

/** What a thread key shows for a pin and the block it resolves to. */
function threadKey(slot: number, pin: Pin | null, block: BlockSnapshot | undefined) {
  const identity = blockIdentity(block, rex.snapshot, pin?.label ?? block?.block_id ?? "");
  return {
    label: identity.primary,
    slot,
    status: block?.status ?? (pin ? "offline" as const : undefined),
    app: block?.app,
    note: block?.message ?? identity.context,
    selected: Boolean(block?.focused),
    empty: !pin && !block
  };
}

let startupLogged = false;
rex.subscribe(() => {
  recent.observe(rex.snapshot);
  if (strip.recentBlockId && !recent.blocks(rex.snapshot).some((block) => block.block_id === strip.recentBlockId)) strip.showIdle();
  blink.update(rex.snapshot);
  void logStartupState();
});
deck.subscribe(() => void logStartupState());
rex.subscribePinRequests((block) => {
  closeSettings();
  inbox.cancel();
  strip.showIdle();
  pinChooser.enter(block);
  // The Live page fills itself, so pins go on Page 1.
  void deck.update((settings) => {
    if (settings.pageIndex === LIVE_PAGE) settings.pageIndex = 0;
  });
});

@action({ UUID: "me.alexcarvalho.rexdeck.pin" })
class PinnedThreadAction extends SingletonAction {
  private readonly downKeys = new Set<string>();
  private readonly holdTimers = new Map<string, NodeJS.Timeout>();
  private readonly holdTasks = new Map<string, Promise<void>>();
  private animationFrame = 0;
  private animationAt = performance.now();
  private keyAnimationBusy = false;

  constructor() {
    super();
    rex.subscribe(() => void this.renderAll());
    blink.subscribe(() => void this.renderAll());
    deck.subscribe(() => void this.renderAll());
    command.subscribe(() => void this.renderAll());
    pinChooser.subscribe(() => void this.renderAll());
    void this.runStripLoop();
    setTimeout(() => setInterval(() => void this.renderWorkingKeys(), KEY_ANIMATION_MS), KEY_ANIMATION_MS / 2);
  }

  override onWillAppear(event: WillAppearEvent): Promise<void> | void {
    lastKeyImage.delete(event.action.id);
    if (event.action.isKey()) return this.render(event.action);
  }

  override onKeyDown(event: KeyDownEvent): void {
    this.downKeys.add(event.action.id);
    if (settingsMenu.active) closeSettings();
    strip.showIdle();
    if (pinChooser.block || command.active) return;
    const slot = keySlot(event.action);
    if (slot === null) return;
    this.holdTimers.set(event.action.id, setTimeout(() => {
      this.holdTimers.delete(event.action.id);
      this.holdTasks.set(event.action.id, this.commitHold(slot, event.action));
    }, HOLD_MS));
  }

  override async onKeyUp(event: KeyUpEvent): Promise<void> {
    const holdTimer = this.holdTimers.get(event.action.id);
    clearTimeout(holdTimer);
    this.holdTimers.delete(event.action.id);
    this.downKeys.delete(event.action.id);
    const holdTask = this.holdTasks.get(event.action.id);
    if (holdTask) {
      try {
        await holdTask;
      } finally {
        this.holdTasks.delete(event.action.id);
        transientKeyFeedback.delete(event.action.id);
        await this.render(event.action);
      }
      return;
    }
    const slot = keySlot(event.action);
    if (slot === null) return;

    try {
      if (pinChooser.block) {
        if (await this.pinSelected(slot)) await this.render(event.action);
        else await showKeyError(event.action, "SLOT BUSY", "UNPIN FIRST", slot, () => this.render(event.action));
      } else if (command.active) {
        const feedback = await this.runCommand(slot, event.action);
        if (feedback) {
          await showKeySuccess(event.action, feedback, async () => {
            command.cancel();
            await this.render(event.action);
          });
        }
      } else {
        const settings = await deck.get();
        const { pin, block } = slotView(settings, slot);
        if (!pin && settings.pageIndex !== LIVE_PAGE) {
          const change = await this.togglePin(slot);
          if (change) await this.render(event.action);
          else await showKeyError(event.action, "NO THREAD", "FOCUS REX", slot, () => this.render(event.action));
          return;
        }
        if (!block) {
          if (pin) await showKeyError(event.action, "OFFLINE", "THREAD LOST", slot, () => this.render(event.action));
          return;
        }
        await rex.focusBlock(block.block_id, settings.raiseApp);
        if (settings.focusFeedback) await showKeySuccess(event.action, "FOCUSED", () => this.render(event.action));
        else await this.render(event.action);
      }
    } catch (error) {
      streamDeck.logger.error(`Pinned thread action failed: ${String(error)}`);
      if (command.active) {
        await showKeyError(event.action, "FAILED", "NOT SENT", slot, () => this.render(event.action));
        return;
      }
      if (error instanceof RemoteControlOffError) {
        await showKeyError(event.action, "REMOTE CONTROL OFF", "REX SETTINGS", slot, () => this.render(event.action));
        return;
      }
      await showKeyError(event.action, "FAILED", "TRY AGAIN", slot, () => this.render(event.action));
    }
  }

  private async pinSelected(slot: number): Promise<boolean> {
    const block = pinChooser.block;
    const settings = await deck.get();
    if (!block || pinnedPage(settings).pins[slot]) return false;
    await deck.update((settings) => {
      pinnedPage(settings).pins[slot] = {
        blockId: block.block_id,
        label: blockIdentity(block, rex.snapshot, block.block_id).primary
      };
    });
    pinChooser.cancel();
    return true;
  }

  private async togglePin(slot: number): Promise<"pinned" | "unpinned" | null> {
    const focused = rex.snapshot?.blocks.find((block) => block.block_id === rex.snapshot?.focused_block_id);
    const settings = await deck.get();
    if (settings.pageIndex === LIVE_PAGE) return null;
    const change = settings.pages[settings.pageIndex].pins[slot] ? "unpinned" : "pinned";
    if (change === "pinned" && !focused) return null;
    await deck.update((settings) => {
      const pins = settings.pages[settings.pageIndex].pins;
      if (pins[slot]) {
        pins[slot] = null;
      } else if (focused) {
        pins[slot] = {
          blockId: focused.block_id,
          label: blockIdentity(focused, rex.snapshot, focused.block_id).primary
        };
      }
    });
    return change;
  }

  private async commitHold(slot: number, action: KeyAction): Promise<void> {
    transientKeyFeedback.add(action.id);
    try {
      const settings = await deck.get();
      if (settings.pageIndex === LIVE_PAGE || !settings.pages[settings.pageIndex].pins[slot]) return;
      await deck.update((settings) => {
        settings.pages[settings.pageIndex].pins[slot] = null;
      });
      await renderKey(action, { label: "THREAD UNPINNED", feedback: "success" });
      await sleep(500);
    } catch (error) {
      streamDeck.logger.error(`Pinned thread hold failed: ${String(error)}`);
      await action.showAlert();
      await renderKey(action, { label: "FAILED", detail: "LET GO", slot, danger: true });
    }
  }

  private async runCommand(slot: number, action: KeyAction): Promise<"PROMPT SENT" | "ZOOMED" | "INTERRUPTED" | null> {
    const blockId = command.targetBlockId;
    if (!blockId) {
      await showKeyError(action, "NO TARGET", "FOCUS THREAD", slot, () => this.render(action));
      return null;
    }
    const intent = commandIntent(slot, command.stopArmed);
    switch (intent.kind) {
      case "zoom":
        await rex.toggleZoom(blockId);
        return "ZOOMED";
      case "arm-stop":
        command.armStop();
        return null;
      case "stop":
        await rex.interrupt(blockId);
        return "INTERRUPTED";
      case "prompt":
        await rex.prompt(blockId, intent.text);
        return "PROMPT SENT";
      case "unavailable":
        return null;
    }
  }

  private async render(action: KeyAction): Promise<void> {
    if (transientKeyFeedback.has(action.id)) return;
    const slot = keySlot(action);
    if (slot === null) return;
    const settings = await deck.get();
    if (transientKeyFeedback.has(action.id)) return;
    if (pinChooser.block) {
      const occupied = pinnedPage(settings).pins[slot];
      return renderKey(action, {
        label: occupied ? "OCCUPIED" : "PIN HERE",
        context: `SLOT ${slot + 1}`,
        detail: occupied ? "UNPIN FIRST" : "PRESS PLACE",
        slot,
        danger: Boolean(occupied)
      });
    }
    if (command.active) {
      if (slot === 4) return renderKey(action, { label: "", blank: true });
      const labels = ["CONTINUE", "STATUS", "VERIFY", "ZOOM", "", "STOP"];
      const target = rex.snapshot?.blocks.find((block) => block.block_id === command.targetBlockId);
      const details = ["PROMPT", "PROMPT", "PROMPT", "REX", "", interruptKey(target) === "escape" ? "ESC" : "CTRL+C"];
      const armed = slot === 5 && command.stopArmed;
      return renderKey(action, {
        label: armed ? "STOP AGAIN" : labels[slot],
        context: armed ? "PRESS AGAIN" : details[slot],
        slot,
        danger: armed
      });
    }
    const { pin, block } = slotView(settings, slot);
    if (!pin && !block && settings.pageIndex === LIVE_PAGE) return renderKey(action, { label: "", blank: true });
    return renderKey(action, {
      ...threadKey(slot, pin, block),
      flash: blink.on && block?.status === "blocked" && !block.focused
    });
  }

  private async renderAll(): Promise<void> {
    await Promise.all(this.actions.toArray().flatMap((item) =>
      item.isKey() && !transientKeyFeedback.has(item.id) ? [this.render(item)] : []
    ));
  }

  private async renderWorkingKeys(): Promise<void> {
    if (this.keyAnimationBusy) return;
    if (command.active || pinChooser.block) {
      this.animationAt = performance.now();
      return;
    }
    this.keyAnimationBusy = true;
    try {
      const storedSettings = await deck.get();
      const settings = settingsMenu.draft ?? storedSettings;
      const now = performance.now();
      this.animationFrame = (this.animationFrame + (now - this.animationAt) / KEY_ANIMATION_MS * settings.motionSpeed / MOTION_BASE_SPEED) % MOTION_CYCLE_FRAMES;
      this.animationAt = now;
      await Promise.all(this.actions.toArray().flatMap((item) => {
        if (!item.isKey() || transientKeyFeedback.has(item.id) || this.downKeys.has(item.id)) return [];
        const slot = keySlot(item);
        const view = slot === null ? undefined : slotView(settings, slot);
        const block = view?.block;
        if (slot === null || block?.status !== "working") return [];
        return [renderKey(item, {
          ...threadKey(slot, view?.pin ?? null, block),
          workingFrame: this.animationFrame,
          workingMotion: settings.workingMotion,
          workingWidth: settings.motionWidth,
          workingIntensity: settings.motionIntensity
        })];
      }));
    } finally {
      this.keyAnimationBusy = false;
    }
  }

  private async runStripLoop(): Promise<void> {
    let interval = KEY_ANIMATION_MS;
    try {
      const speed = await this.renderStripFrame();
      interval = KEY_ANIMATION_MS * MOTION_BASE_SPEED / speed;
    } catch (error) {
      streamDeck.logger.error(`Strip animation failed: ${String(error)}`);
    }
    setTimeout(() => void this.runStripLoop(), interval);
  }

  private async renderStripFrame(): Promise<number> {
    if (activeTimeoutProgress() > 0) await strip.refresh([0, 1, 2, 3]);
    if (command.active || pinChooser.block || settingsMenu.active) return MOTION_BASE_SPEED;
    const settings = await deck.get();
    const focused = currentBlock(rex.snapshot?.blocks ?? [], rex.snapshot?.focused_block_id);
    const animateIdle = !inbox.active && strip.takeover === null && focused?.status === "working";
    if (!animateIdle) return MOTION_BASE_SPEED;
    await strip.tickIdle([0]);
    return settings.motionSpeed;
  }
}

@action({ UUID: "me.alexcarvalho.rexdeck.attention" })
class AttentionAction extends SingletonAction {
  private readonly downAt = new Map<string, number>();

  constructor() {
    super();
    rex.subscribe(() => void this.renderAll());
    blink.subscribe(() => void this.renderAll());
    inbox.subscribe(() => void this.renderAll());
  }

  override onWillAppear(event: WillAppearEvent): Promise<void> | void {
    lastKeyImage.delete(event.action.id);
    if (event.action.isKey()) return this.render(event.action);
  }

  override onKeyDown(event: KeyDownEvent): void {
    this.downAt.set(event.action.id, Date.now());
  }

  override async onKeyUp(event: KeyUpEvent): Promise<void> {
    const duration = Date.now() - (this.downAt.get(event.action.id) ?? Date.now());
    this.downAt.delete(event.action.id);
    if (duration >= HOLD_MS) return;
    if (settingsMenu.active) closeSettings();
    strip.showIdle();
    const queue = inboxEntries();
    command.cancel();
    pinChooser.cancel();
    if (!queue.length) {
      inbox.open(null);
      return;
    }
    const current = inbox.active ? queue.findIndex((entry) => entry.id === inbox.blockId) : -1;
    const entry = queue[current >= 0 ? wrappedIndex(current, 1, queue.length) : 0];
    inbox.open(entry.id);
    // Rex panes are focused as you go through them; another deck's items wait for dial 2.
    if (entry.kind === "remote") return;
    try {
      await rex.focusBlock(entry.id, (await deck.get()).raiseApp);
    } catch (error) {
      streamDeck.logger.error(`Attention action failed: ${String(error)}`);
      const [label, detail] = error instanceof RemoteControlOffError ? ["REMOTE CONTROL OFF", "REX SETTINGS"] : ["FAILED", "REX OFFLINE"];
      await showKeyError(event.action, label, detail, undefined, () => this.render(event.action));
    }
  }

  private render(action: KeyAction): Promise<void> {
    if (transientKeyFeedback.has(action.id)) return Promise.resolve();
    return renderKey(action, inboxKeyView("INBOX", true));
  }

  private async renderAll(): Promise<void> {
    await Promise.all(this.actions.toArray().flatMap((item) =>
      item.isKey() && !transientKeyFeedback.has(item.id) ? [this.render(item)] : []
    ));
  }
}

/**
 * The Inbox count with blocked, finished, and working tallies, as the Inbox and Open Rex Deck keys show it. Inside
 * the deck the Inbox also counts other decks' items; the Open key, on other profiles, counts only Rex's panes, so one
 * item never lights up two decks' keys there.
 */
function inboxKeyView(label: string, otherDecks: boolean): KeyView {
  const queue = attentionBlocks(rex.snapshot);
  const remote = otherDecks ? board.items : [];
  const blocks = rex.snapshot?.blocks ?? [];
  const count = (...statuses: AgentStatus[]) => blocks.filter((block) => statuses.includes(block.status)).length;
  const waiting: NonNullable<KeyView["waiting"]> = {};
  for (const status of [...queue.map((block) => block.status), ...remote.map((item) => LEVEL_STATUS[item.level])]) {
    if (status === "blocked" || status === "error" || status === "done") waiting[status] = (waiting[status] ?? 0) + 1;
  }
  return {
    label,
    count: queue.length + remote.length,
    status: queue[0]?.status ?? (remote[0] ? LEVEL_STATUS[remote[0].level] : undefined),
    tally: [
      { status: "blocked" as const, count: count("blocked", "error") },
      { status: "done" as const, count: count("done") },
      { status: "working" as const, count: count("working") }
    ],
    waiting,
    flash: blink.on && (queue.some((block) => block.status === "blocked" && !block.focused) || remote.some((item) => item.level === "needs-you"))
  };
}

/**
 * A key for the user's other profiles that opens Rex Deck+. Stream Deck only goes back from a profile the plugin
 * switched to, so entering through this key is what lets holding dial 1 return.
 */
@action({ UUID: "me.alexcarvalho.rexdeck.open" })
class OpenDeckAction extends SingletonAction {
  constructor() {
    super();
    rex.subscribe(() => void this.renderAll());
    blink.subscribe(() => void this.renderAll());
  }

  override onWillAppear(event: WillAppearEvent): Promise<void> | void {
    lastKeyImage.delete(event.action.id);
    if (event.action.isKey()) return this.render(event.action);
  }

  override async onKeyDown(event: KeyDownEvent): Promise<void> {
    if (event.action.device.type !== DeviceType.StreamDeckPlus) {
      await showKeyError(event.action, "NEEDS STREAM DECK+", "REX DECK+", undefined, () => this.render(event.action));
      return;
    }
    await streamDeck.profiles.switchToProfile(event.action.device.id, REX_DECK_PROFILE);
  }

  private render(action: KeyAction): Promise<void> {
    if (transientKeyFeedback.has(action.id)) return Promise.resolve();
    return renderKey(action, inboxKeyView("REX DECK", false));
  }

  private async renderAll(): Promise<void> {
    await Promise.all(this.actions.toArray().flatMap((item) =>
      item.isKey() && !transientKeyFeedback.has(item.id) ? [this.render(item)] : []
    ));
  }
}

@action({ UUID: "me.alexcarvalho.rexdeck.command" })
class CommandAction extends SingletonAction {
  constructor() {
    super();
    rex.subscribe(() => void this.renderAll());
    command.subscribe(() => void this.renderAll());
    pinChooser.subscribe(() => void this.renderAll());
    inbox.subscribe(() => void this.renderAll());
  }

  override onWillAppear(event: WillAppearEvent): Promise<void> | void {
    lastKeyImage.delete(event.action.id);
    if (event.action.isKey()) return this.render(event.action);
  }

  override onKeyDown(): void {
    strip.showIdle();
  }

  override async onKeyUp(event: KeyUpEvent): Promise<void> {
    strip.showIdle();
    if (settingsMenu.active) closeSettings();
    if (inbox.active) {
      inbox.cancel();
      return;
    }
    if (pinChooser.block) {
      pinChooser.cancel();
      return;
    }
    if (command.active) {
      command.cancel();
      return;
    }
    const block = currentBlock(rex.snapshot?.blocks ?? [], rex.snapshot?.focused_block_id);
    if (!block) return showKeyError(event.action, "NO TARGET", "FOCUS THREAD", undefined, () => this.render(event.action));
    if (block.status === "blocked") return showKeyError(event.action, "NEEDS INPUT", "USE INBOX", undefined, () => this.render(event.action));
    inbox.cancel();
    command.enter(block.block_id, blockIdentity(block, rex.snapshot, block.block_id).primary);
  }

  private render(action: KeyAction): Promise<void> {
    if (transientKeyFeedback.has(action.id)) return Promise.resolve();
    if (pinChooser.block) {
      const identity = blockIdentity(pinChooser.block, rex.snapshot, pinChooser.block.block_id);
      return renderKey(action, { label: "CANCEL", context: "PIN MODE", detail: identity.primary });
    }
    if (inbox.active) return renderKey(action, { label: "BACK", context: "INBOX", detail: "RETURN" });
    if (command.active) return renderKey(action, { label: "BACK" });
    return renderKey(action, { label: "PRESS START", context: "ACTIONS" });
  }

  private async renderAll(): Promise<void> {
    await Promise.all(this.actions.toArray().flatMap((item) =>
      item.isKey() && !transientKeyFeedback.has(item.id) ? [this.render(item)] : []
    ));
  }
}

@action({ UUID: "me.alexcarvalho.rexdeck.pages" })
class PagesDialAction extends SingletonAction {
  private readonly holdTimers = new Map<string, NodeJS.Timeout>();
  private readonly held = new Set<string>();

  constructor() {
    super();
    rex.subscribe(() => void this.renderAll());
    deck.subscribe(() => void this.renderAll());
    inbox.subscribe(() => void this.renderAll());
    command.subscribe(() => void this.renderAll());
    settingsMenu.subscribe(() => void this.renderAll());
    strip.subscribe(0, () => this.renderAll());
  }

  override onWillAppear(event: WillAppearEvent): Promise<void> | void {
    if (event.action.isDial()) return this.render(event.action);
  }

  override async onDialRotate(event: DialRotateEvent): Promise<void> {
    strip.showIdle();
    if (settingsMenu.active) return;
    if (inbox.active) {
      const queue = inboxEntries();
      if (!queue.length) return;
      const current = queue.findIndex((entry) => entry.id === inbox.blockId);
      const start = current >= 0 ? current : event.payload.ticks > 0 ? -1 : 0;
      inbox.open(queue[wrappedIndex(start, event.payload.ticks, queue.length)].id);
      return;
    }
    await deck.update((settings) => {
      navigatePages(settings, event.payload.ticks);
    });
    strip.show("page");
  }

  /** Press returns to page one; hold goes back to the profile Open Rex Deck was pressed on. */
  override onDialDown(event: DialDownEvent): void {
    const dial = event.action;
    // A hold that switched profiles never sees its dial-up: this action left the deck with the profile.
    this.held.delete(dial.id);
    this.holdTimers.set(dial.id, setTimeout(() => {
      this.holdTimers.delete(dial.id);
      this.held.add(dial.id);
      void this.leaveProfile(dial);
    }, HOLD_MS));
  }

  /**
   * Stream Deck can only go back from a profile the plugin switched to. Entered any other way, it logs
   * "Profile not found" and the deck stays, so the dial says how to enter instead.
   */
  private async leaveProfile(dial: DialAction): Promise<void> {
    await streamDeck.profiles.switchToProfile(dial.device.id);
    await sleep(PROFILE_SWITCH_GRACE_MS);
    if (!this.actions.toArray().some((item) => item.id === dial.id)) return;
    await showDialError(dial, "NO WAY BACK", "OPEN KEY", () => this.render(dial));
  }

  override async onDialUp(event: DialUpEvent): Promise<void> {
    clearTimeout(this.holdTimers.get(event.action.id));
    this.holdTimers.delete(event.action.id);
    if (this.held.delete(event.action.id)) return;
    strip.showIdle();
    if (settingsMenu.active || inbox.active) return;
    await deck.update((settings) => {
      settings.pageIndex = 0;
    });
    strip.show("page");
  }

  private async render(action: DialAction): Promise<void> {
    return renderStrip(action, 0);
  }

  private async renderAll(): Promise<void> {
    await Promise.all(this.actions.toArray().flatMap((item) =>
      item.isDial() && !transientDialFeedback.has(item.id) ? [this.render(item)] : []
    ));
  }
}

@action({ UUID: "me.alexcarvalho.rexdeck.attention-dial" })
class AttentionDialAction extends SingletonAction {
  constructor() {
    super();
    rex.subscribe(() => void this.renderAll());
    inbox.subscribe(() => void this.renderAll());
    command.subscribe(() => void this.renderAll());
    settingsMenu.subscribe(() => void this.renderAll());
    strip.subscribe(1, () => this.renderAll());
  }

  override onWillAppear(event: WillAppearEvent): Promise<void> | void {
    if (event.action.isDial()) return this.render(event.action);
  }

  override async onDialDown(event: DialDownEvent): Promise<void> {
    strip.showIdle();
    if (settingsMenu.active) return;
    const queue = inboxEntries();
    if (!queue.length) {
      inbox.open(null);
      return;
    }
    const entry = selectedInboxEntry() ?? queue[0];
    inbox.open(entry.id);
    if (entry.kind === "remote") {
      // Another deck's item: its owner opens it, switching the Stream Deck to its own profile.
      try {
        await openBoardItem(entry.item);
      } catch (error) {
        streamDeck.logger.error(`Couldn't open ${entry.item.sourceName} item: ${String(error)}`);
        await showDialError(event.action, "CAN'T OPEN", entry.item.sourceName.toUpperCase(), () => this.render(event.action));
      }
      return;
    }
    try {
      await rex.focusBlock(entry.id, (await deck.get()).raiseApp);
    } catch (error) {
      streamDeck.logger.error(`Attention dial failed: ${String(error)}`);
      const [title, value] = error instanceof RemoteControlOffError ? ["REMOTE CONTROL", "TURN ON"] : ["FAILED", "REX OFFLINE"];
      await showDialError(event.action, title, value, () => this.render(event.action));
    }
  }

  private render(action: DialAction): Promise<void> {
    return renderStrip(action, 1);
  }

  private async renderAll(): Promise<void> {
    await Promise.all(this.actions.toArray().flatMap((item) =>
      item.isDial() && !transientDialFeedback.has(item.id) ? [this.render(item)] : []
    ));
  }
}

@action({ UUID: "me.alexcarvalho.rexdeck.thread" })
class DisplayDialAction extends SingletonAction {
  constructor() {
    super();
    rex.subscribe(() => void this.renderAll());
    inbox.subscribe(() => void this.renderAll());
    command.subscribe(() => void this.renderAll());
    settingsMenu.subscribe(() => void this.renderAll());
    strip.subscribe(2, () => this.renderAll());
  }

  override onWillAppear(event: WillAppearEvent): Promise<void> | void {
    if (event.action.isDial()) return this.render(event.action);
  }

  override async onDialRotate(event: DialRotateEvent): Promise<void> {
    if (inbox.active || command.active || pinChooser.block || settingsMenu.active) return;
    const blocks = recent.blocks(rex.snapshot);
    if (!blocks.length) return;
    const current = blocks.findIndex((block) => block.block_id === strip.recentBlockId);
    const start = current >= 0 ? current : event.payload.ticks > 0 ? -1 : 0;
    strip.showRecent(blocks[wrappedIndex(start, event.payload.ticks, blocks.length)].block_id);
  }

  override async onDialDown(event: DialDownEvent): Promise<void> {
    if (inbox.active || command.active || pinChooser.block || settingsMenu.active) return;
    const block = recent.blocks(rex.snapshot).find((block) => block.block_id === strip.recentBlockId);
    if (!block) return;
    strip.showIdle();
    try {
      await rex.focusBlock(block.block_id, (await deck.get()).raiseApp);
    } catch (error) {
      streamDeck.logger.error(`Recent thread dial failed: ${String(error)}`);
      const [title, value] = error instanceof RemoteControlOffError ? ["REMOTE CONTROL", "TURN ON"] : ["FAILED", "REX OFFLINE"];
      await showDialError(event.action, title, value, () => this.render(event.action));
    }
  }

  private render(action: DialAction): Promise<void> {
    return renderStrip(action, 2);
  }

  private async renderAll(): Promise<void> {
    await Promise.all(this.actions.toArray().flatMap((item) =>
      item.isDial() && !transientDialFeedback.has(item.id) ? [this.render(item)] : []
    ));
  }
}

@action({ UUID: "me.alexcarvalho.rexdeck.answer" })
class AnswerDialAction extends SingletonAction {
  private readonly holdTimers = new Map<string, NodeJS.Timeout>();
  private readonly held = new Set<string>();

  constructor() {
    super();
    rex.subscribe(() => void this.renderAll());
    inbox.subscribe(() => void this.renderAll());
    command.subscribe(() => void this.renderAll());
    settingsMenu.subscribe(() => void this.renderAll());
    strip.subscribe(3, () => this.renderAll());
  }

  override onWillAppear(event: WillAppearEvent): Promise<void> | void {
    if (event.action.isDial()) return this.render(event.action);
  }

  override async onDialRotate(event: DialRotateEvent): Promise<void> {
    if (inbox.active || command.active || pinChooser.block) return;
    strip.showIdle();
    if (!settingsMenu.active) {
      settingsMenu.enter();
      return;
    }
    if (!settingsMenu.editing) {
      settingsMenu.move(event.payload.ticks);
      return;
    }
    const draft = settingsMenu.change(event.payload.ticks);
    if (draft) queueSettingsSave(draft);
  }

  override onTouchTap(event: TouchTapEvent): Promise<void> | void {
    if (
      event.payload.hold || event.payload.tapPos[0] < 100 || inbox.active || command.active
      || pinChooser.block || settingsMenu.active || strip.takeover
    ) return;
    return strip.playDino();
  }

  override onDialDown(event: DialDownEvent): void {
    if (inbox.active || command.active || pinChooser.block) return;
    strip.showIdle();
    this.holdTimers.set(event.action.id, setTimeout(() => {
      this.holdTimers.delete(event.action.id);
      this.held.add(event.action.id);
      this.handleHold();
    }, HOLD_MS));
  }

  override async onDialUp(event: DialUpEvent): Promise<void> {
    const timer = this.holdTimers.get(event.action.id);
    clearTimeout(timer);
    this.holdTimers.delete(event.action.id);
    if (this.held.delete(event.action.id) || inbox.active || command.active || pinChooser.block) return;
    if (!settingsMenu.active) {
      strip.showIdle();
      settingsMenu.enter();
    } else if (settingsMenu.editing) {
      settingsMenu.done();
    } else {
      settingsMenu.begin(await deck.get());
    }
  }

  private handleHold(): void {
    if (!settingsMenu.active) return;
    settingsMenu.exit();
  }

  private render(action: DialAction): Promise<void> {
    return renderStrip(action, 3);
  }

  private async renderAll(): Promise<void> {
    await Promise.all(this.actions.toArray().flatMap((item) =>
      item.isDial() && !transientDialFeedback.has(item.id) ? [this.render(item)] : []
    ));
  }
}

function selectedAttentionBlock(): BlockSnapshot | undefined {
  const entry = selectedInboxEntry();
  return entry?.kind === "block" ? entry.block : undefined;
}

async function renderStrip(action: DialAction, region: number): Promise<void> {
  if (transientDialFeedback.has(action.id)) return;
  const storedSettings = await deck.get();
  const settings = settingsMenu.draft ?? storedSettings;
  if (transientDialFeedback.has(action.id)) return;
  const snapshot = rex.snapshot;
  const baseline = { logo: themedLogo() };
  let view: StripView;
  if (settingsMenu.active) {
    view = {
      kind: "settings",
      editing: settingsMenu.editing,
      name: settingNames[settingsMenu.index],
      value: settingValue(settings, settingsMenu.index),
      position: `${settingsMenu.index + 1}/${settingNames.length}`
    };
  } else if (inbox.active) {
    const queue = inboxEntries();
    const entry = selectedInboxEntry() ?? queue[0];
    const position = entry ? `${queue.indexOf(entry) + 1} / ${queue.length}` : "";
    if (entry?.kind === "remote") {
      const { item } = entry;
      view = {
        kind: "attention",
        heading: `${item.sourceName.toUpperCase()} · ${LEVEL_WORDS[item.level]}`,
        status: LEVEL_STATUS[item.level],
        label: item.title,
        position,
        focused: false,
        // Only items some deck can open get the hint; the rest are just shown.
        action: item.openUrl ? "PRESS DIAL 2" : "",
        ...(item.detail ? { message: item.detail } : {})
      };
    } else {
      const block = entry?.block;
      view = block
        ? {
            kind: "attention",
            heading: blockedLabel(block),
            status: block.status,
            label: blockIdentity(block, snapshot, "THREAD").primary,
            position,
            focused: block.block_id === snapshot?.focused_block_id,
            ...(block.message ? { message: block.message } : {})
          }
        : { kind: "clear" };
    }
  } else if (command.active) {
    view = { kind: "command", label: command.targetLabel };
  } else if (strip.takeover === "page") {
    view = {
      kind: "page",
      name: pageName(settings),
      position: settings.pageIndex === LIVE_PAGE ? "LIVE" : `PINNED · ${settings.pageIndex + 1} / ${visiblePageCount(settings)}`,
      slots: pageSlots(settings, snapshot, recent.blocks(snapshot)).map(({ pin, block }) => block?.status ?? (pin ? "offline" : null)),
      ...baseline
    };
  } else if (strip.takeover === "recent") {
    const blocks = recent.blocks(snapshot);
    const block = blocks.find((block) => block.block_id === strip.recentBlockId);
    const identity = blockIdentity(block, snapshot, "THREAD");
    view = block
      ? {
          kind: "recent",
          label: identity.primary,
          context: block.message ?? identity.context,
          position: `${blocks.indexOf(block) + 1} / ${blocks.length}`
        }
      : { kind: "idle", ...baseline, page: pageName(settings), label: "NO THREAD", status: snapshot ? "idle" : "offline", frame: strip.idleFrame };
  } else {
    const focused = currentBlock(snapshot?.blocks ?? [], snapshot?.focused_block_id);
    view = {
      kind: "idle",
      ...baseline,
      page: pageName(settings),
      label: focused ? blockIdentity(focused, snapshot, focused.block_id).primary : "NO THREAD",
      status: focused?.status ?? (snapshot ? "idle" : "offline"),
      frame: strip.idleFrame,
      dinoFrame: strip.dinoFrame ?? undefined,
      dinoRoars: strip.dinoRoars
    };
  }
  view.timeout = activeTimeoutProgress();
  await action.setFeedback({ "full-canvas": svgImage(stripRegionSvg(region, view, theme)) });
  // The Pages dial speaks for the strip in Pocket Deck's status line; the other dials add nothing to it.
  if (region === 0) await publishGlance(action, () => stripGlance(view));
}

function activeTimeoutProgress(): number {
  const expiresAt = settingsMenu.active
    ? settingsMenu.expiresAt
    : inbox.active
      ? inbox.expiresAt
      : strip.takeover
        ? strip.expiresAt
        : 0;
  return expiresAt ? Math.max(0, Math.min(1, 1 - (expiresAt - Date.now()) / LCD_TIMEOUT_BAR_MS)) : 0;
}

function settingValue(settings: DeckSettings, index: number): string {
  if (index === 0) return `${(settings.motionSpeed / MOTION_BASE_SPEED).toFixed(1)}×`;
  if (index === 1) return motionVariants.find((variant) => variant.id === settings.workingMotion)?.name ?? "DARK";
  if (index === 2) return `${settings.motionWidth.toFixed(1)}×`;
  if (index === 3) return `${Math.round(settings.motionIntensity * 100)}%`;
  if (index === 4) return settings.focusFeedback ? "ON" : "OFF";
  if (index === 5) return settings.theme.toUpperCase();
  return settings.raiseApp ? "ON" : "OFF";
}

function adjustSetting(settings: DeckSettings, index: number, ticks: number): void {
  if (index === 0) {
    settings.motionSpeed = adjustMotionSpeed(settings.motionSpeed, ticks);
  } else if (index === 1) {
    const current = motionVariants.findIndex((variant) => variant.id === settings.workingMotion);
    settings.workingMotion = motionVariants[wrappedIndex(Math.max(0, current), ticks, motionVariants.length)].id;
  } else if (index === 2) {
    settings.motionWidth = adjustMotionScale(settings.motionWidth, ticks);
  } else if (index === 3) {
    settings.motionIntensity = adjustMotionScale(settings.motionIntensity, ticks);
  } else if (index === 5) {
    const current = themeNames.indexOf(settings.theme);
    settings.theme = themeNames[wrappedIndex(Math.max(0, current), ticks, themeNames.length)];
  } else if (index === 4 && ticks) {
    settings.focusFeedback = ticks > 0;
  } else if (index === 6 && ticks) {
    settings.raiseApp = ticks > 0;
  }
}

function closeSettings(): void {
  settingsMenu.exit();
}

function queueSettingsSave(settings: DeckSettings): void {
  pendingSettingsSave = settings;
  settingsSaveTask ??= flushSettingsSaves();
}

async function flushSettingsSaves(): Promise<void> {
  try {
    while (pendingSettingsSave) {
      const settings = pendingSettingsSave;
      pendingSettingsSave = null;
      await saveSettings(settings);
    }
  } catch (error) {
    pendingSettingsSave = null;
    streamDeck.logger.error(`Auto-saving settings failed: ${String(error)}`);
  } finally {
    settingsSaveTask = null;
  }
}

function saveSettings(draft: DeckSettings): Promise<void> {
  return deck.update((settings) => {
    settings.motionSpeed = draft.motionSpeed;
    settings.workingMotion = draft.workingMotion;
    settings.motionWidth = draft.motionWidth;
    settings.motionIntensity = draft.motionIntensity;
    settings.focusFeedback = draft.focusFeedback;
    settings.theme = draft.theme;
    settings.raiseApp = draft.raiseApp;
  });
}

async function showKeyError(
  action: KeyAction,
  label: string,
  detail: string,
  slot: number | undefined,
  restore: () => Promise<void>
): Promise<void> {
  transientKeyFeedback.add(action.id);
  try {
    // Stream Deck's own sign that an action failed, under the key's message saying why.
    await action.showAlert();
    await renderKey(action, { label, detail, slot, danger: true });
    await sleep(700);
  } finally {
    transientKeyFeedback.delete(action.id);
  }
  await restore();
}

async function showKeySuccess(
  action: KeyAction,
  label: string,
  restore: () => Promise<void>
): Promise<void> {
  transientKeyFeedback.add(action.id);
  try {
    await renderKey(action, { label, feedback: "success" });
    await sleep(500);
  } finally {
    transientKeyFeedback.delete(action.id);
  }
  await restore();
}

async function showDialError(action: DialAction, title: string, value: string, restore: () => Promise<void>): Promise<void> {
  transientDialFeedback.add(action.id);
  try {
    await action.showAlert();
    await action.setFeedback({ "full-canvas": svgImage(dialSvg(title, value, theme, "red")) });
    await sleep(700);
  } finally {
    transientDialFeedback.delete(action.id);
  }
  await restore();
}

function keySlot(action: KeyAction): number | null {
  const coordinates = action.coordinates;
  return coordinates ? slotForCoordinates(coordinates.column, coordinates.row) : null;
}

const GLANCE_KINDS: Partial<Record<string, GlanceKind>> = {
  [`${PLUGIN}.pin`]: "pin",
  [`${PLUGIN}.attention`]: "inbox",
  [`${PLUGIN}.open`]: "open",
  [`${PLUGIN}.command`]: "actions"
};

/** Stream Deck redraws a key on every setImage, so unchanged images aren't sent again. */
async function renderKey(action: KeyAction, view: KeyView): Promise<void> {
  const data = svgImage(keySvg(view, theme));
  if (lastKeyImage.get(action.id) !== data) {
    lastKeyImage.set(action.id, data);
    await Promise.all([action.setImage(data), action.setTitle()]);
  }
  const kind = GLANCE_KINDS[action.manifestId];
  if (kind) await publishGlance(action, () => keyGlance(view, kind));
}

/**
 * Under Pocket Deck, tells it what a key or dial means, after drawing it, whenever that changed. Never under the
 * Stream Deck app, which would hand the message to a property inspector.
 */
async function publishGlance(action: KeyAction | DialAction, glance: () => Glance | DialGlance | null): Promise<void> {
  if (!POCKET_LINKS) return;
  const value = glance();
  const json = JSON.stringify(value);
  if (lastGlance.get(action.id) === json) return;
  lastGlance.set(action.id, json);
  await connection.send({ event: "sendToPropertyInspector", context: action.id, payload: { pocketDeck: { glance: value } } });
}

function svgImage(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

function themedLogo(): string {
  const color = oledForeground(theme, "text");
  if (color !== cachedLogoColor) {
    cachedLogoColor = color;
    cachedLogo = logoMarkup(logoSvg, color);
  }
  return cachedLogo;
}

async function logStartupState(): Promise<void> {
  const snapshot = rex.snapshot;
  if (startupLogged || !snapshot) return;
  let settings: DeckSettings;
  try {
    settings = await deck.get();
  } catch (error) {
    streamDeck.logger.error(`Startup state unavailable: ${String(error)}`);
    return;
  }
  if (startupLogged) return;
  let pins = 0;
  let resolved = 0;
  for (const page of settings.pages) {
    for (const pin of page.pins) {
      if (!pin) continue;
      pins++;
      if (resolvePin(pin, snapshot)) resolved++;
    }
  }
  startupLogged = true;
  streamDeck.logger.info(
    `Startup state: pins=${pins} blocks=${snapshot.blocks.length} resolved=${resolved} page=${settings.pageIndex + 1}`
  );
}

async function replayDeck(reason: string): Promise<void> {
  try {
    lastKeyImage.clear();
    lastGlance.clear();
    await deck.reload();
    streamDeck.logger.info(`Deck state reloaded after ${reason}`);
  } catch (error) {
    streamDeck.logger.error(`Deck state reload failed after ${reason}: ${String(error)}`);
  } finally {
    rex.replay();
  }
}

streamDeck.logger.setLevel("info");
streamDeck.devices.onDeviceDidConnect(() => {
  followStreamDeckPlus();
  void replayDeck("device connect");
});
streamDeck.devices.onDeviceDidDisconnect(() => followStreamDeckPlus());
// Pocket Deck forgets a glance when its action disappears; the next appearance sends it again.
streamDeck.actions.onWillDisappear((event) => lastGlance.delete(event.action.id));
streamDeck.system.onSystemDidWakeUp(() => void replayDeck("system wake"));
streamDeck.actions.registerAction(new PinnedThreadAction());
streamDeck.actions.registerAction(new AttentionAction());
streamDeck.actions.registerAction(new OpenDeckAction());
streamDeck.actions.registerAction(new CommandAction());
streamDeck.actions.registerAction(new PagesDialAction());
streamDeck.actions.registerAction(new AttentionDialAction());
streamDeck.actions.registerAction(new DisplayDialAction());
streamDeck.actions.registerAction(new AnswerDialAction());
streamDeck.connect();
rex.start();
board.subscribe(() => {
  streamDeck.logger.info(`deck-attention: ${board.items.length} item(s) from other decks`);
  inbox.refresh();
});
board.start();
// Another deck opens one of Rex's panes: show Rex Deck+ and focus the pane, as the Inbox would.
streamDeck.system.onDidReceiveDeepLink((event) => {
  const ref = event.url.queryParameters.get("ref");
  streamDeck.logger.info(`Deep link ${event.url.path} for ${ref ?? "nothing"}`);
  if (event.url.path !== "/attention/open" || !ref) return;
  const device = streamDeck.devices.find((item) => item.type === DeviceType.StreamDeckPlus && item.isConnected);
  if (device) void streamDeck.profiles.switchToProfile(device.id, REX_DECK_PROFILE);
  inbox.open(ref);
  void deck.get()
    .then((settings) => rex.focusBlock(ref, settings.raiseApp))
    .catch((error) => streamDeck.logger.error(`Couldn't open pane from another deck: ${String(error)}`));
});
