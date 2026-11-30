// Curzor's orb (idle breathes, listening follows the mic level, thinking spins
// a ring, speaking glows) and the push-to-talk behaviour shared by the Home
// orb and the coach panel's mic button: press and hold to talk, or tap once
// to keep listening and tap again to send.

import { useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { MicIcon } from "./icons";
import type { TalkState } from "./session";
import { useLevelVariable, useSessionController, useSnapshot } from "./sessionContext";

/** Shorter than this is a tap: listening stays on until the next tap. */
const TAP_MS = 320;

export type PushToTalk = {
  /** Listening after a tap (not held): the next tap sends. */
  latched: boolean;
  handlers: {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
    onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
    onContextMenu: (event: ReactMouseEvent<HTMLElement>) => void;
  };
};

export function usePushToTalk(): PushToTalk {
  const session = useSessionController();
  const { talk } = useSnapshot();
  const [latched, setLatched] = useState(false);
  const pressStartedAt = useRef<number | null>(null);
  const listening = talk === "listening";

  useEffect(() => {
    if (!listening) setLatched(false);
  }, [listening]);

  return {
    latched,
    handlers: {
      onPointerDown: (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        if (latched && listening) {
          setLatched(false);
          void session.talkEnd();
          return;
        }
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Capture is a nicety (release outside the button still ends the press).
        }
        pressStartedAt.current = performance.now();
        void session.talkStart();
      },
      onPointerUp: () => {
        const startedAt = pressStartedAt.current;
        pressStartedAt.current = null;
        if (startedAt === null) return;
        if (performance.now() - startedAt < TAP_MS) {
          setLatched(true);
          return;
        }
        void session.talkEnd();
      },
      onPointerCancel: () => {
        if (pressStartedAt.current === null) return;
        pressStartedAt.current = null;
        void session.talkEnd();
      },
      // Long-press on touch screens opens a menu otherwise.
      onContextMenu: (event) => event.preventDefault(),
    },
  };
}

type OrbProps = {
  talk: TalkState;
  size: number;
  /** Shows the mic glyph in the middle (the Home orb is the talk button itself). */
  showMic?: boolean;
  className?: string;
};

/** The glowing sphere. Purely visual; wrap it in a button to make it talk. */
export function Orb({ talk, size, showMic = false, className = "" }: OrbProps) {
  const ref = useRef<HTMLDivElement>(null);
  useLevelVariable(ref, talk === "listening");
  const style = { "--orb-size": `${size}px` } as CSSProperties;
  return (
    <div ref={ref} className={`orb ${className}`} data-state={talk} style={style} aria-hidden="true">
      <div className="orb-glow" />
      <div className="orb-ripple orb-ripple-a" />
      <div className="orb-ripple orb-ripple-b" />
      <div className="orb-ring" />
      <div className="orb-core">
        <div className="orb-sheen" />
      </div>
      {showMic ? (
        <div className="orb-mic">
          <MicIcon size={Math.round(size * 0.26)} strokeWidth={1.7} />
        </div>
      ) : null}
    </div>
  );
}

/** What the talk control says now: a main line and a smaller hint. */
export function talkLabels(talk: TalkState, latched: boolean, t: (key: "holdToTalk" | "holdSpace" | "listening" | "releaseToSend" | "tapToSend" | "understanding" | "thinking" | "speaking") => string): { main: string; hint: string } {
  switch (talk) {
    case "listening":
      return { main: t("listening"), hint: latched ? t("tapToSend") : t("releaseToSend") };
    case "transcribing":
      return { main: t("understanding"), hint: "" };
    case "thinking":
      return { main: t("thinking"), hint: t("holdToTalk") };
    case "speaking":
      return { main: t("holdToTalk"), hint: t("holdSpace") };
    default:
      return { main: t("holdToTalk"), hint: t("holdSpace") };
  }
}
