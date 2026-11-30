# Curzor Voice: Round 2 Build Plan (India Runs on Voice)

**Status:** waiting for Arun's approval. No code is written yet.
**Deadline:** submit by **Mon 30 Nov 2026, 11:59 PM IST**. When this plan was written it was 1:15 PM IST on that day, so about **10.5 hours** were left for building, the deck, the video and submission.
**Folder:** `~/Documents/Projects/curzor-voice` (new; the Swift app at `Projects/clickly/curzor` is left untouched).

---

## 0. What I found in the Swift app

Curzor already has most of the hard teaching logic. It sits in the Node bridge, not in the Swift code, so it moves to the web:

| Existing piece (Mac) | Where | What happens to it in the web build |
|---|---|---|
| Streaming marker parser (`[[point:…]]`, `[[step:…]]`, `[[canvas:…]]`, `[[draw:…]]`) | `bridge/src/replyMarkers.ts`, `canvasMarkers.ts`, `guideMarkers.ts` | **Ported as is** (no dependencies). Claude streams text and markers, and the server turns them into ordered events |
| Automatic canvas layout (flowchart, tree, cycle, sequence, timeline, stack, compare; boxes never overlap) | `bridge/src/canvasLayout.ts` (1,520 lines) | **Ported as is.** Claude only names boxes and arrows, and the layout places them |
| Excalidraw board with a dark theme | `canvas-web/` (React + Excalidraw 0.18.1) | **Moved into the web app** as the Teach board |
| Drawing timed to the voice (a shape appears when the voice reaches its sentence; an interrupt keeps back what wasn't drawn) | `CompanionCoordinator.runWhenSpeechReachesCurrentText` (Swift) | **Rewritten in TS** for the browser audio player |
| Quick Step Guide (living step list, step targets, ticking) | `guideMarkers.ts`, `guideStore.ts`, `GuideStepTargetFinder.swift` | **Rewritten:** a step's target becomes a DOM element in the practice app, so pointing is exact. A step is ticked by **checking the app's state**, not by trusting the learner |
| Prepared lessons (concept → walkthrough → check, with retry, struggle and passed) | `lessons/lessonPlayer.ts`, `prep/lessonSchema.ts` | **Simplified and ported** as "skill packs" (JSON). They also make keyless mode work |
| Persona and voice rules (code never read aloud, offer to carry on after an interrupt) | `companionPersona.ts`, `SpokenReplyTextFilter.swift` | **Rewritten** for Indian languages and code-switching |

All commits in the Swift repo are dated 16 Oct to 13 Nov. I will write the new parts during the hackathon: the practice app, the step checker, the voice pipeline, the language layer, the tutor API, the UI and Docker. That will be several thousand lines, well over the 300-line minimum. The README will say plainly which modules were ported from Curzor.

**The Mac app stays the long-term "desktop companion".** The web build is what Round 2 can run under Docker, and it shares the same brain.

---

## 1. The pitch in one line

> **Curzor: a voice tutor that teaches you job software by pointing, drawing and checking your work, in your own language.**
> You ask out loud in Kannada, Hindi or a mix. Curzor explains on a whiteboard while it talks, then teaches you on the software itself: it draws an arrow on the right button, waits for you to do the step, **checks that you did it**, and catches you when you click the wrong thing.

**Theme:** Livelihoods (job seekers). Inclusive education is the second angle (regional-language and first-generation learners). **I recommend Livelihoods**: it is less crowded, the investor story is stronger, and it has clear buyers (skilling centres and government programmes).

**Why voice is essential and not decoration** (Round 1's checks weighted this highest):
1. The learner's hands are on the mouse and keyboard and their eyes are on the screen, so speaking is the only free channel.
2. "Where's the button?" is naturally a spoken question.
3. Many learners can't follow English tutorials, but they can speak Kannada or Hindi fluently.
4. The software stays in English, so Curzor **explains in your language and names buttons exactly as they appear on screen** ("*Sales* button mele click maadi"). That is how Indian learners actually talk.

**Why we win against what exists:**
- Gemini Live and Copilot Vision talk and highlight. **They don't teach a concept on a board and they don't check that you did the step.**
- YouTube tutorials are in English, one-way, and don't watch you.
- Training centres have one instructor for 30 learners.

---

## 2. The core flow (what judges see)

Round 2 asks for "one core flow end to end". Ours is **learning to make a GST sales invoice, from zero, by voice**:

1. **Ask.** The learner holds the mic (or Space) and says *"GST bill hege maadodu?"* Curzor answers in Kannada.
2. **Teach (canvas).** Curzor says it will explain GST first and opens the board. While it talks, the diagram builds itself in step with the voice: *Shop → Customer*, *Price ₹1,000 + GST 18%*, *same state → CGST 9% + SGST 9%*, *other state → IGST 18%*.
3. **Interrupt.** The learner cuts in: *"IGST andre enu?"* ("what is IGST?"). Curzor stops at once, answers, adds a box to the board, and offers to carry on.
4. **Do (practice app).** Curzor switches to **Hisaab**, a practice billing app built into Curzor, and draws a glowing arrow on **Create Invoice → Sales**. It says the step aloud and the step appears in the guide.
5. **Check.** The learner clicks. Curzor sees the app's state change, ticks the step and moves to the next one: party, item, quantity, rate, GST rate, place of supply, save.
6. **Catch.** The learner clicks **Purchase** instead of **Sales**. Curzor says *"Adu Purchase. Namage Sales beku, customer ge maaruva bill"* ("That's Purchase. We need Sales, a bill for selling to a customer"), and the arrow moves back to the right button.
7. **Quiz.** A spoken quiz in Kannada asks *"Customer bere state alli idre yaava tax?"* ("If the customer is in another state, which tax?"). The learner answers aloud. Curzor marks it with a rubric, re-explains from another angle if it's wrong, and records struggles.
8. **Proof.** A skill card shows steps done without help, mistakes caught, and quiz score. This is what a skilling centre would track.

This takes about 2 minutes on video, and every step is done by voice.

---

## 3. The full product (four modes and "any topic")

| Mode | What it does | Build priority |
|---|---|---|
| **Ask** | Voice question and answer in 6 languages with code-switching. Short spoken answers with captions | P0 |
| **Teach (canvas)** | Claude explains any topic on an Excalidraw board, drawn in step with the voice (ported markers and layout). Works for job skills *and* for anything else (*"how does UPI work?"*, *"photosynthesis explain maadi"*) | P0 |
| **Do (practice apps)** | Practice versions of job software inside Curzor. Curzor points with an arrow at the real element, checks the state after each step, catches wrong clicks, and handles learner questions in the middle of a step | P0: **Hisaab** (GST billing). P1: **Sheet** (Excel-style: SUM, percentages, a salary sheet) |
| **Check** | Spoken quiz with rubric marking, hints, retry from another angle, and struggle notes | P1 |
| **Real screen (beta)** | Share the real Tally, Excel or any app window from the browser (`getDisplayMedia`). Curzor sees frames, points on the shared view, and checks a step from a new frame | P2 (only if P0 and P1 are finished by about 8:30 PM) |
| **Skill packs** | A skill is one JSON file: concept lesson (narration with canvas markers), practice steps (target, check, common mistakes and their spoken corrections), and a quiz. New skills need no code. This is the "works for any job skill" answer | P0 format, 1 full pack. P1: 2 more short packs |

**Languages:** Kannada, Hindi, English, mixes of them (Kanglish, Hinglish), Tamil and Telugu. The learner picks a language or Curzor detects it. Curzor replies in the learner's mix and keeps UI labels in English.

---

## 4. Architecture

```
Browser (React + Vite + Tailwind)                          Server (Node 22 + Fastify + TS), one container, port 3000
──────────────────────────────────                          ─────────────────────────────────────────────────────────
Hold mic / Space ─▶ recorder ───── audio ────────────────▶ POST /api/stt  → Sarvam Saarika │ ElevenLabs Scribe │ (none: browser)
   (keyless: Web Speech API in the browser)                  
Transcript + context ───────────────────────────────────▶ POST /api/tutor (SSE)
  context = language, mode, skill pack, current step,         Claude (Sonnet for replies, Haiku for quick checks)
            practice-app state, canvas state, quiz state       └─ ReplyMarkerStreamParser (ported)
                                                               └─ canvasMarkers + canvasLayout (ported) → Excalidraw elements
Event player ◀── text │ point │ step │ canvas │ check │ say ── ordered event stream
  ├─ TTS queue  ◀──────────────────────────────────────── POST /api/tts → Sarvam Bulbul │ ElevenLabs │ (none: speechSynthesis)
  ├─ Canvas (Excalidraw)   events run when the voice reaches their sentence
  ├─ Arrow overlay         positioned on [data-curzor-id] elements
  └─ Step engine           checks each step against the practice app's state; wrong clicks → correction
GET /api/config → which providers have keys (the UI shows "key not set" where one is missing)
GET /packs/*    → skill packs (JSON)
```

**Keyless start (required):** `docker compose up` works with no `.env`. The main screen loads. **Demo mode** then runs the whole GST flow from the skill pack:
- prepared narration with canvas markers;
- practice steps, checking and wrong-click corrections, all scripted;
- the browser's own speech recognition and voice, if the browser has them;
- intent matching by keyword in several languages ("next / mundhe / aage", "repeat / matte / phir se", "bill / invoice").

Free questions show "Claude key not set". This also answers the deck's dependency question: Curzor still teaches when the AI or voice provider is down or too expensive.

**Providers can be swapped** (an interface per role):
- Speech to text: Sarvam, ElevenLabs, browser.
- Speech output: Sarvam, ElevenLabs, browser.
- Model: Claude. The interface leaves room for others later.

**Repo layout:**
```
curzor-voice/
  docker-compose.yml        # one service, ports 3000:3000, env via ${VAR:-} so no .env is needed
  Dockerfile                # multi-stage: build web + server, run node
  .env.example              # ANTHROPIC_API_KEY=, SARVAM_API_KEY=, ELEVENLABS_API_KEY=, ELEVENLABS_VOICE_ID=, CURZOR_MODEL=
  README.md                 # one command to run, what's keyless, what's ported from Curzor, how it was built by voice
  server/src/               # tutor API, providers, ported marker parser and layout, persona, packs
  web/src/                  # app shell, voice, event player, canvas, overlay, step engine, practice apps, quiz
  packs/                    # gst-sales-invoice.json (+ sheet-salary.json, upi-explainer.json)
  docs/                     # this plan, demo script, deck source
```

---

## 5. Build schedule (today, IST)

I build; you approve, test on screen, and record. Hard cut lines keep a working submission at every stage.

| Time | Work | Done when |
|---|---|---|
| **1:45–2:15** | Scaffold, Dockerfile and compose, port the marker, layout and guide modules with their tests, `/api/config`, empty main screen | `docker compose up` shows the Curzor home screen with no `.env` |
| **2:15–4:00** | **Hisaab** practice app (dashboard, Sales/Purchase, party, items, GST rates, CGST/SGST/IGST maths, save and print view). Step engine: state checks, wrong-click detection, arrow overlay | The full invoice flow can be clicked through, with arrows and ticks, no voice yet |
| **4:00–5:30** | Voice loop: recorder, STT and TTS providers with browser fallback, Claude tutor SSE, language persona, interrupting at once, captions | Spoken Kannada or Hindi question → spoken answer, with an arrow in Hisaab |
| **5:30–6:45** | Teach mode: Excalidraw board, canvas events timed to the voice, the "What is GST" lesson in the pack, interrupt then carry on | The GST board builds itself while Curzor talks |
| **6:45–7:30** | Quiz with rubric, retry and struggle; skill card; home screen and language picker polish | **P0 + P1 complete** (cut line: everything after this is a bonus) |
| **7:30–8:00** | Clean `docker compose up` from a fresh clone, keyless run, README, create the public GitHub repo and push | Repo passes every item in §7 |
| 8:00–8:45 | P2 if things are green: second pack (Sheet), real-screen beta, live link | Optional |
| **In parallel from 5:00** | Pitch deck: a subagent drafts it from §8, I check the facts, render it to PDF | PDF under 10 MB, text-first |
| **8:45–10:15** | **You record the demo** (script in §6), edit to under 3:00, upload unlisted to YouTube | Unlisted YouTube link |
| **10:15–11:00** | Submit. Watch for a bounce-back email (repo not public, video too long), fix it and resubmit | Verified submission |
| 11:00–11:59 | Buffer. Nothing new gets built after 10:15 | |

If anything slips, I cut in this order: real-screen beta → live link → Sheet pack → Tamil and Telugu → quiz rubric depth. **The GST flow with voice, board, arrows and checking is never cut.**

---

## 6. Demo video (3:00 max)

| Time | Shot |
|---|---|
| 0:00–0:15 | Problem in one line, on screen: *"Lakhs of young Indians need Tally/GST skills for office jobs. Every tutorial is in English. Nobody watches them try."* |
| 0:15–0:35 | Home screen: pick Kannada. Hold mic: *"GST bill hege maadodu?"* |
| 0:35–1:05 | Board builds in step with the Kannada voice. Interrupt: *"IGST andre enu?"* Curzor answers, adds a box, offers to carry on |
| 1:05–1:55 | Hisaab: arrow on Sales, steps ticked by state, **the wrong click on Purchase is caught**, a question asked by voice in the middle of a step |
| 1:55–2:20 | Spoken quiz, one wrong answer re-explained, then correct. Skill card |
| 2:20–2:40 | Switch to Hindi in one sentence: *"Excel mein salary ka total kaise nikale?"* Same tutor, another skill (or another topic on the board) |
| 2:40–3:00 | "Runs with one command; still teaches with no AI keys; skill packs for any job skill. Built by voice with Wispr Flow." |

You (or a native Kannada speaker) speak the lines. I'll write the exact script with backup takes.

---

## 7. Submission checklist (from the rules)

- [ ] Public GitHub repo; starts with `docker compose up`; port 3000 shows **the app**, not a default server page
- [ ] Starts and shows the main screen **with no `.env` and no keys**; key-dependent features say "key not set"
- [ ] `.env.example` lists every variable with placeholder values
- [ ] Your own code written during the hackathon, ≥300 lines (we'll have thousands); the README is honest about what was ported
- [ ] YouTube video, public or unlisted, ≤3:00, showing it working live by voice
- [ ] Deck PDF ≤30 pages and ≤10 MB, key points written as text
- [ ] No real keys anywhere in the git history
- [ ] Optional live link (only if it's safe for your key: rate-limited, demo-first)

---

## 8. Pitch deck outline (about 12 slides, text-first because they read the text)

1. **Title.** Curzor: learn job software by voice, in your language.
2. **Problem.** Who gets stuck, where, and why English video tutorials fail them (facts with sources, checked by search before they go in).
3. **Solution.** Ask → board → do with pointing → checked → quiz. One sentence per step.
4. **Why voice.** Hands and eyes are busy; spoken in your mix; UI labels kept in English.
5. **Demo flow.** The GST invoice story in text.
6. **What's new.** Step checking and a teaching board, compared in a table against Gemini Live, Copilot Vision, YouTube and classroom centres.
7. **Who it's for and market size.** Job seekers in accounts, office and retail roles; skilling centres; government skilling programmes. Numbers sourced from public data (PLFS, Skill India/NSDC, AISHE), with "about" where exact figures aren't public.
8. **Business model.** Per-learner seat for centres and programmes; free tier for individuals; skill packs authored by centres.
9. **Dependencies and risk.** Claude, Sarvam, ElevenLabs, browser speech, Excalidraw. What it costs per lesson, and what happens if each one gets costly or goes down (keyless skill packs, swappable providers, caching prepared narration audio).
10. **Go-to-market.** First 100 learners through Bengaluru computer-training centres and an RVCE community pilot; then NSDC partner centres; then content partners for Tally/Excel/GST.
11. **Roadmap to the finale (13 Dec).** Real-software mode with the Mac desktop overlay (already built in Swift), more packs, centre dashboard.
12. **Builder.** Arun: past results, built solo by voice.

---

## 9. Round 3 roadmap (finale continues the same idea)

- **Real software mode for real:** the Swift desktop app's overlay (already built: arrows on any app, Accessibility and Vision target finding) connected to the same tutor server, plus a Windows companion, since most training centres run Windows.
- Packs authored by AI (Curzor's Phase 6 prep pipeline: Opus prepares a pack from a centre's PDF syllabus).
- A centre dashboard: batch progress and where learners struggle.
- Low-bandwidth mode: prepared narration audio cached, so a lesson plays on a ₹8k phone hotspot.

---

## 10. Risks

| Risk | Mitigation |
|---|---|
| Not enough time | Cut lines in §5; P0 is about 5 hours of focused build and everything else is optional |
| Kannada or Hindi lines sound unnatural | You or a native speaker check the pack's lines; Claude writes live replies in the learner's mix |
| Browser voice has no Kannada voice | Sarvam Bulbul for the video; the keyless fallback shows captions and speaks Hindi or English if there's no Kannada voice |
| Docker build fails on the judge's machine | `node:22-slim`, pinned versions, no native modules, tested from a fresh clone, works on both amd64 and arm64 |
| Looks like Tally | Hisaab is our own generic billing app (own name, own layout and colours), built on common accounting patterns, not a copy of any product |
| Live link burns API money | Optional; demo mode first and a per-IP rate limit, or skipped |

---

## 11. Decisions I need from you

1. **Keys for the video:** do you have an **Anthropic API key**? The Mac app uses your subscription login, but a web app run under Docker needs an API key. For voice, Sarvam (free credit at signup, best for Kannada) or your ElevenLabs key, or both?
2. **Theme:** Livelihoods (my recommendation) or Inclusive education?
3. **Lead language for the video:** Kannada lead with a Hindi switch (my plan), or something else? Who speaks in the video?
4. **GitHub:** is `gh` logged in on this Mac so I can create the public repo and push, or will you push it?
5. **Scope:** P0 + P1 as above, and P2 only if there's time. Approve, or change anything?
