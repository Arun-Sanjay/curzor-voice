// Harness for the Hisaab practice app: renders <HisaabApp> in a box of a
// chosen size on a dark backdrop (like the Curzor shell), and exposes the
// controller and its events on window for headless checks.
//   /harness/hisaab.html?w=1280&h=760        box size
//   /harness/hisaab.html?targets=1           outline every data-curzor-id
//   /harness/hisaab.html?shell=1             load the shell's styles.css inside a lang="kn" page,
//                                            to check none of it leaks into Hisaab

import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { PracticeEvent } from "../src/contracts";
import type { HisaabState } from "../../shared/hisaab";
import { createHisaabController, type HisaabAppController } from "../src/practice/hisaab/controller";
import { HisaabApp } from "../src/practice/hisaab/HisaabApp";

declare global {
  interface Window {
    hisaab: { controller: HisaabAppController; events: (PracticeEvent | null)[]; states: HisaabState[] };
  }
}

const params = new URLSearchParams(window.location.search);
const width = Number(params.get("w") ?? 1280);
const height = Number(params.get("h") ?? 760);
const showTargets = params.get("targets") === "1";
const inShell = params.get("shell") === "1";
if (inShell) await import("../src/styles.css");

const controller = createHisaabController();
const events: (PracticeEvent | null)[] = [];
const states: HisaabState[] = [];
controller.subscribe((state, event) => {
  events.push(event);
  states.push(state);
});
window.hisaab = { controller, events, states };

type Outline = { id: string; left: number; top: number; width: number; height: number };

/** Dashed boxes over every pointable element, to check ids land on the right controls. */
function TargetOutlines({ frame }: { frame: HTMLElement | null }) {
  const [outlines, setOutlines] = useState<Outline[]>([]);
  useEffect(() => {
    if (!frame) return;
    let raf = 0;
    const measure = () => {
      const base = frame.getBoundingClientRect();
      setOutlines(
        [...frame.querySelectorAll<HTMLElement>("[data-curzor-id]")].map((element) => {
          const rect = element.getBoundingClientRect();
          return {
            id: element.dataset.curzorId ?? "",
            left: rect.left - base.left,
            top: rect.top - base.top,
            width: rect.width,
            height: rect.height,
          };
        }),
      );
      raf = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(raf);
  }, [frame]);
  return (
    <>
      {outlines.map((outline) => (
        <div className="target-outline" key={outline.id} style={{ left: outline.left, top: outline.top, width: outline.width, height: outline.height }}>
          <span>{outline.id}</span>
        </div>
      ))}
    </>
  );
}

function Harness() {
  const frameRef = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  useEffect(() => setFrame(frameRef.current), []);
  return (
    <div id="hisaab-frame" ref={frameRef} lang={inShell ? "kn" : undefined} style={{ width, height }}>
      <HisaabApp controller={controller} />
      {showTargets ? <TargetOutlines frame={frame} /> : null}
    </div>
  );
}

const host = document.getElementById("harness");
if (host) {
  createRoot(host).render(
    <StrictMode>
      <Harness />
    </StrictMode>,
  );
}
