// Hisaab: Curzor's own practice billing app (generic GST billing software,
// not a copy of any product). This file is the contract between the app
// (web/src/practice/hisaab), the step engine and the skill packs:
//   - HisaabState is the app's whole state as plain JSON. Pack steps check it
//     with StateCondition paths such as "invoice.lines.0.qty".
//   - HISAAB_TARGETS lists every element Curzor can point at. Each one is
//     rendered with data-curzor-id="<id>" and reports clicks and changes.
//   - The catalog (business, parties, items) is fixed so packs can name ids.

export type HisaabScreen = "dashboard" | "sales-invoice" | "purchase-bill" | "invoice-preview" | "parties" | "items" | "reports";

export type HisaabTaxType = "intra" | "inter";

export type HisaabLine = {
  itemId: string | null;
  itemName: string | null;
  hsn: string | null;
  qty: number;
  rate: number;
  /** Percent, e.g. 5 or 18. 0 until an item is chosen. */
  gstRate: number;
  /** qty × rate, rounded to paise. */
  taxable: number;
};

export type HisaabInvoice = {
  /** Which form is open: a sales invoice or a purchase bill. */
  kind: "sales" | "purchase" | null;
  /** "INV-0001" for sales, "PUR-0001" for purchase. */
  number: string;
  partyId: string | null;
  partyName: string | null;
  partyState: string | null;
  /** Defaults to the party's state when a party is chosen; editable. */
  placeOfSupply: string | null;
  /** intra = same state as the business (CGST + SGST); inter = other state (IGST). Null until the place of supply is known. */
  taxType: HisaabTaxType | null;
  /** The form starts with one empty line. */
  lines: HisaabLine[];
  lineCount: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  /** taxable + taxes, rounded to the rupee. */
  total: number;
  /** The tax details panel under the totals is open. */
  taxDetailsOpen: boolean;
  saved: boolean;
  printed: boolean;
};

export type HisaabState = {
  screen: HisaabScreen;
  business: { name: string; state: string; gstin: string };
  invoice: HisaabInvoice;
  /** Invoices saved this session (numbers only). */
  savedInvoices: string[];
  /** The last element clicked (a HISAAB_TARGETS id), or null. */
  lastClicked: string | null;
  /** A validation message shown on the form (e.g. "Choose a party first"), or null. */
  formError: string | null;
};

export const HISAAB_BUSINESS = { name: "Ananya Stores", state: "Karnataka", gstin: "29ABCDE1234F1Z5" } as const;

export const HISAAB_STATES = ["Karnataka", "Maharashtra", "Tamil Nadu", "Kerala", "Telangana", "Delhi"] as const;

export type HisaabParty = { id: string; name: string; state: string; gstin: string | null; phone: string };

export const HISAAB_PARTIES: HisaabParty[] = [
  { id: "p-lakshmi", name: "Sri Lakshmi Traders", state: "Karnataka", gstin: "29AAKFS4321L1Z8", phone: "98450 12345" },
  { id: "p-mehta", name: "Mehta Textiles", state: "Maharashtra", gstin: "27AAGFM7788K1Z2", phone: "98200 67890" },
  { id: "p-cash", name: "Cash Customer", state: "Karnataka", gstin: null, phone: "" },
];

export type HisaabItem = { id: string; name: string; hsn: string; gstRate: number; defaultRate: number; unit: string };

// GST 2.0 (from 22 Sep 2025) has two main slabs, 5% and 18%.
export const HISAAB_ITEMS: HisaabItem[] = [
  { id: "i-rice", name: "Rice 25 kg bag", hsn: "1006", gstRate: 5, defaultRate: 1250, unit: "bag" },
  { id: "i-oil", name: "Sunflower oil 1 L", hsn: "1512", gstRate: 5, defaultRate: 145, unit: "bottle" },
  { id: "i-fan", name: "Ceiling fan", hsn: "8414", gstRate: 18, defaultRate: 2400, unit: "piece" },
  { id: "i-bucket", name: "Plastic bucket 20 L", hsn: "3924", gstRate: 18, defaultRate: 180, unit: "piece" },
];

/**
 * Every element Curzor can point at, with the English label shown on screen
 * (the tutor says these words as they are). Line elements exist for every
 * line index: "inv.line-0.item", "inv.line-1.item", …; the list names line 0.
 */
export const HISAAB_TARGETS: { id: string; label: string; screen: HisaabScreen | "any" }[] = [
  { id: "nav.home", label: "Home", screen: "any" },
  { id: "dash.sales-invoice", label: "Sales Invoice", screen: "dashboard" },
  { id: "dash.purchase-bill", label: "Purchase Bill", screen: "dashboard" },
  { id: "dash.parties", label: "Parties", screen: "dashboard" },
  { id: "dash.items", label: "Items", screen: "dashboard" },
  { id: "dash.reports", label: "Reports", screen: "dashboard" },
  { id: "inv.party", label: "Party", screen: "sales-invoice" },
  { id: "inv.place-of-supply", label: "Place of Supply", screen: "sales-invoice" },
  { id: "inv.line-0.item", label: "Item", screen: "sales-invoice" },
  { id: "inv.line-0.qty", label: "Qty", screen: "sales-invoice" },
  { id: "inv.line-0.rate", label: "Rate", screen: "sales-invoice" },
  { id: "inv.line-0.remove", label: "Remove line", screen: "sales-invoice" },
  { id: "inv.add-line", label: "Add Item", screen: "sales-invoice" },
  { id: "inv.tax-summary", label: "Tax Details", screen: "sales-invoice" },
  { id: "inv.save", label: "Save Invoice", screen: "sales-invoice" },
  { id: "inv.cancel", label: "Cancel", screen: "sales-invoice" },
  { id: "pur.supplier", label: "Supplier", screen: "purchase-bill" },
  { id: "pur.save", label: "Save Bill", screen: "purchase-bill" },
  { id: "pur.cancel", label: "Cancel", screen: "purchase-bill" },
  { id: "preview.tax-box", label: "Tax", screen: "invoice-preview" },
  { id: "preview.print", label: "Print", screen: "invoice-preview" },
  { id: "preview.new", label: "New Invoice", screen: "invoice-preview" },
];

export function hisaabTargetLabel(id: string): string {
  const exact = HISAAB_TARGETS.find((target) => target.id === id);
  if (exact) return exact.label;
  const lineMatch = /^inv\.line-(\d+)\.(item|qty|rate|remove)$/.exec(id);
  if (lineMatch) {
    const base = HISAAB_TARGETS.find((target) => target.id === `inv.line-0.${lineMatch[2]}`);
    return `${base?.label ?? lineMatch[2]} (line ${Number(lineMatch[1]) + 1})`;
  }
  return id;
}
