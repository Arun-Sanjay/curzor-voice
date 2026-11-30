// Prepared narration as text: where its markers are, where its sentences
// start, and what of it is actually spoken.
//
// A lesson turn's text goes through the same pipeline as Claude's replies
// (main.ts: ReplyMarkerStreamParser, then the whitespace tidying around
// removed markers, then text_delta). The app counts what the user heard in
// that marker-free text (`heardCharacterCount`), so pausing and resuming has
// to translate between the two:
//
//   raw:     "TCP starts slow. [[canvas:new board|Slow start]] It sends one segment. [[draw:node one|1 segment]] Then…"
//   spoken:  "TCP starts slow. It sends one segment. Then…"
//
// A sentence and the markers right after it are one segment: markers go
// right after the sentence that introduces each thing (the persona's rule),
// and the app draws them when the voice reaches that sentence. Resuming
// starts at a segment, so a drawing always comes back with its sentence.

import { ReplyMarkerStreamParser } from "./replyMarkers.js";

/** Every marker kind the reply pipeline knows ("[[lesson:" is the player's, Phase 6). */
const knownMarkerNames = ["point", "guide", "step", "canvas", "draw", "lesson"] as const;
export type NarrationMarkerName = (typeof knownMarkerNames)[number];

export type NarrationMarkerSpan = {
  name: NarrationMarkerName;
  /** The marker as written, "[[draw:node one|1 segment]]". */
  raw: string;
  start: number;
  end: number;
};

export type NarrationMarkerScan = {
  markers: NarrationMarkerSpan[];
  /** Things the stream would mangle: an unclosed marker, a stray "[[". */
  problems: string[];
};

/**
 * Finds the markers in a text the way the reply stream does: "[[name:" up to
 * the closing "]]" (and any "]" right after it, as in a label "a[0]"), all on
 * one line.
 */
export function scanNarrationMarkers(text: string): NarrationMarkerScan {
  const markers: NarrationMarkerSpan[] = [];
  const problems: string[] = [];
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const openingIndex = text.indexOf("[[", searchFrom);
    if (openingIndex === -1) break;
    const nameMatch = /^\[\[([a-z]+):/i.exec(text.slice(openingIndex, openingIndex + 12));
    const markerName = nameMatch?.[1].toLowerCase() as NarrationMarkerName | undefined;
    if (!markerName || !knownMarkerNames.includes(markerName)) {
      problems.push(`"${excerpt(text, openingIndex)}" has a "[[" that isn't a marker (it would be read out)`);
      searchFrom = openingIndex + 2;
      continue;
    }
    const closingIndex = text.indexOf("]]", openingIndex);
    const lineBreakIndex = text.indexOf("\n", openingIndex);
    if (closingIndex === -1 || (lineBreakIndex !== -1 && lineBreakIndex < closingIndex)) {
      problems.push(`"${excerpt(text, openingIndex)}" is a marker that never closes with "]]" on its line`);
      searchFrom = openingIndex + 2;
      continue;
    }
    let markerEndIndex = closingIndex + 2;
    while (text[markerEndIndex] === "]") markerEndIndex += 1;
    markers.push({ name: markerName, raw: text.slice(openingIndex, markerEndIndex), start: openingIndex, end: markerEndIndex });
    searchFrom = markerEndIndex;
  }
  return { markers, problems };
}

/** One sentence and the markers that follow it, as offsets in the raw text. */
export type NarrationSegment = {
  /** Where the segment starts: its first marker or word. */
  rawStart: number;
  /** Just after the sentence's last word and punctuation (before trailing markers and spaces). */
  rawSentenceEnd: number;
  /** Where the next segment starts (the text's length for the last one). */
  rawEnd: number;
};

/** Sentence-ending punctuation, then closing quotes or brackets, then a space (or the end). */
const sentenceEndPattern = /[.!?…]+["'”’)\]]*(?=\s|$)/y;

/**
 * Splits a narration into segments, each starting at a sentence. A line
 * break ends a sentence too (the speech player treats it the same way).
 */
export function splitNarrationIntoSegments(text: string): NarrationSegment[] {
  const { markers } = scanNarrationMarkers(text);
  const markerStartingAt = new Map(markers.map((marker) => [marker.start, marker]));
  const segments: NarrationSegment[] = [];
  let segmentStart = 0;
  let index = 0;

  /** From just after a sentence: its trailing spaces and markers belong to it; the next sentence starts after them. */
  const closeSegmentAt = (sentenceEndIndex: number) => {
    let nextStart = sentenceEndIndex;
    for (;;) {
      while (nextStart < text.length && /\s/.test(text[nextStart])) nextStart += 1;
      const trailingMarker = markerStartingAt.get(nextStart);
      if (!trailingMarker) break;
      nextStart = trailingMarker.end;
    }
    if (nextStart >= text.length) nextStart = text.length;
    segments.push({ rawStart: segmentStart, rawSentenceEnd: sentenceEndIndex, rawEnd: nextStart });
    segmentStart = nextStart;
    index = nextStart;
  };

  let sawWords = false;
  while (index < text.length) {
    const marker = markerStartingAt.get(index);
    if (marker) {
      index = marker.end;
      continue;
    }
    const character = text[index];
    if (character === "\n") {
      if (sawWords) {
        closeSegmentAt(index);
        sawWords = false;
        continue;
      }
      index += 1;
      continue;
    }
    sentenceEndPattern.lastIndex = index;
    const sentenceEndMatch = /[.!?…]/.test(character) ? sentenceEndPattern.exec(text) : null;
    if (sentenceEndMatch && sawWords) {
      closeSegmentAt(index + sentenceEndMatch[0].length);
      sawWords = false;
      continue;
    }
    if (!/\s/.test(character)) sawWords = true;
    index += 1;
  }
  if (segmentStart < text.length) {
    // The last sentence, without closing punctuation (or only markers).
    let sentenceEnd = text.length;
    while (sentenceEnd > segmentStart && /\s/.test(text[sentenceEnd - 1])) sentenceEnd -= 1;
    segments.push({ rawStart: segmentStart, rawSentenceEnd: sentenceEnd, rawEnd: text.length });
  }
  return segments;
}

/**
 * The text as the reply pipeline streams it: markers removed, and the spaces
 * and blank lines they leave tidied exactly as main.ts does
 * (handleReplyStreamPiece). heardCharacterCount counts in this text.
 */
export function spokenTextOf(rawText: string): string {
  const parser = new ReplyMarkerStreamParser();
  const pieces = [...parser.feed(rawText), ...parser.finish()];
  let streamedText = "";
  let previousPieceWasMarker = false;
  for (const piece of pieces) {
    if (piece.kind === "marker") {
      previousPieceWasMarker = true;
      continue;
    }
    let text = piece.text;
    if (previousPieceWasMarker) {
      if (/\s$/.test(streamedText)) text = text.replace(/^ +/, "");
      if (/\n\n$/.test(streamedText) || streamedText.length === 0) text = text.replace(/^\s+/, "");
      else if (/\n$/.test(streamedText)) text = text.replace(/^\s*\n/, "\n").replace(/^\n\s+/, "\n");
    }
    previousPieceWasMarker = false;
    streamedText += text;
  }
  // "[[lesson:…]]" markers are stripped like the others (replyMarkers.ts);
  // prepared narration never holds one anyway.
  return streamedText;
}

/** A segment with where it sits in the spoken text. */
export type SpokenNarrationSegment = NarrationSegment & {
  spokenStart: number;
  /** Just after the sentence's last word, in the spoken text. */
  spokenSentenceEnd: number;
};

export function mapNarrationSegments(rawText: string): SpokenNarrationSegment[] {
  return splitNarrationIntoSegments(rawText).map((segment) => ({
    ...segment,
    spokenStart: spokenTextOf(rawText.slice(0, segment.rawStart)).length,
    spokenSentenceEnd: spokenTextOf(rawText.slice(0, segment.rawSentenceEnd)).length,
  }));
}

/**
 * Where to carry on after the user heard `heardCharacterCount` characters of
 * the spoken text: the first sentence they didn't hear to its end. A sentence
 * cut off partway is said again from its start; one heard to the end isn't.
 * Returns null when everything was heard.
 */
export function findResumeSegmentIndex(segments: SpokenNarrationSegment[], heardCharacterCount: number): number | null {
  if (heardCharacterCount <= 0) return segments.length > 0 ? 0 : null;
  const resumeIndex = segments.findIndex((segment) => heardCharacterCount < segment.spokenSentenceEnd);
  return resumeIndex === -1 ? null : resumeIndex;
}

/**
 * Sentence-sized pieces for streaming a lesson turn as text_deltas: each
 * piece is one segment (a sentence and its markers), so the voice and the
 * canvas get the text the way they get a reply, and no marker is ever split.
 */
export function lessonTextDeltas(text: string): string[] {
  return splitNarrationIntoSegments(text)
    .map((segment) => text.slice(segment.rawStart, segment.rawEnd))
    .filter((piece) => piece.length > 0);
}

/** Words in the text without its markers (for validation: quiet about broken markers, which it reports itself). */
export function countSpokenWords(rawText: string): number {
  const { markers } = scanNarrationMarkers(rawText);
  let textWithoutMarkers = rawText;
  for (const marker of [...markers].reverse()) textWithoutMarkers = `${textWithoutMarkers.slice(0, marker.start)} ${textWithoutMarkers.slice(marker.end)}`;
  return textWithoutMarkers.split(/\s+/).filter(Boolean).length;
}

function excerpt(text: string, index: number): string {
  return text.slice(index, index + 50).replace(/\s+/g, " ");
}
