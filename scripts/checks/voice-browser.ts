// Headless Chrome check of the voice modules through web/harness/voice.html:
// capture (server STT path with Chrome's fake mic, browser recognition with a
// scripted recognizer, mic refused, neither available), speech (server audio,
// browser voices, the "never another language's voice" rule, Chrome's
// dropped-utterance and missing-end bugs, silent pacing, stopAll, the autoplay
// unlock) and the turn player end to end.
//
// Starts vite on :5182 (unless something already serves it) and stops it after.
//   server/node_modules/.bin/tsx scripts/checks/voice-browser.ts

import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const webDirectory = path.join(projectDirectory, "web");
const port = 5182;
const harnessUrl = `http://localhost:${port}/harness/voice.html`;
const chromePath = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const puppeteerPath = process.env.PUPPETEER_CORE ?? "/Users/arunsanjay/Documents/Projects/clickly/curzor/canvas-web/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";

// The parts of puppeteer-core used here (it's loaded from another project, untyped).
type Page = {
  goto(url: string, options?: { waitUntil?: string; timeout?: number }): Promise<unknown>;
  evaluate(expression: string): Promise<unknown>;
  waitForFunction(expression: string, options?: { timeout?: number }): Promise<unknown>;
  click(selector: string): Promise<void>;
  on(event: string, handler: (value: { type?: () => string; text?: () => string; message?: string }) => void): void;
  close(): Promise<void>;
};
type Browser = { newPage(): Promise<Page>; close(): Promise<void> };
type Puppeteer = { launch(options: { executablePath: string; headless: boolean; args: string[] }): Promise<Browser> };

let failures = 0;
let passes = 0;
function check(name: string, condition: boolean, detail?: unknown): void {
  if (condition) passes += 1;
  else failures += 1;
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
}
function info(name: string, detail: unknown): void {
  console.log(`INFO  ${name} — ${JSON.stringify(detail)}`);
}
const wait = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
const harness = (page: Page, call: string) => page.evaluate(`window.voiceHarness.${call}`);
const json = (value: unknown) => JSON.stringify(value);

async function serving(): Promise<boolean> {
  try {
    const response = await fetch(harnessUrl);
    return response.ok;
  } catch {
    return false;
  }
}

async function startVite(): Promise<ChildProcess | null> {
  if (await serving()) {
    console.log(`(using the server already on :${port})`);
    return null;
  }
  const vite = spawn(path.join(webDirectory, "node_modules/.bin/vite"), ["--port", String(port), "--strictPort"], { cwd: webDirectory, stdio: "ignore" });
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (await serving()) return vite;
    await wait(250);
  }
  vite.kill();
  throw new Error(`vite didn't start on :${port}`);
}

async function openHarness(browser: Browser, query: string, errors: string[]): Promise<Page> {
  const page = await browser.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror ${error.message ?? ""}`));
  page.on("console", (message) => {
    if (message.type?.() === "error") errors.push(`console ${message.text?.() ?? ""}`);
  });
  await page.goto(`${harnessUrl}${query}`, { waitUntil: "load", timeout: 30000 });
  await page.waitForFunction("window.voiceHarness && window.voiceHarness.ready === true", { timeout: 30000 });
  return page;
}

type SpeakResult = { outcome: string; ms: number; mode: string };
type Spoken = { text: string; voice: string | null }[];
type TurnRun = {
  result: { interrupted: boolean; fullText: string; spokenText: string };
  captions: { at: number; text: string }[];
  actions: { at: number; action: string }[];
  heldBack: string;
  ms: number;
};
type WavInfo = { riff: boolean; sampleRate: number; channels: number; bitsPerSample: number; durationMs: number; bytes: number };
type CaptureRun = {
  result: { text: string; language: string | null; source: string; error?: string };
  startError: string | null;
  startMs: number;
  stopMs: number;
  listening: boolean;
  listeningAfter: boolean;
  levels: number[];
  partials: string[];
  sttRequests: { language: string; contentType: string; wav: WavInfo }[];
};
type AudioSpy = { bufferStarts: number; elementPlays: number; elementPlaysRejected: number };

async function main(): Promise<void> {
  const puppeteer = ((await import(puppeteerPath)) as { default: Puppeteer }).default;
  const vite = await startVite();
  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  });
  const errors: string[] = [];
  try {
    // ── A. Real browser voices, fake server ─────────────────────────────────
    console.log("\n# modules, voices, server audio, capture (?mock=1)");
    const page = await openHarness(browser, "?mock=1", errors);
    const loaded = (await harness(page, "info()")) as { modules: Record<string, boolean>; hasAudioWorklet: boolean; hasSpeechSynthesis: boolean };
    check("capture, speech and turn player modules load in the browser", Object.values(loaded.modules).every(Boolean), loaded.modules);
    const voices = (await harness(page, "listVoices()")) as { name: string; lang: string; localService: boolean }[];
    check("the browser's voice list is read (speechSynthesis.getVoices)", Array.isArray(voices), voices.length);
    info("voices in headless Chrome", { count: voices.length, indian: voices.filter((voice) => /-IN$/i.test(voice.lang)).map((voice) => `${voice.name} (${voice.lang})`) });
    info("voice picked per language (null = captions only)", await harness(page, "pickedVoices()"));

    // The real engine with the real voices (macOS voices in headless Chrome): informational.
    await harness(page, `setSettings({ serverTts: false, voiceOn: true })`);
    info("real speechSynthesis, Kannada", await harness(page, `speakSentence("ಸರಿ, ಮುಂದೆ ಹೋಗೋಣ.", "kn")`));
    info("real speechSynthesis, Hindi", await harness(page, `speakSentence("ठीक है, आगे चलते हैं।", "hi")`));

    await harness(page, `setSettings({ serverTts: true, voiceOn: true, language: "en" })`);
    const spyBefore = (await harness(page, "audioSpy()")) as AudioSpy;
    const serverSentence = (await harness(page, `speakSentence("A shop sells to a customer.", "en")`)) as SpeakResult;
    const spyAfter = (await harness(page, "audioSpy()")) as AudioSpy;
    check("server TTS: the audio plays through the AudioContext to its end", serverSentence.outcome === "ended" && serverSentence.mode === "server" && spyAfter.bufferStarts === spyBefore.bufferStarts + 1, { serverSentence, spyAfter });
    check("…for as long as the audio lasts (27 chars × 40 ms tone ≈ 1080 ms)", serverSentence.ms >= 1000 && serverSentence.ms < 1800, serverSentence.ms);
    const stopped = (await harness(page, `speakSentence("This sentence is going to be stopped part of the way through.", "en", 400)`)) as SpeakResult;
    check("stopAll stops server audio at once (play resolves interrupted)", stopped.outcome === "interrupted" && stopped.ms < 700, stopped);

    const serverTurn = (await harness(
      page,
      `playTurn("[[show:board]] A shop sells to a customer. [[draw:node shop|Shop]] The price is ₹1,000.00 plus GST. [[draw:node gst|GST 18%]] Same state means CGST and SGST.", "en")`,
    )) as TurnRun;
    const ttsRequests = (await page.evaluate("window.voiceHarness.mockServer.ttsRequests.length")) as number;
    check("turn with server TTS: every sentence fetched once", ttsRequests === 2 + 3, ttsRequests);
    check(
      "turn with server TTS: actions in step (show at once, each draw at the next sentence)",
      json(serverTurn.actions.map((entry) => entry.action)) === json(["show board", "[[draw:node shop|Shop]]", "[[draw:node gst|GST 18%]]"]) &&
        serverTurn.actions[0].at < 100 &&
        serverTurn.actions[1].at >= serverTurn.captions[1].at - 5 &&
        serverTurn.actions[1].at >= 900,
      { actions: serverTurn.actions, captions: serverTurn.captions.map((caption) => caption.at) },
    );
    const interruptedTurn = (await harness(page, `playTurn("One sentence first. [[draw:node a|A]] A second sentence follows. [[draw:node b|B]] And a third.", "en", true, 1000)`)) as TurnRun;
    check(
      "interrupting a turn: finished at once, unreached markers held back",
      interruptedTurn.result.interrupted && interruptedTurn.ms < 1200 && interruptedTurn.heldBack.startsWith("A second sentence follows. [[draw:node b|B]]"),
      { ms: interruptedTurn.ms, heldBack: interruptedTurn.heldBack, actions: interruptedTurn.actions },
    );

    await harness(page, `setSettings({ serverStt: true, language: "kn" })`);
    const recorded = (await harness(page, "capture(1200)")) as CaptureRun;
    const wav = recorded.sttRequests[recorded.sttRequests.length - 1]?.wav;
    check("server STT: start() opens the mic and listens", recorded.startError === null && recorded.listening, { startError: recorded.startError, startMs: recorded.startMs });
    check("server STT: the transcript comes back", recorded.result.source === "server" && recorded.result.text === "GST bill hege maadodu" && !recorded.listeningAfter, recorded.result);
    check(
      "server STT: uploads a 16 kHz mono 16-bit WAV of the held time (+150 ms tail)",
      !!wav && wav.riff && wav.sampleRate === 16000 && wav.channels === 1 && wav.bitsPerSample === 16 && wav.durationMs >= 1150 && wav.durationMs <= 1700,
      wav,
    );
    const sttCall = recorded.sttRequests[recorded.sttRequests.length - 1];
    check("server STT: lang=kn, Content-Type audio/wav", sttCall?.language === "kn" && sttCall.contentType === "audio/wav", sttCall);
    const peak = Math.max(0, ...recorded.levels);
    check("level meter reports about 20 times a second while listening", recorded.levels.length >= 18 && recorded.levels.length <= 32, recorded.levels.length);
    check("level meter moves with Chrome's fake mic (a beep) and ends at 0", peak > 0.05 && recorded.levels[recorded.levels.length - 1] === 0, { peak, last: recorded.levels[recorded.levels.length - 1] });
    check("the mic is released after the utterance (no live tracks)", ((await harness(page, "liveMicTracks()")) as number) === 0);
    const constraints = (await harness(page, "micConstraints()")) as { audio?: Record<string, boolean> }[];
    check("mic opened with echo cancellation, noise suppression and auto gain", constraints.length > 0 && json(constraints[0].audio) === json({ echoCancellation: true, noiseSuppression: true, autoGainControl: true }), constraints[0]);
    const quick = (await harness(page, "capture(100)")) as CaptureRun;
    check("a quick tap is too_short (nothing uploaded)", quick.result.error === "too_short" && quick.result.source === "none" && quick.sttRequests.length === recorded.sttRequests.length, quick.result);
    // Escape (or a typed message) right after pressing talk cancels while getUserMedia is still pending.
    const cancelRace = (await page.evaluate(`(async () => {
      const { createVoiceCapture } = await import("/src/voice/capture.ts");
      const capture = createVoiceCapture({ getLanguage: () => "kn", serverSttReady: () => true });
      const settle = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
      const before = window.voiceHarness.liveMicTracks();
      const opening = capture.start().catch((error) => String(error));
      capture.cancel();
      const started = await opening;
      await settle(300);
      const afterCancel = window.voiceHarness.liveMicTracks();
      const openingAgain = capture.start().catch((error) => String(error));
      const stopping = capture.stop();
      capture.cancel();
      const stopped = await stopping;
      await openingAgain;
      await settle(300);
      const afterStopThenCancel = window.voiceHarness.liveMicTracks();
      return { before, started: started ?? null, afterCancel, afterStopThenCancel, stopped: stopped.error ?? null, listening: capture.isListening };
    })()`)) as { before: number; started: string | null; afterCancel: number; afterStopThenCancel: number; stopped: string | null; listening: boolean };
    check("cancel while the mic is still opening: the mic is released (no live tracks)", cancelRace.started === null && cancelRace.afterCancel === cancelRace.before, cancelRace);
    check(
      "…stop, then cancel, while it opens: released too, and the result is cancelled",
      cancelRace.afterStopThenCancel === cancelRace.before && cancelRace.stopped === "cancelled" && !cancelRace.listening,
      cancelRace,
    );

    await harness(page, `setSettings({ serverStt: false })`);
    const recognizer = (await page.evaluate("window.__recognition = window.voiceHarness.installFakeRecognition({ endsItselfAfterFirstRun: true })")) as { instances: number };
    const heard = (await harness(page, "capture(700)")) as CaptureRun;
    const recognitionStats = (await page.evaluate("window.__recognition")) as { instances: number; languages: string[] };
    check("browser recognition: final + live words, kn-IN", heard.result.source === "browser" && heard.result.text === "GST bill hege maadodu" && recognitionStats.languages[0] === "kn-IN", { result: heard.result, recognitionStats });
    check("browser recognition: live partials while listening", heard.partials.includes("GST") && heard.partials.some((partial) => partial.startsWith("GST bill hege")), heard.partials);
    check("browser recognition: restarted when Chrome ended it mid-hold", recognitionStats.instances === 2, recognitionStats.instances);
    check("browser recognition: also drives the level meter (separate mic stream)", Math.max(0, ...heard.levels) > 0.05, Math.max(0, ...heard.levels));
    check("browser recognition: meter mic released afterwards", ((await harness(page, "liveMicTracks()")) as number) === 0);
    void recognizer;

    await harness(page, "removeRecognition()");
    const unsupported = (await harness(page, "capture(200)")) as CaptureRun;
    check("neither server STT nor recognition: start resolves, stop says not_supported", unsupported.startError === null && unsupported.result.error === "not_supported", unsupported.result);

    await harness(page, `setSettings({ serverStt: true })`);
    await harness(page, "denyMicrophone()");
    const denied = (await harness(page, "capture(100)")) as CaptureRun;
    check("mic permission refused: start() rejects mic_denied", denied.startError === "mic_denied" && !denied.listening, { startError: denied.startError, result: denied.result });
    await page.close();

    // ── B. Scripted speechSynthesis with only Hindi and Indian-English voices ─
    console.log("\n# browser voices (?synth=fake&voices=hi-IN,en-IN)");
    const fake = await openHarness(browser, "?mock=1&synth=fake&voices=hi-IN,en-IN", errors);
    check("browser mode", ((await harness(fake, `setSettings({ serverTts: false, voiceOn: true })`)) as string) === "browser");
    const kannada = "ಈಗ Sales Invoice ಮೇಲೆ click ಮಾಡಿ.";
    const kannadaRun = (await harness(fake, `speakSentence(${json(kannada)}, "kn")`)) as SpeakResult;
    const spokenAfterKannada = (await harness(fake, "fakeSpoken()")) as Spoken;
    check("a Kannada sentence is never given to a Hindi or English voice", !spokenAfterKannada.some((entry) => entry.text === kannada), spokenAfterKannada);
    check(`…it is paced silently instead (${kannadaRun.ms} ms ≈ 65 ms × ${kannada.length} chars)`, kannadaRun.outcome === "ended" && kannadaRun.ms >= kannada.length * 65 - 30 && kannadaRun.ms < kannada.length * 65 + 400, kannadaRun);
    const hindi = "अब Sales Invoice खोलिए।";
    const hindiRun = (await harness(fake, `speakSentence(${json(hindi)}, "hi")`)) as SpeakResult;
    const spokenHindi = ((await harness(fake, "fakeSpoken()")) as Spoken).find((entry) => entry.text === hindi);
    check("a Hindi sentence is spoken by the hi-IN voice to its end", hindiRun.outcome === "ended" && spokenHindi?.voice === "Fake hi-IN", { hindiRun, spokenHindi });
    await harness(fake, `speakSentence("Super!", "kn")`);
    const spokenLatin = ((await harness(fake, "fakeSpoken()")) as Spoken).find((entry) => entry.text === "Super!");
    check("Latin text in a Kannada turn uses Indian English", spokenLatin?.voice === "Fake en-IN", spokenLatin);

    const kannadaTurn = (await harness(fake, `playTurn("ಇದು GST ಬಿಲ್. [[draw:node shop|Shop]] ಈಗ [[point:dash.sales-invoice|Sales Invoice]] **Sales Invoice** ಮೇಲೆ click ಮಾಡಿ.", "kn")`)) as TurnRun;
    const captionGap = kannadaTurn.captions[1].at - kannadaTurn.captions[0].at;
    check(
      "no-voice turn: captions flow at reading pace, actions with their sentences",
      kannadaTurn.captions.length === 2 &&
        captionGap >= "ಇದು GST ಬಿಲ್.".length * 65 &&
        json(kannadaTurn.actions.map((entry) => entry.action)) === json(["[[draw:node shop|Shop]]", "point dash.sales-invoice (Sales Invoice)"]) &&
        kannadaTurn.actions[0].at >= kannadaTurn.captions[1].at - 5,
      { captions: kannadaTurn.captions, actions: kannadaTurn.actions },
    );
    check("…and the spoken text has no markdown", kannadaTurn.result.spokenText === "ಇದು GST ಬಿಲ್. ಈಗ Sales Invoice ಮೇಲೆ click ಮಾಡಿ.", kannadaTurn.result.spokenText);

    await harness(fake, `setSettings({ serverTts: true })`);
    await fake.evaluate("window.voiceHarness.mockServer.ttsStatus = 503");
    const fallback = (await harness(fake, `speakSentence("नमस्ते, चलिए शुरू करते हैं।", "hi")`)) as SpeakResult;
    const spokenFallback = ((await harness(fake, "fakeSpoken()")) as Spoken).find((entry) => entry.text === "नमस्ते, चलिए शुरू करते हैं।");
    check("server TTS answers 503 → that sentence uses the browser voice", fallback.outcome === "ended" && spokenFallback?.voice === "Fake hi-IN", { fallback, spokenFallback });
    await harness(fake, `setSettings({ serverTts: false })`);

    await harness(fake, `setFakeSynthBehaviour("no-start")`);
    const dropped = (await harness(fake, `speakSentence("Dropped without a sound.", "en")`)) as SpeakResult;
    check("Chrome drops an utterance (no start event): gives up after 3 s, no hang", dropped.outcome === "ended" && dropped.ms >= 2900 && dropped.ms < 4200, dropped);
    await harness(fake, `setFakeSynthBehaviour("no-end")`);
    const noEnd = (await harness(fake, `speakSentence("Never ends.", "en")`)) as SpeakResult;
    check("a voice that never fires end: the watchdog moves on (~4 s)", noEnd.outcome === "ended" && noEnd.ms >= 3900 && noEnd.ms < 5500, noEnd);
    await harness(fake, `setFakeSynthBehaviour("normal")`);
    const cut = (await harness(fake, `speakSentence("यह एक लंबा वाक्य है जिसे बीच में ही रोक दिया जाएगा ताकि हम देख सकें।", "hi", 150)`)) as SpeakResult;
    check("stopAll cuts browser speech at once", cut.outcome === "interrupted" && cut.ms < 400, cut);
    check("voice off → silent mode", ((await harness(fake, `setSettings({ voiceOn: false })`)) as string) === "silent");
    const spokenCount = ((await harness(fake, "fakeSpoken()")) as Spoken).length;
    const muted = (await harness(fake, `speakSentence("Hello there.", "en")`)) as SpeakResult;
    check("voice off: nothing spoken, held ~900 ms", muted.outcome === "ended" && muted.ms >= 880 && muted.ms < 1300 && ((await harness(fake, "fakeSpoken()")) as Spoken).length === spokenCount, muted);
    await fake.close();

    // ── C. No speechSynthesis at all ──────────────────────────────────────────
    console.log("\n# no speechSynthesis (?synth=none)");
    const none = await openHarness(browser, "?mock=1&synth=none", errors);
    await harness(none, `setSettings({ serverTts: false, voiceOn: true })`);
    const noneInfo = (await harness(none, "info()")) as { mode: string; hasSpeechSynthesis: boolean };
    check("without speechSynthesis (and no server TTS) the mode is silent", noneInfo.mode === "silent" && !noneInfo.hasSpeechSynthesis, noneInfo);
    const paced = (await harness(none, `playTurn("One short line. [[show:practice]] Then a second, longer line to read.", "en")`)) as TurnRun;
    const expectedSilent = Math.max(900, "One short line.".length * 65) + Math.max(900, "Then a second, longer line to read.".length * 65);
    check(`silent turn: paced for reading (${paced.ms} ms ≈ ${expectedSilent} ms) with the action between`, paced.ms >= expectedSilent - 40 && paced.ms < expectedSilent + 500 && paced.actions.length === 1 && paced.captions.length === 2, paced);
    const readable = (await harness(none, `playTurn("One short line. Then a second, longer line to read.", "en", false)`)) as TurnRun;
    const expectedReadable = Math.max(900, "One short line.".length * 65) + Math.max(900, "Then a second, longer line to read.".length * 65);
    check(
      `speak:false (voice off): each caption held for reading (${readable.ms} ms ≈ ${expectedReadable} ms)`,
      readable.ms >= expectedReadable - 40 && readable.ms < expectedReadable + 500 && readable.captions.length === 2,
      readable.ms,
    );
    // The automated lesson checks page through captions fast with window.__curzorFastCaptions = true.
    await none.evaluate("window.__curzorFastCaptions = true");
    const fast = (await harness(none, `playTurn("One short line. Then a second, longer line to read.", "en", false)`)) as TurnRun;
    await none.evaluate("delete window.__curzorFastCaptions");
    check(`speak:false with window.__curzorFastCaptions: ~14 characters per 100 ms (${fast.ms} ms)`, fast.ms >= 1400 && fast.ms < 1900, fast.ms);
    await none.close();
  } finally {
    await browser.close();
  }

  // ── D. Autoplay unlock (a browser with Chrome's normal autoplay policy) ────
  console.log("\n# autoplay unlock");
  const strictBrowser = await puppeteer.launch({ executablePath: chromePath, headless: true, args: [] });
  try {
    const page = await openHarness(strictBrowser, "?mock=1&synth=fake&voices=en-IN", errors);
    await harness(page, `setSettings({ serverTts: true, voiceOn: true })`);
    const beforeGesture = (await harness(page, `speakSentence("Before any gesture.", "en")`)) as SpeakResult;
    const spyBefore = (await harness(page, "audioSpy()")) as AudioSpy;
    check("before any gesture a sentence still ends (blocked audio falls back, no hang)", beforeGesture.outcome === "ended", beforeGesture);
    info("before the gesture", { beforeGesture, spyBefore });
    await page.click("#unlock");
    await wait(100);
    const afterGesture = (await harness(page, `speakSentence("After the gesture.", "en")`)) as SpeakResult;
    const spyAfter = (await harness(page, "audioSpy()")) as AudioSpy;
    check("after unlockAudio() on a click, server audio plays through the AudioContext", afterGesture.outcome === "ended" && spyAfter.bufferStarts === spyBefore.bufferStarts + 1, { afterGesture, spyAfter });
  } finally {
    await strictBrowser.close();
    vite?.kill();
  }

  const unexpected = errors.filter((error) => !/favicon|Failed to load resource|AudioContext was not allowed|\[speech\]|\[capture\]|\[turn\]|\[marker\]/.test(error));
  check("no unexpected page errors", unexpected.length === 0, unexpected);
}

main()
  .catch((error: unknown) => {
    failures += 1;
    console.error("check crashed", error);
  })
  .finally(() => {
    console.log(`\n${passes} passed, ${failures} failed`);
    process.exit(failures === 0 ? 0 : 1);
  });
