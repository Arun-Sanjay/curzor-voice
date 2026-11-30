// Validates every skill pack in packs/*.json and fails loudly (exit code 1):
//   - shape: every field of shared/pack.ts SkillPack, with the right types;
//     a category on every pack (packs in one category word for word alike);
//     app "hisaab" with practice steps, or app "none" (board-only: no
//     practice key, no point or show:practice markers, no mention of Hisaab);
//   - languages: every Localized has en and every language the pack declares;
//   - markers: every marker in every spoken text parses (ReplyMarkerStreamParser,
//     parseCanvasMarker / parseDrawMarker, the web point grammar), sits between
//     sentences, is allowed in that field, and is the same in every language;
//     point targets are HISAAB_TARGETS ids or inv.line-N.(item|qty|rate|remove);
//   - concept: the narration opens a board first, draws only things already
//     named, keeps board labels in English, and lays out without overlaps;
//   - practice (Hisaab packs): step targets, recover targets, allowed targets and every
//     doneWhen / whenState path exist on a sample initial HisaabState; then the
//     steps are played on a small Hisaab model (the right action for each step,
//     every mistake, and the recovery) to prove each step can be done in order;
//   - quiz: keywords are lowercase, and each ideal answer grades as correct
//     offline in every language; FAQ entries have 3+ lowercase keywords.
// If web/src/board/boardController.ts exists, the concept markers are also
// fed to createBoardController() to check that every one applies.
//
// Run from the repo root:  server/node_modules/.bin/tsx scripts/checks/validatePacks.ts [--packs DIR] [-v]
// (--packs: another folder of pack files, e.g. a draft or a test fixture)

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { layoutCanvas, rectsOverlap, type CanvasDiagram, type CanvasExtra, type Rect } from "../../shared/canvas/canvasLayout";
import { HISAAB_BUSINESS, HISAAB_ITEMS, HISAAB_PARTIES, HISAAB_STATES, HISAAB_TARGETS, hisaabTargetLabel, type HisaabLine, type HisaabState } from "../../shared/hisaab";
import { isLanguageCode, LANGUAGES, type LanguageCode, type Localized } from "../../shared/languages";
import { parseCanvasMarker, parseDrawMarker } from "../../shared/markers/canvasMarkers";
import { ReplyMarkerStreamParser, type ReplyMarkerName, type ReplyStreamPiece } from "../../shared/markers/replyMarkers";
import { allConditionsHold, readStatePath, type PracticeMistake, type PracticeStep, type SkillPack, type StateCondition } from "../../shared/pack";

/** A Hisaab pack's steps; none for a board-only pack (app "none"). */
function practiceSteps(pack: SkillPack): PracticeStep[] {
  return pack.practice?.steps ?? [];
}

function isBoardOnly(pack: SkillPack): boolean {
  return pack.app === "none";
}
import { gradeAnswerOffline, matchFaq } from "../../web/src/demo/intents";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const packsArgument = process.argv.indexOf("--packs");
const packsFolder = packsArgument >= 0 && process.argv[packsArgument + 1] ? path.resolve(process.argv[packsArgument + 1]) : path.join(repoRoot, "packs");
const boardControllerPath = path.join(repoRoot, "web/src/board/boardController.ts");

/** The web form of a point marker (web/src/contracts.ts, CONTRACTS.md). */
const pointMarkerPattern = /^\[\[point:\s*([A-Za-z0-9._-]+)\s*(?:\|\s*([^\]]*?))?\s*\]\]$/;
const showMarkerPattern = /^\[\[show:\s*(board|practice)\s*\]\]$/;
const lineTargetPattern = /^inv\.line-(\d+)\.(item|qty|rate|remove)$/;
const conditionOps: StateCondition["op"][] = ["eq", "neq", "gt", "gte", "lt", "lte", "truthy", "falsy", "includes"];
const knownLanguageKeys = new Set<string>(LANGUAGES.map((language) => language.code));

// ── Report ─────────────────────────────────────────────────────────────────

class Report {
  readonly problems: string[] = [];
  readonly notes: string[] = [];
  /** The pack, once its shape is valid (for the checks across packs). */
  pack: SkillPack | null = null;
  problem(where: string, message: string): void {
    this.problems.push(`${where}: ${message}`);
  }
  note(message: string): void {
    this.notes.push(message);
  }
}

// ── Shape ──────────────────────────────────────────────────────────────────

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function expectString(report: Report, value: unknown, where: string): value is string {
  if (typeof value === "string" && value.trim().length > 0) return true;
  report.problem(where, `must be a non-empty string (found ${JSON.stringify(value)})`);
  return false;
}

function expectStringArray(report: Report, value: unknown, where: string, { allowEmpty = false } = {}): value is string[] {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
    report.problem(where, `must be a${allowEmpty ? "n" : " non-empty"} array of strings`);
    return false;
  }
  let ok = true;
  value.forEach((entry, index) => (ok = expectString(report, entry, `${where}[${index}]`) && ok));
  return ok;
}

function expectLocalized(report: Report, value: unknown, where: string, languages: LanguageCode[]): value is Localized {
  if (!isObject(value)) {
    report.problem(where, "must be a Localized object ({ en, kn, hi, … })");
    return false;
  }
  let ok = true;
  for (const key of Object.keys(value)) {
    if (!knownLanguageKeys.has(key)) {
      report.problem(where, `has an unknown language key "${key}"`);
      ok = false;
    }
  }
  for (const code of new Set<LanguageCode>(["en", ...languages])) {
    if (typeof value[code] !== "string" || (value[code] as string).trim().length === 0) {
      report.problem(where, `is missing "${code}"${code === "en" ? " (English is required)" : " (the pack declares this language)"}`);
      ok = false;
    }
  }
  for (const [key, text] of Object.entries(value)) if (typeof text !== "string") report.problem(`${where}.${key}`, "must be a string");
  return ok;
}

function expectConditions(report: Report, value: unknown, where: string, { allowEmpty = false } = {}): value is StateCondition[] {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
    report.problem(where, "must be a non-empty array of state conditions");
    return false;
  }
  let ok = true;
  value.forEach((condition, index) => {
    const conditionWhere = `${where}[${index}]`;
    if (!isObject(condition)) {
      report.problem(conditionWhere, "must be { path, op, value? }");
      ok = false;
      return;
    }
    ok = expectString(report, condition.path, `${conditionWhere}.path`) && ok;
    if (!conditionOps.includes(condition.op as StateCondition["op"])) {
      report.problem(`${conditionWhere}.op`, `must be one of ${conditionOps.join(", ")} (found ${JSON.stringify(condition.op)})`);
      ok = false;
    }
    const needsValue = condition.op !== "truthy" && condition.op !== "falsy";
    const valueType = typeof condition.value;
    if (needsValue && !["string", "number", "boolean"].includes(valueType)) {
      report.problem(`${conditionWhere}.value`, `op "${String(condition.op)}" needs a string, number or boolean value`);
      ok = false;
    }
    if (["gt", "gte", "lt", "lte"].includes(String(condition.op)) && valueType !== "number") {
      report.problem(`${conditionWhere}.value`, `op "${String(condition.op)}" compares numbers; the value must be a number`);
      ok = false;
    }
  });
  return ok;
}

/** Checks the whole shape; returns the pack typed when nothing structural is missing. */
function validateShape(report: Report, raw: unknown, fileName: string): SkillPack | null {
  if (!isObject(raw)) {
    report.problem(fileName, "is not a JSON object");
    return null;
  }
  const before = report.problems.length;
  expectString(report, raw.id, "id");
  if (typeof raw.id === "string" && `${raw.id}.json` !== fileName) report.problem("id", `"${raw.id}" should match the file name ${fileName}`);
  if (raw.version !== 1) report.problem("version", `must be 1 (found ${JSON.stringify(raw.version)})`);
  const languages: LanguageCode[] = [];
  if (expectStringArray(report, raw.languages, "languages")) {
    for (const code of raw.languages) {
      if (isLanguageCode(code)) languages.push(code);
      else report.problem("languages", `"${code}" is not a language code (${[...knownLanguageKeys].join(", ")})`);
    }
  }
  expectLocalized(report, raw.category, "category", languages);
  expectLocalized(report, raw.title, "title", languages);
  expectLocalized(report, raw.subtitle, "subtitle", languages);
  expectString(report, raw.skill, "skill");
  expectLocalized(report, raw.jobRoles, "jobRoles", languages);
  if (raw.app !== "hisaab" && raw.app !== "none") report.problem("app", `must be "hisaab" (practice steps in Hisaab) or "none" (board-only) (found ${JSON.stringify(raw.app)})`);
  if (typeof raw.minutes !== "number" || !(raw.minutes > 0)) report.problem("minutes", "must be a positive number");
  expectLocalized(report, raw.intro, "intro", languages);

  const concept = raw.concept;
  if (!isObject(concept)) report.problem("concept", "is missing");
  else for (const key of ["title", "narration", "outro"]) expectLocalized(report, concept[key], `concept.${key}`, languages);

  const practice = raw.practice;
  if (raw.app === "none") {
    // A board-only pack teaches on the board and quizzes by voice: concept → quiz.
    if (practice !== undefined) report.problem("practice", 'must be left out when app is "none" (a board-only pack has no practice app)');
  } else if (!isObject(practice)) report.problem("practice", "is missing");
  else {
    expectLocalized(report, practice.intro, "practice.intro", languages);
    expectLocalized(report, practice.outro, "practice.outro", languages);
    if (!Array.isArray(practice.steps) || practice.steps.length === 0) report.problem("practice.steps", "must be a non-empty array");
    else
      practice.steps.forEach((step: unknown, index: number) => {
        const where = `practice.steps[${index}]`;
        if (!isObject(step)) return report.problem(where, "must be an object");
        expectString(report, step.id, `${where}.id`);
        expectString(report, step.target, `${where}.target`);
        expectLocalized(report, step.title, `${where}.title`, languages);
        expectLocalized(report, step.say, `${where}.say`, languages);
        expectConditions(report, step.doneWhen, `${where}.doneWhen`);
        if (step.praise !== undefined) expectLocalized(report, step.praise, `${where}.praise`, languages);
        if (step.hint !== undefined) expectLocalized(report, step.hint, `${where}.hint`, languages);
        if (step.allowedTargets !== undefined) expectStringArray(report, step.allowedTargets, `${where}.allowedTargets`, { allowEmpty: true });
        if (step.mistakes !== undefined) {
          if (!Array.isArray(step.mistakes)) report.problem(`${where}.mistakes`, "must be an array");
          else
            step.mistakes.forEach((mistake: unknown, mistakeIndex: number) => {
              const mistakeWhere = `${where}.mistakes[${mistakeIndex}]`;
              if (!isObject(mistake)) return report.problem(mistakeWhere, "must be an object");
              expectString(report, mistake.id, `${mistakeWhere}.id`);
              expectLocalized(report, mistake.say, `${mistakeWhere}.say`, languages);
              if (mistake.whenClicked === undefined && mistake.whenState === undefined) report.problem(mistakeWhere, "needs whenClicked or whenState");
              if (mistake.whenClicked !== undefined) expectStringArray(report, mistake.whenClicked, `${mistakeWhere}.whenClicked`);
              if (mistake.whenState !== undefined) expectConditions(report, mistake.whenState, `${mistakeWhere}.whenState`);
              if (mistake.recoverTarget !== undefined) expectString(report, mistake.recoverTarget, `${mistakeWhere}.recoverTarget`);
            });
        }
      });
  }

  const quiz = raw.quiz;
  if (!isObject(quiz)) report.problem("quiz", "is missing");
  else {
    expectLocalized(report, quiz.intro, "quiz.intro", languages);
    expectLocalized(report, quiz.outro, "quiz.outro", languages);
    if (!Array.isArray(quiz.questions) || quiz.questions.length === 0) report.problem("quiz.questions", "must be a non-empty array");
    else
      quiz.questions.forEach((question: unknown, index: number) => {
        const where = `quiz.questions[${index}]`;
        if (!isObject(question)) return report.problem(where, "must be an object");
        expectString(report, question.id, `${where}.id`);
        for (const key of ["ask", "idealAnswer", "hint", "otherAngle", "praise"]) expectLocalized(report, question[key], `${where}.${key}`, languages);
        expectStringArray(report, question.acceptKeywords, `${where}.acceptKeywords`);
      });
  }

  if (!Array.isArray(raw.faq)) report.problem("faq", "must be an array");
  else
    raw.faq.forEach((entry: unknown, index: number) => {
      const where = `faq[${index}]`;
      if (!isObject(entry)) return report.problem(where, "must be an object");
      expectString(report, entry.id, `${where}.id`);
      expectStringArray(report, entry.keywords, `${where}.keywords`);
      expectLocalized(report, entry.answer, `${where}.answer`, languages);
    });
  expectStringArray(report, raw.triggers, "triggers");

  // Structural problems make the deeper checks below meaningless.
  const structural = report.problems.slice(before).some((problem) => /must be|is missing|needs/.test(problem));
  return structural ? null : (raw as unknown as SkillPack);
}

// ── Targets and state paths ────────────────────────────────────────────────

function isValidTargetId(id: string): boolean {
  return HISAAB_TARGETS.some((target) => target.id === id) || lineTargetPattern.test(id);
}

function emptyLine(): HisaabLine {
  return { itemId: null, itemName: null, hsn: null, qty: 0, rate: 0, gstRate: 0, taxable: 0 };
}

/** The app as it opens: the dashboard, and an invoice form with one empty line. */
function initialHisaabState(): HisaabState {
  return {
    screen: "dashboard",
    business: { ...HISAAB_BUSINESS },
    invoice: {
      kind: null,
      number: "",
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
    },
    savedInvoices: [],
    lastClicked: null,
    formError: null,
  };
}

/** Does the path name a field of the state ("invoice.lines.0.qty")? A null field exists too (partyId before a party is chosen). */
function pathExists(state: unknown, conditionPath: string): boolean {
  const parts = conditionPath.split(".");
  let current: unknown = state;
  for (const part of parts) {
    if (Array.isArray(current)) {
      const index = Number(part);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) return false;
      current = current[index];
    } else if (isObject(current)) {
      if (!(part in current)) return false;
      current = current[part];
    } else {
      return false;
    }
  }
  return true;
}

/** The value's type agrees with the field's (null fields hold strings once set). */
function valueTypeProblem(state: HisaabState, condition: StateCondition): string | null {
  if (condition.op === "truthy" || condition.op === "falsy" || condition.value === undefined) return null;
  const actual = readStatePath(state, condition.path);
  if (condition.op === "includes") return Array.isArray(actual) || typeof actual === "string" ? null : `"includes" needs an array or string field, but ${condition.path} is ${typeof actual}`;
  if (actual === null) return typeof condition.value === "string" ? null : `${condition.path} holds text (or null); ${JSON.stringify(condition.value)} can never match`;
  return typeof actual === typeof condition.value ? null : `${condition.path} is a ${typeof actual}; ${JSON.stringify(condition.value)} (${typeof condition.value}) can never match`;
}

// ── A small Hisaab model, to play the steps ────────────────────────────────

type HisaabAction =
  | { kind: "click"; targetId: string }
  | { kind: "party"; partyId: string }
  | { kind: "item"; line: number; itemId: string }
  | { kind: "qty"; line: number; qty: number }
  | { kind: "rate"; line: number; rate: number }
  | { kind: "place"; state: string }
  | { kind: "set"; path: string; value: unknown };

function describeAction(action: HisaabAction): string {
  switch (action.kind) {
    case "click":
      return `click ${action.targetId}`;
    case "party":
      return `choose party ${action.partyId}`;
    case "item":
      return `choose item ${action.itemId} on line ${action.line}`;
    case "qty":
      return `type qty ${action.qty} on line ${action.line}`;
    case "rate":
      return `type rate ${action.rate} on line ${action.line}`;
    case "place":
      return `set place of supply ${action.state}`;
    case "set":
      return `set ${action.path} = ${JSON.stringify(action.value)}`;
  }
}

const roundToPaise = (value: number) => Math.round(value * 100) / 100;

/** Totals the way shared/hisaab.ts describes them: line taxable = qty × rate; CGST = SGST = half the rate inside the state, IGST outside; total to the rupee. */
function recompute(state: HisaabState): HisaabState {
  const invoice = state.invoice;
  const lines = invoice.lines.map((line) => ({ ...line, taxable: roundToPaise(line.qty * line.rate) }));
  const taxable = roundToPaise(lines.reduce((sum, line) => sum + line.taxable, 0));
  const tax = roundToPaise(lines.reduce((sum, line) => sum + (line.taxable * line.gstRate) / 100, 0));
  const isIntra = invoice.taxType === "intra";
  const isInter = invoice.taxType === "inter";
  const cgst = isIntra ? roundToPaise(tax / 2) : 0;
  const sgst = isIntra ? roundToPaise(tax / 2) : 0;
  const igst = isInter ? tax : 0;
  return { ...state, invoice: { ...invoice, lines, lineCount: lines.length, taxable, cgst, sgst, igst, total: Math.round(taxable + cgst + sgst + igst) } };
}

function withLine(state: HisaabState, lineIndex: number, change: (line: HisaabLine) => HisaabLine): HisaabState {
  const lines = state.invoice.lines.map((line, index) => (index === lineIndex ? change(line) : line));
  return recompute({ ...state, invoice: { ...state.invoice, lines } });
}

function taxTypeFor(placeOfSupply: string | null): HisaabState["invoice"]["taxType"] {
  if (!placeOfSupply) return null;
  return placeOfSupply === HISAAB_BUSINESS.state ? "intra" : "inter";
}

function applyAction(state: HisaabState, action: HisaabAction): HisaabState {
  switch (action.kind) {
    case "click": {
      const clicked = { ...state, lastClicked: action.targetId };
      switch (action.targetId) {
        case "dash.sales-invoice":
          return { ...clicked, screen: "sales-invoice", invoice: { ...initialHisaabState().invoice, kind: "sales", number: "INV-0001" } };
        case "dash.purchase-bill":
          return { ...clicked, screen: "purchase-bill", invoice: { ...initialHisaabState().invoice, kind: "purchase", number: "PUR-0001" } };
        case "dash.parties":
          return { ...clicked, screen: "parties" };
        case "dash.items":
          return { ...clicked, screen: "items" };
        case "dash.reports":
          return { ...clicked, screen: "reports" };
        case "nav.home":
        case "inv.cancel":
        case "pur.cancel":
          return { ...clicked, screen: "dashboard", invoice: initialHisaabState().invoice };
        case "inv.tax-summary":
          return { ...clicked, invoice: { ...clicked.invoice, taxDetailsOpen: !clicked.invoice.taxDetailsOpen } };
        case "inv.add-line":
          return recompute({ ...clicked, invoice: { ...clicked.invoice, lines: [...clicked.invoice.lines, emptyLine()] } });
        case "inv.save":
        case "pur.save":
          if (!clicked.invoice.partyId) return { ...clicked, formError: "Choose a party first" };
          return { ...clicked, screen: action.targetId === "inv.save" ? "invoice-preview" : "dashboard", formError: null, savedInvoices: [...clicked.savedInvoices, clicked.invoice.number], invoice: { ...clicked.invoice, saved: true } };
        case "preview.print":
          return { ...clicked, invoice: { ...clicked.invoice, printed: true } };
        case "preview.new":
          return { ...clicked, screen: "sales-invoice", invoice: { ...initialHisaabState().invoice, kind: "sales", number: "INV-0002" } };
        default: {
          const lineMatch = lineTargetPattern.exec(action.targetId);
          if (lineMatch?.[2] === "remove") {
            const lines = clicked.invoice.lines.filter((_, index) => index !== Number(lineMatch[1]));
            return recompute({ ...clicked, invoice: { ...clicked.invoice, lines: lines.length > 0 ? lines : [emptyLine()] } });
          }
          return clicked; // focusing an input or opening a list changes nothing yet
        }
      }
    }
    case "party": {
      const party = HISAAB_PARTIES.find((candidate) => candidate.id === action.partyId);
      if (!party) return state;
      return recompute({
        ...state,
        lastClicked: "inv.party",
        invoice: { ...state.invoice, partyId: party.id, partyName: party.name, partyState: party.state, placeOfSupply: party.state, taxType: taxTypeFor(party.state) },
      });
    }
    case "place":
      return recompute({ ...state, lastClicked: "inv.place-of-supply", invoice: { ...state.invoice, placeOfSupply: action.state, taxType: taxTypeFor(action.state) } });
    case "item": {
      const item = HISAAB_ITEMS.find((candidate) => candidate.id === action.itemId);
      if (!item) return state;
      // Choosing an item fills its HSN, GST rate and usual rate (HisaabItem.defaultRate), and a quantity of 1.
      return { ...withLine(state, action.line, (line) => ({ ...line, itemId: item.id, itemName: item.name, hsn: item.hsn, gstRate: item.gstRate, rate: item.defaultRate, qty: line.qty > 0 ? line.qty : 1 })), lastClicked: `inv.line-${action.line}.item` };
    }
    case "qty":
      return { ...withLine(state, action.line, (line) => ({ ...line, qty: action.qty })), lastClicked: `inv.line-${action.line}.qty` };
    case "rate":
      return { ...withLine(state, action.line, (line) => ({ ...line, rate: action.rate })), lastClicked: `inv.line-${action.line}.rate` };
    case "set": {
      const copy = structuredClone(state) as unknown as JsonObject;
      const parts = action.path.split(".");
      let container: unknown = copy;
      for (const part of parts.slice(0, -1)) container = Array.isArray(container) ? container[Number(part)] : (container as JsonObject)[part];
      if (Array.isArray(container)) container[Number(parts[parts.length - 1])] = action.value;
      else if (isObject(container)) container[parts[parts.length - 1]] = action.value;
      return recompute(copy as unknown as HisaabState);
    }
  }
}

/** The action that sets one field to a value, through the app's own controls where there is one. */
function actionSetting(conditionPath: string, value: unknown): HisaabAction {
  if (conditionPath === "invoice.partyId" && typeof value === "string") return { kind: "party", partyId: value };
  if (conditionPath === "invoice.placeOfSupply" && typeof value === "string") return { kind: "place", state: value };
  const lineMatch = /^invoice\.lines\.(\d+)\.(itemId|qty|rate)$/.exec(conditionPath);
  if (lineMatch) {
    const line = Number(lineMatch[1]);
    if (lineMatch[2] === "itemId" && typeof value === "string") return { kind: "item", line, itemId: value };
    if (lineMatch[2] === "qty" && typeof value === "number") return { kind: "qty", line, qty: value };
    if (lineMatch[2] === "rate" && typeof value === "number") return { kind: "rate", line, rate: value };
  }
  if (conditionPath === "invoice.taxDetailsOpen" && value === true) return { kind: "click", targetId: "inv.tax-summary" };
  if (conditionPath === "invoice.saved" && value === true) return { kind: "click", targetId: "inv.save" };
  if (conditionPath === "invoice.printed" && value === true) return { kind: "click", targetId: "preview.print" };
  if (conditionPath === "screen") {
    const screenTarget: Record<string, string> = { "sales-invoice": "dash.sales-invoice", "purchase-bill": "dash.purchase-bill", dashboard: "nav.home", parties: "dash.parties", items: "dash.items", reports: "dash.reports" };
    if (typeof value === "string" && screenTarget[value]) return { kind: "click", targetId: screenTarget[value] };
  }
  return { kind: "set", path: conditionPath, value };
}

/** A value that makes the condition hold (for building a mistake's state), or undefined when none is obvious. */
function valueSatisfying(condition: StateCondition, others: StateCondition[]): unknown {
  const candidatesFor = (conditionPath: string): unknown[] => {
    if (conditionPath === "invoice.partyId") return HISAAB_PARTIES.map((party) => party.id);
    if (/\.itemId$/.test(conditionPath)) return HISAAB_ITEMS.map((item) => item.id);
    if (conditionPath === "invoice.placeOfSupply") return [...HISAAB_STATES];
    return [];
  };
  const sameField = others.filter((other) => other.path === condition.path);
  const fits = (candidate: unknown) => sameField.every((other) => allConditionsHold({ value: candidate }, [{ ...other, path: "value" }]));
  switch (condition.op) {
    case "eq":
      return condition.value;
    case "gt":
      return (condition.value as number) + 1;
    case "gte":
      return condition.value;
    case "lt":
      return (condition.value as number) - 1;
    case "lte":
      return condition.value;
    case "neq":
    case "truthy":
      return candidatesFor(condition.path).find(fits) ?? (typeof condition.value === "number" ? condition.value + 1 : undefined);
    case "falsy":
      return null;
    case "includes":
      return undefined;
  }
}

/** The action a learner takes to do the step: a click on its target, or choosing/typing the value its doneWhen asks for. */
function actionForStep(step: PracticeStep): HisaabAction | null {
  const lineMatch = lineTargetPattern.exec(step.target);
  const valueFor = (pathPattern: RegExp) => step.doneWhen.find((condition) => pathPattern.test(condition.path) && condition.op === "eq")?.value;
  if (step.target === "inv.party") {
    const partyId = valueFor(/^invoice\.partyId$/);
    return typeof partyId === "string" ? { kind: "party", partyId } : null;
  }
  if (step.target === "inv.place-of-supply") {
    const place = valueFor(/^invoice\.placeOfSupply$/);
    return typeof place === "string" ? { kind: "place", state: place } : null;
  }
  if (lineMatch && lineMatch[2] !== "remove") {
    const line = Number(lineMatch[1]);
    if (lineMatch[2] === "item") {
      const itemId = valueFor(new RegExp(`^invoice\\.lines\\.${line}\\.itemId$`));
      return typeof itemId === "string" ? { kind: "item", line, itemId } : null;
    }
    const field = lineMatch[2];
    const value = valueFor(new RegExp(`^invoice\\.lines\\.${line}\\.${field}$`));
    if (typeof value !== "number") return null;
    return field === "qty" ? { kind: "qty", line, qty: value } : { kind: "rate", line, rate: value };
  }
  return { kind: "click", targetId: step.target };
}

/**
 * Plays the steps in order on the model: each step's own action must finish
 * it (and nothing before it may), no mistake may fire on the right path,
 * each mistake must be reachable and must not finish the step, and after
 * the mistake the learner must still be able to finish it.
 */
function simulatePractice(report: Report, pack: SkillPack): HisaabState {
  let state = initialHisaabState();
  practiceSteps(pack).forEach((step, index) => {
    const where = `practice.steps[${index}] (${step.id})`;
    const action = actionForStep(step);
    if (!action) {
      report.problem(where, `can't tell which value the learner should enter on ${step.target}; give doneWhen an "eq" on the field the target edits`);
      return;
    }
    if (allConditionsHold(state, step.doneWhen)) report.problem(where, "is already done before the learner does anything (its doneWhen holds when the step starts)");
    const stateAtStart = state;

    for (const mistake of step.mistakes ?? []) simulateMistake(report, `${where} mistake ${mistake.id}`, step, mistake, stateAtStart, action);

    state = applyAction(state, action);
    if (!allConditionsHold(state, step.doneWhen)) {
      const failing = step.doneWhen.filter((condition) => !allConditionsHold(state, [condition])).map((condition) => `${condition.path} ${condition.op} ${JSON.stringify(condition.value)} (is ${JSON.stringify(readStatePath(state, condition.path))})`);
      report.problem(where, `"${describeAction(action)}" doesn't finish it: ${failing.join("; ")}`);
    }
    for (const mistake of step.mistakes ?? []) {
      if (mistake.whenState && allConditionsHold(state, mistake.whenState)) report.problem(`${where} mistake ${mistake.id}`, "fires on the right path (its whenState holds after the correct action)");
      if (action.kind === "click" && mistake.whenClicked?.includes(action.targetId)) report.problem(`${where} mistake ${mistake.id}`, `fires on the step's own target ${action.targetId}`);
    }
    report.note(`  step ${index + 1} ${step.id}: ${describeAction(action)} → done`);
  });
  return state;
}

function simulateMistake(report: Report, where: string, step: PracticeStep, mistake: PracticeMistake, stateAtStart: HisaabState, correctAction: HisaabAction): void {
  let mistaken = stateAtStart;
  if (mistake.whenClicked) {
    mistaken = applyAction(mistaken, { kind: "click", targetId: mistake.whenClicked[0] });
  } else if (mistake.whenState) {
    for (const condition of mistake.whenState) {
      const value = valueSatisfying(condition, mistake.whenState);
      if (value === undefined) continue;
      mistaken = applyAction(mistaken, actionSetting(condition.path, value));
    }
    if (!allConditionsHold(mistaken, mistake.whenState)) {
      report.problem(where, "can never fire: no state reached by the app's controls matches its whenState");
      return;
    }
  }
  if (allConditionsHold(mistaken, step.doneWhen)) report.problem(where, "finishes the step (the mistake's state also satisfies doneWhen)");

  // Recovery: go back the way the correction says (the recover target, or
  // undo the mistaken fields), then do the step properly.
  let recovered = mistaken;
  if (mistake.recoverTarget && mistake.whenClicked) recovered = applyAction(recovered, { kind: "click", targetId: mistake.recoverTarget });
  if (mistake.whenState) {
    for (const condition of mistake.whenState) {
      const original = readStatePath(stateAtStart, condition.path);
      if (!fieldsSetBy(correctAction).includes(condition.path)) recovered = applyAction(recovered, actionSetting(condition.path, original));
    }
  }
  if (mistake.whenClicked && !mistake.recoverTarget && recovered.screen !== stateAtStart.screen) {
    report.problem(where, `leaves the learner on "${recovered.screen}" with no recoverTarget to point the way back`);
  }
  recovered = applyAction(recovered, correctAction);
  if (!allConditionsHold(recovered, step.doneWhen)) report.problem(where, "the step can't be finished after this mistake and its recovery");
  else report.note(`  ${where}: reachable, recoverable`);
}

/** Fields the step's own action sets: a mistake on them is undone just by doing the step; any other field has to be put back first. */
function fieldsSetBy(action: HisaabAction): string[] {
  switch (action.kind) {
    case "party":
      return ["invoice.partyId", "invoice.placeOfSupply"];
    case "place":
      return ["invoice.placeOfSupply"];
    case "item":
      return [`invoice.lines.${action.line}.itemId`];
    case "qty":
      return [`invoice.lines.${action.line}.qty`];
    case "rate":
      return [`invoice.lines.${action.line}.rate`];
    case "set":
      return [action.path];
    case "click":
      return [];
  }
}

// ── Spoken text and markers ────────────────────────────────────────────────

type MarkerName = ReplyMarkerName;

type MarkerSpan = { name: MarkerName; raw: string; start: number; end: number };

const markerNames: MarkerName[] = ["point", "guide", "step", "canvas", "draw", "lesson", "show"];

/**
 * Finds the markers in a text the way the reply stream does ("[[name:" to the
 * closing "]]" on one line). Like lessonNarration's scanNarrationMarkers,
 * which predates [[show:…]] and would call it a stray "[[".
 */
function scanMarkers(text: string): { markers: MarkerSpan[]; problems: string[] } {
  const markers: MarkerSpan[] = [];
  const problems: string[] = [];
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const openingIndex = text.indexOf("[[", searchFrom);
    if (openingIndex === -1) break;
    const name = /^\[\[([a-z]+):/i.exec(text.slice(openingIndex, openingIndex + 12))?.[1].toLowerCase() as MarkerName | undefined;
    if (!name || !markerNames.includes(name)) {
      problems.push(`"${text.slice(openingIndex, openingIndex + 40)}" has a "[[" that isn't a marker (it would be read out)`);
      searchFrom = openingIndex + 2;
      continue;
    }
    const closingIndex = text.indexOf("]]", openingIndex);
    const lineBreakIndex = text.indexOf("\n", openingIndex);
    if (closingIndex === -1 || (lineBreakIndex !== -1 && lineBreakIndex < closingIndex)) {
      problems.push(`"${text.slice(openingIndex, openingIndex + 40)}" never closes with "]]" on its line`);
      searchFrom = openingIndex + 2;
      continue;
    }
    let end = closingIndex + 2;
    while (text[end] === "]") end += 1;
    markers.push({ name, raw: text.slice(openingIndex, end), start: openingIndex, end });
    searchFrom = end;
  }
  return { markers, problems };
}

type SpokenField = { where: string; text: Localized; allowed: MarkerName[]; isNarration?: boolean };

/** Sentence ends as the voice splits them: . ? ! । ॥ then a space or the end (not decimals like 2.5). */
const sentenceEndPattern = /[.?!।॥…]+["'”’)\]]*(?=\s|$)/g;

function splitSentences(spokenText: string): string[] {
  const sentences: string[] = [];
  for (const line of spokenText.split(/\n+/)) {
    let start = 0;
    for (const match of line.matchAll(sentenceEndPattern)) {
      const end = (match.index ?? 0) + match[0].length;
      const sentence = line.slice(start, end).trim();
      if (sentence) sentences.push(sentence);
      start = end;
    }
    const rest = line.slice(start).trim();
    if (rest) sentences.push(rest);
  }
  return sentences;
}

function piecesOf(text: string, chunkSize: number): ReplyStreamPiece[] {
  const parser = new ReplyMarkerStreamParser();
  const pieces: ReplyStreamPiece[] = [];
  for (let index = 0; index < text.length; index += chunkSize) pieces.push(...parser.feed(text.slice(index, index + chunkSize)));
  pieces.push(...parser.finish());
  return pieces;
}

function markerFreeText(text: string): string {
  return piecesOf(text, text.length || 1)
    .filter((piece): piece is Extract<ReplyStreamPiece, { kind: "text" }> => piece.kind === "text")
    .map((piece) => piece.text)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/** Board text is drawn in Excalidraw's hand-drawn font, which has no Indic glyphs. */
function isBoardSafe(text: string): boolean {
  return /^[\x20-\x7e₹]*$/.test(text);
}

/** Checks one text in one language; returns the markers (raw) in order. */
function checkSpokenText(report: Report, where: string, text: string, allowed: MarkerName[], boardOnly = false): string[] {
  // Silence the parser's own logging of dropped markers: we report them ourselves.
  const consoleError = console.error;
  console.error = () => {};
  let pieceSets: ReplyStreamPiece[][];
  try {
    pieceSets = [text.length || 1, 1, 7, 13].map((size) => piecesOf(text, size));
  } finally {
    console.error = consoleError;
  }
  const scan = scanMarkers(text);
  for (const problem of scan.problems) report.problem(where, problem);
  const streamMarkers = pieceSets[0].filter((piece) => piece.kind === "marker").map((piece) => (piece.kind === "marker" ? piece.raw : ""));
  const scannedMarkers = scan.markers.map((marker) => marker.raw);
  if (JSON.stringify(streamMarkers) !== JSON.stringify(scannedMarkers)) report.problem(where, `the stream parser finds ${JSON.stringify(streamMarkers)} but the text holds ${JSON.stringify(scannedMarkers)}`);
  pieceSets.forEach((pieces, setIndex) => {
    const markers = pieces.filter((piece) => piece.kind === "marker").map((piece) => (piece.kind === "marker" ? piece.raw : ""));
    if (JSON.stringify(markers) !== JSON.stringify(streamMarkers)) report.problem(where, `markers come out differently when streamed in chunks (set ${setIndex})`);
    const leaked = pieces.find((piece) => piece.kind === "text" && /\[\[|\]\]/.test(piece.text));
    if (leaked && leaked.kind === "text") report.problem(where, `marker text would be spoken: "${leaked.text.slice(0, 60)}"`);
  });

  for (const piece of pieceSets[0]) {
    if (piece.kind !== "marker") continue;
    if (!allowed.includes(piece.name)) {
      report.problem(where, `${piece.raw}: ${piece.name} markers don't belong here (allowed: ${allowed.join(", ") || "none"})`);
      continue;
    }
    if (piece.name === "point") {
      const match = pointMarkerPattern.exec(piece.raw);
      if (!match) report.problem(where, `${piece.raw} doesn't parse as [[point:TARGET_ID|Label]]`);
      else if (!isValidTargetId(match[1])) report.problem(where, `${piece.raw}: "${match[1]}" is not a HISAAB_TARGETS id or inv.line-N.(item|qty|rate|remove)`);
      else if (match[2] && match[2] !== hisaabTargetLabel(match[1])) report.problem(where, `${piece.raw}: the label should be the on-screen text "${hisaabTargetLabel(match[1])}"`);
    } else if (piece.name === "show") {
      if (!showMarkerPattern.test(piece.raw)) report.problem(where, `${piece.raw} must be [[show:board]] or [[show:practice]]`);
      else if (boardOnly && piece.raw.includes("practice")) report.problem(where, `${piece.raw}: a board-only pack has no practice app to show`);
    } else if (piece.name === "canvas") {
      const marker = parseCanvasMarker(piece.raw);
      if (!marker) report.problem(where, `${piece.raw} doesn't parse as a canvas marker`);
      else if (marker.action === "new" && marker.background.kind !== "board") report.problem(where, `${piece.raw}: the web board only uses [[canvas:new board …]]`);
      else if (marker.action === "new" && !isBoardSafe(marker.title)) report.problem(where, `${piece.raw}: board titles stay in English (no Indic glyphs in the board font)`);
    } else if (piece.name === "draw") {
      const marker = parseDrawMarker(piece.raw);
      if (!marker) report.problem(where, `${piece.raw} doesn't parse as a draw marker`);
      else if (marker.action === "mark") report.problem(where, `${piece.raw}: coordinate marks need a screenshot; the web board has none`);
      else {
        const texts = [
          marker.action === "node" ? marker.label : null,
          marker.action === "arrow" ? marker.label : null,
          marker.action === "note" ? marker.text : null,
          marker.action === "group" || marker.action === "column" ? marker.title : null,
          marker.action === "item" ? marker.text : null,
          marker.action === "edit" ? marker.label : null,
        ].filter((value): value is string => typeof value === "string");
        for (const boardText of texts) if (!isBoardSafe(boardText)) report.problem(where, `${piece.raw}: board text "${boardText}" must be English or romanised (no Indic glyphs in the board font)`);
      }
    }
  }

  // Markers sit between sentences, so the voice reaches them cleanly.
  for (const marker of scan.markers) {
    let index = marker.start - 1;
    for (;;) {
      while (index >= 0 && /\s/.test(text[index])) index -= 1;
      const previousMarker = scan.markers.find((candidate) => candidate.end - 1 === index);
      if (!previousMarker) break;
      index = previousMarker.start - 1;
    }
    if (index >= 0 && !/[.?!।॥…:]/.test(text[index])) report.problem(where, `${marker.raw} sits inside a sentence ("…${text.slice(Math.max(0, index - 20), index + 1)}"); put it right after a sentence`);
  }

  const spoken = markerFreeText(text);
  if (/\b(?:Rs|e\.g|i\.e|etc|No|Mr|Mrs|Dr|vs)\.(?=\s|$)/i.test(spoken)) report.problem(where, `"${spoken.match(/\b(?:Rs|e\.g|i\.e|etc|No|Mr|Mrs|Dr|vs)\./i)?.[0]}" would end a sentence for the voice; write it out`);
  if (/```|\*\*|__|`|^\s*[-*•]\s/m.test(spoken)) report.problem(where, "is spoken: no markdown");
  if (/https?:\/\//.test(spoken)) report.problem(where, "is spoken: no URLs");
  if (/\p{Extended_Pictographic}/u.test(spoken)) report.problem(where, "is spoken: no emoji");
  if (/[​-‍﻿]/.test(text)) report.problem(where, "holds zero-width characters (they confuse speech engines and matching)");
  return streamMarkers;
}

function spokenFields(pack: SkillPack): SpokenField[] {
  const fields: SpokenField[] = [
    { where: "intro", text: pack.intro, allowed: ["show"] },
    { where: "concept.narration", text: pack.concept.narration, allowed: ["canvas", "draw"], isNarration: true },
    { where: "concept.outro", text: pack.concept.outro, allowed: ["show"] },
    { where: "quiz.intro", text: pack.quiz.intro, allowed: ["show"] },
    { where: "quiz.outro", text: pack.quiz.outro, allowed: ["show"] },
  ];
  if (pack.practice) {
    fields.push({ where: "practice.intro", text: pack.practice.intro, allowed: ["show", "point"] });
    fields.push({ where: "practice.outro", text: pack.practice.outro, allowed: ["show", "point"] });
  }
  practiceSteps(pack).forEach((step, index) => {
    const where = `practice.steps[${index}] (${step.id})`;
    fields.push({ where: `${where}.say`, text: step.say, allowed: ["point", "show"] });
    if (step.praise) fields.push({ where: `${where}.praise`, text: step.praise, allowed: ["point"] });
    if (step.hint) fields.push({ where: `${where}.hint`, text: step.hint, allowed: ["point"] });
    (step.mistakes ?? []).forEach((mistake) => fields.push({ where: `${where}.mistakes.${mistake.id}.say`, text: mistake.say, allowed: ["point"] }));
  });
  pack.quiz.questions.forEach((question, index) => {
    const where = `quiz.questions[${index}] (${question.id})`;
    fields.push({ where: `${where}.ask`, text: question.ask, allowed: [] });
    fields.push({ where: `${where}.idealAnswer`, text: question.idealAnswer, allowed: [] });
    fields.push({ where: `${where}.hint`, text: question.hint, allowed: ["draw"] });
    fields.push({ where: `${where}.otherAngle`, text: question.otherAngle, allowed: ["draw"] });
    fields.push({ where: `${where}.praise`, text: question.praise, allowed: [] });
  });
  // A board-only pack has nothing to point at.
  pack.faq.forEach((entry, index) => fields.push({ where: `faq[${index}] (${entry.id}).answer`, text: entry.answer, allowed: isBoardOnly(pack) ? ["draw"] : ["draw", "point"] }));
  return fields;
}

function languagesOf(pack: SkillPack): LanguageCode[] {
  return [...new Set<LanguageCode>(["en", ...pack.languages])];
}

function checkAllSpokenText(report: Report, pack: SkillPack): void {
  for (const field of spokenFields(pack)) {
    const markersByLanguage = new Map<LanguageCode, string[]>();
    for (const code of languagesOf(pack)) {
      const text = field.text[code];
      if (typeof text !== "string") continue;
      markersByLanguage.set(code, checkSpokenText(report, `${field.where}.${code}`, text, field.allowed, isBoardOnly(pack)));
      // Copied from a Hisaab lesson? A board-only pack never sends the learner to Hisaab. (Packs write the
      // app's name in Latin script in every language; "हिसाब" on its own is just the Hindi word for a calculation.)
      if (isBoardOnly(pack) && /\bhisaab\b/i.test(markerFreeText(text))) {
        report.problem(`${field.where}.${code}`, "mentions Hisaab, but a board-only pack has no practice app");
      }
    }
    const english = JSON.stringify(markersByLanguage.get("en") ?? []);
    for (const [code, markers] of markersByLanguage) {
      if (JSON.stringify(markers) !== english) report.problem(`${field.where}.${code}`, `has different markers from English: ${JSON.stringify(markers)} vs ${english}`);
    }
  }
}

// ── Concept board ──────────────────────────────────────────────────────────

/** The concept's markers, checked the way the board applies them, and laid out with the ported layout. */
function checkConcept(report: Report, pack: SkillPack): string[] {
  for (const code of languagesOf(pack)) {
    const text = pack.concept.narration[code];
    if (!text) continue;
    const where = `concept.narration.${code}`;
    const sentences = splitSentences(markerFreeText(text));
    const words = markerFreeText(text).split(/\s+/).filter(Boolean).length;
    if (sentences.length < 6 || sentences.length > 14) report.problem(where, `has ${sentences.length} sentences; a board narration reads best with about 9 to 12`);
    report.note(`  concept ${code}: ${sentences.length} sentences, ${words} words, ${markerFreeText(text).length} characters`);
  }

  const raws = scanMarkers(pack.concept.narration.en).markers.map((marker) => marker.raw);
  if (raws.length === 0) {
    report.problem("concept.narration", "has no board markers: open a board with [[canvas:new board LAYOUT|TITLE]] and draw as you explain");
    return raws;
  }
  const opening = parseCanvasMarker(raws[0]);
  if (!opening || opening.action !== "new" || opening.background.kind !== "board") report.problem("concept.narration", `must open a board first ([[canvas:new board LAYOUT|TITLE]]), but starts with ${raws[0]}`);
  else if (!opening.layout) report.problem("concept.narration", `${raws[0]}: name a layout (flowchart down, tree, …) so the board lays out the way the lesson means`);

  const diagram: CanvasDiagram = { title: opening && opening.action === "new" ? opening.title : "", layout: opening && opening.action === "new" ? opening.layout ?? "flowchart" : "flowchart", direction: opening && opening.action === "new" ? opening.direction ?? "right" : "right", theme: "dark", nodes: [], edges: [], extras: [] };
  const known = new Set<string>();
  let extraNumber = 1;
  raws.slice(1).forEach((raw) => {
    if (raw.startsWith("[[canvas:")) return report.problem("concept.narration", `${raw}: the concept draws on one board, opened by its first marker`);
    const marker = parseDrawMarker(raw);
    if (!marker) return; // reported by checkSpokenText
    const missing = (names: string[]) => names.filter((name) => !known.has(name));
    switch (marker.action) {
      case "node": {
        if (marker.parent && !known.has(marker.parent)) report.problem("concept.narration", `${raw}: its parent "${marker.parent}" isn't drawn before it`);
        const existing = diagram.nodes.find((node) => node.name === marker.name);
        if (existing) existing.label = marker.label;
        else diagram.nodes.push({ name: marker.name, label: marker.label, shape: marker.shape ?? "rectangle", color: marker.color, parent: marker.parent, isColumn: false, addedOrder: diagram.nodes.length + 1, pinnedCenter: null });
        known.add(marker.name);
        break;
      }
      case "arrow": {
        const absent = missing([marker.from, marker.to]);
        if (absent.length > 0) report.problem("concept.narration", `${raw}: draw ${absent.join(" and ")} before the arrow`);
        diagram.edges.push({ from: marker.from, to: marker.to, style: marker.style, label: marker.label, name: `${marker.from}>${marker.to}` });
        break;
      }
      case "note":
      case "highlight": {
        if (!known.has(marker.target)) report.problem("concept.narration", `${raw}: "${marker.target}" isn't drawn before it`);
        const extra: CanvasExtra = marker.action === "note" ? { kind: "note", name: `_n${extraNumber++}`, target: marker.target, text: marker.text } : { kind: "highlight", name: `_h${extraNumber++}`, target: marker.target };
        diagram.extras.push(extra);
        break;
      }
      case "group": {
        const absent = missing(marker.members);
        if (absent.length > 0) report.problem("concept.narration", `${raw}: members ${absent.join(", ")} aren't drawn before it`);
        diagram.extras.push({ kind: "group", name: marker.name, title: marker.title, members: marker.members });
        known.add(marker.name);
        break;
      }
      case "column": {
        if (diagram.layout !== "compare") report.problem("concept.narration", `${raw}: columns belong on a compare board`);
        if (!diagram.nodes.some((node) => node.name === marker.name)) {
          diagram.nodes.push({ name: marker.name, label: marker.title, shape: "rectangle", color: null, parent: null, isColumn: true, addedOrder: diagram.nodes.length + 1, pinnedCenter: null });
        }
        known.add(marker.name);
        break;
      }
      case "item": {
        if (!diagram.nodes.some((node) => node.name === marker.column && node.isColumn)) report.problem("concept.narration", `${raw}: there's no column "${marker.column}" before it`);
        diagram.extras.push({ kind: "item", name: `_i${extraNumber++}`, column: marker.column, text: marker.text });
        break;
      }
      default:
        report.problem("concept.narration", `${raw}: keep the concept to nodes, arrows, notes, highlights and groups`);
    }
  });
  if (diagram.nodes.length > 12) report.problem("concept.narration", `draws ${diagram.nodes.length} nodes; keep a board to 12 or fewer`);

  const laidOut = layoutCanvas(diagram);
  const nodeBoxes = diagram.nodes.map((node) => ({ name: node.name, rect: laidOut.boxesByName.get(node.name) })).filter((entry): entry is { name: string; rect: Rect } => entry.rect !== undefined);
  if (nodeBoxes.length !== diagram.nodes.length) report.problem("concept.narration", "some nodes were not placed by the layout");
  const noteBoxes = diagram.extras.filter((extra) => extra.kind === "note" || extra.kind === "item").map((extra) => ({ name: extra.name, rect: laidOut.boxesByName.get(extra.name) })).filter((entry): entry is { name: string; rect: Rect } => entry.rect !== undefined);
  const boxes = [...nodeBoxes, ...noteBoxes];
  if (boxes.length === 0) {
    report.problem("concept board", "nothing was placed on the board");
    return raws;
  }
  for (let first = 0; first < boxes.length; first++) {
    for (let second = first + 1; second < boxes.length; second++) {
      if (rectsOverlap(boxes[first].rect, boxes[second].rect)) report.problem("concept board", `${boxes[first].name} and ${boxes[second].name} overlap`);
    }
  }
  const ids = laidOut.skeletons.map((skeleton) => skeleton.id);
  if (new Set(ids).size !== ids.length) report.problem("concept board", "two skeletons share an id");
  const minX = Math.min(...boxes.map((box) => box.rect.x));
  const minY = Math.min(...boxes.map((box) => box.rect.y));
  const maxX = Math.max(...boxes.map((box) => box.rect.x + box.rect.width));
  const maxY = Math.max(...boxes.map((box) => box.rect.y + box.rect.height));
  report.note(`  board: ${diagram.layout} ${diagram.direction}, ${diagram.nodes.length} nodes, ${diagram.edges.length} arrows, ${noteBoxes.length} notes and items, ${laidOut.skeletons.length} skeletons, ${Math.round(maxX - minX)} × ${Math.round(maxY - minY)} px`);
  return raws;
}

/** FAQ answers may draw on the concept's board: they must name things the concept draws. */
function checkFaqBoardMarkers(report: Report, pack: SkillPack, conceptRaws: string[]): void {
  const conceptNames = new Set<string>();
  for (const raw of conceptRaws) {
    const marker = parseDrawMarker(raw);
    if (marker?.action === "node" || marker?.action === "group") conceptNames.add(marker.name);
  }
  pack.faq.forEach((entry, index) => {
    for (const marker of scanMarkers(entry.answer.en).markers) {
      if (marker.name !== "draw") continue;
      const parsed = parseDrawMarker(marker.raw);
      if (parsed && (parsed.action === "note" || parsed.action === "highlight") && !conceptNames.has(parsed.target)) {
        report.problem(`faq[${index}] (${entry.id})`, `${marker.raw}: the concept board has no "${parsed.target}"`);
      }
    }
  });
}

// ── Steps, quiz, FAQ, triggers ─────────────────────────────────────────────

function checkSteps(report: Report, pack: SkillPack): void {
  const sample = initialHisaabState();
  const stepIds = new Set<string>();
  practiceSteps(pack).forEach((step, index) => {
    const where = `practice.steps[${index}] (${step.id})`;
    if (stepIds.has(step.id)) report.problem(where, "has a duplicate id");
    stepIds.add(step.id);
    if (!isValidTargetId(step.target)) report.problem(`${where}.target`, `"${step.target}" is not a HISAAB_TARGETS id or inv.line-N.(item|qty|rate|remove)`);
    for (const target of step.allowedTargets ?? []) if (!isValidTargetId(target)) report.problem(`${where}.allowedTargets`, `"${target}" is not a valid target id`);
    const checkConditions = (conditions: StateCondition[], conditionsWhere: string) =>
      conditions.forEach((condition, conditionIndex) => {
        if (!pathExists(sample, condition.path)) report.problem(`${conditionsWhere}[${conditionIndex}]`, `path "${condition.path}" doesn't exist on HisaabState (initial state: dashboard, one empty line)`);
        else {
          const typeProblem = valueTypeProblem(sample, condition);
          if (typeProblem) report.problem(`${conditionsWhere}[${conditionIndex}]`, typeProblem);
        }
      });
    checkConditions(step.doneWhen, `${where}.doneWhen`);
    const label = hisaabTargetLabel(step.target);
    for (const code of languagesOf(pack)) {
      const say = markerFreeText(step.say[code] ?? "");
      if (!say.toLowerCase().includes(label.toLowerCase())) report.problem(`${where}.say.${code}`, `should name the on-screen label "${label}" as it appears`);
      const sentenceCount = splitSentences(say).length;
      if (sentenceCount > 3) report.problem(`${where}.say.${code}`, `has ${sentenceCount} sentences; a step instruction is 1 or 2`);
      const pointTargets = scanMarkers(step.say[code] ?? "").markers.map((marker) => pointMarkerPattern.exec(marker.raw)?.[1]).filter(Boolean);
      for (const target of pointTargets) if (target !== step.target) report.problem(`${where}.say.${code}`, `points at ${target}, but the step's target is ${step.target}`);
    }
    const mistakeIds = new Set<string>();
    (step.mistakes ?? []).forEach((mistake) => {
      const mistakeWhere = `${where}.mistakes.${mistake.id}`;
      if (mistakeIds.has(mistake.id)) report.problem(mistakeWhere, "has a duplicate id");
      mistakeIds.add(mistake.id);
      for (const target of mistake.whenClicked ?? []) {
        if (!isValidTargetId(target)) report.problem(`${mistakeWhere}.whenClicked`, `"${target}" is not a valid target id`);
        if (target === step.target) report.problem(`${mistakeWhere}.whenClicked`, "names the step's own target");
      }
      if (mistake.whenState) checkConditions(mistake.whenState, `${mistakeWhere}.whenState`);
      if (mistake.recoverTarget && !isValidTargetId(mistake.recoverTarget)) report.problem(`${mistakeWhere}.recoverTarget`, `"${mistake.recoverTarget}" is not a valid target id`);
      for (const code of languagesOf(pack)) {
        const pointTargets = scanMarkers(mistake.say[code] ?? "").markers.map((marker) => pointMarkerPattern.exec(marker.raw)?.[1]).filter(Boolean);
        for (const target of pointTargets) {
          if (target !== step.target && target !== mistake.recoverTarget) report.problem(`${mistakeWhere}.say.${code}`, `points at ${target}; point at the recoverTarget (${mistake.recoverTarget ?? "none"}) or the step's target`);
        }
      }
    });
  });
}

function checkLowercaseKeywords(report: Report, where: string, keywords: string[]): void {
  keywords.forEach((keyword, index) => {
    if (keyword !== keyword.toLowerCase()) report.problem(`${where}[${index}]`, `"${keyword}" must be lowercase`);
    if (keyword !== keyword.trim() || /\s{2,}/.test(keyword)) report.problem(`${where}[${index}]`, `"${keyword}" has extra spaces`);
    if (/[​-‍﻿]/.test(keyword)) report.problem(`${where}[${index}]`, `"${keyword}" holds zero-width characters`);
  });
  const duplicates = keywords.filter((keyword, index) => keywords.indexOf(keyword) !== index);
  if (duplicates.length > 0) report.problem(where, `lists ${JSON.stringify([...new Set(duplicates)])} twice`);
}

function checkQuizAndFaq(report: Report, pack: SkillPack): void {
  const questionIds = new Set<string>();
  pack.quiz.questions.forEach((question, index) => {
    const where = `quiz.questions[${index}] (${question.id})`;
    if (questionIds.has(question.id)) report.problem(where, "has a duplicate id");
    questionIds.add(question.id);
    checkLowercaseKeywords(report, `${where}.acceptKeywords`, question.acceptKeywords);
    for (const code of languagesOf(pack)) {
      const ideal = question.idealAnswer[code];
      if (ideal && gradeAnswerOffline(question, ideal) !== "correct") report.problem(`${where}.idealAnswer.${code}`, "is graded wrong offline: add its key word to acceptKeywords");
    }
  });
  const faqIds = new Set<string>();
  pack.faq.forEach((entry, index) => {
    const where = `faq[${index}] (${entry.id})`;
    if (faqIds.has(entry.id)) report.problem(where, "has a duplicate id");
    faqIds.add(entry.id);
    if (entry.keywords.length < 3) report.problem(`${where}.keywords`, `has ${entry.keywords.length} keywords; give at least 3 (two must match to pick an answer)`);
    checkLowercaseKeywords(report, `${where}.keywords`, entry.keywords);
    // Its own first two keywords must find it (an earlier entry mustn't shadow it).
    const probe = entry.keywords.slice(0, 2).join(" ");
    const found = matchFaq(pack, probe);
    if (found?.id !== entry.id) report.problem(where, `"${probe}" finds ${found ? found.id : "nothing"}; an earlier entry shadows this one`);
    for (const code of languagesOf(pack)) {
      const sentences = splitSentences(markerFreeText(entry.answer[code] ?? "")).length;
      if (sentences > 4) report.problem(`${where}.answer.${code}`, `has ${sentences} sentences; a spoken answer is 2 or 3`);
    }
  });
  if (pack.faq.length < 3) report.problem("faq", `has ${pack.faq.length} entries; keyless questions need a few prepared answers`);
  checkLowercaseKeywords(report, "triggers", pack.triggers);
}

/** Money in the practice texts must be what the bill really comes to (catches arithmetic slips in the content). */
function checkPracticeAmounts(report: Report, pack: SkillPack, finalState: HisaabState): void {
  const invoice = finalState.invoice;
  const amounts = new Set<number>([invoice.taxable, invoice.total, invoice.cgst, invoice.sgst, invoice.igst, Math.floor(invoice.cgst), Math.floor(invoice.sgst), Math.floor(invoice.igst), ...invoice.lines.flatMap((line) => [line.rate, line.taxable])]);
  const texts: Array<{ where: string; text: string }> = [
    { where: "practice.intro", text: pack.practice?.intro.en ?? "" },
    { where: "practice.outro", text: pack.practice?.outro.en ?? "" },
    ...practiceSteps(pack).flatMap((step, index) => [
      { where: `practice.steps[${index}].say`, text: step.say.en },
      { where: `practice.steps[${index}].praise`, text: step.praise?.en ?? "" },
    ]),
  ];
  for (const { where, text } of texts) {
    for (const match of markerFreeText(text).matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
      const value = Number(match[0].replace(/,/g, ""));
      if (value >= 100 && !amounts.has(value)) report.problem(where, `mentions ${match[0]}, which isn't an amount on the finished bill (${[...amounts].filter((amount) => amount > 0).join(", ")})`);
    }
  }
  report.note(`  bill: taxable ${invoice.taxable}, CGST ${invoice.cgst}, SGST ${invoice.sgst}, IGST ${invoice.igst}, total ${invoice.total}`);
}

// ── The board controller, if it's written yet ──────────────────────────────

type BoardControllerLike = { apply(raw: string): boolean; summary(): { open: boolean; title: string | null; nodeNames: string[] }; skeletons(): Record<string, unknown>[]; clear(): void };

async function checkWithBoardController(report: Report, pack: SkillPack, conceptRaws: string[]): Promise<void> {
  if (!existsSync(boardControllerPath)) {
    report.note("  board controller: web/src/board/boardController.ts not written yet (skipped)");
    return;
  }
  let createBoardController: (() => BoardControllerLike) | undefined;
  try {
    const module = (await import(pathToFileURL(boardControllerPath).href)) as { createBoardController?: () => BoardControllerLike };
    createBoardController = module.createBoardController;
  } catch (error) {
    report.note(`  board controller: couldn't load it in Node (${(error as Error).message.split("\n")[0]}); skipped`);
    return;
  }
  if (typeof createBoardController !== "function") {
    report.problem("board controller", "web/src/board/boardController.ts doesn't export createBoardController()");
    return;
  }
  for (const code of languagesOf(pack)) {
    const controller = createBoardController();
    const raws = scanMarkers(pack.concept.narration[code] ?? "").markers.map((marker) => marker.raw);
    for (const raw of raws) {
      let applied = false;
      try {
        applied = controller.apply(raw);
      } catch (error) {
        report.problem(`board controller (${code})`, `${raw} threw: ${(error as Error).message}`);
        continue;
      }
      if (!applied) report.problem(`board controller (${code})`, `${raw} didn't apply`);
    }
    const summary = controller.summary();
    if (!summary.open) report.problem(`board controller (${code})`, "the board isn't open after the narration");
    const expectedNodes = conceptRaws.map((raw) => parseDrawMarker(raw)).flatMap((marker) => (marker?.action === "node" ? [marker.name] : []));
    const missingNodes = expectedNodes.filter((name) => !summary.nodeNames.includes(name));
    if (missingNodes.length > 0) report.problem(`board controller (${code})`, `summary() lacks nodes ${missingNodes.join(", ")}`);
    let skeletonCount = 0;
    try {
      skeletonCount = controller.skeletons().length;
    } catch (error) {
      report.problem(`board controller (${code})`, `skeletons() threw: ${(error as Error).message}`);
    }
    if (skeletonCount === 0) report.problem(`board controller (${code})`, "skeletons() is empty after the narration (layout failed?)");
    // A FAQ note on the finished board applies too (the "IGST andre enu?" interrupt).
    for (const entry of pack.faq) {
      for (const marker of scanMarkers(entry.answer[code] ?? "").markers) {
        if (marker.name === "draw" && !controller.apply(marker.raw)) report.problem(`board controller (${code})`, `faq ${entry.id}: ${marker.raw} didn't apply on the finished board`);
      }
    }
    if (code === "en") report.note(`  board controller: ${raws.length} markers applied, ${summary.nodeNames.length} nodes, ${skeletonCount} skeletons, title "${summary.title}"`);
  }
}

// ── The real Hisaab app and step engine, if they're written yet ────────────
//
// The model above proves the pack is consistent with shared/hisaab.ts; this
// replays the same actions on createHisaabController() and createStepEngine()
// to prove the lesson really runs: each step is ticked by the engine in
// order, each mistake is caught as the pack's own mistake (with the arrow on
// its recoverTarget), and the step can still be finished afterwards.
// Local structural types keep this script compiling whatever else those files export.

const hisaabControllerPath = path.join(repoRoot, "web/src/practice/hisaab/controller.ts");
const stepEnginePath = path.join(repoRoot, "web/src/engine/stepEngine.ts");

type AppActions = {
  openScreen(screen: string): void;
  chooseParty(partyId: string | null): void;
  setPlaceOfSupply(state: string | null): void;
  chooseItem(lineIndex: number, itemId: string | null): void;
  setQty(lineIndex: number, qty: number | string): void;
  setRate(lineIndex: number, rate: number | string): void;
  addLine(): void;
  removeLine(lineIndex: number): void;
  toggleTaxDetails(): void;
  saveInvoice(): void;
  print(): void;
  newInvoice(): void;
  goHome(): void;
  cancel(): void;
};
type AppController = { getState(): HisaabState; readonly actions: AppActions };
type EngineEvent = { kind: string; index?: number; step?: { id: string }; mistake?: { id: string } | null; targetId?: string | null; tone?: string; say?: string };
type Engine = { start(): void; stop(): void; subscribe(listener: (event: EngineEvent) => void): () => void };
type RealModules = {
  createHisaabController: () => AppController;
  createStepEngine: (options: { pack: SkillPack; practice: AppController; getLanguage: () => LanguageCode }) => Engine;
};

const tileScreens: Record<string, string> = { "dash.sales-invoice": "sales-invoice", "dash.purchase-bill": "purchase-bill", "dash.parties": "parties", "dash.items": "items", "dash.reports": "reports" };

/** Does what the UI does for the action; false when the app has no control for it. */
function performOnApp(app: AppController, action: HisaabAction): boolean {
  const actions = app.actions;
  switch (action.kind) {
    case "party":
      actions.chooseParty(action.partyId);
      return true;
    case "place":
      actions.setPlaceOfSupply(action.state);
      return true;
    case "item":
      actions.chooseItem(action.line, action.itemId);
      return true;
    case "qty":
      actions.setQty(action.line, String(action.qty));
      return true;
    case "rate":
      actions.setRate(action.line, String(action.rate));
      return true;
    case "set":
      return false;
    case "click": {
      const id = action.targetId;
      if (tileScreens[id]) actions.openScreen(tileScreens[id]);
      else if (id === "nav.home") actions.goHome();
      else if (id === "inv.cancel" || id === "pur.cancel") actions.cancel();
      else if (id === "inv.tax-summary") actions.toggleTaxDetails();
      else if (id === "inv.save") actions.saveInvoice();
      else if (id === "preview.print") actions.print();
      else if (id === "preview.new") actions.newInvoice();
      else if (id === "inv.add-line") actions.addLine();
      else if (lineTargetPattern.exec(id)?.[2] === "remove") actions.removeLine(Number(lineTargetPattern.exec(id)![1]));
      else return false;
      return true;
    }
  }
}

async function loadRealModules(report: Report): Promise<RealModules | null> {
  if (!existsSync(hisaabControllerPath) || !existsSync(stepEnginePath)) {
    report.note("  real app: web/src/practice/hisaab/controller.ts or web/src/engine/stepEngine.ts not written yet (skipped)");
    return null;
  }
  try {
    const controllerModule = (await import(pathToFileURL(hisaabControllerPath).href)) as Partial<RealModules>;
    const engineModule = (await import(pathToFileURL(stepEnginePath).href)) as Partial<RealModules>;
    if (typeof controllerModule.createHisaabController !== "function" || typeof engineModule.createStepEngine !== "function") {
      report.problem("real app", "createHisaabController() or createStepEngine() is not exported");
      return null;
    }
    return { createHisaabController: controllerModule.createHisaabController, createStepEngine: engineModule.createStepEngine };
  } catch (error) {
    report.note(`  real app: couldn't load it in Node (${(error as Error).message.split("\n")[0]}); skipped`);
    return null;
  }
}

/** A fresh app and engine, already through the steps before `stepIndex` (done the right way). */
function startLesson(modules: RealModules, pack: SkillPack, stepIndex: number, language: LanguageCode): { app: AppController; engine: Engine; events: EngineEvent[] } {
  const app = modules.createHisaabController();
  const engine = modules.createStepEngine({ pack, practice: app, getLanguage: () => language });
  const events: EngineEvent[] = [];
  engine.subscribe((event) => events.push(event));
  engine.start();
  for (const step of practiceSteps(pack).slice(0, stepIndex)) {
    const action = actionForStep(step);
    if (action) performOnApp(app, action);
  }
  return { app, engine, events };
}

async function checkWithRealApp(report: Report, pack: SkillPack): Promise<void> {
  const modules = await loadRealModules(report);
  if (!modules) return;
  const steps = practiceSteps(pack);

  // The right path: every step ticked by the engine, in order, with no correction on the way.
  const { app, engine, events } = startLesson(modules, pack, 0, "en");
  try {
    steps.forEach((step, index) => {
      const where = `real app: step ${index + 1} (${step.id})`;
      const action = actionForStep(step);
      if (!action) return;
      const started = events.filter((event) => event.kind === "step-started").at(-1);
      if (started?.index !== index) report.problem(where, `the engine is on step ${started?.index === undefined ? "none" : started.index + 1} when this step should start`);
      const before = events.length;
      if (!performOnApp(app, action)) return report.problem(where, `Hisaab has no control for "${describeAction(action)}"`);
      const after = events.slice(before);
      if (!after.some((event) => event.kind === "step-done" && event.index === index)) {
        const failing = step.doneWhen.filter((condition) => !allConditionsHold(app.getState(), [condition])).map((condition) => `${condition.path} is ${JSON.stringify(readStatePath(app.getState(), condition.path))}`);
        report.problem(where, `"${describeAction(action)}" didn't tick it in the real app (${failing.join("; ") || "engine didn't report step-done"})`);
      }
      const mistakes = after.filter((event) => event.kind === "mistake");
      if (mistakes.length > 0) report.problem(where, `the right action was called a mistake: ${mistakes.map((event) => event.mistake?.id ?? "generic").join(", ")}`);
    });
    if (!events.some((event) => event.kind === "all-done")) report.problem("real app", "the engine never reported all-done");
    else {
      const invoice = app.getState().invoice;
      report.note(`  real app: all ${steps.length} steps ticked by the engine; bill taxable ${invoice.taxable}, CGST ${invoice.cgst}, SGST ${invoice.sgst}, total ${invoice.total}`);
      checkPracticeAmounts(report, pack, app.getState());
    }
  } finally {
    engine.stop();
  }

  // Each mistake: caught as itself, arrow on its recover target, and the step can still be done.
  steps.forEach((step, index) => {
    const correct = actionForStep(step);
    for (const mistake of step.mistakes ?? []) {
      const where = `real app: step ${index + 1} (${step.id}) mistake ${mistake.id}`;
      const lesson = startLesson(modules, pack, index, "kn");
      try {
        const stateAtStart = lesson.app.getState();
        const before = lesson.events.length;
        if (mistake.whenClicked) performOnApp(lesson.app, { kind: "click", targetId: mistake.whenClicked[0] });
        for (const condition of mistake.whenState ?? []) {
          const value = valueSatisfying(condition, mistake.whenState ?? []);
          if (value !== undefined) performOnApp(lesson.app, actionSetting(condition.path, value));
        }
        const caught = lesson.events.slice(before).find((event) => event.kind === "mistake");
        if (!caught) {
          report.problem(where, "the engine didn't catch it");
          continue;
        }
        if (caught.mistake?.id !== mistake.id) report.problem(where, `caught as ${caught.mistake?.id ?? "a generic wrong click"} instead`);
        if (caught.say !== (mistake.say.kn ?? mistake.say.en)) report.problem(where, "the engine said something other than the pack's Kannada correction");
        if (mistake.recoverTarget) {
          const pointer = lesson.events.slice(before).filter((event) => event.kind === "pointer-changed").at(-1);
          if (pointer?.targetId !== mistake.recoverTarget || pointer.tone !== "mistake") report.problem(where, `the arrow went to ${pointer?.targetId ?? "nowhere"} (${pointer?.tone ?? "-"}), not ${mistake.recoverTarget}`);
        }
        if (lesson.events.slice(before).some((event) => event.kind === "step-done")) report.problem(where, "the mistake ticked the step");

        // Recover the way the correction says, then do the step.
        if (mistake.whenClicked && mistake.recoverTarget) performOnApp(lesson.app, { kind: "click", targetId: mistake.recoverTarget });
        for (const condition of mistake.whenState ?? []) {
          if (correct && !fieldsSetBy(correct).includes(condition.path)) performOnApp(lesson.app, actionSetting(condition.path, readStatePath(stateAtStart, condition.path)));
        }
        const beforeFix = lesson.events.length;
        if (correct) performOnApp(lesson.app, correct);
        if (!lesson.events.slice(beforeFix).some((event) => event.kind === "step-done" && event.index === index)) report.problem(where, "after recovering, the right action didn't tick the step");
      } finally {
        lesson.engine.stop();
      }
    }
  });
  const mistakeCount = steps.reduce((sum, step) => sum + (step.mistakes?.length ?? 0), 0);
  report.note(`  real app: ${mistakeCount} mistakes caught by the engine as the pack's own, each recoverable`);
}

// ── Main ───────────────────────────────────────────────────────────────────

async function validatePackFile(fileName: string): Promise<Report> {
  const report = new Report();
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path.join(packsFolder, fileName), "utf8"));
  } catch (error) {
    report.problem(fileName, `isn't valid JSON: ${(error as Error).message}`);
    return report;
  }
  const pack = validateShape(report, raw, fileName);
  if (!pack) return report;
  report.pack = pack;
  checkAllSpokenText(report, pack);
  const conceptRaws = checkConcept(report, pack);
  checkFaqBoardMarkers(report, pack, conceptRaws);
  checkQuizAndFaq(report, pack);
  if (isBoardOnly(pack)) {
    report.note("  board-only: no practice app; the lesson goes concept → quiz");
  } else {
    checkSteps(report, pack);
    const finalState = simulatePractice(report, pack);
    checkPracticeAmounts(report, pack, finalState);
    await checkWithRealApp(report, pack);
  }
  await checkWithBoardController(report, pack, conceptRaws);
  return report;
}

/** The home screen groups lessons by category: packs in one category (same English name) must name it alike in every language. */
function checkCategories(reports: Map<string, Report>): void {
  const firstByName = new Map<string, { file: string; category: Localized }>();
  for (const [file, report] of reports) {
    const category = report.pack?.category;
    if (!category) continue;
    const first = firstByName.get(category.en);
    if (!first) {
      firstByName.set(category.en, { file, category });
      continue;
    }
    for (const code of new Set([...Object.keys(first.category), ...Object.keys(category)])) {
      const mine = category[code as LanguageCode];
      const theirs = first.category[code as LanguageCode];
      if (mine !== theirs) report.problem(`category.${code}`, `is ${JSON.stringify(mine)}, but ${first.file} names the same category "${category.en}" ${JSON.stringify(theirs)}`);
    }
  }
}

async function main(): Promise<void> {
  const files = readdirSync(packsFolder).filter((name) => name.endsWith(".json")).sort();
  if (files.length === 0) {
    console.error("✗ no packs in packs/*.json");
    process.exit(1);
  }
  let failed = false;
  const reports = new Map<string, Report>();
  for (const file of files) reports.set(file, await validatePackFile(file));
  checkCategories(reports);
  for (const [file, report] of reports) {
    const verbose = process.argv.includes("--verbose") || process.argv.includes("-v");
    if (report.problems.length === 0) {
      console.log(`✓ ${file}`);
      if (verbose) for (const note of report.notes) console.log(note);
    } else {
      failed = true;
      console.error(`✗ ${file}: ${report.problems.length} problem${report.problems.length === 1 ? "" : "s"}`);
      for (const problem of report.problems) console.error(`  - ${problem}`);
      if (verbose) for (const note of report.notes) console.error(note);
    }
  }
  process.exit(failed ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
