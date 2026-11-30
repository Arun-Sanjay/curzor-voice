// The lesson screen: a frosted bar (Home, the lesson, Learn → Do → Check,
// language, voice), the workspace (the board, and Hisaab for hands-on
// lessons; both stay mounted so Excalidraw and the app keep their state) and
// Curzor's coach panel. Board-only lessons (no practice app) go Learn → Check
// and never show Hisaab.

import { memo, useEffect, useRef, useState, type FormEvent } from "react";
import { pickLocalized, type LanguageCode } from "../../../shared/languages";
import type { SkillPack } from "../../../shared/pack";
import { BoardView } from "../board/BoardView";
import { PointerOverlay } from "../overlay/PointerOverlay";
import { HisaabApp } from "../practice/hisaab/HisaabApp";
import { LanguagePicker } from "./chrome";
import { ErrorBoundary } from "./ErrorBoundary";
import {
  ArrowRightIcon,
  BriefcaseIcon,
  CheckIcon,
  ChevronLeftIcon,
  CloseIcon,
  HelpIcon,
  MicIcon,
  PlayIcon,
  RepeatIcon,
  SendIcon,
  TrophyIcon,
  VolumeIcon,
  VolumeOffIcon,
} from "./icons";
import { Orb, talkLabels, usePushToTalk } from "./Orb";
import type { Phase, SessionSnapshot, StepItem } from "./session";
import { useLevelVariable, useSessionController, useSnapshot } from "./sessionContext";
import { ASK_PROMPTS, t, type UiKey } from "./strings";

// The board and the app re-render only when their own controllers change.
const StableBoardView = memo(BoardView);
const StableHisaabApp = memo(HisaabApp);

/** True for lessons done hands-on in a practice app (Hisaab); false for board-only lessons. */
export function hasPractice(pack: SkillPack | null): boolean {
  if (!pack || String(pack.app) === "none") return false;
  const practice = (pack as { practice?: { steps?: unknown[] } }).practice;
  return Boolean(practice?.steps && practice.steps.length > 0);
}

export function LearnScreen() {
  const snapshot = useSnapshot();
  return (
    <div className="learn-screen screen-enter" lang={snapshot.language}>
      <TopBar snapshot={snapshot} />
      <div className="learn-body">
        <Workspace snapshot={snapshot} />
        <CoachPanel snapshot={snapshot} />
      </div>
      {snapshot.skillCardOpen && snapshot.stats ? <SkillCardModal snapshot={snapshot} /> : null}
    </div>
  );
}

// ── Top bar ─────────────────────────────────────────────────────────────────

const PHASE_STEPS: { key: UiKey; phases: Phase[] }[] = [
  { key: "phaseLearn", phases: ["intro", "concept"] },
  { key: "phaseDo", phases: ["practice"] },
  { key: "phaseCheck", phases: ["quiz"] },
];

function TopBar({ snapshot }: { snapshot: SessionSnapshot }) {
  const session = useSessionController();
  const { language, pack, phase, voiceOn } = snapshot;
  const phases = hasPractice(pack) ? PHASE_STEPS : PHASE_STEPS.filter((step) => step.key !== "phaseDo");
  const activeIndex = phase === "done" ? phases.length : phases.findIndex((step) => step.phases.includes(phase));
  const title = pack ? pickLocalized(pack.title, language) : t("askAnything", language);
  return (
    <header className="learn-top">
      <div className="learn-top-left">
        <button type="button" className="back-link" onClick={() => session.goHome()}>
          <ChevronLeftIcon size={17} strokeWidth={2} />
          <span>{t("home", language)}</span>
        </button>
        <span className="top-divider" aria-hidden="true" />
        <div className="learn-title">{title}</div>
      </div>

      <nav className="progress" aria-label="Lesson progress">
        {phase === "ask" ? (
          <span className="progress-step" data-state="current">
            <span className="progress-num">
              <MicIcon size={12} strokeWidth={2.2} />
            </span>
            {t("phaseAsk", language)}
          </span>
        ) : (
          phases.map((step, index) => {
            const state = index < activeIndex ? "done" : index === activeIndex ? "current" : "todo";
            return (
              <div key={step.key} className="progress-item">
                {index > 0 ? <span className="progress-sep" data-done={index <= activeIndex} aria-hidden="true" /> : null}
                <span className="progress-step" data-state={state} aria-current={state === "current" ? "step" : undefined}>
                  <span className="progress-num">{state === "done" ? <CheckIcon size={12} strokeWidth={2.8} /> : index + 1}</span>
                  {t(step.key, language)}
                </span>
              </div>
            );
          })
        )}
      </nav>

      <div className="learn-top-right">
        <LanguagePicker language={language} onChange={(code) => session.setLanguage(code)} />
        <button
          type="button"
          className="toggle"
          data-active={voiceOn}
          aria-pressed={voiceOn}
          onClick={() => session.toggleVoice()}
          title={voiceOn ? t("voiceOn", language) : t("voiceOff", language)}
        >
          {voiceOn ? <VolumeIcon size={16} /> : <VolumeOffIcon size={16} />}
          <span>{voiceOn ? t("voiceOn", language) : t("voiceOff", language)}</span>
        </button>
      </div>
    </header>
  );
}

// ── Workspace ───────────────────────────────────────────────────────────────

function Workspace({ snapshot }: { snapshot: SessionSnapshot }) {
  const session = useSessionController();
  const hisaabRef = useRef<HTMLDivElement>(null);
  const { view, language, pointer, phase, pack } = snapshot;
  const showPointer = view === "practice" && (phase === "practice" || phase === "ask");
  // Hisaab is part of hands-on lessons only (or on screen because the tutor opened it).
  const showHisaabTab = hasPractice(pack) || view === "practice";
  const quiz = snapshot.quiz;
  const context =
    view === "practice"
      ? t("practiceIn", language, { app: "Hisaab" })
      : pack && (phase === "intro" || phase === "concept")
        ? pickLocalized(pack.concept.title, language)
        : phase === "quiz" && quiz
          ? `${t("phaseCheck", language)} · ${t("questionOf", language, { n: quiz.index + 1, total: quiz.total })}`
          : t("board", language);

  return (
    <section className="workspace" aria-label="Workspace">
      <div className="workspace-bar">
        {showHisaabTab ? (
          <div className="segmented" role="tablist" aria-label="Workspace view">
            <span className="segmented-thumb" data-position={view === "board" ? "first" : "second"} aria-hidden="true" />
            <button type="button" role="tab" aria-selected={view === "board"} data-active={view === "board"} onClick={() => session.setView("board")}>
              {t("board", language)}
            </button>
            <button type="button" role="tab" aria-selected={view === "practice"} data-active={view === "practice"} onClick={() => session.setView("practice")}>
              Hisaab
            </button>
          </div>
        ) : (
          <div className="workspace-name">{t("board", language)}</div>
        )}
        {/* Not a second "Board" next to the name. */}
        {context !== t("board", language) ? (
          <div className="workspace-context">
            <span className="truncate">{context}</span>
          </div>
        ) : null}
      </div>

      <div className="workspace-body">
        <div className="workspace-layer" data-active={view === "board"} aria-hidden={view !== "board"}>
          <ErrorBoundary label="The board">
            <StableBoardView controller={session.board} className="h-full w-full" />
          </ErrorBoundary>
        </div>
        <div className="workspace-layer hisaab-layer" data-active={view === "practice"} aria-hidden={view !== "practice"} ref={hisaabRef}>
          <ErrorBoundary label="Hisaab">
            <StableHisaabApp controller={session.hisaab} />
          </ErrorBoundary>
          <PointerOverlay container={hisaabRef} targetId={showPointer ? pointer.targetId : null} label={pointer.label} tone={pointer.tone} />
        </div>
      </div>
    </section>
  );
}

/** The question being asked, in the coach panel (the board stays clear to look at while answering). */
function QuizPanel({ snapshot }: { snapshot: SessionSnapshot }) {
  const { quiz, pack, language, talk } = snapshot;
  if (!quiz || !pack) return null;
  const question = pack.quiz.questions[quiz.index];
  if (!question) return null;
  return (
    <div className="quiz-card" key={question.id}>
      <div className="quiz-head">
        <span className="eyebrow">{t("questionOf", language, { n: quiz.index + 1, total: quiz.total })}</span>
        <div className="quiz-progress" aria-hidden="true">
          {pack.quiz.questions.map((candidate, index) => (
            <span key={candidate.id} data-state={index < quiz.index ? "done" : index === quiz.index ? "current" : "todo"} />
          ))}
        </div>
      </div>
      <p className="quiz-question">{pickLocalized(question.ask, language)}</p>
      <div className="quiz-foot">
        {quiz.awaiting && talk !== "listening" ? (
          <span className="answer-hint">
            <MicIcon size={14} strokeWidth={2} />
            {t("sayYourAnswer", language)}
          </span>
        ) : null}
        {talk === "listening" ? (
          <span className="answer-hint" data-live="true">
            <span className="live-dot" aria-hidden="true" />
            {t("listening", language)}
          </span>
        ) : null}
        {quiz.attempts > 0 ? <span className="result-chip">{t("tryAgain", language)}</span> : null}
        <span className="quiz-score">{t("correctSoFar", language, { n: quiz.correct })}</span>
      </div>
    </div>
  );
}

// ── Coach panel ─────────────────────────────────────────────────────────────

function CoachPanel({ snapshot }: { snapshot: SessionSnapshot }) {
  const session = useSessionController();
  const { language, talk, caption, lastHeard, partial, phase, canCarryOn, waitingForNext, steps, guide, pack, stats } = snapshot;
  const tr = (key: UiKey, vars?: Record<string, string | number>) => t(key, language, vars);
  const statusText =
    talk === "listening"
      ? tr("listening")
      : talk === "transcribing"
        ? tr("understanding")
        : talk === "thinking"
          ? tr("thinking")
          : talk === "speaking"
            ? tr("speaking")
            : tr("ready");

  const heardLine = talk === "listening" || talk === "transcribing" ? partial : lastHeard;
  const doneCount = steps.filter((step) => step.status === "done").length;
  const handsOn = hasPractice(pack);

  return (
    <aside className="coach" aria-label="Curzor">
      <div className="coach-head">
        <Orb talk={talk} size={36} />
        <div className="min-w-0">
          <div className="coach-name">Curzor</div>
          <div className="coach-status" data-state={talk}>
            {statusText}
          </div>
        </div>
      </div>

      <div className="coach-captions" aria-live="polite">
        {heardLine ? (
          <p className="heard-line">
            <span className="heard-label">{tr("you")}</span>
            <span className="heard-text">“{heardLine}”</span>
          </p>
        ) : null}
        <p key={caption} className="caption-line caption-in">
          {caption || (phase === "ask" ? tr("askModeHint") : tr("askAnytime"))}
        </p>
        {waitingForNext ? <p className="coach-hint">{tr("waitingNext", { next: tr("next") })}</p> : null}
        {canCarryOn ? <p className="coach-hint">{tr("canCarryOnHint")}</p> : null}
      </div>

      <div className="coach-section">
        {phase === "ask" ? (
          guide && guide.steps.length > 0 ? (
            <>
              <div className="section-head">
                <span className="eyebrow">{guide.title}</span>
              </div>
              <ol className="step-list">
                {guide.steps.map((step, index) => (
                  <li key={step.id} className="step-row" data-status="todo">
                    <span className="step-mark">{index + 1}</span>
                    <span className="step-title">{step.text}</span>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <>
              <div className="section-head">
                <span className="eyebrow">{tr("tryAsking")}</span>
              </div>
              <div className="ask-prompts">
                {ASK_PROMPTS[language].map((prompt) => (
                  <button key={prompt} type="button" className="suggestion" onClick={() => session.submitText(prompt)}>
                    “{prompt}”
                  </button>
                ))}
              </div>
            </>
          )
        ) : phase === "quiz" && snapshot.quiz ? (
          <>
            <QuizPanel snapshot={snapshot} />
            {handsOn && steps.length > 0 ? (
              <div className="steps-summary" data-complete={doneCount === steps.length}>
                {doneCount === steps.length ? <CheckIcon size={14} strokeWidth={2.6} /> : null}
                <span>
                  {tr("steps")}: {tr("stepsDoneOf", { n: doneCount, total: steps.length })}
                </span>
              </div>
            ) : null}
          </>
        ) : handsOn ? (
          <>
            <div className="section-head">
              <span className="eyebrow">{tr("steps")}</span>
              {steps.length > 0 ? <span className="section-count">{tr("stepsDoneOf", { n: doneCount, total: steps.length })}</span> : null}
            </div>
            {phase === "intro" || phase === "concept" ? <p className="section-note">{tr("stepsAppearHere")}</p> : null}
            <StepList steps={steps} language={language} dim={phase === "intro" || phase === "concept"} frozen={phase !== "practice"} />
          </>
        ) : pack ? (
          <LessonPlan phase={phase} questionCount={pack.quiz.questions.length} language={language} />
        ) : null}
      </div>

      <div className="coach-controls">
        <div className="chip-row">
          {phase === "done" && stats ? (
            <button type="button" className="chip" data-emphasis="true" onClick={() => session.openSkillCard()}>
              <TrophyIcon size={15} />
              {tr("showResult")}
            </button>
          ) : (
            <button type="button" className="chip" data-emphasis={waitingForNext} onClick={() => session.next()}>
              {tr("next")}
              <ArrowRightIcon size={14} />
            </button>
          )}
          <button type="button" className="chip" onClick={() => session.repeat()}>
            <RepeatIcon size={14} />
            {tr("repeat")}
          </button>
          {pack ? (
            <button type="button" className="chip" onClick={() => session.help()}>
              <HelpIcon size={14} />
              {tr("help")}
            </button>
          ) : null}
          {canCarryOn ? (
            <button type="button" className="chip chip-enter" data-emphasis="true" onClick={() => session.carryOn()}>
              <PlayIcon size={13} />
              {tr("carryOn")}
            </button>
          ) : null}
        </div>
        <MicButton snapshot={snapshot} />
        <TypeBox language={language} />
      </div>
    </aside>
  );
}

/** A board-only lesson's two parts: learn on the board, then answer by voice. */
function LessonPlan({ phase, questionCount, language }: { phase: Phase; questionCount: number; language: LanguageCode }) {
  const learnDone = phase === "quiz" || phase === "done";
  const rows = [
    { id: "board", title: t("planBoard", language), status: learnDone ? "done" : "current" },
    { id: "quiz", title: t("planQuiz", language, { n: questionCount }), status: phase === "done" ? "done" : learnDone ? "current" : "todo" },
  ];
  return (
    <>
      <div className="section-head">
        <span className="eyebrow">{t("inThisLesson", language)}</span>
      </div>
      <ol className="step-list">
        {rows.map((row, index) => (
          <li key={row.id} className="step-row" data-status={row.status}>
            <span className="step-mark">{row.status === "done" ? <CheckIcon size={13} strokeWidth={2.8} /> : index + 1}</span>
            <span className="step-title">{row.title}</span>
          </li>
        ))}
      </ol>
    </>
  );
}

/** frozen: outside practice no step is "current" (nothing is being pointed at). */
function StepList({ steps, language, dim, frozen }: { steps: StepItem[]; language: LanguageCode; dim: boolean; frozen: boolean }) {
  const currentRef = useRef<HTMLLIElement>(null);
  const currentId = frozen ? undefined : steps.find((step) => step.status === "current")?.id;
  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [currentId]);
  if (steps.length === 0) return null;
  return (
    <ol className="step-list" data-dim={dim}>
      {steps.map((step, index) => {
        const status = frozen && step.status === "current" ? "todo" : step.status;
        return (
          <li key={step.id} ref={status === "current" ? currentRef : undefined} className="step-row" data-status={status}>
            <span className="step-mark">{status === "done" ? <CheckIcon size={13} strokeWidth={2.8} /> : index + 1}</span>
            <span className="step-title">{pickLocalized(step.title, language)}</span>
          </li>
        );
      })}
    </ol>
  );
}

function MicButton({ snapshot }: { snapshot: SessionSnapshot }) {
  const { talk, language } = snapshot;
  const pushToTalk = usePushToTalk();
  const ref = useRef<HTMLButtonElement>(null);
  useLevelVariable(ref, talk === "listening");
  const labels = talkLabels(talk, pushToTalk.latched, (key) => t(key, language));
  return (
    <button ref={ref} type="button" className="mic-button" data-state={talk} aria-pressed={talk === "listening"} {...pushToTalk.handlers}>
      <span className="mic-button-icon">{talk === "listening" ? <span className="live-dot" aria-hidden="true" /> : <MicIcon size={18} strokeWidth={2} />}</span>
      <span className="mic-button-text">
        <span className="mic-button-main">{labels.main}</span>
        {labels.hint ? <span className="mic-button-hint">{labels.hint}</span> : null}
      </span>
      <span className="mic-bars" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
        <i />
      </span>
    </button>
  );
}

function TypeBox({ language }: { language: LanguageCode }) {
  const session = useSessionController();
  const [text, setText] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = text.trim();
    if (!value) return;
    setText("");
    session.submitText(value);
  };
  return (
    <form className="type-box" onSubmit={submit}>
      <input
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={t("typePlaceholder", language)}
        aria-label={t("typeInstead", language)}
        enterKeyHint="send"
        autoComplete="off"
        spellCheck={false}
      />
      <button type="submit" className="type-send" disabled={!text.trim()} aria-label={t("send", language)}>
        <SendIcon size={15} />
      </button>
    </form>
  );
}

// ── Skill card ──────────────────────────────────────────────────────────────

function formatDuration(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.round(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function SkillCardModal({ snapshot }: { snapshot: SessionSnapshot }) {
  const session = useSessionController();
  const { stats, pack, language } = snapshot;
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    dialogRef.current?.focus({ preventScroll: true });
  }, []);
  if (!stats) return null;
  const handsOn = stats.stepsTotal > 0;
  const tiles: { value: string; label: string }[] = [
    ...(handsOn
      ? [
          { value: `${stats.stepsDone}/${stats.stepsTotal}`, label: t("stepsDone", language) },
          { value: String(stats.stepsWithoutHelp), label: t("withoutHelp", language) },
          { value: String(stats.mistakesCaught), label: t("mistakesCaught", language) },
        ]
      : []),
    { value: `${stats.quizCorrect}/${stats.quizTotal}`, label: t("quizScore", language) },
    { value: formatDuration(stats.durationMs), label: t("timeTaken", language) },
  ];
  return (
    <div className="modal-backdrop" role="presentation" onPointerDown={(event) => event.target === event.currentTarget && session.closeSkillCard()}>
      <div ref={dialogRef} tabIndex={-1} className="skill-modal" role="dialog" aria-modal="true" aria-labelledby="skill-card-title">
        <button type="button" className="modal-close" onClick={() => session.closeSkillCard()} aria-label={t("close", language)}>
          <CloseIcon size={16} strokeWidth={2.2} />
        </button>
        <div className="success-mark" aria-hidden="true">
          <CheckIcon size={30} strokeWidth={2.6} />
        </div>
        <p className="skill-eyebrow">{t("skillEarned", language)}</p>
        <h2 id="skill-card-title" className="skill-title">
          {pack ? pickLocalized(pack.title, language) : ""}
        </h2>
        {pack ? <p className="skill-sub">{pack.skill}</p> : null}

        <div className="stats" style={{ gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }}>
          {tiles.map((tile) => (
            <div key={tile.label} className="stat">
              <div className="stat-value">{tile.value}</div>
              <div className="stat-label">{tile.label}</div>
            </div>
          ))}
        </div>

        <div className="jobs-box">
          <div className="jobs-icon">
            <BriefcaseIcon size={19} />
          </div>
          <div className="min-w-0">
            <div className="jobs-title">{t("jobsTitle", language)}</div>
            {pack ? (
              <p className="jobs-line">
                <span className="jobs-strong">{t("readyFor", language)}:</span> {pickLocalized(pack.jobRoles, language)}
              </p>
            ) : null}
            <p className="jobs-proof">{handsOn ? t("jobsProof", language) : t("jobsProofBoard", language)}</p>
            {stats.struggles.length > 0 ? (
              <p className="jobs-revise">
                {t("toRevise", language)}: {stats.struggles.join(" · ")}
              </p>
            ) : null}
          </div>
        </div>

        <div className="skill-actions">
          <button type="button" className="btn btn-secondary" onClick={() => session.goHome()}>
            {t("home", language)}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => session.practiceAgain()}>
            {t("practiceAgain", language)}
          </button>
        </div>
      </div>
    </div>
  );
}
