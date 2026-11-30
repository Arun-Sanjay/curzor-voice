// The per-request half of the prompt: the conversation so far, then one
// final user message holding a compact <context> block (where the learner
// is right now) and the learner's words. The persona stays byte-identical
// across requests, so it caches; everything that changes lives here.
//
// The block says whether this is a Hisaab lesson (the persona's Hisaab facts,
// pointing and [[show:practice]] apply only then). Hisaab's targets and state
// are listed only in a Hisaab lesson; a board-only lesson, Ask mode and the
// home screen never hear about Hisaab from the context.

import { hisaabTargetLabel } from "../../../shared/hisaab";
import { languageInfo } from "../../../shared/languages";
import type { TutorRequest } from "../../../shared/protocol";
import type { LlmMessage } from "../llm/types";

const modeDescriptions: Record<TutorRequest["mode"], string> = {
  ask: "ask (the learner asked a question)",
  teach: "teach (you are explaining a concept on the board)",
  practice: "practice (the learner is doing the steps in Hisaab)",
  quiz: "quiz (judge the learner's answer and end with one lesson marker)",
};

const viewDescriptions: Record<TutorRequest["view"], string> = {
  home: "the home screen (no lesson is open yet)",
  board: "the whiteboard",
  practice: "Hisaab, the practice app",
};

const maximumListedSteps = 20;
const maximumListedTargets = 40;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asText(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/**
 * The lesson practises in Hisaab. Clients that predate board-only packs send
 * no app; for them, practice steps mean a Hisaab lesson.
 */
export function isHisaabLesson(request: TutorRequest): boolean {
  const pack = request.pack;
  if (!pack) return false;
  return pack.app ? pack.app === "hisaab" : pack.steps.length > 0;
}

/** Quotes text for the context block on one line, so a stray newline or quote can't break its layout. */
function quoted(text: string, maximumLength = 300): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  const clipped = singleLine.length > maximumLength ? `${singleLine.slice(0, maximumLength - 1)}…` : singleLine;
  return `"${clipped.replace(/"/g, "'")}"`;
}

function rupees(amount: number): string {
  return `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(amount) ? 0 : 2 })}`;
}

/**
 * Hisaab's state (HisaabState, from shared/hisaab.ts) in one or two lines:
 * screen, party, lines, totals, tax type. Read defensively, since it comes
 * from the browser as plain JSON.
 */
export function summarizePracticeState(state: unknown): string | null {
  if (!isRecord(state)) return null;
  const parts: string[] = [];
  const screen = asText(state.screen);
  if (screen) parts.push(`screen ${screen}`);

  const invoice = isRecord(state.invoice) ? state.invoice : null;
  if (invoice && (invoice.kind === "sales" || invoice.kind === "purchase")) {
    parts.push(`${invoice.kind === "sales" ? "Sales Invoice" : "Purchase Bill"} ${asText(invoice.number) ?? ""}`.trim());
    const partyName = asText(invoice.partyName);
    const partyState = asText(invoice.partyState);
    parts.push(partyName ? `party ${partyName}${partyState ? ` (${partyState})` : ""}` : "no party chosen");
    const placeOfSupply = asText(invoice.placeOfSupply);
    if (placeOfSupply) parts.push(`place of supply ${placeOfSupply}`);
    if (invoice.taxType === "intra") parts.push("tax intra-state (CGST + SGST)");
    else if (invoice.taxType === "inter") parts.push("tax inter-state (IGST)");

    const lines = Array.isArray(invoice.lines) ? invoice.lines.filter(isRecord) : [];
    lines.slice(0, 8).forEach((line, index) => {
      const itemName = asText(line.itemName);
      const qty = asNumber(line.qty) ?? 0;
      const rate = asNumber(line.rate) ?? 0;
      const gstRate = asNumber(line.gstRate) ?? 0;
      const taxable = asNumber(line.taxable) ?? qty * rate;
      parts.push(itemName ? `line ${index + 1}: ${itemName}, Qty ${qty}, Rate ${rupees(rate)}, GST ${gstRate}%, taxable ${rupees(taxable)}` : `line ${index + 1}: no item yet`);
    });
    if (lines.length > 8) parts.push(`and ${lines.length - 8} more lines`);

    const taxable = asNumber(invoice.taxable);
    const cgst = asNumber(invoice.cgst);
    const sgst = asNumber(invoice.sgst);
    const igst = asNumber(invoice.igst);
    const total = asNumber(invoice.total);
    if (taxable !== null && total !== null) {
      const taxes = [cgst ? `CGST ${rupees(cgst)}` : null, sgst ? `SGST ${rupees(sgst)}` : null, igst ? `IGST ${rupees(igst)}` : null].filter(Boolean).join(", ");
      parts.push(`totals: taxable ${rupees(taxable)}${taxes ? `, ${taxes}` : ""}, total ${rupees(total)}`);
    }
    parts.push(`Tax Details ${invoice.taxDetailsOpen === true ? "open" : "closed"}`);
    parts.push(invoice.saved === true ? "saved" : "not saved yet");
    if (invoice.printed === true) parts.push("printed");
  } else if (screen) {
    parts.push("no invoice form open");
  }

  const savedInvoices = Array.isArray(state.savedInvoices) ? state.savedInvoices.filter((number): number is string => typeof number === "string") : [];
  if (savedInvoices.length > 0) parts.push(`saved this session: ${savedInvoices.slice(-5).join(", ")}`);
  const lastClicked = asText(state.lastClicked);
  if (lastClicked) parts.push(`last clicked ${hisaabTargetLabel(lastClicked)} (${lastClicked})`);
  const formError = asText(state.formError);
  if (formError) parts.push(`form message ${quoted(formError, 120)}`);
  return parts.length > 0 ? `${parts.join("; ")}.` : null;
}

export function buildContextBlock(request: TutorRequest): string {
  const language = languageInfo(request.language);
  const lines: string[] = [
    `Mode: ${modeDescriptions[request.mode]}.`,
    `Learner's language: ${language.englishName} (${language.nativeName}).`,
    `On screen: ${viewDescriptions[request.view]}.`,
  ];

  const pack = request.pack;
  const hisaabLesson = isHisaabLesson(request);
  if (pack) lines.push(`Skill: ${quoted(pack.title, 120)}, ${pack.skill} (pack ${pack.id}).`);
  if (hisaabLesson) {
    lines.push("Lesson type: a Hisaab lesson (the learner practises the steps in Hisaab, the practice billing app).");
  } else {
    const lessonType = pack ? "a board lesson (explained on the board, then a spoken quiz)" : "no lesson open (the learner is asking freely)";
    lines.push(`Lesson type: ${lessonType}, not a Hisaab lesson. There is no practice app, so don't point or use [[show:practice]].`);
  }

  if (pack && hisaabLesson) {
    if (pack.steps.length > 0) {
      lines.push("Steps:");
      pack.steps.slice(0, maximumListedSteps).forEach((step, index) => {
        lines.push(`${index + 1}. ${step.status}: ${quoted(step.title, 100)} (target ${step.target})`);
      });
    }
    const currentIndex = pack.steps.findIndex((step) => step.id === pack.currentStepId);
    if (currentIndex >= 0) lines.push(`Current step: ${currentIndex + 1}, ${quoted(pack.steps[currentIndex].title, 100)}.`);
  }

  // Hisaab's targets and state only in a Hisaab lesson (a stray practiceState from another view is dropped).
  if (hisaabLesson) {
    if (request.practiceTargets && request.practiceTargets.length > 0) {
      const targets = request.practiceTargets.slice(0, maximumListedTargets).map((target) => `${target.id} ${quoted(target.label, 40)}`);
      const offScreenNote = request.view === "practice" ? "" : " (Hisaab is not showing: use [[show:practice]] before pointing)";
      lines.push(`Practice targets you may point at${offScreenNote}: ${targets.join("; ")}.`);
    } else {
      lines.push("Practice targets you may point at: none right now, so don't point.");
    }
    const practiceSummary = summarizePracticeState(request.practiceState);
    if (practiceSummary) lines.push(`Hisaab state: ${practiceSummary}`);
  }

  const board = request.board;
  if (board?.open) {
    const names = board.nodeNames.length > 0 ? `; names on it: ${board.nodeNames.slice(0, 30).join(", ")}` : "; nothing drawn yet";
    lines.push(`Board: open${board.title ? `, titled ${quoted(board.title, 80)}` : ""}${names}.`);
  } else {
    lines.push("Board: none open.");
  }

  const quiz = request.quiz;
  if (quiz) {
    lines.push(
      `Quiz question (${quiz.questionId}): ${quoted(quiz.ask)}`,
      `Ideal answer: ${quoted(quiz.idealAnswer)}`,
      `Hint: ${quoted(quiz.hint)}`,
      `Another angle: ${quoted(quiz.otherAngle)}`,
      `Attempts before this answer: ${quiz.attempts}.`,
    );
  }

  if (request.recentMistakes && request.recentMistakes.length > 0) {
    lines.push(`Recent mistakes: ${request.recentMistakes.slice(-5).map((mistake) => quoted(mistake, 120)).join("; ")}.`);
  }

  return `<context>\n${lines.join("\n")}\n</context>`;
}

/** The context block, anything the learner said that went unanswered, then what they said now. */
function finalUserContent(request: TutorRequest, unansweredWords: string[]): string {
  const language = languageInfo(request.language);
  const earlier = unansweredWords.map((words) => `Before that, the learner said: ${words}\n`).join("");
  return `${buildContextBlock(request)}\n\n${earlier}The learner said (${language.englishName}): ${request.userText.trim()}`;
}

/**
 * history + the final message, ready for any provider: consecutive
 * same-role entries merged, empty ones dropped, the first one a user turn,
 * and the last one the learner's (never an assistant prefill).
 */
export function buildTutorMessages(request: TutorRequest): LlmMessage[] {
  const history = request.history.filter((entry) => entry.text.trim().length > 0);
  // The client may already have put this utterance at the end of the history.
  const last = history[history.length - 1];
  if (last && last.role === "user" && last.text.trim() === request.userText.trim()) history.pop();
  // Learner turns with no reply after them (an interrupted request) go after the context block, so the final turn always starts with it.
  const unansweredWords: string[] = [];
  while (history[history.length - 1]?.role === "user") unansweredWords.unshift(history.pop()!.text.trim());

  const messages: LlmMessage[] = [];
  const append = (role: LlmMessage["role"], content: string) => {
    const previous = messages[messages.length - 1];
    if (previous && previous.role === role) previous.content = `${previous.content}\n\n${content}`;
    else messages.push({ role, content });
  };

  // Curzor often speaks first (the lesson intro); the API needs a user turn first.
  if (history[0]?.role === "assistant") append("user", "(The learner opened Curzor.)");
  for (const entry of history) append(entry.role, entry.text.trim());
  append("user", finalUserContent(request, unansweredWords));
  return messages;
}
