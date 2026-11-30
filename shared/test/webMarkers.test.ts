// Curzor Voice additions to the ported marker parser: [[show:…]] and the
// web form of [[point:TARGET_ID|Label]], including splits across deltas.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ReplyMarkerStreamParser, type ReplyStreamPiece } from "../markers/replyMarkers.js";

function parseInChunks(text: string, chunkSize: number): ReplyStreamPiece[] {
  const parser = new ReplyMarkerStreamParser();
  const pieces: ReplyStreamPiece[] = [];
  for (let index = 0; index < text.length; index += chunkSize) pieces.push(...parser.feed(text.slice(index, index + chunkSize)));
  pieces.push(...parser.finish());
  return pieces;
}

const sample = "ಮೊದಲು Sales Invoice ತೆರೆಯೋಣ. [[show:practice]] ನೀಲಿ arrow ನೋಡಿ. [[point:dash.sales-invoice|Sales Invoice]] ಸರಿ!";

test("show and web point markers are found intact at every chunk size", () => {
  for (let chunkSize = 1; chunkSize <= sample.length; chunkSize += 1) {
    const pieces = parseInChunks(sample, chunkSize);
    const markers = pieces.filter((piece) => piece.kind === "marker");
    assert.deepEqual(markers, [
      { kind: "marker", name: "show", raw: "[[show:practice]]" },
      { kind: "marker", name: "point", raw: "[[point:dash.sales-invoice|Sales Invoice]]" },
    ], `chunk size ${chunkSize}`);
    const text = pieces.filter((piece) => piece.kind === "text").map((piece) => (piece.kind === "text" ? piece.text : "")).join("");
    assert.ok(!text.includes("[["), `no marker text leaks at chunk size ${chunkSize}`);
  }
});
