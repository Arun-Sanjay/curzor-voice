// Pure invoice logic for Hisaab, shared by the controller (state) and the
// screens (the Tax Details panel and the printed invoice show the same numbers
// the totals use). Money is worked in whole paise so every rounding is exact.

import { HISAAB_BUSINESS } from "../../../../shared/hisaab";
import type { HisaabInvoice, HisaabLine, HisaabTaxType } from "../../../../shared/hisaab";

export type HisaabDocumentKind = "sales" | "purchase";

export function emptyLine(): HisaabLine {
  return { itemId: null, itemName: null, hsn: null, qty: 0, rate: 0, gstRate: 0, taxable: 0 };
}

/** A fresh form (or, with kind null, "no form open"): one empty line and zeros. */
export function blankInvoice(kind: HisaabInvoice["kind"], number: string): HisaabInvoice {
  return {
    kind,
    number,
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
  };
}

/** "INV-0001" for the first sales invoice of the session, "INV-0002" after one is saved; "PUR-…" for bills. */
export function nextDocumentNumber(kind: HisaabDocumentKind, savedNumbers: readonly string[]): string {
  const prefix = kind === "sales" ? "INV-" : "PUR-";
  const count = savedNumbers.filter((number) => number.startsWith(prefix)).length;
  return `${prefix}${String(count + 1).padStart(4, "0")}`;
}

/** Same state as the shop: CGST + SGST. Another state: IGST. Unknown: null. */
export function taxTypeFor(placeOfSupply: string | null): HisaabTaxType | null {
  if (!placeOfSupply) return null;
  return placeOfSupply === HISAAB_BUSINESS.state ? "intra" : "inter";
}

const toPaise = (rupees: number): number => Math.round(rupees * 100);

type TaxPaise = { cgst: number; sgst: number; igst: number };

/** Tax on one line, rounded to the paisa per line so every breakdown adds up to the totals. */
function lineTaxPaise(taxablePaise: number, gstRate: number, taxType: HisaabTaxType | null): TaxPaise {
  if (!taxType || gstRate <= 0 || taxablePaise <= 0) return { cgst: 0, sgst: 0, igst: 0 };
  if (taxType === "intra") {
    const half = Math.round((taxablePaise * gstRate) / 200);
    return { cgst: half, sgst: half, igst: 0 };
  }
  return { cgst: 0, sgst: 0, igst: Math.round((taxablePaise * gstRate) / 100) };
}

/** Recomputes every derived field: line taxable values, CGST/SGST/IGST, total and lineCount. */
export function withTotals(invoice: HisaabInvoice): HisaabInvoice {
  let taxable = 0;
  const tax: TaxPaise = { cgst: 0, sgst: 0, igst: 0 };
  const lines = invoice.lines.map((line) => {
    const taxablePaise = toPaise(line.qty * line.rate);
    const lineTax = lineTaxPaise(taxablePaise, line.gstRate, invoice.taxType);
    taxable += taxablePaise;
    tax.cgst += lineTax.cgst;
    tax.sgst += lineTax.sgst;
    tax.igst += lineTax.igst;
    const lineTaxable = taxablePaise / 100;
    return line.taxable === lineTaxable ? line : { ...line, taxable: lineTaxable };
  });
  const grossPaise = taxable + tax.cgst + tax.sgst + tax.igst;
  return {
    ...invoice,
    lines,
    lineCount: lines.length,
    taxable: taxable / 100,
    cgst: tax.cgst / 100,
    sgst: tax.sgst / 100,
    igst: tax.igst / 100,
    // Rounded to the rupee, half up (a GST invoice shows the difference as "Round off").
    total: Math.round(grossPaise / 100),
  };
}

/** total minus (taxable + taxes), e.g. +0.24 or -0.38; 0 when nothing was rounded. */
export function roundOff(invoice: HisaabInvoice): number {
  const grossPaise = toPaise(invoice.taxable) + toPaise(invoice.cgst) + toPaise(invoice.sgst) + toPaise(invoice.igst);
  return (toPaise(invoice.total) - grossPaise) / 100;
}

export type TaxSlab = { gstRate: number; taxable: number; cgst: number; sgst: number; igst: number };

/** The tax grouped by GST rate (5%, 18%), for the Tax Details panel and the printed invoice. */
export function taxSlabs(invoice: HisaabInvoice): TaxSlab[] {
  const byRate = new Map<number, { taxable: number } & TaxPaise>();
  for (const line of invoice.lines) {
    if (!line.itemId || line.gstRate <= 0) continue;
    const taxablePaise = toPaise(line.taxable);
    const lineTax = lineTaxPaise(taxablePaise, line.gstRate, invoice.taxType);
    const slab = byRate.get(line.gstRate) ?? { taxable: 0, cgst: 0, sgst: 0, igst: 0 };
    slab.taxable += taxablePaise;
    slab.cgst += lineTax.cgst;
    slab.sgst += lineTax.sgst;
    slab.igst += lineTax.igst;
    byRate.set(line.gstRate, slab);
  }
  return [...byRate.entries()]
    .sort(([a], [b]) => a - b)
    .map(([gstRate, slab]) => ({
      gstRate,
      taxable: slab.taxable / 100,
      cgst: slab.cgst / 100,
      sgst: slab.sgst / 100,
      igst: slab.igst / 100,
    }));
}

/** The single GST rate used on the invoice, or null when there are none or several. */
export function singleGstRate(invoice: HisaabInvoice): number | null {
  const rates = new Set(invoice.lines.filter((line) => line.itemId && line.gstRate > 0).map((line) => line.gstRate));
  return rates.size === 1 ? [...rates][0] : null;
}

/** Lines that are actually billed (an item and a quantity): what the printed invoice lists. */
export function billedLines(invoice: HisaabInvoice): HisaabLine[] {
  return invoice.lines.filter((line) => line.itemId && line.qty > 0);
}

export type InvoiceProblem = {
  /** Short English message shown on the form (the state's formError). */
  message: string;
  /** The element to fix (a HISAAB_TARGETS or line id), so the form can mark it. */
  field: string;
};

/** The first thing stopping this form from being saved, or null when it can be saved. */
export function findInvoiceProblem(invoice: HisaabInvoice): InvoiceProblem | null {
  if (invoice.kind === "purchase") {
    return invoice.partyId ? null : { message: "Choose a supplier first", field: "pur.supplier" };
  }
  if (!invoice.partyId) return { message: "Choose a party first", field: "inv.party" };
  if (!invoice.placeOfSupply) return { message: "Choose the Place of Supply", field: "inv.place-of-supply" };
  const firstWithItem = invoice.lines.findIndex((line) => line.itemId);
  if (firstWithItem < 0) return { message: "Choose an item", field: "inv.line-0.item" };
  const firstBilled = invoice.lines.findIndex((line) => line.itemId && line.qty > 0);
  if (firstBilled < 0) {
    const name = invoice.lines[firstWithItem].itemName ?? "the item";
    return { message: `Enter the Qty for ${name}`, field: `inv.line-${firstWithItem}.qty` };
  }
  const anyPriced = invoice.lines.some((line) => line.itemId && line.qty > 0 && line.rate > 0);
  if (!anyPriced) return { message: "Enter the Rate", field: `inv.line-${firstBilled}.rate` };
  return null;
}
