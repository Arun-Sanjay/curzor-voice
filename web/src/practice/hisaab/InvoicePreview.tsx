// The saved invoice as a printable GST tax invoice: seller and buyer with
// GSTINs, place of supply, items with HSN, the tax box (preview.tax-box) and
// the total in figures and words.

import { HISAAB_ITEMS, HISAAB_PARTIES } from "../../../../shared/hisaab";
import type { HisaabInvoice, HisaabState } from "../../../../shared/hisaab";
import type { HisaabActions } from "./controller";
import { percent } from "./fields";
import { formatAmount, formatDate, formatQty, formatRupees, rupeesInWords, stateWithCode } from "./format";
import { billedLines, roundOff, taxSlabs } from "./invoice";
import { CheckCircleIcon, LedgerMark, PlusIcon, PrinterIcon } from "./icons";

function TaxBox({ invoice }: { invoice: HisaabInvoice }) {
  const slabs = taxSlabs(invoice).filter((slab) => slab.taxable > 0);
  const off = roundOff(invoice);
  const rows: { label: string; value: number }[] = [];
  if (invoice.taxType === "intra") {
    for (const slab of slabs) rows.push({ label: `CGST @ ${percent(slab.gstRate / 2)}`, value: slab.cgst });
    for (const slab of slabs) rows.push({ label: `SGST @ ${percent(slab.gstRate / 2)}`, value: slab.sgst });
  } else if (invoice.taxType === "inter") {
    for (const slab of slabs) rows.push({ label: `IGST @ ${percent(slab.gstRate)}`, value: slab.igst });
  }
  return (
    <div className="hs-tax-box" data-curzor-id="preview.tax-box">
      <div className="hs-tax-box-row">
        <span>Taxable Value</span>
        <span className="hs-amount">{formatAmount(invoice.taxable)}</span>
      </div>
      {rows.map((row) => (
        <div className={`hs-tax-box-row is-tax ${invoice.taxType === "inter" ? "is-indigo" : "is-teal"}`} key={row.label}>
          <span>{row.label}</span>
          <span className="hs-amount">{formatAmount(row.value)}</span>
        </div>
      ))}
      {off !== 0 ? (
        <div className="hs-tax-box-row is-muted">
          <span>Round Off</span>
          <span className="hs-amount">
            {off > 0 ? "+" : ""}
            {formatAmount(off)}
          </span>
        </div>
      ) : null}
      <div className="hs-tax-box-total">
        <span>Total</span>
        <span className="hs-amount">{formatRupees(invoice.total)}</span>
      </div>
    </div>
  );
}

type InvoicePreviewProps = { state: HisaabState; actions: HisaabActions; savedAt: Date };

export function InvoicePreview({ state, actions, savedAt }: InvoicePreviewProps) {
  const { invoice, business } = state;
  const buyer = HISAAB_PARTIES.find((party) => party.id === invoice.partyId);
  const lines = billedLines(invoice);

  return (
    <div className="hs-preview">
      <div className="hs-preview-bar">
        <span className="hs-preview-ok">
          <CheckCircleIcon size={22} />
        </span>
        <div className="hs-preview-msg">
          <strong>Invoice {invoice.number} saved</strong>
          <span>
            {invoice.partyName} · {formatRupees(invoice.total)}
          </span>
        </div>
        {invoice.printed ? (
          <span className="hs-status is-printed">
            <PrinterIcon size={14} />
            Printed
          </span>
        ) : null}
        <div className="hs-spacer" />
        <button type="button" className="hs-btn hs-btn-secondary" data-curzor-id="preview.print" onClick={actions.print}>
          <PrinterIcon size={18} />
          Print
        </button>
        <button type="button" className="hs-btn hs-btn-primary" data-curzor-id="preview.new" onClick={actions.newInvoice}>
          <PlusIcon size={18} />
          New Invoice
        </button>
      </div>

      <div className="hs-preview-scroll">
        <article className="hs-paper" aria-label={`Tax invoice ${invoice.number}`}>
          <header className="hs-paper-head">
            <div className="hs-paper-seller">
              <LedgerMark size={34} />
              <div>
                <div className="hs-paper-seller-name">{business.name}</div>
                <div>{business.state}, India</div>
                <div>
                  GSTIN: <b className="hs-mono">{business.gstin}</b>
                </div>
              </div>
            </div>
            <div className="hs-paper-title">
              <div className="hs-paper-kind">Tax Invoice</div>
              <div className="hs-paper-copy">Original for Recipient</div>
            </div>
          </header>

          <section className="hs-paper-parties">
            <div className="hs-paper-block">
              <div className="hs-paper-label">Bill To</div>
              <div className="hs-paper-buyer">{invoice.partyName}</div>
              <div>
                GSTIN: <b className="hs-mono">{buyer?.gstin ?? "Unregistered"}</b>
              </div>
              <div>State: {stateWithCode(invoice.partyState)}</div>
              {buyer?.phone ? <div>Phone: {buyer.phone}</div> : null}
            </div>
            <dl className="hs-paper-block hs-paper-meta">
              <div>
                <dt>Invoice No.</dt>
                <dd className="hs-mono">{invoice.number}</dd>
              </div>
              <div>
                <dt>Invoice Date</dt>
                <dd>{formatDate(savedAt)}</dd>
              </div>
              <div>
                <dt>Place of Supply</dt>
                <dd>{stateWithCode(invoice.placeOfSupply)}</dd>
              </div>
              <div>
                <dt>Supply Type</dt>
                <dd>{invoice.taxType === "inter" ? "Inter-state (IGST)" : "Intra-state (CGST + SGST)"}</dd>
              </div>
              <div>
                <dt>Reverse Charge</dt>
                <dd>No</dd>
              </div>
            </dl>
          </section>

          <table className="hs-paper-table">
            <thead>
              <tr>
                <th className="is-center">#</th>
                <th>Item</th>
                <th>HSN</th>
                <th className="is-num">Qty</th>
                <th className="is-num">Rate (₹)</th>
                <th className="is-center">GST</th>
                <th className="is-num">Taxable Value (₹)</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => {
                const unit = HISAAB_ITEMS.find((item) => item.id === line.itemId)?.unit;
                return (
                  <tr key={`${line.itemId}-${index}`}>
                    <td className="is-center">{index + 1}</td>
                    <td className="hs-paper-item">{line.itemName}</td>
                    <td className="hs-mono">{line.hsn}</td>
                    <td className="is-num">
                      {formatQty(line.qty)} {unit ? <span className="hs-paper-unit">{unit}</span> : null}
                    </td>
                    <td className="is-num">{formatAmount(line.rate)}</td>
                    <td className="is-center">{percent(line.gstRate)}</td>
                    <td className="is-num">{formatAmount(line.taxable)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <section className="hs-paper-bottom">
            <div className="hs-paper-words">
              <div className="hs-paper-label">Total in words</div>
              <div className="hs-paper-words-text">{rupeesInWords(invoice.total)}</div>
              <div className="hs-paper-label">Note</div>
              <div>Goods once sold are subject to the terms of sale. Thank you for your business.</div>
            </div>
            <TaxBox invoice={invoice} />
          </section>

          <footer className="hs-paper-foot">
            <span>This is a computer-generated invoice.</span>
            <div className="hs-paper-sign">
              <span>For {business.name}</span>
              <span className="hs-paper-sign-line">Authorised Signatory</span>
            </div>
          </footer>
        </article>
      </div>
    </div>
  );
}
