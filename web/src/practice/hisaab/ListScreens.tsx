// Parties, Items and Reports: simple read-only lists from the fixed catalog
// and from what was saved this session.

import type { ReactNode } from "react";
import { HISAAB_ITEMS, HISAAB_PARTIES } from "../../../../shared/hisaab";
import type { HisaabSavedDocument } from "./controller";
import { percent } from "./fields";
import { formatAmount, formatRupees, stateWithCode } from "./format";
import { BoxIcon, ChartIcon, ReceiptIcon, UsersIcon } from "./icons";

function ListHead({ tone, icon, title, subtitle }: { tone: string; icon: ReactNode; title: string; subtitle: string }) {
  return (
    <div className={`hs-list-head tone-${tone}`}>
      <span className="hs-doc-icon">{icon}</span>
      <div>
        <h1 className="hs-h1">{title}</h1>
        <p className="hs-sub">{subtitle}</p>
      </div>
    </div>
  );
}

export function PartiesScreen() {
  return (
    <div className="hs-page hs-list-page">
      <ListHead tone="sky" icon={<UsersIcon size={22} />} title="Parties" subtitle="Customers and suppliers you bill or buy from" />
      <div className="hs-card hs-table-card">
        <table className="hs-table">
          <thead>
            <tr>
              <th>Party</th>
              <th>GSTIN</th>
              <th>State</th>
              <th>Phone</th>
              <th>GST Type</th>
            </tr>
          </thead>
          <tbody>
            {HISAAB_PARTIES.map((party) => (
              <tr key={party.id}>
                <td className="hs-strong">{party.name}</td>
                <td className="hs-mono">{party.gstin ?? "—"}</td>
                <td>{stateWithCode(party.state)}</td>
                <td>{party.phone || "—"}</td>
                <td>
                  <span className={party.gstin ? "hs-chip is-teal" : "hs-chip is-none"}>{party.gstin ? "Registered" : "Unregistered"}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ItemsScreen() {
  return (
    <div className="hs-page hs-list-page">
      <ListHead tone="amber" icon={<BoxIcon size={22} />} title="Items" subtitle="What you sell, with HSN codes and GST rates" />
      <div className="hs-card hs-table-card">
        <table className="hs-table">
          <thead>
            <tr>
              <th>Item</th>
              <th>HSN</th>
              <th>Unit</th>
              <th className="is-num">Sale Rate (₹)</th>
              <th className="is-center">GST</th>
              <th className="is-num">Price with GST (₹)</th>
            </tr>
          </thead>
          <tbody>
            {HISAAB_ITEMS.map((item) => (
              <tr key={item.id}>
                <td className="hs-strong">{item.name}</td>
                <td className="hs-mono">{item.hsn}</td>
                <td>{item.unit}</td>
                <td className="is-num hs-amount">{formatAmount(item.defaultRate)}</td>
                <td className="is-center">
                  <span className={item.gstRate >= 12 ? "hs-chip is-indigo" : "hs-chip is-teal"}>{percent(item.gstRate)}</span>
                </td>
                <td className="is-num hs-amount">{formatAmount(Math.round(item.defaultRate * (100 + item.gstRate)) / 100)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ReportsScreen({ documents }: { documents: readonly HisaabSavedDocument[] }) {
  const sales = documents.map((doc) => doc.invoice).filter((invoice) => invoice.kind === "sales");
  const purchases = documents.filter((doc) => doc.invoice.kind === "purchase").length;
  const total = (pick: (invoice: (typeof sales)[number]) => number) =>
    Math.round(sales.reduce((sum, invoice) => sum + pick(invoice), 0) * 100) / 100;
  const cards = [
    { label: "Taxable sales", value: total((invoice) => invoice.taxable), tone: "" },
    { label: "CGST", value: total((invoice) => invoice.cgst), tone: "is-teal" },
    { label: "SGST", value: total((invoice) => invoice.sgst), tone: "is-teal" },
    { label: "IGST", value: total((invoice) => invoice.igst), tone: "is-indigo" },
    { label: "Invoice value", value: total((invoice) => invoice.total), tone: "is-strong" },
  ];

  return (
    <div className="hs-page hs-list-page">
      <ListHead tone="violet" icon={<ChartIcon size={22} />} title="Reports" subtitle="Sales register and GST summary for this session" />
      <div className="hs-report-cards">
        {cards.map((card) => (
          <div className={`hs-report-card ${card.tone}`} key={card.label}>
            <span>{card.label}</span>
            <strong className="hs-amount">{formatRupees(card.value)}</strong>
          </div>
        ))}
      </div>
      <div className="hs-card hs-table-card">
        <div className="hs-card-head">
          <h2 className="hs-card-title">Sales Register</h2>
          <div className="hs-card-aside hs-muted">
            {sales.length} {sales.length === 1 ? "invoice" : "invoices"} · {purchases} purchase {purchases === 1 ? "bill" : "bills"}
          </div>
        </div>
        {sales.length === 0 ? (
          <div className="hs-empty">
            <ReceiptIcon size={28} />
            <strong>No invoices yet</strong>
            <span>Save a Sales Invoice and it shows up here.</span>
          </div>
        ) : (
          <table className="hs-table">
            <thead>
              <tr>
                <th>Invoice No.</th>
                <th>Party</th>
                <th>Place of Supply</th>
                <th className="is-num">Taxable (₹)</th>
                <th className="is-num">GST (₹)</th>
                <th className="is-num">Total (₹)</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {sales.map((invoice) => (
                <tr key={invoice.number}>
                  <td className="hs-mono hs-strong">{invoice.number}</td>
                  <td>{invoice.partyName}</td>
                  <td>{stateWithCode(invoice.placeOfSupply)}</td>
                  <td className="is-num hs-amount">{formatAmount(invoice.taxable)}</td>
                  <td className="is-num hs-amount">{formatAmount(invoice.cgst + invoice.sgst + invoice.igst)}</td>
                  <td className="is-num hs-amount hs-strong">{formatAmount(invoice.total)}</td>
                  <td>
                    <span className={invoice.printed ? "hs-status is-printed" : "hs-status is-saved"}>{invoice.printed ? "Printed" : "Saved"}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
