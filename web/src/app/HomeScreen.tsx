// Home, laid out like a product page: a calm hero (what Curzor is, your
// language, the talk button, things to try), then the job skills on a grey
// band, one white tile each, and a dark tile for asking about anything.
// Everything here also works by voice: "GST bill hege maadodu?" opens the GST
// lesson in the language you speak.

import { Fragment } from "react";
import { LANGUAGES, pickLocalized, type LanguageCode, type Localized } from "../../../shared/languages";
import type { PackSummary } from "../../../shared/pack";
import { InfoIcon } from "./icons";
import { Orb, talkLabels, usePushToTalk } from "./Orb";
import { useSessionController, useSnapshot } from "./sessionContext";
import { EXAMPLE_PROMPTS, t, type UiKey } from "./strings";
import { NavBar } from "./chrome";

/** Home shows the lessons in this order (the flagship first); any others follow in the server's order. */
const PACK_ORDER = ["gst-sales-invoice", "spreadsheet-sum", "upi-payment", "interview-intro", "igst-interstate-invoice"];

function orderPacks(packs: PackSummary[]): PackSummary[] {
  const rank = (id: string) => {
    const index = PACK_ORDER.indexOf(id);
    return index === -1 ? PACK_ORDER.length : index;
  };
  return [...packs].sort((a, b) => rank(a.id) - rank(b.id));
}

/** The job area a lesson belongs to ("Office work"), when the pack names one. */
function categoryOf(pack: PackSummary): Localized | null {
  return (pack as PackSummary & { category?: Localized }).category ?? null;
}

/** "or hold Space" with the word Space drawn as a key. */
function HintWithKey({ hint }: { hint: string }) {
  const at = hint.indexOf("Space");
  if (at === -1) return <span>{hint}</span>;
  return (
    <span>
      {hint.slice(0, at)}
      <kbd className="kbd">Space</kbd>
      {hint.slice(at + "Space".length)}
    </span>
  );
}

export function HomeScreen() {
  const session = useSessionController();
  const snapshot = useSnapshot();
  const { language, talk, partial, caption, packs, packsStatus, config } = snapshot;
  const pushToTalk = usePushToTalk();
  const tr = (key: UiKey, vars?: Record<string, string | number>) => t(key, language, vars);
  const labels = talkLabels(talk, pushToTalk.latched, (key) => tr(key));
  const listening = talk === "listening";
  const hasLiveOnlyLanguage = LANGUAGES.some((info) => !info.hasPreparedContent);

  // Under the button: live words while listening, else what Curzor is saying.
  const liveLine = listening || talk === "transcribing" ? partial : talk === "speaking" || talk === "thinking" ? caption : "";

  return (
    <div className="home-screen screen-enter" lang={language}>
      <NavBar snapshot={snapshot} />

      <main>
        <section className="hero">
          <p className="hero-eyebrow">Curzor Voice</p>
          <h1 className="hero-title">
            {tr("heroLine")} <span className="hero-title-muted">{tr("heroLineMuted")}</span>
          </h1>
          <p className="hero-sub">{tr("heroSub")}</p>

          <div className="lang-seg" role="radiogroup" aria-label={tr("yourLanguage")}>
            {LANGUAGES.map((info) => (
              <button
                key={info.code}
                type="button"
                role="radio"
                aria-checked={info.code === language}
                className="lang-seg-item"
                data-selected={info.code === language}
                lang={info.code}
                title={!info.hasPreparedContent ? tr("liveTutorNote") : undefined}
                onClick={() => session.setLanguage(info.code)}
              >
                {info.nativeName}
                {!info.hasPreparedContent ? <sup className="footnote-mark">1</sup> : null}
              </button>
            ))}
          </div>

          <div className="talk">
            <button type="button" className="talk-button" aria-label={tr("holdToTalk")} aria-pressed={listening} {...pushToTalk.handlers}>
              <Orb talk={talk} size={92} showMic />
            </button>
            <div className="talk-label" aria-live="polite">
              {labels.main}
            </div>
            <div className="talk-live" aria-live="polite">
              {liveLine ? (
                <span key={liveLine} className="caption-in">
                  {liveLine}
                </span>
              ) : labels.hint ? (
                <span className="talk-hint">
                  <HintWithKey hint={labels.hint} />
                </span>
              ) : null}
            </div>
          </div>

          <div className="suggestions">
            <span className="suggestions-label">{tr("trySaying")}</span>
            {EXAMPLE_PROMPTS[language].map((prompt) => (
              <button key={prompt} type="button" className="suggestion" onClick={() => session.submitText(prompt)}>
                “{prompt}”
              </button>
            ))}
          </div>
        </section>

        <section className="skills" aria-labelledby="skills-title">
          <div className="skills-inner">
            <h2 id="skills-title" className="skills-title">
              {tr("skillsTitle")}
            </h2>
            <p className="skills-sub">{tr("skillsSub")}</p>

            <div className="skills-grid">
              {packsStatus === "loading" ? (
                <>
                  <SkeletonTile />
                  <SkeletonTile />
                  <SkeletonTile />
                </>
              ) : null}
              {packsStatus === "error" ? <PacksErrorTile language={language} onRetry={() => void session.reconnect()} /> : null}
              {packsStatus === "ready"
                ? orderPacks(packs).map((pack) => (
                    <PackTile
                      key={pack.id}
                      pack={pack}
                      language={language}
                      opening={snapshot.openingPackId === pack.id}
                      disabled={snapshot.openingPackId !== null}
                      onStart={() => void session.startPack(pack.id)}
                    />
                  ))
                : null}
              <AskTile language={language} ready={config.llm.ready} onOpen={() => session.openAsk()} />
            </div>
          </div>
        </section>

        <footer className="home-footer">
          <div className="home-footer-inner">
            {hasLiveOnlyLanguage ? (
              <p>
                <sup>1</sup> {tr("liveTutorNote")}
              </p>
            ) : null}
            <p>{tr("footer")}</p>
            <p className="home-footer-legal">Curzor Voice · India Runs on Voice 2026</p>
          </div>
        </footer>
      </main>
    </div>
  );
}

function PackTile({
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
  const category = categoryOf(pack);
  const handsOn = pack.stepCount > 0 && String(pack.app) !== "none";
  const appName = pack.app === "hisaab" ? "Hisaab" : String(pack.app);
  const meta = handsOn
    ? [t("minutes", language, { n: pack.minutes }), t("stepsCount", language, { n: pack.stepCount }), t("practiceIn", language, { app: appName })]
    : [t("minutes", language, { n: pack.minutes }), t("boardAndQuiz", language)];
  return (
    <article className="tile">
      <p className="tile-eyebrow">
        {category ? <span>{pickLocalized(category, language)}</span> : null}
        {handsOn ? <span className="tile-eyebrow-accent">{t("handsOn", language)}</span> : null}
      </p>
      <h3 className="tile-title">{pickLocalized(pack.title, language)}</h3>
      <p className="tile-copy">{pickLocalized(pack.subtitle, language)}</p>
      <p className="tile-meta">
        {meta.map((item, index) => (
          <Fragment key={item}>
            {index > 0 ? <span aria-hidden="true"> · </span> : null}
            <span>{item}</span>
          </Fragment>
        ))}
      </p>
      <p className="tile-roles">
        {t("forRoles", language)}: {pickLocalized(pack.jobRoles, language)}
      </p>
      <div className="tile-foot">
        <span className="tile-langs">
          {pack.languages.map((code) => LANGUAGES.find((info) => info.code === code)?.nativeName ?? code).join(" · ")}
        </span>
        <button type="button" className="btn btn-primary btn-sm" onClick={onStart} disabled={disabled}>
          {opening ? <span className="spinner" aria-hidden="true" /> : null}
          <span>{opening ? t("opening", language) : t("start", language)}</span>
        </button>
      </div>
    </article>
  );
}

function AskTile({ language, ready, onOpen }: { language: LanguageCode; ready: boolean; onOpen: () => void }) {
  return (
    <article className="tile tile-dark" data-disabled={!ready}>
      <p className="tile-eyebrow">{t("askAnything", language)}</p>
      <h3 className="tile-title">{t("askAnythingBoard", language)}</h3>
      <p className="tile-copy">{t("askAnythingSub", language)}</p>
      {!ready ? (
        <p className="tile-note">
          <InfoIcon size={15} className="shrink-0" />
          <span>{t("needsAiKey", language)}</span>
        </p>
      ) : null}
      <div className="tile-foot">
        <span />
        <button type="button" className="btn btn-light btn-sm" onClick={onOpen} disabled={!ready}>
          {t("askCta", language)}
        </button>
      </div>
    </article>
  );
}

function SkeletonTile() {
  return (
    <div className="tile" aria-hidden="true">
      <div className="skeleton h-3 w-24 rounded-full" />
      <div className="skeleton mt-4 h-7 w-3/4 rounded-lg" />
      <div className="skeleton mt-4 h-4 w-full rounded-md" />
      <div className="skeleton mt-2 h-4 w-2/3 rounded-md" />
      <div className="skeleton mt-auto h-8 w-20 self-end rounded-full" />
    </div>
  );
}

function PacksErrorTile({ language, onRetry }: { language: LanguageCode; onRetry: () => void }) {
  return (
    <article className="tile">
      <p className="tile-eyebrow tile-eyebrow-accent">{t("tryAgain", language)}</p>
      <h3 className="tile-title">{t("packsFailed", language)}</h3>
      <p className="tile-copy">{t("packsFailedHint", language)}</p>
      <div className="tile-foot">
        <span />
        <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
          {t("tryAgain", language)}
        </button>
      </div>
    </article>
  );
}
