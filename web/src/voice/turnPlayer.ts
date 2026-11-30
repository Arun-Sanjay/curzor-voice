// Plays one tutor turn: text streams in with markers and comes out as speech,
// captions and actions, in step.
//
//   push("Shop sells to the customer. [[draw:node shop|Shop]] GST is added…")
//
// The text goes through the ported marker parser (a marker may be split
// across deltas), then is cut into sentences (sentences.ts). Sentences are
// spoken strictly in order while the next two are already being fetched.
// An action runs when the voice reaches its place in the text:
//   - actions before a sentence run as that sentence starts (at once for
//     actions before the first sentence);
//   - a marker in the middle of a sentence runs as that sentence starts
//     (there is no word timing);
//   - actions after the last sentence run when it ends.
//
// interrupt() stops at once, and actions not reached never run. heldBack()
// is the raw text not reached: the sentence that was cut off (from its
// start) and everything after it, with the markers that hadn't run. Playing
// it again carries on without repeating any action.
//
// No DOM here (only timers, and the optional window.__curzorFastCaptions flag,
// read only when window exists), so scripts/checks/voice-turnPlayer.ts runs it in Node.

import { ReplyMarkerStreamParser, type ReplyMarkerName, type ReplyStreamPiece } from "../../../shared/markers/replyMarkers";
import type { PlayingTurn, PreparedSpeech, SpeechOutput, TurnAction, TurnOptions, TurnPlayer, TurnResult } from "../contracts";
import { cleanSpokenText, hasSpokenContent, SentenceSplitter, type Sentence } from "./sentences";

/**
 * speak:false (voice off, or no voice at all): each caption is held as long
 * as it takes to read, about 15 characters a second, like a silent sentence.
 */
const CAPTION_MS_PER_CHARACTER = 65;
const CAPTION_MIN_MS = 900;
/** Automated checks set window.__curzorFastCaptions = true to page through captions at about 14 characters per 100 ms. */
const FAST_CAPTION_MS_PER_CHARACTER = 100 / 14;
const FAST_CAPTION_MIN_MS = 700;
/** A sentence whose voice failed is held as long as it would take to read. */
const FALLBACK_MS_PER_CHARACTER = 65;
const FALLBACK_MIN_MS = 900;
/** Sentences fetched ahead of the one playing. */
const PREFETCH_AHEAD = 2;
/** Longest wait for a sentence's audio before its caption and actions go ahead anyway. */
const READY_WAIT_MAX_MS = 8000;

const pointMarkerPattern = /^\[\[point:\s*([A-Za-z0-9._-]+)\s*(?:\|\s*([^\]]*?))?\s*\]\]$/;
const showMarkerPattern = /^\[\[show:\s*(board|practice)\s*\]\]$/i;

/** A marker from the stream as a TurnAction; null when it doesn't parse (it is dropped). */
export function markerToAction(name: ReplyMarkerName, raw: string): TurnAction | null {
  switch (name) {
    case "point": {
      const match = pointMarkerPattern.exec(raw);
      if (!match) return null;
      const label = match[2]?.trim();
      return { kind: "point", targetId: match[1], label: label ? label : null };
    }
    case "show": {
      const match = showMarkerPattern.exec(raw);
      return match ? { kind: "show", view: match[1].toLowerCase() === "board" ? "board" : "practice" } : null;
    }
    case "canvas":
    case "draw":
      return { kind: "board", raw };
    case "lesson":
      return { kind: "lesson", raw };
    case "guide":
    case "step":
      return { kind: "guide", raw };
    default:
      return null;
  }
}

/** Whether the page asked for fast captions (checked for each caption, so it may be set after load; false outside a browser). */
function fastCaptions(): boolean {
  if (typeof window === "undefined") return false;
  return (window as Window & { __curzorFastCaptions?: unknown }).__curzorFastCaptions === true;
}

/** How long a speak:false caption stays up. */
export function captionPaceMs(text: string): number {
  if (fastCaptions()) return Math.max(FAST_CAPTION_MIN_MS, Math.round(text.length * FAST_CAPTION_MS_PER_CHARACTER));
  return Math.max(CAPTION_MIN_MS, text.length * CAPTION_MS_PER_CHARACTER);
}

export function fallbackPaceMs(text: string): number {
  return Math.max(FALLBACK_MIN_MS, text.length * FALLBACK_MS_PER_CHARACTER);
}

type ActionItem = { kind: "action"; action: TurnAction; raw: string };
type SentenceItem = {
  kind: "sentence";
  /** What is said and captioned (markdown removed). */
  spoken: string;
  /** As written, for heldBack(). */
  raw: string;
  /** What separated it from the next sentence ("\n" keeps a line break a sentence break on replay). */
  separator: string;
  prepared: PreparedSpeech | null;
  prepareFailed: boolean;
};
type QueueItem = ActionItem | SentenceItem;
/** An action whose place relative to the sentence still being written isn't known yet. */
type PendingAction = ActionItem & { offset: number };

type PlayOutcome = "ended" | "interrupted" | "failed";

function ignore(): void {}

/** speech.ts adds `ready` (audio fetched) to what prepare() returns; the contract doesn't require it. */
function readinessOf(prepared: PreparedSpeech | null): Promise<unknown> | null {
  if (!prepared) return null;
  const ready = (prepared as PreparedSpeech & { ready?: unknown }).ready;
  return ready instanceof Promise ? ready : null;
}

let turnCounter = 0;

class Turn implements PlayingTurn {
  readonly id: string;
  readonly finished: Promise<TurnResult>;

  private resolveFinished: (result: TurnResult) => void = () => {};
  private readonly parser = new ReplyMarkerStreamParser();
  private readonly splitter = new SentenceSplitter();
  /** Items in the order they run. Items before nextIndex have run (or are running). */
  private readonly queue: QueueItem[] = [];
  private nextIndex = 0;
  private pendingActions: PendingAction[] = [];
  /** Marker-free characters fed to the splitter (where the next marker sits). */
  private textLength = 0;
  private fullText = "";
  private ended = false;
  private status: "playing" | "done" | "interrupted" = "playing";
  private readonly spokenSentences: string[] = [];
  private speaking = false;
  private settled = false;
  private wakeLoop: (() => void) | null = null;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private signalInterrupted: () => void = () => {};
  private readonly interrupted: Promise<"interrupted">;

  constructor(
    private readonly options: TurnOptions,
    private readonly speech: SpeechOutput,
    private readonly onSettled: (turn: Turn) => void,
  ) {
    turnCounter += 1;
    this.id = `turn-${turnCounter}`;
    this.finished = new Promise<TurnResult>((resolve) => {
      this.resolveFinished = resolve;
    });
    this.interrupted = new Promise<"interrupted">((resolve) => {
      this.signalInterrupted = () => resolve("interrupted");
    });
    void this.run();
  }

  push(textDelta: string): void {
    if (this.ended) {
      console.warn(`[turn] ${this.id}: text pushed after end() was ignored`);
      return;
    }
    if (typeof textDelta !== "string" || textDelta.length === 0) return;
    this.fullText += textDelta;
    this.accept(this.parser.feed(textDelta));
    this.wake();
  }

  end(): void {
    if (this.ended) return;
    this.accept(this.parser.finish());
    for (const sentence of this.splitter.finish()) this.acceptSentence(sentence);
    this.queueKnownActions(true);
    this.ended = true;
    this.wake();
  }

  interrupt(): void {
    if (this.status !== "playing") return;
    this.status = "interrupted";
    for (let index = this.nextIndex; index < this.queue.length; index += 1) {
      const item = this.queue[index];
      if (item.kind === "sentence") this.release(item);
    }
    if (this.options.speak) {
      try {
        this.speech.stopAll();
      } catch (error) {
        console.error("[turn] stopping speech failed", error);
      }
    }
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.signalInterrupted();
    this.wake();
    this.settle(true);
  }

  heldBack(): string {
    if (this.status !== "interrupted") return "";
    const parts: { text: string; separator: string }[] = [];
    for (let index = this.nextIndex; index < this.queue.length; index += 1) {
      const item = this.queue[index];
      parts.push(item.kind === "action" ? { text: item.raw, separator: " " } : { text: item.raw, separator: item.separator });
    }
    const pending = this.pendingRawText();
    if (pending.trim()) parts.push({ text: pending.trim(), separator: "" });
    return parts
      .map((part, index) => (index < parts.length - 1 ? part.text + part.separator : part.text))
      .join("")
      .trim();
  }

  // ── Building the queue ────────────────────────────────────────────────────

  private accept(pieces: ReplyStreamPiece[]): void {
    for (const piece of pieces) {
      if (piece.kind === "text") {
        this.textLength += piece.text.length;
        for (const sentence of this.splitter.push(piece.text)) this.acceptSentence(sentence);
      } else {
        const action = markerToAction(piece.name, piece.raw);
        if (action) this.pendingActions.push({ kind: "action", action, raw: piece.raw, offset: this.textLength });
        else console.warn(`[turn] dropped a marker that didn't parse: ${piece.raw.slice(0, 120)}`);
      }
      this.queueKnownActions(false);
    }
  }

  private acceptSentence(sentence: Sentence): void {
    // Actions written before this sentence's end (before it, or inside it) run as it starts.
    while (this.pendingActions.length > 0 && this.pendingActions[0].offset < sentence.end) {
      this.enqueueAction(this.pendingActions[0]);
      this.pendingActions.shift();
    }
    const spoken = cleanSpokenText(sentence.text);
    if (!hasSpokenContent(spoken)) return;
    this.queue.push({
      kind: "sentence",
      spoken,
      raw: sentence.text,
      separator: sentence.boundary === "line" || sentence.boundary === "cut" ? "\n" : " ",
      prepared: null,
      prepareFailed: false,
    });
    this.prefetch();
  }

  /** Queues pending actions with no unspoken words before them (their place is certain), or all at the end. */
  private queueKnownActions(all: boolean): void {
    while (this.pendingActions.length > 0 && (all || !this.splitter.hasContentBefore(this.pendingActions[0].offset))) {
      this.enqueueAction(this.pendingActions[0]);
      this.pendingActions.shift();
    }
  }

  private enqueueAction(pending: PendingAction): void {
    this.queue.push({ kind: "action", action: pending.action, raw: pending.raw });
  }

  /** The text still waiting to become a sentence, with its pending markers back in their places. */
  private pendingRawText(): string {
    const pendingText = this.splitter.pendingText;
    const base = this.splitter.consumedLength;
    let result = "";
    let cursor = 0;
    for (const pending of this.pendingActions) {
      const at = Math.min(pendingText.length, Math.max(cursor, pending.offset - base));
      result += pendingText.slice(cursor, at) + pending.raw;
      cursor = at;
    }
    return result + pendingText.slice(cursor);
  }

  // ── Playing ───────────────────────────────────────────────────────────────

  private async run(): Promise<void> {
    try {
      while (this.status === "playing") {
        const item = this.queue[this.nextIndex];
        if (!item) {
          if (this.ended) {
            this.settle(false);
            return;
          }
          await new Promise<void>((resolve) => {
            this.wakeLoop = resolve;
          });
          continue;
        }
        if (item.kind === "action") {
          // Between sentences, an action belongs to the start of the next
          // sentence: wait until its audio is ready so the board and the voice
          // move together. Actions before the first sentence run at once.
          if (this.spokenSentences.length > 0) await this.untilReady(this.nextSentenceFrom(this.nextIndex));
          if (this.status !== "playing") return;
          this.nextIndex += 1;
          this.runAction(item.action);
          continue;
        }
        await this.untilReady(item);
        if (this.status !== "playing") return;
        await this.playSentence(item);
        if (this.status !== "playing") return;
        this.nextIndex += 1;
      }
    } catch (error) {
      console.error(`[turn] ${this.id} stopped on an error`, error);
      this.settle(this.status === "interrupted");
    }
  }

  private nextSentenceFrom(index: number): SentenceItem | null {
    for (let candidate = index; candidate < this.queue.length; candidate += 1) {
      const item = this.queue[candidate];
      if (item.kind === "sentence") return item;
    }
    return null;
  }

  /**
   * Waits (a bounded time) until a sentence's audio is ready, when the speech
   * output says so with an optional `ready` promise (speech.ts does; other
   * SpeechOutputs simply don't wait).
   */
  private async untilReady(item: SentenceItem | null): Promise<void> {
    if (!item || !this.options.speak) return;
    this.prefetch();
    const ready = readinessOf(item.prepared);
    if (!ready) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, READY_WAIT_MAX_MS);
    });
    try {
      await Promise.race([ready.then(ignore, ignore), timeout, this.interrupted]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private async playSentence(item: SentenceItem): Promise<void> {
    this.prefetch();
    this.spokenSentences.push(item.spoken);
    this.callHandler("onCaption", () => this.options.handlers.onCaption(this.spokenSentences.join(" ")));

    if (!this.options.speak) {
      await this.pause(captionPaceMs(item.spoken));
      return;
    }

    this.setSpeaking(true);
    const startedAt = Date.now();
    let outcome: PlayOutcome = "failed";
    const prepared = item.prepared;
    if (prepared) {
      try {
        outcome = await Promise.race([prepared.play(), this.interrupted]);
      } catch (error) {
        console.error("[turn] speech failed", error);
        outcome = "failed";
      }
    }
    if (this.status !== "playing") return;
    this.release(item);
    // No audio (or it was stopped from outside the turn): keep the caption up
    // as long as it takes to read, so captions and actions still flow.
    if (outcome !== "ended") {
      const remaining = fallbackPaceMs(item.spoken) - (Date.now() - startedAt);
      if (remaining > 0) await this.pause(remaining);
    }
  }

  /** Prepares the sentence about to play (or playing) and the next two. */
  private prefetch(): void {
    if (!this.options.speak || this.status !== "playing") return;
    let sentencesSeen = 0;
    for (let index = this.nextIndex; index < this.queue.length && sentencesSeen <= PREFETCH_AHEAD; index += 1) {
      const item = this.queue[index];
      if (item.kind !== "sentence") continue;
      sentencesSeen += 1;
      if (item.prepared || item.prepareFailed) continue;
      try {
        item.prepared = this.speech.prepare(item.spoken, this.options.language);
      } catch (error) {
        item.prepareFailed = true;
        console.error("[turn] preparing speech failed", error);
      }
    }
  }

  private release(item: SentenceItem): void {
    const prepared = item.prepared;
    item.prepared = null;
    if (!prepared) return;
    try {
      prepared.cancel();
    } catch (error) {
      console.error("[turn] releasing speech failed", error);
    }
  }

  /** Waits `milliseconds`, or less if the turn is interrupted. */
  private pause(milliseconds: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        resolve();
      }, milliseconds);
      this.timers.add(timer);
      void this.interrupted.then(() => resolve());
    });
  }

  private runAction(action: TurnAction): void {
    this.callHandler("onAction", () => this.options.handlers.onAction(action));
  }

  private setSpeaking(speaking: boolean): void {
    if (this.speaking === speaking) return;
    this.speaking = speaking;
    const onSpeakingChange = this.options.handlers.onSpeakingChange;
    if (onSpeakingChange) this.callHandler("onSpeakingChange", () => onSpeakingChange(speaking));
  }

  private callHandler(name: string, call: () => void): void {
    try {
      call();
    } catch (error) {
      console.error(`[turn] ${name} handler failed`, error);
    }
  }

  private wake(): void {
    const wakeLoop = this.wakeLoop;
    this.wakeLoop = null;
    wakeLoop?.();
  }

  private settle(interrupted: boolean): void {
    if (this.settled) return;
    this.settled = true;
    if (!interrupted) this.status = "done";
    this.setSpeaking(false);
    this.resolveFinished({ interrupted, fullText: this.fullText, spokenText: this.spokenSentences.join(" ") });
    this.onSettled(this);
  }
}

export function createTurnPlayer(speech: SpeechOutput): TurnPlayer {
  let current: Turn | null = null;

  const start = (options: TurnOptions): PlayingTurn => {
    current?.interrupt();
    const turn = new Turn(options, speech, (settled) => {
      if (current === settled) current = null;
    });
    current = turn;
    return turn;
  };

  return {
    start,
    play(text: string, options: TurnOptions): Promise<TurnResult> {
      const turn = start(options);
      turn.push(text);
      turn.end();
      return turn.finished;
    },
    interruptCurrent(): void {
      current?.interrupt();
    },
    get current(): PlayingTurn | null {
      return current;
    },
  };
}
