/**
 * What a key or dial means, for Pocket Deck's skins: sent alongside the picture when the plugin runs under
 * Pocket Deck (its contract §1). Only the shapes Rex Deck sends.
 */
export type Tone = "working" | "done" | "blocked" | "error" | "idle" | "empty" | "actions" | "off" | "info";

export type Glance = {
  /** Short source, shown uppercase: "omp", "inbox", "slot 4". */
  tag: string;
  title: string;
  /** Short state, uppercase: "WORKING", "3 WAITING". */
  state: string;
  detail?: string;
  tone: Tone;
  /** 1–3 characters for the smallest views. */
  glyph: string;
  /** Wants you right now. */
  blink?: boolean;
  /** Summarises other keys, such as the Inbox: not itself counted as needing you. */
  summary?: boolean;
};

/** A dial's part of the status line, at most 40 characters. */
export type DialGlance = { line: string };
