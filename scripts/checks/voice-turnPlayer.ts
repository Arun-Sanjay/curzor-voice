// Checks the voice pipeline's pure parts in Node (no browser):
//   - sentences.ts: decimals, abbreviations, dandas, list numbers, stream splits
//   - voices.ts: a sentence's script picks the voice; never a wrong-language voice
//   - turnPlayer.ts with a fake SpeechOutput whose timing the test controls:
//     markers split across deltas, actions in order with sentences, prefetching,
//     interrupt → heldBack → replay, speak:false pacing, no lost or duplicate actions.
//
//   server/node_modules/.bin/tsx scripts/checks/voice-turnPlayer.ts

import type { PreparedSpeech, SpeechOutput, TurnAction, TurnHandlers, TurnOptions } from "../../web/src/contracts";
import { cleanSpokenText, MAX_SENTENCE_LENGTH, SentenceSplitter } from "../../web/src/voice/sentences";
import { captionPaceMs, createTurnPlayer, markerToAction } from "../../web/src/voice/turnPlayer";
import { pickVoice, scriptLanguageOf, type VoiceLike } from "../../web/src/voice/voices";
import type { LanguageCode } from "../../shared/languages";

// ── Tiny test harness ──────────────────────────────────────────────────────

let failures = 0;
let passes = 0;
function check(name: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    passes += 1;
    console.log(`PASS  ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL  ${name}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
  }
}
function equal(name: string, actual: unknown, expected: unknown): void {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, same ? undefined : `expected ${JSON.stringify(expected)}\n        got      ${JSON.stringify(actual)}`);
}
const wait = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
const tick = () => wait(0);

/** Runs `body` with console.error/warn collected instead of printed (for errors a test causes on purpose). */
async function quietly<T>(body: () => Promise<T>): Promise<{ result: T; logged: string[] }> {
  const logged: string[] = [];
  const original = { error: console.error, warn: console.warn };
  console.error = (...parts: unknown[]) => logged.push(parts.map(String).join(" "));
  console.warn = (...parts: unknown[]) => logged.push(parts.map(String).join(" "));
  try {
    return { result: await body(), logged };
  } finally {
    console.error = original.error;
    console.warn = original.warn;
  }
}

function splitAll(text: string): string[] {
  const splitter = new SentenceSplitter();
  return [...splitter.push(text), ...splitter.finish()].map((sentence) => sentence.text);
}
function splitByCharacters(text: string): string[] {
  const splitter = new SentenceSplitter();
  const sentences: string[] = [];
  for (const character of text) sentences.push(...splitter.push(character).map((sentence) => sentence.text));
  sentences.push(...splitter.finish().map((sentence) => sentence.text));
  return sentences;
}

// ── A fake SpeechOutput with controllable timing ───────────────────────────

type FakeSpeechSettings = {
  /** ms each sentence plays; null = it plays until finishCurrent() is called. */
  durationMs?: ((text: string) => number) | null;
  outcome?: (text: string) => "ended" | "failed";
  /** ms after prepare() that `ready` resolves; omitted = no `ready` property. */
  readyAfterMs?: (text: string) => number;
};

class FakeSpeech implements SpeechOutput {
  readonly mode = "server" as const;
  readonly prepares: string[] = [];
  readonly plays: string[] = [];
  stopAllCount = 0;
  /** The most sentences prepared ahead and not yet played at one time. */
  maxPreparedAhead = 0;
  private readonly waiting = new Set<FakePrepared>();
  current: FakePrepared | null = null;

  constructor(
    private readonly timeline: string[],
    readonly settings: FakeSpeechSettings = {},
  ) {}

  prepare(text: string, language: LanguageCode): PreparedSpeech {
    this.prepares.push(`${language}:${text}`);
    const prepared = new FakePrepared(text, this, this.settings);
    this.waiting.add(prepared);
    this.maxPreparedAhead = Math.max(this.maxPreparedAhead, this.waiting.size);
    return prepared;
  }

  stopAll(): void {
    this.stopAllCount += 1;
    for (const prepared of [...this.waiting]) prepared.cancel();
    this.current?.cancel();
  }

  /** Ends the sentence that's playing (manual timing). */
  finishCurrent(): void {
    this.current?.end("ended");
  }

  started(prepared: FakePrepared): void {
    this.waiting.delete(prepared);
    this.current = prepared;
    this.plays.push(prepared.text);
    this.timeline.push(`play:${prepared.text}`);
  }

  forget(prepared: FakePrepared): void {
    this.waiting.delete(prepared);
    if (this.current === prepared) this.current = null;
  }
}

class FakePrepared implements PreparedSpeech {
  readonly ready?: Promise<void>;
  private resolvePlay: ((outcome: "ended" | "interrupted" | "failed") => void) | null = null;
  private cancelled = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly text: string,
    private readonly owner: FakeSpeech,
    private readonly settings: FakeSpeechSettings,
  ) {
    if (settings.readyAfterMs) this.ready = wait(settings.readyAfterMs(text));
  }

  play(): Promise<"ended" | "interrupted" | "failed"> {
    if (this.cancelled) return Promise.resolve("interrupted");
    this.owner.started(this);
    return new Promise((resolve) => {
      this.resolvePlay = resolve;
      const outcome = this.settings.outcome?.(this.text) ?? "ended";
      if (outcome === "failed") {
        this.end("failed");
        return;
      }
      const duration = this.settings.durationMs === undefined ? () => 20 : this.settings.durationMs;
      if (duration) this.timer = setTimeout(() => this.end("ended"), duration(this.text));
    });
  }

  end(outcome: "ended" | "interrupted" | "failed"): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const resolve = this.resolvePlay;
    this.resolvePlay = null;
    this.owner.forget(this);
    resolve?.(outcome);
  }

  cancel(): void {
    if (this.cancelled) return;
    this.cancelled = true;
    this.end("interrupted");
  }
}

function recorder(timeline: string[]): { handlers: TurnHandlers; actions: TurnAction[]; captions: string[]; speaking: boolean[] } {
  const actions: TurnAction[] = [];
  const captions: string[] = [];
  const speaking: boolean[] = [];
  const handlers: TurnHandlers = {
    onAction(action) {
      actions.push(action);
      timeline.push(`action:${describe(action)}`);
    },
    onCaption(spokenSoFar) {
      captions.push(spokenSoFar);
    },
    onSpeakingChange(value) {
      speaking.push(value);
    },
  };
  return { handlers, actions, captions, speaking };
}

function describe(action: TurnAction): string {
  switch (action.kind) {
    case "point":
      return `point ${action.targetId}${action.label ? `|${action.label}` : ""}`;
    case "show":
      return `show ${action.view}`;
    default:
      return action.raw;
  }
}

function options(language: LanguageCode, handlers: TurnHandlers, speak = true): TurnOptions {
  return { language, handlers, speak };
}

/** Pushes text in deltas of the given sizes, cycling (so markers get split mid-way). */
function pushInPieces(push: (delta: string) => void, text: string, sizes: number[]): void {
  let index = 0;
  let sizeIndex = 0;
  while (index < text.length) {
    const size = sizes[sizeIndex % sizes.length];
    push(text.slice(index, index + size));
    index += size;
    sizeIndex += 1;
  }
}

// ── 1. Sentences ────────────────────────────────────────────────────────────

console.log("\n# sentences");
{
  const money = "The total is ₹1,250.00 with 2.5% extra. Rs. 500 is the tax. Done.";
  equal("decimals and Rs. before a number stay in one sentence", splitAll(money), ["The total is ₹1,250.00 with 2.5% extra.", "Rs. 500 is the tax.", "Done."]);
  equal("…and the same when fed one character at a time", splitByCharacters(money), splitAll(money));

  const hindi = "यह GST है। अब Sales Invoice खोलिए। ठीक है?";
  equal("Hindi splits on the danda", splitAll(hindi), ["यह GST है।", "अब Sales Invoice खोलिए।", "ठीक है?"]);
  equal("…also character by character", splitByCharacters(hindi), splitAll(hindi));
  equal("a danda with no space after it still ends the sentence", splitAll("यह GST है।अब खोलिए॥"), ["यह GST है।", "अब खोलिए॥"]);

  const kannada = "ಇದು GST. ಈಗ **Sales Invoice** ಮೇಲೆ click ಮಾಡಿ. ಸರಿನಾ?";
  equal("Kannada splits on . and ?", splitAll(kannada), ["ಇದು GST.", "ಈಗ **Sales Invoice** ಮೇಲೆ click ಮಾಡಿ.", "ಸರಿನಾ?"]);
  equal("markdown is cleaned from what is spoken", cleanSpokenText("ಈಗ **Sales Invoice** ಮೇಲೆ click ಮಾಡಿ."), "ಈಗ Sales Invoice ಮೇಲೆ click ಮಾಡಿ.");
  equal("Kannada rupee abbreviation before a number", splitAll("ಬೆಲೆ ರೂ. 1,250 ಆಗುತ್ತದೆ. ಸರಿ."), ["ಬೆಲೆ ರೂ. 1,250 ಆಗುತ್ತದೆ.", "ಸರಿ."]);
  equal("list numbers don't end a sentence", splitAll("1. Open Sales Invoice.\n2. Choose the party."), ["1. Open Sales Invoice.", "2. Choose the party."]);
  equal("titles don't end a sentence", splitAll("Dr. Rao said hi. Then e.g. this one."), ["Dr. Rao said hi.", "Then e.g. this one."]);
  equal('"No." before a word does end one', splitAll("No. That's Purchase. We need Sales."), ["No.", "That's Purchase.", "We need Sales."]);
  equal("no space after ? or . means no split", splitAll("kya?haan curzor.app is it"), ["kya?haan curzor.app is it"]);
  equal("closing quotes stay with their sentence", splitAll('He said "Hi." Then he left.'), ['He said "Hi."', "Then he left."]);
  equal("line breaks end sentences; blank lines are skipped", splitAll("First line\n\nSecond line\nThird."), ["First line", "Second line", "Third."]);

  const decimalSplit = new SentenceSplitter();
  const decimalPieces = [...decimalSplit.push("The rate is 2."), ...decimalSplit.push("5 percent. Next")].map((sentence) => sentence.text);
  equal("a decimal split across deltas waits for the next delta", decimalPieces, ["The rate is 2.5 percent."]);

  const rupeeSplit = new SentenceSplitter();
  const rupeePieces = [...rupeeSplit.push("Pay Rs."), ...rupeeSplit.push(" "), ...rupeeSplit.push("500 only. Ok"), ...rupeeSplit.finish()].map((sentence) => sentence.text);
  equal("Rs. at a delta's end waits to see a number", rupeePieces, ["Pay Rs. 500 only.", "Ok"]);

  const longText = `${"word ".repeat(60)}end`;
  const longPieces = splitAll(longText);
  check("a long run without punctuation is cut into pieces", longPieces.length >= 2 && longPieces.every((piece) => piece.length <= MAX_SENTENCE_LENGTH), longPieces.map((piece) => piece.length));
  equal("…and nothing is lost", longPieces.join(" "), longText);

  const offsets = new SentenceSplitter();
  const [first] = offsets.push("Hello there. How");
  check("offsets: end is just after the punctuation", first.start === 0 && first.end === 12, first);
  check("hasContentBefore sees unsaid words", offsets.hasContentBefore(16) && !offsets.hasContentBefore(13));
}

// ── 2. Voices ───────────────────────────────────────────────────────────────

console.log("\n# voices");
{
  const voices: VoiceLike[] = [
    { name: "Lekha", lang: "hi-IN", localService: true },
    { name: "Google हिन्दी", lang: "hi-IN", localService: false },
    { name: "Rishi", lang: "en-IN", localService: true },
    { name: "Samantha", lang: "en-US", localService: true },
    { name: "Bubbles", lang: "en-US", localService: true },
  ];
  equal("script of Kannada text", scriptLanguageOf("ಈಗ Sales Invoice ಮೇಲೆ click ಮಾಡಿ"), "kn");
  equal("script of Hindi text", scriptLanguageOf("अब Sales Invoice खोलिए"), "hi");
  equal("Latin text has no Indic script", scriptLanguageOf("GST bill hege maadodu?"), null);
  equal("Kannada text with no Kannada voice: no voice at all (silent, never Hindi/English)", pickVoice(voices, "kn", "ಈಗ Sales Invoice ಮೇಲೆ click ಮಾಡಿ."), null);
  equal("Hindi text: the best hi-IN voice", pickVoice(voices, "hi", "अब Sales Invoice खोलिए।")?.name, "Google हिन्दी");
  equal("Latin text in a Kannada turn falls back to Indian English", pickVoice(voices, "kn", "Super!")?.name, "Rishi");
  equal("English: exact en-IN first", pickVoice(voices, "en", "Open Sales Invoice.")?.name, "Rishi");
  equal("same base language when there is no exact tag", pickVoice([{ name: "Kannada", lang: "kn" }], "kn", "ಸರಿ")?.name, "Kannada");
  equal("Android-style tags (kn_IN) match", pickVoice([{ name: "kn voice", lang: "kn_IN" }], "kn", "ಸರಿ")?.name, "kn voice");
  equal("novelty voices are never first", pickVoice([{ name: "Bubbles", lang: "en-US" }, { name: "Samantha", lang: "en-US" }], "en", "Hi.")?.name, "Samantha");
}

// ── 3. Markers → actions ────────────────────────────────────────────────────

console.log("\n# markers");
{
  equal("point with a label", markerToAction("point", "[[point:dash.sales-invoice|Sales Invoice]]"), { kind: "point", targetId: "dash.sales-invoice", label: "Sales Invoice" });
  equal("point without a label", markerToAction("point", "[[point: inv.line-1.qty ]]"), { kind: "point", targetId: "inv.line-1.qty", label: null });
  equal("Mac-style numeric point is dropped", markerToAction("point", "[[point:3,1,1420,245|Figure 2.1]]"), null);
  equal("show board", markerToAction("show", "[[show:board]]"), { kind: "show", view: "board" });
  equal("show practice", markerToAction("show", "[[show: practice ]]"), { kind: "show", view: "practice" });
  equal("show of something else is dropped", markerToAction("show", "[[show:home]]"), null);
  equal("canvas → board", markerToAction("canvas", "[[canvas:new board flowchart right|GST]]"), { kind: "board", raw: "[[canvas:new board flowchart right|GST]]" });
  equal("draw → board", markerToAction("draw", "[[draw:node shop|Shop]]"), { kind: "board", raw: "[[draw:node shop|Shop]]" });
  equal("lesson → lesson", markerToAction("lesson", "[[lesson:passed]]"), { kind: "lesson", raw: "[[lesson:passed]]" });
  equal("guide/step → guide", [markerToAction("guide", "[[guide:new|Bill]]"), markerToAction("step", "[[step:add|Open|target=dash.sales-invoice]]")], [
    { kind: "guide", raw: "[[guide:new|Bill]]" },
    { kind: "guide", raw: "[[step:add|Open|target=dash.sales-invoice]]" },
  ]);
}

// ── 4. Turn player ──────────────────────────────────────────────────────────

const allActionsSeen: string[] = [];

async function main(): Promise<void> {
  console.log("\n# turn player: order");
  {
    const timeline: string[] = [];
    const speech = new FakeSpeech(timeline);
    const player = createTurnPlayer(speech);
    const { handlers, captions, speaking, actions } = recorder(timeline);
    const text =
      "[[show:board]] [[canvas:new board flowchart right|GST]] Shop sells to the customer. [[draw:node shop|Shop]] [[draw:node customer|Customer]] Price plus GST 18%. [[draw:arrow shop>customer|bill]] Same state means CGST 9% and SGST 9%. [[lesson:passed]]";
    const turn = player.start(options("en", handlers));
    pushInPieces((delta) => turn.push(delta), text, [3, 7, 1, 11, 5]);
    turn.end();
    const result = await turn.finished;
    allActionsSeen.push(...actions.map(describe));
    equal("actions run in step with sentences (markers split across deltas)", timeline, [
      "action:show board",
      "action:[[canvas:new board flowchart right|GST]]",
      "play:Shop sells to the customer.",
      "action:[[draw:node shop|Shop]]",
      "action:[[draw:node customer|Customer]]",
      "play:Price plus GST 18%.",
      "action:[[draw:arrow shop>customer|bill]]",
      "play:Same state means CGST 9% and SGST 9%.",
      "action:[[lesson:passed]]",
    ]);
    equal("captions grow sentence by sentence", captions, [
      "Shop sells to the customer.",
      "Shop sells to the customer. Price plus GST 18%.",
      "Shop sells to the customer. Price plus GST 18%. Same state means CGST 9% and SGST 9%.",
    ]);
    equal("speaking on, then off", speaking, [true, false]);
    check("finished: not interrupted, spokenText is the captions", !result.interrupted && result.spokenText === captions[captions.length - 1]);
    equal("fullText is everything pushed", result.fullText, text);
    equal("each sentence prepared once, in the turn's language", speech.prepares, [
      "en:Shop sells to the customer.",
      "en:Price plus GST 18%.",
      "en:Same state means CGST 9% and SGST 9%.",
    ]);
    check("current is cleared when the turn finishes", player.current === null);
    equal("heldBack is empty after a full turn", turn.heldBack(), "");
  }

  console.log("\n# turn player: marker placement");
  {
    const timeline: string[] = [];
    const player = createTurnPlayer(new FakeSpeech(timeline));
    const { handlers } = recorder(timeline);
    await player.play("Click [[point:dash.sales-invoice|Sales Invoice]] Sales Invoice now. Good.", options("en", handlers));
    equal("a mid-sentence marker runs as its sentence starts", timeline, ["action:point dash.sales-invoice|Sales Invoice", "play:Click Sales Invoice now.", "play:Good."]);
  }
  {
    const timeline: string[] = [];
    const player = createTurnPlayer(new FakeSpeech(timeline));
    const { handlers } = recorder(timeline);
    const turn = player.start(options("en", handlers));
    for (const delta of ["First.", "[[draw:node x|X]]", " Second."]) turn.push(delta);
    turn.end();
    await turn.finished;
    equal("a marker right after a dot (decided only by the next delta) goes after that sentence", timeline, ["play:First.", "action:[[draw:node x|X]]", "play:Second."]);
  }
  {
    const timeline: string[] = [];
    const player = createTurnPlayer(new FakeSpeech(timeline));
    const { handlers } = recorder(timeline);
    await player.play("Hello there. [[point:dash.sales-invoice|Sales Invoice]]", options("en", handlers));
    equal("actions after the last sentence run when it ends", timeline, ["play:Hello there.", "action:point dash.sales-invoice|Sales Invoice"]);
  }
  {
    const timeline: string[] = [];
    const speech = new FakeSpeech(timeline, { durationMs: null });
    const player = createTurnPlayer(speech);
    const { handlers } = recorder(timeline);
    const turn = player.start(options("en", handlers));
    turn.push("[[show:practice]] ");
    await tick();
    equal("an action before the first sentence runs at once", timeline, ["action:show practice"]);
    // (A marker at the very end of a delta is held by the parser until the next
    // delta, in case more "]" follow, so this delta ends with a space.)
    turn.push("One. [[draw:node a|A]] ");
    await tick();
    speech.finishCurrent();
    await tick();
    await tick();
    equal("an action the voice has reached runs while later text is still streaming", timeline, ["action:show practice", "play:One.", "action:[[draw:node a|A]]"]);
    turn.push(" Two.");
    turn.end();
    await tick();
    speech.finishCurrent();
    await turn.finished;
    equal("…and the next sentence follows", timeline.slice(-1), ["play:Two."]);
  }
  {
    const timeline: string[] = [];
    const player = createTurnPlayer(new FakeSpeech(timeline));
    const { handlers } = recorder(timeline);
    await player.play("[[show:board]][[canvas:new board tree down|Tax]]", options("en", handlers));
    equal("a turn of markers only runs them all", timeline, ["action:show board", "action:[[canvas:new board tree down|Tax]]"]);
  }

  console.log("\n# turn player: decimals and dandas");
  {
    const timeline: string[] = [];
    const player = createTurnPlayer(new FakeSpeech(timeline));
    const { handlers } = recorder(timeline);
    const turn = player.start(options("en", handlers));
    pushInPieces((delta) => turn.push(delta), "The tax on ₹1,250.00 is 2.5 percent. Rs. 31.25 in all. Next.", [2]);
    turn.end();
    await turn.finished;
    equal("decimals and amounts are never split", timeline, ["play:The tax on ₹1,250.00 is 2.5 percent.", "play:Rs. 31.25 in all.", "play:Next."]);
  }
  {
    const timeline: string[] = [];
    const speech = new FakeSpeech(timeline);
    const player = createTurnPlayer(speech);
    const { handlers } = recorder(timeline);
    await player.play("यह GST है। [[draw:node cgst|CGST 9%]] अब **Sales Invoice** खोलिए। ठीक है?", options("hi", handlers));
    equal("Hindi: danda splitting, markdown cleaned", timeline, ["play:यह GST है।", "action:[[draw:node cgst|CGST 9%]]", "play:अब Sales Invoice खोलिए।", "play:ठीक है?"]);
    check("Hindi sentences prepared in hi", speech.prepares.every((entry) => entry.startsWith("hi:")));
  }
  {
    const timeline: string[] = [];
    const player = createTurnPlayer(new FakeSpeech(timeline));
    const { handlers } = recorder(timeline);
    await player.play("ಇದು GST ಬಿಲ್. [[show:practice]] ಈಗ [[point:dash.sales-invoice|Sales Invoice]] **Sales Invoice** ಮೇಲೆ click ಮಾಡಿ. ಸರಿನಾ?", options("kn", handlers));
    equal("Kannada: sentences and markers in order", timeline, [
      "play:ಇದು GST ಬಿಲ್.",
      "action:show practice",
      "action:point dash.sales-invoice|Sales Invoice",
      "play:ಈಗ Sales Invoice ಮೇಲೆ click ಮಾಡಿ.",
      "play:ಸರಿನಾ?",
    ]);
  }

  console.log("\n# turn player: prefetch");
  {
    const timeline: string[] = [];
    const speech = new FakeSpeech(timeline, { durationMs: null });
    const player = createTurnPlayer(speech);
    const { handlers } = recorder(timeline);
    const turn = player.start(options("en", handlers));
    turn.push("One. Two. Three. Four. Five. ");
    await tick();
    equal("while the first plays, the next two are fetched (not more)", speech.prepares, ["en:One.", "en:Two.", "en:Three."]);
    speech.finishCurrent();
    await tick();
    await tick();
    equal("each finished sentence moves the window by one", speech.prepares, ["en:One.", "en:Two.", "en:Three.", "en:Four."]);
    turn.end();
    for (let index = 0; index < 4; index += 1) {
      await tick();
      await tick();
      speech.finishCurrent();
    }
    await turn.finished;
    check("never more than 3 prepared and unplayed at once", speech.maxPreparedAhead <= 3, speech.maxPreparedAhead);
    equal("played strictly in order", speech.plays, ["One.", "Two.", "Three.", "Four.", "Five."]);
  }

  console.log("\n# turn player: interrupt and carry on");
  {
    const timeline: string[] = [];
    const speech = new FakeSpeech(timeline, { durationMs: null });
    const player = createTurnPlayer(speech);
    const { handlers, actions } = recorder(timeline);
    const text = "One. [[draw:node a|A]] Two. [[draw:node b|B]] Three. [[draw:node c|C]] Four.";
    const turn = player.start(options("en", handlers));
    turn.push(text);
    turn.end();
    await tick();
    speech.finishCurrent(); // "One." done → A runs → "Two." starts
    await tick();
    await tick();
    const before = Date.now();
    turn.interrupt();
    const result = await turn.finished;
    check("interrupt resolves finished at once", Date.now() - before < 50 && result.interrupted, { ms: Date.now() - before, result });
    check("interrupt stops audio (stopAll)", speech.stopAllCount >= 1);
    equal("actions not reached didn't run", actions.map(describe), ["[[draw:node a|A]]"]);
    equal("heldBack is the cut-off sentence and the rest, with markers", turn.heldBack(), "Two. [[draw:node b|B]] Three. [[draw:node c|C]] Four.");
    check("current is cleared after the interrupt", player.current === null);

    const replayTimeline: string[] = [];
    const replay = recorder(replayTimeline);
    const replayResult = await createTurnPlayer(new FakeSpeech(replayTimeline)).play(turn.heldBack(), options("en", replay.handlers));
    equal("replaying heldBack carries on", replayTimeline, [
      "play:Two.",
      "action:[[draw:node b|B]]",
      "play:Three.",
      "action:[[draw:node c|C]]",
      "play:Four.",
    ]);
    const everyAction = [...actions, ...replay.actions].map(describe);
    equal("over both turns every action ran exactly once", everyAction, ["[[draw:node a|A]]", "[[draw:node b|B]]", "[[draw:node c|C]]"]);
    check("replay not interrupted", !replayResult.interrupted);
  }
  {
    const timeline: string[] = [];
    const speech = new FakeSpeech(timeline, { durationMs: null });
    const player = createTurnPlayer(speech);
    const { handlers } = recorder(timeline);
    const turn = player.start(options("kn", handlers));
    turn.push("ಮೊದಲು ಇದು. ಆಮೇಲೆ [[point:inv.party|Party]] ಅದು ");
    await tick();
    turn.interrupt();
    equal("heldBack keeps unfinished streamed text, its marker in place", turn.heldBack(), "ಮೊದಲು ಇದು. ಆಮೇಲೆ [[point:inv.party|Party]] ಅದು");
    turn.push("ಮಾಡಿ. [[draw:node x|X]]");
    turn.end();
    equal("text that streams in after the interrupt is held back too", turn.heldBack(), "ಮೊದಲು ಇದು. [[point:inv.party|Party]] ಆಮೇಲೆ ಅದು ಮಾಡಿ. [[draw:node x|X]]");
    equal("…and nothing more was played", speech.plays, ["ಮೊದಲು ಇದು."]);
  }
  {
    const timeline: string[] = [];
    const speech = new FakeSpeech(timeline, { durationMs: null });
    const player = createTurnPlayer(speech);
    const first = recorder(timeline);
    const turnA = player.start(options("en", first.handlers));
    turnA.push("A long sentence here. More.");
    await tick();
    const second = recorder(timeline);
    const turnB = player.start(options("en", second.handlers));
    const resultA = await turnA.finished;
    check("start() interrupts the turn that's playing", resultA.interrupted && player.current === turnB);
    turnB.push("Next turn.");
    turnB.end();
    await tick();
    speech.finishCurrent();
    await turnB.finished;
    equal("…and the new turn plays", speech.plays, ["A long sentence here.", "Next turn."]);
    player.interruptCurrent();
    check("interruptCurrent with nothing playing is harmless", player.current === null);
  }

  console.log("\n# turn player: pacing");
  {
    // Captions only (voice off, or no voice at all) stay up long enough to read, like a silent sentence.
    equal(
      "speak:false captions are paced for reading (65 ms a character, at least 900 ms)",
      [captionPaceMs("Short one."), captionPaceMs("And a second, longer sentence for the caption pace here.")],
      [900, 56 * 65],
    );
    // The automated lesson checks set window.__curzorFastCaptions = true for the old fast pace; it is read per caption.
    const scope = globalThis as unknown as { window?: unknown };
    const previousWindow = scope.window;
    try {
      scope.window = { __curzorFastCaptions: true };
      equal("window.__curzorFastCaptions === true: fast captions (~14 characters per 100 ms, at least 700 ms)", [captionPaceMs("Short one."), captionPaceMs("x".repeat(140))], [700, 1000]);
      scope.window = { __curzorFastCaptions: "1" };
      equal("…only when the flag is exactly true", captionPaceMs("Short one."), 900);
    } finally {
      if (previousWindow === undefined) delete scope.window;
      else scope.window = previousWindow;
    }
    equal("…and reading pace again once the flag is gone", captionPaceMs("Short one."), 900);
  }
  {
    const timeline: string[] = [];
    const speech = new FakeSpeech(timeline);
    const player = createTurnPlayer(speech);
    const { handlers, captions, speaking } = recorder(timeline);
    const text = "Short one. [[draw:node a|A]] And a second, longer sentence for the caption pace here.";
    const startedAt = Date.now();
    await player.play(text, options("en", handlers, false));
    const elapsed = Date.now() - startedAt;
    const expected = 900 + 56 * 65;
    check(`speak:false holds each caption for reading (${elapsed} ms, expected ~${expected} ms)`, elapsed >= expected - 30 && elapsed < expected + 400, { elapsed, expected });
    equal("speak:false fetches no audio", speech.prepares, []);
    equal("speak:false still runs actions in order", timeline, ["action:[[draw:node a|A]]"]);
    equal("speak:false still captions", captions.length, 2);
    equal("speak:false doesn't report speaking", speaking, []);
  }
  {
    const timeline: string[] = [];
    const speech = new FakeSpeech(timeline, { outcome: () => "failed" });
    const player = createTurnPlayer(speech);
    const { handlers } = recorder(timeline);
    const startedAt = Date.now();
    await player.play("Voice failed here.", options("en", handlers));
    const elapsed = Date.now() - startedAt;
    check(`a failed sentence is still held long enough to read (${elapsed} ms ≥ 900)`, elapsed >= 880, elapsed);
  }
  {
    // Audio for the second sentence is slow: its caption and the action before it wait for it.
    const timeline: string[] = [];
    const stamps: Record<string, number> = {};
    const speech = new FakeSpeech(timeline, { durationMs: () => 30, readyAfterMs: (text) => (text.startsWith("Second") ? 400 : 0) });
    const player = createTurnPlayer(speech);
    const startedAt = Date.now();
    const { handlers } = recorder(timeline);
    const stamped: TurnHandlers = {
      onAction(action) {
        stamps[describe(action)] = Date.now() - startedAt;
        handlers.onAction(action);
      },
      onCaption(text) {
        stamps[`caption ${text.split(". ").length}`] = Date.now() - startedAt;
      },
    };
    await player.play("First. [[draw:node b|B]] Second.", options("en", stamped));
    check(
      "an action between sentences waits for the next sentence's audio",
      stamps["[[draw:node b|B]]"] >= 380 && stamps["caption 2"] >= stamps["[[draw:node b|B]]"],
      stamps,
    );
  }

  console.log("\n# turn player: robustness");
  {
    const timeline: string[] = [];
    const player = createTurnPlayer(new FakeSpeech(timeline));
    let calls = 0;
    const { result, logged } = await quietly(() =>
      player.play("One. [[draw:node a|A]] [[point:bad target!|x]] Two. [[draw:node b|B]]", {
        language: "en",
        speak: true,
        handlers: {
          onAction() {
            calls += 1;
            throw new Error("handler blew up");
          },
          onCaption() {
            throw new Error("caption blew up");
          },
        },
      }),
    );
    check("handler errors are caught; the turn still finishes", !result.interrupted && calls === 2, { calls, result });
    check("…and logged", logged.some((line) => line.includes("handler failed")));
    check("a malformed point marker is dropped (logged)", logged.some((line) => line.includes("dropped a marker")));
  }
  {
    const timeline: string[] = [];
    const player = createTurnPlayer(new FakeSpeech(timeline));
    const { handlers } = recorder(timeline);
    const turn = player.start(options("en", handlers));
    turn.push("Done.");
    turn.end();
    const { logged } = await quietly(async () => {
      turn.push(" Extra.");
      return turn.finished;
    });
    equal("text pushed after end() is ignored", timeline, ["play:Done."]);
    check("…with a warning", logged.length === 1);
  }
  {
    const prepareFails: SpeechOutput = {
      mode: "server",
      prepare() {
        throw new Error("no audio today");
      },
      stopAll() {},
    };
    const timeline: string[] = [];
    const { handlers, captions } = recorder(timeline);
    const { result } = await quietly(() => createTurnPlayer(prepareFails).play("Still shown.", options("en", handlers)));
    check("a SpeechOutput that throws still lets the turn finish", !result.interrupted && captions.length === 1);
  }

  const duplicates = allActionsSeen.filter((action, index) => allActionsSeen.indexOf(action) !== index);
  check("no duplicate actions in the ordering run", duplicates.length === 0, duplicates);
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
