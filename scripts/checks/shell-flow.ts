// End-to-end check of the session controller: the whole keyless GST lesson in
// headless Chrome (vite dev on 5186, ?mock=1 so no server; voice off so
// captions are paced quickly). Drives it like a learner: a request on Home,
// an interrupting question and "carry on", Next, a wrong click on Purchase
// Bill, every practice step in Hisaab, a quiz with one wrong answer, and the
// skill card. Prints PASS/FAIL per check and saves scripts/out/shell-flow-*.png.
//
//   cd web && npx vite --port 5186        (in another terminal)
//   server/node_modules/.bin/tsx scripts/checks/shell-flow.ts [--lang en|kn|hi] [--ai]
//   --ai: with the development mock tutor (?ai=1): streamed replies, drawing,
//   pointing and quiz verdicts from the "live tutor", and Ask mode from Home.

import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const outputDirectory = path.join(projectRoot, "scripts", "out");
const port = Number(process.env.SHELL_PORT ?? 5186);
const chromePath = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const puppeteerEntry =
  process.env.PUPPETEER_CORE_ENTRY ?? "/Users/arunsanjay/Documents/Projects/clickly/curzor/canvas-web/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";
const languageIndex = process.argv.indexOf("--lang");
const language = languageIndex >= 0 ? process.argv[languageIndex + 1] : "en";
const withAi = process.argv.includes("--ai");
const suffix = withAi ? "-ai" : "";

type ConsoleMessage = { type(): string; text(): string };
type Page = {
  setViewport(viewport: { width: number; height: number; deviceScaleFactor?: number }): Promise<void>;
  goto(url: string, options?: { waitUntil?: "load" | "domcontentloaded" | "networkidle0" | "networkidle2"; timeout?: number }): Promise<unknown>;
  on(event: "console", handler: (message: ConsoleMessage) => void): void;
  on(event: "pageerror", handler: (error: Error) => void): void;
  evaluate<Result, Argument = undefined>(pageFunction: (argument: Argument) => Result | Promise<Result>, argument?: Argument): Promise<Result>;
  evaluateOnNewDocument(script: string): Promise<unknown>;
  screenshot(options?: { path?: string }): Promise<Uint8Array>;
  click(selector: string): Promise<void>;
};
type Browser = { newPage(): Promise<Page>; close(): Promise<void> };
type Puppeteer = { launch(options: { executablePath: string; headless: boolean; args: string[] }): Promise<Browser> };

type Snapshot = {
  screen: string;
  phase: string;
  view: string;
  caption: string;
  canCarryOn: boolean;
  waitingForNext: boolean;
  steps: { id: string; status: string }[];
  pointer: { targetId: string | null; tone: string };
  quiz: { index: number; total: number; attempts: number; correct: number; awaiting: boolean } | null;
  stats: { stepsDone: number; stepsTotal: number; mistakesCaught: number; quizCorrect: number; quizTotal: number } | null;
  skillCardOpen: boolean;
  packsStatus: string;
  talk: string;
};
type HisaabActions = {
  chooseParty(id: string): void;
  chooseItem(line: number, id: string): void;
  setQty(line: number, qty: number): void;
  toggleTaxDetails(): void;
  saveInvoice(): void;
  print(): void;
};
type DevSession = {
  getSnapshot(): Snapshot;
  submitText(text: string): void;
  next(): void;
  carryOn(): void;
  practiceAgain(): void;
  goHome(): void;
  board: { summary(): { open: boolean; nodeNames: string[] } };
  hisaab: { actions: HisaabActions; getState(): { screen: string } };
};
type DevWindow = Window & { __curzor?: DevSession };

const results: { name: string; passed: boolean }[] = [];
function check(name: string, passed: boolean, detail = ""): void {
  results.push({ name, passed });
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function main(): Promise<void> {
  await mkdir(outputDirectory, { recursive: true });
  const puppeteer = ((await import(pathToFileURL(puppeteerEntry).href)) as { default: Puppeteer }).default;
  const browser = await puppeteer.launch({ executablePath: chromePath, headless: true, args: ["--no-first-run", "--autoplay-policy=no-user-gesture-required"] });
  const errors: string[] = [];
  try {
    const page = await browser.newPage();
    page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(`console: ${message.text()}`);
    });
    await page.setViewport({ width: 1440, height: 900 });
    // Captions only: the lesson is paced by text length, not by a voice.
    await page.evaluateOnNewDocument("try { localStorage.setItem('curzor.voiceOn', '0'); } catch {}");
    // ...at the quick check pace, not the slower reading pace real captions use.
    await page.evaluateOnNewDocument("window.__curzorFastCaptions = true");
    const url = `http://127.0.0.1:${port}/?mock=1&debug=1&lang=${language}${withAi ? "&ai=1" : ""}`;
    await page.goto(url, { waitUntil: "networkidle0", timeout: 30000 });

    const snapshot = () => page.evaluate(() => (window as DevWindow).__curzor!.getSnapshot());
    const waitFor = async (label: string, predicate: (state: Snapshot) => boolean, timeoutMs = 30000): Promise<Snapshot> => {
      const deadline = Date.now() + timeoutMs;
      let state = await snapshot();
      while (Date.now() < deadline) {
        if (predicate(state)) return state;
        await sleep(150);
        state = await snapshot();
      }
      check(`wait: ${label}`, false, `phase=${state.phase} caption="${state.caption.slice(0, 80)}"`);
      return state;
    };
    const say = (text: string) => page.evaluate((value) => (window as DevWindow).__curzor!.submitText(value), text);
    const act = (name: keyof HisaabActions, ...args: (string | number)[]) =>
      page.evaluate(
        ({ name: actionName, args: actionArgs }) => {
          const actions = (window as DevWindow).__curzor!.hisaab.actions as unknown as Record<string, (...values: unknown[]) => void>;
          actions[actionName](...actionArgs);
        },
        { name, args },
      );
    const shot = async (name: string) => {
      await page.screenshot({ path: path.join(outputDirectory, `shell-flow${suffix}-${name}.png`) });
    };

    await waitFor("packs ready", (state) => state.packsStatus === "ready", 15000);

    // 1. A request on Home opens the matching lesson.
    await say(language === "kn" ? "GST bill hege maadodu?" : language === "hi" ? "GST बिल कैसे बनाते हैं?" : "How do I make a GST bill?");
    let state = await waitFor("lesson opens from a spoken request", (current) => current.screen === "learn", 10000);
    check("Home request opens the lesson", state.screen === "learn");
    state = await waitFor("concept starts", (current) => current.phase === "concept", 20000);
    check("intro leads into the concept on the board", state.phase === "concept" && state.view === "board");

    // 2. Interrupt the narration with a question; the prepared answer plays, then carry on.
    await sleep(2500);
    const nodesBefore = await page.evaluate(() => (window as DevWindow).__curzor!.board.summary().nodeNames.length);
    await say(language === "kn" ? "IGST andre enu?" : language === "hi" ? "IGST क्या है?" : "What is IGST?");
    state = await waitFor("carry-on offered after the answer", (current) => current.canCarryOn, 30000);
    check("an interrupting question is answered and carry on is offered", state.canCarryOn, `caption="${state.caption.slice(0, 60)}"`);
    if (withAi) {
      const names = await page.evaluate(() => (window as DevWindow).__curzor!.board.summary().nodeNames);
      check("the tutor's reply drew on the board", names.includes("asked"), names.join(","));
    }
    await shot("interrupt");
    await page.evaluate(() => (window as DevWindow).__curzor!.carryOn());
    state = await waitFor("concept finishes and waits for next", (current) => current.waitingForNext, 60000);
    const nodesAfter = await page.evaluate(() => (window as DevWindow).__curzor!.board.summary().nodeNames.length);
    check("the board kept drawing after carry on", nodesAfter > nodesBefore, `${nodesBefore} → ${nodesAfter} nodes`);
    check("Curzor waits for next after the concept", state.waitingForNext && state.phase === "concept");
    await shot("board");

    // 3. "Next" by voice moves to practice; the pointer is on Sales Invoice.
    await say(language === "kn" ? "mundhe" : language === "hi" ? "आगे" : "next");
    state = await waitFor("practice starts", (current) => current.phase === "practice", 10000);
    check("next moves to practice in Hisaab", state.phase === "practice" && state.view === "practice");
    state = await waitFor("pointer on Sales Invoice", (current) => current.pointer.targetId === "dash.sales-invoice", 5000);
    check("the pointer is on Sales Invoice", state.pointer.targetId === "dash.sales-invoice");

    // 4. A wrong click on Purchase Bill is caught.
    await page.click('[data-curzor-id="dash.purchase-bill"]');
    state = await waitFor("mistake caught", (current) => current.pointer.tone === "mistake", 5000);
    check("the wrong click is caught (mistake pointer)", state.pointer.tone === "mistake", `pointer=${state.pointer.targetId}`);
    await sleep(900);
    await shot("mistake");
    await page.click('[data-curzor-id="nav.home"]');
    await sleep(500);
    await page.click('[data-curzor-id="dash.sales-invoice"]');
    state = await waitFor("step 1 done", (current) => current.steps[0]?.status === "done", 5000);
    check("Sales Invoice ticks step 1", state.steps[0]?.status === "done");
    if (withAi) {
      await sleep(1500);
      await say("Where do I choose the customer?");
      state = await waitFor("practice question answered", (current) => current.canCarryOn && current.talk !== "thinking", 20000);
      check("a question in practice is answered by the tutor", state.canCarryOn, `caption="${state.caption.slice(0, 60)}"`);
      await shot("practice-question");
    }

    // 5. The rest of the steps, through the app's own actions.
    await act("chooseParty", "p-lakshmi");
    await sleep(400);
    await act("chooseItem", 0, "i-rice");
    await sleep(400);
    await act("setQty", 0, 10);
    await sleep(400);
    state = await snapshot();
    check("party, item and qty tick their steps", state.steps.slice(0, 4).every((step) => step.status === "done"), state.steps.map((step) => step.status[0]).join(""));
    await shot("practice");
    await act("toggleTaxDetails");
    await sleep(400);
    await act("saveInvoice");
    await sleep(600);
    await act("print");
    state = await waitFor("quiz starts after the practice outro", (current) => current.phase === "quiz", 40000);
    check("all steps done leads into the quiz", state.phase === "quiz" && state.steps.every((step) => step.status === "done"));

    // 6. Quiz: right, wrong then right, right.
    // The mock tutor grades by shared words with the ideal answer, so its retry answer is "90".
    const answers = ["IGST", withAi ? "twenty" : "eighteen rupees", withAi ? "90" : language === "kn" ? "tombattu" : language === "hi" ? "नब्बे" : "ninety", "Sales Invoice"];
    state = await waitFor("question 1 asked", (current) => current.quiz?.awaiting === true, 30000);
    await say(answers[0]);
    state = await waitFor("question 2 asked", (current) => current.quiz?.index === 1 && current.quiz.awaiting, 30000);
    check("a correct answer moves to the next question", state.quiz?.correct === 1);
    await say(answers[1]);
    state = await waitFor("retry asked", (current) => (current.quiz?.attempts ?? 0) === 1 && current.quiz!.awaiting, 40000);
    check("a wrong answer gets a hint and another try", state.quiz?.attempts === 1 && state.quiz.index === 1);
    await shot("quiz-retry");
    await say(answers[2]);
    state = await waitFor("question 3 asked", (current) => current.quiz?.index === 2 && current.quiz.awaiting, 40000);
    check("the retry answered right moves on", state.quiz?.correct === 2);
    await say(answers[3]);
    state = await waitFor("skill card", (current) => current.skillCardOpen, 30000);
    check("the lesson ends with the skill card", state.phase === "done" && state.skillCardOpen);
    check(
      "skill card stats",
      state.stats?.stepsDone === state.stats?.stepsTotal && state.stats?.quizCorrect === 3 && (state.stats?.mistakesCaught ?? 0) >= 1,
      JSON.stringify(state.stats),
    );
    await sleep(900);
    await shot("done");

    // 7. Practice again: back to step 1 in a fresh Hisaab; then Home.
    await page.evaluate(() => (window as DevWindow).__curzor!.practiceAgain());
    state = await waitFor("practice again", (current) => current.phase === "practice" && !current.skillCardOpen, 5000);
    const screenAgain = await page.evaluate(() => (window as DevWindow).__curzor!.hisaab.getState().screen);
    check("Practice again restarts the steps on a fresh dashboard", state.steps[0]?.status === "current" && screenAgain === "dashboard", `${state.steps.map((step) => step.status[0]).join("")} ${screenAgain}`);
    await page.evaluate(() => (window as DevWindow).__curzor!.goHome());
    state = await waitFor("home again", (current) => current.screen === "home", 3000);
    check("Home ends the lesson", state.screen === "home" && state.pointer.targetId === null);

    if (withAi) {
      // Ask mode: a request on Home that no pack matches opens the board with the tutor.
      await page.goto(url, { waitUntil: "networkidle0", timeout: 30000 });
      await waitFor("packs ready again", (current) => current.packsStatus === "ready", 15000);
      // (Not UPI, spreadsheets or interviews: those now have their own lessons.)
      await say("What is AI, in simple words?");
      state = await waitFor("ask mode opens", (current) => current.phase === "ask" && current.screen === "learn", 10000);
      check("an open question on Home opens Ask mode", state.phase === "ask");
      await waitFor("ask reply drawn", (current) => current.talk === "idle" && current.caption.length > 0, 30000);
      const names = await page.evaluate(() => (window as DevWindow).__curzor!.board.summary().nodeNames);
      check("Ask mode draws the answer on the board", names.length >= 3, names.join(","));
      await sleep(800);
      await shot("ask");
    }
  } finally {
    await browser.close();
  }
  const relevant = errors.filter((error) => !/favicon|Failed to load resource/.test(error));
  check("no page errors", relevant.length === 0, relevant.slice(0, 5).join(" | "));
  const failed = results.filter((result) => !result.passed).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
