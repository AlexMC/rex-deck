import { type ChildProcess, execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

import bridgeSource from "./rex-bridge.lua";

import {
  applySeen,
  type BlockSnapshot,
  focusSignature,
  interruptKey,
  markOpened,
  type RawSession,
  resolvePinRequest,
  selectedBlock,
  type RexSnapshot,
  type SeenRecords,
  snapshotFromSessions
} from "./model.js";

const run = promisify(execFile);

type Listener = () => void;
type PinRequestListener = (block: BlockSnapshot) => void;
type LogSink = (message: string) => void;

type RawClient = {
  client_id: string;
  info?: { kind?: string };
  principal?: { transport?: string };
  session_ids?: string[];
};

type BridgeMessage =
  | { type: "snapshot"; sessions?: RawSession[]; clients?: RawClient[] }
  | { type: "session"; session: RawSession }
  | { type: "session_removed"; session_id?: string }
  | { type: "status"; session_id: string; block_id: string; records?: RawSession["blocks"][string]["records"] }
  | { type: "title"; session_id: string; block_id: string; title?: string }
  | { type: "pwd"; session_id: string; block_id: string; pwd?: string }
  | { type: "clients"; clients?: RawClient[] }
  | { type: "error"; error: string };

const REX_APP_BUNDLE_ID = "com.superlogical.rex";
const RESTART_DELAY_MS = 2000;
const PIN_REQUEST_POLL_MS = 1000;
/** How often to check whether Rex is in front, only while a finished pane waits to be seen. */
const FRONT_POLL_MS = 1000;

const installedRexPath = (() => {
  try {
    return readFileSync(new URL("../rex-path.txt", import.meta.url), "utf8").trim();
  } catch {
    return "";
  }
})();
/**
 * Stream Deck starts plugins without your shell's PATH, and Rex puts `rex` on PATH only in the terminals it opens, so
 * a plugin installed from a release (with no rex-path.txt from scripts/install.sh) looks where Rex installs its server.
 */
const serverRexPath = join(homedir(), "Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS/rex");
const rexPath = process.env.REX_PATH || installedRexPath || (existsSync(serverRexPath) ? serverRexPath : "rex");

const stateDirectory = join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "rex-deck");
export const pinRequestPath = join(stateDirectory, "pin-request.json");
const seenPath = join(stateDirectory, "seen.json");
const bridgePath = join(stateDirectory, "rex-bridge.lua");

/**
 * `rex do` needs the bridge as a file, but files shipped in a Marketplace plugin are encrypted, so the script is bundled
 * into plugin.js and written out before each start. The rename makes the write atomic: Stream Deck's copy of the plugin
 * and Pocket Deck's may start together, and neither must hand rex a half-written script.
 */
function writeBridge(): string {
  mkdirSync(stateDirectory, { recursive: true });
  const temporary = `${bridgePath}.${process.pid}.tmp`;
  writeFileSync(temporary, bridgeSource);
  renameSync(temporary, bridgePath);
  return bridgePath;
}

function loadSeen(): SeenRecords {
  try {
    const value: unknown = JSON.parse(readFileSync(seenPath, "utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch {
    return {};
  }
}

/** Rex.app only takes actions from other programs, such as switching tabs, with Remote Control on. */
export class RemoteControlOffError extends Error {
  constructor() {
    super("Rex.app is not accepting actions. Turn on Remote Control in its Settings under General.");
  }
}

/**
 * Keeps a live picture of every Rex session through a long-running `rex do` Lua script,
 * and drives Rex through the `rex` CLI.
 */
export class RexBridge {
  snapshot: RexSnapshot | null = null;
  private readonly sessions = new Map<string, RawSession>();
  private readonly focusSignatures = new Map<string, string>();
  private readonly seen = loadSeen();
  private seenWrite = Promise.resolve();
  private readonly listeners = new Set<Listener>();
  private readonly pinRequestListeners = new Set<PinRequestListener>();
  private currentSessionId: string | undefined;
  private appClients: RawClient[] = [];
  private child: ChildProcess | undefined;
  private running = false;
  private signature = "";
  /** Patches before the first full snapshot would show a partial picture. */
  private synced = false;
  /** Whether Rex is the front app on an unlocked screen; kept current only while `frontTimer` runs. */
  private rexInView = false;
  private frontTimer: NodeJS.Timeout | undefined;
  private frontCheckFailed = false;
  /** The pane the selection last moved to, in any Rex; marked seen on the next rebuild if it had finished. */
  private selected: string | undefined;

  constructor(private readonly log: { info: LogSink; error: LogSink }) {}

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribePinRequests(listener: PinRequestListener): () => void {
    this.pinRequestListeners.add(listener);
    return () => this.pinRequestListeners.delete(listener);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.spawnBridge();
    setInterval(() => void this.consumePinRequest(), PIN_REQUEST_POLL_MS);
  }

  replay(): void {
    this.emit();
  }

  async focusBlock(blockId: string, raiseApp: boolean): Promise<void> {
    const block = this.block(blockId);
    // Sets which pane the tab focuses. Rex.app keeps its own selected tab and doesn't follow this.
    await this.command(["focus", "-s", block.session_id, blockId]);
    if (markOpened(block, this.seen)) void this.saveSeen();
    // Every Rex app shows the pane: the deck can be a panel on another Mac (Pocket Deck), whose own Rex connects to
    // this server, and Stream Deck doesn't say which Mac a press came from. This Mac's app first. One that refuses
    // (Remote Control off) is skipped; only when none accepts is that the deck's error.
    const apps = [...this.appClients].sort((left, right) => Number(right === this.localAppClient()) - Number(left === this.localAppClient()));
    let refusals = 0;
    for (const client of apps) {
      try {
        await this.command(["-C", client.client_id, "do", "session.select", `session_id=${block.session_id}`, `window_id=${block.window_id}`]);
      } catch (error) {
        if (/not accepting actions/i.test(String(error))) refusals += 1;
        // This Mac's app failing otherwise is the deck's error; an app on another Mac is only logged.
        else if (client === this.localAppClient()) throw error;
        else this.log.error(`Couldn't show the pane in the Rex app on another Mac: ${String(error)}`);
      }
    }
    const refusal = apps.length && refusals === apps.length ? new RemoteControlOffError() : undefined;
    this.currentSessionId = block.session_id;
    this.rebuild();
    if (raiseApp && process.platform === "darwin") {
      await run("open", ["-b", REX_APP_BUNDLE_ID], { timeout: 2500 });
    }
    if (refusal) throw refusal;
  }

  async prompt(blockId: string, text: string): Promise<void> {
    const block = this.block(blockId);
    await this.command(["send", "-s", block.session_id, "-b", blockId, "--", text]);
    // Sent separately so the agent reads the text as typed input, then submits it.
    await sleep(120);
    await this.command(["send-key", "-s", block.session_id, "-b", blockId, "enter"]);
  }

  async toggleZoom(blockId: string): Promise<void> {
    const block = this.block(blockId);
    await this.command(["zoom", "-s", block.session_id, blockId]);
  }

  async interrupt(blockId: string): Promise<void> {
    const block = this.block(blockId);
    await this.command(["send-key", "-s", block.session_id, "-b", blockId, interruptKey(block)]);
  }

  private block(blockId: string): BlockSnapshot {
    const block = this.snapshot?.blocks.find((candidate) => candidate.block_id === blockId);
    if (!block) throw new Error(`Rex block ${blockId} is gone`);
    return block;
  }

  /** The Rex app on this Mac, the one beside the Stream Deck. Apps on other machines connect over the network. */
  private localAppClient(): RawClient | undefined {
    return this.appClients.find((client) => client.principal?.transport === "unix");
  }

  private spawnBridge(): void {
    const child = spawn(rexPath, ["do", writeBridge(), "--all"], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    this.child = child;
    createInterface({ input: child.stdout }).on("line", (line) => this.receive(line));
    createInterface({ input: child.stderr }).on("line", (line) => {
      if (!line.startsWith("listening:")) this.log.error(`rex bridge: ${line}`);
    });
    child.on("error", (error) => this.log.error(`Couldn't start ${rexPath}: ${String(error)}`));
    child.on("close", (code) => {
      if (this.child !== child) return;
      this.child = undefined;
      this.log.error(`rex bridge exited with ${code ?? "a signal"}; restarting`);
      this.sessions.clear();
      this.synced = false;
      this.focusSignatures.clear();
      if (this.snapshot !== null) {
        this.snapshot = null;
        this.signature = "";
        this.emit();
      }
      if (this.running) setTimeout(() => this.spawnBridge(), RESTART_DELAY_MS);
    });
  }

  private receive(line: string): void {
    let message: BridgeMessage;
    try {
      message = JSON.parse(line) as BridgeMessage;
    } catch {
      this.log.error(`rex bridge: ${line}`);
      return;
    }
    switch (message.type) {
      case "snapshot": {
        const sessions = Array.isArray(message.sessions) ? message.sessions : [];
        this.sessions.clear();
        this.synced = true;
        for (const session of sessions) this.sessions.set(session.session_id, session);
        for (const id of [...this.focusSignatures.keys()]) if (!this.sessions.has(id)) this.focusSignatures.delete(id);
        for (const session of sessions) this.trackFocus(session);
        this.setClients(message.clients);
        break;
      }
      case "session":
        this.sessions.set(message.session.session_id, message.session);
        this.trackFocus(message.session);
        break;
      case "session_removed":
        if (message.session_id) {
          this.sessions.delete(message.session_id);
          this.focusSignatures.delete(message.session_id);
        }
        break;
      case "status":
        this.blockState(message).records = message.records;
        break;
      case "title":
        this.blockState(message).title = message.title;
        break;
      case "pwd":
        this.blockState(message).pwd = message.pwd;
        break;
      case "clients":
        this.setClients(message.clients);
        break;
      case "error":
        this.log.error(`rex bridge: ${message.error}`);
        return;
    }
    this.rebuild();
  }

  private blockState(message: { session_id: string; block_id: string }): RawSession["blocks"][string] {
    let session = this.sessions.get(message.session_id);
    if (!session) {
      session = { session_id: message.session_id, blocks: {} };
      this.sessions.set(message.session_id, session);
    }
    if (Array.isArray(session.blocks)) session.blocks = {};
    return session.blocks[message.block_id] ??= {};
  }

  /**
   * The session whose focus moved last is the one the user is driving, and the pane it moved to is one they chose
   * to look at, in whichever Rex: seen if it had finished (`rebuild`).
   */
  private trackFocus(session: RawSession): void {
    if (Array.isArray(session.blocks)) session.blocks = {};
    const next = focusSignature(session.view);
    const previous = this.focusSignatures.get(session.session_id);
    this.focusSignatures.set(session.session_id, next);
    if (previous === undefined || previous === next) return;
    this.currentSessionId = session.session_id;
    this.selected = selectedBlock(session.view);
  }

  private setClients(clients: RawClient[] | undefined): void {
    if (!Array.isArray(clients)) return;
    this.appClients = clients.filter((client) => client.info?.kind === "app");
  }

  private rebuild(): void {
    if (!this.synced) return;
    if (!this.currentSessionId || !this.sessions.has(this.currentSessionId)) {
      const attached = this.localAppClient()?.session_ids?.find((id) => this.sessions.has(id));
      this.currentSessionId = attached ?? this.sessions.keys().next().value;
    }
    const snapshot = snapshotFromSessions(this.sessions.values(), this.currentSessionId);
    if (this.selected) {
      if (markOpened(snapshot.blocks.find((block) => block.block_id === this.selected), this.seen)) void this.saveSeen();
      this.selected = undefined;
    }
    const seen = applySeen(snapshot, this.seen, this.rexInView);
    if (seen.changed) void this.saveSeen();
    this.watchFront(seen.waiting);
    const signature = JSON.stringify(snapshot);
    this.snapshot = snapshot;
    if (signature === this.signature) return;
    this.signature = signature;
    this.emit();
  }

  /** Polls the front app while a finished pane is selected in a Rex you aren't looking at. */
  private watchFront(waiting: boolean): void {
    if (waiting === Boolean(this.frontTimer)) return;
    if (!waiting) {
      clearInterval(this.frontTimer);
      this.frontTimer = undefined;
      this.rexInView = false;
      return;
    }
    this.frontTimer = setInterval(() => void this.checkFront(), FRONT_POLL_MS);
    void this.checkFront();
  }

  private async checkFront(): Promise<void> {
    let inView: boolean;
    try {
      const [{ stdout: front }, { stdout: loginSession }] = await Promise.all([
        run("/usr/bin/lsappinfo", ["front"]),
        run("/usr/sbin/ioreg", ["-n", "Root", "-d1"])
      ]);
      const { stdout: app } = await run("/usr/bin/lsappinfo", ["info", "-only", "bundleid", front.trim()]);
      inView = app.includes(`"${REX_APP_BUNDLE_ID}"`) && !loginSession.includes('"CGSSessionScreenIsLocked"=Yes');
    } catch (error) {
      if (!this.frontCheckFailed) this.log.error(`Couldn't tell whether Rex is in front, so a selected pane counts as seen: ${String(error)}`);
      this.frontCheckFailed = true;
      inView = true;
    }
    if (!this.frontTimer || inView === this.rexInView) return;
    this.rexInView = inView;
    this.rebuild();
  }

  private saveSeen(): Promise<void> {
    const contents = JSON.stringify(this.seen);
    this.seenWrite = this.seenWrite
      .then(async () => {
        await mkdir(stateDirectory, { recursive: true });
        await writeFile(`${seenPath}.tmp`, contents);
        await rename(`${seenPath}.tmp`, seenPath);
      })
      .catch((error) => this.log.error(`Couldn't save seen panes: ${String(error)}`));
    return this.seenWrite;
  }

  private async consumePinRequest(): Promise<void> {
    const claimedPath = `${pinRequestPath}.${randomUUID()}.claimed`;
    let claimed = false;
    try {
      await rename(pinRequestPath, claimedPath);
      claimed = true;
      const request = JSON.parse(await readFile(claimedPath, "utf8"));
      await unlink(claimedPath);
      const block = resolvePinRequest(request, this.snapshot);
      if (block) for (const listener of this.pinRequestListeners) listener(block);
    } catch (error) {
      if (claimed && (error as NodeJS.ErrnoException).code !== "ENOENT") {
        try { await unlink(claimedPath); } catch { /* already gone */ }
      }
    }
  }

  private command(args: string[]): Promise<{ stdout: string; stderr: string }> {
    return run(rexPath, args, { encoding: "utf8", maxBuffer: 4 * 1024 * 1024, timeout: 5000, windowsHide: true });
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}
