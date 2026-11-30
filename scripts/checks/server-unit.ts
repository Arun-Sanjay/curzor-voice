// Offline checks of the server's pieces (no network, no keys):
// settings, packs, rate limits, the tutor context and messages, the persona's
// marker examples against the shared parsers, the Sarvam / ElevenLabs /
// Anthropic request shapes, WAV parsing, marker stripping, the TTS cache and
// the voice keys that keep saved audio to one voice.
//
//   server/node_modules/.bin/tsx scripts/checks/server-unit.ts

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { HISAAB_TARGETS } from "../../shared/hisaab";
import { parseCanvasMarker, parseDrawMarker } from "../../shared/markers/canvasMarkers";
import { ReplyMarkerStreamParser } from "../../shared/markers/replyMarkers";
import type { TutorRequest } from "../../shared/protocol";
import { loadSettings, readEnvValue } from "../../server/src/config";
import { buildAnthropicStreamParams, supportsServerSideFallback } from "../../server/src/llm/anthropic";
import { flattenForSinglePrompt } from "../../server/src/llm/claudeCode";
import { checkPack, createPackStore } from "../../server/src/packs";
import { TUTOR_PERSONA } from "../../server/src/persona";
import { createRateLimiter } from "../../server/src/rateLimit";
import { normalizeAudioContentType, parseWav, pcm16kMonoSamples, sniffAudioContentType, wavDurationMilliseconds } from "../../server/src/speech/audio";
import {
  buildElevenLabsSttForm,
  buildElevenLabsTtsBody,
  createElevenLabsTts,
  ELEVENLABS_TTS_MODELS,
  languageFromElevenLabsCode,
  parseElevenLabsSttResponse,
  removeAudioEventTags,
} from "../../server/src/speech/elevenlabs";
import { speakableText } from "../../server/src/speech/routes";
import {
  buildSarvamSttForm,
  buildSarvamTtsBody,
  createSarvamTts,
  parseSarvamSttResponse,
  parseSarvamTtsResponse,
  SARVAM_STT_MODEL,
  sarvamTtsModelFor,
  SPEECH_KEYTERMS,
} from "../../server/src/speech/sarvam";
import { TtsCache } from "../../server/src/speech/ttsCache";
import { buildContextBlock, buildTutorMessages, isHisaabLesson, summarizePracticeState } from "../../server/src/tutor/context";
import { parseTutorRequest } from "../../server/src/tutor/request";

let passes = 0;
let failures = 0;
function check(name: string, condition: boolean, detail = ""): void {
  if (condition) passes += 1;
  else {
    failures += 1;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
  }
}

/** A 16 kHz mono PCM16 WAV of `milliseconds` of silence, with an extra chunk before "data" like afconvert writes. */
function makeWav(milliseconds: number, options: { sampleRate?: number; channels?: number; extraChunk?: boolean } = {}): Buffer {
  const sampleRate = options.sampleRate ?? 16_000;
  const channels = options.channels ?? 1;
  const samples = Buffer.alloc(Math.round((sampleRate * milliseconds) / 1000) * 2 * channels);
  const fmt = Buffer.alloc(24);
  fmt.write("fmt ", 0, "latin1");
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(1, 8);
  fmt.writeUInt16LE(channels, 10);
  fmt.writeUInt32LE(sampleRate, 12);
  fmt.writeUInt32LE(sampleRate * channels * 2, 16);
  fmt.writeUInt16LE(channels * 2, 20);
  fmt.writeUInt16LE(16, 22);
  const filler = Buffer.alloc(options.extraChunk ? 8 + 6 : 0);
  if (options.extraChunk) {
    filler.write("FLLR", 0, "latin1");
    filler.writeUInt32LE(6, 4);
  }
  const dataHeader = Buffer.alloc(8);
  dataHeader.write("data", 0, "latin1");
  dataHeader.writeUInt32LE(samples.length, 4);
  const riff = Buffer.alloc(12);
  riff.write("RIFF", 0, "latin1");
  riff.writeUInt32LE(4 + fmt.length + filler.length + dataHeader.length + samples.length, 4);
  riff.write("WAVE", 8, "latin1");
  return Buffer.concat([riff, fmt, filler, dataHeader, samples]);
}

// ── Settings ────────────────────────────────────────────────────────────────

check("placeholder keys count as not set", readEnvValue({ ANTHROPIC_API_KEY: "your-anthropic-api-key" }, "ANTHROPIC_API_KEY") === null);
check("empty keys count as not set", readEnvValue({ ANTHROPIC_API_KEY: "  " }, "ANTHROPIC_API_KEY") === null);
check("quoted keys are unquoted", readEnvValue({ ANTHROPIC_API_KEY: '"sk-test"' }, "ANTHROPIC_API_KEY") === "sk-test");
{
  const fromExample = loadSettings({
    ANTHROPIC_API_KEY: "your-anthropic-api-key",
    SARVAM_API_KEY: "your-sarvam-api-key",
    ELEVENLABS_API_KEY: "your-elevenlabs-api-key",
    ELEVENLABS_VOICE_ID: "your-elevenlabs-voice-id",
    CURZOR_MODEL: "claude-opus-5-5",
    CURZOR_STT_PROVIDER: "auto",
    CURZOR_TTS_PROVIDER: "auto",
    CURZOR_USE_CLAUDE_CODE: "0",
    SARVAM_TTS_SPEAKER: "",
    PORT: "3000",
  });
  check(".env.example as is means no keys", !fromExample.anthropicApiKey && !fromExample.sarvamApiKey && !fromExample.elevenLabsApiKey && !fromExample.elevenLabsVoiceId && !fromExample.sarvamSpeaker);
  check(".env.example: Claude Code off, port 3000", !fromExample.useClaudeCode && fromExample.port === 3000);
  const empty = loadSettings({});
  check("defaults", empty.port === 3000 && empty.model === "claude-opus-5-5" && empty.sttChoice === "auto" && empty.ttsChoice === "auto" && empty.host === "0.0.0.0");
  const custom = loadSettings({ PORT: "3101", CURZOR_STT_PROVIDER: "ElevenLabs", CURZOR_TTS_PROVIDER: "bogus", CURZOR_USE_CLAUDE_CODE: "1" });
  check("choices and flags", custom.port === 3101 && custom.sttChoice === "elevenlabs" && custom.ttsChoice === "auto" && custom.useClaudeCode);
}

// ── Rate limits ─────────────────────────────────────────────────────────────

{
  const limiter = createRateLimiter(3, 60_000);
  const results = [0, 1, 2, 3].map((index) => limiter.check("1.2.3.4", 1_000 + index).allowed);
  check("rate limit allows 3 then blocks", results.join() === "true,true,true,false", results.join());
  const blocked = limiter.check("1.2.3.4", 2_000);
  check("rate limit says when to retry", !blocked.allowed && blocked.retryAfterSeconds === 59);
  check("rate limit is per IP", limiter.check("5.6.7.8", 2_000).allowed);
  check("rate limit window resets", limiter.check("1.2.3.4", 61_001).allowed);
}

// ── Packs ───────────────────────────────────────────────────────────────────

{
  const directory = mkdtempSync(path.join(os.tmpdir(), "curzor-packs-"));
  const pack = {
    id: "mini",
    version: 1,
    category: { en: "Billing and accounts" },
    title: { en: "Mini" },
    subtitle: { en: "Sub" },
    skill: "GST billing",
    jobRoles: { en: "Clerk" },
    app: "hisaab",
    minutes: 3,
    languages: ["en", "kn"],
    intro: { en: "Hi" },
    concept: { title: { en: "C" }, narration: { en: "N" }, outro: { en: "O" } },
    practice: { intro: { en: "I" }, steps: [{ id: "s1", target: "dash.sales-invoice", title: { en: "T" }, say: { en: "S" }, doneWhen: [] }], outro: { en: "O" } },
    quiz: { intro: { en: "Q" }, questions: [], outro: { en: "O" } },
    faq: [],
    triggers: ["gst"],
  };
  writeFileSync(path.join(directory, "a-mini.json"), JSON.stringify(pack));
  writeFileSync(path.join(directory, "b-broken.json"), "{ nope");
  writeFileSync(path.join(directory, "c-duplicate.json"), JSON.stringify(pack));
  writeFileSync(path.join(directory, "d-gappy.json"), JSON.stringify({ id: "gappy", title: { en: "G" }, practice: { steps: [] }, quiz: { questions: [] } }));
  // A board-only pack: no practice app, no practice key at all.
  const { practice: _practice, ...withoutPractice } = pack;
  writeFileSync(path.join(directory, "f-board.json"), JSON.stringify({ ...withoutPractice, id: "board", app: "none", category: { en: "Office work", kn: "ಕಚೇರಿ ಕೆಲಸ" } }));
  writeFileSync(path.join(directory, "g-no-app.json"), JSON.stringify({ ...withoutPractice, id: "no-app" }));
  writeFileSync(path.join(directory, "notes.txt"), "not a pack");
  const store = createPackStore(directory);
  const ids = store.list().map((loaded) => loaded.id);
  check("packs: valid + gappy + board-only load, broken, duplicate and practice-less hisaab skipped", ids.join() === "mini,gappy,board", ids.join());
  check("packs: summary counts", store.summaries()[0]?.stepCount === 1 && store.summaries()[0]?.questionCount === 0);
  check("packs: summary carries the category", store.summaries()[0]?.category.en === "Billing and accounts", JSON.stringify(store.summaries()[0]?.category));
  check("packs: gappy pack gets safe lists", Array.isArray(store.get("gappy")?.faq) && Array.isArray(store.get("gappy")?.triggers));
  check("packs: a pack with no category is listed under the default one", store.get("gappy")?.category.en === "More skills" && store.summaries()[1]?.category.en === "More skills");
  const boardSummary = store.summaries().find((summary) => summary.id === "board");
  check("packs: board-only summary has app none, 0 steps and its category", boardSummary?.app === "none" && boardSummary.stepCount === 0 && boardSummary.category.kn === "ಕಚೇರಿ ಕೆಲಸ", JSON.stringify(boardSummary));
  check("packs: board-only pack has no practice problems", checkPack({ ...withoutPractice, app: "none" }).fatal.length === 0 && checkPack({ ...withoutPractice, app: "none" }).minor.length === 0, JSON.stringify(checkPack({ ...withoutPractice, app: "none" })));
  check("packs: a hisaab pack still needs practice.steps", checkPack(withoutPractice).fatal.some((problem) => problem.includes("practice.steps")));
  check("packs: a missing category is a minor problem", checkPack({ ...pack, category: undefined }).minor.some((problem) => problem.includes("category")));
  check("packs: get unknown is null", store.get("nope") === null);
  writeFileSync(path.join(directory, "e-new.json"), JSON.stringify({ ...pack, id: "fresh" }));
  check("packs: a new file is picked up without a restart", store.get("fresh") !== null);
  check("packs: a non-object is fatal", checkPack([1, 2]).fatal.length > 0);
  rmSync(directory, { recursive: true, force: true });
  check("packs: no folder means zero packs", createPackStore(null).list().length === 0);
  check("packs: a missing folder doesn't crash", createPackStore(path.join(os.tmpdir(), "curzor-no-such-folder")).list().length === 0);
}

// ── Tutor request parsing ───────────────────────────────────────────────────

{
  const withApp = (app: unknown) => parseTutorRequest({ language: "en", userText: "x", pack: { id: "p", title: "P", skill: "S", app, steps: [], currentStepId: null } });
  const hisaabApp = withApp("hisaab");
  const noneApp = withApp("none");
  const oddApp = withApp("excel");
  check("request: pack app hisaab or none is kept, anything else dropped", hisaabApp.ok && hisaabApp.request.pack?.app === "hisaab" && noneApp.ok && noneApp.request.pack?.app === "none" && oddApp.ok && oddApp.request.pack !== undefined && !("app" in oddApp.request.pack));
  const parsed = parseTutorRequest({ language: "kn", userText: "  GST bill hege maadodu?  ", history: [{ role: "assistant", text: "Hi" }, { role: "robot", text: "x" }, "junk"], view: "nowhere" });
  check("request: defaults and filtering", parsed.ok && parsed.request.mode === "ask" && parsed.request.view === "home" && parsed.request.history.length === 1 && parsed.request.userText === "GST bill hege maadodu?");
  check("request: bad language", !parseTutorRequest({ language: "fr", userText: "x" }).ok);
  check("request: empty text", !parseTutorRequest({ language: "en", userText: "   " }).ok);
  check("request: bad mode", !parseTutorRequest({ language: "en", userText: "x", mode: "exam" }).ok);
  check("request: not an object", !parseTutorRequest("hello").ok);
  const quiz = parseTutorRequest({ language: "hi", userText: "IGST", mode: "quiz", quiz: { questionId: "q1", ask: "Which tax?", idealAnswer: "IGST", attempts: 1.7 } });
  check("request: quiz kept, attempts floored", quiz.ok && quiz.request.quiz?.attempts === 1 && quiz.request.quiz.hint === "");
}

// ── Tutor context and messages ──────────────────────────────────────────────

const practiceRequest: TutorRequest = {
  language: "kn",
  mode: "practice",
  userText: "party yelli?",
  history: [
    { role: "assistant", text: "Sales Invoice ಮೇಲೆ click ಮಾಡಿ. [[point:dash.sales-invoice|Sales Invoice]]" },
    { role: "assistant", text: "Super!" },
    { role: "user", text: "ok" },
    { role: "user", text: "   " },
    { role: "user", text: "party yelli?" },
  ],
  view: "practice",
  pack: {
    id: "gst-sales-invoice",
    title: "Make a GST sales invoice",
    skill: "GST billing",
    steps: [
      { id: "open", title: "Open Sales Invoice", target: "dash.sales-invoice", status: "done" },
      { id: "party", title: "Choose the party", target: "inv.party", status: "current" },
    ],
    currentStepId: "party",
  },
  practiceTargets: [
    { id: "inv.party", label: "Party" },
    { id: "inv.save", label: "Save Invoice" },
  ],
  practiceState: {
    screen: "sales-invoice",
    invoice: {
      kind: "sales",
      number: "INV-0001",
      partyName: "Mehta Textiles",
      partyState: "Maharashtra",
      placeOfSupply: "Maharashtra",
      taxType: "inter",
      lines: [{ itemName: "Ceiling fan", qty: 2, rate: 2400, gstRate: 18, taxable: 4800 }],
      taxable: 4800,
      cgst: 0,
      sgst: 0,
      igst: 864,
      total: 5664,
      taxDetailsOpen: false,
      saved: false,
    },
    savedInvoices: [],
    lastClicked: "inv.party",
    formError: "Choose a party first",
  },
  board: { open: true, title: "GST on a bill", nodeNames: ["price", "gst"] },
  recentMistakes: ["Clicked Purchase Bill instead of Sales Invoice"],
};

{
  const messages = buildTutorMessages(practiceRequest);
  check("messages: first is user", messages[0]?.role === "user");
  check("messages: roles alternate", messages.every((message, index) => index === 0 || message.role !== messages[index - 1].role));
  check("messages: last is the learner's", messages[messages.length - 1]?.role === "user");
  check("messages: assistant entries merged", messages[1]?.role === "assistant" && messages[1].content.includes("Super!") && messages[1].content.includes("[[point:dash.sales-invoice"));
  const last = messages[messages.length - 1].content;
  check("messages: duplicate final utterance dropped", (last.match(/party yelli\?/g) ?? []).length === 1, last);
  check("messages: the final turn starts with the context block", last.startsWith("<context>"), last.slice(0, 40));
  check("messages: unanswered earlier words come after the context", last.includes("</context>\n\nBefore that, the learner said: ok\nThe learner said (Kannada): party yelli?"), last.slice(-120));
  check("messages: context before the words", last.indexOf("<context>") < last.indexOf("The learner said (Kannada): party yelli?"));

  const context = buildContextBlock(practiceRequest);
  for (const expected of ["Mode: practice", "Kannada (ಕನ್ನಡ)", "Hisaab, the practice app", "1. done:", "2. current:", "Current step: 2", 'inv.party "Party"', "IGST ₹864", "total ₹5,664", "Mehta Textiles (Maharashtra)", "tax inter-state (IGST)", 'form message "Choose a party first"', "names on it: price, gst", "Recent mistakes:"]) {
    check(`context mentions ${expected}`, context.includes(expected), context);
  }
  check("context: one line per fact (no stray newlines in values)", !context.includes("\n\n"));
  check("practice summary: no state, no line", summarizePracticeState(undefined) === null && summarizePracticeState("x") === null);
  check("context: an old client's pack with steps is a Hisaab lesson", isHisaabLesson(practiceRequest) && context.includes("Lesson type: a Hisaab lesson"));
  check("context: app hisaab is a Hisaab lesson", isHisaabLesson({ ...practiceRequest, pack: { ...practiceRequest.pack!, app: "hisaab" } }));
  const emptyTargets = buildContextBlock({ ...practiceRequest, practiceTargets: [] });
  check("context: a Hisaab lesson with no targets says don't point", emptyTargets.includes("Practice targets you may point at: none right now, so don't point."));
  const home = buildContextBlock({ language: "hi", mode: "ask", userText: "x", history: [], view: "home" });
  check("context: home is not a Hisaab lesson and never points", home.includes("no lesson open") && home.includes("not a Hisaab lesson") && home.includes("don't point") && !home.includes("Practice targets") && home.includes("Board: none open."), home);
  // A board-only lesson: whatever practice context a client sends, Hisaab never shows up in the block.
  const boardOnlyRequest: TutorRequest = {
    ...practiceRequest,
    mode: "teach",
    view: "board",
    pack: { id: "spreadsheet-sum", title: "Add a column with SUM", skill: "Spreadsheet basics", app: "none", steps: [], currentStepId: null },
  };
  const boardOnly = buildContextBlock(boardOnlyRequest);
  check("context: a board-only lesson is not a Hisaab lesson", !isHisaabLesson(boardOnlyRequest) && boardOnly.includes("Lesson type: a board lesson") && boardOnly.includes("not a Hisaab lesson"), boardOnly);
  check("context: a board-only lesson lists no Hisaab targets, steps or state", !boardOnly.includes("Practice targets") && !boardOnly.includes("Hisaab state") && !boardOnly.includes("Steps:") && !boardOnly.includes("inv.party"), boardOnly);
  check("context: a board-only lesson says don't point or show practice", boardOnly.includes("don't point or use [[show:practice]]") && boardOnly.includes("Skill: \"Add a column with SUM\""), boardOnly);
  check("context: the home view no longer names Hisaab", home.includes("On screen: the home screen (no lesson is open yet).") && !home.includes("Hisaab state") && !home.includes("Hisaab, the practice app"), home);
  const offScreen = buildContextBlock({ ...practiceRequest, view: "board" });
  check("context: targets off screen ask for show:practice", offScreen.includes("[[show:practice]] before pointing"));
  const quizContext = buildContextBlock({ language: "en", mode: "quiz", userText: "x", history: [], view: "board", quiz: { questionId: "q2", ask: "Which tax?", idealAnswer: "IGST", hint: "One tax", otherAngle: "Across states", attempts: 0 } });
  check("context: quiz lines", quizContext.includes("Ideal answer: \"IGST\"") && quizContext.includes("Attempts before this answer: 0."));

  const flattened = flattenForSinglePrompt(messages);
  check("claude-code prompt: transcript then final turn", flattened.startsWith("<conversation_so_far>\nLearner: (The learner opened Curzor.)") && flattened.endsWith("The learner said (Kannada): party yelli?"));
  check("claude-code prompt: single turn passes through", flattenForSinglePrompt([{ role: "user", content: "hello" }]) === "hello");
}

// ── Persona: stable, and every example marker parses ────────────────────────

{
  check("persona is long enough to cache (> 2,500 chars)", TUTOR_PERSONA.length > 2_500, String(TUTOR_PERSONA.length));
  check("persona has no per-request values", !/\d{4}-\d{2}-\d{2}T|Date\(|undefined|\[object Object\]/.test(TUTOR_PERSONA));
  const pieces = [...new ReplyMarkerStreamParser().feed(TUTOR_PERSONA), ...new ReplyMarkerStreamParser().finish()];
  const parser = new ReplyMarkerStreamParser();
  const allPieces = [...parser.feed(TUTOR_PERSONA), ...parser.finish()];
  check("persona: stream parser finds markers", allPieces.filter((piece) => piece.kind === "marker").length >= 20, String(pieces.length));
  const templates = new Set(["[[point:TARGET_ID|Label]]", "[[canvas:new board LAYOUT DIRECTION|Title]]", "[[lesson:struggle|CONCEPT]]"]);
  const pointPattern = /^\[\[point:\s*([A-Za-z0-9._-]+)\s*(?:\|\s*([^\]]*?))?\s*\]\]$/;
  const knownTargets = new Set(HISAAB_TARGETS.map((target) => target.id));
  for (const piece of allPieces) {
    if (piece.kind !== "marker" || templates.has(piece.raw)) continue;
    let ok = false;
    if (piece.name === "canvas") ok = parseCanvasMarker(piece.raw)?.action === "new";
    else if (piece.name === "draw") ok = parseDrawMarker(piece.raw) !== null;
    else if (piece.name === "point") ok = knownTargets.has(pointPattern.exec(piece.raw)?.[1] ?? "");
    else if (piece.name === "show") ok = piece.raw === "[[show:board]]" || piece.raw === "[[show:practice]]";
    else if (piece.name === "lesson") ok = /^\[\[lesson:(passed|retry|struggle\|[^\]|]+)\]\]$/.test(piece.raw);
    check(`persona example parses: ${piece.raw}`, ok);
  }
  const canvasExample = parseCanvasMarker("[[canvas:new board flowchart down|How UPI pays a shop]]");
  check("persona canvas example: layout and direction", TUTOR_PERSONA.includes("Example: [[canvas:new board flowchart down|How UPI pays a shop]]") && canvasExample?.action === "new" && canvasExample.layout === "flowchart" && canvasExample.direction === "down");
  const treeNode = parseDrawMarker("[[draw:node sum|SUM|under=formulas]]");
  check("persona tree example: parent", TUTOR_PERSONA.includes("[[draw:node sum|SUM|under=formulas]]") && treeNode?.action === "node" && treeNode.parent === "formulas" && treeNode.label === "SUM");
  // A tutor for job skills: billing is one skill among several, and Hisaab only in a Hisaab lesson.
  check("persona: no longer mostly about GST billing", !TUTOR_PERSONA.includes("mostly teach GST billing"));
  check("persona: GST, billing and Hisaab only when the learner brings them up", TUTOR_PERSONA.includes("Never bring up GST, billing or Hisaab unless the learner does."));
  check("persona: show:practice and pointing only in a Hisaab lesson", TUTOR_PERSONA.includes("Use [[show:practice]] only in a Hisaab lesson.") && TUTOR_PERSONA.includes("Pointing in Hisaab (only in a Hisaab lesson)"));
  const upiExample = TUTOR_PERSONA.indexOf("[[canvas:new board flowchart right|How UPI pays a shop]]");
  const gstExample = TUTOR_PERSONA.indexOf("[[canvas:new board flowchart down|GST on a bill]]");
  check("persona: the first teach-mode example is not about billing", upiExample > 0 && gstExample > upiExample);
  const marksSpokenText = allPieces.filter((piece) => piece.kind === "text").map((piece) => (piece as { text: string }).text).join("");
  check("persona: no broken marker leaks as text", !marksSpokenText.includes("[[draw:") && !marksSpokenText.includes("[[point:"));
}

// ── Anthropic request shape ─────────────────────────────────────────────────

{
  const opus = buildAnthropicStreamParams("claude-opus-5-5", "persona", [{ role: "user", content: "hi" }]);
  const opusRecord = opus as unknown as Record<string, unknown>;
  check("anthropic: opus gets server-side fallback", supportsServerSideFallback("claude-opus-5-5") && JSON.stringify(opus.betas) === '["server-side-fallback-2026-07-01"]' && opusRecord.fallbacks === "default");
  check("anthropic: effort low, 8000 tokens, no thinking/temperature", opus.output_config?.effort === "low" && opus.max_tokens === 8000 && !("thinking" in opusRecord) && !("temperature" in opusRecord));
  const system = opus.system;
  check("anthropic: cached system block", Array.isArray(system) && system[0]?.type === "text" && system[0].cache_control?.type === "ephemeral");
  const haiku = buildAnthropicStreamParams("claude-haiku-5-5", "persona", [{ role: "user", content: "hi" }]) as unknown as Record<string, unknown>;
  check("anthropic: haiku gets no fallback", !("betas" in haiku) && !("fallbacks" in haiku));
  check("anthropic: sonnet 5.5 and fable 5.2 get fallback", supportsServerSideFallback("claude-sonnet-5-5") && supportsServerSideFallback("claude-fable-5-2"));
}

// ── Sarvam request shapes ───────────────────────────────────────────────────

{
  const wav = makeWav(500);
  const form = buildSarvamSttForm({ audio: wav, contentType: "audio/wav", language: "kn" });
  const file = form.get("file");
  check("sarvam stt: file is a WAV blob", file instanceof Blob && file.type === "audio/wav" && file.size === wav.length && (file as File).name === "speech.wav");
  check("sarvam stt: model, mode, language", form.get("model") === SARVAM_STT_MODEL && SARVAM_STT_MODEL === "saaras:v4" && form.get("mode") === "codemix" && form.get("language_code") === "kn-IN");
  check("sarvam stt: keyterms are a JSON array", JSON.stringify(JSON.parse(String(form.get("keyterms")))) === JSON.stringify(SPEECH_KEYTERMS) && SPEECH_KEYTERMS.length <= 50 && SPEECH_KEYTERMS.every((term) => term.length <= 64));
  const auto = buildSarvamSttForm({ audio: wav, contentType: "audio/webm", language: null }, { mode: "transcribe", withKeyterms: false });
  check("sarvam stt: auto-detect is 'unknown', plain variant", auto.get("language_code") === "unknown" && auto.get("mode") === "transcribe" && auto.get("keyterms") === null && (auto.get("file") as File).name === "speech.webm");
  const parsed = parseSarvamSttResponse({ request_id: "r", transcript: " ಸೇಲ್ಸ್ invoice ", language_code: "kn-IN", language_probability: 0.9 });
  check("sarvam stt: response parsed", parsed.text === "ಸೇಲ್ಸ್ invoice" && parsed.language === "kn");
  check("sarvam stt: unknown language is null", parseSarvamSttResponse({ transcript: "x", language_code: "mr-IN" }).language === null && parseSarvamSttResponse({ transcript: "x", language_code: null }).language === null);

  const body = buildSarvamTtsBody("ನಮಸ್ಕಾರ", "kn", "ishita");
  check("sarvam tts: current body", body.text === "ನಮಸ್ಕಾರ" && body.language_code === "kn-IN" && body.model === "bulbul:v3" && body.speaker === "ishita" && body.enable_preprocessing === true && !("target_language_code" in body));
  const legacy = buildSarvamTtsBody("नमस्ते", "hi", "ishita", { languageField: "target_language_code", withSpeaker: false });
  check("sarvam tts: legacy body", legacy.target_language_code === "hi-IN" && !("language_code" in legacy) && !("speaker" in legacy));
  check("sarvam tts: persona voices use bulbul:v4-flash", sarvamTtsModelFor("chaitra_kn_conversation") === "bulbul:v4-flash" && sarvamTtsModelFor("shubh") === "bulbul:v3");
  const audio = parseSarvamTtsResponse({ request_id: "r", audios: [makeWav(100).toString("base64")] });
  check("sarvam tts: base64 audio decoded as WAV", audio.contentType === "audio/wav" && audio.audio.toString("latin1", 0, 4) === "RIFF");
  let threw = false;
  try {
    parseSarvamTtsResponse({ audios: [] });
  } catch {
    threw = true;
  }
  check("sarvam tts: empty audios is an error", threw);
}

// ── ElevenLabs request shapes ───────────────────────────────────────────────

{
  const wav = makeWav(400, { extraChunk: true });
  const form = buildElevenLabsSttForm({ audio: wav, contentType: "audio/wav", language: "kn" }, "scribe_v1");
  const file = form.get("file") as File;
  check("elevenlabs stt: 16 kHz WAV sent as raw PCM", form.get("file_format") === "pcm_s16le_16" && file.size === 400 * 16 * 2 && file.name === "speech.pcm");
  check("elevenlabs stt: fields", form.get("model_id") === "scribe_v1" && form.get("tag_audio_events") === "false" && form.get("language_code") === "kn");
  const webm = buildElevenLabsSttForm({ audio: Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]), contentType: "audio/webm", language: null }, "scribe_v2");
  check("elevenlabs stt: other formats sent as files, no language", webm.get("file_format") === null && webm.get("language_code") === null && (webm.get("file") as File).name === "speech.webm");
  const stereo = buildElevenLabsSttForm({ audio: makeWav(200, { sampleRate: 44_100, channels: 2 }), contentType: "audio/wav", language: "en" }, "scribe_v1");
  check("elevenlabs stt: non-16k WAV sent as a WAV file", stereo.get("file_format") === null && (stereo.get("file") as File).name === "speech.wav");
  check("elevenlabs stt: tags removed", removeAudioEventTags("(background noise) Sales Invoice [music] ಎಲ್ಲಿ?") === "Sales Invoice ಎಲ್ಲಿ?");
  check("elevenlabs stt: language codes", languageFromElevenLabsCode("kan") === "kn" && languageFromElevenLabsCode("tel") === "te" && languageFromElevenLabsCode("en") === "en" && languageFromElevenLabsCode("mar") === null && languageFromElevenLabsCode(undefined) === null);
  check("elevenlabs stt: response parsed", parseElevenLabsSttResponse({ text: "(laughs) GST bill", language_code: "kan" }).text === "GST bill");
  check("elevenlabs tts: every language has a model that speaks it", (["kn", "hi", "en", "ta", "te"] as const).every((language) => ELEVENLABS_TTS_MODELS[language].length >= 2));
  check("elevenlabs tts: Kannada and Telugu never on flash/multilingual v2", [...ELEVENLABS_TTS_MODELS.kn, ...ELEVENLABS_TTS_MODELS.te].every((model) => !/flash_v2|multilingual_v2/.test(model)));
  const ttsBody = buildElevenLabsTtsBody("ನಮಸ್ಕಾರ", "kn", "eleven_v4_turbo");
  check("elevenlabs tts: body", ttsBody.model_id === "eleven_v4_turbo" && ttsBody.language_code === "kn" && ttsBody.text === "ನಮಸ್ಕಾರ");
  check("elevenlabs tts: no language_code for multilingual_v2", !("language_code" in buildElevenLabsTtsBody("hi", "hi", "eleven_multilingual_v2")));
}

// ── Audio helpers ───────────────────────────────────────────────────────────

{
  check("wav: duration", wavDurationMilliseconds(makeWav(1234)) === 1234);
  check("wav: extra chunks skipped", parseWav(makeWav(100, { extraChunk: true }))?.samples.length === 3200);
  check("wav: 16k mono samples", pcm16kMonoSamples(makeWav(100))?.length === 3200 && pcm16kMonoSamples(makeWav(100, { sampleRate: 48_000 })) === null);
  check("wav: not a wav", parseWav(Buffer.from("hello world, this is not a wav file at all!!")) === null);
  check("sniff: formats", sniffAudioContentType(makeWav(10)) === "audio/wav" && sniffAudioContentType(Buffer.from("OggS00000000")) === "audio/ogg" && sniffAudioContentType(Buffer.from("ID3\u0004000000000")) === "audio/mpeg");
  check("content type: aliases and parameters", normalizeAudioContentType("audio/webm;codecs=opus", Buffer.alloc(0)) === "audio/webm" && normalizeAudioContentType("audio/x-wav", Buffer.alloc(0)) === "audio/wav");
  check("content type: octet-stream sniffed", normalizeAudioContentType("application/octet-stream", makeWav(10)) === "audio/wav");
}

// ── Speakable text ──────────────────────────────────────────────────────────

check("tts text: markers removed", speakableText("Sales Invoice ಮೇಲೆ click ಮಾಡಿ. [[point:dash.sales-invoice|Sales Invoice]]  ಇದು bill. [[draw:node shop|Shop]]") === "Sales Invoice ಮೇಲೆ click ಮಾಡಿ. ಇದು bill.");
check("tts text: plain text untouched", speakableText("Total ₹2,625.") === "Total ₹2,625.");
check("tts text: only markers is empty", speakableText("[[show:board]] [[canvas:new board|GST]]") === "");

// ── TTS cache ───────────────────────────────────────────────────────────────

{
  const cache = new TtsCache(2, 1_000);
  const speech = (bytes: number) => ({ audio: Buffer.alloc(bytes), contentType: "audio/mpeg" });
  cache.set("a", speech(10));
  cache.set("b", speech(10));
  cache.get("a");
  cache.set("c", speech(10));
  check("cache: least recently used goes first", cache.get("a") !== null && cache.get("b") === null && cache.get("c") !== null && cache.size === 2);
  cache.set("big", speech(995));
  check("cache: byte limit evicts", cache.size === 1 && cache.get("big") !== null);
  cache.set("huge", speech(5_000));
  check("cache: an entry over the limit is not stored", cache.get("huge") === null);
}

// ── TTS voice keys (part of the disk cache key) ─────────────────────────────

{
  const eleven = (voiceId: string) => createElevenLabsTts("key", voiceId);
  check("voice key: the ElevenLabs voice id is in it", eleven("voiceA").voiceKey !== eleven("voiceB").voiceKey && eleven("voiceA").voiceKey === eleven("voiceA").voiceKey);
  const sarvam = (speaker: string | null) => createSarvamTts("key", speaker);
  check("voice key: the Sarvam speaker is in it", sarvam("ishita").voiceKey !== sarvam("shubh").voiceKey && sarvam(null).voiceKey === sarvam("ishita").voiceKey);
  check("voice key: the Sarvam model is in it", sarvam("chaitra_kn_conversation").voiceKey.includes("bulbul:v4-flash") && sarvam("shubh").voiceKey.includes("bulbul:v3"));
}

console.log(`server-unit: ${passes} passed, ${failures} failed`);
process.exit(failures > 0 ? 1 : 0);
