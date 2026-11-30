// Visual check of the teaching board: BoardView in headless Chrome (vite dev
// on port 5183, web/harness/board.html), the GST lesson's board built marker
// by marker as the voice would. Saves pictures to scripts/out/board-*.png to
// look at, and checks what can be checked automatically: no white flash while
// loading, Excalidraw's own UI hidden, every change painted, the drawing fitted
// inside the board, fonts from /fonts (no CDN), no console errors.
//
//   server/node_modules/.bin/tsx scripts/checks/board-visual.ts
//   (starts vite on 5183 itself unless it's already running there)
//   CHROME_PATH=…  PUPPETEER_CORE_ENTRY=…/puppeteer-core/lib/puppeteer/puppeteer-core.js  to override

import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const webDirectory = path.join(projectRoot, "web");
const outputDirectory = path.join(projectRoot, "scripts", "out");
const port = 5183;
const harnessUrl = `http://127.0.0.1:${port}/harness/board.html`;
const chromePath = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
// puppeteer-core isn't a dependency of this repo (nothing may be added tonight): the Mac app's copy is used.
const puppeteerEntry =
  process.env.PUPPETEER_CORE_ENTRY ?? "/Users/arunsanjay/Documents/Projects/clickly/curzor/canvas-web/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";

// The few parts of puppeteer used here (it's loaded at run time from outside the repo).
type ConsoleMessage = { type(): string; text(): string };
type HttpResponse = { status(): number; url(): string };
type HttpRequest = { url(): string };
type Page = {
  setViewport(viewport: { width: number; height: number; deviceScaleFactor?: number }): Promise<void>;
  goto(url: string, options?: { waitUntil?: "load" | "domcontentloaded" | "networkidle0" | "networkidle2"; timeout?: number }): Promise<unknown>;
  on(event: "console", handler: (message: ConsoleMessage) => void): void;
  on(event: "pageerror", handler: (error: Error) => void): void;
  on(event: "response", handler: (response: HttpResponse) => void): void;
  on(event: "request", handler: (request: HttpRequest) => void): void;
  evaluate<Result, Argument = undefined>(pageFunction: (argument: Argument) => Result | Promise<Result>, argument?: Argument): Promise<Result>;
  waitForFunction<Argument>(pageFunction: (argument: Argument) => boolean, options: { timeout: number; polling?: number }, argument?: Argument): Promise<unknown>;
  screenshot(options?: { path?: string; encoding?: "binary" }): Promise<Uint8Array>;
  evaluateOnNewDocument(script: string): Promise<unknown>;
  close(): Promise<void>;
};
type Browser = { newPage(): Promise<Page>; close(): Promise<void> };
type Puppeteer = { launch(options: { executablePath: string; headless: boolean; args: string[] }): Promise<Browser> };

/** The harness's handle (web/harness/board.tsx). */
type BoardHarness = {
  apply(rawMarker: string): boolean;
  applySentence(markers: string[]): boolean;
  revision(): number;
  summary(): { open: boolean; title: string | null; nodeNames: string[] };
  sentences: Record<string, string[][]>;
};
type HarnessWindow = Window & { boardHarness?: BoardHarness };

const results: Array<{ name: string; passed: boolean }> = [];
function record(name: string, passed: boolean, detail = ""): void {
  results.push({ name, passed });
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? ` (${detail})` : ""}`);
}

const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function isServing(): Promise<boolean> {
  try {
    return (await fetch(harnessUrl)).ok;
  } catch {
    return false;
  }
}

async function startViteIfNeeded(): Promise<ChildProcess | null> {
  if (await isServing()) return null;
  const vite = spawn(path.join(webDirectory, "node_modules", ".bin", "vite"), ["--port", String(port), "--strictPort", "--host", "127.0.0.1"], { cwd: webDirectory, stdio: "ignore" });
  for (let attempt = 0; attempt < 80; attempt++) {
    if (await isServing()) return vite;
    await sleep(250);
  }
  vite.kill();
  throw new Error(`vite didn't start on port ${port}`);
}

/** Waits until the board has painted the controller's latest change and finished animating it. */
async function waitForSettled(page: Page, timeout = 8000): Promise<void> {
  await page.waitForFunction(
    () => {
      const root = document.querySelector(".curzor-board");
      const harness = (window as HarnessWindow).boardHarness;
      return !!root && !!harness && root.getAttribute("data-board-revision") === String(harness.revision()) && root.getAttribute("data-board-animating") !== "true";
    },
    { timeout, polling: 50 },
  );
}

async function apply(page: Page, rawMarker: string): Promise<boolean> {
  return page.evaluate((marker) => (window as HarnessWindow).boardHarness!.apply(marker), rawMarker);
}

/** One sentence's markers, applied in the same tick (as the turn player runs them). */
async function applySentence(page: Page, markers: string[]): Promise<boolean> {
  return page.evaluate((sentence) => (window as HarnessWindow).boardHarness!.applySentence(sentence), markers);
}

/** Share of near-white pixels in a PNG, measured by drawing it in a scratch page. */
async function brightShare(scratchPage: Page, png: Uint8Array): Promise<number> {
  return scratchPage.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let bright = 0;
    for (let index = 0; index < data.length; index += 4) {
      if (0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2] > 200) bright += 1;
    }
    return bright / (data.length / 4);
  }, Buffer.from(png).toString("base64"));
}

/** The board's box on the page and the drawing's box inside it (board pixels), from BoardView's data attributes. */
async function boardGeometry(page: Page): Promise<{ width: number; height: number; content: number[] | null; elements: number }> {
  return page.evaluate(() => {
    const root = document.querySelector(".curzor-board")!;
    const rect = root.getBoundingClientRect();
    const content = root.getAttribute("data-board-content");
    return { width: rect.width, height: rect.height, content: content ? content.split(",").map(Number) : null, elements: Number(root.getAttribute("data-board-elements") ?? 0) };
  });
}

function fitsInside(geometry: { width: number; height: number; content: number[] | null }, margin: number): boolean {
  if (!geometry.content) return false;
  const [left, top, right, bottom] = geometry.content;
  return left >= margin && top >= margin && right <= geometry.width - margin && bottom <= geometry.height - margin;
}

async function main(): Promise<void> {
  await mkdir(outputDirectory, { recursive: true });
  const vite = await startViteIfNeeded();
  const puppeteer = ((await import(pathToFileURL(puppeteerEntry).href)) as { default: Puppeteer }).default;
  const browser = await puppeteer.launch({ executablePath: chromePath, headless: true, args: ["--no-sandbox", "--disable-gpu-sandbox"] });
  const shot = (name: string) => path.join(outputDirectory, `board-${name}.png`);
  // tsx (esbuild) wraps named functions inside page.evaluate callbacks in __name(), which pages don't have.
  const newPage = async () => {
    const page = await browser.newPage();
    await page.evaluateOnNewDocument("globalThis.__name = (fn) => fn;");
    return page;
  };
  try {
    const scratchPage = await newPage();
    await scratchPage.goto("about:blank");

    // 0. Warm up: vite optimizes Excalidraw on the first visit (and may reload the page once).
    const warmUp = await newPage();
    await warmUp.goto(harnessUrl, { waitUntil: "load", timeout: 60_000 });
    await warmUp.waitForFunction(() => !!document.querySelector(".curzor-board__canvas.is-ready"), { timeout: 60_000 });
    await warmUp.close();

    // 1. Loading: the board is never white, not even for a frame.
    const loadPage = await newPage();
    await loadPage.setViewport({ width: 1100, height: 700, deviceScaleFactor: 1 });
    await loadPage.goto(harnessUrl, { waitUntil: "domcontentloaded" });
    let brightest = 0;
    let frames = 0;
    for (const startedAt = Date.now(); Date.now() - startedAt < 2500; frames++) {
      const png = await loadPage.screenshot();
      brightest = Math.max(brightest, await brightShare(scratchPage, png));
      if (frames === 1) await writeFile(shot("00-loading"), png);
    }
    record("no white flash while the board loads", brightest < 0.002, `${frames} frames, brightest ${(brightest * 100).toFixed(3)}% near-white`);
    await loadPage.close();

    // 2. The board as the learner sees it.
    const page = await newPage();
    await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
    const problems: string[] = [];
    const outsideRequests: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error" || message.type() === "warning") problems.push(`${message.type()}: ${message.text()}`);
    });
    page.on("pageerror", (error) => problems.push(`pageerror: ${String(error)}`));
    page.on("response", (response) => {
      if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
    });
    page.on("request", (request) => {
      const url = request.url();
      if (!url.startsWith("http://127.0.0.1:") && !url.startsWith("data:") && !url.startsWith("blob:")) outsideRequests.push(url);
    });
    await page.goto(harnessUrl, { waitUntil: "load", timeout: 60_000 });
    await page.waitForFunction(() => !!document.querySelector(".curzor-board__canvas.is-ready"), { timeout: 30_000 });
    await sleep(700);
    await page.screenshot({ path: shot("01-empty") });
    const emptyState = await page.evaluate(() => ({
      open: document.querySelector(".curzor-board")?.getAttribute("data-board-open"),
      pictureOpacity: getComputedStyle(document.querySelector(".curzor-board__empty")!).opacity,
    }));
    record("no board open: the empty picture shows", emptyState.open === "false" && emptyState.pictureOpacity === "1", JSON.stringify(emptyState));

    const visibleControls = await page.evaluate(() => {
      const isVisible = (element: Element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
      const hiddenSelectors = [".layer-ui__wrapper", ".App-menu", ".App-toolbar-container", ".main-menu-trigger", ".help-icon", ".zoom-actions", ".undo-redo-buttons", ".footer-center", ".App-bottom-bar", ".welcome-screen-center", ".disable-zen-mode"];
      const shownByClass = hiddenSelectors.flatMap((selector) => [...document.querySelectorAll(`.curzor-board ${selector}`)].filter(isVisible).map(() => selector));
      const controls = [...document.querySelectorAll(".curzor-board button, .curzor-board input, .curzor-board select, .curzor-board textarea, .curzor-board [role='button'], .curzor-board label")]
        .filter(isVisible)
        .map((element) => `${element.tagName.toLowerCase()}.${element.className}`);
      return [...shownByClass, ...controls];
    });
    record("Excalidraw's own UI is hidden", visibleControls.length === 0, visibleControls.join(", "));

    // 3. The GST lesson's board, sentence by sentence, as the voice reaches each one.
    const sentences = await page.evaluate(() => (window as HarnessWindow).boardHarness!.sentences.gst);
    let allApplied = true;
    for (const [index, sentence] of sentences.entries()) {
      allApplied = (await applySentence(page, sentence)) && allApplied;
      if (sentence[0].startsWith("[[draw:node cgst")) {
        // Mid-change: the new box fading in, outlined in Curzor blue.
        await sleep(240);
        await page.screenshot({ path: shot("04-new-box-emphasis") });
      }
      if (sentence[0].startsWith("[[draw:node igst")) {
        // A filmstrip of one change: boxes glide aside, the new one fades in outlined in blue, then settles.
        const startedAt = Date.now();
        for (const [frame, at] of [60, 200, 420, 900, 1700].entries()) {
          await sleep(Math.max(0, at - (Date.now() - startedAt)));
          await page.screenshot({ path: shot(`05-igst-frame-${frame + 1}`) });
        }
      }
      await waitForSettled(page);
      await sleep(index === 0 ? 500 : 250);
      if (index === 0) await page.screenshot({ path: shot("02-title") });
      if (index === 1) await page.screenshot({ path: shot("03-first-box") });
    }
    record("every GST marker applied", allApplied, `${sentences.flat().length} markers in ${sentences.length} sentences`);
    await sleep(1600);
    await page.screenshot({ path: shot("06-gst-final") });
    const finalGeometry = await boardGeometry(page);
    record("the whole drawing is fitted inside the board", fitsInside(finalGeometry, 12), `board ${Math.round(finalGeometry.width)}×${Math.round(finalGeometry.height)}, drawing ${finalGeometry.content?.join(",")}`);
    const summary = await page.evaluate(() => (window as HarnessWindow).boardHarness!.summary());
    record("the board's summary names every box", summary.nodeNames.join(",") === "shop,customer,price,gst,cgst,sgst,igst" && summary.title === "GST on a bill", JSON.stringify(summary));
    record("Excalidraw's hand-drawn font is loaded", await page.evaluate(() => document.fonts.check('20px "Excalifont"', "GST")), "");

    // 4. A narrower board (the shell's split view): the drawing fits again.
    await page.evaluate(() => {
      const panel = document.getElementById("board-panel")!;
      panel.style.width = "760px";
      panel.style.height = "560px";
    });
    await sleep(1200);
    await page.screenshot({ path: shot("07-resized") });
    const resizedGeometry = await boardGeometry(page);
    record("after a resize the drawing fits again", Math.abs(resizedGeometry.width - 758) <= 2 && fitsInside(resizedGeometry, 12), `board ${Math.round(resizedGeometry.width)}×${Math.round(resizedGeometry.height)}, drawing ${resizedGeometry.content?.join(",")}`);
    await page.evaluate(() => {
      const panel = document.getElementById("board-panel")!;
      panel.style.width = "100%";
      panel.style.height = "100%";
    });
    await sleep(900);

    // 4b. Hidden behind the practice app while the tutor draws, then shown again: straight into place.
    await page.evaluate(() => {
      document.getElementById("board-panel")!.style.display = "none";
    });
    await sleep(300);
    await applySentence(page, ["[[draw:node gstin|GSTIN on every bill]]", "[[draw:arrow shop>gstin|has]]"]);
    await sleep(900);
    await page.evaluate(() => {
      document.getElementById("board-panel")!.style.display = "";
    });
    await sleep(700);
    await page.screenshot({ path: shot("07b-shown-again") });
    const shownGeometry = await boardGeometry(page);
    record("drawn while hidden, then shown: fitted at once", fitsInside(shownGeometry, 12), `drawing ${shownGeometry.content?.join(",")}`);

    // 5. Closing the board brings the empty picture back.
    await apply(page, "[[canvas:close]]");
    await waitForSettled(page);
    await sleep(700);
    await page.screenshot({ path: shot("08-closed") });
    const closed = await page.evaluate(() => document.querySelector(".curzor-board")?.getAttribute("data-board-open"));
    record("closing the board shows the empty picture", closed === "false", "");

    // 6. The same lesson left to right, and a comparison (quickly, then settled).
    for (const [name, file] of [["gst-right", "09-gst-right"], ["compare", "10-compare"]] as const) {
      const setSentences = await page.evaluate((set) => (window as HarnessWindow).boardHarness!.sentences[set], name);
      for (const sentence of setSentences) {
        await applySentence(page, sentence);
        await sleep(80);
      }
      await waitForSettled(page);
      await sleep(1700);
      await page.screenshot({ path: shot(file) });
      const geometry = await boardGeometry(page);
      record(`${name}: fitted inside the board`, fitsInside(geometry, 12), `drawing ${geometry.content?.join(",")}`);
    }

    // 7. A burst of markers in one tick is painted as one change.
    await page.evaluate(() => {
      const harness = (window as HarnessWindow).boardHarness!;
      harness.apply("[[canvas:new board|Burst]]");
      harness.apply("[[draw:node a|One]]");
      harness.apply("[[draw:node b|Two]]");
      harness.apply("[[draw:arrow a>b]]");
    });
    await waitForSettled(page);
    record("a burst of markers lands", (await boardGeometry(page)).elements >= 5, "");

    record("no console errors, warnings or failed requests", problems.length === 0, problems.slice(0, 6).join(" | "));
    record("nothing is fetched from outside (fonts from /fonts)", outsideRequests.length === 0, outsideRequests.slice(0, 4).join(", "));
  } finally {
    await browser.close();
    vite?.kill();
  }
  const failed = results.filter((result) => !result.passed);
  console.log(`\n${results.length - failed.length}/${results.length} passed; pictures in ${outputDirectory}`);
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
