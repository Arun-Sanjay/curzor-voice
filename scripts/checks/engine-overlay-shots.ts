// Drives the engine harness (web/harness/engine.html) in headless Chrome:
// the real Hisaab app with the real step engine and the pointer overlay,
// then the mock page for edge cases. Checks where the pointer is and saves
// pictures to scripts/out/engine-*.png.
//
//   (cd web && npx vite --port 5185 --strictPort)      # in another terminal
//   server/node_modules/.bin/tsx scripts/checks/engine-overlay-shots.ts
//
// Env: HARNESS_URL (default http://127.0.0.1:5185/harness/engine.html),
// CHROME_PATH, PUPPETEER_CORE (path to puppeteer-core's entry file).

import { mkdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Just the parts of puppeteer-core used here (it is borrowed from the Mac app's install, without types).
type Box = { x: number; y: number; width: number; height: number };
interface Page {
  setViewport(viewport: { width: number; height: number; deviceScaleFactor: number }): Promise<void>;
  goto(url: string, options?: { waitUntil?: string }): Promise<unknown>;
  waitForSelector(selector: string, options?: { timeout?: number }): Promise<unknown>;
  waitForFunction(fn: string, options?: { timeout?: number }): Promise<unknown>;
  click(selector: string): Promise<void>;
  evaluate<T>(fn: string): Promise<T>;
  screenshot(options: { path: string; clip?: Box }): Promise<unknown>;
  on(event: "console", handler: (message: { type(): string; text(): string }) => void): void;
  on(event: "pageerror", handler: (error: Error) => void): void;
  emulateMediaFeatures(features: { name: string; value: string }[]): Promise<void>;
}
interface Browser {
  newPage(): Promise<Page>;
  close(): Promise<void>;
}
interface Puppeteer {
  launch(options: { executablePath: string; headless: boolean; args: string[] }): Promise<Browser>;
}

const root = path.resolve(__dirname, "..", "..");
const outDir = path.join(root, "scripts", "out");
const harnessUrl = process.env.HARNESS_URL ?? "http://127.0.0.1:5185/harness/engine.html";
const chromePath = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const puppeteerEntry = process.env.PUPPETEER_CORE ?? "/Users/arunsanjay/Documents/Projects/clickly/curzor/canvas-web/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

let failures = 0;
function check(name: string, passed: boolean, detail = ""): void {
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? `\n        ${detail}` : ""}`);
}

type PointerReport = {
  shown: boolean;
  arrived: boolean;
  tone: string | null;
  placement: string | null;
  label: string | null;
  ringShown: boolean;
  /** The cursor tip and the target element, in client coordinates. */
  tip: { x: number; y: number } | null;
  target: { left: number; top: number; right: number; bottom: number } | null;
  /** The tip is within 24 px of the element's box. */
  tipNearTarget: boolean;
  /** The cursor group stays inside the frame's visible box. */
  insideFrame: boolean;
};

/** Reads the overlay's state from the page, for the element `targetId`. */
function report(page: Page, frameSelector: string, targetId: string): Promise<PointerReport> {
  return page.evaluate<PointerReport>(`(() => {
    const frame = document.querySelector(${JSON.stringify(frameSelector)});
    const layer = frame?.querySelector(".cz-ptr-layer");
    const cursor = layer?.querySelector(".cz-ptr-cursor");
    const ring = layer?.querySelector(".cz-ptr-ring");
    const bubble = layer?.querySelector(".cz-ptr-bubble");
    const element = frame?.querySelector('[data-curzor-id="' + CSS.escape(${JSON.stringify(targetId)}) + '"]');
    if (!frame || !layer || !cursor) return { shown: false, arrived: false, tone: null, placement: null, label: null, ringShown: false, tip: null, target: null, tipNearTarget: false, insideFrame: false };
    const layerBox = layer.getBoundingClientRect();
    const matrix = new DOMMatrixReadOnly(getComputedStyle(cursor).transform);
    const tip = { x: layerBox.left + matrix.m41, y: layerBox.top + matrix.m42 };
    const box = element ? element.getBoundingClientRect() : null;
    const target = box ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom } : null;
    const near = !!target && tip.x >= target.left - 24 && tip.x <= target.right + 24 && tip.y >= target.top - 24 && tip.y <= target.bottom + 24;
    const frameBox = frame.getBoundingClientRect();
    const parts = [cursor.querySelector(".cz-ptr-arrow"), bubble].filter(Boolean).map((part) => part.getBoundingClientRect());
    const inside = parts.every((r) => r.left >= frameBox.left - 1 && r.right <= frameBox.right + 1 && r.top >= frameBox.top - 1 && r.bottom <= frameBox.bottom + 1);
    return {
      shown: cursor.dataset.shown === "true",
      arrived: cursor.dataset.arrived === "true",
      tone: layer.getAttribute("data-tone"),
      placement: cursor.dataset.placement ?? null,
      label: bubble ? bubble.textContent : null,
      ringShown: ring?.dataset.shown === "true",
      tip,
      target,
      tipNearTarget: near,
      insideFrame: inside,
    };
  })()`);
}

async function shot(page: Page, name: string, clip?: Box): Promise<void> {
  const file = path.join(outDir, `engine-${name}.png`);
  await page.screenshot({ path: file, clip });
  console.log(`      saved ${path.relative(root, file)}`);
}

function expectPointer(name: string, pointer: PointerReport, expected: { tone: "guide" | "mistake"; label?: string }): void {
  check(
    `${name}: pointer landed on the element (${expected.tone})`,
    pointer.shown && pointer.arrived && pointer.ringShown && pointer.tipNearTarget && pointer.tone === expected.tone,
    JSON.stringify(pointer),
  );
  if (expected.label !== undefined) check(`${name}: label "${expected.label}"`, pointer.label === expected.label, `label ${JSON.stringify(pointer.label)}`);
  check(`${name}: cursor and bubble inside the frame`, pointer.insideFrame, JSON.stringify(pointer));
}

async function appRun(browser: Browser, errors: string[]): Promise<void> {
  console.log("\n— the real Hisaab app with the step engine —");
  const page = await browser.newPage();
  watch(page, errors);
  await page.setViewport({ width: 1440, height: 720, deviceScaleFactor: 2 });
  await page.goto(harnessUrl, { waitUntil: "networkidle0" });
  await page.waitForSelector('[data-curzor-id="dash.sales-invoice"]', { timeout: 15000 });
  await page.waitForFunction(`document.querySelector(".cz-ptr-cursor")?.dataset.arrived === "true"`, { timeout: 5000 });
  await sleep(700);
  const frame = "#engine-frame";
  const clip: Box = { x: 14, y: 14, width: 1412, height: 690 };
  expectPointer("start (Sales Invoice)", await report(page, frame, "dash.sales-invoice"), { tone: "guide", label: "Sales Invoice" });
  await shot(page, "1-start", clip);

  await page.click('[data-curzor-id="dash.purchase-bill"]');
  await sleep(260);
  await shot(page, "2a-flight", clip);
  await sleep(900);
  expectPointer("Purchase Bill (mistake → Home)", await report(page, frame, "nav.home"), { tone: "mistake", label: "Home" });
  await shot(page, "2b-mistake", clip);

  await page.click('[data-curzor-id="nav.home"]');
  await sleep(1100);
  expectPointer("Home (recovered → Sales Invoice)", await report(page, frame, "dash.sales-invoice"), { tone: "guide", label: "Sales Invoice" });
  await shot(page, "3-recovered", clip);

  await page.click('[data-curzor-id="dash.sales-invoice"]');
  await sleep(1100);
  expectPointer("Sales Invoice done (→ Party)", await report(page, frame, "inv.party"), { tone: "guide", label: "Party" });
  await shot(page, "4-party", clip);

  await page.evaluate(`window.engineHarness.actions.chooseParty("p-mehta")`);
  await sleep(500);
  const sayAfterMehta = await page.evaluate<string>(`document.querySelector(".eh-say")?.textContent ?? ""`);
  check("Mehta Textiles: the state mistake is said", sayAfterMehta.includes("Maharashtra"), sayAfterMehta);
  await shot(page, "5-state-mistake", clip);

  await page.evaluate(`window.engineHarness.actions.chooseParty("p-lakshmi")`);
  await sleep(1100);
  expectPointer("party chosen (→ Item)", await report(page, frame, "inv.line-0.item"), { tone: "guide", label: "Item" });
  await shot(page, "6-item", clip);

  await page.evaluate(`window.engineHarness.actions.chooseItem(0, "i-rice")`);
  await sleep(300);
  await page.evaluate(`window.engineHarness.actions.setQty(0, "2")`);
  await sleep(1200);
  expectPointer("qty typed (→ Tax Details)", await report(page, frame, "inv.tax-summary"), { tone: "guide", label: "Tax Details" });
  await shot(page, "7-tax", clip);

  await page.click('[data-curzor-id="inv.tax-summary"]');
  await sleep(1200);
  expectPointer("tax details open (→ Save Invoice)", await report(page, frame, "inv.save"), { tone: "guide", label: "Save Invoice" });
  await shot(page, "8-save", clip);

  await page.click('[data-curzor-id="inv.cancel"]');
  await sleep(1300);
  const sayAfterCancel = await page.evaluate<string>(`document.querySelector(".eh-say")?.textContent ?? ""`);
  check("Cancel: the generic correction is said", sayAfterCancel.startsWith("That is Cancel."), sayAfterCancel);
  expectPointer("Cancel (way back → Sales Invoice)", await report(page, frame, "dash.sales-invoice"), { tone: "guide", label: "Sales Invoice" });
  await shot(page, "9-wayback", clip);

  await page.click('[data-curzor-id="dash.sales-invoice"]');
  await sleep(1200);
  expectPointer("back on a fresh form (→ Party again)", await report(page, frame, "inv.party"), { tone: "guide", label: "Party" });
}

async function kannadaRun(browser: Browser, errors: string[]): Promise<void> {
  console.log("\n— Kannada —");
  const page = await browser.newPage();
  watch(page, errors);
  await page.setViewport({ width: 1440, height: 720, deviceScaleFactor: 2 });
  await page.goto(`${harnessUrl}?lang=kn`, { waitUntil: "networkidle0" });
  await page.waitForFunction(`document.querySelector(".cz-ptr-cursor")?.dataset.arrived === "true"`, { timeout: 8000 });
  await page.click('[data-curzor-id="dash.purchase-bill"]');
  await sleep(1200);
  const say = await page.evaluate<string>(`document.querySelector(".eh-say")?.textContent ?? ""`);
  check("Kannada correction", say.startsWith("ಅದು Purchase Bill"), say);
  await shot(page, "10-kn-mistake", { x: 14, y: 14, width: 1412, height: 690 });
}

async function mockRun(browser: Browser, errors: string[]): Promise<void> {
  console.log("\n— mock page: edges, scrolling, missing, moving —");
  const page = await browser.newPage();
  watch(page, errors);
  await page.setViewport({ width: 1300, height: 620, deviceScaleFactor: 2 });
  await page.goto(`${harnessUrl}?mode=mock`, { waitUntil: "networkidle0" });
  await page.waitForFunction(`document.querySelector(".cz-ptr-cursor")?.dataset.arrived === "true"`, { timeout: 8000 });
  await sleep(600);
  const frame = "#mock-frame";
  const clip: Box = { x: 14, y: 14, width: 1272, height: 590 };
  expectPointer("mock start", await report(page, frame, "dash.sales-invoice"), { tone: "guide", label: "Sales Invoice" });
  await shot(page, "m1-start", clip);

  await page.evaluate(`window.overlayHarness.set("edge.right", "Right edge")`);
  await sleep(1000);
  const edge = await report(page, frame, "edge.right");
  expectPointer("right edge", edge, { tone: "guide", label: "Right edge" });
  check("right edge: the cursor sits on the left side", edge.placement === "bl" || edge.placement === "tl", `placement ${edge.placement}`);
  await shot(page, "m2-edge", clip);

  await page.evaluate(`window.overlayHarness.set("inv.save", "Save Invoice")`);
  await sleep(1400);
  const scrolled = await page.evaluate<number>(`document.querySelector("#mock-frame").scrollTop`);
  check("Save below the fold: the frame scrolled to it", scrolled > 50, `scrollTop ${scrolled}`);
  const saveGap = await page.evaluate<number>(
    `document.querySelector("#mock-frame").getBoundingClientRect().bottom - document.querySelector('[data-curzor-id="inv.save"]').getBoundingClientRect().bottom`,
  );
  check("Save below the fold: scrolled with room under it (not flush with the edge)", saveGap >= 30, `gap ${saveGap.toFixed(1)} px`);
  expectPointer("scrolled to Save", await report(page, frame, "inv.save"), { tone: "guide", label: "Save Invoice" });
  await shot(page, "m3-scrolled", clip);

  await page.evaluate(`window.overlayHarness.set("nav.home", "Home", "mistake")`);
  await sleep(1500);
  expectPointer("mistake tone at Home (scrolled back up)", await report(page, frame, "nav.home"), { tone: "mistake", label: "Home" });
  const homeGap = await page.evaluate<number>(
    `document.querySelector('[data-curzor-id="nav.home"]').getBoundingClientRect().top - document.querySelector("#mock-frame").getBoundingClientRect().top`,
  );
  check("Home: scrolled all the way back, with room above it", homeGap >= 10, `gap ${homeGap.toFixed(1)} px`);
  await shot(page, "m4-mistake", clip);

  await page.evaluate(`window.overlayHarness.set("dash.parties", "Parties")`);
  await sleep(1000);
  await page.evaluate(`window.overlayHarness.showParties(false)`);
  await sleep(700);
  const missing = await report(page, frame, "dash.parties");
  check("missing element: the pointer fades out", !missing.shown && !missing.ringShown, JSON.stringify(missing));
  await shot(page, "m5-missing", clip);
  await page.evaluate(`window.overlayHarness.showParties(true)`);
  await sleep(1000);
  expectPointer("element back: the pointer returns", await report(page, frame, "dash.parties"), { tone: "guide", label: "Parties" });

  await page.evaluate(`window.overlayHarness.set("dash.sales-invoice", "Sales Invoice")`);
  await sleep(900);
  await page.evaluate(`window.overlayHarness.shiftSales(true)`);
  await sleep(900);
  expectPointer("the tile moved: the pointer follows", await report(page, frame, "dash.sales-invoice"), { tone: "guide", label: "Sales Invoice" });
  await shot(page, "m6-moved", clip);

  await page.evaluate(`window.overlayHarness.set("inv.party", "ಪಾರ್ಟಿ ಆಯ್ಕೆ ಮಾಡಿ")`);
  await sleep(1000);
  expectPointer("Kannada label", await report(page, frame, "inv.party"), { tone: "guide", label: "ಪಾರ್ಟಿ ಆಯ್ಕೆ ಮಾಡಿ" });
  await shot(page, "m7-kannada", clip);

  // Reduced motion: no flight, it simply appears at the target.
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.evaluate(`window.overlayHarness.set("dash.purchase-bill", "Purchase Bill")`);
  await sleep(120);
  expectPointer("reduced motion: lands at once", await report(page, frame, "dash.purchase-bill"), { tone: "guide", label: "Purchase Bill" });

  await page.evaluate(`window.overlayHarness.set(null)`);
  await sleep(500);
  const none = await report(page, frame, "dash.purchase-bill");
  check("no target: hidden", !none.shown && !none.ringShown, JSON.stringify(none));
}

function watch(page: Page, errors: string[]): void {
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(String(error)));
}

async function main(): Promise<void> {
  await mkdir(outDir, { recursive: true });
  const puppeteer = ((await import(pathToFileURL(puppeteerEntry).href)) as { default: Puppeteer }).default;
  const browser = await puppeteer.launch({ executablePath: chromePath, headless: true, args: ["--no-sandbox", "--hide-scrollbars=false"] });
  const errors: string[] = [];
  try {
    await appRun(browser, errors);
    await kannadaRun(browser, errors);
    await mockRun(browser, errors);
  } finally {
    await browser.close();
  }
  check("no console errors", errors.length === 0, errors.join("\n        "));
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exitCode = failures > 0 ? 1 : 0;
}

void main();
