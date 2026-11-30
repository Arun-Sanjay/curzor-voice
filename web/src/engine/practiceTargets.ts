// What the step engine needs to know about Hisaab's pointable elements:
//   - which clicks move the learner somewhere or act (a wrong one of these is
//     worth correcting), as opposed to form fields, which are never "wrong";
//   - how to get back to a step's element when it is not on screen;
//   - the localized line for a generic wrong click.

import { HISAAB_TARGETS, hisaabTargetLabel } from "../../../shared/hisaab";
import type { HisaabScreen } from "../../../shared/hisaab";
import type { LanguageCode } from "../../../shared/languages";

const LINE_TARGET = /^inv\.line-(\d+)\.(item|qty|rate|remove)$/;

/**
 * Navigation and action elements: dash.*, nav.*, inv.save, inv.cancel,
 * inv.add-line, inv.line-N.remove, pur.*, preview.*. A click on one of these
 * that the step doesn't want is a wrong click. Form fields (party, place of
 * supply, item, qty, rate, tax details) are never generic mistakes: typing
 * and choosing are how the learner explores a form.
 */
export function isNavigationOrAction(targetId: string): boolean {
  if (targetId.startsWith("dash.") || targetId.startsWith("nav.")) return true;
  if (targetId.startsWith("pur.") || targetId.startsWith("preview.")) return true;
  if (targetId === "inv.save" || targetId === "inv.cancel" || targetId === "inv.add-line") return true;
  const line = LINE_TARGET.exec(targetId);
  return line !== null && line[2] === "remove";
}

/**
 * Elements that only show something and change nothing on the bill: Tax
 * Details opens the tax breakup. A step on one may be passed over when the
 * learner goes straight to a later step (Save before Tax Details); a step
 * that fills in the bill may not.
 */
export function isViewOnly(targetId: string): boolean {
  return targetId === "inv.tax-summary";
}

/** The Hisaab screen an element lives on ("any" for the top bar), or null if unknown. */
export function screenOfTarget(targetId: string): HisaabScreen | "any" | null {
  const known = HISAAB_TARGETS.find((target) => target.id === targetId);
  if (known) return known.screen;
  return LINE_TARGET.test(targetId) ? "sales-invoice" : null;
}

/**
 * Elements that lead back to the screen a step's element is on, best first:
 * the dashboard tile for that screen, then Home. Empty when there is no
 * sensible way back (the invoice preview is only reached by saving).
 */
export function wayBackCandidates(stepTargetId: string): string[] {
  const screen = screenOfTarget(stepTargetId);
  switch (screen) {
    case null:
    case "any":
    case "invoice-preview":
      return [];
    case "dashboard":
      return ["nav.home"];
    case "sales-invoice":
      return ["dash.sales-invoice", "nav.home"];
    case "purchase-bill":
      return ["dash.purchase-bill", "nav.home"];
    case "parties":
      return ["dash.parties", "nav.home"];
    case "items":
      return ["dash.items", "nav.home"];
    case "reports":
      return ["dash.reports", "nav.home"];
  }
}

/** The on-screen English label for an element; `fallback` when the id is unknown. */
export function targetLabel(targetId: string, fallback?: string | null): string {
  const label = hisaabTargetLabel(targetId);
  if (label === targetId && fallback) return fallback;
  return label;
}

// Software labels stay in English, as they appear on screen.
const WRONG_CLICK_LINES: Record<LanguageCode, string> = {
  en: "That is {clicked}. For this step we need {target}. Follow the blue arrow.",
  kn: "ಅದು {clicked}. ಈ step ಗೆ {target} ಬೇಕು. ನೀಲಿ arrow ನೋಡಿ.",
  hi: "यह {clicked} है। इस step के लिए {target} चाहिए। नीले arrow को देखिए।",
  ta: "அது {clicked}. இந்த step-க்கு {target} வேண்டும். நீல arrow-ஐப் பாருங்கள்.",
  te: "అది {clicked}. ఈ step కి {target} కావాలి. నీలి arrow ని చూడండి.",
};

/** The spoken correction for a wrong click that the pack has no line for. */
export function wrongClickLine(language: LanguageCode, clickedLabel: string, targetLabelText: string): string {
  const template = WRONG_CLICK_LINES[language] ?? WRONG_CLICK_LINES.en;
  // Function replacers, so a "$" in a label is never read as a pattern.
  return template.replace("{clicked}", () => clickedLabel).replace("{target}", () => targetLabelText);
}
