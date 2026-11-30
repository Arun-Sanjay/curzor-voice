// Development only (?mock=1): config and packs without the server, for visual
// checks. Real packs from packs/*.json are used when they exist; otherwise a
// small inline GST pack. Loaded with a dynamic import behind
// import.meta.env.DEV, so none of this ships in the production bundle.

import { summarizePack, type SkillPack } from "../../../shared/pack";
import type { ServerConfig, TutorRequest, TutorStreamEvent } from "../../../shared/protocol";
import type { SessionDataSource } from "./modules";

const MOCK_CONFIG: ServerConfig = {
  llm: { ready: false, provider: null, model: null, message: "Claude key not set (ANTHROPIC_API_KEY)" },
  stt: { ready: false, provider: null, message: "No speech key set: using the browser" },
  tts: { ready: false, provider: null, message: "No speech key set: using the browser" },
  version: "mock",
};

const MINI_PACK: SkillPack = {
  id: "gst-sales-invoice",
  version: 1,
  category: { en: "Billing and accounts", kn: "ಬಿಲ್ಲಿಂಗ್ ಮತ್ತು ಲೆಕ್ಕಪತ್ರ", hi: "बिलिंग और हिसाब-किताब" },
  title: { en: "Make a GST sales invoice", kn: "GST ಮಾರಾಟ ಬಿಲ್ ಮಾಡಿ", hi: "GST बिक्री बिल बनाइए" },
  subtitle: {
    en: "CGST, SGST and IGST explained, then a real bill in Hisaab",
    kn: "CGST, SGST, IGST ಅರ್ಥ ಮಾಡಿಕೊಂಡು Hisaab ನಲ್ಲಿ ನಿಜವಾದ ಬಿಲ್",
    hi: "CGST, SGST और IGST समझिए, फिर Hisaab में असली बिल",
  },
  skill: "GST billing",
  jobRoles: { en: "Billing clerk, accounts assistant, shop staff", kn: "ಬಿಲ್ಲಿಂಗ್ ಕ್ಲರ್ಕ್, ಅಕೌಂಟ್ಸ್ ಸಹಾಯಕ, ಅಂಗಡಿ ಸಿಬ್ಬಂದಿ", hi: "बिलिंग क्लर्क, अकाउंट्स असिस्टेंट, दुकान स्टाफ़" },
  app: "hisaab",
  minutes: 6,
  languages: ["kn", "hi", "en"],
  intro: {
    en: "Let's learn to make a GST bill. First I'll explain GST on the board.",
    kn: "GST ಬಿಲ್ ಮಾಡೋದು ಕಲಿಯೋಣ. ಮೊದಲು ಬೋರ್ಡ್ ಮೇಲೆ GST ವಿವರಿಸ್ತೀನಿ.",
    hi: "चलिए GST बिल बनाना सीखते हैं। पहले मैं बोर्ड पर GST समझाता हूँ।",
  },
  concept: {
    title: { en: "What is GST?" },
    narration: {
      en: "[[canvas:new board flowchart right|GST on a sale]] When a shop sells something, it adds GST to the price. [[draw:node shop|Shop]] [[draw:node customer|Customer]] [[draw:arrow shop>customer|Rs 1,000 + GST 18%]] If the customer is in the same state, the tax is split into CGST and SGST. [[draw:node cgst|CGST 9% + SGST 9%|color=blue]] [[draw:arrow customer>cgst|same state]] If the customer is in another state, it is one tax, IGST. [[draw:node igst|IGST 18%|color=orange]] [[draw:arrow customer>igst|other state]]",
    },
    outro: { en: "That's GST. Say next, and we'll make a real bill in Hisaab." },
  },
  practice: {
    intro: { en: "This is Hisaab, a billing app. I'll point, you click." },
    steps: [
      {
        id: "open-sales",
        target: "dash.sales-invoice",
        title: { en: "Open Sales Invoice", kn: "Sales Invoice ತೆರೆಯಿರಿ", hi: "Sales Invoice खोलिए" },
        say: { en: "Click Sales Invoice. [[point:dash.sales-invoice|Sales Invoice]]" },
        doneWhen: [{ path: "screen", op: "eq", value: "sales-invoice" }],
        praise: { en: "Good." },
        hint: { en: "It's the first big button on the dashboard." },
        mistakes: [
          {
            id: "opened-purchase",
            whenClicked: ["dash.purchase-bill"],
            say: { en: "That's Purchase Bill, for buying. We are selling, so go back Home. [[point:nav.home|Home]]" },
            recoverTarget: "nav.home",
          },
        ],
      },
      {
        id: "party",
        target: "inv.party",
        title: { en: "Choose the customer", kn: "ಗ್ರಾಹಕರನ್ನು ಆರಿಸಿ", hi: "ग्राहक चुनिए" },
        say: { en: "Choose the customer in Party." },
        doneWhen: [{ path: "invoice.partyId", op: "truthy" }],
        praise: { en: "Super." },
      },
      {
        id: "item",
        target: "inv.line-0.item",
        title: { en: "Add an item", kn: "ಐಟಂ ಸೇರಿಸಿ", hi: "आइटम जोड़िए" },
        say: { en: "Now pick an item." },
        doneWhen: [{ path: "invoice.lines.0.itemId", op: "truthy" }],
        praise: { en: "Nice." },
      },
      {
        id: "qty",
        target: "inv.line-0.qty",
        title: { en: "Set the quantity", kn: "ಪ್ರಮಾಣ ಹಾಕಿ", hi: "मात्रा डालिए" },
        say: { en: "Set the quantity to 2." },
        doneWhen: [{ path: "invoice.lines.0.qty", op: "gte", value: 2 }],
        praise: { en: "Right." },
      },
      {
        id: "tax",
        target: "inv.tax-summary",
        title: { en: "Check the tax details", kn: "ತೆರಿಗೆ ವಿವರ ನೋಡಿ", hi: "टैक्स डिटेल देखिए" },
        say: { en: "Open Tax Details to see the GST split." },
        doneWhen: [{ path: "invoice.taxDetailsOpen", op: "eq", value: true }],
        praise: { en: "See the split?" },
      },
      {
        id: "save",
        target: "inv.save",
        title: { en: "Save the invoice", kn: "ಬಿಲ್ ಸೇವ್ ಮಾಡಿ", hi: "बिल सेव कीजिए" },
        say: { en: "Last step: Save Invoice." },
        doneWhen: [{ path: "invoice.saved", op: "eq", value: true }],
        praise: { en: "Saved!" },
      },
    ],
    outro: { en: "You made a GST bill yourself. Now a quick quiz." },
  },
  quiz: {
    intro: { en: "Answer out loud." },
    questions: [
      {
        id: "q-other-state",
        ask: { en: "If the customer is in another state, which tax do we charge?" },
        idealAnswer: { en: "IGST, the full 18 percent as one tax." },
        acceptKeywords: ["igst"],
        hint: { en: "Think of the arrow to the other state." },
        otherAngle: { en: "Inside the state the tax is split in two; across states it stays one." },
        praise: { en: "Correct, IGST." },
      },
      {
        id: "q-same-state",
        ask: { en: "And within the same state?" },
        idealAnswer: { en: "CGST and SGST, half each." },
        acceptKeywords: ["cgst", "sgst"],
        hint: { en: "It is split into two halves." },
        otherAngle: { en: "One half goes to the centre, one half to the state." },
        praise: { en: "Yes, CGST plus SGST." },
      },
    ],
    outro: { en: "Well done. Here is your skill card." },
  },
  faq: [
    {
      id: "what-igst",
      keywords: ["igst", "what", "enu", "kya"],
      answer: { en: "IGST is the GST on a sale to another state: one tax instead of CGST plus SGST." },
    },
  ],
  triggers: ["gst", "bill", "invoice", "ಬಿಲ್", "बिल"],
};

// Lazy, so only mock mode loads the real pack files.
const packFiles = import.meta.glob<SkillPack>("../../../packs/*.json", { import: "default" });

async function loadPacks(): Promise<SkillPack[]> {
  const loaded: SkillPack[] = [];
  for (const load of Object.values(packFiles)) {
    try {
      const pack = await load();
      // A board-only pack (app "none") has no practice.
      if (pack && typeof pack === "object" && typeof pack.id === "string" && (pack.practice || pack.app === "none") && pack.quiz) loaded.push(pack);
    } catch (error) {
      console.warn("[mock] pack file failed to load", error);
    }
  }
  return loaded.length > 0 ? loaded : [MINI_PACK];
}

// ?mock=1&ai=1: a pretend live tutor, so the streaming path (draw, point,
// quiz verdicts, carry on) can be checked without a key. Replies are canned.
const MOCK_AI_CONFIG: ServerConfig = {
  ...MOCK_CONFIG,
  llm: { ready: true, provider: "anthropic", model: "mock", message: "Mock tutor (development)" },
};

const delay = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function cannedReply(request: TutorRequest): string {
  if (request.mode === "quiz" && request.quiz) {
    const ideal = new Set(wordsOf(request.quiz.idealAnswer).filter((word) => word.length >= 2));
    const right = wordsOf(request.userText).some((word) => ideal.has(word));
    if (right) return "Yes, that's right, well done! [[lesson:passed]]";
    if (request.quiz.attempts === 0) return `Not quite. ${request.quiz.hint} [[lesson:retry]]`;
    return `The answer is: ${request.quiz.idealAnswer} [[lesson:struggle|${request.quiz.questionId}]]`;
  }
  if (!request.pack) {
    return "[[canvas:new board flowchart right|How UPI works]] UPI sends money from your bank to theirs in seconds. [[draw:node you|You]] [[draw:node app|UPI app]] [[draw:node bank|Their bank]] [[draw:arrow you>app|scan QR]] [[draw:arrow app>bank|Rs 500]] The app only passes the message; the banks move the money. [[draw:highlight bank]]";
  }
  if (request.view === "practice") {
    return "[[show:practice]] Good question. The customer is chosen here, in Party. [[point:inv.party|Party]] Shall we carry on?";
  }
  return "IGST is one tax for a sale to another state. [[draw:node asked|IGST = one tax|color=orange]] It goes to the centre, which shares it with the states. Shall we carry on?";
}

async function* mockTutorEvents(request: TutorRequest, signal: AbortSignal): AsyncIterable<TutorStreamEvent> {
  await delay(500);
  const reply = cannedReply(request);
  // Small uneven pieces, so markers get split across deltas like a real stream.
  for (let index = 0; index < reply.length; index += 7) {
    if (signal.aborted) return;
    yield { type: "delta", text: reply.slice(index, index + 7) };
    await delay(18);
  }
  yield { type: "done", stopReason: "end_turn" };
}

export function createMockDataSource(): SessionDataSource {
  const packs = loadPacks();
  const withAi = new URLSearchParams(window.location.search).has("ai");
  return {
    tutorEvents: withAi ? mockTutorEvents : undefined,
    fetchConfig: async () => (withAi ? MOCK_AI_CONFIG : MOCK_CONFIG),
    fetchPacks: async () => (await packs).map(summarizePack),
    fetchPack: async (id) => {
      const pack = (await packs).find((candidate) => candidate.id === id);
      if (!pack) throw new Error(`pack ${id} not found`);
      return pack;
    },
  };
}
