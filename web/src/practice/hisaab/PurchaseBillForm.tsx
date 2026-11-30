// The Purchase Bill form: deliberately simpler than the sales invoice. In a
// lesson it is usually the wrong turn ("Purchase instead of Sales"), so it
// says plainly what it is for.

import { HISAAB_PARTIES } from "../../../../shared/hisaab";
import type { HisaabState } from "../../../../shared/hisaab";
import type { HisaabActions } from "./controller";
import { CardHead, Field, FormHeader, Select, type SelectOption } from "./fields";
import { formatDate } from "./format";
import { findInvoiceProblem } from "./invoice";
import { AlertIcon, CartIcon, CheckIcon, InfoIcon, TruckIcon } from "./icons";

// Suppliers are registered businesses; the walk-in "Cash Customer" never sends a bill.
const SUPPLIER_OPTIONS: SelectOption[] = HISAAB_PARTIES.filter((party) => party.gstin).map((party) => ({
  value: party.id,
  label: party.name,
}));

type PurchaseBillFormProps = { state: HisaabState; actions: HisaabActions; today: Date };

export function PurchaseBillForm({ state, actions, today }: PurchaseBillFormProps) {
  const { invoice } = state;
  const supplier = HISAAB_PARTIES.find((party) => party.id === invoice.partyId);
  const problemField = state.formError ? (findInvoiceProblem(invoice)?.field ?? null) : null;

  return (
    <div className="hs-form is-purchase">
      <FormHeader
        tone="indigo"
        icon={<CartIcon size={22} />}
        title="Purchase Bill"
        subtitle="Record a bill from your supplier"
        numberLabel="Bill No."
        number={invoice.number}
        dateText={formatDate(today)}
        status={invoice.saved ? "Saved" : "Draft"}
      />

      <div className="hs-form-body">
        <div className="hs-form-narrow">
          <div className="hs-note is-indigo">
            <InfoIcon size={20} />
            <div>
              <strong>For bills you receive from suppliers.</strong>
              <span>To bill a customer for something you sell, make a Sales Invoice instead.</span>
            </div>
          </div>

          <section className="hs-card">
            <CardHead title="Bill From" />
            <div className="hs-card-body">
              <div className="hs-fields">
                <Field label="Supplier">
                  <Select
                    targetId="pur.supplier"
                    label="Supplier"
                    value={invoice.partyId}
                    placeholder="Select supplier"
                    options={SUPPLIER_OPTIONS}
                    onValue={actions.chooseSupplier}
                    invalid={problemField === "pur.supplier"}
                  />
                </Field>
                <Field label="Bill Date">
                  <div className="hs-static">{formatDate(today)}</div>
                </Field>
              </div>
              <div className="hs-party-strip">
                {supplier ? (
                  <span className="hs-party-facts">
                    <span>
                      GSTIN <b className="hs-mono">{supplier.gstin}</b>
                    </span>
                    <span>
                      State <b>{supplier.state}</b>
                    </span>
                    <span>
                      Phone <b>{supplier.phone}</b>
                    </span>
                  </span>
                ) : (
                  <span className="hs-muted">Choose who sent you this bill.</span>
                )}
              </div>
            </div>
          </section>

          <section className="hs-card hs-explain">
            <span className="hs-explain-icon">
              <TruckIcon size={22} />
            </span>
            <div>
              <strong>Purchase = what you buy</strong>
              <span>
                Stock coming into your shop. The GST you pay on it is <b>input tax</b>, which you can set off against the GST you
                collect on sales.
              </span>
            </div>
          </section>
        </div>
      </div>

      <footer className="hs-form-foot">
        {state.formError ? (
          <div className="hs-form-error" role="alert">
            <AlertIcon size={18} />
            <span>{state.formError}</span>
          </div>
        ) : null}
        <div className="hs-spacer" />
        <button type="button" className="hs-btn hs-btn-secondary" data-curzor-id="pur.cancel" onClick={actions.cancel}>
          Cancel
        </button>
        <button type="button" className="hs-btn hs-btn-indigo" data-curzor-id="pur.save" onClick={actions.savePurchaseBill}>
          <CheckIcon size={18} />
          Save Bill
        </button>
      </footer>
    </div>
  );
}
