// Offline checks of the reply marker stream parser (no Claude, no network).
// Run with `npm test`.

import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePointMarker, ReplyMarkerStreamParser, type ReplyStreamPiece } from "../markers/replyMarkers.js";

/** Feeds the text in chunks of `chunkSize` characters, like a streaming reply. */
function parseInChunks(text: string, chunkSize: number): ReplyStreamPiece[] {
  const parser = new ReplyMarkerStreamParser();
  const pieces: ReplyStreamPiece[] = [];
  for (let index = 0; index < text.length; index += chunkSize) pieces.push(...parser.feed(text.slice(index, index + chunkSize)));
  pieces.push(...parser.finish());
  return pieces;
}

function textOf(pieces: ReplyStreamPiece[]): string {
  return pieces.filter((piece) => piece.kind === "text").map((piece) => (piece as { text: string }).text).join("");
}

function markersOf(pieces: ReplyStreamPiece[]): string[] {
  return pieces.filter((piece) => piece.kind === "marker").map((piece) => (piece as { raw: string }).raw);
}

test("a marker split across every chunk size is found intact and stripped", () => {
  const reply = "The button up top. [[point:3,1,1420,245|Export]] Then save.";
  for (const chunkSize of [1, 2, 3, 5, 8, 13, 100]) {
    const pieces = parseInChunks(reply, chunkSize);
    assert.deepEqual(markersOf(pieces), ["[[point:3,1,1420,245|Export]]"], `chunk size ${chunkSize}`);
    assert.equal(textOf(pieces), "The button up top.  Then save.", `chunk size ${chunkSize}`);
  }
});

test("double brackets that aren't markers stay as text", () => {
  const reply = "In Obsidian, [[Daily note]] links work, and arr[[0]] is fine.";
  assert.equal(textOf(parseInChunks(reply, 4)), reply);
  assert.deepEqual(markersOf(parseInChunks(reply, 4)), []);
});

test("an unclosed point marker drops only itself, not the sentence after it", () => {
  const reply = "Look here. [[point:1,1,10,20|Export] Then click it.";
  const pieces = parseInChunks(reply, 3);
  assert.deepEqual(markersOf(pieces), []);
  assert.equal(textOf(pieces), "Look here.  Then click it.");
});

test("a marker broken by a line break drops only the marker line", () => {
  const reply = "Steps: [[step:add|Open Settings\nNext paragraph stays.";
  const pieces = parseInChunks(reply, 5);
  assert.deepEqual(markersOf(pieces), []);
  assert.equal(textOf(pieces), "Steps: \nNext paragraph stays.");
});

test("a step's text may hold single brackets", () => {
  const reply = "[[step:add|Click [Save] at the bottom|target=Save]] Done.";
  const pieces = parseInChunks(reply, 2);
  assert.deepEqual(markersOf(pieces), ["[[step:add|Click [Save] at the bottom|target=Save]]"]);
  assert.equal(textOf(pieces), " Done.");
});

test("a trailing single bracket is held, then released at the end", () => {
  const parser = new ReplyMarkerStreamParser();
  assert.deepEqual(parser.feed("array["), [{ kind: "text", text: "array" }]);
  assert.deepEqual(parser.finish(), [{ kind: "text", text: "[" }]);
});

test("point markers parse their numbers and label", () => {
  assert.deepEqual(parsePointMarker("[[point:3, 2, 14.5, 245|Figure 2.1]]"), {
    screenshotNumber: 3,
    displayNumber: 2,
    imageX: 14.5,
    imageY: 245,
    label: "Figure 2.1",
  });
  assert.equal(parsePointMarker("[[point:3,1,14|Missing y]]"), null);
});
