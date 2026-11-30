# Curzor Voice: build contracts (read this first)

Curzor Voice is a voice-first web app that teaches job skills in Indian languages. It is the hackathon (Scaler × Wispr Flow "India Runs on Voice", Round 2) version of Curzor, a Mac app. The plan is in `docs/PLAN.md`. **Deadline: today, 30 Nov 2026, 11:59 PM IST.** Build fast and keep it working. Every module must still work when no API key is set.

## The demo flow every module serves

1. The learner picks Kannada, holds the mic (or Space) and says *"GST bill hege maadodu?"*
2. Curzor answers by voice and opens the **board**. A GST diagram builds itself in step with the voice: Shop → Customer, price + GST, same state → CGST + SGST, other state → IGST.
3. The learner interrupts with a question. Curzor stops at once, answers, then carries on.
4. Curzor switches to **Hisaab**, our practice billing app, and points an arrow at **Sales Invoice**.
5. Each step is ticked only when Hisaab's state proves it was done (party, item, qty, tax details, save).
6. A wrong click (Purchase Bill instead of Sales Invoice) is caught and corrected by voice, and the arrow moves back.
7. A spoken quiz follows, graded with a retry from another angle.
8. A skill card shows the stats.

Other lessons follow the same shape without a practice app: a pack with `app: "none"` and no `practice` is a **board lesson**. It goes intro → board → "next" → voice quiz → skill card, never shows Hisaab, and the skill card counts no steps. Packs carry a `category` (the job area Home groups them by). This build ships two Hisaab packs (GST billing, IGST) and three board lessons (spreadsheet SUM, UPI payments, "Tell me about yourself").

## Layout and ownership

Work **only in the files you own**. Read the others but don't change them. If a contract is wrong, say so in your final report instead of editing it.

| Owner | Files |
|---|---|
| (lead) | `shared/languages.ts`, `shared/hisaab.ts`, `shared/pack.ts`, `shared/protocol.ts`, `web/src/contracts.ts`, `shared/markers/*`, `shared/canvas/*` (ported from Curzor; don't change behaviour), configs, Dockerfile, compose |
| server | `server/src/**` |
| voice | `web/src/api/client.ts`, `web/src/voice/**` |
| board | `web/src/board/**` |
| hisaab | `web/src/practice/**` |
| engine | `web/src/engine/**`, `web/src/overlay/**` |
| content | `packs/*.json`, `web/src/demo/**`, `scripts/checks/validatePacks.ts` |
| shell | `web/src/main.tsx`, `web/src/App.tsx`, `web/src/app/**`, `web/src/styles.css` |

Each owner may add test or check scripts under `scripts/checks/<owner>-*.ts`, run them with `npx tsx` (tsx is in `server/node_modules/.bin/tsx`).

## Installed dependencies (add nothing else without a strong reason)

- **web:** react 19.2, react-dom 19.2, @excalidraw/excalidraw 0.18.1, vite 8, @vitejs/plugin-react, tailwindcss 4 with @tailwindcss/vite, typescript 5.9, and the fonts @fontsource/noto-sans-kannada, noto-sans-devanagari, noto-sans-tamil, noto-sans-telugu and @fontsource-variable/inter.
- **server:** fastify 5, @fastify/static 8, @anthropic-ai/sdk (latest), @anthropic-ai/claude-agent-sdk 0.3.299 (optional, local only), esbuild, tsx, typescript, @types/node.
- Nothing loads from a CDN at runtime. The app must work offline in Docker apart from the AI and voice APIs. Excalidraw fonts are copied to `web/public/fonts`, and `window.EXCALIDRAW_ASSET_PATH = "/"` is set in `web/index.html`.

## Imports

- Web code imports shared code by relative path without an extension: `import { pickLocalized } from "../../shared/languages"`. The ported files use `.js` extensions internally, which Vite and esbuild resolve to `.ts`.
- `tsconfig` uses `moduleResolution: bundler`, `strict: true` and `jsx: react-jsx`.
- Typecheck with `cd web && npx tsc --noEmit -p .` (or `cd server && npx tsc --noEmit -p .`). Until everyone is done, errors in files you don't own are expected, but **your files must have none**.

## Markers (text the tutor and the packs write; never shown or spoken)

The stream parser `shared/markers/replyMarkers.ts` (`ReplyMarkerStreamParser`) splits text into `{kind:"text"}` and `{kind:"marker", name, raw}` pieces, even when a marker is split across streamed deltas. Names are point, guide, step, canvas, draw, lesson and show.

- `[[point:TARGET_ID|Label]]`: point at a practice-app element. TARGET_ID is a `HISAAB_TARGETS` id or a line id like `inv.line-1.qty`. The web format differs from the Mac app's numeric `parsePointMarker`; parse it in the turn player as `/^\[\[point:\s*([A-Za-z0-9._-]+)\s*(?:\|\s*([^\]]*?))?\s*\]\]$/`.
- `[[show:board]]` or `[[show:practice]]`: switch the workspace.
- `[[canvas:…]]` and `[[draw:…]]`: board markers, with the grammar in `shared/markers/canvasMarkers.ts` (`parseCanvasMarker`, `parseDrawMarker`). The board uses only the **board** background: `[[canvas:new board LAYOUT DIRECTION|TITLE]]` with LAYOUT one of flowchart, tree, cycle, sequence, timeline, stack or compare, and DIRECTION right or down. Then `[[draw:node name|Label|shape=…|color=…]]`, `[[draw:arrow a>b|label]]`, `[[draw:note name|text]]`, `[[draw:highlight name]]`, `[[draw:group name|Title|a,b]]`, `[[draw:edit …]]` and `[[draw:remove …]]`. Screenshot and live backgrounds are not used on the web.
- `[[lesson:passed]]`, `[[lesson:retry]]`, `[[lesson:struggle|CONCEPT]]`, `[[lesson:resume]]` and `[[lesson:skip]]`: the tutor's verdict on a quiz answer (passed, or retry with another angle), and carry on.
- `[[guide:new|TITLE]]` and `[[step:add|TEXT|target=ID]]`: a free-form step list from the tutor in Ask mode (optional; the shell may show it as a simple checklist).

**Board labels stay in English or romanised words with numbers** ("CGST 9%", "Shop", "Customer"). The narration is in the learner's language. Excalidraw's hand-drawn font has no Indic glyphs.

## Languages

- `shared/languages.ts` has the language list, `Localized` (`{en, kn?, hi?, ta?, te?}`) and `pickLocalized(text, code)`.
- Prepared content exists in kn, hi and en. ta and te work only with the live tutor; the UI strings are still translated.
- Kannada and Hindi are written in their own scripts, with software words in English as they appear on screen: "**Sales Invoice** ಮೇಲೆ click ಮಾಡಿ", "**Sales Invoice** पर click कीजिए".

## Voice timing

- A turn's text is split into sentences on `.` `?` `!` `।` `॥` and line breaks (not on decimals like 2.5 or ₹1,250.00).
- Each sentence is spoken in order, and audio for the next 1–2 sentences is fetched while the current one plays.
- A marker runs when the voice **reaches** it: markers before a sentence run when that sentence starts; markers after the last sentence run when it ends.
- When the voice is off or no voice is available, sentences are paced as captions.
- **Interrupt** (the learner presses talk) stops audio at once. Markers not reached are not run, and `heldBack()` returns the unspoken raw text, so "carry on" can replay it.

## Keyless behaviour (judges run with no keys)

- `/api/config` tells the web app what's ready.
- With no LLM, a question is answered from the pack's `faq` (`matchFaq`). If nothing matches, Curzor says, in the language, that the AI tutor key is not set and suggests saying "next".
- With no server STT, the browser's SpeechRecognition (Chrome or Edge) is used with the language's BCP-47 tag. If that doesn't exist, the typed input box still works.
- With no server TTS, `speechSynthesis` is used with the best voice for the language (exact BCP-47, then the same language, then hi-IN or en-IN). With no voice at all, captions are paced.
- Quiz answers with no LLM are graded by `gradeAnswerOffline` (acceptKeywords).

## Visual direction

The Mac app is "Pro Black": near-black (#0a0a0c to #141418) surfaces with soft 1px borders (rgba(255,255,255,0.08)). The accent is Curzor blue (#3b8bff), with green #34c759 for done, amber #ff9f0a for hints and red #ff453a for mistakes.
- Large, calm type (Inter, then the Noto Indic fonts), generous spacing and rounded corners (14–20px).
- The UI works for low-literacy learners: big targets, icons with labels in their own script, very little English chrome.
- Hisaab is a **light** business app (white or very light grey, its own teal-and-indigo identity, "Hisaab" wordmark). It sits inside the dark Curzor shell, so it clearly reads as "the software you're learning".
