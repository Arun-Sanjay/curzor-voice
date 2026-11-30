// Moves the pointer overlay's parts (PointerOverlay.tsx renders them). Each
// animation frame it measures the target element and the container, which
// costs a few rect reads, and writes styles only when something changed:
//   - a new target: scroll it into view if needed, then the cursor flies
//     there along an arc (from where it is, or from the learner's mouse),
//     lands with a small tap, and the ring and label pop in;
//   - the same target moved (layout, scrolling, resizing): follow it;
//   - tone "mistake": the ring and bubble turn red (CSS) and shake once;
//   - the element is missing or scrolled out of sight: fade out in place.
// Motion uses the Web Animations API on transforms, so it stays smooth while
// the page is busy. prefers-reduced-motion: no flight, pulse or shake.

import { arcPoints, area, flightDuration, intersect, offsetRect, placeCursor, sameRect } from "./pointerGeometry";
import type { Placement, Point, Rect, Size } from "./pointerGeometry";

export type PointerTone = "guide" | "mistake";
export type PointerProps = { targetId: string | null; label: string | null; tone: PointerTone };

/** The overlay's DOM parts (read on every frame, since React may replace them). */
export type PointerParts = {
  layer(): HTMLElement | null;
  ring(): HTMLElement | null;
  ringShake(): HTMLElement | null;
  cursor(): HTMLElement | null;
  cursorShake(): HTMLElement | null;
  lift(): HTMLElement | null;
  bubble(): HTMLElement | null;
};

export interface PointerMotion {
  /** Props changed: make sure frames are running. */
  wake(): void;
  /** The learner's mouse, in client coordinates (the cursor flies out from it the first time). */
  noteMouse(clientX: number, clientY: number): void;
  dispose(): void;
}

type Geometry = {
  /** The visible part of the element, in layer coordinates. */
  target: Rect;
  /** The container's visible area, in layer coordinates. */
  bounds: Rect;
  /** How much of the element is visible (0…1). */
  visibleFraction: number;
};

const RING_PADDING = 6;
/** A missing element gets this long to come back (a re-render) before the pointer fades. */
const MISSING_GRACE_MS = 180;
/** Look the element up again this often, in case the app replaced it. */
const REQUERY_MS = 400;
/** A pointer that faded this recently flies on from where it faded. */
const RECENT_HIDE_MS = 1200;
const MOUSE_FRESH_MS = 10000;
/** Less of the element than this on screen counts as out of sight. */
const MIN_VISIBLE_FRACTION = 0.35;
/** A follow move longer than this glides instead of jumping. */
const GLIDE_OVER_PX = 40;
/** Room kept around an element scrolled into view, for the ring, the cursor and its label. */
const SCROLL_ROOM = { x: 24, y: 64 };

/** Which way the arrow points, per corner (used for the landing tap). */
const POINTING: Record<Placement, Point> = { br: { x: -1, y: -1 }, bl: { x: 1, y: -1 }, tr: { x: -1, y: 1 }, tl: { x: 1, y: 1 } };

function translate(point: Point): string {
  return `translate3d(${point.x.toFixed(2)}px, ${point.y.toFixed(2)}px, 0)`;
}

function toRect(box: DOMRect): Rect {
  return { left: box.left, top: box.top, width: box.width, height: box.height };
}

function findTargetElement(container: HTMLElement, targetId: string): HTMLElement | null {
  const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(targetId) : targetId.replace(/["\\]/g, "\\$&");
  const matches = container.querySelectorAll<HTMLElement>(`[data-curzor-id="${escaped}"]`);
  // The first one that is actually laid out (a hidden copy has no size).
  for (const match of matches) {
    const box = match.getBoundingClientRect();
    if (box.width > 0 && box.height > 0) return match;
  }
  return null;
}

/** Ancestors between the element and the container that clip it (scroll areas). */
function findClipAncestors(element: HTMLElement, container: HTMLElement): HTMLElement[] {
  const clips: HTMLElement[] = [];
  for (let node = element.parentElement; node && node !== container; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.overflowX !== "visible" || style.overflowY !== "visible") clips.push(node);
  }
  return clips;
}

function readRadius(element: HTMLElement): number {
  const radius = Number.parseFloat(getComputedStyle(element).borderTopLeftRadius);
  if (!Number.isFinite(radius) || radius <= 0) return 6;
  return Math.min(radius, element.getBoundingClientRect().height / 2);
}

function inWindow(element: HTMLElement): boolean {
  const box = element.getBoundingClientRect();
  return box.top >= 0 && box.left >= 0 && box.bottom <= window.innerHeight && box.right <= window.innerWidth;
}

function canScroll(node: HTMLElement): boolean {
  return node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1;
}

/** The element is on screen with room around it for the ring and the cursor (or nothing could make room). */
function hasRoom(geometry: Geometry, scrollers: HTMLElement[]): boolean {
  const { target, bounds } = geometry;
  const roomy =
    target.left - SCROLL_ROOM.x >= bounds.left &&
    target.top - SCROLL_ROOM.y >= bounds.top &&
    target.left + target.width + SCROLL_ROOM.x <= bounds.left + bounds.width &&
    target.top + target.height + SCROLL_ROOM.y <= bounds.top + bounds.height;
  return roomy || !scrollers.some(canScroll);
}

/** scrollIntoView with room around the element: scroll-margin is read when the scroll starts, then put back. */
function scrollIntoViewWithRoom(element: HTMLElement, smooth: boolean): void {
  const previous = element.style.scrollMargin;
  element.style.scrollMargin = `${SCROLL_ROOM.y}px ${SCROLL_ROOM.x}px`;
  try {
    element.scrollIntoView({ block: "nearest", inline: "nearest", behavior: smooth ? "smooth" : "auto" });
  } finally {
    element.style.scrollMargin = previous;
  }
}

export function createPointerMotion(options: {
  container: () => HTMLElement | null;
  props: () => PointerProps;
  parts: PointerParts;
  /** The layer is not inside the current container (the app re-created it): render into the new one. */
  onContainerChanged?: () => void;
}): PointerMotion {
  const { parts } = options;
  const motionQuery = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  const reduced = (): boolean => motionQuery?.matches ?? false;

  let frameHandle: number | null = null;
  let disposed = false;

  let shown = false;
  let hiddenAt = Number.NEGATIVE_INFINITY;
  /** Where the cursor rests (its base transform), in layer coordinates. */
  let tip: Point | null = null;
  let placement: Placement = "br";
  let arrivedFor: string | null = null;
  let flyingFor: string | null = null;
  let flight: Animation | null = null;

  let element: HTMLElement | null = null;
  let elementFor: string | null = null;
  let clipAncestors: HTMLElement[] = [];
  let ringRadius = 6;
  let lastQueryAt = Number.NEGATIVE_INFINITY;
  let lastFoundAt = Number.NEGATIVE_INFINITY;
  let scrolledFor: string | null = null;
  let ringRect: Rect | null = null;
  let appliedTone: PointerTone = "guide";
  let mouse: { x: number; y: number; at: number } | null = null;

  // ── Frames ───────────────────────────────────────────────────────────────

  function wake(): void {
    if (disposed || frameHandle !== null) return;
    frameHandle = requestAnimationFrame(tick);
  }

  function tick(now: number): void {
    frameHandle = null;
    let keepRunning = true;
    try {
      keepRunning = update(now);
    } catch (error) {
      console.error("[PointerOverlay] frame failed", error);
    }
    if (keepRunning && !disposed) frameHandle = requestAnimationFrame(tick);
  }

  /** One frame. Returns false when there is nothing to track (no target), so frames stop until wake(). */
  function update(now: number): boolean {
    const container = options.container();
    const layer = parts.layer();
    if (!container || !layer || !parts.cursor() || !parts.ring()) return true;
    if (layer.parentElement !== container) {
      options.onContainerChanged?.();
      return true;
    }
    const { targetId, tone } = options.props();
    syncTone(tone, targetId);

    if (targetId === null) {
      if (shown) hide(now);
      scrolledFor = null;
      return false;
    }

    const found = resolveElement(container, targetId, now);
    const geometry = found ? measure(found, container, layer) : null;
    if (found && scrolledFor !== targetId) {
      scrolledFor = targetId;
      const fullyVisible = geometry !== null && geometry.visibleFraction >= 0.98 && inWindow(found);
      if (!fullyVisible || (geometry && !hasRoom(geometry, [container, ...clipAncestors]))) scrollIntoViewWithRoom(found, !reduced());
    }
    if (!geometry || geometry.visibleFraction < MIN_VISIBLE_FRACTION) {
      if (shown && now - lastFoundAt > MISSING_GRACE_MS) hide(now);
      return true;
    }
    lastFoundAt = now;

    const bubble = bubbleSize();
    if (arrivedFor !== targetId && flyingFor !== targetId) {
      const next = placeCursor(geometry.target, geometry.bounds, bubble);
      fly(targetId, next.tip, next.placement, now);
    } else if (arrivedFor === targetId) {
      const next = placeCursor(geometry.target, geometry.bounds, bubble, placement);
      follow(next.tip, next.placement, geometry.target, geometry.bounds);
    }
    // While flying, landing re-measures, so nothing to do here.
    syncBubble();
    return true;
  }

  // ── Finding and measuring ────────────────────────────────────────────────

  function resolveElement(container: HTMLElement, targetId: string, now: number): HTMLElement | null {
    const fresh = elementFor === targetId && element !== null && element.isConnected && now - lastQueryAt < REQUERY_MS;
    if (fresh) return element;
    lastQueryAt = now;
    const next = findTargetElement(container, targetId);
    if (next !== element || elementFor !== targetId) {
      element = next;
      elementFor = targetId;
      clipAncestors = next ? findClipAncestors(next, container) : [];
      ringRadius = next ? readRadius(next) : 6;
    }
    return element;
  }

  function measure(target: HTMLElement, container: HTMLElement, layer: HTMLElement): Geometry | null {
    const box = target.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return null;
    const origin = layer.getBoundingClientRect();
    const frame = container.getBoundingClientRect();
    // The container's visible area: inside its borders, without its scrollbars.
    const bounds: Rect = { left: frame.left + container.clientLeft, top: frame.top + container.clientTop, width: container.clientWidth, height: container.clientHeight };
    let visible = intersect(toRect(box), bounds);
    for (const clip of clipAncestors) {
      if (!visible) break;
      visible = intersect(visible, toRect(clip.getBoundingClientRect()));
    }
    const layerBounds = offsetRect(bounds, -origin.left, -origin.top);
    if (!visible) return { target: offsetRect(toRect(box), -origin.left, -origin.top), bounds: layerBounds, visibleFraction: 0 };
    return {
      target: offsetRect(visible, -origin.left, -origin.top),
      bounds: layerBounds,
      visibleFraction: area(visible) / (box.width * box.height),
    };
  }

  function bubbleSize(): Size | null {
    const bubble = parts.bubble();
    if (!bubble) return null;
    return { width: bubble.offsetWidth, height: bubble.offsetHeight };
  }

  /** Where the cursor is drawn right now (mid-flight it is not at its base position). */
  function cursorPointNow(): Point | null {
    const cursor = parts.cursor();
    if (!cursor || !tip) return tip;
    if (!flight && cursor.getAnimations().length === 0) return tip;
    try {
      const matrix = new DOMMatrixReadOnly(getComputedStyle(cursor).transform);
      return { x: matrix.m41, y: matrix.m42 };
    } catch {
      return tip;
    }
  }

  // ── Moving ───────────────────────────────────────────────────────────────

  function setCursorPosition(point: Point): void {
    tip = point;
    const cursor = parts.cursor();
    if (cursor) cursor.style.transform = translate(point);
  }

  function setPlacement(next: Placement): void {
    placement = next;
    const cursor = parts.cursor();
    if (cursor && cursor.dataset.placement !== next) cursor.dataset.placement = next;
  }

  function cancelFlight(): void {
    if (!flight) return;
    const running = flight;
    flight = null;
    running.onfinish = null;
    running.cancel();
  }

  /** Where a new flight starts: where the cursor is, where it just faded, or the learner's mouse. Null: drop in. */
  function flightOrigin(now: number): Point | null {
    if (shown && tip) return cursorPointNow();
    if (tip && now - hiddenAt < RECENT_HIDE_MS) return tip;
    const layer = parts.layer();
    if (mouse && layer && now - mouse.at < MOUSE_FRESH_MS) {
      const origin = layer.getBoundingClientRect();
      return { x: mouse.x - origin.left, y: mouse.y - origin.top };
    }
    return null;
  }

  function fly(targetId: string, to: Point, nextPlacement: Placement, now: number): void {
    const cursor = parts.cursor();
    if (!cursor) return;
    const from = flightOrigin(now);
    cancelFlight();
    flyingFor = targetId;
    arrivedFor = null;
    cursor.dataset.arrived = "false";
    hideRing();
    hideBubble();
    setPlacement(nextPlacement);
    setCursorPosition(to);
    reveal();
    const distance = from ? Math.hypot(to.x - from.x, to.y - from.y) : 0;
    if (!from || reduced() || distance < 3) {
      // Nothing to fly from: drop in with a little settle.
      if (!reduced()) {
        parts.lift()?.animate(
          [
            { transform: "translate(5px, -12px) scale(0.82)", opacity: 0 },
            { transform: "translate(0, 0) scale(1)", opacity: 1 },
          ],
          { duration: 360, easing: "cubic-bezier(0.2, 0.9, 0.3, 1.25)" },
        );
      }
      land(targetId);
      return;
    }
    const duration = flightDuration(distance);
    const path = cursor.animate(
      arcPoints(from, to).map((point) => ({ transform: translate(point) })),
      { duration, easing: "cubic-bezier(0.45, 0, 0.2, 1)" },
    );
    flight = path;
    // Lifted while it travels, like a hand carrying it across.
    parts.lift()?.animate([{ transform: "scale(1)" }, { transform: "scale(1.16)", offset: 0.45 }, { transform: "scale(1)" }], { duration, easing: "ease-in-out" });
    path.onfinish = () => {
      if (flight !== path) return;
      flight = null;
      land(targetId);
    };
  }

  function land(targetId: string): void {
    if (options.props().targetId !== targetId) return; // retargeted mid-flight: the next frame flies on
    flyingFor = null;
    arrivedFor = targetId;
    const cursor = parts.cursor();
    if (cursor) cursor.dataset.arrived = "true";
    // The element may have moved during the flight: settle on where it is now.
    const container = options.container();
    const layer = parts.layer();
    const geometry = element && container && layer ? measure(element, container, layer) : null;
    if (geometry) {
      const next = placeCursor(geometry.target, geometry.bounds, bubbleSize(), placement);
      setPlacement(next.placement);
      glideCursor(next.tip, 200);
      placeRing(geometry.target, geometry.bounds);
    }
    showRing(true);
    showBubble();
    tap();
    if (options.props().tone === "mistake") shake();
  }

  function follow(nextTip: Point, nextPlacement: Placement, target: Rect, bounds: Rect): void {
    if (nextPlacement !== placement) setPlacement(nextPlacement);
    const moved = tip ? Math.hypot(nextTip.x - tip.x, nextTip.y - tip.y) : Number.POSITIVE_INFINITY;
    if (moved > 0.5) {
      if (moved > GLIDE_OVER_PX && moved !== Number.POSITIVE_INFINITY) glideCursor(nextTip, 220);
      else setCursorPosition(nextTip);
    }
    placeRing(target, bounds);
    if (!shown) reveal();
  }

  function glideCursor(to: Point, duration: number): void {
    const cursor = parts.cursor();
    const from = cursorPointNow() ?? to;
    setCursorPosition(to);
    if (!cursor || reduced() || Math.hypot(to.x - from.x, to.y - from.y) < 0.5) return;
    cursor.animate([{ transform: translate(from) }, { transform: translate(to) }], { duration, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
  }

  // ── Ring, bubble, visibility ─────────────────────────────────────────────

  function placeRing(target: Rect, bounds: Rect): void {
    const ring = parts.ring();
    if (!ring) return;
    const padded: Rect = { left: target.left - RING_PADDING, top: target.top - RING_PADDING, width: target.width + RING_PADDING * 2, height: target.height + RING_PADDING * 2 };
    // Never past the visible area, so the ring can't grow the container's scroll area.
    const next = intersect(padded, bounds) ?? padded;
    if (sameRect(ringRect, next)) return;
    ringRect = next;
    ring.style.transform = translate({ x: next.left, y: next.top });
    ring.style.width = `${next.width}px`;
    ring.style.height = `${next.height}px`;
    ring.style.borderRadius = `${ringRadius + RING_PADDING}px`;
  }

  function showRing(pop: boolean): void {
    const ring = parts.ring();
    if (!ring) return;
    ring.dataset.shown = "true";
    if (!pop || reduced() || !ringRect) return;
    const rect = ringRect;
    ring.animate(
      [
        { transform: translate({ x: rect.left - 9, y: rect.top - 9 }), width: `${rect.width + 18}px`, height: `${rect.height + 18}px`, opacity: 0 },
        { transform: translate({ x: rect.left, y: rect.top }), width: `${rect.width}px`, height: `${rect.height}px`, opacity: 1 },
      ],
      { duration: 320, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)" },
    );
  }

  function hideRing(): void {
    const ring = parts.ring();
    if (ring) ring.dataset.shown = "false";
  }

  function showBubble(): void {
    const bubble = parts.bubble();
    if (bubble) bubble.dataset.shown = "true";
  }

  function hideBubble(): void {
    const bubble = parts.bubble();
    if (bubble) bubble.dataset.shown = "false";
  }

  /** The bubble can be re-created by React (label added or removed): keep it in step. */
  function syncBubble(): void {
    const bubble = parts.bubble();
    if (!bubble) return;
    const wanted = shown && arrivedFor !== null ? "true" : "false";
    if (bubble.dataset.shown !== wanted) bubble.dataset.shown = wanted;
  }

  function reveal(): void {
    shown = true;
    const cursor = parts.cursor();
    if (cursor) cursor.dataset.shown = "true";
  }

  /** Fades out where it is (and flies on from here if a target shows up soon). */
  function hide(now: number): void {
    if (flight) {
      const at = cursorPointNow();
      cancelFlight();
      if (at) setCursorPosition(at);
    }
    shown = false;
    hiddenAt = now;
    arrivedFor = null;
    flyingFor = null;
    const cursor = parts.cursor();
    if (cursor) {
      cursor.dataset.shown = "false";
      cursor.dataset.arrived = "false";
    }
    hideRing();
    hideBubble();
  }

  // ── Little gestures ──────────────────────────────────────────────────────

  function tap(): void {
    if (reduced()) return;
    const toward = POINTING[placement];
    parts.lift()?.animate(
      [{ transform: "translate(0, 0)" }, { transform: `translate(${toward.x * 4}px, ${toward.y * 4}px)`, offset: 0.4 }, { transform: "translate(0, 0)" }],
      { duration: 340, easing: "ease-out", delay: 20 },
    );
  }

  function shake(): void {
    if (reduced()) return;
    const keyframes = [0, -7, 6, -5, 4, -2, 0].map((x) => ({ transform: `translateX(${x}px)` }));
    const timing: KeyframeAnimationOptions = { duration: 460, easing: "ease-out" };
    parts.ringShake()?.animate(keyframes, timing);
    parts.cursorShake()?.animate(keyframes, timing);
  }

  function syncTone(tone: PointerTone, targetId: string | null): void {
    if (tone === appliedTone) return;
    appliedTone = tone;
    // The colours follow the layer's data-tone; a shake marks the moment, once the cursor is there.
    if (tone === "mistake" && targetId !== null && arrivedFor === targetId && flyingFor === null) shake();
  }

  return {
    wake,
    noteMouse(clientX, clientY) {
      mouse = { x: clientX, y: clientY, at: performance.now() };
    },
    dispose() {
      disposed = true;
      if (frameHandle !== null) cancelAnimationFrame(frameHandle);
      frameHandle = null;
      cancelFlight();
    },
  };
}
