// The teaching board: Excalidraw's drawing surface only, in the Mac app's
// Pro Black look (canvas-web/src/CanvasApp.tsx and styles.css). The learner
// watches; the tutor draws through BoardController, in step with the voice.
//
// <BoardView controller={board} /> fills its parent and follows its size.
// With no board open it shows a quiet, wordless picture of a board.

import { Excalidraw } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useEffect, useRef, useState } from "react";
import type { BoardController, BoardSummary } from "../contracts";
import { createBoardPainter, waitForBoardFonts, type BoardPaintState } from "./boardPainter";
import "./board.css";

export type BoardViewProps = { controller: BoardController; className?: string };

/** Excalidraw's own controls are off (and hidden by board.css): the board is only watched. */
const uiOptions = {
  canvasActions: {
    changeViewBackgroundColor: false,
    clearCanvas: false,
    export: false as const,
    loadScene: false,
    saveAsImage: false,
    saveToActiveFile: false,
    toggleTheme: false,
  },
  tools: { image: false },
};

/**
 * White in the scene: the dark theme's filter (board.css) inverts it to Pro
 * Black, the same #0a0a0a as the board's own background, so nothing flashes.
 */
const initialData = {
  appState: { viewBackgroundColor: "#ffffff", currentItemFontFamily: 5 } satisfies Partial<AppState>,
};

export function BoardView({ controller, className }: BoardViewProps) {
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [summary, setSummary] = useState<BoardSummary>(() => controller.summary());
  const [isPainted, setIsPainted] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const update = () => setSummary(controller.summary());
    update();
    return controller.subscribe(update);
  }, [controller]);

  useEffect(() => {
    if (!api) return;
    let isDisposed = false;
    let fontsReady = false;
    let paintQueued = false;
    let resizeTimer = 0;
    const root = rootRef.current;
    // For checks and the shell: what's painted, without re-rendering React every frame.
    const handlePaintState = (state: BoardPaintState) => {
      root?.setAttribute("data-board-animating", String(state.animating));
      root?.setAttribute("data-board-elements", String(state.elementCount));
      const box = state.contentBox;
      if (box) root?.setAttribute("data-board-content", [box.left, box.top, box.right, box.bottom].map((value) => Math.round(value)).join(","));
      else root?.removeAttribute("data-board-content");
    };
    const painter = createBoardPainter(api, handlePaintState);
    const paint = (animate: boolean) => {
      const revision = controller.revision;
      painter.show(controller.skeletons(), { animate });
      root?.setAttribute("data-board-revision", String(revision));
    };
    // Markers that arrive together (a sentence's worth) become one change.
    const queuePaint = () => {
      if (!fontsReady || paintQueued) return;
      paintQueued = true;
      queueMicrotask(() => {
        paintQueued = false;
        if (!isDisposed) paint(true);
      });
    };
    const unsubscribe = controller.subscribe(queuePaint);
    void waitForBoardFonts().then(() => {
      if (isDisposed) return;
      fontsReady = true;
      paint(false);
      setIsPainted(true);
    });
    let wasHidden = true;
    let refitAnimated = true;
    const resizeObserver = new ResizeObserver((entries) => {
      const size = entries[entries.length - 1]?.contentRect;
      const isHidden = !size || size.width === 0 || size.height === 0;
      // Shown again (the shell hid the board behind the practice app): straight into place, no sweep.
      if (wasHidden && !isHidden) refitAnimated = false;
      wasHidden = isHidden;
      if (isHidden) return;
      window.clearTimeout(resizeTimer);
      // After Excalidraw has measured its new size (it observes the same box).
      resizeTimer = window.setTimeout(() => {
        painter.refit(refitAnimated);
        refitAnimated = true;
      }, 120);
    });
    if (root) resizeObserver.observe(root);
    return () => {
      isDisposed = true;
      unsubscribe();
      resizeObserver.disconnect();
      window.clearTimeout(resizeTimer);
      painter.dispose();
    };
  }, [api, controller]);

  return (
    <div
      ref={rootRef}
      className={`curzor-board${className ? ` ${className}` : ""}`}
      data-board-open={String(summary.open)}
      role="img"
      aria-label={summary.title ?? undefined}
    >
      <div className={`curzor-board__canvas${isPainted ? " is-ready" : ""}`} aria-hidden="true">
        <Excalidraw
          excalidrawAPI={setApi}
          theme="dark"
          viewModeEnabled
          zenModeEnabled
          gridModeEnabled={false}
          detectScroll={false}
          handleKeyboardGlobally={false}
          autoFocus={false}
          UIOptions={uiOptions}
          initialData={initialData}
        />
      </div>
      <div className={`curzor-board__empty${summary.open ? " is-hidden" : ""}`} aria-hidden="true">
        <EmptyBoardPicture />
      </div>
    </div>
  );
}

/** A wordless board: two boxes joined by an arrow and one still being drawn, breathing softly. */
function EmptyBoardPicture() {
  return (
    <svg className="curzor-board__empty-picture" width="184" height="128" viewBox="0 0 184 128" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <rect x="1.5" y="1.5" width="181" height="125" rx="20" stroke="rgba(255,255,255,0.09)" strokeWidth="1.5" />
      <rect x="22" y="34" width="50" height="30" rx="8" stroke="rgba(255,255,255,0.34)" strokeWidth="2" />
      <path d="M78 49 H104" stroke="rgba(255,255,255,0.34)" strokeWidth="2" />
      <path d="M98 43 L105 49 L98 55" stroke="rgba(255,255,255,0.34)" strokeWidth="2" />
      <rect x="112" y="34" width="50" height="30" rx="8" stroke="#3b8bff" strokeWidth="2" />
      <path className="curzor-board__empty-pen" d="M67 98 H117" stroke="rgba(255,255,255,0.22)" strokeWidth="2" strokeDasharray="5 7" />
      <circle className="curzor-board__empty-dot" cx="137" cy="49" r="3" fill="#3b8bff" />
    </svg>
  );
}
