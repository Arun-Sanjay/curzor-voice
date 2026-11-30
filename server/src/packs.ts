// Skill packs: packs/*.json, loaded at startup and re-read when a file
// changes (cheap: a directory listing and a stat per file per request), so
// pack authors see their edits without restarting the server.
//
// A file is skipped (with a warning) only when it can't be served at all:
// not JSON, or missing what the API itself needs (id, title, steps,
// questions). A board-only pack (app "none") has no practice, so no steps.
// Smaller problems are logged but the pack still loads, so one missing
// praise line never takes the whole lesson away. The full content check is
// scripts/checks/validatePacks.ts.

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { isLanguageCode } from "../../shared/languages";
import { DEFAULT_CATEGORY, summarizePack, type PackSummary, type SkillPack } from "../../shared/pack";

export type PackStore = {
  readonly directory: string | null;
  list(): SkillPack[];
  get(id: string): SkillPack | null;
  summaries(): PackSummary[];
};

type Problems = { fatal: string[]; minor: string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasEnglish(value: unknown): boolean {
  return isRecord(value) && typeof value.en === "string" && value.en.trim().length > 0;
}

/** What makes a parsed file unusable (fatal) or merely incomplete (minor). */
export function checkPack(value: unknown): Problems {
  const problems: Problems = { fatal: [], minor: [] };
  if (!isRecord(value)) {
    problems.fatal.push("the file is not a JSON object");
    return problems;
  }
  if (typeof value.id !== "string" || !/^[a-z0-9][a-z0-9._-]*$/i.test(value.id)) problems.fatal.push('"id" must be a short string like "gst-sales-invoice"');
  if (!hasEnglish(value.title)) problems.fatal.push('"title.en" is missing');
  // A board-only pack teaches on the board and quizzes by voice: no practice app, no steps.
  const boardOnly = value.app === "none";
  const practice = value.practice;
  if (!boardOnly && (!isRecord(practice) || !Array.isArray(practice.steps))) problems.fatal.push('"practice.steps" must be a list');
  const quiz = value.quiz;
  if (!isRecord(quiz) || !Array.isArray(quiz.questions)) problems.fatal.push('"quiz.questions" must be a list');
  if (problems.fatal.length > 0) return problems;

  if (value.version !== 1) problems.minor.push('"version" should be 1');
  for (const field of ["subtitle", "jobRoles", "intro"]) if (!hasEnglish(value[field])) problems.minor.push(`"${field}.en" is missing`);
  if (typeof value.skill !== "string") problems.minor.push('"skill" is missing');
  if (!hasEnglish(value.category)) problems.minor.push('"category.en" is missing (listed under "More skills")');
  if (value.app !== "hisaab" && value.app !== "none") problems.minor.push('"app" should be "hisaab" or "none"');
  if (boardOnly && practice !== undefined) problems.minor.push('"practice" is ignored when "app" is "none"');
  if (!Array.isArray(value.languages) || !value.languages.every(isLanguageCode)) problems.minor.push('"languages" should list language codes (kn, hi, en, ta, te)');
  const concept = value.concept;
  if (!isRecord(concept) || !hasEnglish(concept.narration)) problems.minor.push('"concept.narration.en" is missing');
  const steps = isRecord(practice) && Array.isArray(practice.steps) ? practice.steps : [];
  if (!boardOnly) steps.forEach((step, index) => {
    if (!isRecord(step) || typeof step.id !== "string" || typeof step.target !== "string" || !hasEnglish(step.say) || !Array.isArray(step.doneWhen)) {
      problems.minor.push(`practice step ${index + 1} needs id, target, say.en and doneWhen`);
    }
  });
  (quiz as { questions: unknown[] }).questions.forEach((question, index) => {
    if (!isRecord(question) || typeof question.id !== "string" || !hasEnglish(question.ask) || !hasEnglish(question.idealAnswer)) {
      problems.minor.push(`quiz question ${index + 1} needs id, ask.en and idealAnswer.en`);
    }
  });
  if (!Array.isArray(value.faq)) problems.minor.push('"faq" should be a list');
  if (!Array.isArray(value.triggers)) problems.minor.push('"triggers" should be a list');
  return problems;
}

/** Fills the list fields the web app iterates over (and the category it groups by), so a pack with a gap never crashes a .map(). */
function withSafeDefaults(value: Record<string, unknown>): SkillPack {
  return {
    ...value,
    category: hasEnglish(value.category) ? value.category : DEFAULT_CATEGORY,
    languages: Array.isArray(value.languages) ? value.languages.filter(isLanguageCode) : ["en"],
    faq: Array.isArray(value.faq) ? value.faq : [],
    triggers: Array.isArray(value.triggers) ? value.triggers : [],
  } as SkillPack;
}

type LoadedPacks = { signature: string; packs: SkillPack[] };

function listPackFiles(directory: string): { files: string[]; signature: string } {
  const files = readdirSync(directory)
    .filter((name) => name.toLowerCase().endsWith(".json"))
    .sort();
  const signature = files
    .map((name) => {
      try {
        const stats = statSync(path.join(directory, name));
        return `${name}:${stats.mtimeMs}:${stats.size}`;
      } catch {
        return `${name}:gone`;
      }
    })
    .join("|");
  return { files, signature };
}

function loadPackFiles(directory: string, files: string[]): SkillPack[] {
  const packs: SkillPack[] = [];
  const seenIds = new Set<string>();
  for (const name of files) {
    const filePath = path.join(directory, name);
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(filePath, "utf8"));
    } catch (error) {
      console.warn(`[packs] skipped ${name}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    const problems = checkPack(parsed);
    if (problems.fatal.length > 0) {
      console.warn(`[packs] skipped ${name}: ${problems.fatal.join("; ")}`);
      continue;
    }
    const pack = withSafeDefaults(parsed as Record<string, unknown>);
    if (seenIds.has(pack.id)) {
      console.warn(`[packs] skipped ${name}: another file already has id "${pack.id}"`);
      continue;
    }
    if (problems.minor.length > 0) console.warn(`[packs] ${name} loaded with problems: ${problems.minor.join("; ")}`);
    seenIds.add(pack.id);
    packs.push(pack);
  }
  return packs;
}

export function createPackStore(directory: string | null): PackStore {
  let loaded: LoadedPacks = { signature: "", packs: [] };

  const current = (): SkillPack[] => {
    if (!directory) return [];
    try {
      const { files, signature } = listPackFiles(directory);
      if (signature !== loaded.signature) {
        loaded = { signature, packs: loadPackFiles(directory, files) };
        console.log(`[packs] ${loaded.packs.length} pack(s) from ${directory}${loaded.packs.length > 0 ? `: ${loaded.packs.map((pack) => pack.id).join(", ")}` : ""}`);
      }
    } catch (error) {
      // The folder vanished or can't be read: keep serving what was loaded.
      console.warn(`[packs] can't read ${directory}: ${error instanceof Error ? error.message : String(error)}`);
    }
    return loaded.packs;
  };

  return {
    directory,
    list: current,
    get: (id) => current().find((pack) => pack.id === id) ?? null,
    summaries: () =>
      current().flatMap((pack) => {
        try {
          return [summarizePack(pack)];
        } catch (error) {
          console.warn(`[packs] can't summarize ${pack.id}: ${error instanceof Error ? error.message : String(error)}`);
          return [];
        }
      }),
  };
}
