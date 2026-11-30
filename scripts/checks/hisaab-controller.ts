// Checks the Hisaab controller in Node: GST maths, validation, numbering,
// one PracticeEvent per action with the right ids, visibleTargets and reset.
// Run: server/node_modules/.bin/tsx scripts/checks/hisaab-controller.ts

import assert from "node:assert/strict";
import type { PracticeEvent } from "../../web/src/contracts";
import type { HisaabState } from "../../shared/hisaab";
import { allConditionsHold } from "../../shared/pack";
import { createHisaabController, isHisaabAppController, type HisaabAppController } from "../../web/src/practice/hisaab/controller";
import { formatAmount, formatRupees, rupeesInWords, financialYear } from "../../web/src/practice/hisaab/format";
import { roundOff, taxSlabs } from "../../web/src/practice/hisaab/invoice";

let passed = 0;
function check(name: string, run: () => void): void {
  try {
    run();
    passed += 1;
    console.log(`  ok   ${name}`);
  } catch (error) {
    console.error(`  FAIL ${name}`);
    throw error;
  }
}

type Recorded = { state: HisaabState; event: PracticeEvent | null };

type Rig = {
  hisaab: HisaabAppController;
  /** Runs one action and asserts it emitted exactly one event, which it returns. */
  one: (action: () => void) => Recorded;
  /** Runs an action and asserts it emitted nothing. */
  none: (action: () => void) => void;
  /** Runs setup actions without checking their events. */
  quiet: (action: () => void) => void;
};

function rig(): Rig {
  const hisaab = createHisaabController();
  const events: Recorded[] = [];
  hisaab.subscribe((state, event) => events.push({ state, event }));
  const run = (action: () => void): Recorded[] => {
    const start = events.length;
    action();
    return events.slice(start);
  };
  return {
    hisaab,
    one(action) {
      const fresh = run(action);
      assert.equal(fresh.length, 1, `expected exactly one event, got ${fresh.length}: ${JSON.stringify(fresh.map((r) => r.event))}`);
      return fresh[0];
    },
    none(action) {
      const fresh = run(action);
      assert.equal(fresh.length, 0, `expected no event, got ${JSON.stringify(fresh.map((r) => r.event))}`);
    },
    quiet(action) {
      run(action);
    },
  };
}

console.log("hisaab controller");

check("initial state", () => {
  const { hisaab } = rig();
  const state = hisaab.getState();
  assert.equal(state.screen, "dashboard");
  assert.deepEqual(state.business, { name: "Ananya Stores", state: "Karnataka", gstin: "29ABCDE1234F1Z5" });
  assert.equal(state.invoice.kind, null);
  assert.equal(state.invoice.lines.length, 1);
  assert.equal(state.invoice.lineCount, 1);
  assert.deepEqual(state.invoice.lines[0], { itemId: null, itemName: null, hsn: null, qty: 0, rate: 0, gstRate: 0, taxable: 0 });
  for (const key of ["taxable", "cgst", "sgst", "igst", "total"] as const) assert.equal(state.invoice[key], 0);
  assert.equal(state.invoice.saved, false);
  assert.equal(state.invoice.printed, false);
  assert.equal(state.invoice.taxDetailsOpen, false);
  assert.deepEqual(state.savedInvoices, []);
  assert.equal(state.lastClicked, null);
  assert.equal(state.formError, null);
  // Plain JSON: packs read it with dot paths and the tutor gets it serialized.
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
  assert.ok(isHisaabAppController(hisaab));
  assert.equal(hisaab.getState(), hisaab.getState(), "same snapshot until something changes");
});

check("dashboard targets", () => {
  const { hisaab } = rig();
  assert.deepEqual(hisaab.visibleTargets(), [
    { id: "nav.home", label: "Home" },
    { id: "dash.sales-invoice", label: "Sales Invoice" },
    { id: "dash.purchase-bill", label: "Purchase Bill" },
    { id: "dash.parties", label: "Parties" },
    { id: "dash.items", label: "Items" },
    { id: "dash.reports", label: "Reports" },
  ]);
});

check("happy path: Sri Lakshmi Traders, Rice 25 kg bag x 10 at 1250 (intra)", () => {
  const { hisaab, one } = rig();
  const { actions } = hisaab;

  let r = one(() => actions.openScreen("sales-invoice"));
  assert.deepEqual(r.event, { kind: "click", targetId: "dash.sales-invoice", label: "Sales Invoice" });
  assert.equal(r.state.screen, "sales-invoice");
  assert.equal(r.state.invoice.kind, "sales");
  assert.equal(r.state.invoice.number, "INV-0001");
  assert.equal(r.state.lastClicked, "dash.sales-invoice");
  assert.equal(r.state, hisaab.getState(), "listeners get the current state");

  r = one(() => actions.chooseParty("p-lakshmi"));
  assert.deepEqual(r.event, { kind: "change", targetId: "inv.party", value: "p-lakshmi" });
  assert.equal(r.state.invoice.partyId, "p-lakshmi");
  assert.equal(r.state.invoice.partyName, "Sri Lakshmi Traders");
  assert.equal(r.state.invoice.partyState, "Karnataka");
  assert.equal(r.state.invoice.placeOfSupply, "Karnataka");
  assert.equal(r.state.invoice.taxType, "intra");
  assert.equal(r.state.lastClicked, "dash.sales-invoice", "a change is not a click");

  r = one(() => actions.chooseItem(0, "i-rice"));
  assert.deepEqual(r.event, { kind: "change", targetId: "inv.line-0.item", value: "i-rice" });
  assert.deepEqual(r.state.invoice.lines[0], {
    itemId: "i-rice",
    itemName: "Rice 25 kg bag",
    hsn: "1006",
    qty: 0,
    rate: 1250,
    gstRate: 5,
    taxable: 0,
  });

  // Typing "10" is two keystrokes, so two change events.
  r = one(() => actions.setQty(0, "1"));
  assert.deepEqual(r.event, { kind: "change", targetId: "inv.line-0.qty", value: "1" });
  assert.equal(r.state.invoice.taxable, 1250);
  r = one(() => actions.setQty(0, "10"));
  assert.deepEqual(r.event, { kind: "change", targetId: "inv.line-0.qty", value: "10" });
  const inv = r.state.invoice;
  assert.equal(inv.lines[0].qty, 10);
  assert.equal(inv.lines[0].taxable, 12500);
  assert.equal(inv.taxable, 12500);
  assert.equal(inv.cgst, 312.5);
  assert.equal(inv.sgst, 312.5);
  assert.equal(inv.igst, 0);
  assert.equal(inv.total, 13125);

  r = one(() => actions.toggleTaxDetails());
  assert.deepEqual(r.event, { kind: "click", targetId: "inv.tax-summary", label: "Tax Details" });
  assert.equal(r.state.invoice.taxDetailsOpen, true);
  assert.equal(r.state.lastClicked, "inv.tax-summary");

  // Conditions of the kind a pack writes hold on this state.
  assert.ok(
    allConditionsHold(hisaab.getState(), [
      { path: "screen", op: "eq", value: "sales-invoice" },
      { path: "invoice.kind", op: "eq", value: "sales" },
      { path: "invoice.partyId", op: "eq", value: "p-lakshmi" },
      { path: "invoice.lines.0.itemId", op: "eq", value: "i-rice" },
      { path: "invoice.lines.0.qty", op: "eq", value: 10 },
      { path: "invoice.lines.0.qty", op: "gt", value: 0 },
      { path: "invoice.taxType", op: "eq", value: "intra" },
      { path: "invoice.taxDetailsOpen", op: "eq", value: true },
      { path: "invoice.total", op: "eq", value: 13125 },
    ]),
  );

  r = one(() => actions.saveInvoice());
  assert.deepEqual(r.event, { kind: "click", targetId: "inv.save", label: "Save Invoice" });
  assert.equal(r.state.invoice.saved, true);
  assert.equal(r.state.screen, "invoice-preview");
  assert.deepEqual(r.state.savedInvoices, ["INV-0001"]);
  assert.equal(r.state.formError, null);
  assert.equal(r.state.lastClicked, "inv.save");
  assert.equal(hisaab.savedDocuments().length, 1);
  assert.equal(hisaab.savedDocuments()[0].invoice.total, 13125);
  assert.ok(allConditionsHold(hisaab.getState(), [{ path: "savedInvoices", op: "includes", value: "INV-0001" }]));
  assert.deepEqual(
    hisaab.visibleTargets().map((t) => t.id),
    ["nav.home", "preview.tax-box", "preview.print", "preview.new"],
  );

  r = one(() => actions.print());
  assert.deepEqual(r.event, { kind: "click", targetId: "preview.print", label: "Print" });
  assert.equal(r.state.invoice.printed, true);
  assert.equal(hisaab.savedDocuments()[0].invoice.printed, true);

  r = one(() => actions.newInvoice());
  assert.deepEqual(r.event, { kind: "click", targetId: "preview.new", label: "New Invoice" });
  assert.equal(r.state.screen, "sales-invoice");
  assert.equal(r.state.invoice.number, "INV-0002");
  assert.equal(r.state.invoice.saved, false);
  assert.equal(r.state.invoice.printed, false);
  assert.equal(r.state.invoice.partyId, null);
  assert.equal(r.state.invoice.lines.length, 1);
  assert.equal(r.state.invoice.total, 0);
  assert.deepEqual(r.state.savedInvoices, ["INV-0001"]);
});

check("Mehta Textiles (Maharashtra) is inter-state: IGST 625", () => {
  const { hisaab, one, quiet } = rig();
  const { actions } = hisaab;
  quiet(() => actions.openScreen("sales-invoice"));
  quiet(() => actions.chooseItem(0, "i-rice"));
  quiet(() => actions.setQty(0, 10));
  // No party yet: no tax type, so no GST is added.
  assert.equal(hisaab.getState().invoice.taxType, null);
  assert.equal(hisaab.getState().invoice.total, 12500);

  let r = one(() => actions.chooseParty("p-mehta"));
  assert.equal(r.state.invoice.partyState, "Maharashtra");
  assert.equal(r.state.invoice.placeOfSupply, "Maharashtra");
  assert.equal(r.state.invoice.taxType, "inter");
  assert.equal(r.state.invoice.igst, 625);
  assert.equal(r.state.invoice.cgst, 0);
  assert.equal(r.state.invoice.sgst, 0);
  assert.equal(r.state.invoice.total, 13125);

  // Place of supply is editable and flips the split.
  r = one(() => actions.setPlaceOfSupply("Karnataka"));
  assert.deepEqual(r.event, { kind: "change", targetId: "inv.place-of-supply", value: "Karnataka" });
  assert.equal(r.state.invoice.taxType, "intra");
  assert.equal(r.state.invoice.cgst, 312.5);
  assert.equal(r.state.invoice.igst, 0);
  r = one(() => actions.setPlaceOfSupply("Delhi"));
  assert.equal(r.state.invoice.taxType, "inter");
  assert.equal(r.state.invoice.igst, 625);
  const before = hisaab.getState();
  actions.setPlaceOfSupply("Atlantis");
  assert.equal(hisaab.getState(), before, "an unknown state is ignored");
});

check("18% slab, mixed lines, rounding to paise and the rupee", () => {
  const { hisaab, quiet } = rig();
  const { actions } = hisaab;
  quiet(() => actions.openScreen("sales-invoice"));
  quiet(() => actions.chooseParty("p-lakshmi"));
  quiet(() => actions.chooseItem(0, "i-oil"));
  quiet(() => actions.setQty(0, "7"));
  // 7 x 145 = 1015; CGST = SGST = 2.5% = 25.375 -> 25.38 each.
  let inv = hisaab.getState().invoice;
  assert.equal(inv.taxable, 1015);
  assert.equal(inv.cgst, 25.38);
  assert.equal(inv.sgst, 25.38);
  assert.equal(inv.total, 1066); // 1065.76 rounds up
  assert.equal(roundOff(inv), 0.24);

  quiet(() => actions.addLine());
  quiet(() => actions.chooseItem(1, "i-fan"));
  quiet(() => actions.setQty(1, "3"));
  // + 3 x 2400 = 7200 at 18%: CGST = SGST = 648.
  inv = hisaab.getState().invoice;
  assert.equal(inv.lineCount, 2);
  assert.equal(inv.taxable, 8215);
  assert.equal(inv.cgst, 673.38);
  assert.equal(inv.sgst, 673.38);
  assert.equal(inv.total, 9562); // 9561.76
  assert.deepEqual(taxSlabs(inv), [
    { gstRate: 5, taxable: 1015, cgst: 25.38, sgst: 25.38, igst: 0 },
    { gstRate: 18, taxable: 7200, cgst: 648, sgst: 648, igst: 0 },
  ]);

  // Inter-state: IGST 50.75 + 1296.
  quiet(() => actions.chooseParty("p-mehta"));
  inv = hisaab.getState().invoice;
  assert.equal(inv.igst, 1346.75);
  assert.equal(inv.total, 9562); // 9561.75 rounds half up
  assert.equal(roundOff(inv), 0.25);

  // A custom rate with paise.
  quiet(() => actions.setRate(1, "2399.99"));
  assert.equal(hisaab.getState().invoice.lines[1].taxable, 7199.97);
});

check("validation errors, live once shown", () => {
  const { hisaab, one } = rig();
  const { actions } = hisaab;
  one(() => actions.openScreen("sales-invoice"));

  let r = one(() => actions.saveInvoice());
  assert.deepEqual(r.event, { kind: "click", targetId: "inv.save", label: "Save Invoice" });
  assert.equal(r.state.formError, "Choose a party first");
  assert.equal(r.state.invoice.saved, false);
  assert.equal(r.state.screen, "sales-invoice");
  assert.deepEqual(r.state.savedInvoices, []);

  // After a failed save the message follows what is still missing.
  r = one(() => actions.chooseParty("p-lakshmi"));
  assert.equal(r.state.formError, "Choose an item");
  r = one(() => actions.chooseItem(0, "i-rice"));
  assert.equal(r.state.formError, "Enter the Qty for Rice 25 kg bag");
  r = one(() => actions.saveInvoice());
  assert.equal(r.state.formError, "Enter the Qty for Rice 25 kg bag");
  assert.equal(r.state.invoice.saved, false);
  r = one(() => actions.setQty(0, "0"));
  assert.equal(r.state.formError, "Enter the Qty for Rice 25 kg bag");
  r = one(() => actions.setRate(0, ""));
  r = one(() => actions.setQty(0, "4"));
  assert.equal(r.state.formError, "Enter the Rate");
  r = one(() => actions.setRate(0, "1250"));
  assert.equal(r.state.formError, null);
  r = one(() => actions.saveInvoice());
  assert.equal(r.state.invoice.saved, true);
  assert.equal(r.state.invoice.total, 5250);

  // No error is shown before the first save attempt.
  const second = rig();
  second.quiet(() => second.hisaab.actions.openScreen("sales-invoice"));
  second.quiet(() => second.hisaab.actions.chooseParty("p-cash"));
  assert.equal(second.hisaab.getState().formError, null);
});

check("line targets, add and remove lines", () => {
  const { hisaab, one } = rig();
  const { actions } = hisaab;
  one(() => actions.openScreen("sales-invoice"));
  assert.deepEqual(hisaab.visibleTargets(), [
    { id: "nav.home", label: "Home" },
    { id: "inv.party", label: "Party" },
    { id: "inv.place-of-supply", label: "Place of Supply" },
    { id: "inv.line-0.item", label: "Item" },
    { id: "inv.line-0.qty", label: "Qty" },
    { id: "inv.line-0.rate", label: "Rate" },
    { id: "inv.line-0.remove", label: "Remove line" },
    { id: "inv.add-line", label: "Add Item" },
    { id: "inv.tax-summary", label: "Tax Details" },
    { id: "inv.save", label: "Save Invoice" },
    { id: "inv.cancel", label: "Cancel" },
  ]);

  let r = one(() => actions.addLine());
  assert.deepEqual(r.event, { kind: "click", targetId: "inv.add-line", label: "Add Item" });
  assert.equal(r.state.invoice.lineCount, 2);
  assert.equal(r.state.lastClicked, "inv.add-line");
  const ids = hisaab.visibleTargets().map((t) => t.id);
  assert.ok(ids.includes("inv.line-1.item") && ids.includes("inv.line-1.qty") && ids.includes("inv.line-1.remove"));
  assert.equal(hisaab.visibleTargets().find((t) => t.id === "inv.line-1.qty")?.label, "Qty (line 2)");

  one(() => actions.chooseItem(1, "i-bucket"));
  r = one(() => actions.removeLine(0));
  assert.deepEqual(r.event, { kind: "click", targetId: "inv.line-0.remove", label: "Remove line" });
  assert.equal(r.state.invoice.lineCount, 1);
  assert.equal(r.state.invoice.lines[0].itemId, "i-bucket", "the other line moves up");

  // The only line is cleared, not removed.
  r = one(() => actions.removeLine(0));
  assert.equal(r.state.invoice.lineCount, 1);
  assert.equal(r.state.invoice.lines[0].itemId, null);

  // Clearing an item keeps the typed qty and drops the rate.
  one(() => actions.setQty(0, "5"));
  one(() => actions.chooseItem(0, "i-fan"));
  assert.equal(hisaab.getState().invoice.lines[0].qty, 5);
  r = one(() => actions.chooseItem(0, null));
  assert.deepEqual(r.event, { kind: "change", targetId: "inv.line-0.item", value: "" });
  assert.deepEqual(r.state.invoice.lines[0], { itemId: null, itemName: null, hsn: null, qty: 5, rate: 0, gstRate: 0, taxable: 0 });
});

check("invalid actions do nothing and emit nothing", () => {
  const { hisaab, none, quiet } = rig();
  const { actions } = hisaab;
  // No form open on the dashboard.
  none(() => actions.chooseParty("p-lakshmi"));
  none(() => actions.chooseItem(0, "i-rice"));
  none(() => actions.setQty(0, "3"));
  none(() => actions.addLine());
  none(() => actions.toggleTaxDetails());
  none(() => actions.saveInvoice());
  none(() => actions.print());
  none(() => actions.cancel());
  quiet(() => actions.openScreen("sales-invoice"));
  none(() => actions.chooseItem(3, "i-rice"));
  none(() => actions.chooseItem(0, "i-gold"));
  none(() => actions.chooseParty("p-nobody"));
  none(() => actions.setRate(0, "99")); // no item on the line yet
  none(() => actions.removeLine(-1));
  none(() => actions.savePurchaseBill()); // the purchase form isn't open
  none(() => actions.chooseSupplier("p-mehta"));
});

check("wrong click: Purchase Bill, then back Home", () => {
  const { hisaab, one } = rig();
  const { actions } = hisaab;
  let r = one(() => actions.openScreen("purchase-bill"));
  assert.deepEqual(r.event, { kind: "click", targetId: "dash.purchase-bill", label: "Purchase Bill" });
  assert.equal(r.state.screen, "purchase-bill");
  assert.equal(r.state.invoice.kind, "purchase");
  assert.equal(r.state.invoice.number, "PUR-0001");
  assert.deepEqual(
    hisaab.visibleTargets().map((t) => t.id),
    ["nav.home", "pur.supplier", "pur.save", "pur.cancel"],
  );

  r = one(() => actions.goHome());
  assert.deepEqual(r.event, { kind: "click", targetId: "nav.home", label: "Home" });
  assert.equal(r.state.screen, "dashboard");
  assert.equal(r.state.invoice.kind, null, "the unsaved bill is discarded");
  assert.equal(r.state.lastClicked, "nav.home");

  r = one(() => actions.openScreen("purchase-bill"));
  r = one(() => actions.cancel());
  assert.deepEqual(r.event, { kind: "click", targetId: "pur.cancel", label: "Cancel" });
  assert.equal(r.state.screen, "dashboard");

  r = one(() => actions.openScreen("purchase-bill"));
  r = one(() => actions.savePurchaseBill());
  assert.deepEqual(r.event, { kind: "click", targetId: "pur.save", label: "Save Bill" });
  assert.equal(r.state.formError, "Choose a supplier first");
  r = one(() => actions.chooseSupplier("p-mehta"));
  assert.deepEqual(r.event, { kind: "change", targetId: "pur.supplier", value: "p-mehta" });
  assert.equal(r.state.formError, null);
  r = one(() => actions.savePurchaseBill());
  assert.equal(r.state.screen, "dashboard");
  assert.equal(r.state.invoice.saved, true);
  assert.deepEqual(r.state.savedInvoices, ["PUR-0001"]);

  // Sales numbering is separate from purchase numbering.
  r = one(() => actions.openScreen("sales-invoice"));
  assert.equal(r.state.invoice.number, "INV-0001");
  r = one(() => actions.cancel());
  assert.deepEqual(r.event, { kind: "click", targetId: "inv.cancel", label: "Cancel" });
  r = one(() => actions.openScreen("purchase-bill"));
  assert.equal(r.state.invoice.number, "PUR-0002");
});

check("list screens and Home", () => {
  const { hisaab, one } = rig();
  const { actions } = hisaab;
  for (const [screen, id, label] of [
    ["parties", "dash.parties", "Parties"],
    ["items", "dash.items", "Items"],
    ["reports", "dash.reports", "Reports"],
  ] as const) {
    let r = one(() => actions.openScreen(screen));
    assert.deepEqual(r.event, { kind: "click", targetId: id, label });
    assert.equal(r.state.screen, screen);
    assert.deepEqual(hisaab.visibleTargets(), [{ id: "nav.home", label: "Home" }]);
    r = one(() => actions.goHome());
    assert.equal(r.state.screen, "dashboard");
  }
  // Home on the dashboard is still a click the engine hears.
  const r = one(() => actions.goHome());
  assert.equal(r.event?.kind, "click");
});

check("reset notifies with a null event and clears the session", () => {
  const { hisaab, one, quiet } = rig();
  const { actions } = hisaab;
  quiet(() => actions.openScreen("sales-invoice"));
  quiet(() => actions.chooseParty("p-lakshmi"));
  quiet(() => actions.chooseItem(0, "i-rice"));
  quiet(() => actions.setQty(0, "10"));
  quiet(() => actions.saveInvoice());
  const r = one(() => hisaab.reset());
  assert.equal(r.event, null);
  assert.equal(r.state.screen, "dashboard");
  assert.deepEqual(r.state.savedInvoices, []);
  assert.equal(r.state.lastClicked, null);
  assert.equal(hisaab.savedDocuments().length, 0);
  quiet(() => actions.openScreen("sales-invoice"));
  assert.equal(hisaab.getState().invoice.number, "INV-0001", "numbering starts again");
});

check("a listener that acts at once keeps events in order", () => {
  const hisaab = createHisaabController();
  const seenByFirst: string[] = [];
  const seenBySecond: string[] = [];
  hisaab.subscribe((_, event) => {
    seenByFirst.push(event?.targetId ?? "reset");
    // Like a step engine reacting: opening the wrong tile sends you Home.
    if (event?.targetId === "dash.purchase-bill") hisaab.actions.goHome();
  });
  hisaab.subscribe((state, event) => seenBySecond.push(`${event?.targetId ?? "reset"}@${state.screen}`));
  hisaab.actions.openScreen("purchase-bill");
  assert.deepEqual(seenByFirst, ["dash.purchase-bill", "nav.home"]);
  assert.deepEqual(seenBySecond, ["dash.purchase-bill@purchase-bill", "nav.home@dashboard"]);
  // Unsubscribe works and a throwing listener doesn't stop the others.
  const calls: string[] = [];
  const stop = hisaab.subscribe(() => calls.push("x"));
  const originalError = console.error;
  console.error = () => {};
  const stopBad = hisaab.subscribe(() => {
    throw new Error("boom");
  });
  hisaab.subscribe(() => calls.push("after"));
  hisaab.actions.openScreen("items");
  console.error = originalError;
  stop();
  stopBad();
  hisaab.actions.goHome();
  assert.deepEqual(calls, ["x", "after", "after"]);
});

check("formatting", () => {
  assert.equal(formatAmount(12500), "12,500.00");
  assert.equal(formatAmount(312.5), "312.50");
  assert.equal(formatAmount(1250000), "12,50,000.00");
  assert.equal(formatAmount(123456789.5), "12,34,56,789.50");
  assert.equal(formatAmount(0), "0.00");
  assert.equal(formatAmount(999), "999.00");
  assert.equal(formatRupees(13125), "₹13,125.00");
  assert.equal(formatRupees(-0.38), "-₹0.38");
  assert.equal(rupeesInWords(13125), "Rupees Thirteen Thousand One Hundred Twenty-Five Only");
  assert.equal(rupeesInWords(1066), "Rupees One Thousand Sixty-Six Only");
  assert.equal(rupeesInWords(250000), "Rupees Two Lakh Fifty Thousand Only");
  assert.equal(rupeesInWords(10000000), "Rupees One Crore Only");
  assert.equal(financialYear(new Date(2026, 10, 30)), "2026-27");
  assert.equal(financialYear(new Date(2027, 1, 10)), "2026-27");
  assert.equal(financialYear(new Date(2027, 3, 1)), "2027-28");
});

console.log(`\n${passed} checks passed`);
