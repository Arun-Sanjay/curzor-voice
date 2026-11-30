// Draws every pack's concept board in headless Chrome with the real
// BoardView (web/harness/board.html, the board owner's harness), marker group
// by marker group the way the voice reaches them, then adds the FAQ answers'
// board markers (the "IGST andre enu?" interrupt), and saves screenshots:
//   scripts/out/content-board-<pack>-mid.png    after the first half of the narration
//   scripts/out/content-board-<pack>-full.png   the finished board
//   scripts/out/content-board-<pack>-faq.png    with the FAQ's note added (if the pack has one)
// Fails if a marker doesn't apply or the board's nodes don't match the narration.
//
// Run from the repo root (starts vite on :5187 for the run, its own cache):
//   server/node_modules/.bin/tsx scripts/checks/content-board-visual.ts
// Env: BOARD_URL (use a running harness instead), PUPPETEER_CORE_DIR, CHROME_PATH.

import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { SkillPack } from "../../shared/pack";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const webDir = path.join(root, "web");
const outDir = path.join(root, "scripts/out");
const port = 5187;
const puppeteerDir = process.env.PUPPETEER_CORE_DIR ?? "/Users/arunsanjay/Documents/Projects/clickly/curzor/canvas-web/node_modules/puppeteer-core";
const chromePath = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

type ElementHandle = { screenshot(options: { path: string }): Promise<unknown> };
type Page = {
  goto(url: string, options?: { waitUntil?: string; timeout?: number }): Promise<unknown>;
  waitForFunction(fn: string, options?: { timeout?: number }): Promise<unknown>;
  evaluate<Args extends unknown[], Result>(fn: (...args: Args) => Result, ...args: Args): Promise<Awaited<Result>>;
  $(selector: string): Promise<ElementHandle | null>;
  setViewport(viewport: { width: number; height: number; deviceScaleFactor?: number }): Promise<void>;
  on(event: string, handler: (value: { type?: () => string; text?: () => string; message?: string }) => void): void;
};
type Browser = { newPage(): Promise<Page>; close(): Promise<void> };
type Puppeteer = { launch(options: Record<string, unknown>): Promise<Browser> };
type ViteServer = { listen(): Promise<unknown>; close(): Promise<void> };
type BoardHarnessWindow = { boardHarness: { applySentence(markers: string[]): boolean; summary(): { open: boolean; title: string | null; nodeNames: string[] } } };

/** The narration's markers in the groups the voice runs together: those before the first sentence, then those after each sentence. */
function markerGroups(narration: string): string[][] {
  const groups: string[][] = [];
  let current: string[] = [];
  let index = 0;
  while (index < narration.length) {
    if (narration.startsWith("[[", index)) {
      const end = narration.indexOf("]]", index) + 2;
      current.push(narration.slice(index, end));
      index = end;
      continue;
    }
    if (/\S/.test(narration[index]) && current.length > 0) {
      groups.push(current);
      current = [];
    }
    index += 1;
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

async function startVite(): Promise<ViteServer> {
  const vite = (await import(pathToFileURL(path.join(webDir, "node_modules/vite/dist/node/index.js")).href)) as {
    createServer(config: Record<string, unknown>): Promise<ViteServer>;
  };
  const server = await vite.createServer({
    root: webDir,
    configFile: path.join(webDir, "vite.config.ts"),
    cacheDir: path.join(process.env.TMPDIR ?? "/tmp", "curzor-content-vite"),
    optimizeDeps: { entries: ["harness/board.html"] },
    server: { port, strictPort: true, host: "127.0.0.1" },
    logLevel: "warn",
    clearScreen: false,
  });
  await server.listen();
  return server;
}

const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function main(): Promise<void> {
  const packFiles = readdirSync(path.join(root, "packs")).filter((name) => name.endsWith(".json")).sort();
  mkdirSync(outDir, { recursive: true });
  const server = process.env.BOARD_URL ? null : await startVite();
  const puppeteer = ((await import(pathToFileURL(path.join(puppeteerDir, "lib/puppeteer/puppeteer-core.js")).href)) as { default: Puppeteer }).default;
  const browser = await puppeteer.launch({ executablePath: chromePath, headless: true, args: ["--no-sandbox", "--hide-scrollbars"] });
  const problems: string[] = [];
  try {
    for (const packFile of packFiles) {
      const pack = JSON.parse(readFileSync(path.join(root, "packs", packFile), "utf8")) as SkillPack;
      const groups = markerGroups(pack.concept.narration.en);
      const title = /^\[\[canvas:[^|\]]*\|([^\]]*)\]\]$/.exec(groups[0]?.[0] ?? "")?.[1]?.trim() ?? null;
      const faqMarkers = pack.faq.flatMap((entry) => [...entry.answer.en.matchAll(/\[\[draw:[^\]]+\]\]/g)].map((match) => match[0]));
      const shot = (stage: string) => path.join(outDir, `content-board-${pack.id}-${stage}.png`);

      // A fresh page per pack: a fresh board.
      const page = await browser.newPage();
      page.on("pageerror", (error) => problems.push(`${pack.id}: page error: ${error.message ?? String(error)}`));
      page.on("console", (message) => {
        if (message.type?.() === "warning" && /not applied/.test(message.text?.() ?? "")) problems.push(`${pack.id}: ${message.text?.() ?? ""}`);
      });
      // About the board panel's size in the app's workspace at 1440 × 900.
      await page.setViewport({ width: 1100, height: 720, deviceScaleFactor: 2 });
      await page.goto(process.env.BOARD_URL ?? `http://127.0.0.1:${port}/harness/board.html`, { waitUntil: "networkidle0", timeout: 60000 });
      await page.waitForFunction("window.boardHarness !== undefined", { timeout: 30000 });
      await sleep(800);

      const half = Math.ceil(groups.length / 2);
      for (const [groupIndex, group] of groups.entries()) {
        const applied = await page.evaluate((markers: string[]) => (window as unknown as BoardHarnessWindow).boardHarness.applySentence(markers), group);
        if (!applied) problems.push(`${pack.id}: not all applied: ${group.join(" ")}`);
        await sleep(900);
        if (groupIndex === half - 1) {
          await sleep(900);
          await (await page.$("#board-panel"))?.screenshot({ path: shot("mid") });
        }
      }
      await sleep(1600);
      await (await page.$("#board-panel"))?.screenshot({ path: shot("full") });

      const summary = await page.evaluate(() => (window as unknown as BoardHarnessWindow).boardHarness.summary());
      const expectedNodes = groups.flat().flatMap((raw) => /^\[\[draw:(?:node|column) ([a-z0-9_-]+)\|/i.exec(raw)?.[1] ?? []);
      if (!summary.open) problems.push(`${pack.id}: the board isn't open`);
      if (summary.title !== title) problems.push(`${pack.id}: title is ${JSON.stringify(summary.title)}, expected ${JSON.stringify(title)}`);
      const missing = expectedNodes.filter((name) => !summary.nodeNames.includes(name));
      if (missing.length > 0) problems.push(`${pack.id}: nodes missing on the board: ${missing.join(", ")}`);

      if (faqMarkers.length > 0) {
        for (const marker of faqMarkers) {
          const applied = await page.evaluate((raw: string) => (window as unknown as BoardHarnessWindow).boardHarness.applySentence([raw]), marker);
          if (!applied) problems.push(`${pack.id}: FAQ marker didn't apply: ${marker}`);
        }
        await sleep(1600);
        await (await page.$("#board-panel"))?.screenshot({ path: shot("faq") });
      }
      console.log(`${pack.id}: ${groups.length} marker groups, ${groups.flat().length} markers, nodes ${summary.nodeNames.join(", ")}`);
    }
  } finally {
    await browser.close();
    await server?.close();
  }
  if (problems.length > 0) {
    console.error(`✗ content board: ${problems.length} problem(s)`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log(`✓ content board: screenshots in ${path.relative(root, outDir)}/content-board-<pack>-{mid,full,faq}.png`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
