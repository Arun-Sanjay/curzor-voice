// Cuts a turn's marker-free text into sentences while it streams in, so each
// sentence can be spoken (and its audio fetched) as soon as it is complete.
//
// A sentence ends at . ? ! … । ॥ (and any closing quotes or brackets) that is
// followed by whitespace, at a line break, or at the end of the turn. These do
// NOT end a sentence:
//   2.5, ₹1,250.00, curzor.app       no space after the dot
//   Rs. 500, No. 3, ರೂ. 500, रु. 50  a money/number abbreviation before a number
//   Dr. Rao, e.g. this               a title or "e.g." / "i.e."
//   1. Open Sales Invoice            a list number
// A danda ends a sentence even with no space after it (it is never a decimal).
// Whether a dot at the very end of a delta ends a sentence is only decided
// when the next delta (or the end of the turn) shows what follows, so the
// result never depends on how the text was split into deltas.
//
// Pure TypeScript with no DOM: the turn player and its Node checks use it.

export type SentenceBoundary = "punctuation" | "line" | "cut" | "end";

export type Sentence = {
  /** The sentence as written (marker-free), whitespace collapsed and trimmed. */
  text: string;
  /** Offsets in all the text fed so far. `end` is just after the closing punctuation. */
  start: number;
  end: number;
  boundary: SentenceBoundary;
};

/** Past this many characters without a sentence end, the text is cut at a comma or space so speech never waits too long. */
export const MAX_SENTENCE_LENGTH = 240;

const terminators = new Set([".", "?", "!", "…", "।", "॥"]);
const closers = new Set(['"', "'", "”", "’", ")", "]", "»", "*", "`", "_"]);
/** "Rs. 500": these words before a dot and a number don't end the sentence. */
const numberAbbreviations = new Set(["rs", "no", "nos", "inr", "vol", "pg", "pp", "fig", "sec", "ch", "qty", "amt", "approx", "ರೂ", "ರು", "रु", "रू"]);
/** "Dr. Rao", "e.g. this": never the end of a sentence. */
const titleAbbreviations = new Set(["mr", "mrs", "ms", "dr", "prof", "smt", "shri", "sri", "st", "jr", "sr", "eg", "ie", "vs", "viz"]);
const contentPattern = /[\p{L}\p{N}]/u;
const numberStartPattern = /[0-9₹०-९೦-೯௦-௯౦-౯]/;
const wordCharacterPattern = /[\p{L}\p{M}.]/u;
const whitespacePattern = /\s/;

export function hasSpokenContent(text: string): boolean {
  return contentPattern.test(text);
}

/**
 * What is said and shown for a sentence: markdown that slipped into a reply
 * (**bold**, `code`, "# ", "- " bullets, [links](url)) and emoji are taken
 * out, so they are never read aloud.
 */
export function cleanSpokenText(text: string): string {
  return text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*]+/g, "")
    .replace(/^\s*#{1,6}\s+/, "")
    .replace(/^\s*[-•–]\s+/, "")
    .replace(/\p{Extended_Pictographic}️?/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

type FoundBoundary = { end: number; boundary: SentenceBoundary };

export class SentenceSplitter {
  private buffer = "";
  private consumed = 0;

  /** Feeds marker-free text; returns the sentences it completed, in order. */
  push(text: string): Sentence[] {
    this.buffer += text;
    return this.drain(false);
  }

  /** The turn ended: whatever is left is the last sentence. */
  finish(): Sentence[] {
    return this.drain(true);
  }

  /** Text fed but not yet part of a sentence. */
  get pendingText(): string {
    return this.buffer;
  }

  /** Characters already handed out as sentences (where pendingText starts). */
  get consumedLength(): number {
    return this.consumed;
  }

  /** Whether any words come between the last sentence handed out and `offset`. */
  hasContentBefore(offset: number): boolean {
    const relativeOffset = Math.max(0, offset - this.consumed);
    return contentPattern.test(this.buffer.slice(0, relativeOffset));
  }

  private drain(isFinal: boolean): Sentence[] {
    const sentences: Sentence[] = [];
    for (;;) {
      if (!contentPattern.test(this.buffer)) {
        // Only spaces or stray punctuation: nothing to say (yet).
        if (isFinal) this.consume(this.buffer.length);
        break;
      }
      const found = this.findBoundary(isFinal);
      if (found !== null && found !== "wait" && found.end <= MAX_SENTENCE_LENGTH) {
        sentences.push(this.take(found.end, found.boundary));
        continue;
      }
      if (this.buffer.length > MAX_SENTENCE_LENGTH) {
        sentences.push(this.take(cutIndex(this.buffer), "cut"));
        continue;
      }
      if (isFinal) {
        sentences.push(this.take(this.buffer.length, "end"));
        continue;
      }
      break;
    }
    return sentences.filter((sentence) => contentPattern.test(sentence.text));
  }

  /** The first sentence end in the buffer; "wait" when it depends on text that hasn't arrived. */
  private findBoundary(isFinal: boolean): FoundBoundary | "wait" | null {
    const text = this.buffer;
    let sawContent = false;
    for (let index = 0; index < text.length; index += 1) {
      const character = text[index];
      if (character === "\n") {
        if (sawContent) return { end: index, boundary: "line" };
        continue;
      }
      if (!terminators.has(character)) {
        if (!sawContent && contentPattern.test(character)) sawContent = true;
        continue;
      }

      // A run of terminators ("?!", "...") and then closing quotes or brackets.
      let runEnd = index;
      while (runEnd < text.length && terminators.has(text[runEnd])) runEnd += 1;
      while (runEnd < text.length && closers.has(text[runEnd])) runEnd += 1;
      if (!sawContent) {
        index = runEnd - 1;
        continue;
      }
      if (runEnd === text.length) {
        return isFinal ? { end: runEnd, boundary: "punctuation" } : "wait";
      }

      const next = text[runEnd];
      if (whitespacePattern.test(next)) {
        const isSingleDot = character === "." && !terminators.has(text[index + 1] ?? "");
        if (isSingleDot) {
          const word = wordBefore(text, index);
          if (titleAbbreviations.has(word)) {
            index = runEnd - 1;
            continue;
          }
          if (numberAbbreviations.has(word)) {
            const following = nextNonSpaceCharacter(text, runEnd);
            if (following === null) {
              if (!isFinal) return "wait";
            } else if (numberStartPattern.test(following)) {
              index = runEnd - 1;
              continue;
            }
          }
          if (/^\d{1,3}$/.test(text.slice(0, index).trim())) {
            index = runEnd - 1;
            continue;
          }
        }
        return { end: runEnd, boundary: "punctuation" };
      }
      if (character === "।" || character === "॥") return { end: runEnd, boundary: "punctuation" };
      // "2.5", "curzor.app", "kya?haan": not a sentence end.
      index = runEnd - 1;
    }
    return null;
  }

  private take(end: number, boundary: SentenceBoundary): Sentence {
    const piece = this.buffer.slice(0, end);
    const start = this.consumed;
    this.consume(end);
    return { text: piece.replace(/\s+/g, " ").trim(), start, end: start + end, boundary };
  }

  private consume(length: number): void {
    this.buffer = this.buffer.slice(length);
    this.consumed += length;
  }
}

/** The word right before a dot, lowercased without its own dots: "Rs" → "rs", "e.g" → "eg". */
function wordBefore(text: string, dotIndex: number): string {
  let start = dotIndex;
  while (start > 0 && wordCharacterPattern.test(text[start - 1])) start -= 1;
  return text.slice(start, dotIndex).toLowerCase().replace(/\./g, "");
}

function nextNonSpaceCharacter(text: string, from: number): string | null {
  for (let index = from; index < text.length; index += 1) {
    if (!whitespacePattern.test(text[index])) return text[index];
  }
  return null;
}

/** Where to cut a run that's too long: after the last comma (or ; :), else at the last space, else hard. */
function cutIndex(text: string): number {
  const window = text.slice(0, MAX_SENTENCE_LENGTH);
  const earliest = Math.floor(MAX_SENTENCE_LENGTH / 3);
  for (let index = window.length - 1; index > earliest; index -= 1) {
    if (",;:".includes(window[index]) && whitespacePattern.test(text[index + 1] ?? "")) return index + 1;
  }
  const lastSpace = window.lastIndexOf(" ");
  return lastSpace > earliest ? lastSpace : MAX_SENTENCE_LENGTH;
}
