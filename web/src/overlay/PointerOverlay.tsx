// The Curzor pointer over the practice app: a blue companion cursor (the Mac
// app's pointer) that flies to the element the lesson is about, a soft
// glowing ring around that element, and a small label bubble. Clicks pass
// straight through it.
//
//   <div ref={frameRef} style={{ position: "relative" }}>
//     <HisaabApp … />
//     <PointerOverlay container={frameRef} targetId="dash.sales-invoice" label="Sales Invoice" tone="guide" />
//   </div>
//
// The layer is portalled into `container` (so it scrolls with it) and finds
// the element by [data-curzor-id]. pointerMotion.ts moves everything; this
// file only renders the parts. tone "mistake" turns the ring and bubble red
// with a short shake. A missing element fades the pointer out in place.

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { createPortal } from "react-dom";
import { createPointerMotion } from "./pointerMotion";
import type { PointerMotion, PointerProps } from "./pointerMotion";
import "./pointerOverlay.css";

export type PointerOverlayProps = {
  container: RefObject<HTMLElement | null>;
  targetId: string | null;
  label?: string | null;
  tone?: "guide" | "mistake";
};

export function PointerOverlay({ container, targetId, label = null, tone = "guide" }: PointerOverlayProps) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const gradientId = `cz-ptr-fill-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const layerRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const ringShakeRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const cursorShakeRef = useRef<HTMLDivElement>(null);
  const liftRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const propsRef = useRef<PointerProps>({ targetId, label, tone });
  const motionRef = useRef<PointerMotion | null>(null);

  const text = label?.trim() ? label.trim() : null;

  useLayoutEffect(() => {
    propsRef.current = { targetId, label: text, tone };
    motionRef.current?.wake();
  }, [targetId, text, tone]);

  // The container's ref is set during the commit; pick it up once it is there.
  useLayoutEffect(() => {
    if (container.current !== host) setHost(container.current);
  });
  useEffect(() => {
    if (container.current !== host) setHost(container.current);
  });

  useEffect(() => {
    if (!host) return;
    const motion = createPointerMotion({
      container: () => container.current,
      props: () => propsRef.current,
      onContainerChanged: () => setHost(container.current),
      parts: {
        layer: () => layerRef.current,
        ring: () => ringRef.current,
        ringShake: () => ringShakeRef.current,
        cursor: () => cursorRef.current,
        cursorShake: () => cursorShakeRef.current,
        lift: () => liftRef.current,
        bubble: () => bubbleRef.current,
      },
    });
    motionRef.current = motion;
    const onPointerMove = (event: PointerEvent) => motion.noteMouse(event.clientX, event.clientY);
    host.addEventListener("pointermove", onPointerMove, { passive: true });
    motion.wake();
    return () => {
      host.removeEventListener("pointermove", onPointerMove);
      motion.dispose();
      if (motionRef.current === motion) motionRef.current = null;
    };
  }, [host, container]);

  if (!host) return null;
  return createPortal(
    <div className="cz-ptr-layer" ref={layerRef} data-tone={tone} aria-hidden="true">
      <div className="cz-ptr-ring" ref={ringRef}>
        <div className="cz-ptr-ring-shake" ref={ringShakeRef}>
          <div className="cz-ptr-ring-glow" />
          <div className="cz-ptr-ring-ping" />
          <div className="cz-ptr-ring-line" />
        </div>
      </div>
      <div className="cz-ptr-cursor" ref={cursorRef}>
        <div className="cz-ptr-shake" ref={cursorShakeRef}>
          <div className="cz-ptr-lift" ref={liftRef}>
            <svg className="cz-ptr-arrow" width="30" height="34.6" viewBox="0 0 26 30" focusable="false">
              <defs>
                <linearGradient id={gradientId} x1="0.15" y1="0" x2="0.6" y2="1">
                  <stop offset="0" stopColor="#a3cfff" />
                  <stop offset="0.42" stopColor="#0071e3" />
                  <stop offset="1" stopColor="#2563de" />
                </linearGradient>
              </defs>
              {/* The Mac companion's arrowhead: tip at (2,2), tilted like a mouse cursor. */}
              <path d="M2 2 L24 18.1 L11.9 19.2 L6.8 28 Z" fill={`url(#${gradientId})`} stroke="#ffffff" strokeWidth="1.8" strokeLinejoin="round" />
            </svg>
          </div>
          {text ? (
            <div className="cz-ptr-bubble" ref={bubbleRef}>
              {text}
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    host,
  );
}
