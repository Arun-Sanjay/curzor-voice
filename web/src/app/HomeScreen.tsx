// Home: pick a language, hold the orb (or Space) and ask, or start a skill.
// Everything here also works by voice: "GST bill hege maadodu?" opens the
// GST lesson in the language you speak.

import { LANGUAGES, pickLocalized, type LanguageCode } from "../../../shared/languages";
import type { PackSummary } from "../../../shared/pack";
import { ArrowRightIcon, BoardIcon, ClockIcon, InfoIcon, ListIcon, ReceiptIcon, SparkIcon } from "./icons";
import { Orb, talkLabels, usePushToTalk } from "./Orb";
import { useSessionController, useSnapshot } from "./sessionContext";
import { EXAMPLE_PROMPTS, t, type UiKey } from "./strings";
import { StatusBadges, Wordmark } from "./chrome";

export function HomeScreen() {
  const session = useSessionController();
  const snapshot = useSnapshot();
  const { language, talk, partial, caption, packs, packsStatus, config } = snapshot;
  const pushToTalk = usePushToTalk();
  const tr = (key: UiKey, vars?: Record<string, string | number>) => t(key, language, vars);
  const labels = talkLabels(talk, pushToTalk.latched, (key) => tr(key));
  const listening = talk === "listening";

  // Under the orb: live words while listening, else what Curzor just said.
  const liveLine = listening || talk === "transcribing" ? partial : talk === "speaking" || talk === "thinking" ? caption : "";

  return (
    <div className="home-screen screen-enter" lang={language}>
      <div className="home-backdrop" aria-hidden="true" />
      <header className="relative z-10 flex items-center justify-between gap-6 px-8 pt-5">
        <Wordmark />
        <StatusBadges snapshot={snapshot} />
      </header>

      <main className="relative z-10 mx-auto flex w-full max-w-[1120px] flex-col items-center px-8 pb-10">
        <section className="flex w-full flex-col items-center pt-[clamp(12px,2.6vh,40px)] text-center">
          <h1 className="hero-title">{tr("heroLine")}</h1>
          <p className="hero-sub mt-3 max-w-[720px]">{tr("heroSub")}</p>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5" role="radiogroup" aria-label={tr("yourLanguage")}>
            {LANGUAGES.map((info) => (
              <button
                key={info.code}
                type="button"
                role="radio"
                aria-checked={info.code === language}
                className="lang-chip"
                data-selected={info.code === language}
                lang={info.code}
                onClick={() => session.setLanguage(info.code)}
              >
                <span className="lang-chip-name">{info.nativeName}</span>
                {!info.hasPreparedContent ? <span className="lang-chip-tag">{tr("liveTutorOnly")}</span> : null}
              </button>
            ))}
          </div>

          <div className="mt-[clamp(4px,1vh,24px)] flex flex-col items-center">
            <button type="button" className="orb-button" aria-label={tr("holdToTalk")} aria-pressed={listening} {...pushToTalk.handlers}>
              <Orb talk={talk} size={132} showMic />
            </button>
            <div className="mt-2 flex flex-col items-center gap-1" aria-live="polite">
              <div className="text-[17px] font-semibold text-fg">{labels.main}</div>
              {/* Live words while listening, Curzor's line while it answers, else the hint. */}
              <div className="home-live-line">
                {liveLine ? (
                  <span key={liveLine} className="caption-in">
                    {liveLine}
                  </span>
                ) : (
                  <span className="flex items-center justify-center gap-2 text-[13px] text-fg-3">
                    {labels.hint ? <span>{labels.hint}</span> : null}
                    {talk === "idle" || talk === "speaking" ? <kbd className="kbd">Space</kbd> : null}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            <span className="mr-1 text-[13px] text-fg-3">{tr("trySaying")}</span>
            {EXAMPLE_PROMPTS[language].map((prompt) => (
              <button key={prompt} type="button" className="prompt-chip" onClick={() => session.submitText(prompt)}>
                <SparkIcon size={14} className="text-blue" />
                <span>{prompt}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="mt-[clamp(16px,2.6vh,40px)] w-full">
          <h2 className="section-title">{tr("skillsTitle")}</h2>
          <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(380px,1fr))] gap-4">
            {packsStatus === "loading" ? <SkeletonCard /> : null}
            {packsStatus === "error" ? <PacksErrorCard language={language} onRetry={() => void session.reconnect()} /> : null}
            {packsStatus === "ready"
              ? packs.map((pack) => (
                  <PackCard
                    key={pack.id}
                    pack={pack}
                    language={language}
                    opening={snapshot.openingPackId === pack.id}
                    disabled={snapshot.openingPackId !== null}
                    onStart={() => void session.startPack(pack.id)}
                  />
                ))
              : null}
            <AskCard language={language} ready={config.llm.ready} onOpen={() => session.openAsk()} />
          </div>
        </section>

        <footer className="mt-8 flex items-center gap-2 text-[12.5px] text-fg-3">
          <InfoIcon size={14} />
          <span>{tr("footer")}</span>
        </footer>
      </main>
    </div>
  );
}

function PackCard({
  pack,
  language,
  opening,
  disabled,
  onStart,
}: {
  pack: PackSummary;
  language: LanguageCode;
  opening: boolean;
  disabled: boolean;
  onStart: () => void;
}) {
  const appName = pack.app === "hisaab" ? "Hisaab" : pack.app;
  return (
    <article className="skill-card">
      <div className="flex items-start gap-4">
        <div className="skill-card-icon">
          <ReceiptIcon size={22} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <h3 className="text-[19px] font-semibold leading-snug text-fg">{pickLocalized(pack.title, language)}</h3>
            <span className="skill-tag mt-0.5 shrink-0">{pack.skill}</span>
          </div>
          <p className="mt-1 text-[14px] leading-relaxed text-fg-2">{pickLocalized(pack.subtitle, language)}</p>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-fg-2">
            <span className="inline-flex items-center gap-1.5">
              <ClockIcon size={15} className="text-fg-3" />
              {t("minutes", language, { n: pack.minutes })}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ListIcon size={15} className="text-fg-3" />
              {t("stepsCount", language, { n: pack.stepCount })}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="hisaab-dot" aria-hidden="true" />
              {t("practiceIn", language, { app: appName })}
            </span>
          </div>
          <p className="mt-2 text-[13px] text-fg-3">
            <span className="text-fg-2">{t("forRoles", language)}:</span> {pickLocalized(pack.jobRoles, language)}
          </p>
        </div>
      </div>
      <div className="mt-auto flex items-center justify-between gap-3 pt-4 pl-[62px]">
        <div className="flex flex-wrap gap-1.5">
          {pack.languages.map((code) => {
            const info = LANGUAGES.find((candidate) => candidate.code === code);
            return (
              <span key={code} className="mini-lang" data-active={code === language} lang={code}>
                {info?.nativeName ?? code}
              </span>
            );
          })}
        </div>
        <button type="button" className="btn-primary" onClick={onStart} disabled={disabled}>
          {opening ? <span className="spinner" aria-hidden="true" /> : null}
          <span>{opening ? t("opening", language) : t("start", language)}</span>
          {!opening ? <ArrowRightIcon size={17} /> : null}
        </button>
      </div>
    </article>
  );
}

function AskCard({ language, ready, onOpen }: { language: LanguageCode; ready: boolean; onOpen: () => void }) {
  return (
    <article className="skill-card ask-card" data-disabled={!ready}>
      <div className="flex items-start gap-4">
        <div className="skill-card-icon skill-card-icon-violet">
          <BoardIcon size={22} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <h3 className="text-[19px] font-semibold leading-snug text-fg">{t("askAnythingBoard", language)}</h3>
            <span className="skill-tag mt-0.5 shrink-0">AI</span>
          </div>
          <p className="mt-1 text-[14px] leading-relaxed text-fg-2">{t("askAnythingSub", language)}</p>
          {!ready ? (
            <p className="key-note mt-3">
              <InfoIcon size={15} className="shrink-0" />
              <span>{t("needsAiKey", language)}</span>
            </p>
          ) : null}
        </div>
      </div>
      <div className="mt-auto flex items-center justify-end pt-4">
        <button type="button" className={ready ? "btn-primary" : "btn-secondary"} onClick={onOpen} disabled={!ready}>
          <span>{t("open", language)}</span>
          <ArrowRightIcon size={17} />
        </button>
      </div>
    </article>
  );
}

function SkeletonCard() {
  return (
    <div className="skill-card" aria-hidden="true">
      <div className="flex gap-4">
        <div className="skeleton h-11 w-11 shrink-0 rounded-[12px]" />
        <div className="flex-1">
          <div className="skeleton h-5 w-3/4 rounded-md" />
          <div className="skeleton mt-3 h-4 w-full rounded-md" />
          <div className="skeleton mt-2 h-4 w-2/3 rounded-md" />
        </div>
      </div>
      <div className="skeleton mt-6 h-10 w-28 self-end rounded-full" />
    </div>
  );
}

function PacksErrorCard({ language, onRetry }: { language: LanguageCode; onRetry: () => void }) {
  return (
    <article className="skill-card error-card">
      <div className="flex items-start gap-4">
        <div className="skill-card-icon skill-card-icon-amber">
          <InfoIcon size={22} />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-[18px] font-semibold leading-snug text-fg">{t("packsFailed", language)}</h3>
          <p className="mt-1 text-[14px] leading-relaxed text-fg-2">{t("packsFailedHint", language)}</p>
        </div>
      </div>
      <div className="mt-auto flex justify-end pt-4">
        <button type="button" className="btn-secondary" onClick={onRetry}>
          {t("tryAgain", language)}
        </button>
      </div>
    </article>
  );
}
