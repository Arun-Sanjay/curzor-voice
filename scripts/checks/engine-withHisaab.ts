// The step engine driven by the real Hisaab controller (web/src/practice/hisaab),
// through the demo's GST invoice flow: the wrong click on Purchase Bill, the
// recovery, a state mistake, a premature Save, and Save straight after the
// quantity (skipping Tax Details). Then both real packs (packs/*.json, seven
// steps ending with Print) through the ways a learner goes off the path:
// Save before Tax Details, Home or New Invoice on the bill before Print, Save
// with the wrong Qty, 10 in Rate, and a changed Place of Supply or Party.
//
//   server/node_modules/.bin/tsx scripts/checks/engine-withHisaab.ts

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createStepEngine, VISIBILITY_CHECK_DELAYS_MS } from "../../web/src/engine/stepEngine";
import type { StepEngineEvent } from "../../web/src/contracts";
import { createHisaabController } from "../../web/src/practice/hisaab/controller";
import type { SkillPack } from "../../shared/pack";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const SETTLE_MS = Math.max(...VISIBILITY_CHECK_DELAYS_MS) + 60;
let fakeNow = 1_700_000_000_000;
Date.now = () => fakeNow;

let failures = 0;
function checkEqual<T>(name: string, actual: T, expected: T): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) failures += 1;
  console.log(`${a === e ? "PASS" : "FAIL"}  ${name}${a === e ? "" : `\n        expected ${e}\n        actual   ${a}`}`);
}

function describe(event: StepEngineEvent): string {
  switch (event.kind) {
    case "step-started":
      return `started:${event.step.id}`;
    case "step-done":
      return `done:${event.step.id}:${event.withoutHelp ? "clean" : "helped"}`;
    case "mistake":
      return `mistake:${event.mistake?.id ?? "generic"}`;
    case "pointer-changed":
      return `pointer:${event.targetId ?? "none"}:${event.tone}`;
    case "all-done":
      return "all-done";
  }
}

const en = (text: string) => ({ en: text });
const PACK: SkillPack = {
  id: "gst-check",
  version: 1,
  title: en("GST sales invoice"),
  subtitle: en("check"),
  skill: "GST billing",
  jobRoles: en("Billing clerk"),
  app: "hisaab",
  minutes: 5,
  languages: ["en"],
  intro: en("Hi."),
  concept: { title: en("GST"), narration: en("[[canvas:new board flowchart right|GST]]"), outro: en("Practice.") },
  practice: {
    intro: en("Open Hisaab."),
    steps: [
      {
        id: "open-sales",
        target: "dash.sales-invoice",
        title: en("Open Sales Invoice"),
        say: en("Click Sales Invoice."),
        doneWhen: [
          { path: "screen", op: "eq", value: "sales-invoice" },
          { path: "invoice.kind", op: "eq", value: "sales" },
        ],
        mistakes: [{ id: "purchase", whenClicked: ["dash.purchase-bill"], say: en("That is Purchase Bill. Go back with Home."), recoverTarget: "nav.home" }],
      },
      {
        id: "party",
        target: "inv.party",
        title: en("Party"),
        say: en("Choose Sri Lakshmi Traders."),
        doneWhen: [{ path: "invoice.partyId", op: "eq", value: "p-lakshmi" }],
        allowedTargets: ["inv.place-of-supply"],
        mistakes: [{ id: "other-state", whenState: [{ path: "invoice.partyId", op: "eq", value: "p-mehta" }], say: en("Mehta is in Maharashtra.") }],
      },
      { id: "item", target: "inv.line-0.item", title: en("Item"), say: en("Choose Rice."), doneWhen: [{ path: "invoice.lines.0.itemId", op: "eq", value: "i-rice" }] },
      { id: "qty", target: "inv.line-0.qty", title: en("Qty"), say: en("Type 2."), doneWhen: [{ path: "invoice.lines.0.qty", op: "eq", value: 2 }] },
      { id: "tax", target: "inv.tax-summary", title: en("Tax Details"), say: en("Open Tax Details."), doneWhen: [{ path: "invoice.taxDetailsOpen", op: "truthy" }] },
      { id: "save", target: "inv.save", title: en("Save"), say: en("Click Save Invoice."), doneWhen: [{ path: "invoice.saved", op: "truthy" }] },
    ],
    outro: en("Done."),
  },
  quiz: { intro: en("Quiz."), questions: [], outro: en("Bye.") },
  faq: [],
  triggers: ["gst"],
};

async function demoFlow(): Promise<void> {
  console.log("— demo flow on the real Hisaab —");
  const hisaab = createHisaabController();
  const engine = createStepEngine({ pack: PACK, practice: hisaab, getLanguage: () => "en" });
  const log: string[] = [];
  engine.subscribe((event) => log.push(describe(event)));
  const take = (): string[] => log.splice(0, log.length);
  const { actions } = hisaab;

  hisaab.reset();
  engine.start();
  checkEqual("start", take(), ["started:open-sales", "pointer:dash.sales-invoice:guide"]);

  actions.openScreen("purchase-bill");
  checkEqual("Purchase Bill: caught, arrow to Home (red)", take(), ["mistake:purchase", "pointer:nav.home:mistake"]);
  await sleep(SETTLE_MS);
  checkEqual("…the arrow waits on Home", take(), []);
  actions.goHome();
  checkEqual("Home: the arrow returns to Sales Invoice", take(), ["pointer:dash.sales-invoice:guide"]);

  fakeNow += 5000;
  actions.openScreen("sales-invoice");
  checkEqual("Sales Invoice: step done, Party next", take(), ["done:open-sales:helped", "started:party", "pointer:inv.party:guide"]);

  fakeNow += 5000;
  actions.saveInvoice();
  checkEqual("Save before the party: a generic correction (Hisaab shows its own error too)", [take(), hisaab.getState().formError], [["mistake:generic"], "Choose a party first"]);

  actions.chooseParty("p-mehta");
  checkEqual("Mehta Textiles: the state mistake", take(), ["mistake:other-state"]);
  actions.setPlaceOfSupply("Karnataka");
  checkEqual("Place of Supply is allowed", take(), []);
  actions.chooseParty("p-lakshmi");
  checkEqual("Sri Lakshmi Traders: Item next", take(), ["done:party:helped", "started:item", "pointer:inv.line-0.item:guide"]);
  actions.chooseItem(0, "i-rice");
  checkEqual("Rice: Qty next", take(), ["done:item:clean", "started:qty", "pointer:inv.line-0.qty:guide"]);
  actions.setQty(0, "2");
  checkEqual("Qty 2: Tax Details next", take(), ["done:qty:clean", "started:tax", "pointer:inv.tax-summary:guide"]);
  actions.toggleTaxDetails();
  checkEqual("Tax Details: Save next", take(), ["done:tax:clean", "started:save", "pointer:inv.save:guide"]);
  actions.saveInvoice();
  checkEqual("Save: all done", take(), ["done:save:clean", "pointer:none:guide", "all-done"]);
  const stats = engine.stats();
  checkEqual("stats", [stats.stepsDone, stats.stepsWithoutHelp, stats.mistakesCaught, stats.hintsUsed], [6, 4, 3, 0]);
  engine.stop();
}

async function saveWithoutTaxDetails(): Promise<void> {
  console.log("— Save straight after the quantity —");
  const hisaab = createHisaabController();
  const engine = createStepEngine({ pack: PACK, practice: hisaab, getLanguage: () => "en" });
  const log: string[] = [];
  engine.subscribe((event) => log.push(describe(event)));
  const take = (): string[] => log.splice(0, log.length);
  const { actions } = hisaab;
  engine.start();
  actions.openScreen("sales-invoice");
  actions.chooseParty("p-lakshmi");
  actions.chooseItem(0, "i-rice");
  actions.setQty(0, "2");
  take();
  actions.saveInvoice();
  checkEqual("Save on the Tax Details step: the goal is reached, the lesson is done", take(), ["done:save:clean", "pointer:none:guide", "all-done"]);
  checkEqual("Tax Details stays unticked", engine.statuses(), ["done", "done", "done", "done", "todo", "done"]);
  checkEqual("stats count only what was done", [engine.stats().stepsDone, engine.stats().stepsTotal], [5, 6]);
  engine.stop();
}

async function cancelMidForm(): Promise<void> {
  console.log("— Cancel in the middle of the form —");
  const hisaab = createHisaabController();
  const engine = createStepEngine({ pack: PACK, practice: hisaab, getLanguage: () => "en" });
  const log: string[] = [];
  engine.subscribe((event) => log.push(describe(event)));
  const take = (): string[] => log.splice(0, log.length);
  const { actions } = hisaab;
  engine.start();
  actions.openScreen("sales-invoice");
  actions.chooseParty("p-lakshmi");
  actions.chooseItem(0, "i-rice");
  take();
  actions.cancel();
  checkEqual("Cancel on the Qty step: a generic correction", take(), ["mistake:generic"]);
  await sleep(SETTLE_MS);
  checkEqual("…the arrow shows the way back", take(), ["pointer:dash.sales-invoice:guide"]);
  actions.openScreen("sales-invoice");
  await sleep(SETTLE_MS);
  checkEqual("a fresh form: back to the Party step", take(), ["started:party", "pointer:inv.party:guide"]);
  engine.stop();
}

// ── The real packs ───────────────────────────────────────────────────────────

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
type RealLesson = { file: string; partyId: string; otherPartyId: string; state: string; otherState: string; itemId: string; qty: number; rate: number };
const REAL_LESSONS: RealLesson[] = [
  { file: "gst-sales-invoice.json", partyId: "p-lakshmi", otherPartyId: "p-mehta", state: "Karnataka", otherState: "Maharashtra", itemId: "i-rice", qty: 10, rate: 1250 },
  { file: "igst-interstate-invoice.json", partyId: "p-mehta", otherPartyId: "p-lakshmi", state: "Maharashtra", otherState: "Karnataka", itemId: "i-fan", qty: 5, rate: 2400 },
];

async function realPack(lesson: RealLesson): Promise<void> {
  const pack = JSON.parse(readFileSync(path.join(repoRoot, "packs", lesson.file), "utf8")) as SkillPack;
  const name = lesson.file.replace(/\.json$/, "");
  console.log(`— ${name} —`);
  checkEqual(`${name}: the seven steps`, pack.practice.steps.map((step) => step.id), ["open-sales", "pick-party", "choose-item", "qty", "tax-details", "save", "print"]);

  const begin = () => {
    const hisaab = createHisaabController();
    const engine = createStepEngine({ pack, practice: hisaab, getLanguage: () => "en" });
    const log: string[] = [];
    engine.subscribe((event) => log.push(describe(event)));
    engine.start();
    return { engine, actions: hisaab.actions, take: (): string[] => log.splice(0, log.length) };
  };
  type Lesson = ReturnType<typeof begin>;
  /** Up to the Qty step (the item chosen). */
  const toQty = ({ actions }: Lesson): void => {
    actions.openScreen("sales-invoice");
    actions.chooseParty(lesson.partyId);
    actions.chooseItem(0, lesson.itemId);
  };
  /** Up to the Tax Details step (the right Qty typed). */
  const toTaxDetails = (current: Lesson): void => {
    toQty(current);
    current.actions.setQty(0, String(lesson.qty));
  };

  {
    const current = begin();
    toTaxDetails(current);
    current.take();
    current.actions.saveInvoice();
    checkEqual(`${name}: Save before Tax Details: Save ticks and the arrow goes to Print`, current.take(), ["done:save:clean", "started:print", "pointer:preview.print:guide"]);
    checkEqual(`${name}: …Tax Details stays unticked`, current.engine.statuses(), ["done", "done", "done", "done", "todo", "done", "current"]);
    current.actions.print();
    checkEqual(`${name}: …Print: the lesson is done, 6 of 7 steps`, [current.take(), current.engine.stats().stepsDone], [["done:print:clean", "pointer:none:guide", "all-done"], 6]);
    current.engine.stop();
  }

  for (const leave of ["goHome", "newInvoice"] as const) {
    const current = begin();
    toTaxDetails(current);
    current.actions.toggleTaxDetails();
    current.actions.saveInvoice();
    await sleep(SETTLE_MS);
    current.take();
    current.actions[leave]();
    checkEqual(`${name}: ${leave === "goHome" ? "Home" : "New Invoice"} on the bill before Print: no correction, the lesson is done`, current.take(), ["pointer:none:guide", "all-done"]);
    checkEqual(`${name}: …six ticks, Print left unticked`, current.engine.statuses(), ["done", "done", "done", "done", "done", "done", "todo"]);
    await sleep(SETTLE_MS);
    checkEqual(`${name}: …nothing after`, current.take(), []);
    current.engine.stop();
  }

  {
    const current = begin();
    toQty(current);
    current.actions.setQty(0, "3");
    current.take();
    fakeNow += 5000;
    current.actions.saveInvoice();
    checkEqual(`${name}: Save with Qty 3 (Hisaab saves it): a correction, never the goal`, [current.take(), current.engine.currentStep()?.id], [["mistake:generic"], "qty"]);
    current.engine.stop();
  }

  {
    const current = begin();
    toQty(current);
    current.take();
    current.actions.setRate(0, String(lesson.qty));
    checkEqual(`${name}: ${lesson.qty} in Rate: caught, the arrow red on Rate`, current.take(), ["mistake:qty-in-rate", "pointer:inv.line-0.rate:mistake"]);
    const digits = String(lesson.rate);
    for (let length = 1; length < digits.length; length += 1) current.actions.setRate(0, digits.slice(0, length));
    checkEqual(`${name}: …typing the Rate again: the arrow waits on Rate until it is ${lesson.rate}`, current.take(), []);
    current.actions.setRate(0, digits);
    checkEqual(`${name}: …Rate ${lesson.rate}: the arrow is back on Qty`, current.take(), ["pointer:inv.line-0.qty:guide"]);
    current.actions.setQty(0, String(lesson.qty));
    checkEqual(`${name}: …then Qty ticks the step`, current.take(), ["done:qty:helped", "started:tax-details", "pointer:inv.tax-summary:guide"]);
    current.engine.stop();
  }

  {
    const current = begin();
    toQty(current);
    current.take();
    current.actions.setPlaceOfSupply(lesson.otherState);
    checkEqual(`${name}: Place of Supply changed on the Qty step: caught, the arrow on Place of Supply`, current.take(), ["mistake:place-of-supply-changed", "pointer:inv.place-of-supply:mistake"]);
    current.actions.setQty(0, String(lesson.qty));
    checkEqual(`${name}: …the right Qty doesn't tick while the tax is wrong`, current.take(), []);
    current.actions.setPlaceOfSupply(lesson.state);
    checkEqual(`${name}: …Place of Supply put back: the step ticks`, current.take(), ["done:qty:helped", "started:tax-details", "pointer:inv.tax-summary:guide"]);
    current.engine.stop();
  }

  {
    const current = begin();
    toTaxDetails(current);
    current.take();
    current.actions.setPlaceOfSupply(lesson.otherState);
    checkEqual(`${name}: Place of Supply changed on the Tax Details step: caught`, current.take(), ["mistake:place-of-supply-changed", "pointer:inv.place-of-supply:mistake"]);
    current.actions.toggleTaxDetails();
    checkEqual(`${name}: …Tax Details opened anyway: no tick (its praise would contradict the screen), the arrow stays on Place of Supply`, current.take(), []);
    current.actions.setPlaceOfSupply(lesson.state);
    checkEqual(`${name}: …Place of Supply put back: Tax Details ticks`, current.take(), ["done:tax-details:helped", "started:save", "pointer:inv.save:guide"]);
    current.engine.stop();
  }

  {
    const current = begin();
    toQty(current);
    current.take();
    current.actions.chooseParty(lesson.otherPartyId);
    checkEqual(`${name}: another party chosen on the Qty step: caught as the party, the arrow on Party`, current.take(), ["mistake:party-changed", "pointer:inv.party:mistake"]);
    current.actions.chooseParty(lesson.partyId);
    checkEqual(`${name}: …the right party again: the arrow is back on Qty`, current.take(), ["pointer:inv.line-0.qty:guide"]);
    current.engine.stop();
  }

  {
    const current = begin();
    toQty(current);
    current.take();
    fakeNow += 5000;
    current.actions.goHome();
    checkEqual(`${name}: Home in the middle of the form: only the usual correction (an empty form is not a changed party)`, current.take(), ["mistake:generic"]);
    current.engine.stop();
  }
}

async function main(): Promise<void> {
  await demoFlow();
  await saveWithoutTaxDetails();
  await cancelMidForm();
  for (const lesson of REAL_LESSONS) await realPack(lesson);
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exitCode = failures > 0 ? 1 : 0;
}

void main();
