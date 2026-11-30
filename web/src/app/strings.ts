// Every piece of UI chrome text and every line the shell itself speaks, in all
// five languages. Software words (AI key, browser, Space…) stay in English,
// the way learners see them on screen. A line that names one of Curzor's own
// buttons gets its label through {next} or {start} (filled from `next` and
// `start` below), so it always matches what the button shows.

import { pickLocalized, type LanguageCode, type Localized } from "../../../shared/languages";

export const UI = {
  // ── Home ──────────────────────────────────────────────────────────────────
  /** The headline, in two tones: heroLine dark, heroLineMuted grey after it. */
  heroLine: {
    en: "Learn job skills by talking.",
    kn: "ಮಾತನಾಡುತ್ತಲೇ ಕೆಲಸದ ಕೌಶಲ ಕಲಿಯಿರಿ.",
    hi: "बोलकर काम के हुनर सीखिए।",
    ta: "பேசியே வேலைத் திறன்களைக் கற்றுக்கொள்ளுங்கள்.",
    te: "మాట్లాడుతూనే ఉద్యోగ నైపుణ్యాలు నేర్చుకోండి.",
  },
  heroLineMuted: {
    en: "In your own language.",
    kn: "ನಿಮ್ಮದೇ ಭಾಷೆಯಲ್ಲಿ.",
    hi: "अपनी ही भाषा में।",
    ta: "உங்கள் சொந்த மொழியில்.",
    te: "మీ సొంత భాషలో.",
  },
  heroSub: {
    en: "Ask out loud. Curzor explains it on a whiteboard, shows you where to click, and checks every step you do.",
    kn: "ಮಾತನಾಡಿ ಕೇಳಿ. Curzor ಬೋರ್ಡ್ ಮೇಲೆ ವಿವರಿಸುತ್ತದೆ, ಎಲ್ಲಿ click ಮಾಡಬೇಕು ಎಂದು ತೋರಿಸುತ್ತದೆ, ನೀವು ಮಾಡುವ ಪ್ರತಿ ಹಂತವನ್ನೂ ಪರಿಶೀಲಿಸುತ್ತದೆ.",
    hi: "बोलकर पूछिए। Curzor बोर्ड पर समझाता है, दिखाता है कहाँ click करना है, और आपका हर step जाँचता है।",
    ta: "பேசிக் கேளுங்கள். Curzor பலகையில் விளக்கும், எங்கே click செய்வது என்று காட்டும், நீங்கள் செய்யும் ஒவ்வொரு படியையும் சரிபார்க்கும்.",
    te: "మాట్లాడి అడగండి. Curzor బోర్డుపై వివరిస్తుంది, ఎక్కడ click చేయాలో చూపిస్తుంది, మీరు చేసే ప్రతి దశనూ తనిఖీ చేస్తుంది.",
  },
  yourLanguage: { en: "Your language", kn: "ನಿಮ್ಮ ಭಾಷೆ", hi: "आपकी भाषा", ta: "உங்கள் மொழி", te: "మీ భాష" },
  liveTutorOnly: { en: "Live tutor", kn: "ಲೈವ್ ಟ್ಯೂಟರ್", hi: "लाइव ट्यूटर", ta: "நேரடி ஆசிரியர்", te: "లైవ్ ట్యూటర్" },
  trySaying: { en: "Try saying", kn: "ಹೀಗೆ ಹೇಳಿ ನೋಡಿ", hi: "ऐसे बोलकर देखिए", ta: "இப்படிச் சொல்லிப் பாருங்கள்", te: "ఇలా చెప్పి చూడండి" },
  skillsTitle: {
    en: "Learn a job skill.",
    kn: "ಒಂದು ಕೆಲಸದ ಕೌಶಲ ಕಲಿಯಿರಿ.",
    hi: "काम का एक हुनर सीखिए।",
    ta: "ஒரு வேலைத் திறனைக் கற்றுக்கொள்ளுங்கள்.",
    te: "ఒక ఉద్యోగ నైపుణ్యం నేర్చుకోండి.",
  },
  skillsSub: {
    en: "Each lesson takes a few minutes. Curzor explains on the board, then checks what you learned by voice.",
    kn: "ಪ್ರತಿ ಪಾಠ ಕೆಲವೇ ನಿಮಿಷ. Curzor ಬೋರ್ಡ್ ಮೇಲೆ ವಿವರಿಸುತ್ತದೆ, ನಂತರ ನೀವು ಕಲಿತದ್ದನ್ನು ಮಾತಿನಲ್ಲೇ ಪರಿಶೀಲಿಸುತ್ತದೆ.",
    hi: "हर पाठ बस कुछ मिनट का। Curzor बोर्ड पर समझाता है, फिर आपने जो सीखा उसे बोलकर जाँचता है।",
    ta: "ஒவ்வொரு பாடமும் சில நிமிடங்களே. Curzor பலகையில் விளக்கும், பிறகு நீங்கள் கற்றதைக் குரலிலேயே சரிபார்க்கும்.",
    te: "ప్రతి పాఠం కొన్ని నిమిషాలే. Curzor బోర్డుపై వివరిస్తుంది, తర్వాత మీరు నేర్చుకున్నదాన్ని మాటల్లోనే తనిఖీ చేస్తుంది.",
  },
  handsOn: { en: "Hands-on", kn: "ಕೈಯಾರೆ ಅಭ್ಯಾಸ", hi: "करके सीखें", ta: "செய்து கற்றல்", te: "చేసి నేర్చుకోండి" },
  boardAndQuiz: {
    en: "Board lesson and voice quiz",
    kn: "ಬೋರ್ಡ್ ಪಾಠ ಮತ್ತು ಮಾತಿನ ಪ್ರಶ್ನೆಗಳು",
    hi: "बोर्ड पर पाठ और बोलकर सवाल",
    ta: "பலகைப் பாடம், குரல் வினாக்கள்",
    te: "బోర్డు పాఠం, మాటల క్విజ్",
  },
  askCta: { en: "Ask a question", kn: "ಪ್ರಶ್ನೆ ಕೇಳಿ", hi: "सवाल पूछिए", ta: "கேள்வி கேளுங்கள்", te: "ప్రశ్న అడగండి" },
  liveTutorNote: {
    en: "Tamil and Telugu work with the live AI tutor.",
    kn: "ತಮಿಳು ಮತ್ತು ತೆಲುಗು ಲೈವ್ AI ಟ್ಯೂಟರ್ ಜೊತೆ ಕೆಲಸ ಮಾಡುತ್ತವೆ.",
    hi: "तमिल और तेलुगु लाइव AI ट्यूटर के साथ चलते हैं।",
    ta: "தமிழும் தெலுங்கும் நேரடி AI ஆசிரியருடன் இயங்கும்.",
    te: "తమిళం, తెలుగు లైవ్ AI ట్యూటర్‌తో పనిచేస్తాయి.",
  },
  inThisLesson: { en: "In this lesson", kn: "ಈ ಪಾಠದಲ್ಲಿ", hi: "इस पाठ में", ta: "இந்தப் பாடத்தில்", te: "ఈ పాఠంలో" },
  planBoard: {
    en: "Learn it on the board",
    kn: "ಬೋರ್ಡ್ ಮೇಲೆ ಕಲಿಯಿರಿ",
    hi: "बोर्ड पर सीखिए",
    ta: "பலகையில் கற்றுக்கொள்ளுங்கள்",
    te: "బోర్డుపై నేర్చుకోండి",
  },
  planQuiz: {
    en: "Answer {n} questions by voice",
    kn: "{n} ಪ್ರಶ್ನೆಗಳಿಗೆ ಮಾತಿನಲ್ಲಿ ಉತ್ತರಿಸಿ",
    hi: "{n} सवालों के जवाब बोलकर दीजिए",
    ta: "{n} கேள்விகளுக்குக் குரலில் பதில் சொல்லுங்கள்",
    te: "{n} ప్రశ్నలకు మాటల్లో జవాబు చెప్పండి",
  },
  jobsProofBoard: {
    en: "You answered by voice, and Curzor checked every answer - not just watched a video.",
    kn: "ನೀವು ಮಾತಿನಲ್ಲೇ ಉತ್ತರಿಸಿದಿರಿ, Curzor ಪ್ರತಿ ಉತ್ತರವನ್ನೂ ಪರಿಶೀಲಿಸಿತು - ಬರೀ video ನೋಡಿದ್ದಲ್ಲ.",
    hi: "आपने बोलकर जवाब दिए और Curzor ने हर जवाब जाँचा - सिर्फ़ video नहीं देखा।",
    ta: "நீங்கள் குரலில் பதில் சொன்னீர்கள், Curzor ஒவ்வொரு பதிலையும் சரிபார்த்தது - வெறும் video பார்க்கவில்லை.",
    te: "మీరు మాటల్లో జవాబులు చెప్పారు, Curzor ప్రతి జవాబునూ తనిఖీ చేసింది - కేవలం video చూడలేదు.",
  },
  loadingLessons: { en: "Loading lessons…", kn: "ಪಾಠಗಳು ಬರುತ್ತಿವೆ…", hi: "पाठ आ रहे हैं…", ta: "பாடங்கள் வருகின்றன…", te: "పాఠాలు వస్తున్నాయి…" },
  packsFailed: {
    en: "Could not load the lessons. Is the server running?",
    kn: "ಪಾಠಗಳು ಲೋಡ್ ಆಗಲಿಲ್ಲ. Server ಚಾಲೂ ಇದೆಯೇ?",
    hi: "पाठ लोड नहीं हुए। क्या server चल रहा है?",
    ta: "பாடங்களை ஏற்ற முடியவில்லை. Server இயங்குகிறதா?",
    te: "పాఠాలు లోడ్ కాలేదు. Server నడుస్తోందా?",
  },
  packsFailedHint: {
    en: "You can still talk to Curzor and try again in a moment.",
    kn: "Curzor ಜೊತೆ ಮಾತನಾಡಬಹುದು, ಸ್ವಲ್ಪ ಹೊತ್ತಿನ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",
    hi: "आप Curzor से बात कर सकते हैं, थोड़ी देर में फिर कोशिश कीजिए।",
    ta: "Curzor உடன் பேசலாம், சிறிது நேரத்தில் மீண்டும் முயலுங்கள்.",
    te: "Curzor తో మాట్లాడవచ్చు, కాసేపట్లో మళ్ళీ ప్రయత్నించండి.",
  },
  tryAgain: { en: "Try again", kn: "ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ", hi: "फिर से कोशिश करें", ta: "மீண்டும் முயலுங்கள்", te: "మళ్ళీ ప్రయత్నించండి" },
  start: { en: "Start", kn: "ಶುರು ಮಾಡಿ", hi: "शुरू करें", ta: "தொடங்கு", te: "ప్రారంభించండి" },
  opening: { en: "Opening…", kn: "ತೆರೆಯುತ್ತಿದೆ…", hi: "खुल रहा है…", ta: "திறக்கிறது…", te: "తెరుస్తోంది…" },
  minutes: { en: "{n} min", kn: "{n} ನಿಮಿಷ", hi: "{n} मिनट", ta: "{n} நிமிடம்", te: "{n} నిమిషాలు" },
  stepsCount: { en: "{n} steps", kn: "{n} ಹಂತಗಳು", hi: "{n} steps", ta: "{n} படிகள்", te: "{n} దశలు" },
  questionsCount: { en: "{n} quiz questions", kn: "{n} ಪ್ರಶ್ನೆಗಳು", hi: "{n} सवाल", ta: "{n} கேள்விகள்", te: "{n} ప్రశ్నలు" },
  practiceIn: { en: "Practice in {app}", kn: "{app} ನಲ್ಲಿ ಅಭ್ಯಾಸ", hi: "{app} में अभ्यास", ta: "{app}-இல் பயிற்சி", te: "{app} లో అభ్యాసం" },
  forRoles: { en: "For", kn: "ಯಾರಿಗೆ", hi: "किसके लिए", ta: "யாருக்கு", te: "ఎవరికి" },
  askAnything: { en: "Ask anything", kn: "ಏನು ಬೇಕಾದರೂ ಕೇಳಿ", hi: "कुछ भी पूछिए", ta: "எதையும் கேளுங்கள்", te: "ఏదైనా అడగండి" },
  askAnythingBoard: {
    en: "Ask about anything.",
    kn: "ಬೋರ್ಡ್ ಮೇಲೆ ಏನು ಬೇಕಾದರೂ ಕೇಳಿ",
    hi: "बोर्ड पर कुछ भी पूछिए",
    ta: "பலகையில் எதையும் கேளுங்கள்",
    te: "బోర్డుపై ఏదైనా అడగండి",
  },
  askAnythingSub: {
    en: "Any topic, any job. Curzor explains it by voice and draws it on the board while you listen.",
    kn: "ಯಾವುದೇ ವಿಷಯ: ಧ್ವನಿಯಲ್ಲಿ ವಿವರಣೆ, ಜೊತೆಜೊತೆಗೆ ಚಿತ್ರ.",
    hi: "कोई भी विषय: आवाज़ में समझाया, साथ-साथ बोर्ड पर बनाया।",
    ta: "எந்தத் தலைப்பும்: குரலில் விளக்கம், கூடவே படம்.",
    te: "ఏ విషయమైనా: మాటల్లో వివరణ, దాంతో పాటే బొమ్మ.",
  },
  needsAiKey: {
    en: "Needs the AI key (ANTHROPIC_API_KEY)",
    kn: "AI key ಬೇಕು (ANTHROPIC_API_KEY)",
    hi: "AI key चाहिए (ANTHROPIC_API_KEY)",
    ta: "AI key தேவை (ANTHROPIC_API_KEY)",
    te: "AI key కావాలి (ANTHROPIC_API_KEY)",
  },
  open: { en: "Open", kn: "ತೆರೆಯಿರಿ", hi: "खोलें", ta: "திற", te: "తెరవండి" },
  footer: {
    en: "Works without any keys: the prepared lessons run with your browser's own voice.",
    kn: "Key ಇಲ್ಲದೆಯೂ ಕೆಲಸ ಮಾಡುತ್ತದೆ: ಸಿದ್ಧ ಪಾಠಗಳು + ನಿಮ್ಮ browser ಧ್ವನಿ",
    hi: "बिना key के भी चलता है: तैयार पाठ + आपके browser की आवाज़",
    ta: "Key இல்லாமலும் இயங்கும்: தயார் பாடங்கள் + உங்கள் browser குரல்",
    te: "Key లేకపోయినా పనిచేస్తుంది: సిద్ధమైన పాఠాలు + మీ browser స్వరం",
  },

  // ── Status badges ─────────────────────────────────────────────────────────
  aiReady: { en: "AI tutor ready", kn: "AI ಟ್ಯೂಟರ್ ಸಿದ್ಧ", hi: "AI ट्यूटर तैयार", ta: "AI ஆசிரியர் தயார்", te: "AI ట్యూటర్ సిద్ధం" },
  aiNotSet: {
    en: "AI key not set - prepared lessons only",
    kn: "AI key ಹಾಕಿಲ್ಲ - ಸಿದ್ಧ ಪಾಠಗಳು ಮಾತ್ರ",
    hi: "AI key सेट नहीं - सिर्फ़ तैयार पाठ",
    ta: "AI key அமைக்கவில்லை - தயார் பாடங்கள் மட்டும்",
    te: "AI key సెట్ చేయలేదు - సిద్ధమైన పాఠాలు మాత్రమే",
  },
  voiceIndian: { en: "Voice: Indian voices", kn: "ಧ್ವನಿ: ಭಾರತೀಯ ಧ್ವನಿಗಳು", hi: "आवाज़: भारतीय आवाज़ें", ta: "குரல்: இந்தியக் குரல்கள்", te: "స్వరం: భారతీయ స్వరాలు" },
  voiceBrowser: { en: "Voice: browser", kn: "ಧ್ವನಿ: browser", hi: "आवाज़: browser", ta: "குரல்: browser", te: "స్వరం: browser" },
  voiceCaptions: { en: "Voice: captions only", kn: "ಧ್ವನಿ: ಅಕ್ಷರಗಳು ಮಾತ್ರ", hi: "आवाज़: सिर्फ़ captions", ta: "குரல்: எழுத்துகள் மட்டும்", te: "స్వరం: అక్షరాలు మాత్రమే" },
  micServer: { en: "Mic: Indian speech AI", kn: "ಮೈಕ್: ಭಾರತೀಯ speech AI", hi: "माइक: भारतीय speech AI", ta: "மைக்: இந்திய speech AI", te: "మైక్: భారతీయ speech AI" },
  micBrowser: { en: "Mic: browser", kn: "ಮೈಕ್: browser", hi: "माइक: browser", ta: "மைக்: browser", te: "మైక్: browser" },
  micTypeOnly: { en: "Mic: type only", kn: "ಮೈಕ್: ಟೈಪ್ ಮಾತ್ರ", hi: "माइक: सिर्फ़ टाइप", ta: "மைக்: தட்டச்சு மட்டும்", te: "మైక్: టైప్ మాత్రమే" },

  // ── Talking ───────────────────────────────────────────────────────────────
  holdToTalk: { en: "Hold to talk", kn: "ಮಾತನಾಡಲು ಒತ್ತಿ ಹಿಡಿಯಿರಿ", hi: "बोलने के लिए दबाकर रखें", ta: "பேச அழுத்திப் பிடிக்கவும்", te: "మాట్లాడటానికి నొక్కి పట్టుకోండి" },
  holdSpace: { en: "or hold Space", kn: "ಅಥವಾ Space ಒತ್ತಿ ಹಿಡಿಯಿರಿ", hi: "या Space दबाकर रखें", ta: "அல்லது Space-ஐ அழுத்திப் பிடிக்கவும்", te: "లేదా Space నొక్కి పట్టుకోండి" },
  listening: { en: "Listening…", kn: "ಕೇಳುತ್ತಿದ್ದೇನೆ…", hi: "सुन रहा हूँ…", ta: "கேட்கிறேன்…", te: "వింటున్నాను…" },
  releaseToSend: { en: "Release to send", kn: "ಕಳುಹಿಸಲು ಬಿಡಿ", hi: "भेजने के लिए छोड़ें", ta: "அனுப்ப விடுங்கள்", te: "పంపడానికి వదలండి" },
  tapToSend: { en: "Tap again to send", kn: "ಕಳುಹಿಸಲು ಮತ್ತೆ ಒತ್ತಿ", hi: "भेजने के लिए फिर दबाएँ", ta: "அனுப்ப மீண்டும் தட்டுங்கள்", te: "పంపడానికి మళ్ళీ నొక్కండి" },
  understanding: { en: "Understanding…", kn: "ಅರ್ಥ ಮಾಡಿಕೊಳ್ಳುತ್ತಿದ್ದೇನೆ…", hi: "समझ रहा हूँ…", ta: "புரிந்துகொள்கிறேன்…", te: "అర్థం చేసుకుంటున్నాను…" },
  thinking: { en: "Thinking…", kn: "ಯೋಚಿಸುತ್ತಿದ್ದೇನೆ…", hi: "सोच रहा हूँ…", ta: "யோசிக்கிறேன்…", te: "ఆలోచిస్తున్నాను…" },
  speaking: { en: "Speaking", kn: "ಮಾತನಾಡುತ್ತಿದ್ದೇನೆ", hi: "बोल रहा हूँ", ta: "பேசுகிறேன்", te: "మాట్లాడుతున్నాను" },
  ready: { en: "Ready", kn: "ಸಿದ್ಧ", hi: "तैयार", ta: "தயார்", te: "సిద్ధం" },
  typeInstead: { en: "Type instead", kn: "ಟೈಪ್ ಮಾಡಿ", hi: "लिखकर पूछें", ta: "தட்டச்சு செய்யுங்கள்", te: "టైప్ చేయండి" },
  typePlaceholder: {
    en: "Type a question or answer…",
    kn: "ಪ್ರಶ್ನೆ ಅಥವಾ ಉತ್ತರ ಟೈಪ್ ಮಾಡಿ…",
    hi: "सवाल या जवाब लिखिए…",
    ta: "கேள்வி அல்லது பதிலை எழுதுங்கள்…",
    te: "ప్రశ్న లేదా జవాబు టైప్ చేయండి…",
  },
  send: { en: "Send", kn: "ಕಳುಹಿಸಿ", hi: "भेजें", ta: "அனுப்பு", te: "పంపు" },
  you: { en: "You", kn: "ನೀವು", hi: "आप", ta: "நீங்கள்", te: "మీరు" },

  // ── Quick chips ───────────────────────────────────────────────────────────
  next: { en: "Next", kn: "ಮುಂದೆ", hi: "आगे", ta: "அடுத்து", te: "తర్వాత" },
  repeat: { en: "Repeat", kn: "ಮತ್ತೆ ಹೇಳಿ", hi: "फिर से", ta: "மீண்டும்", te: "మళ్ళీ" },
  help: { en: "Help", kn: "ಸಹಾಯ", hi: "मदद", ta: "உதவி", te: "సహాయం" },
  carryOn: { en: "Carry on", kn: "ಮುಂದುವರಿಸಿ", hi: "जारी रखें", ta: "தொடருங்கள்", te: "కొనసాగించండి" },

  // ── Learn screen ──────────────────────────────────────────────────────────
  home: { en: "Home", kn: "ಮುಖಪುಟ", hi: "होम", ta: "முகப்பு", te: "హోమ్" },
  board: { en: "Board", kn: "ಬೋರ್ಡ್", hi: "बोर्ड", ta: "பலகை", te: "బోర్డు" },
  steps: { en: "Steps", kn: "ಹಂತಗಳು", hi: "Steps", ta: "படிகள்", te: "దశలు" },
  phaseLearn: { en: "Learn", kn: "ಕಲಿಯಿರಿ", hi: "सीखें", ta: "கற்க", te: "నేర్చుకోండి" },
  phaseDo: { en: "Do", kn: "ಮಾಡಿ", hi: "करें", ta: "செய்", te: "చేయండి" },
  phaseCheck: { en: "Check", kn: "ಪರೀಕ್ಷೆ", hi: "जाँचें", ta: "சோதனை", te: "పరీక్ష" },
  phaseAsk: { en: "Ask", kn: "ಕೇಳಿ", hi: "पूछें", ta: "கேள்", te: "అడగండి" },
  voiceOn: { en: "Voice on", kn: "ಧ್ವನಿ ಆನ್", hi: "आवाज़ चालू", ta: "குரல் ஆன்", te: "స్వరం ఆన్" },
  voiceOff: { en: "Voice off", kn: "ಧ್ವನಿ ಆಫ್", hi: "आवाज़ बंद", ta: "குரல் ஆஃப்", te: "స్వరం ఆఫ్" },
  language: { en: "Language", kn: "ಭಾಷೆ", hi: "भाषा", ta: "மொழி", te: "భాష" },
  conceptCaption: {
    en: "Watch the board - it builds while Curzor talks.",
    kn: "ಬೋರ್ಡ್ ನೋಡಿ - Curzor ಮಾತನಾಡುತ್ತಿದ್ದಂತೆ ಚಿತ್ರ ಮೂಡುತ್ತದೆ.",
    hi: "बोर्ड देखिए - Curzor के बोलते-बोलते चित्र बनता है।",
    ta: "பலகையைப் பாருங்கள் - Curzor பேசப் பேசப் படம் உருவாகும்.",
    te: "బోర్డు చూడండి - Curzor మాట్లాడుతుంటే బొమ్మ తయారవుతుంది.",
  },
  askAnytime: {
    en: "Interrupt any time: hold the mic and ask.",
    kn: "ಯಾವಾಗ ಬೇಕಾದರೂ ಮಧ್ಯೆ ಕೇಳಿ: ಮೈಕ್ ಒತ್ತಿ ಹಿಡಿಯಿರಿ.",
    hi: "कभी भी बीच में पूछिए: माइक दबाकर रखिए।",
    ta: "எப்போது வேண்டுமானாலும் இடையில் கேளுங்கள்: மைக்கை அழுத்திப் பிடியுங்கள்.",
    te: "ఎప్పుడైనా మధ్యలో అడగండి: మైక్ నొక్కి పట్టుకోండి.",
  },
  /** {next}: the Next chip's label. */
  waitingNext: {
    en: "Say “next” or tap {next} when you are ready.",
    kn: "ಸಿದ್ಧವಾದಾಗ “ಮುಂದೆ” ಎನ್ನಿ ಅಥವಾ {next} button ಒತ್ತಿ.",
    hi: "तैयार हों तो “आगे” बोलिए या {next} button दबाइए।",
    ta: "தயாரானதும் “அடுத்து” என்று சொல்லுங்கள் அல்லது {next} button-ஐ அழுத்துங்கள்.",
    te: "సిద్ధమైతే “తర్వాత” అనండి లేదా {next} button నొక్కండి.",
  },
  canCarryOnHint: {
    en: "Say “carry on” to continue the lesson.",
    kn: "ಪಾಠ ಮುಂದುವರಿಸಲು “ಮುಂದುವರಿಸಿ” ಎನ್ನಿ.",
    hi: "पाठ आगे बढ़ाने के लिए “जारी रखें” बोलिए।",
    ta: "பாடத்தைத் தொடர “தொடருங்கள்” என்று சொல்லுங்கள்.",
    te: "పాఠం కొనసాగించడానికి “కొనసాగించండి” అనండి.",
  },
  questionOf: { en: "Question {n} of {total}", kn: "ಪ್ರಶ್ನೆ {n} / {total}", hi: "सवाल {n} / {total}", ta: "கேள்வி {n} / {total}", te: "ప్రశ్న {n} / {total}" },
  sayYourAnswer: { en: "Say your answer", kn: "ನಿಮ್ಮ ಉತ್ತರ ಹೇಳಿ", hi: "अपना जवाब बोलिए", ta: "உங்கள் பதிலைச் சொல்லுங்கள்", te: "మీ జవాబు చెప్పండి" },
  correctSoFar: { en: "{n} correct", kn: "{n} ಸರಿ", hi: "{n} सही", ta: "{n} சரி", te: "{n} సరైనవి" },
  stepsDoneOf: { en: "{n} of {total} done", kn: "{total} ರಲ್ಲಿ {n} ಮುಗಿದಿದೆ", hi: "{total} में से {n} पूरे", ta: "{total}-இல் {n} முடிந்தது", te: "{total} లో {n} పూర్తి" },
  stepsAppearHere: {
    en: "The practice steps appear here after the board.",
    kn: "ಬೋರ್ಡ್ ನಂತರ ಅಭ್ಯಾಸದ ಹಂತಗಳು ಇಲ್ಲಿ ಬರುತ್ತವೆ.",
    hi: "बोर्ड के बाद अभ्यास के steps यहाँ दिखेंगे।",
    ta: "பலகைக்குப் பிறகு பயிற்சிப் படிகள் இங்கே வரும்.",
    te: "బోర్డు తర్వాత అభ్యాస దశలు ఇక్కడ కనిపిస్తాయి.",
  },
  askModeHint: {
    en: "Ask about anything. Curzor answers by voice and draws on the board.",
    kn: "ಯಾವುದರ ಬಗ್ಗೆಯೂ ಕೇಳಿ. Curzor ಧ್ವನಿಯಲ್ಲಿ ಉತ್ತರಿಸಿ ಬೋರ್ಡ್ ಮೇಲೆ ಚಿತ್ರಿಸುತ್ತದೆ.",
    hi: "किसी भी बारे में पूछिए। Curzor आवाज़ में जवाब देकर बोर्ड पर बनाता है।",
    ta: "எதைப் பற்றியும் கேளுங்கள். Curzor குரலில் பதில் சொல்லிப் பலகையில் வரையும்.",
    te: "దేని గురించైనా అడగండి. Curzor మాటల్లో జవాబిచ్చి బోర్డుపై గీస్తుంది.",
  },
  tryAsking: { en: "Try asking", kn: "ಹೀಗೆ ಕೇಳಿ ನೋಡಿ", hi: "ऐसे पूछकर देखिए", ta: "இப்படிக் கேட்டுப் பாருங்கள்", te: "ఇలా అడిగి చూడండి" },
  close: { en: "Close", kn: "ಮುಚ್ಚಿ", hi: "बंद करें", ta: "மூடு", te: "మూసివేయండి" },
  showResult: { en: "Show result", kn: "ಫಲಿತಾಂಶ ನೋಡಿ", hi: "नतीजा देखें", ta: "முடிவைப் பார்", te: "ఫలితం చూడండి" },

  // ── Skill card ────────────────────────────────────────────────────────────
  skillEarned: { en: "Skill earned", kn: "ಕೌಶಲ ಗಳಿಸಿದಿರಿ", hi: "Skill हासिल", ta: "திறன் பெற்றீர்கள்", te: "నైపుణ్యం సాధించారు" },
  stepsDone: { en: "Steps done", kn: "ಮುಗಿದ ಹಂತಗಳು", hi: "पूरे steps", ta: "முடிந்த படிகள்", te: "పూర్తైన దశలు" },
  withoutHelp: { en: "Without help", kn: "ಸಹಾಯವಿಲ್ಲದೆ", hi: "बिना मदद", ta: "உதவியின்றி", te: "సహాయం లేకుండా" },
  mistakesCaught: { en: "Mistakes caught", kn: "ಹಿಡಿದ ತಪ್ಪುಗಳು", hi: "पकड़ी गई गलतियाँ", ta: "பிடிபட்ட தவறுகள்", te: "పట్టుకున్న తప్పులు" },
  quizScore: { en: "Quiz score", kn: "ಪ್ರಶ್ನೆ ಅಂಕ", hi: "Quiz score", ta: "வினா மதிப்பெண்", te: "క్విజ్ స్కోరు" },
  timeTaken: { en: "Time", kn: "ಸಮಯ", hi: "समय", ta: "நேரம்", te: "సమయం" },
  jobsTitle: {
    en: "What this means for jobs",
    kn: "ಕೆಲಸಕ್ಕೆ ಇದರ ಅರ್ಥ",
    hi: "नौकरी के लिए इसका मतलब",
    ta: "வேலைக்கு இதன் பொருள்",
    te: "ఉద్యోగానికి దీని అర్థం",
  },
  jobsProof: {
    en: "You did every step yourself, and Curzor checked each one in the app - not just watched a video.",
    kn: "ಪ್ರತಿ ಹಂತವನ್ನು ನೀವೇ ಮಾಡಿದಿರಿ, Curzor ಅದನ್ನು app ನಲ್ಲೇ ಪರಿಶೀಲಿಸಿತು - ಬರೀ video ನೋಡಿದ್ದಲ್ಲ.",
    hi: "हर step आपने ख़ुद किया, और Curzor ने उसे app में ही जाँचा - सिर्फ़ video नहीं देखा।",
    ta: "ஒவ்வொரு படியையும் நீங்களே செய்தீர்கள், Curzor அதை app-இலேயே சரிபார்த்தது - video பார்த்தது மட்டுமல்ல.",
    te: "ప్రతి దశను మీరే చేశారు, Curzor దాన్ని app లోనే తనిఖీ చేసింది - video చూడటం మాత్రమే కాదు.",
  },
  readyFor: { en: "Ready for", kn: "ಈ ಕೆಲಸಗಳಿಗೆ ಸಿದ್ಧ", hi: "इन कामों के लिए तैयार", ta: "இந்த வேலைகளுக்குத் தயார்", te: "ఈ పనులకు సిద్ధం" },
  toRevise: { en: "Revise", kn: "ಮತ್ತೆ ನೋಡಿ", hi: "दोहराइए", ta: "மீண்டும் பார்க்க", te: "మళ్ళీ చూడండి" },
  practiceAgain: { en: "Practice again", kn: "ಮತ್ತೆ ಅಭ್ಯಾಸ ಮಾಡಿ", hi: "फिर से अभ्यास करें", ta: "மீண்டும் பயிற்சி", te: "మళ్ళీ అభ్యాసం" },

  // ── Errors (toasts) ───────────────────────────────────────────────────────
  couldNotHear: {
    en: "Could not hear you - try again or type",
    kn: "ಕೇಳಿಸಲಿಲ್ಲ - ಮತ್ತೆ ಹೇಳಿ ಅಥವಾ ಟೈಪ್ ಮಾಡಿ",
    hi: "सुनाई नहीं दिया - फिर से बोलिए या लिखिए",
    ta: "கேட்கவில்லை - மீண்டும் சொல்லுங்கள் அல்லது தட்டச்சு செய்யுங்கள்",
    te: "వినిపించలేదు - మళ్ళీ చెప్పండి లేదా టైప్ చేయండి",
  },
  micDenied: {
    en: "The microphone is blocked - allow it in the browser, or type",
    kn: "ಮೈಕ್‌ಗೆ ಅನುಮತಿ ಇಲ್ಲ - browser ನಲ್ಲಿ ಅನುಮತಿಸಿ ಅಥವಾ ಟೈಪ್ ಮಾಡಿ",
    hi: "माइक की अनुमति नहीं है - browser में अनुमति दीजिए या लिखिए",
    ta: "மைக் அனுமதி இல்லை - browser-இல் அனுமதியுங்கள் அல்லது தட்டச்சு செய்யுங்கள்",
    te: "మైక్‌కి అనుమతి లేదు - browser లో అనుమతించండి లేదా టైప్ చేయండి",
  },
  notSupported: {
    en: "Voice input needs Chrome or Edge here - type instead",
    kn: "ಇಲ್ಲಿ ಧ್ವನಿಗೆ Chrome ಅಥವಾ Edge ಬೇಕು - ಟೈಪ್ ಮಾಡಿ",
    hi: "यहाँ बोलने के लिए Chrome या Edge चाहिए - लिखकर पूछिए",
    ta: "குரலுக்கு Chrome அல்லது Edge தேவை - தட்டச்சு செய்யுங்கள்",
    te: "వాయిస్‌కి Chrome లేదా Edge కావాలి - టైప్ చేయండి",
  },
  micProblem: {
    en: "The microphone is not working - check it, or type",
    kn: "ಮೈಕ್ ಕೆಲಸ ಮಾಡುತ್ತಿಲ್ಲ - ಪರಿಶೀಲಿಸಿ ಅಥವಾ ಟೈಪ್ ಮಾಡಿ",
    hi: "माइक काम नहीं कर रहा - जाँचिए या लिखिए",
    ta: "மைக் வேலை செய்யவில்லை - சரிபாருங்கள் அல்லது தட்டச்சு செய்யுங்கள்",
    te: "మైక్ పనిచేయడం లేదు - చూడండి లేదా టైప్ చేయండి",
  },
  holdLonger: {
    en: "Hold the mic (or Space) while you speak",
    kn: "ಮಾತನಾಡುವಾಗ ಮೈಕ್ (ಅಥವಾ Space) ಒತ್ತಿ ಹಿಡಿಯಿರಿ",
    hi: "बोलते समय माइक (या Space) दबाकर रखिए",
    ta: "பேசும்போது மைக்கை (அல்லது Space) அழுத்திப் பிடியுங்கள்",
    te: "మాట్లాడేటప్పుడు మైక్ (లేదా Space) నొక్కి పట్టుకోండి",
  },
  sttFailed: {
    en: "Speech recognition failed - try again or type",
    kn: "ಧ್ವನಿ ಗುರುತಿಸುವಿಕೆ ವಿಫಲವಾಯಿತು - ಮತ್ತೆ ಹೇಳಿ ಅಥವಾ ಟೈಪ್ ಮಾಡಿ",
    hi: "आवाज़ पहचानने में दिक्कत हुई - फिर से बोलिए या लिखिए",
    ta: "குரலை அறிய முடியவில்லை - மீண்டும் சொல்லுங்கள் அல்லது தட்டச்சு செய்யுங்கள்",
    te: "మాటను గుర్తించలేకపోయాను - మళ్ళీ చెప్పండి లేదా టైప్ చేయండి",
  },
  packFailed: { en: "Could not open this lesson", kn: "ಈ ಪಾಠ ತೆರೆಯಲಿಲ್ಲ", hi: "यह पाठ नहीं खुला", ta: "இந்தப் பாடத்தைத் திறக்க முடியவில்லை", te: "ఈ పాఠం తెరవలేదు" },
  tutorFailed: {
    en: "The AI tutor did not answer - try again",
    kn: "AI ಟ್ಯೂಟರ್ ಉತ್ತರಿಸಲಿಲ್ಲ - ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ",
    hi: "AI ट्यूटर ने जवाब नहीं दिया - फिर से कोशिश करें",
    ta: "AI ஆசிரியர் பதில் தரவில்லை - மீண்டும் முயலுங்கள்",
    te: "AI ట్యూటర్ జవాబు ఇవ్వలేదు - మళ్ళీ ప్రయత్నించండి",
  },
  somethingWrong: {
    en: "Something went wrong - try again",
    kn: "ಏನೋ ತಪ್ಪಾಯಿತು - ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ",
    hi: "कुछ गड़बड़ हुई - फिर से कोशिश करें",
    ta: "ஏதோ தவறு நடந்தது - மீண்டும் முயலுங்கள்",
    te: "ఏదో పొరపాటు జరిగింది - మళ్ళీ ప్రయత్నించండి",
  },
  languageSwitched: {
    en: "Switched to English",
    kn: "ಕನ್ನಡಕ್ಕೆ ಬದಲಾಯಿಸಿದೆ",
    hi: "हिन्दी में बदल दिया",
    ta: "தமிழுக்கு மாற்றினேன்",
    te: "తెలుగుకి మార్చాను",
  },
} satisfies Record<string, Localized>;

export type UiKey = keyof typeof UI;

/** Lines the shell itself speaks (the lesson's own lines come from the pack). */
export const LINES = {
  noKeyAnswer: {
    en: "The AI tutor key is not set, so I can only answer prepared questions. Say next to carry on with the lesson.",
    kn: "AI ಟ್ಯೂಟರ್ key ಹಾಕಿಲ್ಲ, ಹಾಗಾಗಿ ಸಿದ್ಧ ಪ್ರಶ್ನೆಗಳಿಗೆ ಮಾತ್ರ ಉತ್ತರ ಕೊಡಬಲ್ಲೆ. ಪಾಠ ಮುಂದುವರಿಸಲು ಮುಂದೆ ಎನ್ನಿ.",
    hi: "AI ट्यूटर की key सेट नहीं है, इसलिए मैं सिर्फ़ तैयार सवालों के जवाब दे सकता हूँ। पाठ आगे बढ़ाने के लिए आगे बोलिए।",
    ta: "AI ஆசிரியர் key அமைக்கப்படவில்லை, அதனால் தயார் கேள்விகளுக்கு மட்டுமே பதில் சொல்ல முடியும். பாடத்தைத் தொடர அடுத்து என்று சொல்லுங்கள்.",
    te: "AI ట్యూటర్ key సెట్ చేయలేదు, అందుకే సిద్ధంగా ఉన్న ప్రశ్నలకే జవాబు చెప్పగలను. పాఠం కొనసాగించడానికి తర్వాత అనండి.",
  },
  carryOnOffer: {
    en: "Shall I carry on?",
    kn: "ಪಾಠ ಮುಂದುವರಿಸಲೇ?",
    hi: "पाठ आगे बढ़ाऊँ?",
    ta: "பாடத்தைத் தொடரட்டுமா?",
    te: "పాఠం కొనసాగించనా?",
  },
  /** {start}: the Start button's label. */
  homeSuggest: {
    en: "For open questions I need the AI key, which isn't set. Ready lessons: {areas}. Tap {start} on one, or ask for it by name.",
    kn: "ಮುಕ್ತ ಪ್ರಶ್ನೆಗಳಿಗೆ AI key ಬೇಕು, ಅದು ಹಾಕಿಲ್ಲ. ಸಿದ್ಧ ಪಾಠಗಳು: {areas}. ಒಂದರಲ್ಲಿ {start} ಒತ್ತಿ, ಅಥವಾ ಅದರ ಹೆಸರು ಹೇಳಿ.",
    hi: "खुले सवालों के लिए AI key चाहिए, जो सेट नहीं है। तैयार पाठ: {areas}। किसी पर {start} दबाइए, या उसका नाम बोलिए।",
    ta: "திறந்த கேள்விகளுக்கு AI key தேவை, அது அமைக்கப்படவில்லை. தயார் பாடங்கள்: {areas}. ஒன்றில் {start} அழுத்துங்கள், அல்லது அதன் பெயரைச் சொல்லுங்கள்.",
    te: "ఓపెన్ ప్రశ్నలకు AI key కావాలి, అది సెట్ చేయలేదు. సిద్ధమైన పాఠాలు: {areas}. ఒకదానిలో {start} నొక్కండి, లేదా దాని పేరు చెప్పండి.",
  },
  homeNoLessons: {
    en: "The lessons have not loaded yet. Please try again in a moment.",
    kn: "ಪಾಠಗಳು ಇನ್ನೂ ಲೋಡ್ ಆಗಿಲ್ಲ. ಸ್ವಲ್ಪ ಹೊತ್ತಿನ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",
    hi: "पाठ अभी लोड नहीं हुए। थोड़ी देर में फिर कोशिश कीजिए।",
    ta: "பாடங்கள் இன்னும் ஏறவில்லை. சிறிது நேரத்தில் மீண்டும் முயலுங்கள்.",
    te: "పాఠాలు ఇంకా లోడ్ కాలేదు. కాసేపట్లో మళ్ళీ ప్రయత్నించండి.",
  },
  askIntro: {
    en: "Ask me anything. I will explain it on the board.",
    kn: "ಏನು ಬೇಕಾದರೂ ಕೇಳಿ. ಬೋರ್ಡ್ ಮೇಲೆ ವಿವರಿಸುತ್ತೇನೆ.",
    hi: "कुछ भी पूछिए। मैं बोर्ड पर समझाऊँगा।",
    ta: "எதையும் கேளுங்கள். பலகையில் விளக்குகிறேன்.",
    te: "ఏదైనా అడగండి. బోర్డుపై వివరిస్తాను.",
  },
  /** {start}: the Start button's label. */
  askNoKey: {
    en: "Open questions need the AI tutor key, which is not set. The prepared lessons still work - tap {start} on a lesson.",
    kn: "ಮುಕ್ತ ಪ್ರಶ್ನೆಗಳಿಗೆ AI ಟ್ಯೂಟರ್ key ಬೇಕು, ಅದು ಹಾಕಿಲ್ಲ. ಸಿದ್ಧ ಪಾಠಗಳು ಕೆಲಸ ಮಾಡುತ್ತವೆ - ಪಾಠದ {start} button ಒತ್ತಿ.",
    hi: "खुले सवालों के लिए AI ट्यूटर की key चाहिए, जो सेट नहीं है। तैयार पाठ चलते हैं - किसी पाठ पर {start} button दबाइए।",
    ta: "திறந்த கேள்விகளுக்கு AI ஆசிரியர் key தேவை, அது அமைக்கப்படவில்லை. தயார் பாடங்கள் இயங்கும் - ஒரு பாடத்தில் {start} button-ஐ அழுத்துங்கள்.",
    te: "ఓపెన్ ప్రశ్నలకు AI ట్యూటర్ key కావాలి, అది సెట్ చేయలేదు. సిద్ధమైన పాఠాలు పనిచేస్తాయి - ఒక పాఠంలో {start} button నొక్కండి.",
  },
  finishStepFirst: {
    en: "Let's finish this step first.",
    kn: "ಮೊದಲು ಈ ಹಂತ ಮುಗಿಸೋಣ.",
    hi: "पहले यह step पूरा करते हैं।",
    ta: "முதலில் இந்தப் படியை முடிப்போம்.",
    te: "ముందు ఈ దశ పూర్తి చేద్దాం.",
  },
  notQuite: {
    en: "Not quite.",
    kn: "ಸ್ವಲ್ಪ ತಪ್ಪಾಯಿತು.",
    hi: "पूरी तरह सही नहीं।",
    ta: "சரியாக இல்லை.",
    te: "పూర్తిగా సరి కాదు.",
  },
  answerIs: {
    en: "Here is the answer.",
    kn: "ಉತ್ತರ ಹೀಗಿದೆ.",
    hi: "जवाब यह है।",
    ta: "பதில் இதுதான்.",
    te: "జవాబు ఇది.",
  },
  moveOn: {
    en: "Let's go to the next one.",
    kn: "ಮುಂದಿನದಕ್ಕೆ ಹೋಗೋಣ.",
    hi: "अगले सवाल पर चलते हैं।",
    ta: "அடுத்ததற்குப் போவோம்.",
    te: "తర్వాతి దానికి వెళ్దాం.",
  },
  tryAgainAnswer: {
    en: "Try once more.",
    kn: "ಇನ್ನೊಮ್ಮೆ ಪ್ರಯತ್ನಿಸಿ.",
    hi: "एक बार और कोशिश कीजिए।",
    ta: "இன்னொரு முறை முயலுங்கள்.",
    te: "ఇంకొకసారి ప్రయత్నించండి.",
  },
  allStepsDone: {
    en: "All steps are done.",
    kn: "ಎಲ್ಲಾ ಹಂತಗಳು ಮುಗಿದಿವೆ.",
    hi: "सारे steps पूरे हो गए।",
    ta: "எல்லாப் படிகளும் முடிந்தன.",
    te: "అన్ని దశలు పూర్తయ్యాయి.",
  },
} satisfies Record<string, Localized>;

export type LineKey = keyof typeof LINES;

/** The UI text for `key` in `language` (English when a translation is missing). */
export function t(key: UiKey, language: LanguageCode, vars?: Record<string, string | number>): string {
  return fill(pickLocalized(UI[key], language), vars);
}

/** A line the shell speaks, in `language`. */
export function line(key: LineKey, language: LanguageCode, vars?: Record<string, string | number>): string {
  return fill(pickLocalized(LINES[key], language), vars);
}

/** Replaces {name} placeholders. */
export function fill(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match));
}

/** Example requests for the Home chips: clicking one sends it as if spoken. */
export const EXAMPLE_PROMPTS: Record<LanguageCode, string[]> = {
  kn: ["GST ಬಿಲ್ ಹೇಗೆ ಮಾಡೋದು?", "Excel ನಲ್ಲಿ SUM ಹೇಗೆ ಮಾಡೋದು?", "UPI payment ಹೇಗೆ check ಮಾಡೋದು?", "Interview ನಲ್ಲಿ ನನ್ನ ಬಗ್ಗೆ ಹೇಗೆ ಹೇಳೋದು?"],
  hi: ["GST बिल कैसे बनाते हैं?", "Excel में SUM कैसे करें?", "UPI payment कैसे check करें?", "Interview में अपने बारे में क्या बोलूँ?"],
  en: ["How do I make a GST bill?", "How do I total a column in Excel?", "How do I check a UPI payment?", "How do I answer tell me about yourself?"],
  ta: ["GST பில் எப்படி போடுவது?", "Excel-இல் SUM எப்படி?", "UPI payment எப்படி check செய்வது?"],
  te: ["GST బిల్ ఎలా చేయాలి?", "Excel లో SUM ఎలా?", "UPI payment ఎలా check చేయాలి?"],
};

/** Ask mode: example questions for any topic, sent as if spoken. */
export const ASK_PROMPTS: Record<LanguageCode, string[]> = {
  kn: ["UPI hege kelsa maadutte?", "AI ಅಂದರೆ ಏನು?", "EMI andre enu?"],
  hi: ["UPI कैसे काम करता है?", "AI क्या है?", "EMI क्या होता है?"],
  en: ["How does UPI work?", "What is AI, in simple words?", "Explain EMI with an example"],
  ta: ["UPI எப்படி வேலை செய்கிறது?", "AI என்றால் என்ன?", "EMI என்றால் என்ன?"],
  te: ["UPI ఎలా పనిచేస్తుంది?", "AI అంటే ఏమిటి?", "EMI అంటే ఏమిటి?"],
};
