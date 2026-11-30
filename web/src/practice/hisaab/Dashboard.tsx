// Hisaab's home screen: big tiles for the five things a shop does, a banner
// for the document just saved, and a "Today" strip from this session's saves.

import type { ReactNode } from "react";
import type { HisaabState } from "../../../../shared/hisaab";
import type { HisaabActions, HisaabSavedDocument, HisaabTileScreen } from "./controller";
import { HISAAB_TILE_TARGETS } from "./controller";
import { CardHead } from "./fields";
import { financialYear, formatAmount, formatDate, formatLongDate, formatRupees, stateWithCode } from "./format";
import { BoxIcon, CalendarIcon, CartIcon, ChartIcon, CheckCircleIcon, ArrowRightIcon, ReceiptIcon, UsersIcon } from "./icons";

type Tone = "teal" | "indigo" | "sky" | "amber" | "violet";

type TileSpec = { screen: HisaabTileScreen; title: string; text: string; tone: Tone; icon: ReactNode; cta?: string };

const BIG_TILES: TileSpec[] = [
  {
    screen: "sales-invoice",
    title: "Sales Invoice",
    text: "Bill a customer for goods you sell",
    tone: "teal",
    icon: <ReceiptIcon size={30} />,
    cta: "New invoice",
  },
  {
    screen: "purchase-bill",
    title: "Purchase Bill",
    text: "Record a bill from your supplier",
    tone: "indigo",
    icon: <CartIcon size={30} />,
    cta: "New bill",
  },
];

const SMALL_TILES: TileSpec[] = [
  { screen: "parties", title: "Parties", text: "Customers and suppliers", tone: "sky", icon: <UsersIcon size={24} /> },
  { screen: "items", title: "Items", text: "Products, HSN codes, GST rates", tone: "amber", icon: <BoxIcon size={24} /> },
  { screen: "reports", title: "Reports", text: "Sales register and GST summary", tone: "violet", icon: <ChartIcon size={24} /> },
];

function Tile({ spec, size, onOpen }: { spec: TileSpec; size: "big" | "small"; onOpen: (screen: HisaabTileScreen) => void }) {
  return (
    <button
      type="button"
      className={`hs-tile is-${size} tone-${spec.tone}`}
      data-curzor-id={HISAAB_TILE_TARGETS[spec.screen]}
      onClick={() => onOpen(spec.screen)}
    >
      <span className="hs-tile-icon">{spec.icon}</span>
      <span className="hs-tile-text">
        <span className="hs-tile-title">{spec.title}</span>
        <span className="hs-tile-desc">{spec.text}</span>
      </span>
      {spec.cta ? (
        <span className="hs-tile-cta">
          {spec.cta}
          <ArrowRightIcon size={16} />
        </span>
      ) : null}
    </button>
  );
}

function SavedBanner({ state }: { state: HisaabState }) {
  const { invoice } = state;
  if (!invoice.saved || !invoice.kind) return null;
  const text =
    invoice.kind === "sales"
      ? `Invoice ${invoice.number} saved for ${invoice.partyName ?? "the customer"} · ${formatRupees(invoice.total)}`
      : `Purchase bill ${invoice.number} saved from ${invoice.partyName ?? "the supplier"}`;
  return (
    <div className="hs-banner" role="status">
      <CheckCircleIcon size={20} />
      <span>{text}</span>
    </div>
  );
}

/** The last few documents saved this session, newest first (read-only, like a day book). */
function RecentDocuments({ documents }: { documents: readonly HisaabSavedDocument[] }) {
  const recent = [...documents].reverse().slice(0, 4);
  return (
    <section className="hs-card hs-recent">
      <CardHead title="Recent Documents" aside={<span className="hs-muted">This session</span>} />
      {recent.length === 0 ? (
        <div className="hs-recent-empty">
          <span className="hs-recent-empty-icon">
            <ReceiptIcon size={22} />
          </span>
          <div>
            <strong>No invoices yet</strong>
            <span>Invoices and bills you save show up here.</span>
          </div>
        </div>
      ) : (
        <table className="hs-table hs-recent-table">
          <thead>
            <tr>
              <th>No.</th>
              <th>Type</th>
              <th>Party</th>
              <th>Place of Supply</th>
              <th>Date</th>
              <th className="is-num">Amount (₹)</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {recent.map(({ invoice, savedAt }) => (
              <tr key={invoice.number}>
                <td className="hs-mono hs-strong">{invoice.number}</td>
                <td>
                  <span className={invoice.kind === "sales" ? "hs-chip is-teal" : "hs-chip is-indigo"}>
                    {invoice.kind === "sales" ? "Sales" : "Purchase"}
                  </span>
                </td>
                <td>{invoice.partyName}</td>
                <td>{invoice.kind === "sales" ? stateWithCode(invoice.placeOfSupply) : "—"}</td>
                <td>{formatDate(new Date(savedAt))}</td>
                <td className="is-num hs-amount hs-strong">{invoice.kind === "sales" ? formatAmount(invoice.total) : "—"}</td>
                <td>
                  <span className={invoice.printed ? "hs-status is-printed" : "hs-status is-saved"}>{invoice.printed ? "Printed" : "Saved"}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function sum(values: number[]): number {
  return Math.round(values.reduce((total, value) => total + value, 0) * 100) / 100;
}

type DashboardProps = {
  state: HisaabState;
  actions: HisaabActions;
  documents: readonly HisaabSavedDocument[];
  today: Date;
};

export function Dashboard({ state, actions, documents, today }: DashboardProps) {
  const sales = documents.filter((doc) => doc.invoice.kind === "sales").map((doc) => doc.invoice);
  const purchases = documents.filter((doc) => doc.invoice.kind === "purchase");
  const stats = [
    { label: "Sales", value: formatRupees(sum(sales.map((invoice) => invoice.total))) },
    { label: "GST collected", value: formatRupees(sum(sales.map((invoice) => invoice.cgst + invoice.sgst + invoice.igst))) },
    { label: "Invoices", value: String(sales.length) },
    { label: "Purchase bills", value: String(purchases.length) },
  ];

  return (
    <div className="hs-page hs-dash">
      <div className="hs-page-head">
        <div>
          <h1 className="hs-h1">Dashboard</h1>
          <p className="hs-sub">What do you want to do today?</p>
        </div>
        <div className="hs-head-meta">
          <CalendarIcon size={16} />
          <span>{formatLongDate(today)}</span>
          <span className="hs-head-pill">FY {financialYear(today)}</span>
        </div>
      </div>

      <SavedBanner state={state} />

      <div className="hs-tiles">
        {BIG_TILES.map((spec) => (
          <Tile key={spec.screen} spec={spec} size="big" onOpen={actions.openScreen} />
        ))}
        {SMALL_TILES.map((spec) => (
          <Tile key={spec.screen} spec={spec} size="small" onOpen={actions.openScreen} />
        ))}
      </div>

      <section className="hs-today" aria-label="Today">
        <div className="hs-today-title">
          <span>Today</span>
          <small>This session</small>
        </div>
        {stats.map((stat) => (
          <div className="hs-stat" key={stat.label}>
            <span className="hs-stat-label">{stat.label}</span>
            <span className="hs-stat-value">{stat.value}</span>
          </div>
        ))}
      </section>

      <RecentDocuments documents={documents} />
    </div>
  );
}
