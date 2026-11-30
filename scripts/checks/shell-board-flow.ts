// End-to-end check of a board-only lesson (a pack with app "none" and no
// practice) in headless Chrome, against a running keyless server that serves
// the built web app (?debug=1 exposes window.__curzor). Drives it like a
// learner: a request on Home opens the lesson, a question interrupts the
// concept and the lesson carries on, "next" goes from the concept straight to
// the quiz, one wrong answer gets the retry, the rest are answered right
// (graded offline, by keywords; the last one with a stop word in it, like
// "ಒಂದು ನಿಮಿಷ ಸಾಕು", which must be graded, not stop the lesson), and the
// skill card counts 0 steps. Practice
// again repeats the quiz. Throughout, the view never leaves the board and no
// step engine is created. Prints PASS/FAIL per check and saves
// scripts/out/shell-board-flow-<pack>-<lang>-*.png.
//
//   (build web, then start the server with no keys, CURZOR_WEB_DIST and CURZOR_PACKS_DIR set)
//   server/node_modules/.bin/tsx scripts/checks/shell-board-flow.ts --base http://127.0.0.1:3102 [--pack spreadsheet-sum] [--lang kn|hi|en]
//   --pack defaults to the first board-only pack the server lists.
//   CHROME_PATH, PUPPETEER_CORE_ENTRY as in shell-flow.ts.

import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { pickLocalized, type LanguageCode } from "../../shared/languages";
import type { PackSummary, SkillPack } from "../../shared/pack";
import type { ServerConfig } from "../../shared/protocol";
import { detectIntent, gradeAnswerOffline, normalizeSpeech, quizCommand } from "../../web/src/demo/intents";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const outputDirectory = path.join(projectRoot, "scripts", "out");
const chromePath = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const puppeteerEntry =
  process.env.PUPPETEER_CORE_ENTRY ?? "/Users/arunsanjay/Documents/Projects/clickly/curzor/canvas-web/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";

function argument(name: string): string | null {
  const index = process.argv.indexOf(name);
  return index >= 0 ? (process.argv[index + 1] ?? null) : null;
}
const base = (argument("--base") ?? "http://127.0.0.1:3102").replace(/\/$/, "");
const language = (argument("--lang") ?? "en") as LanguageCode;
const requestedPack = argument("--pack");

/** What a learner says on Home for each board-only pack (the Home chips' wording). */
const homeRequests: Record<string, Partial<Record<LanguageCode, string>>> = {
  "spreadsheet-sum": { en: "How do I total a column in Excel?", kn: "Excel ನಲ್ಲಿ SUM ಹೇಗೆ ಮಾಡೋದು?", hi: "Excel में SUM कैसे करें?" },
  "upi-payment": { en: "How do I check a UPI payment?", kn: "UPI payment ಹೇಗೆ check ಮಾಡೋದು?", hi: "UPI payment कैसे check करें?" },
  "interview-intro": { en: "How do I answer tell me about yourself?", kn: "Interview ನಲ್ಲಿ ನನ್ನ ಬಗ್ಗೆ ಹೇಗೆ ಹೇಳೋದು?", hi: "Interview में अपने बारे में क्या बोलूँ?" },
};
const nextWord: Record<LanguageCode, string> = { en: "next", kn: "mundhe", hi: "आगे", ta: "adutha", te: "tarvata" };
/** Wrong quiz answers: none may hold an accepted keyword (checked before use). */
const wrongAnswers: Record<LanguageCode, string[]> = {
  en: ["the moon is made of cheese", "my favourite fruit is a banana"],
  kn: ["ನನಗೆ ಬಾಳೆಹಣ್ಣು ತುಂಬಾ ಇಷ್ಟ", "ಆಕಾಶ ನೀಲಿ ಬಣ್ಣದಲ್ಲಿದೆ"],
  hi: ["मुझे केला बहुत पसंद है", "आसमान नीले रंग का होता है"],
  ta: ["the moon is made of cheese"],
  te: ["the moon is made of cheese"],
};

type ConsoleMessage = { type(): string; text(): string };
type Page = {
  setViewport(viewport: { width: number; height: number; deviceScaleFactor?: number }): Promise<void>;
  goto(url: string, options?: { waitUntil?: "load" | "domcontentloaded" | "networkidle0" | "networkidle2"; timeout?: number }): Promise<unknown>;
  on(event: "console", handler: (message: ConsoleMessage) => void): void;
  on(event: "pageerror", handler: (error: Error) => void): void;
  evaluate<Result, Argument = undefined>(pageFunction: (argument: Argument) => Result | Promise<Result>, argument?: Argument): Promise<Result>;
  evaluateOnNewDocument(script: string): Promise<unknown>;
  screenshot(options?: { path?: string }): Promise<Uint8Array>;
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
  pack: { id: string; app: string; practice?: unknown } | null;
  packs: { id: string; app: string; stepCount: number; category?: { en: string } }[];
  quiz: { index: number; total: number; attempts: number; correct: number; awaiting: boolean } | null;
  stats: { stepsDone: number; stepsTotal: number; stepsWithoutHelp: number; mistakesCaught: number; quizCorrect: number; quizTotal: number } | null;
  skillCardOpen: boolean;
  packsStatus: string;
  talk: string;
};
type DevSession = {
  getSnapshot(): Snapshot;
  subscribe(listener: () => void): () => void;
  submitText(text: string): void;
  startPack(id: string): Promise<void>;
  next(): void;
  carryOn(): void;
  practiceAgain(): void;
  setView(view: string): void;
  goHome(): void;
  devJump(target: "concept" | "practice" | "quiz" | "done"): Promise<void>;
  devShowSkillCard(stats: Record<string, number>): void;
  board: { summary(): { open: boolean; nodeNames: string[] } };
};
type Recorder = { views: string[]; phases: string[]; engineSeen: boolean };
type DevWindow = Window & { __curzor?: DevSession; __boardFlow?: Recorder };

const results: { name: string; passed: boolean }[] = [];
function check(name: string, passed: boolean, detail = ""): void {
  results.push({ name, passed });
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

/** "Enough" in each language: also a stop command ("ಸಾಕು", "बस"). */
const stopWords: Record<LanguageCode, string> = { en: "enough", kn: "ಸಾಕು", hi: "बस", ta: "போதும்", te: "చాలు" };
const scriptOf: Record<LanguageCode, RegExp> = { en: /^[\x00-\x7f]+$/, kn: /[\u0C80-\u0CFF]/, hi: /[\u0900-\u097F]/, ta: /[\u0B80-\u0BFF]/, te: /[\u0C00-\u0C7F]/ };

/**
 * A short right answer with the stop word in it ("ಒಂದು ನಿಮಿಷ ಸಾಕು"): on its own the
 * stop word stops the lesson, but next to an accepted keyword it is an answer.
 * Null when the question has no accepted keyword in the language's script short enough.
 */
function answerWithStopWord(question: SkillPack["quiz"]["questions"][number]): string | null {
  for (const keyword of question.acceptKeywords) {
    if (!scriptOf[language].test(keyword) || normalizeSpeech(keyword).split(" ").length > 3) continue;
    const text = `${keyword} ${stopWords[language]}`;
    if (detectIntent(text) === "stop" && gradeAnswerOffline(question, text) === "correct" && quizCommand(question, text) === null) return text;
  }
  return null;
}

/** A wrong answer for the question: graded wrong offline, and an answer rather than a command. */
function wrongAnswerFor(question: SkillPack["quiz"]["questions"][number]): string {
  const candidates = wrongAnswers[language] ?? wrongAnswers.en;
  const usable = candidates.find((text) => gradeAnswerOffline(question, text) === "wrong" && detectIntent(text) === "question");
  if (!usable) throw new Error(`no wrong answer for ${question.id} in ${language} grades wrong`);
  return usable;
}

async function main(): Promise<void> {
  await mkdir(outputDirectory, { recursive: true });

  // The server: keyless (so quiz answers are graded offline), and the pack is board-only.
  const config = await getJson<ServerConfig>(`${base}/api/config`);
  check("the server has no AI key (offline grading)", config.llm.ready === false, config.llm.message);
  const summaries = await getJson<PackSummary[]>(`${base}/api/packs`);
  const summary = requestedPack ? summaries.find((candidate) => candidate.id === requestedPack) : summaries.find((candidate) => candidate.app === "none");
  if (!summary) throw new Error(requestedPack ? `the server has no pack "${requestedPack}"` : "the server lists no board-only pack");
  check("the pack summary is board-only: app none, 0 steps, a category", summary.app === "none" && summary.stepCount === 0 && Boolean(summary.category?.en), JSON.stringify({ app: summary.app, stepCount: summary.stepCount, category: summary.category }));
  const pack = await getJson<SkillPack>(`${base}/api/packs/${encodeURIComponent(summary.id)}`);
  check("the pack has no practice", pack.practice === undefined);
  const suffix = `${pack.id}-${language}`;
  const shot = async (page: Page, name: string) => {
    await page.screenshot({ path: path.join(outputDirectory, `shell-board-flow-${suffix}-${name}.png`) });
  };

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
    // Captions only, at the quick check pace: the lesson is paced by text length, not by a voice.
    await page.evaluateOnNewDocument("try { localStorage.setItem('curzor.voiceOn', '0'); } catch {}");
    await page.evaluateOnNewDocument("window.__curzorFastCaptions = true");
    // tsx (esbuild) may wrap functions sent to the page in __name(); the page needs it too.
    await page.evaluateOnNewDocument("window.__name = (target) => target");
    await page.goto(`${base}/?debug=1&lang=${language}`, { waitUntil: "networkidle0", timeout: 30000 });

    // Record every view and phase the session goes through, and whether a step engine ever exists.
    await page.evaluate(async () => {
      const devWindow = window as DevWindow;
      for (let tries = 0; tries < 100 && !devWindow.__curzor; tries++) await new Promise((resolve) => setTimeout(resolve, 50));
      const session = devWindow.__curzor!;
      const recorder: Recorder = { views: [], phases: [], engineSeen: false };
      devWindow.__boardFlow = recorder;
      // Anonymous on purpose: tsx names named functions with a helper the page doesn't have.
      session.subscribe(() => {
        const state = session.getSnapshot();
        if (state.screen !== "learn") return;
        if (recorder.views.at(-1) !== state.view) recorder.views.push(state.view);
        if (recorder.phases.at(-1) !== state.phase) recorder.phases.push(state.phase);
        if ((session as unknown as { engine: unknown }).engine) recorder.engineSeen = true;
      });
    });
    const snapshot = () => page.evaluate(() => (window as DevWindow).__curzor!.getSnapshot());
    const recorder = () => page.evaluate(() => (window as DevWindow).__boardFlow!);
    const waitFor = async (label: string, predicate: (state: Snapshot) => boolean, timeoutMs = 30000): Promise<Snapshot> => {
      const deadline = Date.now() + timeoutMs;
      let state = await snapshot();
      while (Date.now() < deadline) {
        if (predicate(state)) return state;
        await sleep(150);
        state = await snapshot();
      }
      check(`wait: ${label}`, false, `phase=${state.phase} view=${state.view} caption="${state.caption.slice(0, 80)}"`);
      return state;
    };
    const say = (text: string) => page.evaluate((value) => (window as DevWindow).__curzor!.submitText(value), text);

    let state = await waitFor("packs ready", (current) => current.packsStatus === "ready", 15000);
    const listed = state.packs.find((candidate) => candidate.id === pack.id);
    check("Home lists the pack with app none, 0 steps and its category", listed?.app === "none" && listed.stepCount === 0 && listed.category?.en === pack.category.en, JSON.stringify({ app: listed?.app, stepCount: listed?.stepCount, category: listed?.category?.en }));

    // 1. A request on Home opens the lesson (routing by the packs' triggers).
    const request = homeRequests[pack.id]?.[language];
    if (request) await say(request);
    else await page.evaluate((id) => (window as DevWindow).__curzor!.startPack(id), pack.id);
    state = await waitFor("lesson opens", (current) => current.screen === "learn" && current.pack !== null, 10000);
    check(request ? `"${request}" opens ${pack.id}` : `${pack.id} opens`, state.pack?.id === pack.id, state.pack?.id ?? "no pack");
    check("no steps in a board-only lesson", state.steps.length === 0);
    state = await waitFor("concept starts", (current) => current.phase === "concept", 30000);
    check("intro leads into the concept on the board", state.phase === "concept" && state.view === "board");

    // 2. A question interrupts the concept; the prepared answer plays, then the lesson carries on.
    await sleep(1500);
    const nodesBefore = await page.evaluate(() => (window as DevWindow).__curzor!.board.summary().nodeNames.length);
    const faqProbe = pack.faq[0] ? pack.faq[0].keywords.slice(0, 2).join(" ") : null;
    if (faqProbe) {
      await say(faqProbe);
      state = await waitFor("carry on offered after the answer", (current) => current.canCarryOn, 30000);
      check("an interrupting question is answered and carry on is offered", state.canCarryOn, `asked "${faqProbe}", caption="${state.caption.slice(0, 60)}"`);
      await shot(page, "interrupt");
      await page.evaluate(() => (window as DevWindow).__curzor!.carryOn());
    }
    state = await waitFor("concept finishes and waits for next", (current) => current.waitingForNext, 90000);
    const nodesAfter = await page.evaluate(() => (window as DevWindow).__curzor!.board.summary().nodeNames.length);
    check("the concept drew the board", nodesAfter >= 3 && nodesAfter >= nodesBefore, `${nodesBefore} → ${nodesAfter} nodes`);
    check("Curzor waits for next after the concept, still on the board", state.phase === "concept" && state.view === "board");
    await shot(page, "board");

    // 3. "Next" goes straight to the quiz (never practice).
    await say(nextWord[language]);
    state = await waitFor("quiz starts", (current) => current.phase === "quiz", 15000);
    check("next goes from the concept straight to the quiz", state.phase === "quiz" && state.view === "board" && !state.waitingForNext);

    // 4. Quiz, graded offline: a wrong answer gets a hint and a retry; every question is then answered right.
    const questions = pack.quiz.questions;
    for (let index = 0; index < questions.length; index++) {
      const question = questions[index];
      state = await waitFor(`question ${index + 1} asked`, (current) => current.quiz?.index === index && current.quiz.awaiting, 40000);
      if (index === 0) {
        await say(wrongAnswerFor(question));
        state = await waitFor("retry asked", (current) => current.quiz?.attempts === 1 && current.quiz.awaiting, 40000);
        check("a wrong answer gets a hint and another try", state.quiz?.attempts === 1 && state.quiz.index === 0);
        await shot(page, "quiz-retry");
      }
      const last = index === questions.length - 1;
      const withStopWord = last && index > 0 ? answerWithStopWord(question) : null;
      const answer = withStopWord ?? pickLocalized(question.idealAnswer, language);
      await say(answer);
      if (!last) {
        state = await waitFor(`question ${index + 2} follows`, (current) => current.quiz?.index === index + 1, 40000);
        check(`answer ${index + 1} graded right offline`, state.quiz?.correct === index + 1, `"${answer.slice(0, 50)}"`);
      } else if (withStopWord) {
        state = await waitFor("the answer with a stop word is graded", (current) => current.quiz?.correct === questions.length || current.skillCardOpen, 40000);
        check(`"${withStopWord}" is graded as the answer, not a stop`, state.quiz?.correct === questions.length, `correct=${state.quiz?.correct} phase=${state.phase}`);
      }
    }

    // 5. The skill card, with 0 steps.
    state = await waitFor("skill card", (current) => current.skillCardOpen, 40000);
    check("the lesson ends with the skill card", state.phase === "done" && state.skillCardOpen);
    const stats = state.stats;
    check(
      "skill card stats: 0 steps, every question right",
      stats?.stepsTotal === 0 && stats.stepsDone === 0 && stats.stepsWithoutHelp === 0 && stats.mistakesCaught === 0 && stats.quizCorrect === questions.length && stats.quizTotal === questions.length,
      JSON.stringify(stats),
    );
    await sleep(900);
    await shot(page, "done");

    // 6. The board all the way: never the practice view, never a step engine.
    let record = await recorder();
    check("the view never left the board", !record.views.includes("practice"), record.views.join(" → "));
    check("phases went intro → concept → quiz → done", record.phases.join(",") === "intro,concept,quiz,done", record.phases.join(" → "));
    check("no step engine was created", !record.engineSeen);

    // 7. Practice again repeats the quiz on the board; the Hisaab view can't be opened.
    await page.evaluate(() => (window as DevWindow).__curzor!.practiceAgain());
    state = await waitFor("quiz again", (current) => current.phase === "quiz" && !current.skillCardOpen, 8000);
    check("Practice again goes back to the quiz", state.phase === "quiz" && state.view === "board" && state.steps.length === 0);
    await page.evaluate(() => (window as DevWindow).__curzor!.setView("practice"));
    state = await snapshot();
    check("the Hisaab view can't be opened in a board-only lesson", state.view === "board");
    record = await recorder();
    check("still never practice, never an engine", !record.views.includes("practice") && !record.engineSeen);

    // 8. The dev shortcuts on a board-only pack: "practice" opens the quiz, "done" the skill card with 0 steps.
    await page.evaluate(() => (window as DevWindow).__curzor!.devJump("practice"));
    state = await snapshot();
    check("devJump(practice) opens the quiz", state.phase === "quiz" && state.view === "board", `${state.phase} ${state.view}`);
    await page.evaluate(() => (window as DevWindow).__curzor!.devJump("quiz"));
    state = await snapshot();
    check("devJump(quiz) opens the quiz", state.phase === "quiz" && state.view === "board", `${state.phase} ${state.view}`);
    await page.evaluate(() => (window as DevWindow).__curzor!.devJump("done"));
    state = await snapshot();
    check("devJump(done) shows the skill card with 0 steps", state.phase === "done" && state.skillCardOpen && state.stats?.stepsTotal === 0, JSON.stringify(state.stats));
    await page.evaluate(() => (window as DevWindow).__curzor!.devShowSkillCard({ quizCorrect: 1 }));
    state = await snapshot();
    check("devShowSkillCard works with 0 steps", state.skillCardOpen && state.stats?.stepsTotal === 0 && state.stats.quizCorrect === 1, JSON.stringify(state.stats));
    record = await recorder();
    check("the dev shortcuts never open practice or an engine", !record.views.includes("practice") && !record.engineSeen);
    await page.evaluate(() => (window as DevWindow).__curzor!.goHome());
    state = await waitFor("home again", (current) => current.screen === "home", 3000);
    check("Home ends the lesson", state.screen === "home");
  } finally {
    await browser.close();
  }
  const relevant = errors.filter((error) => !/favicon|Failed to load resource/.test(error));
  check("no page errors", relevant.length === 0, relevant.slice(0, 5).join(" | "));
  const failed = results.filter((result) => !result.passed).length;
  console.log(`\n${pack.id} (${language}): ${results.length - failed}/${results.length} passed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
