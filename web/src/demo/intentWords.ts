// Spoken command words for detectIntent (intents.ts), per intent, in English,
// Kannada, Hindi, Tamil and Telugu: native script, romanised (how people
// type or how the en-IN recogniser hears them), and English command words
// the way the kn-IN / hi-IN / ta-IN / te-IN recognisers write them
// ("नेक्स्ट", "ಓಕೆ"). Phrases are matched as whole words in a row, after
// textMatch.normalizeSpeech, so "I don't know" is written as it's said.

import type { Intent } from "../contracts";

export type CommandIntent = Exclude<Intent, "question">;

/**
 * When an utterance holds words of several intents, the first in this order
 * wins: "ok, next" is next, "no, go back" is back, "haan ruko" is stop, and
 * "pata nahi" (don't know) is help even though it holds "nahi" (no).
 */
export const commandIntentPriority: CommandIntent[] = ["stop", "help", "repeat", "back", "carry-on", "next", "no", "yes"];

export const commandPhrases: Record<CommandIntent, string[]> = {
  stop: [
    // English
    "stop", "wait", "pause", "hold on", "enough", "quiet", "be quiet", "silence", "shut up",
    // Kannada
    "nillisi", "nilsi", "nillu", "nillisu", "nilsu", "saaku", "saku", "saak",
    "ನಿಲ್ಲಿಸಿ", "ನಿಲ್ಸಿ", "ನಿಲ್ಲು", "ನಿಲ್ಲಿಸು", "ಸಾಕು", "ಸ್ಟಾಪ್", "ವೇಟ್",
    // Hindi
    "ruko", "rukiye", "rukie", "ruk", "ruk jao", "bas", "bas karo", "band karo", "chup",
    "रुको", "रुकिए", "रुकिये", "रुक", "रुक जाओ", "बस", "बस करो", "बंद करो", "चुप", "स्टॉप", "स्टाप", "वेट",
    // Tamil
    "niruthu", "nirutthu", "niruthunga", "podhum", "pothum",
    "நிறுத்து", "நிறுத்துங்க", "நிறுத்துங்கள்", "போதும்", "நில்லு", "ஸ்டாப்",
    // Telugu
    "aapu", "apu", "aapandi", "chaalu", "chalu", "aagu", "aagandi",
    "ఆపు", "ఆపండి", "చాలు", "ఆగు", "ఆగండి", "స్టాప్",
  ],
  help: [
    "help", "help me", "hint", "give me a hint", "i don t know", "i dont know", "don t know", "dont know", "no idea", "not sure",
    "confused", "stuck", "i am stuck", "i m stuck", "don t understand", "dont understand", "didn t understand", "didnt understand",
    "sahaya", "sahaaya", "help maadi", "gottilla", "gotilla", "gothilla", "nange gottilla", "gottagilla", "gottagalilla",
    "artha aagilla", "artha agilla", "arthavagilla", "artha aaglilla", "artha aagtilla", "artha aagalilla",
    "ಸಹಾಯ", "ಸಹಾಯ ಮಾಡಿ", "ಹೆಲ್ಪ್", "ಗೊತ್ತಿಲ್ಲ", "ನಂಗೆ ಗೊತ್ತಿಲ್ಲ", "ಗೊತ್ತಾಗ್ಲಿಲ್ಲ", "ಗೊತ್ತಾಗಲಿಲ್ಲ", "ಗೊತ್ತಾಗ್ತಿಲ್ಲ",
    "ಅರ್ಥ ಆಗಿಲ್ಲ", "ಅರ್ಥ ಆಗಲಿಲ್ಲ", "ಅರ್ಥ ಆಗ್ಲಿಲ್ಲ", "ಅರ್ಥ ಆಗ್ತಿಲ್ಲ", "ಅರ್ಥವಾಗಿಲ್ಲ", "ಅರ್ಥವಾಗಲಿಲ್ಲ", "ಅರ್ಥ ಆಗ್ತಾ ಇಲ್ಲ",
    "madad", "madat", "madad karo", "samajh nahi", "samajh nahin", "samajh nahi aaya", "samajh nahin aaya", "samjha nahi",
    "samjha nahin", "nahi samjha", "nahin samjha", "nahi samjhi", "samjhi nahi", "pata nahi", "pata nahin", "nahi pata",
    "मदद", "मदद करो", "मदद कीजिए", "हेल्प", "सहायता", "समझ नहीं", "समझ नही", "समझ नहीं आया", "समझ में नहीं आया", "समझा नहीं",
    "नहीं समझा", "नहीं समझी", "समझी नहीं", "पता नहीं", "पता नही", "नहीं पता",
    "udhavi", "uthavi", "puriyala", "puriyalai", "puriyavillai", "theriyala", "theriyalai", "theriyadhu",
    "உதவி", "உதவுங்க", "புரியல", "புரியலை", "புரியவில்லை", "தெரியல", "தெரியலை", "தெரியவில்லை", "தெரியாது", "ஹெல்ப்",
    "sahayam", "saayam", "ardham kaaledu", "artham kaaledu", "ardham kaledu", "artham kaledu", "teliyadu", "teliyatledu", "teledu",
    "సహాయం", "సాయం", "సాయం చేయండి", "అర్థం కాలేదు", "అర్ధం కాలేదు", "తెలియదు", "తెలీదు", "తెలియట్లేదు", "హెల్ప్",
  ],
  repeat: [
    "repeat", "repeat that", "repeat please", "please repeat", "again", "say again", "say that again", "once more", "one more time", "come again", "pardon",
    "matte", "matte heli", "matte helu", "matte haelu", "innomme", "innome", "innomme heli", "innond sala", "innondu sala", "ondu sala matte",
    "ಮತ್ತೆ", "ಮತ್ತೆ ಹೇಳಿ", "ಮತ್ತೊಮ್ಮೆ", "ಇನ್ನೊಮ್ಮೆ", "ಇನ್ನೊಮ್ಮೆ ಹೇಳಿ", "ಇನ್ನೊಂದು ಸಲ", "ಇನ್ನೊಂದ್ಸಲ", "ರಿಪೀಟ್",
    "phir se", "fir se", "phirse", "firse", "dobara", "dubara", "ek baar aur", "ek baar phir", "phir bolo", "fir bolo",
    "फिर से", "फिरसे", "दोबारा", "दुबारा", "एक बार और", "एक बार फिर", "फिर बोलो", "फिर से बोलिए", "रिपीट",
    "marupadi", "marupadiyum", "thirumba", "thirumba sollu", "innoru thadava",
    "மறுபடி", "மறுபடியும்", "திரும்ப", "திரும்ப சொல்லு", "திரும்ப சொல்லுங்க", "இன்னொரு தடவை", "ரிப்பீட்",
    "malli", "malli cheppu", "malli cheppandi", "inkosari", "marosari",
    "మళ్ళీ", "మళ్లీ", "మళ్ళీ చెప్పు", "మళ్ళీ చెప్పండి", "ఇంకోసారి", "మరోసారి", "రిపీట్",
  ],
  back: [
    "back", "go back", "previous", "previous step", "last step", "step back",
    "hinde", "hindhe", "hindakke", "hinde hogi", "hindhe hogi", "hindina", "hindinadu",
    "ಹಿಂದೆ", "ಹಿಂದಕ್ಕೆ", "ಹಿಂದೆ ಹೋಗಿ", "ಹಿಂದಿನದು", "ಹಿಂದಿನ", "ಬ್ಯಾಕ್",
    "peeche", "piche", "peechhe", "pichla", "pichhla", "pichle", "wapas", "vapas", "wapas jao", "peeche jao",
    "पीछे", "पीछे जाओ", "पिछला", "पिछले", "वापस", "वापस जाओ", "बैक",
    "pinnadi", "pinnaal", "pinnala", "munthaiya", "mundhaiya",
    "பின்னாடி", "பின்னால்", "பின்னால", "முந்தைய", "பேக்",
    "venakki", "venaka", "venuka", "munupati",
    "వెనక్కి", "వెనక్కు", "వెనుకకు", "మునుపటి", "బ్యాక్",
  ],
  "carry-on": [
    // "continue" is in English "next" lists too; it means resume, so it's
    // carry-on (a shell with nothing held back treats carry-on as next).
    "carry on", "continue", "keep going", "resume", "go ahead", "please continue",
    "mundhuvarisi", "munduvarisi", "mundhuvaresi", "munduvaresi", "mundhuvarsi", "mundhuvarisu",
    "ಮುಂದುವರಿಸಿ", "ಮುಂದುವರೆಸಿ", "ಮುಂದುವರಿಸು", "ಮುಂದುವರೆಸು", "ಮುಂದುವರಿಯಿರಿ", "ಕಂಟಿನ್ಯೂ",
    "jaari rakho", "jari rakho", "jaari rakhiye", "jaari rakhen", "jaari", "chalu rakho", "chaalu rakho",
    "जारी रखो", "जारी रखिए", "जारी रखें", "जारी", "चालू रखो", "कंटिन्यू", "कन्टिन्यू",
    "thodarungal", "thodarunga", "thodaru", "thodarnthu",
    "தொடருங்கள்", "தொடருங்க", "தொடரு", "தொடர்ந்து", "கண்டினியூ",
    "konasaginchu", "konasaginchandi", "konasagandi",
    "కొనసాగించు", "కొనసాగించండి", "కంటిన్యూ",
  ],
  next: [
    "next", "next step", "next one", "go on", "move on", "proceed", "done", "go", "let s go", "lets go", "ready", "i m ready", "i am ready",
    "mundhe", "munde", "mundhe hogi", "munde hogi", "mundhe hogona", "munde hogona", "mundina", "mundinadu", "hogona", "nadi",
    "ಮುಂದೆ", "ಮುಂದೇ", "ಮುಂದಕ್ಕೆ", "ಮುಂದಿನದು", "ಮುಂದಿನ", "ಮುಂದೆ ಹೋಗಿ", "ಮುಂದೆ ಹೋಗೋಣ", "ಹೋಗೋಣ", "ನಡಿ", "ರೆಡಿ", "ನೆಕ್ಸ್ಟ್",
    "aage", "age", "aage chalo", "aage badho", "aage badhiye", "agla", "agle", "agli", "chalo", "ho gaya", "hogaya", "taiyar", "tayyar",
    "आगे", "आगे चलो", "आगे चलिए", "आगे बढ़ो", "आगे बढ़िए", "अगला", "अगले", "अगली", "चलो", "चलिए", "हो गया", "तैयार", "रेडी", "नेक्स्ट",
    "adutha", "aduthu", "aduththu", "aduthadhu", "po", "ponga",
    "அடுத்து", "அடுத்தது", "அடுத்த", "போகலாம்", "ரெடி", "நெக்ஸ்ட்",
    "tarvata", "taruvata", "tarvatha", "taruvatha", "mundhuku", "munduku", "padandi",
    "తర్వాత", "తరువాత", "తదుపరి", "ముందుకు", "పదండి", "రెడీ", "నెక్స్ట్",
  ],
  no: [
    "no", "nope", "nah", "not now", "never mind", "nevermind", "no thanks",
    "illa", "beda", "bedaa", "beda bidi",
    "ಇಲ್ಲ", "ಇಲ್ಲಾ", "ಬೇಡ", "ಬೇಡಾ", "ನೋ",
    "nahi", "nahin", "nai", "na", "mat", "rehne do", "chhodo", "chodo",
    "नहीं", "नही", "ना", "मत", "रहने दो", "छोड़ो", "नो",
    "illai", "vendaam", "venaam", "venda",
    "இல்லை", "இல்ல", "வேண்டாம்", "வேணாம்", "நோ",
    "ledu", "vaddu", "kaadu",
    "లేదు", "వద్దు", "కాదు", "నో",
  ],
  yes: [
    "yes", "yeah", "yep", "yup", "sure", "ok", "okay", "okey", "k", "alright", "all right", "fine", "right", "correct", "of course",
    "howdu", "haudu", "houdu", "hoon", "sari", "sari sari", "aytu", "aaytu", "aithu",
    "ಹೌದು", "ಹೂಂ", "ಹೂ", "ಸರಿ", "ಸರಿ ಸರಿ", "ಆಯ್ತು", "ಓಕೆ", "ಓಕೇ", "ಎಸ್",
    "haan", "haa", "ha", "han", "haanji", "haan ji", "ji", "ji haan", "theek", "theek hai", "thik hai", "thik", "achha", "accha", "acha",
    "हाँ", "हां", "हा", "हाँजी", "हां जी", "जी", "जी हाँ", "जी हां", "ठीक", "ठीक है", "अच्छा", "ओके", "ओकै", "यस",
    "aama", "aamaa", "aamam", "seri",
    "ஆமா", "ஆமாம்", "சரி", "ஓகே", "எஸ்",
    "avunu", "sare", "alage",
    "అవును", "సరే", "అలాగే", "ఓకే", "ఎస్",
  ],
};

/**
 * Question words: one anywhere makes the utterance a question, even if it
 * also holds a command word ("what next?", "IGST andre enu?", "मुंदे क्या?").
 * Whole words only, like commands.
 */
export const questionWords: string[] = [
  "what", "whats", "why", "how", "which", "where", "when", "who", "whom", "whose",
  "enu", "yenu", "en", "enadu", "enidu", "yaake", "yake", "yaak", "yaakke", "hege", "hegey", "heg", "hyange", "yaava", "yava",
  "yaavdu", "yavdu", "elli", "yelli", "yaavaga", "yavaga", "yaaru", "yaru", "estu", "eshtu", "andre", "andare",
  "ಏನು", "ಏನ್", "ಏನದು", "ಏನಿದು", "ಯಾಕೆ", "ಯಾಕ್", "ಯಾಕೇ", "ಹೇಗೆ", "ಹೇಗ್", "ಹ್ಯಾಗೆ", "ಯಾವ", "ಯಾವುದು", "ಯಾವ್ದು",
  "ಎಲ್ಲಿ", "ಎಲ್ಲಿದೆ", "ಯಾವಾಗ", "ಯಾರು", "ಎಷ್ಟು", "ಅಂದ್ರೆ", "ಅಂದರೆ", "ಏನಂದ್ರೆ",
  "kya", "kyaa", "kyu", "kyun", "kyon", "kaise", "kaisa", "kaisi", "kaun", "kaunsa", "kaunsi", "kahan", "kahaan", "kab",
  "kitna", "kitne", "kitni", "matlab",
  "क्या", "क्यों", "क्यूँ", "क्यूं", "कैसे", "कैसा", "कैसी", "कौन", "कौनसा", "कौनसी", "कहाँ", "कहां", "कब", "कितना", "कितने", "कितनी", "मतलब",
  "enna", "yen", "een", "eppadi", "epdi", "yaar", "enga", "engae", "eppo", "eppodhu", "evvalavu", "endral", "enral",
  "என்ன", "ஏன்", "எப்படி", "யார்", "யாரு", "எங்கே", "எங்க", "எப்போ", "எப்போது", "எவ்வளவு", "எந்த", "என்றால்", "அப்படின்னா",
  "emiti", "enti", "endhuku", "enduku", "ela", "elaa", "evaru", "ekkada", "eppudu", "entha", "enta", "ante",
  "ఏమిటి", "ఏంటి", "ఎందుకు", "ఎలా", "ఎవరు", "ఎక్కడ", "ఎప్పుడు", "ఎంత", "అంటే", "ఏది",
];

/** Longer than this (in words), an utterance is a question or an answer, never a command. */
export const maximumCommandWords = 4;

/**
 * Words that hold a pack trigger by accident ("बिलकुल", absolutely, holds
 * "बिल"; "ಬಿಲ್ಡಿಂಗ್", building, holds "ಬಿಲ್"): dropped before trigger matching.
 */
export const triggerFalseFriends: string[] = ["बिलकुल", "बिल्कुल", "बिल्डिंग", "ಬಿಲ್ಡಿಂಗ್", "ಬಿಲ್ಡ್", "బిల్డింగ్", "பில்டிங்"];
