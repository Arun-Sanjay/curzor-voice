// Checks the pointer overlay's pure geometry (web/src/overlay/pointerGeometry.ts):
// which corner the cursor takes near each edge, that the arrow and its
// label always stay inside the visible area, and the flight arc.
//
//   server/node_modules/.bin/tsx scripts/checks/engine-pointerGeometry.ts

import { arcPoints, cursorGroupBox, flightDuration, placeCursor } from "../../web/src/overlay/pointerGeometry";
import type { Placement, Rect, Size } from "../../web/src/overlay/pointerGeometry";

let failures = 0;
function check(name: string, passed: boolean, detail = ""): void {
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? `\n        ${detail}` : ""}`);
}

const bounds: Rect = { left: 0, top: 0, width: 1000, height: 640 };
const bubble: Size = { width: 120, height: 32 };
const inside = (box: Rect): boolean => box.left >= 0 && box.top >= 0 && box.left + box.width <= bounds.width && box.top + box.height <= bounds.height;

function expectCorner(name: string, target: Rect, expected: Placement, label: Size | null = bubble): void {
  const { tip, placement } = placeCursor(target, bounds, label);
  const box = cursorGroupBox(tip, placement, label);
  check(`${name}: ${expected}`, placement === expected, `got ${placement}`);
  check(`${name}: arrow and label inside the visible area`, inside(box), JSON.stringify(box));
  const touches = tip.x >= target.left && tip.x <= target.left + target.width && tip.y >= target.top && tip.y <= target.top + target.height;
  check(`${name}: the tip touches the element`, touches, JSON.stringify({ tip, target }));
}

expectCorner("middle of the screen", { left: 300, top: 200, width: 200, height: 48 }, "br");
expectCorner("near the right edge", { left: 860, top: 200, width: 120, height: 40 }, "bl");
expectCorner("near the bottom", { left: 300, top: 590, width: 200, height: 40 }, "tr");
expectCorner("bottom-right corner", { left: 860, top: 590, width: 120, height: 40 }, "tl");
expectCorner("no label, near the right edge (the arrow alone fits)", { left: 900, top: 200, width: 60, height: 40 }, "br", null);

{
  const kept = placeCursor({ left: 300, top: 200, width: 200, height: 48 }, bounds, bubble, "bl");
  check("a landed cursor keeps its corner while it still fits", kept.placement === "bl", kept.placement);
}
{
  const wide: Size = { width: 1400, height: 32 };
  const target: Rect = { left: 400, top: 300, width: 100, height: 40 };
  const { tip, placement } = placeCursor(target, bounds, wide);
  const box = cursorGroupBox(tip, placement, wide);
  check("a label wider than the screen: slid to the left edge", box.left >= 0 && box.top >= 0, JSON.stringify(box));
}
{
  const from = { x: 100, y: 400 };
  const to = { x: 700, y: 400 };
  const points = arcPoints(from, to, 18);
  const middle = points[9];
  check("arc: 19 points from start to end", points.length === 19 && points[0].x === from.x && points[18].x === to.x && points[18].y === to.y);
  check("arc: bows upward across the screen (about 40 px over 600 px)", middle.y <= 400 - 30 && middle.y >= 400 - 60, JSON.stringify(middle));
  const down = arcPoints({ x: 100, y: 100 }, { x: 600, y: 500 }, 10);
  const straightY = 100 + (down[5].x - 100) * 0.8;
  check("arc: a diagonal move bows above the straight line", down[5].y < straightY, JSON.stringify(down[5]));
  check("arc: no movement, no arc", arcPoints(from, from).length === 2);
}
check("flight time stays between 420 and 680 ms", flightDuration(0) === 420 && flightDuration(5000) === 680 && flightDuration(600) === 540, `${flightDuration(0)} ${flightDuration(600)} ${flightDuration(5000)}`);

console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
process.exitCode = failures > 0 ? 1 : 0;
