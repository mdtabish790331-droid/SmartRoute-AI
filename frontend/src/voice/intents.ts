// Awaaz se bole gaye commands ko samajhna. Hindi (Devanagari), English aur Hinglish teeno chalte hain.

export type Intent =
  | { kind: "repeat" }
  | { kind: "next" }
  | { kind: "remaining" }
  | { kind: "toll" }
  | { kind: "flyover" }
  | { kind: "mute" }
  | { kind: "unmute" }
  | { kind: "lang"; lang: "hi" | "en" };

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,!?।"'’“”]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// English shabd poore shabd ki tarah match hote hain ("mute" "unmute" mein nahi milta, "eta" "metal" mein nahi).
// Devanagari ke liye seedha substring match.
const isAscii = (word: string) => [...word].every((char) => char.charCodeAt(0) < 128);

const has = (text: string, words: string[]) =>
  words.some((word) =>
    isAscii(word)
      ? new RegExp(`(^| )${escapeRegExp(word)}( |$)`).test(text)
      : text.includes(word)
  );

const LANG_HI = ["hindi", "हिंदी", "हिन्दी"];
const LANG_EN = ["english", "अंग्रेजी", "अंग्रेज़ी", "इंग्लिश", "इंगलिश"];
const FLYOVER = ["flyover", "fly over", "overbridge", "over bridge", "underpass", "under pass", "bridge", "फ्लाईओवर", "फ्लाइओवर", "फ्लाई ओवर", "ओवरब्रिज", "अंडरपास", "पुल"];
const TOLL = ["toll", "टोल"];
const REMAINING = [
  "how far", "how long", "eta", "remaining", "how much time", "how much longer",
  "kitna door", "kitni door", "kitna time", "kitna samay", "kitna dur", "kab pahunch",
  "कितना दूर", "कितनी दूर", "कितना समय", "कितना वक्त", "कितना वक़्त", "कब पहुंच", "कब पहुँच", "कितनी देर", "पहुंचने में", "पहुँचने में",
];
const REPEAT = [
  "repeat", "say again", "again", "once more", "dobara", "dubara", "phir se", "fir se",
  "दोबारा", "दुबारा", "फिर से", "फिर बोलो", "फिर बताओ", "दोहराओ", "दोहराइए",
];
const NEXT = [
  "next", "what next", "what's next", "whats next", "next turn", "agla", "aage kya", "aage kahan",
  "अगला", "आगे क्या", "आगे कहां", "आगे कहाँ", "कहां मुड़ना", "कहाँ मुड़ना", "कहां जाना", "कहाँ जाना",
];
const UNMUTE = ["unmute", "start talking", "speak", "bolo", "bol do", "बोलो", "बोल दो", "आवाज़ चालू", "आवाज चालू", "आवाज़ शुरू", "आवाज शुरू", "voice on"];
const MUTE = ["mute", "quiet", "silence", "stop talking", "be quiet", "chup", "चुप", "आवाज़ बंद", "आवाज बंद", "बंद करो", "voice off"];

// Pehle jo zyada khaas hai wo check hota hai (jaise "hindi mein bolo" mein "bolo" bhi hai).
export function parseCommand(rawText: string): Intent | null {
  const text = normalize(rawText);

  if (!text) return null;

  if (has(text, LANG_HI)) return { kind: "lang", lang: "hi" };
  if (has(text, LANG_EN)) return { kind: "lang", lang: "en" };
  if (has(text, FLYOVER)) return { kind: "flyover" };
  if (has(text, TOLL)) return { kind: "toll" };
  if (has(text, REMAINING)) return { kind: "remaining" };
  if (has(text, REPEAT)) return { kind: "repeat" };
  if (has(text, NEXT)) return { kind: "next" };
  if (has(text, MUTE)) return { kind: "mute" };
  if (has(text, UNMUTE)) return { kind: "unmute" };

  return null;
}