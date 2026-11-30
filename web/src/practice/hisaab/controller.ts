// Hisaab's state holder. The UI calls `controller.actions.*`; every action
// that does something emits exactly one PracticeEvent (click or change) to
// subscribers together with the new state, which is what the step engine
// checks. Actions that make no sense right now (an edit with no form open, a
// line that doesn't exist) do nothing and emit nothing.

import {
  HISAAB_BUSINESS,
  HISAAB_ITEMS,
  HISAAB_PARTIES,
  HISAAB_STATES,
  HISAAB_TARGETS,
  hisaabTargetLabel,
} from "../../../../shared/hisaab";
import type { HisaabInvoice, HisaabLine, HisaabState } from "../../../../shared/hisaab";
import type { HisaabController, PracticeEvent } from "../../contracts";
import {
  blankInvoice,
  emptyLine,
  findInvoiceProblem,
  nextDocumentNumber,
  taxTypeFor,
  withTotals,
  type HisaabDocumentKind,
} from "./invoice";

/** Screens opened from the dashboard tiles. */
export type HisaabTileScreen = "sales-invoice" | "purchase-bill" | "parties" | "items" | "reports";

export const HISAAB_TILE_TARGETS: Record<HisaabTileScreen, string> = {
  "sales-invoice": "dash.sales-invoice",
  "purchase-bill": "dash.purchase-bill",
  parties: "dash.parties",
  items: "dash.items",
  reports: "dash.reports",
};

export interface HisaabActions {
  /** A dashboard tile. Sales Invoice and Purchase Bill always open a fresh form. */
  openScreen(screen: HisaabTileScreen): void;
  /** Sales form Party select (inv.party). Also sets Place of Supply to the party's state. */
  chooseParty(partyId: string | null): void;
  /** Purchase form Supplier select (pur.supplier). */
  chooseSupplier(partyId: string | null): void;
  /** Sales form Place of Supply select (inv.place-of-supply): one of HISAAB_STATES. */
  setPlaceOfSupply(state: string | null): void;
  /** Line Item select (inv.line-N.item): fills name, HSN, GST rate and the item's rate; Qty stays as typed. */
  chooseItem(lineIndex: number, itemId: string | null): void;
  /** Line Qty input (inv.line-N.qty), on every keystroke. Text is parsed; "" or junk counts as 0. */
  setQty(lineIndex: number, qty: number | string): void;
  /** Line Rate input (inv.line-N.rate), on every keystroke. Needs an item on the line. */
  setRate(lineIndex: number, rate: number | string): void;
  /** Add Item (inv.add-line): appends an empty line. */
  addLine(): void;
  /** Remove line (inv.line-N.remove). The only line is cleared instead of removed. */
  removeLine(lineIndex: number): void;
  /** Tax Details (inv.tax-summary): opens or closes the panel under the totals. */
  toggleTaxDetails(): void;
  /** Save Invoice (inv.save): validates, then saves and opens the invoice preview. */
  saveInvoice(): void;
  /** Save Bill (pur.save): validates, then saves and returns to the dashboard. */
  savePurchaseBill(): void;
  /** Print (preview.print): marks the invoice printed (no real print dialog). */
  print(): void;
  /** New Invoice (preview.new): a fresh sales invoice with the next number. */
  newInvoice(): void;
  /** Home (nav.home): back to the dashboard; an unsaved form is discarded. */
  goHome(): void;
  /** Cancel (inv.cancel or pur.cancel, by the open form): discards the form, back to the dashboard. */
  cancel(): void;
}

/** A document saved this session (the state keeps only numbers; Reports and Today need the amounts). */
export type HisaabSavedDocument = { invoice: HisaabInvoice; savedAt: number };

export interface HisaabAppController extends HisaabController {
  readonly actions: HisaabActions;
  /** Documents saved this session, oldest first. Changes only together with the state. */
  savedDocuments(): readonly HisaabSavedDocument[];
}

/** True for controllers made by createHisaabController (they carry the actions the UI calls). */
export function isHisaabAppController(controller: HisaabController): controller is HisaabAppController {
  const candidate = controller as Partial<HisaabAppController>;
  return typeof candidate.actions === "object" && candidate.actions !== null && typeof candidate.savedDocuments === "function";
}

const LINE_TARGET = /^inv\.line-\d+\.(item|qty|rate|remove)$/;
const LINE_FIELDS = ["item", "qty", "rate", "remove"] as const;
/** Keeps a runaway "Add Item" from growing the form without end (the button is disabled there). */
export const HISAAB_MAX_LINES = 20;

export function initialHisaabState(): HisaabState {
  return {
    screen: "dashboard",
    business: { name: HISAAB_BUSINESS.name, state: HISAAB_BUSINESS.state, gstin: HISAAB_BUSINESS.gstin },
    invoice: blankInvoice(null, ""),
    savedInvoices: [],
    lastClicked: null,
    formError: null,
  };
}

/** Parses typed text ("10", "2.5", "") to a non-negative number with at most `decimals` places. */
function parseAmount(raw: number | string, decimals: number): { value: number; text: string } {
  const text = typeof raw === "number" ? String(raw) : raw;
  const parsed = typeof raw === "number" ? raw : Number.parseFloat(raw.replace(/,/g, "").trim());
  const factor = 10 ** decimals;
  const value = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * factor) / factor : 0;
  return { value, text };
}

export function createHisaabController(): HisaabAppController {
  let state: HisaabState = initialHisaabState();
  let savedDocuments: HisaabSavedDocument[] = [];
  const listeners = new Set<(state: HisaabState, event: PracticeEvent | null) => void>();

  // Notifications are queued so a listener that triggers another action
  // (the step engine reacting at once) never makes later listeners see the
  // events out of order.
  const queue: { state: HisaabState; event: PracticeEvent | null }[] = [];
  let flushing = false;

  function commit(next: HisaabState, event: PracticeEvent | null): void {
    state = next;
    queue.push({ state: next, event });
    if (flushing) return;
    flushing = true;
    try {
      for (let item = queue.shift(); item; item = queue.shift()) {
        for (const listener of [...listeners]) {
          try {
            listener(item.state, item.event);
          } catch (error) {
            console.error("[hisaab] a state listener failed", error);
          }
        }
      }
    } finally {
      flushing = false;
    }
  }

  const clickEvent = (targetId: string): PracticeEvent => ({ kind: "click", targetId, label: hisaabTargetLabel(targetId) });
  const changeEvent = (targetId: string, value: string): PracticeEvent => ({ kind: "change", targetId, value });

  function click(targetId: string, changes: Partial<HisaabState>): void {
    commit({ ...state, ...changes, lastClicked: targetId }, clickEvent(targetId));
  }

  const formOpen = (kind: HisaabDocumentKind): boolean =>
    state.invoice.kind === kind && !state.invoice.saved && state.screen === (kind === "sales" ? "sales-invoice" : "purchase-bill");

  const validLine = (lineIndex: number): boolean =>
    formOpen("sales") && Number.isInteger(lineIndex) && lineIndex >= 0 && lineIndex < state.invoice.lines.length;

  /** An edit to the open form: recomputes totals, and once a save failed keeps its message current. */
  function editForm(update: (invoice: HisaabInvoice) => HisaabInvoice, event: PracticeEvent, isClick = false): void {
    const invoice = withTotals(update(state.invoice));
    const formError = state.formError === null ? null : (findInvoiceProblem(invoice)?.message ?? null);
    commit({ ...state, invoice, formError, lastClicked: isClick ? event.targetId : state.lastClicked }, event);
  }

  function updateLine(lineIndex: number, update: (line: HisaabLine) => HisaabLine): (invoice: HisaabInvoice) => HisaabInvoice {
    return (invoice) => ({ ...invoice, lines: invoice.lines.map((line, index) => (index === lineIndex ? update(line) : line)) });
  }

  function freshForm(kind: HisaabDocumentKind): HisaabInvoice {
    return blankInvoice(kind, nextDocumentNumber(kind, state.savedInvoices));
  }

  /** Leaving a form: an unsaved one is thrown away, a saved one stays as the last document. */
  function leaveToDashboard(targetId: string): void {
    click(targetId, {
      screen: "dashboard",
      invoice: state.invoice.saved ? state.invoice : blankInvoice(null, ""),
      formError: null,
    });
  }

  function choosePartyOn(kind: HisaabDocumentKind, targetId: string, partyId: string | null): void {
    if (!formOpen(kind)) return;
    const id = partyId || null;
    const party = id ? HISAAB_PARTIES.find((candidate) => candidate.id === id) : null;
    if (id && !party) return;
    editForm(
      (invoice) => ({
        ...invoice,
        partyId: party?.id ?? null,
        partyName: party?.name ?? null,
        partyState: party?.state ?? null,
        placeOfSupply: party?.state ?? null,
        taxType: taxTypeFor(party?.state ?? null),
      }),
      changeEvent(targetId, id ?? ""),
    );
  }

  function save(kind: HisaabDocumentKind, targetId: string): void {
    if (!formOpen(kind)) return;
    const problem = findInvoiceProblem(state.invoice);
    if (problem) {
      click(targetId, { formError: problem.message });
      return;
    }
    const invoice: HisaabInvoice = { ...withTotals(state.invoice), saved: true };
    savedDocuments = [...savedDocuments, { invoice, savedAt: Date.now() }];
    click(targetId, {
      invoice,
      savedInvoices: [...state.savedInvoices, invoice.number],
      screen: kind === "sales" ? "invoice-preview" : "dashboard",
      formError: null,
    });
  }

  const actions: HisaabActions = {
    openScreen(screen) {
      const targetId = HISAAB_TILE_TARGETS[screen];
      if (!targetId) return;
      if (screen === "sales-invoice" || screen === "purchase-bill") {
        click(targetId, { screen, invoice: freshForm(screen === "sales-invoice" ? "sales" : "purchase"), formError: null });
        return;
      }
      // A list screen: an unsaved form can't stay open behind it.
      click(targetId, { screen, invoice: state.invoice.saved ? state.invoice : blankInvoice(null, ""), formError: null });
    },

    chooseParty(partyId) {
      choosePartyOn("sales", "inv.party", partyId);
    },

    chooseSupplier(partyId) {
      choosePartyOn("purchase", "pur.supplier", partyId);
    },

    setPlaceOfSupply(placeOfSupply) {
      if (!formOpen("sales")) return;
      const value = placeOfSupply || null;
      if (value && !(HISAAB_STATES as readonly string[]).includes(value)) return;
      editForm((invoice) => ({ ...invoice, placeOfSupply: value, taxType: taxTypeFor(value) }), changeEvent("inv.place-of-supply", value ?? ""));
    },

    chooseItem(lineIndex, itemId) {
      if (!validLine(lineIndex)) return;
      const id = itemId || null;
      const item = id ? HISAAB_ITEMS.find((candidate) => candidate.id === id) : null;
      if (id && !item) return;
      editForm(
        updateLine(lineIndex, (line) =>
          item
            ? { ...line, itemId: item.id, itemName: item.name, hsn: item.hsn, gstRate: item.gstRate, rate: item.defaultRate }
            : { ...emptyLine(), qty: line.qty },
        ),
        changeEvent(`inv.line-${lineIndex}.item`, id ?? ""),
      );
    },

    setQty(lineIndex, qty) {
      if (!validLine(lineIndex)) return;
      const { value, text } = parseAmount(qty, 3);
      editForm(updateLine(lineIndex, (line) => ({ ...line, qty: value })), changeEvent(`inv.line-${lineIndex}.qty`, text));
    },

    setRate(lineIndex, rate) {
      // A rate means nothing without an item (choosing one sets it), so an empty line keeps 0.
      if (!validLine(lineIndex) || !state.invoice.lines[lineIndex].itemId) return;
      const { value, text } = parseAmount(rate, 2);
      editForm(updateLine(lineIndex, (line) => ({ ...line, rate: value })), changeEvent(`inv.line-${lineIndex}.rate`, text));
    },

    addLine() {
      if (!formOpen("sales") || state.invoice.lines.length >= HISAAB_MAX_LINES) return;
      editForm((invoice) => ({ ...invoice, lines: [...invoice.lines, emptyLine()] }), clickEvent("inv.add-line"), true);
    },

    removeLine(lineIndex) {
      if (!validLine(lineIndex)) return;
      editForm(
        (invoice) => ({
          ...invoice,
          lines: invoice.lines.length === 1 ? [emptyLine()] : invoice.lines.filter((_, index) => index !== lineIndex),
        }),
        clickEvent(`inv.line-${lineIndex}.remove`),
        true,
      );
    },

    toggleTaxDetails() {
      if (!formOpen("sales")) return;
      click("inv.tax-summary", { invoice: { ...state.invoice, taxDetailsOpen: !state.invoice.taxDetailsOpen } });
    },

    saveInvoice() {
      save("sales", "inv.save");
    },

    savePurchaseBill() {
      save("purchase", "pur.save");
    },

    print() {
      if (state.screen !== "invoice-preview" || !state.invoice.saved) return;
      const invoice = { ...state.invoice, printed: true };
      savedDocuments = savedDocuments.map((doc) => (doc.invoice.number === invoice.number ? { ...doc, invoice } : doc));
      click("preview.print", { invoice });
    },

    newInvoice() {
      click("preview.new", { screen: "sales-invoice", invoice: freshForm("sales"), formError: null });
    },

    goHome() {
      leaveToDashboard("nav.home");
    },

    cancel() {
      if (formOpen("sales")) leaveToDashboard("inv.cancel");
      else if (formOpen("purchase")) leaveToDashboard("pur.cancel");
    },
  };

  return {
    actions,

    getState() {
      return state;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    reset() {
      savedDocuments = [];
      commit(initialHisaabState(), null);
    },

    visibleTargets() {
      return visibleTargetsFor(state);
    },

    savedDocuments() {
      return savedDocuments;
    },
  };
}

/** The pointable elements a screen renders, in screen order, with their on-screen labels. */
export function visibleTargetsFor(state: HisaabState): { id: string; label: string }[] {
  const targets: { id: string; label: string }[] = [];
  let linesAdded = false;
  for (const target of HISAAB_TARGETS) {
    if (target.screen !== "any" && target.screen !== state.screen) continue;
    if (LINE_TARGET.test(target.id)) {
      // HISAAB_TARGETS names line 0 only; the form renders these for every line.
      if (!linesAdded) {
        state.invoice.lines.forEach((_, index) => {
          for (const field of LINE_FIELDS) {
            const id = `inv.line-${index}.${field}`;
            targets.push({ id, label: hisaabTargetLabel(id) });
          }
        });
        linesAdded = true;
      }
      continue;
    }
    targets.push({ id: target.id, label: target.label });
  }
  return targets;
}
