// Board harness (vite dev, port 5183): BoardView in a panel shaped like the
// app's workspace, driven by hand or by scripts/checks/board-visual.ts.
//
//   cd web && npx vite --port 5183 --strictPort
//   http://localhost:5183/harness/board.html?play=gst        the GST lesson's board, marker by marker
//   http://localhost:5183/harness/board.html?play=gst-right  the same, left to right
//   http://localhost:5183/harness/board.html?play=compare    Sales Invoice vs Purchase Bill

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BoardView } from "../src/board/BoardView";
import { createBoardController } from "../src/board/boardController";

// Grouped by sentence: the turn player runs every marker between two
// sentences together, when the voice reaches the next one.
const gstSentences = (direction: "down" | "right"): string[][] => [
  [`[[canvas:new board flowchart ${direction}|GST on a bill]]`],
  ["[[draw:node shop|Ananya Stores, Karnataka|color=blue]]"],
  ["[[draw:node customer|Customer|shape=ellipse]]", "[[draw:arrow shop>customer|sells]]"],
  ["[[draw:node price|Price Rs 1,000]]", "[[draw:arrow customer>price|pays]]"],
  ["[[draw:node gst|GST 18%|color=orange]]", "[[draw:arrow price>gst|+ tax]]", "[[draw:highlight gst]]"],
  ["[[draw:node cgst|CGST 9% = Rs 90|color=green]]", "[[draw:arrow gst>cgst|same state]]"],
  ["[[draw:node sgst|SGST 9% = Rs 90|color=green]]", "[[draw:arrow gst>sgst|same state]]", "[[draw:group intra|Same state|cgst,sgst]]"],
  ["[[draw:node igst|IGST 18% = Rs 180, other state|color=purple]]", "[[draw:arrow gst>igst|other state]]", "[[draw:remove _h1]]", "[[draw:highlight igst]]"],
  ["[[draw:note gst|Total Rs 1,180]]", "[[draw:edit customer|Customer in Karnataka]]", "[[draw:edit price>gst|+ 18% GST]]"],
];

const sentenceSets: Record<string, string[][]> = {
  gst: gstSentences("down"),
  "gst-right": gstSentences("right"),
  compare: [
    ["[[canvas:new board compare|Sales Invoice vs Purchase Bill]]"],
    ["[[draw:column sales|Sales Invoice]]", "[[draw:column purchase|Purchase Bill]]"],
    ["[[draw:item sales|You sell to a customer]]", "[[draw:item purchase|You buy from a supplier]]"],
    ["[[draw:item sales|Number INV-0001]]", "[[draw:item purchase|Number PUR-0001]]"],
    ["[[draw:item sales|You collect GST]]", "[[draw:item purchase|You pay GST (input credit)]]"],
  ],
};

const controller = createBoardController();

/** Applies one sentence's markers together; false if any didn't apply. */
function applySentence(markers: string[]): boolean {
  let allApplied = true;
  for (const marker of markers) {
    if (!controller.apply(marker)) {
      console.warn(`[harness] not applied: ${marker}`);
      allApplied = false;
    }
  }
  return allApplied;
}

async function play(name: string, delayMilliseconds = 1100): Promise<void> {
  for (const sentence of sentenceSets[name] ?? []) {
    applySentence(sentence);
    await new Promise((resolve) => setTimeout(resolve, delayMilliseconds));
  }
}

declare global {
  interface Window {
    boardHarness?: {
      apply(rawMarker: string): boolean;
      applySentence(markers: string[]): boolean;
      clear(): void;
      revision(): number;
      summary(): ReturnType<typeof controller.summary>;
      sentences: Record<string, string[][]>;
      play(name: string, delayMilliseconds?: number): Promise<void>;
    };
  }
}

window.boardHarness = {
  apply: (rawMarker) => controller.apply(rawMarker),
  applySentence,
  clear: () => controller.clear(),
  revision: () => controller.revision,
  summary: () => controller.summary(),
  sentences: sentenceSets,
  play,
};

function Harness() {
  return (
    <div style={{ boxSizing: "border-box", width: "100%", height: "100%", padding: 24, display: "grid", placeItems: "center" }}>
      <div
        id="board-panel"
        style={{
          width: "100%",
          height: "100%",
          borderRadius: 18,
          border: "1px solid rgba(255,255,255,0.08)",
          overflow: "hidden",
          boxSizing: "border-box",
        }}
      >
        <BoardView controller={controller} />
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Harness />
  </StrictMode>,
);

const requested = new URLSearchParams(window.location.search).get("play");
if (requested) setTimeout(() => void play(requested), 600);
