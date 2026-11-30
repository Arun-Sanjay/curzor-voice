// The Sales Invoice form: party and place of supply, the item lines, a
// summary with the GST split, the Tax Details explainer, and Save / Cancel in
// a footer that stays in view.

import { HISAAB_BUSINESS, HISAAB_ITEMS, HISAAB_PARTIES, HISAAB_STATES } from "../../../../shared/hisaab";
import type { HisaabInvoice, HisaabLine, HisaabState } from "../../../../shared/hisaab";
import { HISAAB_MAX_LINES, type HisaabActions } from "./controller";
import { CardHead, Field, FormHeader, GstChip, NumberInput, Select, TaxTypeBadge, percent, type SelectOption } from "./fields";
import { formatAmount, formatDate, formatRupees, stateWithCode } from "./format";
import { findInvoiceProblem, roundOff, singleGstRate, taxSlabs } from "./invoice";
import { AlertIcon, CheckIcon, ChevronDownIcon, InfoIcon, PlusIcon, ReceiptIcon, TrashIcon } from "./icons";

const PARTY_OPTIONS: SelectOption[] = HISAAB_PARTIES.map((party) => ({ value: party.id, label: party.name }));
const STATE_OPTIONS: SelectOption[] = HISAAB_STATES.map((state) => ({ value: state, label: stateWithCode(state) }));
const ITEM_OPTIONS: SelectOption[] = HISAAB_ITEMS.map((item) => ({ value: item.id, label: item.name }));

function PartyStrip({ invoice }: { invoice: HisaabInvoice }) {
  const party = HISAAB_PARTIES.find((candidate) => candidate.id === invoice.partyId);
  return (
    <div className="hs-party-strip">
      {party ? (
        <span className="hs-party-facts">
          <span>
            GSTIN <b className="hs-mono">{party.gstin ?? "Unregistered"}</b>
          </span>
          <span>
            State <b>{party.state}</b>
          </span>
          {party.phone ? (
            <span>
              Phone <b>{party.phone}</b>
            </span>
          ) : null}
        </span>
      ) : (
        <span className="hs-muted">Choose the customer you are billing.</span>
      )}
      <TaxTypeBadge taxType={invoice.taxType} />
    </div>
  );
}

type LineRowProps = { line: HisaabLine; index: number; actions: HisaabActions; problemField: string | null };

function LineRow({ line, index, actions, problemField }: LineRowProps) {
  const item = HISAAB_ITEMS.find((candidate) => candidate.id === line.itemId);
  const id = (field: string) => `inv.line-${index}.${field}`;
  return (
    <tr className={line.itemId ? "is-filled" : undefined}>
      <td className="hs-line-no">{index + 1}</td>
      <td>
        <Select
          targetId={id("item")}
          label={`Item, line ${index + 1}`}
          value={line.itemId}
          placeholder="Select item"
          options={ITEM_OPTIONS}
          onValue={(value) => actions.chooseItem(index, value)}
          invalid={problemField === id("item")}
        />
      </td>
      <td className="hs-cell-hsn hs-mono">{line.hsn ?? "—"}</td>
      <td>
        <NumberInput
          targetId={id("qty")}
          label={`Qty, line ${index + 1}`}
          value={line.qty}
          decimals={3}
          suffix={item?.unit ?? null}
          onText={(text) => actions.setQty(index, text)}
          invalid={problemField === id("qty")}
        />
      </td>
      <td>
        <NumberInput
          targetId={id("rate")}
          label={`Rate, line ${index + 1}`}
          value={line.rate}
          decimals={2}
          prefix="₹"
          disabled={!line.itemId}
          onText={(text) => actions.setRate(index, text)}
          invalid={problemField === id("rate")}
        />
      </td>
      <td className="hs-cell-gst">
        <GstChip rate={line.gstRate} />
      </td>
      <td className="hs-cell-amount">
        {line.taxable > 0 ? <LiveAmount text={formatAmount(line.taxable)} live /> : <span className="hs-faint">0.00</span>}
      </td>
      <td className="hs-cell-remove">
        <button
          type="button"
          className="hs-icon-btn"
          data-curzor-id={id("remove")}
          aria-label={`Remove line ${index + 1}`}
          title="Remove line"
          onClick={() => actions.removeLine(index)}
        >
          <TrashIcon size={18} />
        </button>
      </td>
    </tr>
  );
}

/** An amount that flashes briefly when it changes, so the eye catches the GST being worked out. */
function LiveAmount({ text, live, strong }: { text: string; live: boolean; strong?: boolean }) {
  const className = `hs-amount${live ? " hs-flash" : ""}`;
  return strong ? (
    <strong className={className} key={text}>
      {text}
    </strong>
  ) : (
    <span className={className} key={text}>
      {text}
    </span>
  );
}

function SummaryRow({ label, value, tone, live }: { label: string; value: string; tone?: "muted" | "teal" | "indigo"; live?: boolean }) {
  return (
    <div className={tone ? `hs-sum-row is-${tone}` : "hs-sum-row"}>
      <span>{label}</span>
      <LiveAmount text={value} live={live ?? false} />
    </div>
  );
}

export function SummaryRows({ invoice }: { invoice: HisaabInvoice }) {
  const rate = singleGstRate(invoice);
  const off = roundOff(invoice);
  const hasTax = invoice.taxType !== null;
  return (
    <div className="hs-sum">
      <SummaryRow label="Taxable value" value={formatRupees(invoice.taxable)} live={invoice.taxable > 0} />
      {invoice.taxType === "inter" ? (
        <SummaryRow label={rate ? `IGST @ ${percent(rate)}` : "IGST"} value={formatRupees(invoice.igst)} tone="indigo" live={invoice.igst > 0} />
      ) : (
        <>
          <SummaryRow
            label={rate ? `CGST @ ${percent(rate / 2)}` : "CGST"}
            value={hasTax ? formatRupees(invoice.cgst) : "—"}
            tone="teal"
            live={invoice.cgst > 0}
          />
          <SummaryRow
            label={rate ? `SGST @ ${percent(rate / 2)}` : "SGST"}
            value={hasTax ? formatRupees(invoice.sgst) : "—"}
            tone="teal"
            live={invoice.sgst > 0}
          />
        </>
      )}
      {!hasTax ? <p className="hs-sum-note">GST is added when you choose the party.</p> : null}
      {off !== 0 ? <SummaryRow label="Round off" value={`${off > 0 ? "+" : ""}${formatAmount(off)}`} tone="muted" /> : null}
      <div className="hs-sum-total">
        <span>Total</span>
        <LiveAmount text={formatRupees(invoice.total)} live={invoice.total > 0} strong />
      </div>
    </div>
  );
}

/** The plain-English explainer under the totals, with this invoice's own numbers. */
function TaxDetailsPanel({ invoice }: { invoice: HisaabInvoice }) {
  const slabs = taxSlabs(invoice).filter((slab) => slab.taxable > 0);
  if (!invoice.taxType) {
    return (
      <div className="hs-tax-panel" role="region" aria-label="Tax details">
        <p>
          Choose the party first. Same state as your shop ({HISAAB_BUSINESS.state}): GST is split into <b>CGST + SGST</b>. Another
          state: it is one tax, <b>IGST</b>.
        </p>
      </div>
    );
  }
  if (slabs.length === 0) {
    return (
      <div className="hs-tax-panel" role="region" aria-label="Tax details">
        <p>Choose an item and type the Qty. The GST on it is worked out here.</p>
      </div>
    );
  }
  const intra = invoice.taxType === "intra";
  return (
    <div className="hs-tax-panel" role="region" aria-label="Tax details">
      <p>
        {intra ? "Same state" : "Other state"} (<b>{invoice.placeOfSupply}</b>
        {intra ? "" : `, your shop is in ${HISAAB_BUSINESS.state}`}),{" "}
        {intra ? "so GST is split into two equal halves:" : "so the full GST is one tax, IGST:"}
      </p>
      {slabs.map((slab) => (
        <div className="hs-split" key={slab.gstRate}>
          <div className="hs-split-calc">
            GST {percent(slab.gstRate)} on {formatRupees(slab.taxable)} = <b>{formatRupees(slab.cgst + slab.sgst + slab.igst)}</b>
          </div>
          {intra ? (
            <div className="hs-split-boxes">
              <div className="hs-split-box is-teal">
                <span className="hs-split-name">CGST {percent(slab.gstRate / 2)}</span>
                <strong>{formatRupees(slab.cgst)}</strong>
                <small>Central Govt</small>
              </div>
              <span className="hs-split-plus">+</span>
              <div className="hs-split-box is-teal">
                <span className="hs-split-name">SGST {percent(slab.gstRate / 2)}</span>
                <strong>{formatRupees(slab.sgst)}</strong>
                <small>{invoice.placeOfSupply} Govt</small>
              </div>
            </div>
          ) : (
            <div className="hs-split-boxes">
              <div className="hs-split-box is-indigo">
                <span className="hs-split-name">IGST {percent(slab.gstRate)}</span>
                <strong>{formatRupees(slab.igst)}</strong>
                <small>Central Govt, shared with {invoice.placeOfSupply}</small>
              </div>
            </div>
          )}
        </div>
      ))}
      {slabs.length > 1 ? (
        <div className="hs-tax-panel-foot">
          <span>Total GST</span>
          <b>{formatRupees(invoice.cgst + invoice.sgst + invoice.igst)}</b>
        </div>
      ) : null}
    </div>
  );
}

type SalesInvoiceFormProps = { state: HisaabState; actions: HisaabActions; today: Date };

export function SalesInvoiceForm({ state, actions, today }: SalesInvoiceFormProps) {
  const { invoice } = state;
  // Mark the field the shown error is about, so the learner sees where to look.
  const problemField = state.formError ? (findInvoiceProblem(invoice)?.field ?? null) : null;
  const filled = invoice.lines.filter((line) => line.itemId).length;

  return (
    <div className="hs-form">
      <FormHeader
        tone="teal"
        icon={<ReceiptIcon size={22} />}
        title="Sales Invoice"
        subtitle="Bill a customer for goods you sell"
        numberLabel="Invoice No."
        number={invoice.number}
        dateText={formatDate(today)}
        status={invoice.saved ? "Saved" : "Draft"}
      />

      <div className="hs-form-body">
        <div className="hs-form-grid">
          <div className="hs-form-main">
            <section className="hs-card">
              <CardHead title="Bill To" />
              <div className="hs-card-body">
                <div className="hs-fields">
                  <Field label="Party">
                    <Select
                      targetId="inv.party"
                      label="Party"
                      value={invoice.partyId}
                      placeholder="Select party"
                      options={PARTY_OPTIONS}
                      onValue={actions.chooseParty}
                      invalid={problemField === "inv.party"}
                    />
                  </Field>
                  <Field label="Place of Supply">
                    <Select
                      targetId="inv.place-of-supply"
                      label="Place of Supply"
                      value={invoice.placeOfSupply}
                      placeholder="Select state"
                      options={STATE_OPTIONS}
                      onValue={actions.setPlaceOfSupply}
                      invalid={problemField === "inv.place-of-supply"}
                    />
                  </Field>
                </div>
                <PartyStrip invoice={invoice} />
              </div>
            </section>

            <section className="hs-card hs-lines-card">
              <CardHead title="Items" aside={<span className="hs-muted">{filled === 1 ? "1 item" : `${filled} items`}</span>} />
              <div className="hs-lines-scroll">
                <table className="hs-lines">
                  <colgroup>
                    <col className="hs-col-no" />
                    <col className="hs-col-item" />
                    <col className="hs-col-hsn" />
                    <col className="hs-col-qty" />
                    <col className="hs-col-rate" />
                    <col className="hs-col-gst" />
                    <col className="hs-col-amount" />
                    <col className="hs-col-remove" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Item</th>
                      <th>HSN</th>
                      <th className="is-num">Qty</th>
                      <th className="is-num">Rate</th>
                      <th className="is-center">GST</th>
                      <th className="is-num">Amount (₹)</th>
                      <th>
                        <span className="hs-sr-only">Remove</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.lines.map((line, index) => (
                      <LineRow key={index} line={line} index={index} actions={actions} problemField={problemField} />
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="hs-lines-foot">
                <button
                  type="button"
                  className="hs-btn hs-btn-dashed"
                  data-curzor-id="inv.add-line"
                  disabled={invoice.lines.length >= HISAAB_MAX_LINES}
                  onClick={actions.addLine}
                >
                  <PlusIcon size={18} />
                  Add Item
                </button>
                <span className="hs-lines-total">
                  Taxable value <b className="hs-amount">{formatRupees(invoice.taxable)}</b>
                </span>
              </div>
            </section>
          </div>

          <aside className="hs-card hs-summary">
            <CardHead title="Summary" />
            <div className="hs-card-body">
              <SummaryRows invoice={invoice} />
              <button
                type="button"
                className={invoice.taxDetailsOpen ? "hs-tax-btn is-open" : "hs-tax-btn"}
                data-curzor-id="inv.tax-summary"
                aria-expanded={invoice.taxDetailsOpen}
                onClick={actions.toggleTaxDetails}
              >
                <InfoIcon size={18} />
                <span>Tax Details</span>
                <ChevronDownIcon size={18} className="hs-chevron" />
              </button>
              {invoice.taxDetailsOpen ? <TaxDetailsPanel invoice={invoice} /> : null}
            </div>
          </aside>
        </div>
      </div>

      <footer className="hs-form-foot">
        {state.formError ? (
          <div className="hs-form-error" role="alert">
            <AlertIcon size={18} />
            <span>{state.formError}</span>
          </div>
        ) : null}
        <div className="hs-foot-total">
          <span>Total</span>
          <strong className="hs-amount">{formatRupees(invoice.total)}</strong>
        </div>
        <button type="button" className="hs-btn hs-btn-secondary" data-curzor-id="inv.cancel" onClick={actions.cancel}>
          Cancel
        </button>
        <button type="button" className="hs-btn hs-btn-primary" data-curzor-id="inv.save" onClick={actions.saveInvoice}>
          <CheckIcon size={18} />
          Save Invoice
        </button>
      </footer>
    </div>
  );
}
