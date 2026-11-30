// Visual check of the app shell: the whole app in headless Chrome (vite dev
// on port 5186 with ?mock=1, so no server is needed), driven through the
// session controller's dev shortcuts (window.__curzor). Saves pictures to
// scripts/out/shell-*.png to look at, and fails on page errors.
//
//   cd web && npx vite --port 5186        (in another terminal)
//   server/node_modules/.bin/tsx scripts/checks/shell-visual.ts [--scale 2] [--only home,board,…]

import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const outputDirectory = path.join(projectRoot, "scripts", "out");
const port = Number(process.env.SHELL_PORT ?? 5186);
const chromePath = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const puppeteerEntry =
  process.env.PUPPETEER_CORE_ENTRY ?? "/Users/arunsanjay/Documents/Projects/clickly/curzor/canvas-web/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";

const argumentValue = (name: string): string | null => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? (process.argv[index + 1] ?? null) : null;
};
const scale = Number(argumentValue("--scale") ?? 1);
const only = new Set((argumentValue("--only") ?? "").split(",").filter(Boolean));
const wanted = (name: string) => only.size === 0 || only.has(name);

type ConsoleMessage = { type(): string; text(): string };
type Page = {
  setViewport(viewport: { width: number; height: number; deviceScaleFactor?: number }): Promise<void>;
  goto(url: string, options?: { waitUntil?: "load" | "domcontentloaded" | "networkidle0" | "networkidle2"; timeout?: number }): Promise<unknown>;
  on(event: "console", handler: (message: ConsoleMessage) => void): void;
  on(event: "pageerror", handler: (error: Error) => void): void;
  evaluate<Result, Argument = undefined>(pageFunction: (argument: Argument) => Result | Promise<Result>, argument?: Argument): Promise<Result>;
  evaluateOnNewDocument(script: string): Promise<unknown>;
  waitForFunction<Argument>(pageFunction: (argument: Argument) => boolean, options: { timeout: number; polling?: number }, argument?: Argument): Promise<unknown>;
  screenshot(options?: { path?: string }): Promise<Uint8Array>;
  click(selector: string): Promise<void>;
  close(): Promise<void>;
};
type Browser = { newPage(): Promise<Page>; close(): Promise<void> };
type Puppeteer = { launch(options: { executablePath: string; headless: boolean; args: string[] }): Promise<Browser> };

/** The bits of the session controller the check calls (window.__curzor in development). */
type DevSession = {
  devJump(target: "concept" | "practice" | "quiz" | "done"): Promise<void>;
  devShowSkillCard(stats: Record<string, number | string[]>): void;
  setLanguage(language: string): void;
  getSnapshot(): { screen: string; phase: string; packsStatus: string; caption: string; view: string; waitingForNext: boolean; talk: string };
  submitText(text: string): void;
  hisaab: { getState(): unknown };
};
type DevWindow = Window & { __curzor?: DevSession };

const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function main(): Promise<void> {
  await mkdir(outputDirectory, { recursive: true });
  const puppeteer = ((await import(pathToFileURL(puppeteerEntry).href)) as { default: Puppeteer }).default;
  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: ["--no-first-run", "--autoplay-policy=no-user-gesture-required", "--window-size=1440,900"],
  });
  const errors: string[] = [];
  try {
    const page = await browser.newPage();
    page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(`console: ${message.text()}`);
    });
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: scale });
    // Captions only: lines are paced by their length, so the lesson moves quickly and predictably.
    // (Only with &quiet=1, so Home shows the default voice badge.)
    await page.evaluateOnNewDocument(
      "try { if (location.search.includes('quiet=1')) localStorage.setItem('curzor.voiceOn', '0'); else localStorage.removeItem('curzor.voiceOn'); } catch {}",
    );
    // Captions at the quick check pace, not the slower reading pace real captions use.
    await page.evaluateOnNewDocument("window.__curzorFastCaptions = true");

    const open = async (language: string, extra = "") => {
      await page.goto(`http://127.0.0.1:${port}/?mock=1&lang=${language}${extra}`, { waitUntil: "networkidle0", timeout: 30000 });
      await page.waitForFunction(() => (window as DevWindow).__curzor?.getSnapshot().packsStatus === "ready", { timeout: 15000 });
      await sleep(900);
    };
    const shot = async (name: string) => {
      const file = path.join(outputDirectory, `shell-${name}.png`);
      await page.screenshot({ path: file });
      console.log(`saved ${path.relative(projectRoot, file)}`);
    };

    if (wanted("home")) {
      await open("en");
      await shot("home-en");
      await open("kn");
      await shot("home-kn");
    }

    if (wanted("board")) {
      await open("en", "&quiet=1");
      await page.evaluate(() => (window as DevWindow).__curzor!.devJump("concept"));
      await page.waitForFunction(() => (window as DevWindow).__curzor!.getSnapshot().waitingForNext, { timeout: 60000 });
      await sleep(1200);
      await shot("learn-board");
    }

    if (wanted("hisaab")) {
      await open("en", "&quiet=1");
      await page.evaluate(() => (window as DevWindow).__curzor!.devJump("practice"));
      await sleep(2500);
      await shot("learn-hisaab");
    }

    if (wanted("quiz")) {
      await open("hi", "&quiet=1");
      await page.evaluate(() => (window as DevWindow).__curzor!.devJump("quiz"));
      await sleep(2500);
      await shot("learn-quiz");
    }

    if (wanted("ask")) {
      await open("en", "&ai=1&quiet=1");
      await page.evaluate(() => (window as DevWindow).__curzor!.submitText("How does UPI work?"));
      await page.waitForFunction(() => (window as DevWindow).__curzor!.getSnapshot().phase === "ask", { timeout: 10000 });
      await sleep(6000);
      await shot("learn-ask");
    }

    if (wanted("card")) {
      await open("en");
      await page.evaluate(() => (window as DevWindow).__curzor!.devJump("practice"));
      await sleep(800);
      await page.evaluate(() =>
        (window as DevWindow).__curzor!.devShowSkillCard({
          stepsDone: 6,
          stepsTotal: 6,
          stepsWithoutHelp: 5,
          mistakesCaught: 1,
          quizCorrect: 2,
          quizTotal: 2,
          durationMs: 252000,
        }),
      );
      await sleep(1200);
      await shot("skill-card");
    }
  } finally {
    await browser.close();
  }
  const relevant = errors.filter((error) => !/favicon|Failed to load resource/.test(error));
  if (relevant.length > 0) {
    console.log(`\n${relevant.length} page error(s):`);
    for (const error of relevant.slice(0, 20)) console.log(`  ${error}`);
    process.exitCode = 1;
  } else {
    console.log("\nno page errors");
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
