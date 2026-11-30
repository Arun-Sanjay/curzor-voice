// Headless visual check of Hisaab: drives the harness page (web/harness/hisaab.html)
// in Chrome through the GST invoice flow, checks that every pointable element the
// controller lists is rendered exactly once (and nothing else carries an id),
// that each action emits the right events, and saves screenshots to
// scripts/out/hisaab-*.png.
//
// Run: server/node_modules/.bin/tsx scripts/checks/hisaab-visual.ts
//   HISAAB_URL   use a running harness (default: start vite on :5184 for the run)
//   PUPPETEER_CORE_DIR, CHROME_PATH   where puppeteer-core and Chrome are

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// The script's own path (works whether tsx runs it as ESM or CommonJS).
const here = path.dirname(path.resolve(process.argv[1] ?? "scripts/checks/hisaab-visual.ts"));
const root = path.resolve(here, "../..");
const webDir = path.join(root, "web");
const outDir = path.join(root, "scripts/out");
const port = 5184;
const puppeteerDir = process.env.PUPPETEER_CORE_DIR ?? "/Users/arunsanjay/Documents/Projects/clickly/curzor/canvas-web/node_modules/puppeteer-core";
const chromePath = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

// ── Minimal shapes of the puppeteer and vite APIs used here ────────────────

type ElementHandle = { screenshot(options: { path: string }): Promise<unknown> };
type Page = {
  goto(url: string, options?: { waitUntil?: string }): Promise<unknown>;
  waitForSelector(selector: string, options?: { timeout?: number }): Promise<unknown>;
  click(selector: string): Promise<void>;
  select(selector: string, ...values: string[]): Promise<string[]>;
  type(selector: string, text: string, options?: { delay?: number }): Promise<void>;
  focus(selector: string): Promise<void>;
  keyboard: { down(key: string): Promise<void>; up(key: string): Promise<void> };
  evaluate<Args extends unknown[], Result>(fn: (...args: Args) => Result, ...args: Args): Promise<Awaited<Result>>;
  $(selector: string): Promise<ElementHandle | null>;
  setViewport(viewport: { width: number; height: number; deviceScaleFactor?: number }): Promise<void>;
  emulateMediaFeatures(features: { name: string; value: string }[]): Promise<void>;
  on(event: string, handler: (value: { type?: () => string; text?: () => string; message?: string }) => void): void;
  close(): Promise<void>;
};
type Browser = { newPage(): Promise<Page>; close(): Promise<void> };
type Puppeteer = { launch(options: Record<string, unknown>): Promise<Browser> };
type ViteServer = { listen(): Promise<unknown>; close(): Promise<void> };

/** What the harness puts on window (see web/harness/hisaab.tsx). */
type HarnessWindow = {
  hisaab: {
    controller: {
      getState(): { screen: string; invoice: Record<string, unknown> & { lines: Record<string, unknown>[] }; formError: string | null };
      visibleTargets(): { id: string; label: string }[];
    };
    events: ({ kind: string; targetId: string; label?: string; value?: string } | null)[];
  };
};

async function startVite(): Promise<ViteServer> {
  const vite = (await import(pathToFileURL(path.join(webDir, "node_modules/vite/dist/node/index.js")).href)) as {
    createServer(config: Record<string, unknown>): Promise<ViteServer>;
  };
  const server = await vite.createServer({
    root: webDir,
    configFile: path.join(webDir, "vite.config.ts"),
    // Own cache and scan entry: other dev servers on this checkout are left alone.
    cacheDir: path.join(process.env.TMPDIR ?? "/tmp", "curzor-hisaab-vite"),
    optimizeDeps: { entries: ["harness/hisaab.html"] },
    server: { port, strictPort: true, host: "127.0.0.1" },
    logLevel: "warn",
    clearScreen: false,
  });
  await server.listen();
  return server;
}

// ── Page helpers ───────────────────────────────────────────────────────────

const sel = (id: string) => `[data-curzor-id="${id}"]`;

async function eventCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as HarnessWindow).hisaab.events.length);
}

async function lastEvents(page: Page, count: number) {
  return page.evaluate((n: number) => (window as unknown as HarnessWindow).hisaab.events.slice(-n), count);
}

async function state(page: Page) {
  return page.evaluate(() => (window as unknown as HarnessWindow).hisaab.controller.getState());
}

/** Runs a UI action and checks how many events it emitted (and the last one's target). */
async function act(page: Page, expected: { events: number; targetId: string }, run: () => Promise<unknown>): Promise<void> {
  const before = await eventCount(page);
  await run();
  await new Promise((resolve) => setTimeout(resolve, 60));
  const after = await eventCount(page);
  const fresh = await lastEvents(page, Math.max(after - before, 1));
  assert.equal(after - before, expected.events, `${expected.targetId}: expected ${expected.events} events, got ${after - before}: ${JSON.stringify(fresh)}`);
  assert.equal(fresh[fresh.length - 1]?.targetId, expected.targetId);
}

/** Every listed target is rendered once, visible, on a real control; nothing else has an id. */
async function checkTargets(page: Page, screenName: string): Promise<void> {
  const report = await page.evaluate(() => {
    const harness = (window as unknown as HarnessWindow).hisaab;
    const listed = harness.controller.visibleTargets().map((target) => target.id);
    const frame = document.getElementById("hisaab-frame");
    const elements = [...(frame?.querySelectorAll<HTMLElement>("[data-curzor-id]") ?? [])];
    const rendered = elements.map((element) => element.dataset.curzorId ?? "");
    const frameRect = frame?.getBoundingClientRect();
    const problems: string[] = [];
    for (const element of elements) {
      const id = element.dataset.curzorId ?? "";
      const rect = element.getBoundingClientRect();
      if (rect.width < 16 || rect.height < 16) problems.push(`${id} is too small (${rect.width}x${rect.height})`);
      const tag = element.tagName.toLowerCase();
      const isControl = tag === "button" || tag === "select" || tag === "input";
      if (!isControl && id !== "preview.tax-box") problems.push(`${id} is on a <${tag}>, not the control itself`);
      if (frameRect && (rect.right > frameRect.right + 1 || rect.left < frameRect.left - 1)) problems.push(`${id} overflows the frame horizontally`);
    }
    return { listed, rendered, problems };
  });
  const duplicates = report.rendered.filter((id, index) => report.rendered.indexOf(id) !== index);
  assert.deepEqual(duplicates, [], `${screenName}: duplicate ids ${duplicates.join(", ")}`);
  assert.deepEqual([...report.rendered].sort(), [...report.listed].sort(), `${screenName}: rendered ids differ from visibleTargets()`);
  assert.deepEqual(report.problems, [], `${screenName}: ${report.problems.join("; ")}`);
}

async function shot(page: Page, name: string): Promise<void> {
  const frame = await page.$("#hisaab-frame");
  assert.ok(frame, "harness frame missing");
  await new Promise((resolve) => setTimeout(resolve, 120));
  const file = path.join(outDir, `hisaab-${name}.png`);
  await frame.screenshot({ path: file });
  console.log(`  shot ${path.relative(root, file)}`);
}

async function open(page: Page, baseUrl: string, width: number, height: number, extra = ""): Promise<void> {
  await page.setViewport({ width: width + 48, height: height + 48, deviceScaleFactor: 1 });
  await page.goto(`${baseUrl}?w=${width}&h=${height}${extra}`, { waitUntil: "networkidle0" });
  await page.waitForSelector(sel("dash.sales-invoice"), { timeout: 20000 });
  await page.evaluate(() => document.fonts.ready.then(() => true));
}

/** Where every pointable element sits, relative to the frame. */
async function targetRects(page: Page): Promise<Record<string, [number, number, number, number]>> {
  return page.evaluate(() => {
    const frame = document.getElementById("hisaab-frame");
    const base = frame?.getBoundingClientRect();
    const rects: Record<string, [number, number, number, number]> = {};
    for (const element of frame?.querySelectorAll<HTMLElement>("[data-curzor-id]") ?? []) {
      const rect = element.getBoundingClientRect();
      rects[element.dataset.curzorId ?? ""] = [
        Math.round(rect.left - (base?.left ?? 0)),
        Math.round(rect.top - (base?.top ?? 0)),
        Math.round(rect.width),
        Math.round(rect.height),
      ];
    }
    return rects;
  });
}

/** Fills a sales invoice: party, then Rice x 10 on line 0. */
async function fillRiceInvoice(page: Page, partyId: string): Promise<void> {
  await act(page, { events: 1, targetId: "inv.party" }, () => page.select(sel("inv.party"), partyId));
  await act(page, { events: 1, targetId: "inv.line-0.item" }, () => page.select(sel("inv.line-0.item"), "i-rice"));
  await act(page, { events: 2, targetId: "inv.line-0.qty" }, () => page.type(sel("inv.line-0.qty"), "10"));
}

// ── The run ────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  mkdirSync(outDir, { recursive: true });
  const server = process.env.HISAAB_URL ? null : await startVite();
  const baseUrl = process.env.HISAAB_URL ?? `http://127.0.0.1:${port}/harness/hisaab.html`;
  const puppeteerModule = (await import(pathToFileURL(path.join(puppeteerDir, "lib/puppeteer/puppeteer-core.js")).href)) as { default: Puppeteer };
  const browser = await puppeteerModule.default.launch({ executablePath: chromePath, headless: true, args: ["--no-sandbox", "--hide-scrollbars"] });
  const pageErrors: string[] = [];
  try {
    const page = await browser.newPage();
    // Settled screenshots: Hisaab turns its fades and amount flashes off for reduced motion.
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    page.on("pageerror", (error) => pageErrors.push(String(error.message ?? error)));
    page.on("console", (message) => {
      if (message.type?.() === "error") pageErrors.push(message.text?.() ?? "console error");
    });

    console.log("hisaab visual check (1280x760)");
    await open(page, baseUrl, 1280, 760);
    await checkTargets(page, "dashboard");
    await shot(page, "dashboard");

    // Sales invoice: empty, then the validation error.
    await act(page, { events: 1, targetId: "dash.sales-invoice" }, () => page.click(sel("dash.sales-invoice")));
    assert.equal((await state(page)).screen, "sales-invoice");
    await checkTargets(page, "sales (empty)");
    await shot(page, "sales-empty");
    await act(page, { events: 1, targetId: "inv.save" }, () => page.click(sel("inv.save")));
    assert.equal((await state(page)).formError, "Choose a party first");
    await shot(page, "sales-error");

    // Happy path: Sri Lakshmi Traders (Karnataka), Rice x 10 at 1250, Tax Details open.
    await fillRiceInvoice(page, "p-lakshmi");
    let current = await state(page);
    assert.equal(current.formError, null, "the error clears once the form is complete");
    assert.equal(current.invoice.taxable, 12500);
    assert.equal(current.invoice.cgst, 312.5);
    assert.equal(current.invoice.sgst, 312.5);
    assert.equal(current.invoice.total, 13125);
    await act(page, { events: 1, targetId: "inv.tax-summary" }, () => page.click(sel("inv.tax-summary")));
    assert.equal((await state(page)).invoice.taxDetailsOpen, true);
    await checkTargets(page, "sales (filled)");

    // Space is push-to-talk: in a Hisaab number box or select it goes to the page, not into the field.
    await page.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { spaceSeen: string[] }).spaceSeen = seen;
      window.addEventListener("keydown", (event) => {
        if (event.key === " ") seen.push(event.target instanceof HTMLElement ? event.target.tagName : "WINDOW");
      });
    });
    for (const id of ["inv.line-0.qty", "inv.party"]) {
      await page.focus(sel(id));
      const before = await eventCount(page);
      await page.keyboard.down("Space");
      await page.keyboard.up("Space");
      assert.equal(await eventCount(page), before, `Space in ${id} must not change Hisaab`);
      const result = await page.evaluate((target: string) => {
        const seen = (window as unknown as { spaceSeen: string[] }).spaceSeen.splice(0);
        return { seen, stillFocused: document.activeElement?.getAttribute("data-curzor-id") === target };
      }, id);
      assert.equal(result.stillFocused, false, `${id} keeps focus after Space`);
      assert.equal(result.seen[0], "BODY", `Space from ${id} was not handed to the page: ${result.seen.join(",")}`);
    }
    assert.equal((await state(page)).invoice.lines[0].qty, 10);
    await shot(page, "sales-intra");

    // Save, then the preview; Print.
    await act(page, { events: 1, targetId: "inv.save" }, () => page.click(sel("inv.save")));
    current = await state(page);
    assert.equal(current.screen, "invoice-preview");
    assert.equal(current.invoice.saved, true);
    await checkTargets(page, "preview");
    await shot(page, "preview");
    await act(page, { events: 1, targetId: "preview.print" }, () => page.click(sel("preview.print")));
    assert.equal((await state(page)).invoice.printed, true);
    await shot(page, "preview-printed");

    // New invoice: Mehta Textiles (Maharashtra) is inter-state, then a second line at 18%.
    await act(page, { events: 1, targetId: "preview.new" }, () => page.click(sel("preview.new")));
    current = await state(page);
    assert.equal(current.screen, "sales-invoice");
    assert.equal(current.invoice.number, "INV-0002");
    await fillRiceInvoice(page, "p-mehta");
    current = await state(page);
    assert.equal(current.invoice.taxType, "inter");
    assert.equal(current.invoice.igst, 625);
    await act(page, { events: 1, targetId: "inv.tax-summary" }, () => page.click(sel("inv.tax-summary")));
    await shot(page, "sales-inter");
    await act(page, { events: 1, targetId: "inv.add-line" }, () => page.click(sel("inv.add-line")));
    await act(page, { events: 1, targetId: "inv.line-1.item" }, () => page.select(sel("inv.line-1.item"), "i-fan"));
    await act(page, { events: 1, targetId: "inv.line-1.qty" }, () => page.type(sel("inv.line-1.qty"), "2"));
    await checkTargets(page, "sales (two lines)");
    assert.equal((await state(page)).invoice.igst, 625 + 864);
    await shot(page, "sales-mixed");

    // Removing line 1 moves line 2 up; its select and the typed Qty follow.
    await act(page, { events: 1, targetId: "inv.line-0.remove" }, () => page.click(sel("inv.line-0.remove")));
    const moved = await page.evaluate(() => ({
      item: (document.querySelector('[data-curzor-id="inv.line-0.item"]') as HTMLSelectElement | null)?.value,
      qty: (document.querySelector('[data-curzor-id="inv.line-0.qty"]') as HTMLInputElement | null)?.value,
      rate: (document.querySelector('[data-curzor-id="inv.line-0.rate"]') as HTMLInputElement | null)?.value,
      lines: document.querySelectorAll('[data-curzor-id$=".item"]').length,
    }));
    assert.deepEqual(moved, { item: "i-fan", qty: "2", rate: "2400", lines: 1 });
    await checkTargets(page, "sales (after remove)");

    // Wrong turn: Home, then Purchase Bill; its error; back via Cancel.
    await act(page, { events: 1, targetId: "nav.home" }, () => page.click(sel("nav.home")));
    assert.equal((await state(page)).screen, "dashboard");
    await act(page, { events: 1, targetId: "dash.purchase-bill" }, () => page.click(sel("dash.purchase-bill")));
    await checkTargets(page, "purchase");
    await shot(page, "purchase");
    await act(page, { events: 1, targetId: "pur.save" }, () => page.click(sel("pur.save")));
    assert.equal((await state(page)).formError, "Choose a supplier first");
    await shot(page, "purchase-error");
    await act(page, { events: 1, targetId: "pur.cancel" }, () => page.click(sel("pur.cancel")));
    assert.equal((await state(page)).screen, "dashboard");
    await act(page, { events: 1, targetId: "dash.purchase-bill" }, () => page.click(sel("dash.purchase-bill")));
    await act(page, { events: 1, targetId: "pur.supplier" }, () => page.select(sel("pur.supplier"), "p-lakshmi"));
    await act(page, { events: 1, targetId: "pur.save" }, () => page.click(sel("pur.save")));
    current = await state(page);
    assert.equal(current.screen, "dashboard");
    assert.equal(current.invoice.saved, true);
    await shot(page, "dashboard-saved");

    // Lists.
    for (const [tile, name] of [
      ["dash.parties", "parties"],
      ["dash.items", "items"],
      ["dash.reports", "reports"],
    ] as const) {
      await act(page, { events: 1, targetId: tile }, () => page.click(sel(tile)));
      await checkTargets(page, name);
      await shot(page, name);
      await act(page, { events: 1, targetId: "nav.home" }, () => page.click(sel("nav.home")));
    }
    await shot(page, "dashboard-after");

    // The pointable elements, outlined (to eyeball that each id sits on its control).
    await open(page, baseUrl, 1280, 760, "&targets=1");
    await page.click(sel("dash.sales-invoice"));
    await fillRiceInvoice(page, "p-lakshmi");
    await shot(page, "targets-sales");

    // Small (900x560) and large (1600x1000) boxes.
    for (const [label, width, height] of [
      ["small", 900, 560],
      // Hisaab beside the coach panel on a 1440 and a 1512 wide laptop.
      ["medium", 1024, 656],
      ["laptop", 1100, 740],
      ["large", 1600, 1000],
    ] as const) {
      console.log(`hisaab visual check (${width}x${height})`);
      await open(page, baseUrl, width, height);
      await checkTargets(page, `${label} dashboard`);
      await shot(page, `${label}-dashboard`);
      await page.click(sel("dash.sales-invoice"));
      await fillRiceInvoice(page, "p-lakshmi");
      await page.click(sel("inv.tax-summary"));
      await checkTargets(page, `${label} sales`);
      await shot(page, `${label}-sales`);
      await page.click(sel("inv.save"));
      await checkTargets(page, `${label} preview`);
      await shot(page, `${label}-preview`);
    }

    // Inside the shell (its styles.css, a lang="kn" page) Hisaab must lay out exactly as on its own.
    console.log("hisaab inside the shell's styles (1024x656, lang kn)");
    const layouts: Record<string, Record<string, [number, number, number, number]>> = {};
    for (const mode of ["plain", "shell"] as const) {
      await open(page, baseUrl, 1024, 656, mode === "shell" ? "&shell=1" : "");
      await page.click(sel("dash.sales-invoice"));
      await fillRiceInvoice(page, "p-lakshmi");
      await page.click(sel("inv.tax-summary"));
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      layouts[mode] = await targetRects(page);
      if (mode === "shell") await shot(page, "medium-sales-shell");
    }
    assert.deepEqual(layouts.shell, layouts.plain, "the shell's styles move Hisaab's elements");

    assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join(" | ")}`);
    console.log("\nhisaab visual check passed");
  } finally {
    await browser.close();
    await server?.close();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
