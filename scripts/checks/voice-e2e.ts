// Real voice path, end to end, in Chrome: a WAV file plays as the microphone
// (Chrome's fake capture device), Space is held like a learner holding
// push-to-talk, the app records 16 kHz WAV, the server transcribes it, and the
// session must start the GST lesson and speak its first lines through /api/tts.
//
//   server/node_modules/.bin/tsx scripts/checks/voice-e2e.ts <port> <question.wav> [lang]
// The server on <port> needs a speech provider (SARVAM_API_KEY or ELEVENLABS_API_KEY).
// The WAV must be plain PCM16 (format 1) with no extra chunks; pad it with a little silence.

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const [portArgument, wavArgument, languageArgument] = process.argv.slice(2);
const port = Number(portArgument ?? 3001);
const wavPath = path.resolve(wavArgument ?? "question.wav");
const language = languageArgument ?? "kn";
const chromePath = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const puppeteerEntry =
  process.env.PUPPETEER_CORE_ENTRY ?? "/Users/arunsanjay/Documents/Projects/clickly/curzor/canvas-web/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";
const outputDirectory = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "out");

type Snapshot = { screen: string; phase: string; talk: string; caption: string; lastUtterance?: string | null; [key: string]: unknown };

async function main(): Promise<void> {
  const puppeteer = (await import(pathToFileURL(puppeteerEntry).href)).default;
  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      `--use-file-for-fake-audio-capture=${wavPath}%noloop`,
      "--autoplay-policy=no-user-gesture-required",
      // The audio service's sandbox can't read the WAV file (the fake mic then records silence).
      "--no-sandbox",
      "--disable-features=AudioServiceOutOfProcess,AudioServiceSandbox",
      "--window-size=1440,900",
    ],
  });
  const ttsRequests: string[] = [];
  const sttResponses: string[] = [];
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    page.on("response", async (response: { url(): string; status(): number; text(): Promise<string> }) => {
      if (response.url().includes("/api/tts")) ttsRequests.push(String(response.status()));
      if (response.url().includes("/api/stt")) sttResponses.push(`${response.status()} ${await response.text().catch(() => "")}`);
    });
    page.on("pageerror", (error: Error) => console.log("PAGE ERROR", error.message));
    await page.goto(`http://127.0.0.1:${port}/?debug=1&lang=${language}`, { waitUntil: "networkidle0", timeout: 30000 });
    const snapshot = (): Promise<Snapshot> => page.evaluate(() => (window as unknown as { __curzor: { getSnapshot(): Snapshot } }).__curzor.getSnapshot());
    // A first gesture unlocks audio, as a learner's first click would.
    await page.mouse.click(5, 5);
    await page.keyboard.down("Space");
    await new Promise((resolve) => setTimeout(resolve, 3600));
    await page.keyboard.up("Space");
    let state = await snapshot();
    for (let waited = 0; waited < 20000 && state.screen !== "learn"; waited += 500) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      state = await snapshot();
    }
    console.log("stt responses:", sttResponses);
    console.log("after speaking:", JSON.stringify({ screen: state.screen, phase: state.phase, talk: state.talk, caption: state.caption, lastUtterance: state.lastUtterance }));
    await new Promise((resolve) => setTimeout(resolve, 9000));
    state = await snapshot();
    console.log("9 s later:", JSON.stringify({ screen: state.screen, phase: state.phase, talk: state.talk, caption: state.caption }));
    console.log("tts responses:", ttsRequests.length, ttsRequests.slice(0, 8));
    await page.screenshot({ path: path.join(outputDirectory, `voice-e2e-${language}.png`) });
    const passed = sttResponses.some((line) => line.startsWith("200")) && state.screen === "learn" && ttsRequests.some((status) => status === "200");
    console.log(passed ? "PASS voice end to end" : "FAIL voice end to end");
    process.exitCode = passed ? 0 : 1;
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
