// Checks the step engine (web/src/engine/stepEngine.ts) against a fake
// HisaabController that keeps its state in a plain object, with a small
// three-step pack: open Sales Invoice, pick the party, save.
//
//   server/node_modules/.bin/tsx scripts/checks/engine-stepEngine.ts
//
// Time is faked through Date.now (rate limits); the engine's short
// "what is on screen" checks use real timers, so the script sleeps for them.

import { createStepEngine, VISIBILITY_CHECK_DELAYS_MS } from "../../web/src/engine/stepEngine";
import type { HisaabController, PracticeEvent, StepEngine, StepEngineEvent } from "../../web/src/contracts";
import { HISAAB_BUSINESS, HISAAB_TARGETS, hisaabTargetLabel } from "../../shared/hisaab";
import type { HisaabInvoice, HisaabLine, HisaabState } from "../../shared/hisaab";
import type { LanguageCode } from "../../shared/languages";
import type { PracticeMistake, PracticeStep, SkillPack } from "../../shared/pack";

// ── Harness ─────────────────────────────────────────────────────────────────

let fakeNow = 1_700_000_000_000;
Date.now = () => fakeNow;
const advance = (ms: number): void => {
  fakeNow += ms;
};
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
/** Long enough for every visibility check to have run. */
const SETTLE_MS = Math.max(...VISIBILITY_CHECK_DELAYS_MS) + 60;
const FIRST_CHECK_MS = Math.min(...VISIBILITY_CHECK_DELAYS_MS) + 30;

let failures = 0;
let passes = 0;
function check(name: string, passed: boolean, detail = ""): void {
  if (passed) passes += 1;
  else failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? `\n        ${detail}` : ""}`);
}
function checkEqual<T>(name: string, actual: T, expected: T): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  check(name, a === e, `expected ${e}\n        actual   ${a}`);
}

function emptyLine(): HisaabLine {
  return { itemId: null, itemName: null, hsn: null, qty: 1, rate: 0, gstRate: 0, taxable: 0 };
}
function blankInvoice(kind: HisaabInvoice["kind"] = null): HisaabInvoice {
  return {
    kind,
    number: kind === "sales" ? "INV-0001" : kind === "purchase" ? "PUR-0001" : "",
    partyId: null,
    partyName: null,
    partyState: null,
    placeOfSupply: null,
    taxType: null,
    lines: [emptyLine()],
    lineCount: 1,
    taxable: 0,
    cgst: 0,
    sgst: 0,
    igst: 0,
    total: 0,
    taxDetailsOpen: false,
    saved: false,
    printed: false,
  };
}
function initialState(): HisaabState {
  return { screen: "dashboard", business: { ...HISAAB_BUSINESS }, invoice: blankInvoice(), savedInvoices: [], lastClicked: null, formError: null };
}

type Listener = (state: HisaabState, event: PracticeEvent | null) => void;

/** The targets a screen shows (line targets for every line). */
function visibleTargetsFor(state: HisaabState): { id: string; label: string }[] {
  const visible: { id: string; label: string }[] = [];
  for (const target of HISAAB_TARGETS) {
    if (target.screen !== "any" && target.screen !== state.screen) continue;
    if (target.id.startsWith("inv.line-0.")) {
      const field = target.id.slice("inv.line-0.".length);
      state.invoice.lines.forEach((_, index) => visible.push({ id: `inv.line-${index}.${field}`, label: hisaabTargetLabel(`inv.line-${index}.${field}`) }));
      continue;
    }
    visible.push({ id: target.id, label: target.label });
  }
  return visible;
}

/**
 * A stand-in for the real controller: plain state, visible targets derived from the screen.
 * With renderLagMs, the visible targets are those of the screen rendered that long ago (an app that reads the DOM).
 */
function createFakeHisaab(start: HisaabState = initialState(), renderLagMs = 0) {
  let state = start;
  let rendered = start;
  const listeners = new Set<Listener>();
  const notify = (event: PracticeEvent | null): void => {
    for (const listener of [...listeners]) listener(state, event);
  };
  const apply = (change: (draft: HisaabState) => void): void => {
    const draft = structuredClone(state);
    change(draft);
    draft.invoice.lineCount = draft.invoice.lines.length;
    state = draft;
    if (renderLagMs <= 0) rendered = draft;
    else setTimeout(() => (rendered = draft), renderLagMs);
  };
  const controller: HisaabController = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    reset() {
      state = initialState();
      rendered = state;
      notify(null);
    },
    visibleTargets() {
      return visibleTargetsFor(rendered);
    },
  };
  return {
    controller,
    click(targetId: string, change: (draft: HisaabState) => void = () => {}): void {
      apply((draft) => {
        change(draft);
        draft.lastClicked = targetId;
      });
      notify({ kind: "click", targetId, label: hisaabTargetLabel(targetId) });
    },
    change(targetId: string, value: string, change: (draft: HisaabState) => void): void {
      apply(change);
      notify({ kind: "change", targetId, value });
    },
    listenerCount: (): number => listeners.size,
  };
}

/** Engine events as short strings, so a sequence reads at a glance. */
function describe(event: StepEngineEvent): string {
  switch (event.kind) {
    case "step-started":
      return `started:${event.index}`;
    case "step-done":
      return `done:${event.index}:${event.withoutHelp ? "clean" : "helped"}`;
    case "mistake":
      return `mistake:${event.mistake?.id ?? "generic"}:${event.clickedId ?? "-"}`;
    case "pointer-changed":
      return `pointer:${event.targetId ?? "none"}:${event.tone}`;
    case "all-done":
      return "all-done";
  }
}

function record(engine: StepEngine) {
  const events: StepEngineEvent[] = [];
  engine.subscribe((event) => events.push(event));
  return {
    events,
    /** The events since the last call, described. */
    take(): string[] {
      return events.splice(0, events.length).map(describe);
    },
    lastMistake(): Extract<StepEngineEvent, { kind: "mistake" }> | null {
      for (let index = events.length - 1; index >= 0; index -= 1) {
        const event = events[index];
        if (event.kind === "mistake") return event;
      }
      return null;
    },
  };
}

// ── A small pack ────────────────────────────────────────────────────────────

const PURCHASE_MISTAKE: PracticeMistake = {
  id: "purchase",
  whenClicked: ["dash.purchase-bill"],
  say: {
    en: "That is Purchase Bill, for buying. We are selling, so go back with [[point:nav.home|Home]].",
    kn: "ಅದು Purchase Bill. ನಾವು ಮಾರುತ್ತಿದ್ದೇವೆ, [[point:nav.home|Home]] ಒತ್ತಿ.",
    hi: "यह Purchase Bill है। [[point:nav.home|Home]] दबाइए।",
  },
  recoverTarget: "nav.home",
};

function makePack(firstStepMistakes: PracticeMistake[] = [PURCHASE_MISTAKE]): SkillPack {
  const text = (en: string) => ({ en });
  return {
    id: "check-pack",
    version: 1,
    title: text("Check pack"),
    subtitle: text("Three steps"),
    skill: "GST billing",
    jobRoles: text("Billing clerk"),
    app: "hisaab",
    minutes: 3,
    languages: ["en", "kn", "hi"],
    intro: text("Let's begin."),
    concept: { title: text("GST"), narration: text("[[canvas:new board flowchart right|GST]]"), outro: text("Now practice.") },
    practice: {
      intro: text("Open Hisaab."),
      steps: [
        {
          id: "open-sales",
          target: "dash.sales-invoice",
          title: text("Open Sales Invoice"),
          say: { en: "Click Sales Invoice.", kn: "Sales Invoice ಮೇಲೆ click ಮಾಡಿ.", hi: "Sales Invoice पर click कीजिए।" },
          doneWhen: [{ path: "screen", op: "eq", value: "sales-invoice" }],
          praise: text("Super!"),
          mistakes: firstStepMistakes,
        },
        {
          id: "pick-party",
          target: "inv.party",
          title: text("Pick the party"),
          say: text("Choose Sri Lakshmi Traders as the party."),
          hint: { en: "Open the Party list and choose Sri Lakshmi Traders.", hi: "Party list खोलिए और Sri Lakshmi Traders चुनिए।" },
          doneWhen: [{ path: "invoice.partyId", op: "eq", value: "p-lakshmi" }],
          allowedTargets: ["inv.place-of-supply"],
          mistakes: [
            {
              id: "other-state",
              whenState: [{ path: "invoice.partyId", op: "eq", value: "p-mehta" }],
              say: text("Mehta Textiles is in Maharashtra. Choose Sri Lakshmi Traders."),
            },
          ],
        },
        {
          id: "save",
          target: "inv.save",
          title: text("Save"),
          say: text("Click Save Invoice."),
          doneWhen: [{ path: "invoice.saved", op: "truthy" }],
        },
      ],
      outro: text("Done!"),
    },
    quiz: { intro: text("Quiz."), questions: [], outro: text("Bye.") },
    faq: [],
    triggers: ["gst"],
  };
}

// State changes the fake app makes for each control.
const openSales = (draft: HisaabState): void => {
  draft.screen = "sales-invoice";
  draft.invoice = blankInvoice("sales");
};
const openPurchase = (draft: HisaabState): void => {
  draft.screen = "purchase-bill";
  draft.invoice = blankInvoice("purchase");
};
const leaveForm = (draft: HisaabState): void => {
  draft.screen = "dashboard";
  draft.invoice = blankInvoice();
};
const chooseParty =
  (partyId: string | null) =>
  (draft: HisaabState): void => {
    draft.invoice.partyId = partyId;
  };

// ── The main walk-through ───────────────────────────────────────────────────

async function mainWalkThrough(): Promise<void> {
  console.log("\n— main walk-through —");
  const hisaab = createFakeHisaab();
  let language: LanguageCode = "en";
  const engine = createStepEngine({ pack: makePack(), practice: hisaab.controller, getLanguage: () => language });
  const log = record(engine);

  checkEqual("before start: nothing is current", { index: engine.currentIndex, step: engine.currentStep(), statuses: engine.statuses() }, { index: -1, step: null, statuses: ["todo", "todo", "todo"] });
  checkEqual("before start: hint() has nothing to say", engine.hint(), "");

  const startedAt = Date.now();
  engine.start();
  checkEqual("start: step 1 starts, then the pointer goes to Sales Invoice", log.take(), ["started:0", "pointer:dash.sales-invoice:guide"]);
  checkEqual("start: statuses", engine.statuses(), ["current", "todo", "todo"]);
  checkEqual("start: currentIndex / currentStep", [engine.currentIndex, engine.currentStep()?.id], [0, "open-sales"]);
  checkEqual("start: pointerTarget", engine.pointerTarget(), { targetId: "dash.sales-invoice", tone: "guide" });
  checkEqual("start: stats.startedAt is the start time", engine.stats().startedAt, startedAt);
  check("start: subscribed to the practice app once", hisaab.listenerCount() === 1);
  await sleep(SETTLE_MS);
  checkEqual("start: nothing moves while the step's element is on screen", log.take(), []);

  // A wrong click the pack knows: Purchase Bill instead of Sales Invoice.
  advance(2000);
  hisaab.click("dash.purchase-bill", openPurchase);
  const purchase = log.lastMistake();
  checkEqual("Purchase Bill: the pack's mistake, then the arrow goes to Home in red", log.take(), ["mistake:purchase:dash.purchase-bill", "pointer:nav.home:mistake"]);
  checkEqual("Purchase Bill: the pack's line (with its point marker) and the clicked label", [purchase?.say, purchase?.clickedLabel], [PURCHASE_MISTAKE.say.en, "Purchase Bill"]);
  checkEqual("Purchase Bill: pointerTarget is Home", engine.pointerTarget(), { targetId: "nav.home", tone: "mistake" });
  await sleep(SETTLE_MS);
  checkEqual("Purchase Bill: the arrow waits on Home while the learner is on the wrong screen", log.take(), []);

  // Recovery by clicking the recover target.
  advance(500);
  hisaab.click("nav.home", leaveForm);
  checkEqual("Home: no mistake, the arrow returns to Sales Invoice", log.take(), ["pointer:dash.sales-invoice:guide"]);
  await sleep(SETTLE_MS);
  checkEqual("Home: nothing else moves", log.take(), []);

  // The same mistake within 4 s: not said again, but the arrow still shows the way out.
  advance(1000);
  hisaab.click("dash.purchase-bill", openPurchase);
  checkEqual("Purchase Bill again within 4 s: no words, the arrow still goes to Home", log.take(), ["pointer:nav.home:mistake"]);
  checkEqual("Purchase Bill again within 4 s: not counted", engine.stats().mistakesCaught, 1);

  // Getting back another way (Cancel on the purchase form) is not a new mistake, and the arrow comes back.
  await sleep(FIRST_CHECK_MS);
  advance(300);
  hisaab.click("pur.cancel", leaveForm);
  checkEqual("Cancel while recovering: no generic correction", log.take(), []);
  await sleep(FIRST_CHECK_MS);
  checkEqual("Cancel while recovering: back on the dashboard, the arrow returns to Sales Invoice", log.take(), ["pointer:dash.sales-invoice:guide"]);

  // After 4 s the same mistake is said again, in the language chosen now.
  advance(4100);
  language = "kn";
  hisaab.click("dash.purchase-bill", openPurchase);
  const kannadaPurchase = log.lastMistake();
  checkEqual("Purchase Bill after 4 s: said again", log.take(), ["mistake:purchase:dash.purchase-bill", "pointer:nav.home:mistake"]);
  checkEqual("…in the language chosen now (Kannada)", kannadaPurchase?.say, PURCHASE_MISTAKE.say.kn);
  checkEqual("…and counted", engine.stats().mistakesCaught, 2);
  language = "en";
  hisaab.click("nav.home", leaveForm);
  log.take();

  // Step 1 done → step 2 starts.
  advance(800);
  hisaab.click("dash.sales-invoice", openSales);
  checkEqual("Sales Invoice: step 1 done (helped), step 2 starts, the arrow goes to Party", log.take(), ["done:0:helped", "started:1", "pointer:inv.party:guide"]);
  checkEqual("step 2: statuses", engine.statuses(), ["done", "current", "todo"]);

  // Form fields are never wrong clicks.
  hisaab.click("inv.party");
  hisaab.change("inv.place-of-supply", "Kerala", (draft) => {
    draft.invoice.placeOfSupply = "Kerala";
  });
  hisaab.click("inv.line-0.qty");
  hisaab.change("inv.line-0.qty", "2", (draft) => {
    draft.invoice.lines[0].qty = 2;
  });
  hisaab.click("inv.tax-summary", (draft) => {
    draft.invoice.taxDetailsOpen = true;
  });
  checkEqual("form fields (party, place of supply, qty, tax details): no corrections", log.take(), []);

  // A generic wrong click on an action element.
  advance(1000);
  hisaab.click("inv.add-line", (draft) => {
    draft.invoice.lines.push(emptyLine());
  });
  const addLine = log.lastMistake();
  checkEqual("Add Item: a generic correction", log.take(), ["mistake:generic:inv.add-line"]);
  checkEqual("Add Item: the English line names both elements", addLine?.say, "That is Add Item. For this step we need Party. Follow the blue arrow.");
  checkEqual("Add Item: mistake is null and the label is the on-screen one", [addLine?.mistake ?? null, addLine?.clickedLabel], [null, "Add Item"]);
  checkEqual("Add Item: the arrow stays on Party", engine.pointerTarget(), { targetId: "inv.party", tone: "guide" });

  // Generic corrections: at most one per 3 s, and the same one not within 4 s.
  const addLineSaidAt = Date.now();
  advance(1000);
  hisaab.click("inv.line-1.remove", (draft) => {
    draft.invoice.lines.splice(1, 1);
  });
  checkEqual("Remove line 1 s after a generic correction: held back (3 s rule)", log.take(), []);
  advance(2100);
  language = "kn";
  hisaab.click("inv.add-line", (draft) => {
    draft.invoice.lines.push(emptyLine());
  });
  checkEqual(`Add Item again ${Date.now() - addLineSaidAt} ms later: held back (same correction, 4 s rule)`, log.take(), []);
  hisaab.click("inv.line-1.remove", (draft) => {
    draft.invoice.lines.splice(1, 1);
  });
  const removeLine = log.lastMistake();
  checkEqual("Remove line 3.1 s after the last generic correction: said", log.take(), ["mistake:generic:inv.line-1.remove"]);
  checkEqual("generic line in Kannada, with the line number", removeLine?.say, "ಅದು Remove line (line 2). ಈ step ಗೆ Party ಬೇಕು. ನೀಲಿ arrow ನೋಡಿ.");
  advance(3100);
  language = "hi";
  hisaab.click("inv.add-line", (draft) => {
    draft.invoice.lines.push(emptyLine());
  });
  const hindiAddLine = log.lastMistake();
  checkEqual("Add Item after both windows: said", log.take(), ["mistake:generic:inv.add-line"]);
  checkEqual("generic line in Hindi", hindiAddLine?.say, "यह Add Item है। इस step के लिए Party चाहिए। नीले arrow को देखिए।");
  for (const [code, expected] of [
    ["ta", "அது Add Item. இந்த step-க்கு Party வேண்டும். நீல arrow-ஐப் பாருங்கள்."],
    ["te", "అది Add Item. ఈ step కి Party కావాలి. నీలి arrow ని చూడండి."],
  ] as const) {
    advance(4100);
    language = code;
    hisaab.click("inv.add-line", (draft) => {
      draft.invoice.lines.push(emptyLine());
    });
    checkEqual(`generic line in ${code === "ta" ? "Tamil" : "Telugu"}`, log.lastMistake()?.say, expected);
    log.take();
  }
  language = "en";

  // whenState mistakes are edge-triggered.
  advance(5000);
  hisaab.change("inv.party", "p-mehta", chooseParty("p-mehta"));
  const otherState = log.lastMistake();
  checkEqual("Mehta Textiles: the pack's state mistake fires", log.take(), ["mistake:other-state:-"]);
  checkEqual("state mistake: no click, said in English", [otherState?.clickedId ?? null, otherState?.say], [null, "Mehta Textiles is in Maharashtra. Choose Sri Lakshmi Traders."]);
  hisaab.change("inv.line-0.qty", "3", (draft) => {
    draft.invoice.lines[0].qty = 3;
  });
  checkEqual("still Mehta after another change: not repeated", log.take(), []);
  hisaab.change("inv.party", "p-cash", chooseParty("p-cash"));
  advance(1000);
  hisaab.change("inv.party", "p-mehta", chooseParty("p-mehta"));
  checkEqual("Mehta again within 4 s: a new edge, but held back", log.take(), []);
  hisaab.change("inv.party", "p-cash", chooseParty("p-cash"));
  advance(4100);
  hisaab.change("inv.party", "p-mehta", chooseParty("p-mehta"));
  checkEqual("Mehta again after 4 s: fires again", log.take(), ["mistake:other-state:-"]);

  // Hints.
  language = "hi";
  checkEqual("hint(): the step's hint in the current language", engine.hint(), "Party list खोलिए और Sri Lakshmi Traders चुनिए।");
  language = "en";
  checkEqual("hint(): counted", engine.stats().hintsUsed, 1);

  // Cancel throws the form away: a generic correction, then the arrow shows the way back.
  advance(3100);
  hisaab.click("inv.cancel", leaveForm);
  const cancel = log.lastMistake();
  checkEqual("Cancel: a generic correction", log.take(), ["mistake:generic:inv.cancel"]);
  checkEqual("Cancel: the line", cancel?.say, "That is Cancel. For this step we need Party. Follow the blue arrow.");
  await sleep(FIRST_CHECK_MS);
  checkEqual("Cancel: Party is gone, so the arrow points the way back (Sales Invoice)", log.take(), ["pointer:dash.sales-invoice:guide"]);
  hisaab.click("dash.sales-invoice", openSales);
  checkEqual("following the way back is not a mistake", log.take(), []);
  await sleep(FIRST_CHECK_MS);
  checkEqual("back on the form: the arrow returns to Party (step 1 still holds, no going back)", log.take(), ["pointer:inv.party:guide"]);
  checkEqual("back on the form: still on step 2", engine.currentIndex, 1);

  // Step 2 done → step 3.
  hisaab.change("inv.party", "p-lakshmi", chooseParty("p-lakshmi"));
  checkEqual("Sri Lakshmi Traders: step 2 done (helped), step 3 starts", log.take(), ["done:1:helped", "started:2", "pointer:inv.save:guide"]);

  // Leaving the form at step 3 undoes step 2: the lesson goes back to it on return.
  advance(3100);
  hisaab.click("nav.home", leaveForm);
  checkEqual("Home on step 3: a generic correction", log.take(), ["mistake:generic:nav.home"]);
  await sleep(FIRST_CHECK_MS);
  checkEqual("Home on step 3: the arrow points the way back", log.take(), ["pointer:dash.sales-invoice:guide"]);
  hisaab.click("dash.sales-invoice", openSales);
  await sleep(FIRST_CHECK_MS);
  checkEqual("back on a fresh form: the party is gone, so step 2 starts again", log.take(), ["started:1", "pointer:inv.party:guide"]);
  checkEqual("back to step 2: statuses", engine.statuses(), ["done", "current", "todo"]);
  hisaab.change("inv.party", "p-lakshmi", chooseParty("p-lakshmi"));
  checkEqual("step 2 again: done, step 3 starts", log.take(), ["done:1:helped", "started:2", "pointer:inv.save:guide"]);

  // Save → all done.
  advance(10_000);
  const finishTime = Date.now();
  hisaab.click("inv.save", (draft) => {
    draft.invoice.saved = true;
    draft.screen = "invoice-preview";
  });
  checkEqual("Save: step 3 done, the pointer lets go, all done", log.take(), ["done:2:helped", "pointer:none:guide", "all-done"]);
  checkEqual("all done: statuses", engine.statuses(), ["done", "done", "done"]);
  checkEqual("all done: no current step, no pointer", [engine.currentStep(), engine.pointerTarget()], [null, { targetId: null, tone: "guide" }]);
  checkEqual("all done: hint() has nothing to say", engine.hint(), "");
  checkEqual(
    "all done: stats",
    engine.stats(),
    { stepsTotal: 3, stepsDone: 3, stepsWithoutHelp: 0, mistakesCaught: 11, hintsUsed: 1, startedAt, finishedAt: finishTime },
  );
  hisaab.click("preview.new", openSales);
  checkEqual("after all done: clicks are ignored", log.take(), []);

  engine.stop();
  checkEqual("stop: unsubscribed from the practice app", hisaab.listenerCount(), 0);
  checkEqual("stop: no pointer event when there was no pointer", log.take(), []);
}

// ── Already-done steps chain ────────────────────────────────────────────────

async function chainCheck(): Promise<void> {
  console.log("\n— already-done steps —");
  const state = initialState();
  state.screen = "sales-invoice";
  state.invoice = blankInvoice("sales");
  state.invoice.partyId = "p-lakshmi";
  const hisaab = createFakeHisaab(state);
  const engine = createStepEngine({ pack: makePack(), practice: hisaab.controller, getLanguage: () => "en" });
  const log = record(engine);
  engine.start();
  checkEqual("start on a form that already has the party: steps 1 and 2 complete at once", log.take(), ["started:0", "done:0:clean", "started:1", "done:1:clean", "started:2", "pointer:inv.save:guide"]);
  checkEqual("chained: stats", [engine.stats().stepsDone, engine.stats().stepsWithoutHelp], [2, 2]);
  hisaab.click("inv.save", (draft) => {
    draft.invoice.saved = true;
    draft.screen = "invoice-preview";
  });
  checkEqual("save: all done", log.take(), ["done:2:clean", "pointer:none:guide", "all-done"]);
  checkEqual("chained: every step without help", engine.stats().stepsWithoutHelp, 3);

  // Restart: start() again begins from step 1 with fresh stats.
  hisaab.controller.reset();
  engine.start();
  checkEqual("restart after reset: step 1 again", log.take(), ["started:0", "pointer:dash.sales-invoice:guide"]);
  checkEqual("restart: fresh stats", [engine.stats().stepsDone, engine.stats().finishedAt, engine.stats().mistakesCaught], [0, null, 0]);
  check("restart: still one subscription", hisaab.listenerCount() === 1);
  engine.stop();
  checkEqual("stop with the pointer on: it lets go", log.take(), ["pointer:none:guide"]);
  hisaab.click("dash.sales-invoice", openSales);
  checkEqual("after stop: changes are ignored", log.take(), []);
  checkEqual("after stop: pointerTarget is empty", engine.pointerTarget(), { targetId: null, tone: "guide" });
  await sleep(SETTLE_MS);
  checkEqual("after stop: no timers fire", log.take(), []);
}

// ── Recover targets that leave the screen or never show ─────────────────────

async function recoverTargetCheck(): Promise<void> {
  console.log("\n— recover targets —");
  {
    const mistake: PracticeMistake = { ...PURCHASE_MISTAKE, recoverTarget: "pur.cancel" };
    const hisaab = createFakeHisaab();
    const engine = createStepEngine({ pack: makePack([mistake]), practice: hisaab.controller, getLanguage: () => "en" });
    const log = record(engine);
    engine.start();
    log.take();
    hisaab.click("dash.purchase-bill", openPurchase);
    checkEqual("recover target on the wrong screen (Cancel)", log.take(), ["mistake:purchase:dash.purchase-bill", "pointer:pur.cancel:mistake"]);
    await sleep(FIRST_CHECK_MS);
    hisaab.click("nav.home", leaveForm);
    checkEqual("Home instead: not a new mistake", log.take(), []);
    await sleep(FIRST_CHECK_MS);
    checkEqual("the recover target left the screen: the arrow returns", log.take(), ["pointer:dash.sales-invoice:guide"]);
    engine.stop();
  }
  {
    const mistake: PracticeMistake = { ...PURCHASE_MISTAKE, recoverTarget: "nav.nowhere" };
    const hisaab = createFakeHisaab();
    const engine = createStepEngine({ pack: makePack([mistake]), practice: hisaab.controller, getLanguage: () => "en" });
    const log = record(engine);
    engine.start();
    log.take();
    hisaab.click("dash.purchase-bill", openPurchase);
    checkEqual("a recover target that doesn't exist", log.take(), ["mistake:purchase:dash.purchase-bill", "pointer:nav.nowhere:mistake"]);
    await sleep(SETTLE_MS);
    checkEqual("…is let go after the checks; the arrow shows the way back (Home), in one move", log.take(), ["pointer:nav.home:guide"]);
    engine.stop();
  }
}

// ── Listeners that act during an event ──────────────────────────────────────

async function reentrancyCheck(): Promise<void> {
  console.log("\n— listeners that act —");
  const hisaab = createFakeHisaab();
  const engine = createStepEngine({ pack: makePack(), practice: hisaab.controller, getLanguage: () => "en" });
  engine.subscribe(() => {
    throw new Error("a broken listener");
  });
  const log = record(engine);
  // When step 2 starts, this listener picks the party at once (the app notifies the engine mid-event).
  engine.subscribe((event) => {
    if (event.kind === "step-started" && event.index === 1) hisaab.change("inv.party", "p-lakshmi", chooseParty("p-lakshmi"));
  });
  const originalError = console.error;
  let errorsLogged = 0;
  console.error = () => {
    errorsLogged += 1;
  };
  try {
    engine.start();
    hisaab.click("dash.sales-invoice", openSales);
  } finally {
    console.error = originalError;
  }
  checkEqual(
    "a change made by a listener is handled after the current event, in order",
    log.take(),
    ["started:0", "pointer:dash.sales-invoice:guide", "done:0:clean", "started:1", "pointer:inv.party:guide", "done:1:clean", "started:2", "pointer:inv.save:guide"],
  );
  check("a throwing listener doesn't stop the others", errorsLogged > 0);

  // stop() from a listener ends the run at once.
  const hisaab2 = createFakeHisaab();
  const engine2 = createStepEngine({ pack: makePack(), practice: hisaab2.controller, getLanguage: () => "en" });
  const log2 = record(engine2);
  engine2.subscribe((event) => {
    if (event.kind === "step-done") engine2.stop();
  });
  engine2.start();
  hisaab2.click("dash.sales-invoice", openSales);
  checkEqual("stop() inside step-done: nothing after it but the pointer letting go", log2.take(), ["started:0", "pointer:dash.sales-invoice:guide", "done:0:clean", "pointer:none:guide"]);
  await sleep(SETTLE_MS);
  checkEqual("stopped run: no late events", log2.take(), []);
}

// ── Later steps, screens that can't be opened again, mistakes put right ─────

const en = (text: string) => ({ en: text });
const OPEN_SALES_STEP: PracticeStep = { id: "open-sales", target: "dash.sales-invoice", title: en("Open"), say: en("Click Sales Invoice."), doneWhen: [{ path: "screen", op: "eq", value: "sales-invoice" }] };
const PARTY_STEP: PracticeStep = { id: "pick-party", target: "inv.party", title: en("Party"), say: en("Choose Sri Lakshmi Traders."), doneWhen: [{ path: "invoice.partyId", op: "eq", value: "p-lakshmi" }] };
const TAX_STEP: PracticeStep = { id: "tax", target: "inv.tax-summary", title: en("Tax"), say: en("Click Tax Details."), doneWhen: [{ path: "invoice.taxDetailsOpen", op: "eq", value: true }] };
const SAVE_STEP: PracticeStep = { id: "save", target: "inv.save", title: en("Save"), say: en("Click Save Invoice."), doneWhen: [{ path: "invoice.saved", op: "eq", value: true }] };
const PRINT_STEP: PracticeStep = { id: "print", target: "preview.print", title: en("Print"), say: en("Click Print."), doneWhen: [{ path: "invoice.printed", op: "eq", value: true }] };
const REPORTS_STEP: PracticeStep = { id: "reports", target: "dash.reports", title: en("Reports"), say: en("Click Reports."), doneWhen: [{ path: "screen", op: "eq", value: "reports" }] };

function packWithSteps(steps: PracticeStep[]): SkillPack {
  const pack = makePack();
  return { ...pack, practice: { ...pack.practice, steps } };
}

// The fake app saves whatever is on the form (the real one checks party, item and qty first).
const saveForm = (draft: HisaabState): void => {
  draft.invoice.saved = true;
  draft.screen = "invoice-preview";
};
const print = (draft: HisaabState): void => {
  draft.invoice.printed = true;
};
/** Home keeps a saved bill as the last document (an unsaved form is thrown away). */
const goHome = (draft: HisaabState): void => {
  draft.screen = "dashboard";
  if (!draft.invoice.saved) draft.invoice = blankInvoice();
};

async function laterStepCheck(): Promise<void> {
  console.log("\n— going straight to a later step —");
  const steps = [OPEN_SALES_STEP, PARTY_STEP, TAX_STEP, SAVE_STEP, PRINT_STEP];
  {
    const hisaab = createFakeHisaab();
    const engine = createStepEngine({ pack: packWithSteps(steps), practice: hisaab.controller, getLanguage: () => "en" });
    const log = record(engine);
    engine.start();
    hisaab.click("dash.sales-invoice", openSales);
    hisaab.change("inv.party", "p-lakshmi", chooseParty("p-lakshmi"));
    log.take();
    hisaab.click("inv.save", saveForm);
    checkEqual("Save on the Tax Details step: Save ticks, Tax Details is passed over, Print starts", log.take(), ["done:3:clean", "started:4", "pointer:preview.print:guide"]);
    checkEqual("…Tax Details stays unticked", engine.statuses(), ["done", "done", "todo", "done", "current"]);
    hisaab.click("preview.print", print);
    checkEqual("Print: all done", log.take(), ["done:4:clean", "pointer:none:guide", "all-done"]);
    checkEqual("…stats count only what was done", [engine.stats().stepsDone, engine.stats().stepsTotal, engine.stats().mistakesCaught], [4, 5, 0]);
    engine.stop();
  }
  {
    const hisaab = createFakeHisaab();
    const engine = createStepEngine({ pack: packWithSteps(steps), practice: hisaab.controller, getLanguage: () => "en" });
    const log = record(engine);
    engine.start();
    hisaab.click("dash.sales-invoice", openSales);
    log.take();
    advance(5000);
    hisaab.click("inv.save", saveForm);
    checkEqual("Save on the Party step, a bill saved with no party: a correction, never the goal", log.take(), ["mistake:generic:inv.save"]);
    checkEqual("…still on the Party step", engine.currentIndex, 1);
    advance(5000);
    hisaab.click("preview.print", print);
    checkEqual("Print on that bill: a correction, never the goal", log.take(), ["mistake:generic:preview.print"]);
    checkEqual("…still on the Party step, nothing ticked after it", [engine.currentIndex, engine.statuses()], [1, ["done", "current", "todo", "todo", "todo"]]);
    engine.stop();
  }
  {
    const hisaab = createFakeHisaab();
    const engine = createStepEngine({ pack: packWithSteps(steps), practice: hisaab.controller, getLanguage: () => "en" });
    const log = record(engine);
    engine.start();
    hisaab.click("dash.sales-invoice", openSales);
    log.take();
    hisaab.click("inv.tax-summary", (draft) => {
      draft.invoice.taxDetailsOpen = true;
    });
    checkEqual("Tax Details on the Party step: a form field, no correction and no jump", [log.take(), engine.currentIndex], [[], 1]);
    hisaab.change("inv.party", "p-lakshmi", chooseParty("p-lakshmi"));
    checkEqual("…the party then ticks it and the open Tax Details too", log.take(), ["done:1:clean", "started:2", "done:2:clean", "started:3", "pointer:inv.save:guide"]);
    engine.stop();
  }
}

async function noWayBackCheck(): Promise<void> {
  console.log("\n— leaving a screen that can't be opened again —");
  const steps = [OPEN_SALES_STEP, PARTY_STEP, SAVE_STEP, PRINT_STEP];
  const leaves: Array<[string, string, (draft: HisaabState) => void]> = [
    ["Home", "nav.home", goHome],
    ["New Invoice", "preview.new", openSales],
  ];
  for (const [label, targetId, leave] of leaves) {
    const hisaab = createFakeHisaab();
    const engine = createStepEngine({ pack: packWithSteps(steps), practice: hisaab.controller, getLanguage: () => "en" });
    const log = record(engine);
    engine.start();
    hisaab.click("dash.sales-invoice", openSales);
    hisaab.change("inv.party", "p-lakshmi", chooseParty("p-lakshmi"));
    hisaab.click("inv.save", saveForm);
    log.take();
    await sleep(SETTLE_MS);
    checkEqual(`on the bill preview: the arrow stays on Print (${label})`, [log.take(), engine.pointerTarget()], [[], { targetId: "preview.print", tone: "guide" }]);
    hisaab.click(targetId, leave);
    checkEqual(`${label} on the preview before Print: no correction, Print is passed over, all done`, log.take(), ["pointer:none:guide", "all-done"]);
    checkEqual(`…Print stays unticked (${label})`, [engine.statuses(), engine.stats().stepsDone, engine.stats().mistakesCaught], [["done", "done", "done", "todo"], 3, 0]);
    await sleep(SETTLE_MS);
    checkEqual(`…and nothing comes after (${label})`, log.take(), []);
    engine.stop();
  }
  {
    // An app that lists what is on screen from the DOM still shows the preview for a moment after Home.
    const hisaab = createFakeHisaab(initialState(), 20);
    const engine = createStepEngine({ pack: packWithSteps(steps), practice: hisaab.controller, getLanguage: () => "en" });
    const log = record(engine);
    engine.start();
    hisaab.click("dash.sales-invoice", openSales);
    hisaab.change("inv.party", "p-lakshmi", chooseParty("p-lakshmi"));
    hisaab.click("inv.save", saveForm);
    await sleep(SETTLE_MS);
    log.take();
    hisaab.click("nav.home", goHome);
    checkEqual("Home while the preview is still drawn: the usual correction first", log.take(), ["mistake:generic:nav.home"]);
    await sleep(FIRST_CHECK_MS);
    checkEqual("…once the dashboard is drawn, Print is passed over", log.take(), ["pointer:none:guide", "all-done"]);
    engine.stop();
  }
  {
    // A saved bill was not thrown away: coming back to a step's screen never sends the lesson back to the form.
    const hisaab = createFakeHisaab();
    const engine = createStepEngine({ pack: packWithSteps([OPEN_SALES_STEP, PARTY_STEP, SAVE_STEP, REPORTS_STEP]), practice: hisaab.controller, getLanguage: () => "en" });
    const log = record(engine);
    engine.start();
    hisaab.click("dash.sales-invoice", openSales);
    hisaab.change("inv.party", "p-lakshmi", chooseParty("p-lakshmi"));
    hisaab.click("inv.save", saveForm);
    log.take();
    await sleep(FIRST_CHECK_MS);
    checkEqual("on the preview, the Reports step: the arrow shows the way back (Home)", log.take(), ["pointer:nav.home:guide"]);
    hisaab.click("nav.home", goHome);
    await sleep(FIRST_CHECK_MS);
    checkEqual("Home with the bill saved: the arrow goes to Reports, no going back to the form steps", [log.take(), engine.currentIndex], [["pointer:dash.reports:guide"], 3]);
    engine.stop();
  }
}

async function putRightCheck(): Promise<void> {
  console.log("\n— a state mistake put right —");
  const QTY_STEP: PracticeStep = {
    id: "qty",
    target: "inv.line-0.qty",
    title: en("Qty"),
    say: en("Type 2 in Qty."),
    doneWhen: [
      { path: "invoice.lines.0.qty", op: "eq", value: 2 },
      { path: "invoice.lines.0.rate", op: "eq", value: 100 },
    ],
    allowedTargets: ["inv.line-0.rate"],
    mistakes: [
      { id: "qty-in-rate", whenState: [{ path: "invoice.lines.0.rate", op: "eq", value: 2 }], recoverTarget: "inv.line-0.rate", say: en("You typed 2 in Rate. Make the Rate 100 again.") },
      { id: "qty-too-many", whenState: [{ path: "invoice.lines.0.qty", op: "gt", value: 2 }], recoverTarget: "inv.line-0.qty", say: en("That's more than 2.") },
    ],
  };
  const onForm = (rate: number): HisaabState => {
    const state = initialState();
    state.screen = "sales-invoice";
    state.invoice = blankInvoice("sales");
    state.invoice.lines[0] = { ...state.invoice.lines[0], itemId: "i-rice", qty: 0, rate };
    return state;
  };
  const setRate = (rate: number) => (draft: HisaabState) => {
    draft.invoice.lines[0].rate = rate;
  };
  const setQty = (qty: number) => (draft: HisaabState) => {
    draft.invoice.lines[0].qty = qty;
  };
  const lesson = (rateAtStart: number) => {
    const hisaab = createFakeHisaab(onForm(rateAtStart));
    const engine = createStepEngine({ pack: packWithSteps([OPEN_SALES_STEP, QTY_STEP]), practice: hisaab.controller, getLanguage: () => "en" });
    const log = record(engine);
    engine.start();
    log.take();
    return { hisaab, engine, log };
  };
  {
    const { hisaab, engine, log } = lesson(100);
    hisaab.change("inv.line-0.rate", "2", setRate(2));
    checkEqual("2 in Rate: the correction, the arrow red on Rate", log.take(), ["mistake:qty-in-rate:-", "pointer:inv.line-0.rate:mistake"]);
    for (const rate of [1, 10]) hisaab.change("inv.line-0.rate", String(rate), setRate(rate));
    checkEqual("typing the Rate again (1, 10): the arrow waits on Rate", [log.take(), engine.pointerTarget()], [[], { targetId: "inv.line-0.rate", tone: "mistake" }]);
    hisaab.change("inv.line-0.rate", "100", setRate(100));
    checkEqual("Rate back to 100: the arrow returns to Qty", log.take(), ["pointer:inv.line-0.qty:guide"]);
    hisaab.change("inv.line-0.qty", "2", setQty(2));
    checkEqual("…then Qty 2 ticks the step", log.take(), ["done:1:helped", "pointer:none:guide", "all-done"]);
    engine.stop();
  }
  {
    const { hisaab, engine, log } = lesson(100);
    hisaab.change("inv.line-0.rate", "2", setRate(2));
    log.take();
    hisaab.change("inv.line-0.rate", "120", setRate(120));
    checkEqual("Rate changed to 120, still not 100: the arrow stays red on Rate", [log.take(), engine.pointerTarget()], [[], { targetId: "inv.line-0.rate", tone: "mistake" }]);
    engine.stop();
  }
  {
    const { hisaab, log, engine } = lesson(100);
    hisaab.change("inv.line-0.qty", "3", setQty(3));
    checkEqual("Qty 3: the correction, the arrow red on Qty", log.take(), ["mistake:qty-too-many:-", "pointer:inv.line-0.qty:mistake"]);
    hisaab.change("inv.line-0.qty", "", setQty(0));
    checkEqual("Qty cleared: the arrow is blue again", log.take(), ["pointer:inv.line-0.qty:guide"]);
    engine.stop();
  }
  {
    // Nothing of the step held when it started: the arrow waits for the step itself, as before.
    const { hisaab, engine, log } = lesson(0);
    hisaab.change("inv.line-0.rate", "2", setRate(2));
    log.take();
    hisaab.change("inv.line-0.rate", "100", setRate(100));
    checkEqual("a step that started with nothing right: the arrow stays on the recover target", [log.take(), engine.pointerTarget()], [[], { targetId: "inv.line-0.rate", tone: "mistake" }]);
    engine.stop();
  }
}

async function main(): Promise<void> {
  await mainWalkThrough();
  await chainCheck();
  await recoverTargetCheck();
  await reentrancyCheck();
  await laterStepCheck();
  await noWayBackCheck();
  await putRightCheck();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exitCode = failures > 0 ? 1 : 0;
}

void main();
