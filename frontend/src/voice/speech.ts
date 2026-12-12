// Browser ki awaaz: bolna (SpeechSynthesis) aur sunna (SpeechRecognition).
// Dono ko "port" ke roop mein rakha hai, taaki baaki code browser ke bina test ho sake.

import { LANG_TAGS, type Lang } from "./phrases";

export interface SpeechPort {
  supported: boolean;
  speak(text: string, lang: Lang, interrupt: boolean): void;
  cancel(): void;
  // true/false: is bhasha ki awaaz installed hai ya nahi. null: abhi pata nahi (voices load ho rahi hain).
  hasVoice(lang: Lang): boolean | null;
  subscribeVoices(callback: () => void): () => void;
}

export type ListenHandlers = {
  onResult: (alternatives: string[]) => void;
  onError: (code: string) => void;
  onEnd: () => void;
};

export interface ListenPort {
  supported: boolean;
  start(lang: Lang, handlers: ListenHandlers): void;
  stop(): void;
}

const VOICE_PREFERENCE: Record<Lang, string[]> = {
  hi: ["hi-in", "hi"],
  en: ["en-in", "en-gb", "en-us", "en"],
};

function normalizeTag(tag: string): string {
  return tag.toLowerCase().replace("_", "-");
}

// Pasandeeda tag ke hisaab se sabse achhi awaaz chuno.
export function pickVoice<T extends { lang: string }>(lang: Lang, voices: T[]): T | null {
  for (const wanted of VOICE_PREFERENCE[lang]) {
    const exact = voices.find((voice) => normalizeTag(voice.lang) === wanted);
    if (exact) return exact;
  }

  const prefix = lang === "hi" ? "hi" : "en";
  return voices.find((voice) => normalizeTag(voice.lang).startsWith(prefix)) ?? null;
}

export function createBrowserSpeech(): SpeechPort {
  const available =
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined";

  if (!available) {
    return {
      supported: false,
      speak: () => {},
      cancel: () => {},
      hasVoice: () => null,
      subscribeVoices: () => () => {},
    };
  }

  const synth = window.speechSynthesis;

  return {
    supported: true,

    speak(text, lang, interrupt) {
      // Sirf tab cancel karo jab kuch chal raha ho (cancel ke turant baad speak kuch browsers mein chhoot jaata hai).
      if (interrupt && (synth.speaking || synth.pending)) synth.cancel();

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = LANG_TAGS[lang];

      const voice = pickVoice(lang, synth.getVoices());
      if (voice) utterance.voice = voice;

      synth.speak(utterance);
    },

    cancel() {
      synth.cancel();
    },

    hasVoice(lang) {
      const voices = synth.getVoices();
      if (voices.length === 0) return null;
      return pickVoice(lang, voices) !== null;
    },

    subscribeVoices(callback) {
      synth.addEventListener("voiceschanged", callback);
      return () => synth.removeEventListener("voiceschanged", callback);
    },
  };
}

// ---------- sunna (microphone) ----------
type RecognitionResultLike = { transcript: string };
type RecognitionEventLike = {
  results: ArrayLike<ArrayLike<RecognitionResultLike>>;
};
type RecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: RecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};
type RecognitionConstructor = new () => RecognitionLike;

function findRecognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === "undefined") return null;

  const scope = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };

  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

export function createBrowserListen(): ListenPort {
  const Recognition = findRecognitionConstructor();

  if (!Recognition) {
    return { supported: false, start: () => {}, stop: () => {} };
  }

  let active: RecognitionLike | null = null;

  return {
    supported: true,

    start(lang, handlers) {
      active?.abort();

      const recognition = new Recognition();
      recognition.lang = LANG_TAGS[lang];
      recognition.continuous = false; // sirf ek command, phir band (hamesha-sunna nahi)
      recognition.interimResults = false;
      recognition.maxAlternatives = 3;

      recognition.onresult = (event) => {
        const first = event.results[0];
        const alternatives: string[] = [];

        for (let i = 0; first && i < first.length; i++) {
          const transcript = first[i]?.transcript;
          if (typeof transcript === "string" && transcript.trim()) alternatives.push(transcript);
        }

        handlers.onResult(alternatives);
      };

      recognition.onerror = (event) => handlers.onError(event.error ?? "unknown");

      recognition.onend = () => {
        if (active === recognition) active = null;
        handlers.onEnd();
      };

      active = recognition;

      try {
        recognition.start();
      } catch {
        active = null;
        handlers.onError("start-failed");
        handlers.onEnd();
      }
    },

    stop() {
      active?.stop();
    },
  };
}