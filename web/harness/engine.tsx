// Harness for the step engine and the pointer overlay.
//   /harness/engine.html              the real Hisaab app, the real step engine and the overlay,
//                                     wired like the session controller wires them
//   /harness/engine.html?lang=kn      corrections in Kannada (hi, ta, te too)
//   /harness/engine.html?mode=mock    a mock page of buttons in a scrolling box: drive the overlay by hand
// Headless checks (scripts/checks/engine-overlay-shots.ts) use window.engineHarness / window.overlayHarness.

import "@fontsource-variable/inter";
import "@fontsource/noto-sans-kannada/kannada-400.css";
import "@fontsource/noto-sans-kannada/kannada-600.css";
import "@fontsource/noto-sans-devanagari/devanagari-400.css";
import "@fontsource/noto-sans-devanagari/devanagari-600.css";
import { StrictMode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import type { StepEngineEvent, StepStatus } from "../src/contracts";
import { createStepEngine } from "../src/engine/stepEngine";
import { PointerOverlay } from "../src/overlay/PointerOverlay";
import { createHisaabController } from "../src/practice/hisaab/controller";
import type { HisaabActions } from "../src/practice/hisaab/controller";
import { HisaabApp } from "../src/practice/hisaab/HisaabApp";
import { hisaabTargetLabel } from "../../shared/hisaab";
import { isLanguageCode, pickLocalized } from "../../shared/languages";
import type { LanguageCode } from "../../shared/languages";
import type { SkillPack } from "../../shared/pack";

type Tone = "guide" | "mistake";
type PointerView = { targetId: string | null; label: string | null; tone: Tone };

declare global {
  interface Window {
    engineHarness?: {
      /** Hisaab's own actions, for selects the script can't click (party, item). */
      actions: HisaabActions;
      events: StepEngineEvent[];
      setLanguage(code: LanguageCode): void;
      restart(): void;
      view(): AppView;
    };
    overlayHarness?: {
      set(targetId: string | null, label?: string | null, tone?: Tone): void;
      showParties(show: boolean): void;
      shiftSales(shifted: boolean): void;
    };
  }
}

const params = new URLSearchParams(window.location.search);
const mode = params.get("mode") === "mock" ? "mock" : "app";
const langParam = params.get("lang");
let language: LanguageCode = isLanguageCode(langParam) ? langParam : "en";

// ── A demo pack (the content team's real pack lives in packs/) ─────────────

const DEMO_PACK: SkillPack = {
  id: "harness-gst",
  version: 1,
  title: { en: "GST sales invoice" },
  subtitle: { en: "Harness" },
  skill: "GST billing",
  jobRoles: { en: "Billing clerk" },
  app: "hisaab",
  minutes: 5,
  languages: ["en", "kn", "hi"],
  intro: { en: "Let's make a bill." },
  concept: { title: { en: "GST" }, narration: { en: "[[canvas:new board flowchart right|GST]]" }, outro: { en: "Now practice." } },
  practice: {
    intro: { en: "This is Hisaab." },
    steps: [
      {
        id: "open-sales",
        target: "dash.sales-invoice",
        title: { en: "Open Sales Invoice", kn: "Sales Invoice ತೆರೆಯಿರಿ", hi: "Sales Invoice खोलिए" },
        say: { en: "Click Sales Invoice.", kn: "Sales Invoice ಮೇಲೆ click ಮಾಡಿ.", hi: "Sales Invoice पर click कीजिए।" },
        doneWhen: [
          { path: "screen", op: "eq", value: "sales-invoice" },
          { path: "invoice.kind", op: "eq", value: "sales" },
        ],
        praise: { en: "Super!", kn: "ಸೂಪರ್!", hi: "बढ़िया!" },
        mistakes: [
          {
            id: "purchase-instead",
            whenClicked: ["dash.purchase-bill"],
            say: {
              en: "That is Purchase Bill, for things we buy. We are selling, so press Home to go back.",
              kn: "ಅದು Purchase Bill, ನಾವು ಖರೀದಿಸುವುದಕ್ಕೆ. ನಾವು ಮಾರುತ್ತಿದ್ದೇವೆ, Home ಒತ್ತಿ ವಾಪಸ್ ಬನ್ನಿ.",
              hi: "यह Purchase Bill है, खरीद के लिए। हम बेच रहे हैं, Home दबाकर वापस आइए।",
            },
            recoverTarget: "nav.home",
          },
        ],
      },
      {
        id: "party",
        target: "inv.party",
        title: { en: "Choose the party", kn: "Party ಆಯ್ಕೆ ಮಾಡಿ", hi: "Party चुनिए" },
        say: { en: "Choose Sri Lakshmi Traders as the Party.", kn: "Party ಯಲ್ಲಿ Sri Lakshmi Traders ಆಯ್ಕೆ ಮಾಡಿ.", hi: "Party में Sri Lakshmi Traders चुनिए।" },
        doneWhen: [{ path: "invoice.partyId", op: "eq", value: "p-lakshmi" }],
        allowedTargets: ["inv.place-of-supply"],
        mistakes: [
          {
            id: "other-state",
            whenState: [{ path: "invoice.partyId", op: "eq", value: "p-mehta" }],
            say: { en: "Mehta Textiles is in Maharashtra. Choose Sri Lakshmi Traders.", kn: "Mehta Textiles Maharashtra ದಲ್ಲಿದೆ. Sri Lakshmi Traders ಆಯ್ಕೆ ಮಾಡಿ.", hi: "Mehta Textiles Maharashtra में है। Sri Lakshmi Traders चुनिए।" },
          },
        ],
      },
      {
        id: "item",
        target: "inv.line-0.item",
        title: { en: "Choose the item", kn: "Item ಆಯ್ಕೆ ಮಾಡಿ", hi: "Item चुनिए" },
        say: { en: "Choose Rice 25 kg bag.", kn: "Rice 25 kg bag ಆಯ್ಕೆ ಮಾಡಿ.", hi: "Rice 25 kg bag चुनिए।" },
        doneWhen: [{ path: "invoice.lines.0.itemId", op: "eq", value: "i-rice" }],
      },
      {
        id: "qty",
        target: "inv.line-0.qty",
        title: { en: "Type the quantity", kn: "Qty ಬರೆಯಿರಿ", hi: "Qty लिखिए" },
        say: { en: "Type 2 in Qty.", kn: "Qty ಯಲ್ಲಿ 2 ಬರೆಯಿರಿ.", hi: "Qty में 2 लिखिए।" },
        doneWhen: [{ path: "invoice.lines.0.qty", op: "eq", value: 2 }],
      },
      {
        id: "tax",
        target: "inv.tax-summary",
        title: { en: "Check the tax", kn: "Tax ನೋಡಿ", hi: "Tax देखिए" },
        say: { en: "Open Tax Details.", kn: "Tax Details ತೆರೆಯಿರಿ.", hi: "Tax Details खोलिए।" },
        doneWhen: [{ path: "invoice.taxDetailsOpen", op: "truthy" }],
      },
      {
        id: "save",
        target: "inv.save",
        title: { en: "Save the invoice", kn: "Invoice save ಮಾಡಿ", hi: "Invoice save कीजिए" },
        say: { en: "Click Save Invoice.", kn: "Save Invoice ಮೇಲೆ click ಮಾಡಿ.", hi: "Save Invoice पर click कीजिए।" },
        doneWhen: [{ path: "invoice.saved", op: "truthy" }],
      },
    ],
    outro: { en: "Your first GST bill is done!", kn: "ನಿಮ್ಮ ಮೊದಲ GST bill ರೆಡಿ!", hi: "आपका पहला GST bill तैयार है!" },
  },
  quiz: { intro: { en: "Quiz" }, questions: [], outro: { en: "Bye" } },
  faq: [],
  triggers: ["gst"],
};

// ── App mode: wired like the session controller ─────────────────────────────

type AppView = { pointer: PointerView; statuses: StepStatus[]; say: { kind: "step" | "mistake" | "done"; text: string } | null; log: string[] };

function describe(event: StepEngineEvent): string {
  switch (event.kind) {
    case "step-started":
      return `step-started ${event.index} ${event.step.id}`;
    case "step-done":
      return `step-done ${event.index} ${event.withoutHelp ? "(no help)" : "(helped)"}`;
    case "mistake":
      return `mistake ${event.mistake?.id ?? "generic"} ← ${event.clickedId ?? "state"}`;
    case "pointer-changed":
      return `pointer → ${event.targetId ?? "none"} (${event.tone})`;
    case "all-done":
      return "all-done";
  }
}

function createAppWiring() {
  const controller = createHisaabController();
  const engine = createStepEngine({ pack: DEMO_PACK, practice: controller, getLanguage: () => language });
  const events: StepEngineEvent[] = [];
  const listeners = new Set<() => void>();
  let view: AppView = { pointer: { targetId: null, label: null, tone: "guide" }, statuses: engine.statuses(), say: null, log: [] };
  const update = (patch: Partial<AppView>): void => {
    view = { ...view, ...patch };
    for (const listener of [...listeners]) listener();
  };
  engine.subscribe((event) => {
    events.push(event);
    const log = [describe(event), ...view.log].slice(0, 40);
    switch (event.kind) {
      case "step-started":
        update({ log, statuses: engine.statuses(), say: { kind: "step", text: pickLocalized(event.step.say, language) } });
        return;
      case "step-done":
        update({ log, statuses: engine.statuses() });
        return;
      case "mistake":
        update({ log, say: { kind: "mistake", text: event.say } });
        return;
      case "pointer-changed":
        update({ log, pointer: { targetId: event.targetId, label: event.targetId ? hisaabTargetLabel(event.targetId) : null, tone: event.tone } });
        return;
      case "all-done":
        update({ log, statuses: engine.statuses(), say: { kind: "done", text: pickLocalized(DEMO_PACK.practice.outro, language) } });
        return;
    }
  });
  const restart = (): void => {
    controller.reset();
    engine.start();
  };
  restart();
  window.engineHarness = {
    actions: controller.actions,
    events,
    setLanguage(code) {
      language = code;
    },
    restart,
    view: () => view,
  };
  return {
    controller,
    restart,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getView: () => view,
  };
}

const wiring = mode === "app" ? createAppWiring() : null;

function StepList({ statuses }: { statuses: StepStatus[] }) {
  return (
    <ol className="eh-steps">
      {DEMO_PACK.practice.steps.map((step, index) => (
        <li key={step.id} data-status={statuses[index] ?? "todo"}>
          <span className="eh-dot" />
          {pickLocalized(step.title, language)}
        </li>
      ))}
    </ol>
  );
}

function AppMode({ app }: { app: NonNullable<typeof wiring> }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const view = useSyncExternalStore(app.subscribe, app.getView, app.getView);
  return (
    <div className="eh-row">
      <div className="eh-frame" id="engine-frame" ref={frameRef} style={{ width: 1040, height: 660 }}>
        <HisaabApp controller={app.controller} />
        <PointerOverlay container={frameRef} targetId={view.pointer.targetId} label={view.pointer.label} tone={view.pointer.tone} />
      </div>
      <div className="eh-panel">
        <div className="eh-card">
          <h3>Curzor says</h3>
          <div className="eh-say" data-kind={view.say?.kind ?? "step"}>
            {view.say?.text ?? "…"}
          </div>
        </div>
        <div className="eh-card">
          <h3>Steps</h3>
          <StepList statuses={view.statuses} />
        </div>
        <div className="eh-card">
          <h3>Engine events</h3>
          <ul className="eh-log">
            {view.log.map((line, index) => (
              <li key={`${view.log.length - index}`}>{line}</li>
            ))}
          </ul>
        </div>
        <div className="eh-buttons">
          <button type="button" onClick={app.restart}>
            Restart
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Mock mode: drive the overlay by hand ────────────────────────────────────

const MOCK_TARGETS: { id: string; label: string; tone?: Tone }[] = [
  { id: "dash.sales-invoice", label: "Sales Invoice" },
  { id: "dash.purchase-bill", label: "Purchase Bill" },
  { id: "nav.home", label: "Home", tone: "mistake" },
  { id: "inv.party", label: "Party" },
  { id: "edge.right", label: "Right edge" },
  { id: "inv.save", label: "Save Invoice" },
  { id: "dash.parties", label: "Parties" },
];

function MockMode() {
  const frameRef = useRef<HTMLDivElement>(null);
  const [pointer, setPointer] = useState<PointerView>({ targetId: "dash.sales-invoice", label: "Sales Invoice", tone: "guide" });
  const [showParties, setShowParties] = useState(true);
  const [shifted, setShifted] = useState(false);

  useEffect(() => {
    window.overlayHarness = {
      set: (targetId, label = null, tone = "guide") => setPointer({ targetId, label, tone }),
      showParties: setShowParties,
      shiftSales: setShifted,
    };
  }, []);

  return (
    <div className="eh-row">
      <div className="eh-frame" id="mock-frame" ref={frameRef} style={{ width: 900, height: 560, overflow: "auto" }}>
        <div className="mk-page">
          <div className="mk-top">
            <span className="mk-brand">Hisaab</span>
            <button type="button" className="mk-btn" data-curzor-id="nav.home">
              Home
            </button>
            <button type="button" className="mk-btn primary" data-curzor-id="edge.right">
              Right edge
            </button>
          </div>
          <div className="mk-tiles">
            <div className="mk-tile" data-curzor-id="dash.sales-invoice" style={{ transform: shifted ? "translate(140px, 30px)" : undefined }}>
              Sales Invoice
            </div>
            <div className="mk-tile" data-curzor-id="dash.purchase-bill">
              Purchase Bill
            </div>
            {showParties ? (
              <div className="mk-tile" data-curzor-id="dash.parties">
                Parties
              </div>
            ) : (
              <div className="mk-tile" />
            )}
          </div>
          <div className="mk-form">
            <div className="mk-field" data-curzor-id="inv.party">
              Party: choose…
            </div>
            <div className="mk-field" data-curzor-id="inv.line-0.qty">
              Qty
            </div>
            <div className="mk-field" data-curzor-id="inv.line-0.rate">
              Rate
            </div>
          </div>
          <div className="mk-long">
            {Array.from({ length: 9 }, (_, index) => (
              <div className="mk-row" key={index} />
            ))}
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}>
            <button type="button" className="mk-btn primary" data-curzor-id="inv.save">
              Save Invoice
            </button>
          </div>
        </div>
        <PointerOverlay container={frameRef} targetId={pointer.targetId} label={pointer.label} tone={pointer.tone} />
      </div>
      <div className="eh-panel">
        <div className="eh-card">
          <h3>Point at</h3>
          <div className="eh-buttons">
            {MOCK_TARGETS.map((target) => (
              <button type="button" key={target.id} onClick={() => setPointer({ targetId: target.id, label: target.label, tone: target.tone ?? "guide" })}>
                {target.label}
                {target.tone === "mistake" ? " (mistake)" : ""}
              </button>
            ))}
            <button type="button" onClick={() => setPointer({ targetId: "inv.party", label: "ಪಾರ್ಟಿ ಆಯ್ಕೆ ಮಾಡಿ", tone: "guide" })}>
              Kannada label
            </button>
            <button type="button" onClick={() => setPointer({ targetId: null, label: null, tone: "guide" })}>
              None
            </button>
          </div>
        </div>
        <div className="eh-card">
          <h3>Layout</h3>
          <div className="eh-buttons">
            <button type="button" onClick={() => setShowParties((value) => !value)}>
              {showParties ? "Remove" : "Restore"} Parties
            </button>
            <button type="button" onClick={() => setShifted((value) => !value)}>
              Move Sales Invoice
            </button>
            <button type="button" onClick={() => setPointer((current) => ({ ...current, tone: current.tone === "guide" ? "mistake" : "guide" }))}>
              Toggle tone
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const root = document.getElementById("harness");
if (root) {
  createRoot(root).render(<StrictMode>{wiring ? <AppMode app={wiring} /> : <MockMode />}</StrictMode>);
}
