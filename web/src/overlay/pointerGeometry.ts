// Pure geometry for the pointer overlay: where the cursor sits next to an
// element, and the arc it flies along. Coordinates are the overlay layer's
// (CSS pixels, y grows downward).

export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type Rect = { left: number; top: number; width: number; height: number };
/** The corner of the element the cursor sits at: below-right, below-left, above-right, above-left. */
export type Placement = "br" | "bl" | "tr" | "tl";

// Keep these in step with pointerOverlay.css (.cz-ptr-arrow and .cz-ptr-bubble).
/** The arrow's drawing box (the 26×30 artwork at 1.15×, sized for a demo video); its tip is at ARROW_TIP inside it. */
export const ARROW_SIZE: Size = { width: 30, height: 34.6 };
export const ARROW_TIP: Point = { x: 2.3, y: 2.3 };
/** The label bubble's near corner, relative to the tip (mirrored with the placement). */
export const BUBBLE_OFFSET: Point = { x: 23, y: 25 };
/** Room kept between the cursor group and the edge of the visible area. */
const EDGE_MARGIN = 6;

export function intersect(a: Rect, b: Rect): Rect | null {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.left + a.width, b.left + b.width);
  const bottom = Math.min(a.top + a.height, b.top + b.height);
  return right > left && bottom > top ? { left, top, width: right - left, height: bottom - top } : null;
}

export function area(rect: Rect | null): number {
  return rect ? rect.width * rect.height : 0;
}

export function offsetRect(rect: Rect, dx: number, dy: number): Rect {
  return { left: rect.left + dx, top: rect.top + dy, width: rect.width, height: rect.height };
}

export function sameRect(a: Rect | null, b: Rect | null, tolerance = 0.5): boolean {
  if (!a || !b) return a === b;
  return (
    Math.abs(a.left - b.left) <= tolerance &&
    Math.abs(a.top - b.top) <= tolerance &&
    Math.abs(a.width - b.width) <= tolerance &&
    Math.abs(a.height - b.height) <= tolerance
  );
}

function contains(outer: Rect, inner: Rect): boolean {
  return (
    inner.left >= outer.left &&
    inner.top >= outer.top &&
    inner.left + inner.width <= outer.left + outer.width &&
    inner.top + inner.height <= outer.top + outer.height
  );
}

function shrink(rect: Rect, by: number): Rect {
  return { left: rect.left + by, top: rect.top + by, width: Math.max(0, rect.width - by * 2), height: Math.max(0, rect.height - by * 2) };
}

/** The tip: just inside the element's corner, so it touches the element while the body sits outside it. */
function tipAt(target: Rect, placement: Placement): Point {
  const insetX = Math.min(16, target.width * 0.24);
  const insetY = Math.min(4, target.height * 0.15);
  const onRight = placement === "br" || placement === "tr";
  const below = placement === "br" || placement === "bl";
  return {
    x: onRight ? target.left + target.width - insetX : target.left + insetX,
    y: below ? target.top + target.height - insetY : target.top + insetY,
  };
}

/** The box the arrow and its bubble cover, for a tip and a placement. */
export function cursorGroupBox(tip: Point, placement: Placement, bubble: Size | null): Rect {
  // Worked out for "br" relative to the tip, then mirrored.
  let minX = -ARROW_TIP.x;
  let minY = -ARROW_TIP.y;
  let maxX = ARROW_SIZE.width - ARROW_TIP.x;
  let maxY = ARROW_SIZE.height - ARROW_TIP.y;
  if (bubble && bubble.width > 0) {
    maxX = Math.max(maxX, BUBBLE_OFFSET.x + bubble.width);
    maxY = Math.max(maxY, BUBBLE_OFFSET.y + bubble.height);
  }
  const flipX = placement === "bl" || placement === "tl";
  const flipY = placement === "tr" || placement === "tl";
  const left = flipX ? tip.x - maxX : tip.x + minX;
  const right = flipX ? tip.x - minX : tip.x + maxX;
  const top = flipY ? tip.y - maxY : tip.y + minY;
  const bottom = flipY ? tip.y - minY : tip.y + maxY;
  return { left, top, width: right - left, height: bottom - top };
}

/** How far to slide a span so it lies inside the bounds (aligned to the start if it can't fit). */
function slideInside(start: number, size: number, boundStart: number, boundSize: number): number {
  if (size >= boundSize || start < boundStart) return boundStart - start;
  const overflow = start + size - (boundStart + boundSize);
  return overflow > 0 ? -overflow : 0;
}

/**
 * Picks the corner for the cursor: below-right first, then below-left,
 * above-right, above-left, the first where the arrow and its bubble fit in
 * `bounds`. `keep` is tried first, so a cursor that has landed doesn't hop
 * between corners as the layout shifts. If nothing fits, the best corner is
 * slid inside the bounds.
 */
export function placeCursor(target: Rect, bounds: Rect, bubble: Size | null, keep?: Placement): { tip: Point; placement: Placement } {
  const inner = shrink(bounds, EDGE_MARGIN);
  const order: Placement[] = ["br", "bl", "tr", "tl"];
  if (keep) order.sort((a, b) => Number(b === keep) - Number(a === keep));
  let best: { tip: Point; placement: Placement; box: Rect; overlap: number } | null = null;
  for (const placement of order) {
    const tip = tipAt(target, placement);
    const box = cursorGroupBox(tip, placement, bubble);
    if (contains(inner, box)) return { tip, placement };
    const overlap = area(intersect(box, inner));
    if (!best || overlap > best.overlap) best = { tip, placement, box, overlap };
  }
  if (!best) return { tip: tipAt(target, "br"), placement: "br" };
  const dx = slideInside(best.box.left, best.box.width, inner.left, inner.width);
  const dy = slideInside(best.box.top, best.box.height, inner.top, inner.height);
  return { tip: { x: best.tip.x + dx, y: best.tip.y + dy }, placement: best.placement };
}

/**
 * Points along a gentle arc from `from` to `to` (a quadratic curve bowed
 * upward, like a hand lifting the pointer across), for keyframes.
 */
export function arcPoints(from: Point, to: Point, segments = 18): Point[] {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 1) return [from, to];
  let normalX = -dy / distance;
  let normalY = dx / distance;
  if (normalY > 0) {
    normalX = -normalX;
    normalY = -normalY;
  }
  const bow = Math.min(80, distance * 0.18);
  const control = { x: (from.x + to.x) / 2 + normalX * bow, y: (from.y + to.y) / 2 + normalY * bow };
  const points: Point[] = [];
  for (let index = 0; index <= segments; index += 1) {
    const t = index / segments;
    const a = (1 - t) * (1 - t);
    const b = 2 * (1 - t) * t;
    const c = t * t;
    points.push({ x: a * from.x + b * control.x + c * to.x, y: a * from.y + b * control.y + c * to.y });
  }
  return points;
}

/** Flight time grows a little with distance, so short hops stay snappy and long ones don't rush. */
export function flightDuration(distance: number): number {
  return Math.round(Math.min(680, Math.max(420, 360 + distance * 0.3)));
}
