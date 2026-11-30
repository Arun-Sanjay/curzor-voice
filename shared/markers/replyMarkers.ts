// Reply markers: invisible instructions Claude writes inside its reply.
//
//   [[point:…]]   point at a spot on screen (below)
//   [[guide:…]]   start a Quick Step Guide list    (grammar in guideMarkers.ts)
//   [[step:…]]    add, edit or remove a guide step
//   [[canvas:…]]  open, lay out or close a drawing   (grammar in canvasMarkers.ts)
//   [[draw:…]]    add a building block to the drawing
//   [[show:…]]    (Curzor Voice, web) switch the workspace: [[show:board]], [[show:practice]]
//   [[lesson:…]]  move a playing lesson on: passed, retry, struggle, resume, skip
//                 (grammar in lessons/lessonPlayer.ts; collected per reply and
//                 applied by the lesson player once the reply has ended)
//
// The bridge strips every marker from the stream (never shown, spoken or
// saved) and acts on it at its place in the text. Markers replaced tool calls
// because Claude batched parallel tool calls and lost work between them; a
// marker sits inside the one continuous reply and can't be batched.
//
// Point markers: how Claude points while it talks.
//
// Claude writes its normal reply and puts a marker right after each sentence
// that mentions a spot on the user's screen:
//
//   The diagram on the right shows the loop. [[point:3,1,1420,245|Figure 2.1]] Sensors take in…
//                                                    │ │ │    │   └ label shown by the pointer
//                                                    │ │ └────┴ x, y in that display's image pixels
//                                                    │ └ display (1 = the cursor's)
//                                                    └ screenshot number (from this turn)
//
// The bridge strips markers from the stream (they're never shown, spoken or
// saved) and emits a point_at event at the marker's place in the text; the
// app moves the pointer when the voice reaches that place.
//
// Why not a tool: point_at used to be a tool, and Claude often batched several
// calls in parallel with no text between them. Only the first could be used,
// and the sentences meant to go between them were lost. A marker can't be
// batched: it sits inside the one continuous reply. (Clicky, the reference
// app, uses a single [POINT:x,y:label] tag at the end of a reply; markers are
// that idea, allowed after every sentence.)

import { parseDrawMarker } from "./canvasMarkers.js";

export type PointMarker = {
  screenshotNumber: number;
  displayNumber: number;
  imageX: number;
  imageY: number;
  label: string;
};

/** A marker's kind is the word after "[[". */
export type ReplyMarkerName = "point" | "guide" | "step" | "canvas" | "draw" | "lesson" | "show";

export type ReplyStreamPiece =
  | { kind: "text"; text: string }
  /** A complete marker; parse it with parsePointMarker, parseGuideMarker, parseCanvasMarker/parseDrawMarker or parseLessonMarker. */
  | { kind: "marker"; name: ReplyMarkerName; raw: string };

type MarkerOpening = {
  name: ReplyMarkerName;
  opening: string;
  maximumLength: number;
  /** A drawing mark written without "draw:" (below). */
  withoutDrawPrefix?: true;
};

const markerOpenings: MarkerOpening[] = [
  // A point marker is short; past this, "[[point:" wasn't a marker after all.
  { name: "point", opening: "[[point:", maximumLength: 160 },
  // Guide markers carry a step's text.
  { name: "guide", opening: "[[guide:", maximumLength: 400 },
  { name: "step", opening: "[[step:", maximumLength: 800 },
  // Canvas markers (canvasMarkers.ts): a title, or a label and a few numbers.
  { name: "canvas", opening: "[[canvas:", maximumLength: 300 },
  { name: "draw", opening: "[[draw:", maximumLength: 600 },
  // Lesson markers (Phase 6): a struggle carries a concept and a sentence or two.
  { name: "lesson", opening: "[[lesson:", maximumLength: 600 },
  // Curzor Voice (web): switch the workspace, [[show:board]] or [[show:practice]].
  { name: "show", opening: "[[show:", maximumLength: 40 },
  // Screenshot marks without "draw:" ([[box 5,1,925,230,1075,290|Start state]]).
  // On 2026-11-12 Sonnet wrote all 15 marks of a live drawing this way and
  // nothing was drawn (the markers were read aloud instead). Such a marker
  // is repaired when it parses with "draw:" put back; one that doesn't look
  // like a mark at all ("[[line integrals]]", a wiki link) stays text.
  ...["box", "circle", "line", "label", "arrow-to"].map((verb): MarkerOpening => ({ name: "draw", opening: `[[${verb} `, maximumLength: 600, withoutDrawPrefix: true })),
];
const markerClosing = "]]";
/** A prefix-less mark that is clearly a drawing attempt: the verb, then a screenshot and a display number. */
const prefixlessMarkShape = /^\[\[(?:box|circle|line|label|arrow-to) +\d+ *, *\d+ *,/;
const markerPattern = /^\[\[point:\s*(\d+)\s*,\s*(\d+)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\|\s*([^\]]{1,40}?)\s*\]\]$/;

export function parsePointMarker(rawMarker: string): PointMarker | null {
  const match = markerPattern.exec(rawMarker);
  if (!match) return null;
  return {
    screenshotNumber: Number(match[1]),
    displayNumber: Number(match[2]),
    imageX: Number(match[3]),
    imageY: Number(match[4]),
    label: match[5],
  };
}

/**
 * Where a marker that can't be completed ends, or null if it may still be fine.
 * Only looks before `closingIndex` (-1: no closing yet).
 */
function findBrokenMarkerEnd(candidate: string, markerName: ReplyMarkerName, closingIndex: number): number | null {
  const searchEnd = closingIndex === -1 ? candidate.length : closingIndex;
  const lineBreakIndex = candidate.indexOf("\n");
  if (lineBreakIndex !== -1 && lineBreakIndex < searchEnd) return lineBreakIndex;
  if (markerName === "point") {
    const loneBracketIndex = candidate.indexOf("]");
    if (loneBracketIndex !== -1 && loneBracketIndex < searchEnd && loneBracketIndex + 1 < candidate.length && candidate[loneBracketIndex + 1] !== "]") {
      return loneBracketIndex + 1;
    }
  }
  return null;
}

/**
 * Splits streamed reply text into text and markers, in order. Text passes
 * through at once; only something that could be the start of a marker is
 * held until it's complete (or clearly isn't one).
 */
export class ReplyMarkerStreamParser {
  private pendingText = "";
  /** The marker being read was written "[[[…": its matching extra "]" goes too. */
  private hasDroppedExtraOpeningBracket = false;

  feed(textDelta: string): ReplyStreamPiece[] {
    this.pendingText += textDelta;
    return this.drain(false);
  }

  /** At the end of the reply: whatever is still held back is plain text. */
  finish(): ReplyStreamPiece[] {
    return this.drain(true);
  }

  private drain(isEndOfReply: boolean): ReplyStreamPiece[] {
    const pieces: ReplyStreamPiece[] = [];
    const emitText = (text: string) => {
      if (text.length === 0) return;
      const lastPiece = pieces[pieces.length - 1];
      if (lastPiece?.kind === "text") lastPiece.text += text;
      else pieces.push({ kind: "text", text });
    };

    while (this.pendingText.length > 0) {
      const openingIndex = this.pendingText.indexOf("[[");
      if (openingIndex === -1) {
        // Hold a trailing "[" in case the next delta makes it "[[".
        const holdsBracket = !isEndOfReply && this.pendingText.endsWith("[");
        emitText(holdsBracket ? this.pendingText.slice(0, -1) : this.pendingText);
        this.pendingText = holdsBracket ? "[" : "";
        break;
      }

      emitText(this.pendingText.slice(0, openingIndex));
      const candidate = this.pendingText.slice(openingIndex);
      const canStartMarker = (text: string) => markerOpenings.some(({ opening }) => text.startsWith(opening) || opening.startsWith(text));

      // "[[[draw:…": one bracket too many (1 of 19 replays of a long live
      // drawing lost a mark this way). Drop it and read the marker.
      if (candidate.startsWith("[[[")) {
        const withoutExtraBracket = candidate.slice(1);
        if (markerOpenings.some(({ opening }) => withoutExtraBracket.startsWith(opening))) {
          console.error(`[marker] repaired an extra "[": ${withoutExtraBracket.slice(0, 80)}`);
          this.hasDroppedExtraOpeningBracket = true;
          this.pendingText = withoutExtraBracket;
          continue;
        }
        if (!isEndOfReply && canStartMarker(withoutExtraBracket)) {
          this.pendingText = candidate; // "[[[dr": wait for more
          break;
        }
        emitText("[");
        this.pendingText = withoutExtraBracket;
        continue;
      }

      const matchedOpening = markerOpenings.find(({ opening }) => candidate.startsWith(opening));
      if (!canStartMarker(candidate)) {
        // "[[" that isn't a marker (code, wiki-style links): plain text.
        emitText("[[");
        this.pendingText = candidate.slice(2);
        continue;
      }
      /** "[[line integrals]]": a prefix-less opening that turned out not to be a mark. Text, read on from after "[[". */
      const isTextNotMark = (markerText: string) => matchedOpening?.withoutDrawPrefix === true && !prefixlessMarkShape.test(markerText);

      const closingIndex = candidate.indexOf(markerClosing);
      const maximumLength = matchedOpening?.maximumLength ?? 160;
      // A marker is one line, and a point marker's label can't hold "]", so a
      // line break (or, in a point marker, a lone "]") before the closing
      // means Claude never finished it. Drop just the broken marker and keep
      // the text after it; holding on would swallow the next sentence.
      if (matchedOpening) {
        const brokenMarkerEndIndex = findBrokenMarkerEnd(candidate, matchedOpening.name, closingIndex);
        if (brokenMarkerEndIndex !== null) {
          if (isTextNotMark(candidate.slice(0, brokenMarkerEndIndex))) {
            emitText("[[");
            this.pendingText = candidate.slice(2);
            continue;
          }
          console.error(`[marker] dropped a broken marker: ${candidate.slice(0, brokenMarkerEndIndex).slice(0, 120)}`);
          this.hasDroppedExtraOpeningBracket = false;
          this.pendingText = candidate.slice(brokenMarkerEndIndex);
          continue;
        }
      }
      if (closingIndex === -1) {
        if (!isEndOfReply && candidate.length <= maximumLength) {
          this.pendingText = candidate; // wait for more
          break;
        }
        if (isTextNotMark(candidate)) {
          emitText("[[");
          this.pendingText = candidate.slice(2);
          continue;
        }
        // Never completed: drop an obvious marker attempt (logged), keep anything else as text.
        if (matchedOpening) console.error(`[marker] dropped an unfinished marker: ${candidate.slice(0, 120)}`);
        else emitText(candidate);
        this.hasDroppedExtraOpeningBracket = false;
        this.pendingText = "";
        break;
      }
      if (!matchedOpening) {
        // "[[p]]": closed before it could match an opening, so not a marker.
        emitText("[[");
        this.pendingText = candidate.slice(2);
        continue;
      }

      // A label ending in "]" ("a[0]") puts a third bracket before the closing
      // pair: the marker ends at the last "]" of the run, not the first two.
      let markerEndIndex = closingIndex + markerClosing.length;
      while (candidate[markerEndIndex] === "]") markerEndIndex += 1;
      if (markerEndIndex === candidate.length && !isEndOfReply && candidate[markerEndIndex - 1] === "]") {
        this.pendingText = candidate; // the run of "]" may go on in the next delta
        break;
      }
      let rawMarker = candidate.slice(0, markerEndIndex);
      this.pendingText = candidate.slice(markerEndIndex);
      if (this.hasDroppedExtraOpeningBracket) {
        // "[[[draw:…]]]": the extra closing bracket goes with the extra opening one.
        if (rawMarker.endsWith("]]]")) rawMarker = rawMarker.slice(0, -1);
        this.hasDroppedExtraOpeningBracket = false;
      }
      if (matchedOpening.withoutDrawPrefix) {
        const markerWithPrefix = `[[draw:${rawMarker.slice(2)}`;
        if (parseDrawMarker(markerWithPrefix)) {
          console.error(`[marker] repaired a drawing marker written without "draw:": ${rawMarker.slice(0, 80)}`);
          pieces.push({ kind: "marker", name: "draw", raw: markerWithPrefix });
        } else if (prefixlessMarkShape.test(rawMarker)) {
          // A mark that doesn't parse: still never shown or read aloud.
          console.error(`[marker] dropped a malformed drawing marker: ${rawMarker.slice(0, 120)}`);
        } else {
          emitText("[[");
          this.pendingText = candidate.slice(2);
        }
        continue;
      }
      pieces.push({ kind: "marker", name: matchedOpening.name, raw: rawMarker });
    }
    return pieces;
  }
}
