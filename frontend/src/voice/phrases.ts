// Hindi aur English mein bolne wale vakya. Hindi Devanagari mein hai, taaki Hindi voice sahi bole.

import type { GuideEvent } from "./guide";
import type { RouteStep } from "./routeProgress";

export type Lang = "hi" | "en";

export const LANG_TAGS: Record<Lang, string> = { hi: "hi-IN", en: "en-IN" };

// ---------- doori aur samay ----------
export function formatDistance(lang: Lang, metres: number): string {
  const m = Math.max(0, metres);

  // 975 m ya usse zyada ko round karne par 1000 banta hai, isliye wo bhi km mein ("1 किलोमीटर").
  if (m >= 975) {
    const km = m / 1000;
    const text = km < 10 ? String(Math.round(km * 10) / 10) : String(Math.round(km));
    return lang === "hi" ? `${text} किलोमीटर` : `${text} ${text === "1" ? "kilometre" : "kilometres"}`;
  }

  // Paas ki doori 10 ke gunak mein, door ki doori 50 ke gunak mein: "10 meter pe right"
  const rounded = m < 100 ? Math.max(10, Math.round(m / 10) * 10) : Math.round(m / 50) * 50;

  return lang === "hi" ? `${rounded} मीटर` : `${rounded} metres`;
}

export function formatDuration(lang: Lang, seconds: number): string {
  const totalMinutes = Math.round(Math.max(0, seconds) / 60);

  if (totalMinutes < 1) return lang === "hi" ? "1 मिनट से कम" : "less than a minute";

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (lang === "hi") {
    if (hours === 0) return `${minutes} मिनट`;
    return minutes === 0 ? `${hours} घंटे` : `${hours} घंटे ${minutes} मिनट`;
  }

  const h = `${hours} ${hours === 1 ? "hour" : "hours"}`;
  const mm = `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;

  if (hours === 0) return mm;
  return minutes === 0 ? h : `${h} ${mm}`;
}

// ---------- disha ----------
const DIRECTION: Record<Lang, Record<string, string>> = {
  hi: {
    left: "बाएं",
    right: "दाएं",
    "slight left": "हल्का बाएं",
    "slight right": "हल्का दाएं",
    "sharp left": "तेज़ बाएं",
    "sharp right": "तेज़ दाएं",
    straight: "सीधे",
    uturn: "यू-टर्न",
  },
  en: {
    left: "left",
    right: "right",
    "slight left": "slightly left",
    "slight right": "slightly right",
    "sharp left": "sharp left",
    "sharp right": "sharp right",
    straight: "straight",
    uturn: "U-turn",
  },
};

function direction(lang: Lang, modifier: string | null): string {
  return (modifier && DIRECTION[lang][modifier]) || DIRECTION[lang].straight;
}

function ordinal(n: number): string {
  const rest = n % 100;
  if (rest >= 11 && rest <= 13) return `${n}th`;
  return `${n}${{ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th"}`;
}

// ---------- ek maneuver ka vakya ----------
function maneuverText(
  lang: Lang,
  step: RouteStep,
  distance: number,
  phase: "ahead" | "now"
): string | null {
  const type = step.type;
  const modifier = step.modifier;
  const name = step.name;
  const dir = direction(lang, modifier);
  const isUturn = modifier === "uturn";

  if (!type) return null;

  if (lang === "hi") {
    const lead = phase === "now" ? "अब" : `${formatDistance("hi", distance)} बाद`;
    const road = name ? ` और ${name} पर जाएं` : "";

    switch (type) {
      case "turn":
        return isUturn ? `${lead} यू-टर्न लें` : `${lead} ${dir} मुड़ें${road}`;
      case "continue":
        return isUturn ? `${lead} यू-टर्न लें` : `${lead} ${dir} चलें`;
      case "fork":
        return `${lead} रास्ता बंटेगा, ${dir} रहें`;
      case "merge":
        return `${lead} सड़क में मर्ज करें`;
      case "on ramp":
        return `${lead} ${dir} रैंप लें`;
      case "off ramp":
        return `${lead} ${dir} निकास (एग्ज़िट) लें`;
      case "end of road":
        return `${lead} सड़क ख़त्म होगी, ${dir} मुड़ें${road}`;
      case "roundabout":
      case "rotary":
      case "roundabout turn":
        return step.exit
          ? `${lead} राउंडअबाउट पर ${step.exit} नंबर का निकास लें`
          : `${lead} राउंडअबाउट से बाहर निकलें`;
      case "arrive": {
        if (phase === "now") return "आप अपनी मंज़िल पर पहुँच गए हैं";
        const side = modifier === "left" ? "बाईं ओर" : modifier === "right" ? "दाईं ओर" : "सामने";
        return `${lead} आपकी मंज़िल ${side} होगी`;
      }
      default:
        return null;
    }
  }

  const lead = phase === "now" ? "Now," : `In ${formatDistance("en", distance)},`;
  const road = name ? ` onto ${name}` : "";

  switch (type) {
    case "turn":
      return isUturn ? `${lead} make a U-turn` : `${lead} turn ${dir}${road}`;
    case "continue":
      return isUturn ? `${lead} make a U-turn` : `${lead} bear ${dir}`;
    case "fork":
      return `${lead} keep ${dir} at the fork`;
    case "merge":
      return `${lead} merge onto the road`;
    case "on ramp":
      return modifier && modifier !== "straight"
        ? `${lead} take the ramp on the ${dir}`
        : `${lead} take the ramp`;
    case "off ramp":
      return modifier && modifier !== "straight"
        ? `${lead} take the exit on the ${dir}`
        : `${lead} take the exit`;
    case "end of road":
      return `${lead} at the end of the road, turn ${dir}${road}`;
    case "roundabout":
    case "rotary":
    case "roundabout turn":
      return step.exit
        ? `${lead} at the roundabout, take the ${ordinal(step.exit)} exit`
        : `${lead} take the roundabout exit`;
    case "arrive": {
      if (phase === "now") return "You have arrived at your destination";
      const side =
        modifier === "left" ? "on the left" : modifier === "right" ? "on the right" : "straight ahead";
      return `${lead} your destination will be ${side}`;
    }
    default:
      return null;
  }
}

// ---------- GuideEvent -> bolne wala text ----------
export function describeEvent(event: GuideEvent, lang: Lang): string | null {
  switch (event.kind) {
    case "start": {
      const intro = lang === "hi" ? "नेविगेशन शुरू हो गया है।" : "Navigation started.";
      const next = event.step ? maneuverText(lang, event.step, event.distance, "ahead") : null;
      return next ? `${intro} ${next}` : intro;
    }
    case "continue":
      return lang === "hi"
        ? `अगले ${formatDistance("hi", event.distance)} तक सीधे चलते रहें`
        : `Continue straight for ${formatDistance("en", event.distance)}`;
    case "maneuver":
      return maneuverText(lang, event.step, event.distance, event.phase);
    case "arrive":
      return lang === "hi" ? "आप अपनी मंज़िल पर पहुँच गए हैं" : "You have arrived at your destination";
    case "offRoute":
      return lang === "hi" ? "आप रास्ते से हट गए हैं" : "You are off the route";
    case "backOnRoute":
      return lang === "hi" ? "आप फिर से रास्ते पर हैं" : "You are back on the route";
    case "toll":
      return lang === "hi"
        ? `आगे ${formatDistance("hi", event.distance)} पर ${event.name} टोल प्लाज़ा है`
        : `Toll plaza ahead: ${event.name}, in ${formatDistance("en", event.distance)}`;
    default:
      return null;
  }
}

// ---------- sawaalon ke jawab ----------
export const says = {
  voiceOn: (lang: Lang) => (lang === "hi" ? "आवाज़ गाइडेंस चालू" : "Voice guidance on"),
  voiceOff: (lang: Lang) => (lang === "hi" ? "आवाज़ बंद" : "Voice guidance off"),
  langChanged: (lang: Lang) =>
    lang === "hi" ? "अब मैं हिंदी में बताऊँगा" : "I will now guide you in English",
  routeChanged: (lang: Lang) => (lang === "hi" ? "रास्ता बदल गया है" : "The route has changed"),
  notNavigating: (lang: Lang) =>
    lang === "hi" ? "पहले GPS नेविगेशन शुरू करें" : "Please start GPS navigation first",
  noMoreTurns: (lang: Lang) =>
    lang === "hi" ? "आगे कोई मोड़ नहीं है, सीधे चलते रहें" : "No more turns ahead, keep going straight",
  unknown: (lang: Lang) =>
    lang === "hi"
      ? "समझ नहीं आया। आप कह सकते हैं: अगला मोड़, कितना दूर, टोल, या दोबारा बोलो"
      : "Sorry, I did not understand. You can say: next turn, how far, toll, or repeat",
  flyover: (lang: Lang) =>
    lang === "hi"
      ? "फ्लाईओवर या अंडरपास की जानकारी अभी मेरे पास नहीं है। मैं अगला मोड़, दूरी, समय और टोल बता सकता हूँ"
      : "I do not have flyover or underpass information yet. I can tell you the next turn, distance, time and toll",
  remaining: (lang: Lang, metres: number, seconds: number) =>
    lang === "hi"
      ? `मंज़िल तक लगभग ${formatDistance("hi", metres)} बाकी है, और करीब ${formatDuration("hi", seconds)} लगेंगे`
      : `About ${formatDistance("en", metres)} to go, roughly ${formatDuration("en", seconds)}`,
  tollAhead: (lang: Lang, name: string, metres: number) =>
    lang === "hi"
      ? `सबसे पास का टोल प्लाज़ा ${name} है, ${formatDistance("hi", metres)} आगे`
      : `The next toll plaza is ${name}, ${formatDistance("en", metres)} ahead`,
  noToll: (lang: Lang) =>
    lang === "hi"
      ? "इस रास्ते पर आगे कोई टोल प्लाज़ा नहीं मिला। मेरी सूची 2020 की है, इसलिए पक्का नहीं है"
      : "I found no toll plaza ahead on this route. My list is from 2020, so I cannot be sure",
};