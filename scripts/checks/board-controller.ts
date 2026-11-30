// Offline checks of the board controller (web/src/board/boardController.ts):
// a realistic GST narration is streamed through the real reply-marker parser
// and every board marker is applied in order, as the turn player would.
//
//   server/node_modules/.bin/tsx scripts/checks/board-controller.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { rectsOverlap, type Rect } from "../../shared/canvas/canvasLayout";
import { ReplyMarkerStreamParser } from "../../shared/markers/replyMarkers";
import { createBoardController } from "../../web/src/board/boardController";

type Skeleton = Record<string, unknown> & { id: string; type: string };

/** The concept narration as a pack would write it: markers right after the sentence that introduces each thing. */
const gstNarration = [
  "[[canvas:new board flowchart down|GST on a bill]] Let's see how GST works on one bill.",
  "Ananya Stores is a shop in Karnataka. [[draw:node shop|Ananya Stores, Karnataka|color=blue]]",
  "It sells to a customer. [[draw:node customer|Customer|shape=ellipse]] [[draw:arrow shop>customer|sells]]",
  "The price is one thousand rupees. [[draw:node price|Price Rs 1,000]] [[draw:arrow customer>price|pays]]",
  "On top of the price, GST of eighteen percent is added. [[draw:node gst|GST 18%|color=orange]] [[draw:arrow price>gst|+ tax]] [[draw:highlight gst]]",
  "Same state? GST splits in two: CGST nine percent, ninety rupees, [[draw:node cgst|CGST 9% = Rs 90|color=green]] [[draw:arrow gst>cgst|same state]]",
  "and SGST nine percent, another ninety. [[draw:node sgst|SGST 9% = Rs 90|color=green]] [[draw:arrow gst>sgst|same state]] [[draw:group intra|Same state|cgst,sgst]]",
  "Other state? One tax, IGST eighteen percent, one hundred and eighty rupees. [[draw:node igst|IGST 18% = Rs 180, other state|color=purple]] [[draw:arrow gst>igst|other state]] [[draw:remove _h1]] [[draw:highlight igst]]",
  "Either way the customer pays eleven hundred and eighty. [[draw:note gst|Total Rs 1,180]] [[draw:edit customer|Customer in Karnataka]] [[draw:edit price>gst|+ 18% GST]]",
].join(" ");

/** The board markers, in order, as the stream parser hands them out (fed in small deltas, like a stream). */
function boardMarkersOf(text: string, deltaSize = 7): string[] {
  const parser = new ReplyMarkerStreamParser();
  const pieces = [];
  for (let index = 0; index < text.length; index += deltaSize) pieces.push(...parser.feed(text.slice(index, index + deltaSize)));
  pieces.push(...parser.finish());
  return pieces.flatMap((piece) => (piece.kind === "marker" && (piece.name === "canvas" || piece.name === "draw") ? [piece.raw] : []));
}

function skeletonsOf(controller: ReturnType<typeof createBoardController>): Skeleton[] {
  return controller.skeletons() as Skeleton[];
}

function rectOf(skeleton: Skeleton): Rect {
  return { x: Number(skeleton.x), y: Number(skeleton.y), width: Number(skeleton.width), height: Number(skeleton.height) };
}

/** Node and note boxes (not frames or highlights, which go around boxes on purpose). */
function boxesOf(skeletons: Skeleton[], nodeNames: string[]): Array<[string, Rect]> {
  const boxIds = new Set(nodeNames.map((name) => `curzor:${name}`));
  return skeletons
    .filter((skeleton) => boxIds.has(skeleton.id) || /^curzor:_n\d+$/.test(skeleton.id) || /^curzor:_i\d+$/.test(skeleton.id))
    .map((skeleton): [string, Rect] => [skeleton.id, rectOf(skeleton)]);
}

function assertNoOverlaps(boxes: Array<[string, Rect]>, context: string): void {
  for (let first = 0; first < boxes.length; first++) {
    for (let second = first + 1; second < boxes.length; second++) {
      assert.ok(!rectsOverlap(boxes[first][1], boxes[second][1]), `${context}: ${boxes[first][0]} overlaps ${boxes[second][0]}`);
    }
  }
}

function labelOf(skeletons: Skeleton[], id: string): string | undefined {
  const skeleton = skeletons.find((candidate) => candidate.id === id);
  return (skeleton?.label as { text?: string } | undefined)?.text;
}

test("the GST narration: every marker applies, ids stay put, boxes never overlap", () => {
  const markers = boardMarkersOf(gstNarration);
  assert.equal(markers.length, 21, `found ${markers.length} board markers`);
  const controller = createBoardController();
  let notifications = 0;
  controller.subscribe(() => notifications++);
  let previousIds = new Set<string>();
  for (const marker of markers) {
    const revisionBefore = controller.revision;
    assert.equal(controller.apply(marker), true, `applies: ${marker}`);
    assert.equal(controller.revision, revisionBefore + 1, `one revision per change: ${marker}`);
    const skeletons = skeletonsOf(controller);
    const ids = new Set(skeletons.map((skeleton) => skeleton.id));
    assert.equal(ids.size, skeletons.length, `ids are unique after ${marker}`);
    // Re-laid out after every marker, every element keeps its id (only removed ones go).
    const removed = marker === "[[draw:remove _h1]]" ? ["curzor:_h1"] : [];
    for (const id of previousIds) {
      if (!removed.includes(id) && id !== "curzor:_title") assert.ok(ids.has(id), `${id} is still there after ${marker}`);
    }
    assertNoOverlaps(boxesOf(skeletons, controller.summary().nodeNames), marker);
    previousIds = ids;
  }
  assert.equal(notifications, markers.length, "listeners hear every change");

  const summary = controller.summary();
  assert.deepEqual(summary, { open: true, title: "GST on a bill", nodeNames: ["shop", "customer", "price", "gst", "cgst", "sgst", "igst"] });
  const skeletons = skeletonsOf(controller);
  const ids = skeletons.map((skeleton) => skeleton.id);
  for (const expected of [
    "curzor:_title",
    "curzor:shop",
    "curzor:shop>customer",
    "curzor:customer>price",
    "curzor:price>gst",
    "curzor:gst>cgst",
    "curzor:gst>sgst",
    "curzor:gst>igst",
    "curzor:intra",
    "curzor:intra/title",
    "curzor:_h2",
    "curzor:_n3",
    "curzor:_n3/pointer",
  ]) {
    assert.ok(ids.includes(expected), `${expected} is drawn (have ${ids.join(", ")})`);
  }
  assert.ok(!ids.includes("curzor:_h1"), "the first highlight was removed");
  assert.equal(labelOf(skeletons, "curzor:customer"), "Customer in Karnataka", "the edit relabels the node");
  assert.equal(labelOf(skeletons, "curzor:price>gst"), "+ 18% GST", "the edit relabels the arrow");
  assert.equal(labelOf(skeletons, "curzor:_n3"), "Total Rs 1,180");
  const shop = skeletons.find((skeleton) => skeleton.id === "curzor:shop")!;
  assert.equal(shop.backgroundColor, "#a5d8ff", "color=blue");
  assert.equal(skeletons.find((skeleton) => skeleton.id === "curzor:customer")!.type, "ellipse", "shape=ellipse");
  // Flowchart down: each step sits below the one before it.
  const top = (id: string) => Number(skeletons.find((skeleton) => skeleton.id === id)!.y);
  assert.ok(top("curzor:shop") < top("curzor:customer") && top("curzor:customer") < top("curzor:price") && top("curzor:price") < top("curzor:gst") && top("curzor:gst") < top("curzor:cgst"), "top to bottom");
  assert.equal(top("curzor:cgst"), top("curzor:sgst"), "CGST and SGST share a rank");

  // The same narration always draws the same board.
  const replay = createBoardController();
  for (const marker of markers) replay.apply(marker);
  assert.deepEqual(replay.skeletons(), controller.skeletons(), "deterministic");
  assert.deepEqual(controller.skeletons(), controller.skeletons(), "stable between reads");

  // Carrying on after an interrupt replays held-back text: building blocks written again change nothing.
  for (const marker of markers.filter((raw) => /^\[\[draw:(node|arrow|note|group) /.test(raw) || raw === "[[draw:highlight igst]]")) {
    assert.equal(controller.apply(marker), true, `replay applies: ${marker}`);
  }
  // The replayed arrow labels written before the edit come back as written (a relabel), so put the edit back too.
  controller.apply("[[draw:edit price>gst|+ 18% GST]]");
  controller.apply("[[draw:edit customer|Customer in Karnataka]]");
  assert.deepEqual(controller.skeletons(), replay.skeletons(), "a replay draws nothing twice");
  const countBefore = controller.skeletons().length;
  assert.equal(controller.apply("[[draw:node shop|Ananya Stores, Karnataka|color=blue]]"), true);
  assert.equal(controller.skeletons().length, countBefore, "a node written again is the same node");
});

test("a node written again with the same text is no change at all", () => {
  const controller = createBoardController();
  controller.apply("[[canvas:new board|Flow]]");
  controller.apply("[[draw:node a|A]]");
  const revision = controller.revision;
  let heard = 0;
  controller.subscribe(() => heard++);
  assert.equal(controller.apply("[[draw:node a|A]]"), true);
  assert.equal(controller.revision, revision, "no revision");
  assert.equal(heard, 0, "no notification");
});

test("a just-opened board shows its title, where the layout puts it above the first box", () => {
  const controller = createBoardController();
  assert.deepEqual(controller.skeletons(), [], "nothing before a board opens");
  assert.equal(controller.apply("[[canvas:new board flowchart down|GST on a bill]]"), true);
  const titleOnly = skeletonsOf(controller);
  assert.deepEqual(titleOnly.map((skeleton) => skeleton.id), ["curzor:_title"]);
  controller.apply("[[draw:node shop|Ananya Stores]]");
  const title = skeletonsOf(controller).find((skeleton) => skeleton.id === "curzor:_title")!;
  assert.ok(Math.abs(Number(title.x) - Number(titleOnly[0].x)) < 0.01 && Math.abs(Number(title.y) - Number(titleOnly[0].y)) < 0.01, `title stays put (${title.x},${title.y})`);
  assert.equal(controller.apply("[[canvas:clear]]"), true);
  assert.deepEqual(skeletonsOf(controller).map((skeleton) => skeleton.id), ["curzor:_title"], "a cleared board keeps its title");
  assert.deepEqual(controller.summary(), { open: true, title: "GST on a bill", nodeNames: [] });
});

test("a draw marker before any board opens a default one (flowchart, top to bottom, no title)", () => {
  const controller = createBoardController();
  assert.equal(controller.apply("[[draw:node a|First]]"), true);
  assert.equal(controller.apply("[[draw:node b|Second]]"), true);
  assert.equal(controller.apply("[[draw:arrow a>b]]"), true);
  assert.deepEqual(controller.summary(), { open: true, title: null, nodeNames: ["a", "b"] });
  const skeletons = skeletonsOf(controller);
  assert.ok(!skeletons.some((skeleton) => skeleton.id === "curzor:_title"), "no title");
  const a = skeletons.find((skeleton) => skeleton.id === "curzor:a")!;
  const b = skeletons.find((skeleton) => skeleton.id === "curzor:b")!;
  assert.ok(Number(b.y) > Number(a.y) + Number(a.height), "b is below a");
  // A marker that can't apply doesn't open a board.
  const fresh = createBoardController();
  assert.equal(fresh.apply("[[draw:edit nothing|x]]"), false);
  assert.equal(fresh.summary().open, false);
  assert.equal(fresh.revision, 0);
});

test("only the board background exists on the web", () => {
  const controller = createBoardController();
  for (const raw of ["[[canvas:new screenshot 3|Errors]]", "[[canvas:new live|Live]]", "[[canvas:open 1]]", "[[draw:circle 3,1,10,10,50,50|There]]", "[[point:dash.sales-invoice|Sales Invoice]]", "[[canvas:bogus]]", "hello", "[[draw:node Bad Name!|x]]"]) {
    assert.equal(controller.apply(raw), false, `refused: ${raw}`);
  }
  assert.equal(controller.revision, 0, "nothing changed");
  assert.equal(controller.apply("  [[canvas:new board tree|Parties]]  "), true, "surrounding spaces are fine");
  assert.equal(controller.apply("[[draw:circle 3,1,10,10,50,50|There]]"), false, "marks still refused with a board open");
});

test("close, clear, layout and a new board", () => {
  const controller = createBoardController();
  assert.equal(controller.apply("[[canvas:close]]"), false, "nothing to close");
  assert.equal(controller.apply("[[canvas:clear]]"), false, "nothing to clear");
  controller.apply("[[canvas:new board|First]]");
  controller.apply("[[draw:node a|A]]");
  controller.apply("[[draw:node b|B|under=a]]");
  assert.equal(controller.apply("[[canvas:layout tree]]"), true);
  const tree = skeletonsOf(controller);
  assert.ok(tree.some((skeleton) => skeleton.id === "curzor:a>b" && skeleton.type === "line"), "a tree draws its connecting line");
  assert.equal(controller.apply("[[canvas:new board compare|Sales vs Purchase]]"), true);
  assert.deepEqual(controller.summary().nodeNames, [], "a new board starts empty");
  controller.apply("[[draw:column sales|Sales Invoice]]");
  controller.apply("[[draw:column purchase|Purchase Bill]]");
  controller.apply("[[draw:item sales|You sell]]");
  controller.apply("[[draw:item purchase|You buy]]");
  controller.apply("[[draw:item sales|you sell]]");
  const compare = skeletonsOf(controller);
  const items = compare.filter((skeleton) => /^curzor:_i\d+$/.test(skeleton.id));
  assert.equal(items.length, 2, "an item written again is the same item");
  assert.equal(Number(items[0].y), Number(items[1].y), "rows line up");
  assertNoOverlaps(boxesOf(compare, controller.summary().nodeNames), "compare");
  assert.equal(controller.apply("[[canvas:close]]"), true);
  assert.deepEqual(controller.summary(), { open: false, title: null, nodeNames: [] });
  assert.deepEqual(controller.skeletons(), []);
  controller.apply("[[canvas:new board|Again]]");
  controller.apply("[[draw:node a|A]]");
  const revision = controller.revision;
  controller.clear();
  assert.equal(controller.revision, revision + 1);
  assert.deepEqual(controller.summary(), { open: false, title: null, nodeNames: [] });
  controller.clear();
  assert.equal(controller.revision, revision + 1, "clearing an empty board is no change");
});

test("arrows: styles, repeated messages in a sequence (~2), and removal by name", () => {
  const controller = createBoardController();
  controller.apply("[[canvas:new board sequence|Handshake]]");
  for (const raw of ["[[draw:node client|Client]]", "[[draw:node server|Server]]", "[[draw:arrow client>server|SYN]]", "[[draw:arrow server>client|SYN-ACK]]", "[[draw:arrow client>server|ACK]]"]) {
    assert.equal(controller.apply(raw), true, raw);
  }
  const messages = skeletonsOf(controller).filter((skeleton) => skeleton.type === "arrow").map((skeleton) => skeleton.id);
  assert.deepEqual(messages, ["curzor:client>server", "curzor:server>client", "curzor:client>server~2"]);
  assert.equal(controller.apply("[[draw:arrow client>server~2|ACK!]]"), true, "named by ~2");
  assert.equal(labelOf(skeletonsOf(controller), "curzor:client>server~2"), "ACK!");
  assert.equal(skeletonsOf(controller).filter((skeleton) => skeleton.type === "arrow").length, 3, "relabelled, not added");
  assert.equal(controller.apply("[[draw:remove client>server~2]]"), true);
  assert.equal(controller.apply("[[draw:remove client>server~2]]"), false, "already gone");

  const flow = createBoardController();
  flow.apply("[[canvas:new board|Styles]]");
  for (const raw of ["[[draw:node a|A]]", "[[draw:node b|B]]", "[[draw:node c|C]]", "[[draw:arrow a<>b|both ways]]", "[[draw:arrow b-c]]"]) flow.apply(raw);
  const both = skeletonsOf(flow).find((skeleton) => skeleton.id === "curzor:a>b")!;
  assert.equal(both.startArrowhead, "arrow");
  assert.equal(both.endArrowhead, "arrow");
  assert.equal(skeletonsOf(flow).find((skeleton) => skeleton.id === "curzor:b>c")!.type, "line", "a-b is a plain line");
  assert.equal(flow.apply("[[draw:arrow a>b|one way now]]"), true, "the same pair written again restyles it");
  assert.equal(skeletonsOf(flow).find((skeleton) => skeleton.id === "curzor:a>b")!.startArrowhead, undefined);
  // Removing a node takes its arrows, notes and highlight with it, and it leaves its group.
  for (const raw of ["[[draw:note c|Last]]", "[[draw:highlight c]]", "[[draw:group g|Pair|b,c]]"]) flow.apply(raw);
  assert.equal(flow.apply("[[draw:remove c]]"), true);
  const left = skeletonsOf(flow).map((skeleton) => skeleton.id);
  assert.ok(!left.some((id) => id.includes("curzor:c") || id === "curzor:b>c" || /^curzor:_[nh]\d/.test(id)), `left: ${left.join(", ")}`);
  assert.ok(left.includes("curzor:g"), "the group keeps its other member");
  assert.equal(flow.apply("[[draw:remove nothing]]"), false);
});

test("subscribe and unsubscribe", () => {
  const controller = createBoardController();
  let heard = 0;
  const unsubscribe = controller.subscribe(() => heard++);
  controller.apply("[[canvas:new board|One]]");
  unsubscribe();
  controller.apply("[[draw:node a|A]]");
  assert.equal(heard, 1);
  // A listener that throws doesn't stop the change or the others.
  let reached = false;
  controller.subscribe(() => {
    throw new Error("broken view");
  });
  controller.subscribe(() => (reached = true));
  const originalError = console.error;
  console.error = () => {};
  try {
    assert.equal(controller.apply("[[draw:node b|B]]"), true);
  } finally {
    console.error = originalError;
  }
  assert.ok(reached);
});
