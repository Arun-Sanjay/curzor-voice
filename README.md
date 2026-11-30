# Curzor: learn job skills by voice, in your own language

**India Runs on Voice (Scaler × Wispr Flow), Round 2 · Theme: Livelihoods and small business**

Curzor is a voice tutor for the skills a job needs. You ask out loud in Kannada, Hindi or a mix (*"GST bill hege maadodu?"*, *"Excel nalli SUM hege?"*). Curzor explains the idea on a whiteboard that draws itself while it talks. For software skills it then teaches you on the software: it points an arrow at the right button, waits while you do the step, **checks that you actually did it**, and catches you when you click the wrong thing. A spoken quiz and a skill card finish every lesson.

**Lessons in this build:** making a GST sales invoice and billing a customer in another state (both hands-on in Hisaab, a practice billing app), adding up a column with SUM in a spreadsheet, taking a UPI payment safely, and answering "Tell me about yourself" in a job interview. With the AI tutor on, you can ask about any topic and Curzor teaches it on the board.

- **Live app (no keys: prepared lessons with your browser's voice; use Chrome or Edge):** https://curzor-voice.vercel.app
- **Demo video:** _link added at submission_
- **Pitch deck:** [`docs/deck/Curzor-Voice-Pitch.pdf`](docs/deck/Curzor-Voice-Pitch.pdf)

## Run it (one command, no keys)

```bash
docker compose up --build
# open http://localhost:3000
```

The app starts and shows its main screen **with no `.env` and no API keys**. Without keys:

- the full GST lesson runs from its **skill pack**: board narration, practice steps, step checking, wrong-click corrections and the quiz;
- speech recognition and voice come from the browser (Chrome or Edge recommended; allow the microphone);
- free-form questions that need the AI tutor show "AI key not set". Prepared answers still work.

To switch on the live AI tutor and Indian-language voices, copy `.env.example` to `.env`, fill in the keys you have, and run `docker compose up --build` again.

| Variable | What it turns on |
|---|---|
| `ANTHROPIC_API_KEY` | The live Claude tutor: answers any question, draws on the board, points at the screen, grades spoken quiz answers |
| `CURZOR_MODEL` | Claude model (default `claude-opus-5-5`) |
| `SARVAM_API_KEY` | Sarvam AI speech to text and text to speech for Indian languages (Kannada, Hindi, Tamil, Telugu, English) |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` | ElevenLabs as the other speech provider |
| `CURZOR_STT_PROVIDER`, `CURZOR_TTS_PROVIDER` | `auto` (default), `sarvam`, `elevenlabs` or `none` |
| `CURZOR_TTS_CACHE_DIR` | Where spoken lines are saved, so each prepared line is paid for once per language and voice (default `.cache/tts`; `off` to disable) |

## Try it in 60 seconds

1. Open **http://localhost:3000** in **Chrome or Edge** (or the live demo link above) and allow the microphone when asked.
2. Pick a language: **ಕನ್ನಡ**, **हिन्दी** or **English**.
3. **Hold Space** (or press and hold the blue mic) and say *"GST bill hege maadodu?"* / *"GST बिल कैसे बनाते हैं?"* / *"How do I make a GST bill?"*, then let go. No microphone? Click one of the example chips, or type in the box.
4. Watch the board draw while Curzor talks. Hold Space any time to interrupt with a question, then say *"carry on"*.
5. Say **"next"** (*munde* / *aage*) to move to **Hisaab**. Follow the blue arrow. Try clicking **Purchase Bill** first: Curzor catches it.
6. Answer the spoken quiz, then see your skill card.

## What it does

1. **Ask by voice** in Kannada, Hindi, English, Tamil or Telugu, or a mix of them. Curzor replies in your mix and keeps software labels in English exactly as they appear on screen ("**Sales Invoice** ಮೇಲೆ click ಮಾಡಿ").
2. **Learn on the board.** Concepts such as GST, CGST + SGST and IGST are drawn on an Excalidraw board **in step with the voice**. Interrupt any time: Curzor stops at once, answers, and carries on.
3. **Do it on the software.** **Hisaab** is a practice billing app built into Curzor. Curzor points at the exact element and verifies each step from the app's state (party, item, quantity, tax, save). Wrong clicks are caught and corrected by voice.
4. **Check by voice.** A spoken quiz, graded by Claude or offline by keywords, with a hint and a re-explanation from another angle on a wrong answer.
5. **Skill card.** Steps done without help, mistakes caught, quiz score and time: what a skilling centre would track.

Every skill is a **skill pack** (`packs/*.json`): the board narration, the quiz and prepared answers, plus, for hands-on skills, the practice steps with their state checks and common mistakes. A pack without a practice app is a board lesson with a voice quiz. A new skill needs no code.

## How it works

```
Browser                                              Server (Node + Fastify, port 3000)
───────                                              ──────────────────────────────────
Hold mic / Space → 16 kHz WAV ─────────────────────▶ /api/stt  → Sarvam │ ElevenLabs   (no key: browser speech recognition)
Transcript + context (step, app state, board) ─────▶ /api/tutor → Claude, streamed (SSE)
Turn player ◀── text with markers ───────────────────┘
  ├─ sentence by sentence ──────────────────────────▶ /api/tts  → Sarvam │ ElevenLabs   (no key: browser voice)
  ├─ [[canvas:…]] [[draw:…]] → board, drawn when the voice reaches them
  ├─ [[point:inv.save|Save Invoice]] → arrow on the element
  └─ [[show:practice]] → switch the workspace
Step engine: Hisaab state → step done? wrong click? → spoken correction
```

## Built on Curzor

Curzor is the builder's macOS voice tutor (Swift app + Node bridge, built before this hackathon). These modules were **ported from it unchanged**, because they were already tested:

- `shared/markers/*`: the streaming marker parser and the board and guide marker grammar;
- `shared/canvas/canvasLayout.ts`: automatic board layout (flowchart, tree, cycle, sequence, timeline, stack, compare).

**Written during the hackathon:**
- the web app and server;
- the Hisaab practice app;
- the step engine and pointer overlay;
- the voice pipeline (capture, server and browser speech, the sentence-synced turn player);
- the Indian-language tutor persona;
- the board controller for the web;
- the skill pack format and the GST pack;
- keyless mode;
- Docker.

## Deploy to Vercel

The web app goes to Vercel's CDN and the same Fastify server runs as one Node function for `/api/*` (Build Output API, built locally):

```bash
node deploy/vercel/build.mjs              # web build + server function → .vercel/output
npx vercel deploy --prebuilt --prod
```

It runs keyless. Add `ANTHROPIC_API_KEY`, `SARVAM_API_KEY` or `ELEVENLABS_API_KEY` in the Vercel project's environment variables to turn on the live tutor and Indian voices.

## Develop

```bash
cd server && npm install && npm run dev      # API on :3000 (CURZOR_USE_CLAUDE_CODE=1 uses a local Claude Code login instead of a key)
cd web && npm install && npm run dev         # UI on :5173, proxies /api to :3000
```

Checks: `node --import ./server/node_modules/tsx/dist/esm/index.mjs --test shared/test/*.test.ts`, and the scripts in `scripts/checks/`.
