// The lesson screen: a top bar (Home, title, Learn → Do → Check, language,
// voice), the workspace (the board or Hisaab, both kept mounted so
// Excalidraw and the app keep their state) and Curzor's coach panel.

import { memo, useEffect, useRef, useState, type FormEvent } from "react";
import { pickLocalized, type LanguageCode } from "../../../shared/languages";
import { BoardView } from "../board/BoardView";
import { PointerOverlay } from "../overlay/PointerOverlay";
import { HisaabApp } from "../practice/hisaab/HisaabApp";
import { LanguagePicker, Wordmark } from "./chrome";
import { ErrorBoundary } from "./ErrorBoundary";
import {
  AppWindowIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  BoardIcon,
  BriefcaseIcon,
  CheckIcon,
  CloseIcon,
  HelpIcon,
  KeyboardIcon,
  ListIcon,
  MicIcon,
  PlayIcon,
  RepeatIcon,
  SendIcon,
  SparkIcon,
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
  const activeIndex = phase === "done" ? PHASE_STEPS.length : PHASE_STEPS.findIndex((step) => step.phases.includes(phase));
  const title = pack ? pickLocalized(pack.title, language) : t("askAnythingBoard", language);
  return (
    <header className="learn-top">
      <div className="flex min-w-0 items-center gap-3">
        <button type="button" className="btn-ghost" onClick={() => session.goHome()}>
          <ArrowLeftIcon size={17} />
          <span>{t("home", language)}</span>
        </button>
        <span className="top-divider" aria-hidden="true" />
        <Wordmark compact />
        <span className="top-divider" aria-hidden="true" />
        <div className="min-w-0 truncate text-[15px] font-semibold text-fg">{title}</div>
      </div>

      <nav className="phase-track" aria-label="Lesson progress">
        {phase === "ask" ? (
          <span className="phase-pill" data-state="current">
            <span className="phase-num">
              <MicIcon size={13} />
            </span>
            {t("phaseAsk", language)}
          </span>
        ) : (
          PHASE_STEPS.map((step, index) => {
            const state = index < activeIndex ? "done" : index === activeIndex ? "current" : "todo";
            return (
              <div key={step.key} className="flex items-center gap-2">
                {index > 0 ? <span className="phase-link" data-done={index <= activeIndex} aria-hidden="true" /> : null}
                <span className="phase-pill" data-state={state} aria-current={state === "current" ? "step" : undefined}>
                  <span className="phase-num">{state === "done" ? <CheckIcon size={13} strokeWidth={2.4} /> : index + 1}</span>
                  {t(step.key, language)}
                </span>
              </div>
            );
          })
        )}
      </nav>

      <div className="flex items-center justify-end gap-2">
        <LanguagePicker language={language} onChange={(code) => session.setLanguage(code)} />
        <button
          type="button"
          className="btn-ghost"
          data-active={voiceOn}
          aria-pressed={voiceOn}
          onClick={() => session.toggleVoice()}
          title={voiceOn ? t("voiceOn", language) : t("voiceOff", language)}
        >
          {voiceOn ? <VolumeIcon size={17} /> : <VolumeOffIcon size={17} />}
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
        <div className="segmented" role="tablist" aria-label="Workspace view">
          <button type="button" role="tab" aria-selected={view === "board"} data-active={view === "board"} onClick={() => session.setView("board")}>
            <BoardIcon size={16} />
            <span>{t("board", language)}</span>
          </button>
          <button type="button" role="tab" aria-selected={view === "practice"} data-active={view === "practice"} onClick={() => session.setView("practice")}>
            <AppWindowIcon size={16} />
            <span>Hisaab</span>
          </button>
          <span className="segmented-thumb" data-position={view === "board" ? "first" : "second"} aria-hidden="true" />
        </div>
        <div className="workspace-context">
          {view === "practice" ? <span className="hisaab-dot" aria-hidden="true" /> : <span className="board-dot" aria-hidden="true" />}
          <span className="truncate">{context}</span>
        </div>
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
      <div className="flex items-center justify-between gap-4">
        <span className="eyebrow">{t("questionOf", language, { n: quiz.index + 1, total: quiz.total })}</span>
        <div className="flex items-center gap-1.5" aria-hidden="true">
          {pack.quiz.questions.map((candidate, index) => (
            <span key={candidate.id} className="quiz-dot" data-state={index < quiz.index ? "done" : index === quiz.index ? "current" : "todo"} />
          ))}
        </div>
      </div>
      <p className="quiz-question mt-3">{pickLocalized(question.ask, language)}</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {quiz.awaiting && talk !== "listening" ? (
          <span className="answer-hint">
            <MicIcon size={15} />
            {t("sayYourAnswer", language)}
          </span>
        ) : null}
        {talk === "listening" ? (
          <span className="answer-hint" data-live="true">
            <span className="live-dot" aria-hidden="true" />
            {t("listening", language)}
          </span>
        ) : null}
        {quiz.attempts > 0 ? <span className="result-chip" data-tone="amber">{t("tryAgain", language)}</span> : null}
        <span className="ml-auto text-[13px] text-fg-3">{t("correctSoFar", language, { n: quiz.correct })}</span>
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

  return (
    <aside className="coach" aria-label="Curzor">
      <div className="coach-head">
        <Orb talk={talk} size={54} />
        <div className="min-w-0">
          <div className="text-[16px] font-semibold text-fg">Curzor</div>
          <div className="coach-status" data-state={talk}>
            <span className="coach-status-dot" aria-hidden="true" />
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
              <div className="flex flex-col items-start gap-2 px-1">
                {ASK_PROMPTS[language].map((prompt) => (
                  <button key={prompt} type="button" className="prompt-chip" onClick={() => session.submitText(prompt)}>
                    <SparkIcon size={14} className="text-blue" />
                    <span>{prompt}</span>
                  </button>
                ))}
              </div>
            </>
          )
        ) : phase === "quiz" && snapshot.quiz ? (
          <>
            <QuizPanel snapshot={snapshot} />
            <div className="steps-summary" data-complete={steps.length > 0 && doneCount === steps.length}>
              {doneCount === steps.length ? <CheckIcon size={14} strokeWidth={2.6} /> : <ListIcon size={14} />}
              <span>
                {tr("steps")}: {tr("stepsDoneOf", { n: doneCount, total: steps.length })}
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="section-head">
              <span className="eyebrow">{tr("steps")}</span>
              {steps.length > 0 ? <span className="text-[12.5px] text-fg-3">{tr("stepsDoneOf", { n: doneCount, total: steps.length })}</span> : null}
            </div>
            {phase === "intro" || phase === "concept" ? <p className="mb-2 text-[13px] text-fg-3">{tr("stepsAppearHere")}</p> : null}
            <StepList steps={steps} language={language} dim={phase === "intro" || phase === "concept"} frozen={phase !== "practice"} />
          </>
        )}
      </div>

      <div className="coach-controls">
        <div className="flex flex-wrap gap-2">
          {phase === "done" && stats ? (
            <button type="button" className="chip" data-emphasis="true" onClick={() => session.openSkillCard()}>
              <TrophyIcon size={15} />
              {tr("showResult")}
            </button>
          ) : (
            <button type="button" className="chip" data-emphasis={waitingForNext} onClick={() => session.next()}>
              <ArrowRightIcon size={15} />
              {tr("next")}
            </button>
          )}
          <button type="button" className="chip" onClick={() => session.repeat()}>
            <RepeatIcon size={15} />
            {tr("repeat")}
          </button>
          {pack ? (
            <button type="button" className="chip" onClick={() => session.help()}>
              <HelpIcon size={15} />
              {tr("help")}
            </button>
          ) : null}
          {canCarryOn ? (
            <button type="button" className="chip chip-enter" data-emphasis="true" onClick={() => session.carryOn()}>
              <PlayIcon size={14} />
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
            <span className="step-mark">{status === "done" ? <CheckIcon size={14} strokeWidth={2.6} /> : index + 1}</span>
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
      <span className="mic-button-icon">
        <MicIcon size={20} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col items-start text-left">
        <span className="truncate text-[15px] font-semibold">{labels.main}</span>
        {labels.hint ? <span className="truncate text-[12px] opacity-60">{labels.hint}</span> : null}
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
      <KeyboardIcon size={17} className="shrink-0 text-fg-3" />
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
        <SendIcon size={16} />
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
  const tiles: { value: string; label: string; tone?: "green" | "blue" | "amber" }[] = [
    { value: `${stats.stepsDone}/${stats.stepsTotal}`, label: t("stepsDone", language), tone: "green" },
    { value: String(stats.stepsWithoutHelp), label: t("withoutHelp", language), tone: "blue" },
    { value: String(stats.mistakesCaught), label: t("mistakesCaught", language), tone: "amber" },
    { value: `${stats.quizCorrect}/${stats.quizTotal}`, label: t("quizScore", language), tone: "green" },
    { value: formatDuration(stats.durationMs), label: t("timeTaken", language) },
  ];
  return (
    <div className="modal-backdrop" role="presentation" onPointerDown={(event) => event.target === event.currentTarget && session.closeSkillCard()}>
      <div ref={dialogRef} tabIndex={-1} className="skill-modal" role="dialog" aria-modal="true" aria-labelledby="skill-card-title">
        <button type="button" className="modal-close" onClick={() => session.closeSkillCard()} aria-label={t("close", language)}>
          <CloseIcon size={17} />
        </button>
        <div className="success-badge" aria-hidden="true">
          <CheckIcon size={38} strokeWidth={2.6} />
        </div>
        <div className="eyebrow mt-5 text-green">{t("skillEarned", language)}</div>
        <h2 id="skill-card-title" className="mt-2 text-center text-[26px] font-semibold leading-tight text-fg">
          {pack ? pickLocalized(pack.title, language) : ""}
        </h2>
        {pack ? <div className="mt-1 text-[13px] text-fg-3">{pack.skill}</div> : null}

        <div className="stats-grid">
          {tiles.map((tile) => (
            <div key={tile.label} className="stat-tile" data-tone={tile.tone ?? "plain"}>
              <div className="stat-value">{tile.value}</div>
              <div className="stat-label">{tile.label}</div>
            </div>
          ))}
        </div>

        <div className="jobs-box">
          <div className="jobs-icon">
            <BriefcaseIcon size={20} />
          </div>
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-fg">{t("jobsTitle", language)}</div>
            {pack ? (
              <p className="mt-1 text-[13.5px] text-fg-2">
                <span className="text-fg">{t("readyFor", language)}:</span> {pickLocalized(pack.jobRoles, language)}
              </p>
            ) : null}
            <p className="mt-1 text-[13px] leading-relaxed text-fg-3">{t("jobsProof", language)}</p>
            {stats.struggles.length > 0 ? (
              <p className="mt-2 text-[13px] text-amber">
                {t("toRevise", language)}: {stats.struggles.join(" · ")}
              </p>
            ) : null}
          </div>
        </div>

        <div className="mt-6 flex w-full items-center justify-end gap-3">
          <button type="button" className="btn-secondary" onClick={() => session.goHome()}>
            {t("home", language)}
          </button>
          <button type="button" className="btn-primary" onClick={() => session.practiceAgain()}>
            <RepeatIcon size={16} />
            {t("practiceAgain", language)}
          </button>
        </div>
      </div>
    </div>
  );
}
