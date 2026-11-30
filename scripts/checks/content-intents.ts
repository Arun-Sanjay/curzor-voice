// Tests the keyless helpers in web/src/demo/intents.ts with a table of real
// utterances in English, Kannada, Hindi, Tamil and Telugu (native script,
// romanised, and English words as Indic recognisers write them), against the
// GST pack in packs/. Routing is checked against every pack, listed as
// /api/packs lists them (sorted by file name): each job skill's requests and
// the Home example chips must open their own lesson. Fails (exit 1) on any
// mismatch.
//
// Run from the repo root:  server/node_modules/.bin/tsx scripts/checks/content-intents.ts

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { QuizQuestion, SkillPack } from "../../shared/pack";
import type { Intent } from "../../web/src/contracts";
import { detectIntent, gradeAnswerOffline, matchFaq, matchPackForQuestion, normalizeSpeech, quizCommand } from "../../web/src/demo/intents";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const pack = JSON.parse(readFileSync(path.join(repoRoot, "packs/gst-sales-invoice.json"), "utf8")) as SkillPack;
const igstPack = JSON.parse(readFileSync(path.join(repoRoot, "packs/igst-interstate-invoice.json"), "utf8")) as SkillPack;

const failures: string[] = [];
let passed = 0;
function expectEqual<T>(label: string, actual: T, expected: T): void {
  if (actual === expected) passed += 1;
  else failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

// ── detectIntent ───────────────────────────────────────────────────────────

const intentCases: Array<[string, Intent]> = [
  // English
  ["next", "next"], ["Next.", "next"], ["  NEXT!! ", "next"], ["go on", "next"], ["next step", "next"], ["I'm ready", "next"],
  ["continue", "carry-on"], ["carry on", "carry-on"], ["keep going", "carry-on"],
  ["repeat", "repeat"], ["say that again", "repeat"], ["once more", "repeat"],
  ["help", "help"], ["I don't know", "help"], ["no idea", "help"],
  ["go back", "back"], ["previous", "back"],
  ["stop", "stop"], ["wait", "stop"], ["hold on", "stop"],
  ["yes", "yes"], ["okay", "yes"], ["sure", "yes"],
  ["no", "no"], ["not now", "no"],
  ["ok, next", "next"], ["no, go back", "back"],
  ["what is IGST", "question"], ["what next", "question"], ["why", "question"],
  ["can you please go to the next step now", "question"], ["", "question"], ["IGST", "question"], ["Sales Invoice", "question"],
  // Kannada, romanised
  ["mundhe", "next"], ["munde hogi", "next"], ["matte heli", "repeat"], ["innomme", "repeat"], ["gottilla", "help"], ["artha aagilla", "help"],
  ["nange gottilla", "help"], ["hinde", "back"], ["nillisi", "stop"], ["saaku", "stop"], ["howdu", "yes"], ["sari", "yes"], ["illa", "no"],
  ["beda", "no"], ["mundhuvarisi", "carry-on"], ["IGST andre enu", "question"], ["GST bill hege maadodu?", "question"], ["matte enu", "question"],
  // Kannada, native script
  ["ಮುಂದೆ", "next"], ["ಮುಂದೆ ಹೋಗೋಣ", "next"], ["ಮುಂದಕ್ಕೆ", "next"], ["ನೆಕ್ಸ್ಟ್", "next"], ["ಮತ್ತೆ ಹೇಳಿ", "repeat"], ["ಇನ್ನೊಮ್ಮೆ", "repeat"],
  ["ಗೊತ್ತಿಲ್ಲ", "help"], ["ಅರ್ಥ ಆಗಿಲ್ಲ", "help"], ["ಅರ್ಥ ಆಗ್ತಾ ಇಲ್ಲ", "help"], ["ಹಿಂದೆ", "back"], ["ನಿಲ್ಲಿಸಿ", "stop"], ["ಸಾಕು", "stop"],
  ["ಹೌದು", "yes"], ["ಸರಿ", "yes"], ["ಓಕೆ", "yes"], ["ಇಲ್ಲ", "no"], ["ಬೇಡ", "no"], ["ಮುಂದುವರಿಸಿ", "carry-on"],
  ["ಐಜಿಎಸ್ಟಿ ಅಂದ್ರೆ ಏನು?", "question"], ["ಇಲ್ಲಿ", "question"], ["ಸರಿ, ಮುಂದೆ", "next"],
  // Hindi, romanised
  ["aage", "next"], ["agla", "next"], ["aage chalo na", "next"], ["phir se", "repeat"], ["dobara bolo", "repeat"], ["madad", "help"],
  ["samajh nahi aaya", "help"], ["pata nahi", "help"], ["peeche", "back"], ["ruko", "stop"], ["bas", "stop"], ["haan", "yes"],
  ["theek hai", "yes"], ["nahi", "no"], ["jaari rakho", "carry-on"], ["IGST kya hai", "question"], ["haan ruko", "stop"],
  // Hindi, native script
  ["आगे", "next"], ["अगला", "next"], ["आगे बढ़ो", "next"], ["नेक्स्ट", "next"], ["फिर से", "repeat"], ["दोबारा", "repeat"], ["मदद", "help"],
  ["समझ नहीं आया", "help"], ["पता नहीं", "help"], ["पीछे", "back"], ["रुको", "stop"], ["बस", "stop"], ["हाँ", "yes"], ["हां", "yes"],
  ["ठीक है।", "yes"], ["ओके।", "yes"], ["नहीं", "no"], ["जारी रखो", "carry-on"], ["आईजीएसटी क्या है?", "question"], ["आगे क्या", "question"],
  // Tamil
  ["adutha", "next"], ["அடுத்து", "next"], ["மறுபடியும்", "repeat"], ["புரியல", "help"], ["தெரியல", "help"], ["பின்னால்", "back"],
  ["நிறுத்து", "stop"], ["போதும்", "stop"], ["சரி", "yes"], ["ஆமா", "yes"], ["இல்லை", "no"], ["வேண்டாம்", "no"], ["தொடருங்கள்", "carry-on"],
  ["ஐஜிஎஸ்டி என்ன", "question"],
  // Telugu
  ["tarvata", "next"], ["తర్వాత", "next"], ["మళ్ళీ", "repeat"], ["అర్థం కాలేదు", "help"], ["తెలియదు", "help"], ["వెనక్కి", "back"], ["ఆపు", "stop"],
  ["చాలు", "stop"], ["అవును", "yes"], ["సరే", "yes"], ["లేదు", "no"], ["వద్దు", "no"], ["కొనసాగించండి", "carry-on"], ["ఐజీఎస్టీ అంటే ఏమిటి", "question"],
];
for (const [text, expected] of intentCases) expectEqual(`detectIntent(${JSON.stringify(text)})`, detectIntent(text), expected);

// ── matchFaq ───────────────────────────────────────────────────────────────

const faqCases: Array<[string, string | null]> = [
  ["IGST andre enu?", "what-is-igst"], ["ಐಜಿಎಸ್ಟಿ ಅಂದ್ರೆ ಏನು?", "what-is-igst"], ["IGST kya hai?", "what-is-igst"], ["आईजीएसटी क्या है", "what-is-igst"],
  ["What is IGST?", "what-is-igst"], ["IGST matlab", "what-is-igst"], ["customer bere state alli idre yaava tax", "what-is-igst"],
  ["CGST mattu SGST vyatyasa enu", "cgst-vs-sgst"], ["ಸಿಜಿಎಸ್ಟಿ ಮತ್ತು ಎಸ್ಜಿಎಸ್ಟಿ ವ್ಯತ್ಯಾಸ ಏನು", "cgst-vs-sgst"], ["CGST aur SGST mein kya farak hai", "cgst-vs-sgst"],
  ["सीजीएसटी और एसजीएसटी में क्या फर्क है", "cgst-vs-sgst"], ["SGST andre enu", "cgst-vs-sgst"],
  ["HSN code enu", "what-is-hsn"], ["HSN code kya hota hai", "what-is-hsn"], ["What is HSN?", "what-is-hsn"], ["ಎಚ್ಎಸ್ಎನ್ ಕೋಡ್ ಅಂದ್ರೆ ಏನು", "what-is-hsn"],
  ["GSTIN andre enu", "what-is-gstin"], ["जीएसटी नंबर क्या है", "what-is-gstin"], ["ಜಿಎಸ್ಟಿ ನಂಬರ್ ಅಂದ್ರೆ ಏನು", "what-is-gstin"],
  ["GST andre enu?", "what-is-gst"], ["ಜಿಎಸ್ಟಿ ಅಂದ್ರೆ ಏನು", "what-is-gst"], ["GST kya hai", "what-is-gst"], ["what is GST", "what-is-gst"], ["जीएसटी क्यों", "what-is-gst"],
  ["place of supply andre enu", "place-of-supply"], ["Place of supply kya hai", "place-of-supply"],
  ["rice ge yaake 5 percent", "why-5-and-18"], ["ಅಕ್ಕಿಗೆ ಯಾಕೆ 5 ಪರ್ಸೆಂಟ್", "why-5-and-18"], ["चावल पर 5 percent क्यों", "why-5-and-18"], ["why is fan 18 percent", "why-5-and-18"],
  ["purchase bill andre enu", "what-is-purchase-bill"], ["purchase bill kya hota hai", "what-is-purchase-bill"], ["sales invoice and purchase bill difference", "what-is-purchase-bill"],
  ["which jobs use this", "which-jobs"], ["ಯಾವ ಕೆಲಸಕ್ಕೆ ಇದು ಉಪಯೋಗ", "which-jobs"], ["कौन सी नौकरी में काम आएगा", "which-jobs"],
  ["is it same as tally", "real-software"], ["Tally ಅಲ್ಲೂ ಇದೇ ರೀತಿ ನಾ", "real-software"], ["Tally में भी ऐसे ही होता है क्या", "real-software"], ["Tally andre enu", "real-software"],
  ["how to type quantity", "how-to-type-qty"], ["Qty hege haakodu", "how-to-type-qty"], ["क्वांटिटी कैसे डालें", "how-to-type-qty"],
  // Questions it has no answer for: nothing, rather than a wrong answer.
  ["UPI andre enu", null], ["what is this", null], ["hello", null], ["GST bill hege maadodu", null], ["", null], ["ಇದು ಏನು", null], ["क्या करूँ", null],
  ["photosynthesis andre enu", null], ["IGST", null],
];
for (const [text, expected] of faqCases) expectEqual(`matchFaq(${JSON.stringify(text)})`, matchFaq(pack, text)?.id ?? null, expected);

// ── gradeAnswerOffline ─────────────────────────────────────────────────────

const questionById = new Map<string, QuizQuestion>(pack.quiz.questions.map((question) => [question.id, question]));
const gradeCases: Array<[string, string, "correct" | "wrong"]> = [
  ["other-state-tax", "IGST", "correct"], ["other-state-tax", "igst aagutte", "correct"], ["other-state-tax", "ಐಜಿಎಸ್ಟಿ ಬರುತ್ತೆ", "correct"],
  ["other-state-tax", "ಐಜಿಎಸ್‌ಟಿ", "correct"], ["other-state-tax", "आईजीएसटी लगेगा", "correct"], ["other-state-tax", "Integrated GST", "correct"],
  ["other-state-tax", "I.G.S.T.", "correct"], ["other-state-tax", "CGST and SGST", "wrong"], ["other-state-tax", "ಸಿಜಿಎಸ್ಟಿ", "wrong"],
  ["other-state-tax", "gottilla", "wrong"], ["other-state-tax", "", "wrong"],
  // What Chrome's recognisers really write for "IGST" / "Integrated GST": split letters, and "Integrated" in Indic script.
  ["other-state-tax", "I GST", "correct"], ["other-state-tax", "it will be I GST", "correct"], ["other-state-tax", "IG ST", "correct"],
  ["other-state-tax", "इंटीग्रेटेड जीएसटी", "correct"], ["other-state-tax", "इंटिग्रेटेड जीएसटी लगेगा", "correct"], ["other-state-tax", "आई जीएसटी", "correct"],
  ["other-state-tax", "ಇಂಟಿಗ್ರೇಟೆಡ್ ಜಿಎಸ್‌ಟಿ", "correct"], ["other-state-tax", "ಇಂತಿಗ್ರೇಟೆಡ್ ಜಿಎಸ್‌ಟಿ", "correct"], ["other-state-tax", "ಐ ಜಿ ಎಸ ಟಿ ಬರುತ್ತೆ", "correct"],
  ["other-state-tax", "ಐ ಜಿಎಸ್ಟಿ", "correct"], ["other-state-tax", "ಐಜಿ ಎಸ್ ಟಿ", "correct"],
  // …while the wrong answers stay wrong.
  ["other-state-tax", "ಸಿ ಜಿ ಎಸ ಟಿ", "wrong"], ["other-state-tax", "सीजीएसटी और एसजीएसटी", "wrong"], ["other-state-tax", "I think CGST", "wrong"],
  ["other-state-tax", "ಸಿಜಿಎಸ್‌ಟಿ ಮತ್ತು ಎಸ್‌ಜಿಎಸ್‌ಟಿ", "wrong"], // the demo's wrong answer on purpose (shot 5)
  ["other-state-tax", "GST", "wrong"], ["other-state-tax", "is it GST", "wrong"],
  ["cgst-amount", "90", "correct"], ["cgst-amount", "90 rupees", "correct"], ["cgst-amount", "Rs.90", "correct"], ["cgst-amount", "₹90", "correct"],
  ["cgst-amount", "೯೦ ರೂಪಾಯಿ", "correct"], ["cgst-amount", "९० रुपये", "correct"], ["cgst-amount", "ತೊಂಬತ್ತು ರೂಪಾಯಿ", "correct"], ["cgst-amount", "नब्बे रुपये", "correct"],
  ["cgst-amount", "ninety", "correct"], ["cgst-amount", "180", "wrong"], ["cgst-amount", "1,090", "wrong"], ["cgst-amount", "9 percent", "wrong"], ["cgst-amount", "190", "wrong"],
  ["sales-or-purchase", "Sales Invoice", "correct"], ["sales-or-purchase", "sales", "correct"], ["sales-or-purchase", "ಸೇಲ್ಸ್ ಇನ್ವಾಯ್ಸ್", "correct"],
  ["sales-or-purchase", "सेल्स इनवॉइस", "correct"], ["sales-or-purchase", "बिक्री वाला", "correct"], ["sales-or-purchase", "Purchase Bill", "wrong"],
  ["sales-or-purchase", "ಪರ್ಚೇಸ್ ಬಿಲ್", "wrong"], ["sales-or-purchase", "परचेज बिल", "wrong"],
];
// The IGST pack's amount question (2,160).
for (const question of igstPack.quiz.questions) questionById.set(`igst:${question.id}`, question);
gradeCases.push(
  ["igst:igst-amount", "2160", "correct"], ["igst:igst-amount", "2,160 rupees", "correct"], ["igst:igst-amount", "₹2,160", "correct"],
  ["igst:igst-amount", "೨೧೬೦", "correct"], ["igst:igst-amount", "इक्कीस सौ साठ", "correct"], ["igst:igst-amount", "1080", "wrong"],
  ["igst:igst-amount", "21600", "wrong"], ["igst:kerala-customer", "IGST", "correct"], ["igst:kerala-customer", "CGST SGST", "wrong"],
  ["igst:kerala-customer", "I GST", "correct"], ["igst:kerala-customer", "इंटीग्रेटेड जीएसटी", "correct"], ["igst:kerala-customer", "ಇಂಟಿಗ್ರೇಟೆಡ್ ಜಿಎಸ್‌ಟಿ", "correct"],
  ["igst:kerala-customer", "ಐ ಜಿ ಎಸ ಟಿ", "correct"], ["igst:kerala-customer", "ಸಿ ಜಿ ಎಸ ಟಿ", "wrong"],
);
for (const [questionId, text, expected] of gradeCases) {
  const question = questionById.get(questionId);
  if (!question) failures.push(`no quiz question "${questionId}" in the pack`);
  else expectEqual(`gradeAnswerOffline(${questionId}, ${JSON.stringify(text)})`, gradeAnswerOffline(question, text), expected);
}

// The IGST lesson bills ₹2,400 fans: its CGST/SGST answer must not borrow the GST lesson's ₹1,000 fan (9% of 2,400 is 216).
const igstCgstAnswer = igstPack.faq.find((entry) => entry.id === "cgst-vs-sgst")?.answer;
for (const code of ["en", "kn", "hi"] as const) {
  const answer = igstCgstAnswer?.[code] ?? "";
  expectEqual(`IGST pack cgst-vs-sgst answer (${code}) uses the lesson's 2,400 rupee fan`, answer.includes("2,400") && answer.includes("216") && !answer.includes("1,000"), true);
}

// ── matchPackForQuestion ───────────────────────────────────────────────────

const packs = [{ id: pack.id, triggers: pack.triggers }];
const twoPacks = [{ id: "excel-salary", triggers: ["excel", "salary", "sheet"] }, ...packs];
// As /api/packs lists them (sorted by file name): the main GST lesson first, then IGST.
const bothGstPacks = [...packs, { id: igstPack.id, triggers: igstPack.triggers }];
const packCases: Array<[typeof packs, string, string | null]> = [
  [packs, "GST bill hege maadodu?", pack.id], [packs, "ಜಿಎಸ್ಟಿ ಬಿಲ್ ಹೇಗೆ ಮಾಡೋದು", pack.id], [packs, "बिल कैसे बनाते हैं", pack.id],
  [packs, "how to make an invoice", pack.id], [packs, "జీఎస్టీ బిల్లు ఎలా", pack.id], [packs, "பில் எப்படி போடுவது", pack.id],
  [packs, "बिलकुल ठीक", null], [packs, "ಬಿಲ್ಡಿಂಗ್ ಎಲ್ಲಿದೆ", null], [packs, "how does UPI work", null], [packs, "photosynthesis explain maadi", null], [packs, "", null],
  [twoPacks, "Excel mein salary ka total kaise nikale", "excel-salary"], [twoPacks, "GST invoice kaise banaye", pack.id],
  // With both GST packs: the demo opener and plain "bill" go to the main lesson; IGST requests to the IGST one.
  [bothGstPacks, "GST bill hege maadodu?", pack.id], [bothGstPacks, "ಜಿಎಸ್ಟಿ ಬಿಲ್ ಹೇಗೆ ಮಾಡೋದು", pack.id], [bothGstPacks, "बिल कैसे बनाते हैं", pack.id],
  [bothGstPacks, "IGST bill hege maadodu", igstPack.id], [bothGstPacks, "ಐಜಿಎಸ್ಟಿ ಬಿಲ್ ಹೇಗೆ", igstPack.id], [bothGstPacks, "आईजीएसटी बिल कैसे बनाएं", igstPack.id],
  [bothGstPacks, "Maharashtra customer ge bill", igstPack.id], [bothGstPacks, "other state customer invoice", igstPack.id],
];
for (const [candidates, text, expected] of packCases) expectEqual(`matchPackForQuestion(${JSON.stringify(text)})`, matchPackForQuestion(candidates, text), expected);

// ── Routing across the job skills ──────────────────────────────────────────
// Billing is one skill among several: a request picks its own lesson from all
// the packs. A pack file not written yet is stood in for by its expected
// triggers (noted below), so the routing rules can be checked either way.

const expectedSkillTriggers: Record<string, string[]> = {
  "spreadsheet-sum": ["excel", "spreadsheet", "sheet", "sum", "total", "column", "formula", "autosum", "ಎಕ್ಸೆಲ್", "एक्सेल", "எக்செல்", "ఎక్సెల్"],
  "upi-payment": ["upi", "payment", "qr", "qr code", "gpay", "phonepe", "paytm", "ಯುಪಿಐ", "यूपीआई", "யுபிஐ", "యూపీఐ"],
  "interview-intro": ["interview", "tell me about yourself", "about yourself", "yourself", "introduce yourself", "ಇಂಟರ್ವ್ಯೂ", "ನನ್ನ ಬಗ್ಗೆ", "इंटरव्यू", "अपने बारे में"],
};
const packFiles = readdirSync(path.join(repoRoot, "packs")).filter((name) => name.endsWith(".json")).sort();
const allPacks = packFiles.map((name) => {
  const loaded = JSON.parse(readFileSync(path.join(repoRoot, "packs", name), "utf8")) as SkillPack;
  return { id: loaded.id, triggers: loaded.triggers };
});
const standIns: string[] = [];
for (const [id, triggers] of Object.entries(expectedSkillTriggers)) {
  if (existsSync(path.join(repoRoot, "packs", `${id}.json`))) continue;
  standIns.push(id);
  allPacks.push({ id, triggers });
}
// File names are <id>.json: the same order as the server's sorted listing.
allPacks.sort((first, second) => (first.id < second.id ? -1 : first.id > second.id ? 1 : 0));

const GST = pack.id;
const SUM = "spreadsheet-sum";
const UPI = "upi-payment";
const INTERVIEW = "interview-intro";
const skillCases: Array<[string, string]> = [
  ["Excel nalli SUM hege maadodu?", SUM], ["how do I total a column", SUM], ["UPI payment kaise check karein", UPI],
  ["how do I answer tell me about yourself", INTERVIEW], ["GST bill hege maadodu", GST], ["GST bill hege maadodu?", GST],
  // The Home example chips, as sent by submitText (kn, hi, en, ta, te): GST, SUM, UPI, interview.
  ["GST ಬಿಲ್ ಹೇಗೆ ಮಾಡೋದು?", GST], ["Excel ನಲ್ಲಿ SUM ಹೇಗೆ ಮಾಡೋದು?", SUM], ["UPI payment ಹೇಗೆ check ಮಾಡೋದು?", UPI], ["Interview ನಲ್ಲಿ ನನ್ನ ಬಗ್ಗೆ ಹೇಗೆ ಹೇಳೋದು?", INTERVIEW],
  ["GST बिल कैसे बनाते हैं?", GST], ["Excel में SUM कैसे करें?", SUM], ["UPI payment कैसे check करें?", UPI], ["Interview में अपने बारे में क्या बोलूँ?", INTERVIEW],
  ["How do I make a GST bill?", GST], ["How do I total a column in Excel?", SUM], ["How do I check a UPI payment?", UPI], ["How do I answer tell me about yourself?", INTERVIEW],
  ["GST பில் எப்படி போடுவது?", GST], ["Excel-இல் SUM எப்படி?", SUM], ["UPI payment எப்படி check செய்வது?", UPI],
  ["GST బిల్ ఎలా చేయాలి?", GST], ["Excel లో SUM ఎలా?", SUM], ["UPI payment ఎలా check చేయాలి?", UPI],
  // The billing lessons keep their own requests.
  ["ಜಿಎಸ್ಟಿ ಬಿಲ್ ಹೇಗೆ ಮಾಡೋದು", GST], ["बिल कैसे बनाते हैं", GST], ["IGST bill hege maadodu", igstPack.id], ["other state customer invoice", igstPack.id],
  // Nothing to do with any lesson: no pack (Ask mode with a key, a suggestion without).
  ["photosynthesis explain maadi", "none"], ["बिलकुल ठीक", "none"],
];
for (const [text, expected] of skillCases) {
  expectEqual(`matchPackForQuestion(all packs, ${JSON.stringify(text)})`, matchPackForQuestion(allPacks, text) ?? "none", expected);
}

// ── Quiz: answers that hold a command word ─────────────────────────────────
// ಸಾಕು and बस also mean stop: "ಒಂದು ನಿಮಿಷ ಸಾಕು" (one minute is enough) is an
// answer, graded, never a stop. A command said on its own stays a command.

const interviewPath = path.join(repoRoot, "packs/interview-intro.json");
const interviewQuestions: QuizQuestion[] = existsSync(interviewPath)
  ? (JSON.parse(readFileSync(interviewPath, "utf8")) as SkillPack).quiz.questions
  : [
      // Stand-ins with the interview pack's keywords, until its file exists.
      { id: "about-1-minute", acceptKeywords: ["1 minute", "one minute", "ek minute", "ಒಂದು ನಿಮಿಷ", "एक मिनट"], ask: { en: "" }, idealAnswer: { en: "" }, hint: { en: "" }, otherAngle: { en: "" }, praise: { en: "" } },
      { id: "one-example-not-resume", acceptKeywords: ["one thing", "example", "एक चीज़", "ಒಂದು ವಿಷಯ"], ask: { en: "" }, idealAnswer: { en: "" }, hint: { en: "" }, otherAngle: { en: "" }, praise: { en: "" } },
    ];
const interviewQuestion = (id: string) => interviewQuestions.find((question) => question.id === id) ?? null;
const quizCommandCases: Array<[QuizQuestion | null, string, Intent | null]> = [
  // Answers with an accepted keyword: graded (null), whatever command word is in them.
  [interviewQuestion("about-1-minute"), "ಒಂದು ನಿಮಿಷ ಸಾಕು", null], [interviewQuestion("about-1-minute"), "बस एक मिनट", null],
  [interviewQuestion("one-example-not-resume"), "बस एक चीज़", null], [interviewQuestion("about-1-minute"), "one minute is enough", null],
  [interviewQuestion("about-1-minute"), "ek minute bas", null], [questionById.get("other-state-tax")!, "IGST, stop", null],
  // Wrong answers are answers too (graded wrong, never a command).
  [interviewQuestion("about-1-minute"), "two hours", null], [questionById.get("cgst-amount")!, "180 rupees", null],
  // A command said on its own, or a short command with no accepted keyword: still the command.
  [interviewQuestion("about-1-minute"), "ಸಾಕು", "stop"], [interviewQuestion("about-1-minute"), "बस", "stop"], [interviewQuestion("about-1-minute"), "stop", "stop"],
  [interviewQuestion("about-1-minute"), "next", "next"], [interviewQuestion("about-1-minute"), "repeat", "repeat"], [interviewQuestion("about-1-minute"), "help", "help"],
  [interviewQuestion("about-1-minute"), "ಮುಂದೆ", "next"], [interviewQuestion("about-1-minute"), "matte heli", "repeat"], [interviewQuestion("about-1-minute"), "I don't know", "help"],
  [interviewQuestion("about-1-minute"), "phir se bolo", "repeat"], [interviewQuestion("about-1-minute"), "ಗೊತ್ತಿಲ್ಲ", "help"], [questionById.get("other-state-tax")!, "go back", "back"],
  [null, "बस एक मिनट", "stop"],
];
for (const [question, text, expected] of quizCommandCases) {
  if (question === null && expected === null) failures.push(`quizCommand case ${JSON.stringify(text)}: no question`);
  expectEqual(`quizCommand(${question?.id ?? "no question"}, ${JSON.stringify(text)})`, quizCommand(question, text), expected);
}

// ── normalizeSpeech ────────────────────────────────────────────────────────

const normalizeCases: Array<[string, string]> = [
  ["Rs. 1,180!", "rs 1180"], ["₹1,00,000", "100000"], ["2.5%", "2.5"], ["೧೨೩", "123"], ["आगे।", "आगे"], ["ಐ.ಜಿ.ಎಸ್.ಟಿ", "ಐ ಜಿ ಎಸ್ ಟಿ"],
  ["ಐಜಿಎಸ್‌ಟಿ", "ಐಜಿಎಸ್ಟಿ"], ["rs90", "rs 90"], ["  Hello,   WORLD  ", "hello world"], ["৯০ ௯௦ ౯౦", "90 90 90"],
];
for (const [text, expected] of normalizeCases) expectEqual(`normalizeSpeech(${JSON.stringify(text)})`, normalizeSpeech(text), expected);

if (failures.length > 0) {
  console.error(`✗ content intents: ${failures.length} failed, ${passed} passed`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`✓ content intents: ${passed} checks passed (intents ${intentCases.length}, FAQ ${faqCases.length}, grading ${gradeCases.length}, packs ${packCases.length}, job skills ${skillCases.length} across ${allPacks.length} packs, quiz commands ${quizCommandCases.length}, normalising ${normalizeCases.length})`);
if (standIns.length > 0) console.log(`  note: ${standIns.join(", ")} not in packs/ yet; routed with stand-in triggers`);
