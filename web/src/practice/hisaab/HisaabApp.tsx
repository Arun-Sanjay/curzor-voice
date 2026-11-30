// Hisaab: Curzor's practice billing app (generic GST billing for a small
// shop). A light business app with its own teal-and-indigo identity, so inside
// Curzor's dark shell it clearly reads as "the software you are learning".
// It renders only from the controller's state; every pointable element
// carries data-curzor-id with its HISAAB_TARGETS (or line) id.

import "@fontsource-variable/inter";
import "./hisaab.css";

import { useCallback, useState, useSyncExternalStore } from "react";
import type { HisaabScreen, HisaabState } from "../../../../shared/hisaab";
import type { HisaabController } from "../../contracts";
import { isHisaabAppController, type HisaabActions, type HisaabSavedDocument } from "./controller";
import { Dashboard } from "./Dashboard";
import { InvoicePreview } from "./InvoicePreview";
import { ItemsScreen, PartiesScreen, ReportsScreen } from "./ListScreens";
import { PurchaseBillForm } from "./PurchaseBillForm";
import { SalesInvoiceForm } from "./SalesInvoiceForm";
import { ChevronRightIcon, HomeIcon, LedgerMark } from "./icons";

const SCREEN_TITLES: Record<HisaabScreen, string> = {
  dashboard: "Dashboard",
  "sales-invoice": "Sales Invoice",
  "purchase-bill": "Purchase Bill",
  "invoice-preview": "Invoice Preview",
  parties: "Parties",
  items: "Items",
  reports: "Reports",
};

const NO_DOCUMENTS: readonly HisaabSavedDocument[] = [];

let warnedReadOnly = false;
function warnReadOnly(): void {
  if (warnedReadOnly) return;
  warnedReadOnly = true;
  console.warn("[hisaab] this controller has no actions; make it with createHisaabController()");
}

/** For a controller that only implements the contract: the app renders but can't be used. */
const READ_ONLY_ACTIONS: HisaabActions = {
  openScreen: warnReadOnly,
  chooseParty: warnReadOnly,
  chooseSupplier: warnReadOnly,
  setPlaceOfSupply: warnReadOnly,
  chooseItem: warnReadOnly,
  setQty: warnReadOnly,
  setRate: warnReadOnly,
  addLine: warnReadOnly,
  removeLine: warnReadOnly,
  toggleTaxDetails: warnReadOnly,
  saveInvoice: warnReadOnly,
  savePurchaseBill: warnReadOnly,
  print: warnReadOnly,
  newInvoice: warnReadOnly,
  goHome: warnReadOnly,
  cancel: warnReadOnly,
};

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");
}

function TopBar({ state, onHome }: { state: HisaabState; onHome: () => void }) {
  const { screen, business } = state;
  return (
    <header className="hs-topbar">
      <div className="hs-brand">
        <LedgerMark size={30} />
        <span className="hs-wordmark">Hisaab</span>
        <span className="hs-brand-tag">GST Billing</span>
      </div>
      <span className="hs-topbar-sep" aria-hidden="true" />
      <button
        type="button"
        className={screen === "dashboard" ? "hs-home is-active" : "hs-home"}
        data-curzor-id="nav.home"
        onClick={onHome}
        aria-current={screen === "dashboard" ? "page" : undefined}
      >
        <HomeIcon size={18} />
        Home
      </button>
      {screen !== "dashboard" ? (
        <div className="hs-crumb">
          <ChevronRightIcon size={16} />
          <span>{SCREEN_TITLES[screen]}</span>
        </div>
      ) : null}
      <div className="hs-company">
        <div className="hs-company-text">
          <span className="hs-company-name">{business.name}</span>
          <span className="hs-company-gstin">
            GSTIN <span className="hs-mono">{business.gstin}</span>
          </span>
        </div>
        <span className="hs-avatar" aria-hidden="true">
          {initials(business.name)}
        </span>
      </div>
    </header>
  );
}

type ScreenProps = { state: HisaabState; actions: HisaabActions; documents: readonly HisaabSavedDocument[]; today: Date };

function Screen({ state, actions, documents, today }: ScreenProps) {
  switch (state.screen) {
    case "dashboard":
      return <Dashboard state={state} actions={actions} documents={documents} today={today} />;
    case "sales-invoice":
      return <SalesInvoiceForm state={state} actions={actions} today={today} />;
    case "purchase-bill":
      return <PurchaseBillForm state={state} actions={actions} today={today} />;
    case "invoice-preview": {
      const savedAt = documents.find((doc) => doc.invoice.number === state.invoice.number)?.savedAt;
      return <InvoicePreview state={state} actions={actions} savedAt={savedAt ? new Date(savedAt) : today} />;
    }
    case "parties":
      return <PartiesScreen />;
    case "items":
      return <ItemsScreen />;
    case "reports":
      return <ReportsScreen documents={documents} />;
  }
}

export function HisaabApp({ controller }: { controller: HisaabController }) {
  const subscribe = useCallback((onStoreChange: () => void) => controller.subscribe(() => onStoreChange()), [controller]);
  const getSnapshot = useCallback(() => controller.getState(), [controller]);
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const appController = isHisaabAppController(controller) ? controller : null;
  const actions = appController?.actions ?? READ_ONLY_ACTIONS;
  const documents = appController ? appController.savedDocuments() : NO_DOCUMENTS;
  const [today] = useState(() => new Date());

  return (
    // lang="en": Hisaab's screens are English software; it also keeps the shell's
    // per-language rules (taller Indic line height) from reshaping the app.
    <div className="hs-root" lang="en" data-hisaab-screen={state.screen}>
      <TopBar state={state} onHome={actions.goHome} />
      {/* Keyed by screen and document so a fresh form starts clean and scrolled to the top. */}
      <main className="hs-main" key={`${state.screen}:${state.invoice.number}`}>
        <Screen state={state} actions={actions} documents={documents} today={today} />
      </main>
    </div>
  );
}
