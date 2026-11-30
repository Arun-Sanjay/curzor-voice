// Shared chrome: the Curzor wordmark, provider status badges, the language
// picker for the top bar, and toasts.

import { LANGUAGES, type LanguageCode } from "../../../shared/languages";
import { AlertIcon, ChevronDownIcon, CloseIcon, CurzorMark, InfoIcon, LanguageIcon } from "./icons";
import type { SessionSnapshot } from "./session";
import { useSessionController, useSnapshot } from "./sessionContext";
import { t } from "./strings";

export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5 select-none">
      <CurzorMark size={compact ? 26 : 32} />
      <span className={`wordmark ${compact ? "text-[17px]" : "text-[21px]"}`}>Curzor</span>
      {!compact ? <span className="wordmark-tag">Voice</span> : null}
    </div>
  );
}

type BadgeTone = "ready" | "browser" | "missing";

function Badge({ tone, text, title }: { tone: BadgeTone; text: string; title?: string }) {
  return (
    <span className="status-badge" data-tone={tone} title={title}>
      <span className="status-dot" aria-hidden="true" />
      <span>{text}</span>
    </span>
  );
}

/** What is live: the AI tutor, the voice and the mic, from /api/config and the browser. */
export function StatusBadges({ snapshot }: { snapshot: SessionSnapshot }) {
  const { config, language, speechMode, browserSttAvailable, configLoaded } = snapshot;
  if (!configLoaded) return <div className="h-8" aria-hidden="true" />;
  const voiceText = config.tts.ready ? t("voiceIndian", language) : speechMode === "silent" ? t("voiceCaptions", language) : t("voiceBrowser", language);
  const voiceTone: BadgeTone = config.tts.ready ? "ready" : speechMode === "silent" ? "missing" : "browser";
  const micText = config.stt.ready ? t("micServer", language) : browserSttAvailable ? t("micBrowser", language) : t("micTypeOnly", language);
  const micTone: BadgeTone = config.stt.ready ? "ready" : browserSttAvailable ? "browser" : "missing";
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <Badge tone={config.llm.ready ? "ready" : "missing"} text={config.llm.ready ? t("aiReady", language) : t("aiNotSet", language)} title={config.llm.message} />
      <Badge tone={voiceTone} text={voiceText} title={config.tts.message} />
      <Badge tone={micTone} text={micText} title={config.stt.message} />
    </div>
  );
}

export function LanguagePicker({ language, onChange }: { language: LanguageCode; onChange: (language: LanguageCode) => void }) {
  return (
    <label className="lang-picker" title={t("language", language)}>
      <LanguageIcon size={16} className="text-fg-3" />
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
      <ChevronDownIcon size={15} className="pointer-events-none text-fg-3" />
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
            <CloseIcon size={15} />
          </button>
        </div>
      ) : null}
    </div>
  );
}
