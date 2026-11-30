// The app shell: Home or the lesson, toasts, and the keys that work
// everywhere: Space is push to talk (unless you are typing), Escape stops
// Curzor (or closes the skill card).

import { useEffect } from "react";
import { Toasts } from "./app/chrome";
import { ErrorBoundary } from "./app/ErrorBoundary";
import { HomeScreen } from "./app/HomeScreen";
import { LearnScreen } from "./app/LearnScreen";
import type { SessionController } from "./app/session";
import { SessionProvider, useSessionController, useSnapshot } from "./app/sessionContext";

export function App({ session }: { session: SessionController }) {
  return (
    <SessionProvider session={session}>
      <Shell />
    </SessionProvider>
  );
}

function Shell() {
  const session = useSessionController();
  const { screen, language } = useSnapshot();

  useEffect(() => {
    void session.init();
  }, [session]);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useAudioUnlock(session);
  useGlobalKeys(session);

  return (
    <>
      <ErrorBoundary label={screen === "home" ? "Home" : "The lesson"} key={screen}>
        {screen === "home" ? <HomeScreen /> : <LearnScreen />}
      </ErrorBoundary>
      <Toasts />
    </>
  );
}

/** Browsers only play audio after a gesture: unlock on the first press or key. */
function useAudioUnlock(session: SessionController): void {
  useEffect(() => {
    const unlock = () => {
      session.unlock();
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
    };
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("keydown", unlock, true);
    return () => {
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
    };
  }, [session]);
}

/** Space types a space here. Not in a <select>: there Space talks (and doesn't open the list). */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}

function isSpace(event: KeyboardEvent): boolean {
  return event.code === "Space" || event.key === " ";
}

function useGlobalKeys(session: SessionController): void {
  useEffect(() => {
    let spaceHeld = false;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isSpace(event)) {
        if (isTypingTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
        // Also stops a focused button from being "clicked" by Space.
        event.preventDefault();
        if (event.repeat || spaceHeld) return;
        spaceHeld = true;
        void session.talkStart();
        return;
      }
      if (event.key === "Escape") {
        if (session.getSnapshot().skillCardOpen) session.closeSkillCard();
        else session.stopSpeaking();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!isSpace(event) || !spaceHeld) return;
      event.preventDefault();
      spaceHeld = false;
      void session.talkEnd();
    };
    // Switching windows while holding Space would leave the mic open.
    const onBlur = () => {
      if (!spaceHeld) return;
      spaceHeld = false;
      void session.talkEnd();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [session]);
}
