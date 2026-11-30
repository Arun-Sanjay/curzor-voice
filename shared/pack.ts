// Skill packs: one JSON file per skill (packs/<id>.json). A pack holds
// everything Curzor needs to teach a skill without any AI key:
//   concept  – a narration with [[canvas:…]] / [[draw:…]] markers, drawn on the
//              board in step with the voice;
//   practice – steps on a practice app, each with a target to point at, a
//              state check that proves the learner did it, and the common
//              mistakes with what to say (only when app is "hisaab");
//   quiz     – spoken questions with an ideal answer, accepted keywords,
//              a hint and another angle for a retry.
// A board-only pack (app "none", no practice) teaches on the board and goes
// from the concept straight to the quiz: intro → concept → quiz → skill card.
// With an AI key, the same pack is the tutor's context: Claude answers
// questions about the current step and grades quiz answers itself.
//
// Spoken text ("say", "narration", …) may contain markers:
//   [[point:TARGET_ID|Label]]  point at a practice-app element (HISAAB_TARGETS)
//   [[show:board]] / [[show:practice]]  switch the workspace
//   [[canvas:…]] / [[draw:…]]  board markers (shared/markers/canvasMarkers.ts)

import type { LanguageCode, Localized } from "./languages.js";

/** The practice app a pack's steps run in, or "none" for a board-only pack (no practice). */
export type PracticeAppId = "hisaab" | "none";

/** A check on the practice app's state (shared/hisaab.ts → HisaabState). */
export type StateCondition = {
  /** Dot path into the state; array indexes are numbers: "invoice.lines.0.qty". */
  path: string;
  op: "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "truthy" | "falsy" | "includes";
  /** Needed for every op except truthy/falsy. */
  value?: string | number | boolean;
};

export type PracticeMistake = {
  id: string;
  /** The learner clicked one of these elements during the step. */
  whenClicked?: string[];
  /** Or: the state matches all of these (checked after every change). */
  whenState?: StateCondition[];
  /** What Curzor says (may point: "[[point:nav.home|Home]]"). */
  say: Localized;
  /** Point here while the learner recovers (e.g. "nav.home" after opening the wrong screen). */
  recoverTarget?: string;
};

export type PracticeStep = {
  id: string;
  /** The element to point at (a HISAAB_TARGETS id). */
  target: string;
  /** Short title for the step list ("Open Sales Invoice"). */
  title: Localized;
  /** Spoken instruction, said when the step starts. */
  say: Localized;
  /** The step is done when every condition holds. */
  doneWhen: StateCondition[];
  /** Short praise when it's done ("Super!"). The next step's "say" follows. */
  praise?: Localized;
  /** Said when the learner asks for help or is stuck. */
  hint?: Localized;
  /** Clicking these is not a mistake (the step's own inputs, for example). */
  allowedTargets?: string[];
  mistakes?: PracticeMistake[];
};

export type QuizQuestion = {
  id: string;
  ask: Localized;
  idealAnswer: Localized;
  /** Any of these (lowercase, any script) in the answer counts as correct when there's no AI to grade. */
  acceptKeywords: string[];
  hint: Localized;
  /** Re-explanation from another angle after a wrong answer. */
  otherAngle: Localized;
  praise: Localized;
};

export type FaqEntry = {
  id: string;
  /** Lowercase keywords in any language or script; two or more matching words pick this answer. */
  keywords: string[];
  answer: Localized;
};

export type PackPractice = {
  intro: Localized;
  steps: PracticeStep[];
  outro: Localized;
};

export type SkillPack = {
  id: string;
  version: 1;
  /** The job area the home screen groups lessons by ({ en: "Billing and accounts", kn: …, hi: … }). Packs in one area share it word for word. */
  category: Localized;
  title: Localized;
  subtitle: Localized;
  /** The job skill, in English ("GST billing"). */
  skill: string;
  /** Which job role this helps with ("Accounts assistant, billing clerk"). */
  jobRoles: Localized;
  app: PracticeAppId;
  minutes: number;
  /** Languages with prepared content. Others work only with an AI key. */
  languages: LanguageCode[];
  /** Spoken when the lesson starts. */
  intro: Localized;
  concept: {
    title: Localized;
    /** Narration with board markers; must open a board first ([[canvas:new board …]]). */
    narration: Localized;
    /** Spoken after the concept, before practice (or before the quiz in a board-only pack). */
    outro: Localized;
  };
  /** Steps in the practice app. Absent when app is "none": the lesson goes from the concept straight to the quiz. */
  practice?: PackPractice;
  quiz: {
    intro: Localized;
    questions: QuizQuestion[];
    outro: Localized;
  };
  /** Prepared answers for common questions (used when no AI key is set). */
  faq: FaqEntry[];
  /** Lowercase words (any language or script) that mean the learner wants this skill: "gst", "bill", "invoice", "ಬಿಲ್", "बिल". */
  triggers: string[];
};

export type PackSummary = {
  id: string;
  /** The job area, as in the pack. */
  category: Localized;
  title: Localized;
  subtitle: Localized;
  skill: string;
  jobRoles: Localized;
  app: PracticeAppId;
  minutes: number;
  languages: LanguageCode[];
  /** Practice steps; 0 for a board-only pack. */
  stepCount: number;
  questionCount: number;
  triggers: string[];
};

/** Where a pack that names no category is listed (an older or hand-made file). */
export const DEFAULT_CATEGORY: Localized = { en: "More skills", kn: "ಇನ್ನಷ್ಟು ಕೌಶಲಗಳು", hi: "और skills" };

/**
 * The pack's practice in its app, or null for a board-only pack: app "none",
 * or (a malformed file) no practice steps at all. Everything that would
 * switch to the practice app or start the step engine asks this first.
 */
export function packPractice(pack: Pick<SkillPack, "app" | "practice">): PackPractice | null {
  const practice = pack.practice;
  if (pack.app === "none" || !practice || !Array.isArray(practice.steps) || practice.steps.length === 0) return null;
  return practice;
}

export function summarizePack(pack: SkillPack): PackSummary {
  return {
    id: pack.id,
    category: pack.category ?? DEFAULT_CATEGORY,
    title: pack.title,
    subtitle: pack.subtitle,
    skill: pack.skill,
    jobRoles: pack.jobRoles,
    app: pack.app,
    minutes: pack.minutes,
    languages: pack.languages,
    stepCount: packPractice(pack)?.steps.length ?? 0,
    questionCount: pack.quiz.questions.length,
    triggers: pack.triggers,
  };
}

/** Reads a dot path ("invoice.lines.0.qty") from a plain object. */
export function readStatePath(state: unknown, path: string): unknown {
  let current: unknown = state;
  for (const part of path.split(".")) {
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) {
      const index = Number(part);
      current = Number.isInteger(index) ? current[index] : undefined;
    } else if (typeof current === "object") {
      current = (current as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return current;
}

export function conditionHolds(state: unknown, condition: StateCondition): boolean {
  const actual = readStatePath(state, condition.path);
  const expected = condition.value;
  switch (condition.op) {
    case "eq":
      return actual === expected;
    case "neq":
      return actual !== expected;
    case "gt":
      return typeof actual === "number" && typeof expected === "number" && actual > expected;
    case "gte":
      return typeof actual === "number" && typeof expected === "number" && actual >= expected;
    case "lt":
      return typeof actual === "number" && typeof expected === "number" && actual < expected;
    case "lte":
      return typeof actual === "number" && typeof expected === "number" && actual <= expected;
    case "truthy":
      return Boolean(actual);
    case "falsy":
      return !actual;
    case "includes":
      if (Array.isArray(actual)) return actual.includes(expected);
      if (typeof actual === "string" && typeof expected === "string") return actual.toLowerCase().includes(expected.toLowerCase());
      return false;
  }
}

export function allConditionsHold(state: unknown, conditions: StateCondition[]): boolean {
  return conditions.every((condition) => conditionHolds(state, condition));
}
