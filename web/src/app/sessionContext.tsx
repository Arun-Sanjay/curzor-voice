// React bindings for the session controller: one context, a snapshot hook,
// and a level hook that writes the mic level into a CSS variable directly
// (20 updates a second without re-rendering React).

import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import type { SessionController, SessionSnapshot } from "./session";

const SessionContext = createContext<SessionController | null>(null);

export function SessionProvider({ session, children }: { session: SessionController; children: ReactNode }) {
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

export function useSessionController(): SessionController {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSessionController outside SessionProvider");
  return session;
}

export function useSnapshot(): SessionSnapshot {
  const session = useSessionController();
  return useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
}

/** Keeps `--level` (0…1, smoothed) on the element in step with the mic. */
export function useLevelVariable(ref: RefObject<HTMLElement | null>, active: boolean): void {
  const session = useSessionController();
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (!active) {
      element.style.setProperty("--level", "0");
      return;
    }
    let smoothed = 0;
    let frame = 0;
    const tick = () => {
      // Rise fast, fall slowly: the orb feels alive without jitter.
      const target = session.getLevel();
      smoothed += (target - smoothed) * (target > smoothed ? 0.45 : 0.12);
      element.style.setProperty("--level", smoothed.toFixed(3));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      element.style.setProperty("--level", "0");
    };
  }, [ref, active, session]);
}
