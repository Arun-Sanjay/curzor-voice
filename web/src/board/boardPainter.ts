// Paints the board's skeletons into Excalidraw the way the Mac app's canvas
// page does (canvas-web/src/CanvasApp.tsx, applyClaudeElements): every change
// is rebuilt from the skeletons, a box the layout moved glides to its new
// place, a new one fades in, and its hand-drawn wobble (seed) is kept so
// nothing shimmers between rebuilds. Added for the web: a new box or arrow is
// outlined in Curzor blue for a moment (the eye follows the voice), removed
// ones fade out, and the camera eases so the whole drawing stays in view.
//
// Only Excalidraw's imperative API is used; React never re-renders per frame.

import { CaptureUpdateAction, convertToExcalidrawElements, getCommonBounds } from "@excalidraw/excalidraw";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI, NormalizedZoomValue } from "@excalidraw/excalidraw/types";

const moveMilliseconds = 520;
const fadeInMilliseconds = 460;
/** When a change also moves boxes (or the camera), new ones wait this long, so they don't appear on top of a box still sliding away or at the board's edge. */
const fadeInDelayWhileMovingMilliseconds = 160;
const fadeOutMilliseconds = 200;
/** Eases out (fast start, soft landing), like Excalidraw's own scroll: the board reacts as the voice speaks. */
const cameraMilliseconds = 750;
/** A new box or arrow stays blue this long, then eases back to its own color. */
const emphasisHoldMilliseconds = 700;
const emphasisFadeMilliseconds = 800;
/** Shows as Curzor blue (#3b8bff) through the board's invert(96%) hue-rotate(180deg) filter. */
const accentStrokeColor = "#2f86ff";
/** The layout's default stroke (shows as near-white on the dark board): only these get the blue outline. */
const defaultStrokeColor = "#1e1e1e";
/** A small drawing isn't blown up (one box would fill the board); a huge one stays legible-ish. */
const maximumZoom = 1.3;
const minimumZoom = 0.2;
/** A zoom change smaller than this (while the drawing still fits) isn't worth moving the camera's zoom for. */
const zoomHysteresis = 0.15;

type Camera = { scrollX: number; scrollY: number; zoom: number };
type Point = { x: number; y: number };

type Animation = {
  startedAt: number;
  /** The scene when this change started (mid-animation frames included), by id. */
  previousById: Map<string, ExcalidrawElement>;
  finalElements: ExcalidrawElement[];
  /** Elements that were on the board and aren't any more: they fade out on top. */
  leavingElements: ExcalidrawElement[];
  /** How long new elements wait before fading in (see fadeInDelayWhileMovingMilliseconds). */
  fadeInDelay: number;
  fromCamera: Camera | null;
  toCamera: Camera | null;
};

export type BoardPaintState = {
  animating: boolean;
  elementCount: number;
  /** Where the drawing is on the board, in board pixels (null when nothing is drawn or the board has no size). */
  contentBox: { left: number; top: number; right: number; bottom: number } | null;
};

export type BoardPainter = {
  /** Shows these skeletons (from BoardController.skeletons()). `animate: false` jumps straight there. */
  show(skeletons: readonly Record<string, unknown>[], options?: { animate?: boolean }): void;
  /** Fits the drawing into the view again (after the board was resized). */
  refit(animate: boolean): void;
  dispose(): void;
};

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function lerp(from: number, to: number, progress: number): number {
  return from + (to - from) * progress;
}

function easeOutCubic(progress: number): number {
  return 1 - Math.pow(1 - progress, 3);
}

function smoothstep(progress: number): number {
  const clamped = clamp(progress, 0, 1);
  return clamped * clamped * (3 - 2 * clamped);
}

function parseHexColor(color: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!match) return null;
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function mixColors(from: string, to: string, progress: number): string {
  const fromRgb = parseHexColor(from);
  const toRgb = parseHexColor(to);
  if (!fromRgb || !toRgb) return progress < 0.5 ? from : to;
  const mixed = fromRgb.map((channel, index) => Math.round(lerp(channel, toRgb[index], progress)));
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function isLinear(element: ExcalidrawElement): boolean {
  return element.type === "arrow" || element.type === "line";
}

function pointsOf(element: ExcalidrawElement): readonly (readonly [number, number])[] | null {
  return "points" in element ? (element.points as readonly (readonly [number, number])[]) : null;
}

/** Boxes and arrows drawn in the layout's default ink: the ones a blue outline suits (not notes, frames or highlights). */
function takesEmphasis(element: ExcalidrawElement): boolean {
  return element.type !== "text" && element.strokeColor.toLowerCase() === defaultStrokeColor;
}

function sameCamera(first: Camera, second: Camera): boolean {
  return Math.abs(first.zoom - second.zoom) < 1e-4 && Math.abs(first.scrollX - second.scrollX) < 0.5 && Math.abs(first.scrollY - second.scrollY) < 0.5;
}

/** The camera travels far enough to notice: a zoom change of a few percent, or a pan of a few dozen screen pixels. */
function cameraTravels(from: Camera, to: Camera): boolean {
  return Math.abs(to.zoom - from.zoom) / from.zoom > 0.03 || Math.hypot((to.scrollX - from.scrollX) * to.zoom, (to.scrollY - from.scrollY) * to.zoom) > 24;
}

/** Waits for Excalidraw's hand-drawn font, so labels are measured (and wrapped) with it, not a fallback. */
export async function waitForBoardFonts(timeoutMilliseconds = 2500): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return;
  const deadline = performance.now() + timeoutMilliseconds;
  const wait = (milliseconds: number) => new Promise((resolve) => window.setTimeout(resolve, Math.max(0, milliseconds)));
  // Excalidraw adds its font faces to document.fonts while it initializes its scene (just after mount).
  while (performance.now() < deadline) {
    const isRegistered = [...document.fonts].some((fontFace) => fontFace.family.replace(/["']/g, "") === "Excalifont");
    if (isRegistered) {
      try {
        await Promise.race([document.fonts.load('20px "Excalifont"', "Rs 1,000 GST 18%"), wait(deadline - performance.now())]);
      } catch {
        // A font that fails to load leaves the fallback font: still drawn, just measured with it.
      }
      return;
    }
    await wait(40);
  }
}

/** Paint errors are logged, never thrown: they happen in animation frames, where nothing could catch them, and the voice must go on. */
function safely(action: () => void): void {
  try {
    action();
  } catch (error) {
    console.error("[board] paint failed", error);
  }
}

export function createBoardPainter(api: ExcalidrawImperativeAPI, onStateChange?: (state: BoardPaintState) => void): BoardPainter {
  let lastSkeletons: readonly Record<string, unknown>[] = [];
  let animation: Animation | null = null;
  let frameRequest = 0;
  let fallbackTimer = 0;
  let versionCounter = 1_000;
  let isDisposed = false;
  /** When each new box or arrow got its blue outline (it lasts across later changes). */
  const emphasisStartedAt = new Map<string, number>();

  const report = (animating: boolean) => {
    if (!onStateChange) return;
    const elements = api.getSceneElements();
    const { scrollX, scrollY, zoom, width, height } = api.getAppState();
    let contentBox: BoardPaintState["contentBox"] = null;
    if (elements.length > 0 && width > 0 && height > 0) {
      const [minX, minY, maxX, maxY] = getCommonBounds(elements);
      contentBox = { left: (minX + scrollX) * zoom.value, top: (minY + scrollY) * zoom.value, right: (maxX + scrollX) * zoom.value, bottom: (maxY + scrollY) * zoom.value };
    }
    onStateChange({ animating, elementCount: elements.length, contentBox });
  };

  const currentCamera = (): Camera => {
    const appState = api.getAppState();
    return { scrollX: appState.scrollX, scrollY: appState.scrollY, zoom: appState.zoom.value };
  };

  /**
   * Where the camera should be to show these elements: centered, with room
   * around them, never zoomed past maximumZoom. A small zoom change while the
   * drawing still fits is skipped (only the center moves), so a growing
   * drawing doesn't make the board breathe in and out with every box.
   */
  const planCamera = (elements: readonly ExcalidrawElement[], previous: Camera | null): Camera | null => {
    const { width, height } = api.getAppState();
    if (!(width > 0 && height > 0) || elements.length === 0) return null;
    const [minX, minY, maxX, maxY] = getCommonBounds(elements);
    const contentWidth = Math.max(1, maxX - minX);
    const contentHeight = Math.max(1, maxY - minY);
    const paddingX = Math.max(32, width * 0.07);
    const paddingY = Math.max(32, height * 0.09);
    const fitZoom = clamp(Math.min((width - 2 * paddingX) / contentWidth, (height - 2 * paddingY) / contentHeight), minimumZoom, maximumZoom);
    let zoom = fitZoom;
    if (previous) {
      const stillFits = contentWidth * previous.zoom <= width - paddingX && contentHeight * previous.zoom <= height - paddingY;
      if (stillFits && previous.zoom <= maximumZoom && Math.abs(fitZoom - previous.zoom) / previous.zoom < zoomHysteresis) zoom = previous.zoom;
    }
    const center: Point = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
    return { zoom, scrollX: width / (2 * zoom) - center.x, scrollY: height / (2 * zoom) - center.y };
  };

  /** The camera part-way between two, moving its center in a straight line while the zoom changes evenly. */
  const cameraBetween = (from: Camera, to: Camera, progress: number): Camera => {
    const { width, height } = api.getAppState();
    const fromCenter = { x: width / (2 * from.zoom) - from.scrollX, y: height / (2 * from.zoom) - from.scrollY };
    const toCenter = { x: width / (2 * to.zoom) - to.scrollX, y: height / (2 * to.zoom) - to.scrollY };
    const zoom = from.zoom * Math.pow(to.zoom / from.zoom, progress);
    const center = { x: lerp(fromCenter.x, toCenter.x, progress), y: lerp(fromCenter.y, toCenter.y, progress) };
    return { zoom, scrollX: width / (2 * zoom) - center.x, scrollY: height / (2 * zoom) - center.y };
  };

  /** Skeletons → elements, keeping each element's hand-drawn wobble from before. */
  const buildElements = (skeletons: readonly Record<string, unknown>[], previousById: Map<string, ExcalidrawElement>): ExcalidrawElement[] => {
    const converted = convertToExcalidrawElements(skeletons as unknown as ExcalidrawElementSkeleton[], { regenerateIds: false });
    return converted.map((element) => {
      const previous = previousById.get(element.id);
      return { ...element, ...(previous ? { seed: previous.seed } : {}), version: ++versionCounter } as ExcalidrawElement;
    });
  };

  /** One frame of the running change; null when that change (and every blue outline) is done. */
  const frameAt = (running: Animation, now: number): { elements: ExcalidrawElement[]; camera: Camera | null; isLast: boolean } => {
    const elapsed = now - running.startedAt;
    const move = easeOutCubic(clamp(elapsed / moveMilliseconds, 0, 1));
    const fadeIn = easeOutCubic(clamp(elapsed / fadeInMilliseconds, 0, 1));
    const appear = easeOutCubic(clamp((elapsed - running.fadeInDelay) / fadeInMilliseconds, 0, 1));
    const fadeOut = clamp(elapsed / fadeOutMilliseconds, 0, 1);
    const cameraProgress = easeOutCubic(clamp(elapsed / cameraMilliseconds, 0, 1));

    const elements = running.finalElements.map((finalElement) => {
      const previous = running.previousById.get(finalElement.id);
      const changes: Record<string, unknown> = {};
      if (previous) {
        if (move < 1 && (previous.x !== finalElement.x || previous.y !== finalElement.y)) {
          changes.x = lerp(previous.x, finalElement.x, move);
          changes.y = lerp(previous.y, finalElement.y, move);
        }
        if (move < 1 && !isLinear(finalElement) && finalElement.type !== "text" && (previous.width !== finalElement.width || previous.height !== finalElement.height)) {
          changes.width = lerp(previous.width, finalElement.width, move);
          changes.height = lerp(previous.height, finalElement.height, move);
        }
        const previousPoints = pointsOf(previous);
        const finalPoints = pointsOf(finalElement);
        if (move < 1 && previousPoints && finalPoints && previousPoints.length === finalPoints.length) {
          changes.points = finalPoints.map((point, index) => [lerp(previousPoints[index][0], point[0], move), lerp(previousPoints[index][1], point[1], move)]);
        }
        // Still fading in from an earlier change: carries on from where it was.
        if (fadeIn < 1 && previous.opacity !== finalElement.opacity) changes.opacity = lerp(previous.opacity, finalElement.opacity, fadeIn);
      } else if (appear < 1) {
        changes.opacity = finalElement.opacity * appear;
      }
      const emphasisStart = emphasisStartedAt.get(finalElement.id);
      if (emphasisStart !== undefined) {
        const age = now - emphasisStart;
        if (age >= emphasisHoldMilliseconds + emphasisFadeMilliseconds) {
          emphasisStartedAt.delete(finalElement.id);
        } else {
          changes.strokeColor = mixColors(accentStrokeColor, finalElement.strokeColor, smoothstep((age - emphasisHoldMilliseconds) / emphasisFadeMilliseconds));
        }
      }
      // Untouched elements stay the same objects, so Excalidraw's shape caches hold.
      if (Object.keys(changes).length === 0) return finalElement;
      return { ...finalElement, ...changes, version: ++versionCounter } as unknown as ExcalidrawElement;
    });
    if (fadeOut < 1) {
      for (const leaving of running.leavingElements) {
        elements.push({ ...leaving, opacity: leaving.opacity * (1 - fadeOut), version: ++versionCounter } as ExcalidrawElement);
      }
    }
    const camera = running.fromCamera && running.toCamera ? cameraBetween(running.fromCamera, running.toCamera, cameraProgress) : null;
    // Outlines of elements no longer on the board don't keep the loop running.
    for (const elementId of emphasisStartedAt.keys()) {
      if (!running.finalElements.some((element) => element.id === elementId)) emphasisStartedAt.delete(elementId);
    }
    const isLast = elapsed >= Math.max(moveMilliseconds, running.fadeInDelay + fadeInMilliseconds, fadeOutMilliseconds, cameraMilliseconds) && emphasisStartedAt.size === 0;
    return { elements, camera, isLast };
  };

  const drawFrame = (running: Animation, now: number): boolean => {
    const { elements, camera, isLast } = frameAt(running, now);
    const zoomChanging = camera !== null && running.toCamera !== null && Math.abs(camera.zoom - running.toCamera.zoom) > 1e-4;
    api.updateScene({
      elements,
      ...(camera
        ? { appState: { scrollX: camera.scrollX, scrollY: camera.scrollY, zoom: { value: camera.zoom as NormalizedZoomValue }, shouldCacheIgnoreZoom: zoomChanging && !isLast } }
        : {}),
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    return isLast;
  };

  const stopLoop = () => {
    if (frameRequest) window.cancelAnimationFrame(frameRequest);
    if (fallbackTimer) window.clearTimeout(fallbackTimer);
    frameRequest = 0;
    fallbackTimer = 0;
  };

  /** Ends the running change at its last frame (outlines included). */
  const finishNow = () => {
    const running = animation;
    if (!running) return;
    stopLoop();
    emphasisStartedAt.clear();
    animation = null;
    safely(() => {
      drawFrame(running, Number.POSITIVE_INFINITY);
      report(false);
    });
  };

  const runLoop = (running: Animation) => {
    stopLoop();
    const step = () => {
      frameRequest = 0;
      if (isDisposed || animation !== running) return;
      let isLast = true;
      try {
        isLast = drawFrame(running, performance.now());
      } catch (error) {
        console.error("[board] paint failed", error);
      }
      if (isLast) {
        animation = null;
        if (fallbackTimer) window.clearTimeout(fallbackTimer);
        fallbackTimer = 0;
        safely(() => report(false));
        return;
      }
      frameRequest = window.requestAnimationFrame(step);
    };
    frameRequest = window.requestAnimationFrame(step);
    // A hidden tab runs no animation frames: the change still lands.
    fallbackTimer = window.setTimeout(finishNow, cameraMilliseconds + fadeInDelayWhileMovingMilliseconds + emphasisHoldMilliseconds + emphasisFadeMilliseconds + 400);
    report(true);
  };

  const show = (skeletons: readonly Record<string, unknown>[], options: { animate?: boolean } = {}) => {
    if (isDisposed) return;
    lastSkeletons = skeletons;
    const animate = options.animate !== false;
    stopLoop();
    // Starts from what's on screen now, mid-animation or not, so a change
    // arriving during another one carries on smoothly instead of jumping.
    const sceneElements = api.getSceneElements();
    const previousById = new Map(sceneElements.map((element) => [element.id, element]));
    const finalElements = buildElements(skeletons, previousById);
    const finalIds = new Set(finalElements.map((element) => element.id));
    const wasEmpty = sceneElements.length === 0;
    const now = performance.now();
    if (animate) {
      for (const element of finalElements) {
        if (!previousById.has(element.id) && takesEmphasis(element)) emphasisStartedAt.set(element.id, now);
      }
    } else {
      emphasisStartedAt.clear();
    }
    const fromCamera = currentCamera();
    // The first drawing on an empty board starts in place: no sweep from wherever the camera was.
    const toCamera = planCamera(finalElements, wasEmpty ? null : fromCamera);
    const somethingMoves = finalElements.some((element) => {
      const previous = previousById.get(element.id);
      return previous !== undefined && (Math.abs(previous.x - element.x) > 1 || Math.abs(previous.y - element.y) > 1);
    });
    animation = {
      startedAt: now,
      previousById,
      finalElements,
      leavingElements: animate ? sceneElements.filter((element) => !finalIds.has(element.id)) : [],
      fadeInDelay: somethingMoves || (toCamera && !wasEmpty && cameraTravels(fromCamera, toCamera)) ? fadeInDelayWhileMovingMilliseconds : 0,
      fromCamera: toCamera && !wasEmpty && !sameCamera(fromCamera, toCamera) ? fromCamera : toCamera,
      toCamera,
    };
    if (!animate) {
      finishNow();
      return;
    }
    runLoop(animation);
  };

  const refit = (animate: boolean) => {
    if (isDisposed) return;
    // The board changed size mid-change (rare): land the change, then fit.
    if (animation) finishNow();
    const elements = api.getSceneElements();
    const toCamera = planCamera(elements, null);
    if (!toCamera) return;
    const fromCamera = currentCamera();
    if (sameCamera(fromCamera, toCamera)) return;
    animation = { startedAt: performance.now(), previousById: new Map(elements.map((element) => [element.id, element])), finalElements: [...elements], leavingElements: [], fadeInDelay: 0, fromCamera, toCamera };
    if (animate) runLoop(animation);
    else finishNow();
  };

  // Labels measured before the hand-drawn font arrived are measured again once it has.
  const handleFontsLoaded = (event: FontFaceSetLoadEvent) => {
    if (!event.fontfaces.some((fontFace) => fontFace.family.replace(/["']/g, "") === "Excalifont")) return;
    if (lastSkeletons.length > 0) safely(() => show(lastSkeletons, { animate: true }));
  };
  document.fonts?.addEventListener("loadingdone", handleFontsLoaded);

  return {
    show: (skeletons, options) => safely(() => show(skeletons, options)),
    refit: (animate) => safely(() => refit(animate)),
    dispose() {
      isDisposed = true;
      stopLoop();
      animation = null;
      document.fonts?.removeEventListener("loadingdone", handleFontsLoaded);
    },
  };
}
