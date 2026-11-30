// Shared chrome: the Curzor wordmark, the frosted navigation bar, the quiet
// status line (what is live: the AI tutor, the voice, the mic), the language
// picker for the lesson bar, and toasts.

import { LANGUAGES, type LanguageCode } from "../../../shared/languages";
import { AlertIcon, CheckIcon, ChevronDownIcon, CloseIcon, CurzorMark, InfoIcon } from "./icons";
import type { SessionSnapshot } from "./session";
import { useSessionController, useSnapshot } from "./sessionContext";
import { t } from "./strings";

export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <div className="wordmark" data-compact={compact}>
      <CurzorMark size={compact ? 18 : 20} />
      <span>Curzor</span>
    </div>
  );
}

/** The bar across the top of Home: the wordmark and what is live. */
export function NavBar({ snapshot }: { snapshot: SessionSnapshot }) {
  return (
    <header className="nav">
      <div className="nav-inner">
        <Wordmark />
        <StatusBadges snapshot={snapshot} />
      </div>
    </header>
  );
}

type BadgeTone = "ready" | "browser" | "missing";

function Badge({ tone, text, title }: { tone: BadgeTone; text: string; title?: string }) {
  return (
    <span className="status-item" data-tone={tone} title={title}>
      {tone === "ready" ? <CheckIcon size={13} strokeWidth={2.4} /> : <span className="status-ring" aria-hidden="true" />}
      <span>{text}</span>
    </span>
  );
}

/** What is live: the AI tutor, the voice and the mic, from /api/config and the browser. */
export function StatusBadges({ snapshot }: { snapshot: SessionSnapshot }) {
  const { config, language, speechMode, browserSttAvailable, configLoaded } = snapshot;
  if (!configLoaded) return <div className="status" aria-hidden="true" />;
  const voiceText = config.tts.ready ? t("voiceIndian", language) : speechMode === "silent" ? t("voiceCaptions", language) : t("voiceBrowser", language);
  const voiceTone: BadgeTone = config.tts.ready ? "ready" : speechMode === "silent" ? "missing" : "browser";
  const micText = config.stt.ready ? t("micServer", language) : browserSttAvailable ? t("micBrowser", language) : t("micTypeOnly", language);
  const micTone: BadgeTone = config.stt.ready ? "ready" : browserSttAvailable ? "browser" : "missing";
  return (
    <div className="status">
      <Badge tone={config.llm.ready ? "ready" : "missing"} text={config.llm.ready ? t("aiReady", language) : t("aiNotSet", language)} title={config.llm.message} />
      <Badge tone={voiceTone} text={voiceText} title={config.tts.message} />
      <Badge tone={micTone} text={micText} title={config.stt.message} />
    </div>
  );
}

export function LanguagePicker({ language, onChange }: { language: LanguageCode; onChange: (language: LanguageCode) => void }) {
  return (
    <label className="select" title={t("language", language)}>
      <span className="sr-only">{t("language", language)}</span>
      <select
        value={language}
        onChange={(event) => {
          const next = LANGUAGES.find((info) => info.code === event.target.value);
          if (next) onChange(next.code);
          // Hand the keyboard back to the page, so holding Space talks instead of opening the list.
          event.currentTarget.blur();
        }}
      >
        {LANGUAGES.map((info) => (
          <option key={info.code} value={info.code}>
            {info.nativeName}
            {info.code !== "en" ? ` · ${info.englishName}` : ""}
          </option>
        ))}
      </select>
      <ChevronDownIcon size={14} className="select-chevron" />
    </label>
  );
}

export function Toasts() {
  const session = useSessionController();
  const { toast, language } = useSnapshot();
  return (
    <div className="toast-region" aria-live="assertive">
      {toast ? (
        <div key={toast.id} className="toast" data-tone={toast.tone} role="status">
          {toast.tone === "error" ? <AlertIcon size={17} className="shrink-0 text-amber" /> : <InfoIcon size={17} className="shrink-0 text-blue" />}
          <span className="min-w-0 flex-1">{toast.text}</span>
          <button type="button" className="toast-close" onClick={() => session.dismissToast()} aria-label={t("close", language)}>
            <CloseIcon size={14} />
          </button>
        </div>
      ) : null}
    </div>
  );
}
