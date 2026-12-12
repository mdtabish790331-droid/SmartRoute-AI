// Voice navigation ka dimaag. React se alag hai, taaki fake awaaz/mic ke saath test ho sake.

import { VoiceGuide, type GuideEvent, type TollPlazaPoint } from "./guide";
import { parseCommand, type Intent } from "./intents";
import { describeEvent, says, type Lang } from "./phrases";
import type { Coordinate } from "./routeProgress";
import type { ListenPort, SpeechPort } from "./speech";

export type VoiceState = {
  enabled: boolean; // awaaz guidance chalu hai?
  lang: Lang;
  caption: string; // aakhri baat jo boli gayi (text mein)
  notice: string; // koi chetavni/error
  listening: boolean;
  speechSupported: boolean;
  listenSupported: boolean;
  hasVoice: boolean | null; // chuni hui bhasha ki awaaz installed hai? null = pata nahi
  hasGuidance: boolean; // route ke steps mile?
  navigating: boolean; // GPS location aa rahi hai?
};

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type Question = "next" | "remaining" | "toll" | "repeat";

const LANG_KEY = "smartroute.voiceLang";

// Interrupt wale events pehle ki baat kaat dete hain (purani, ab kaam ki nahi).
const INTERRUPTING: GuideEvent["kind"][] = ["maneuver", "arrive", "offRoute", "backOnRoute"];

export function listenErrorText(code: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Mic ki permission nahi mili. Browser ke address bar mein mic allow karo.";
    case "no-speech":
      return "Kuch sunai nahi diya. Dobara bolo.";
    case "audio-capture":
      return "Mic nahi mila. Mic connect hai ya nahi dekho.";
    case "network":
      return "Awaaz samajhne ke liye internet chahiye (Chrome aawaz Google ke server par bhejta hai).";
    case "language-not-supported":
      return "Is bhasha ke liye awaaz pehchaan available nahi.";
    case "aborted":
      return "";
    default:
      return `Mic mein dikkat aayi (${code}).`;
  }
}

export class VoiceController {
  private state: VoiceState;
  private listeners = new Set<() => void>();
  private engine: VoiceGuide | null = null;
  private lastPosition: Coordinate | null = null;
  private routeSignature = "";
  private speech: SpeechPort;
  private listen: ListenPort;
  private store: KeyValueStore | null;

  constructor(
    speech: SpeechPort,
    listen: ListenPort,
    store: KeyValueStore | null = null
  ) {
    this.speech = speech;
    this.listen = listen;
    this.store = store;

    const lang = this.loadLang();

    this.state = {
      enabled: false,
      lang,
      caption: "",
      notice: "",
      listening: false,
      speechSupported: speech.supported,
      listenSupported: listen.supported,
      hasVoice: speech.supported ? speech.hasVoice(lang) : null,
      hasGuidance: false,
      navigating: false,
    };
  }

  // Component lagte hi chalao, hatte hi cleanup chalao. Cleanup awaaz aur mic band kar deta hai.
  // (Voices browser mein der se load hoti hain, isliye unka badlav yahin sunte hain.)
  attach = () => {
    const unsubscribe = this.speech.subscribeVoices(() =>
      this.set({ hasVoice: this.speech.hasVoice(this.state.lang) })
    );

    return () => {
      unsubscribe();
      this.speech.cancel();
      this.listen.stop();
      this.set({ listening: false });
    };
  };

  // ---------- React (useSyncExternalStore) ke liye ----------
  subscribe = (callback: () => void) => {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  };

  getSnapshot = () => this.state;

  private set(partial: Partial<VoiceState>) {
    const changed = (Object.keys(partial) as (keyof VoiceState)[]).some(
      (key) => this.state[key] !== partial[key]
    );

    if (!changed) return;

    this.state = { ...this.state, ...partial };
    this.listeners.forEach((callback) => callback());
  }

  private loadLang(): Lang {
    try {
      const saved = this.store?.getItem(LANG_KEY);
      if (saved === "hi" || saved === "en") return saved;
    } catch {
      // storage band hai: default chalega
    }
    return "hi";
  }

  // ---------- route aur position ----------
  // Route ki pehchan uski content se (object se nahi): same route naye array mein aaye to kuch reset nahi hota.
  private static signatureOf(steps: unknown, coords: unknown, plazas: unknown): string {
    const stepList = Array.isArray(steps) ? steps : [];
    const points = Array.isArray(coords) ? coords : [];
    const first = Array.isArray(points[0]) ? points[0].join(",") : "";
    const last = Array.isArray(points[points.length - 1]) ? points[points.length - 1].join(",") : "";
    const total = stepList.reduce(
      (sum: number, step: { distance_m?: unknown }) =>
        sum + (typeof step?.distance_m === "number" ? step.distance_m : 0),
      0
    );
    const names = Array.isArray(plazas)
      ? plazas.map((plaza: { name?: unknown }) => String(plaza?.name)).join(",")
      : "";

    return [stepList.length, points.length, first, last, Math.round(total), names].join("|");
  }

  setRoute(steps: unknown, coords: unknown, plazas: TollPlazaPoint[] | undefined) {
    const signature = VoiceController.signatureOf(steps, coords, plazas);

    if (signature === this.routeSignature) return;

    this.routeSignature = signature;

    const hadRoute = this.engine !== null;
    const engine = new VoiceGuide(steps, coords, plazas ?? []);

    this.engine = engine.ready ? engine : null;
    this.set({ hasGuidance: this.engine !== null });

    // Navigation ke dauran route badla (reroute ya doosra route chuna): bata do aur dobara shuru karo.
    if (hadRoute && this.engine && this.lastPosition) {
      this.announce([{ text: says.routeChanged(this.state.lang), interrupt: true }]);
      this.processPosition();
    }
  }

  onPosition(position: Coordinate | null) {
    this.lastPosition = position;

    if (!position) {
      this.engine?.reset();
      this.speech.cancel();
      this.set({ navigating: false });
      return;
    }

    this.set({ navigating: true });
    this.processPosition();
  }

  private processPosition() {
    if (!this.engine || !this.lastPosition) return;

    const events = this.engine.update(this.lastPosition);

    this.announce(
      events
        .map((event) => ({
          text: describeEvent(event, this.state.lang),
          interrupt: INTERRUPTING.includes(event.kind),
        }))
        .filter((item): item is { text: string; interrupt: boolean } => item.text !== null)
    );
  }

  // Apne aap hone wali guidance: caption hamesha, awaaz sirf jab guidance chalu ho.
  private announce(items: { text: string; interrupt: boolean }[]) {
    items.forEach((item, index) => {
      this.set({ caption: item.text });

      if (this.state.enabled && !this.state.listening) {
        this.speech.speak(item.text, this.state.lang, index === 0 && item.interrupt);
      }
    });
  }

  // Jawab: user ne khud poochha, isliye awaaz chalu na ho tab bhi bolta hai.
  private respond(text: string, caption: string = text) {
    this.set({ caption });
    this.speech.speak(text, this.state.lang, true);
  }

  // ---------- controls ----------
  setEnabled(enabled: boolean) {
    if (enabled === this.state.enabled) return;

    this.set({ enabled, notice: "" });

    if (enabled) {
      // Button dabane (user gesture) par hi pehli awaaz, taaki browser block na kare.
      this.respond(says.voiceOn(this.state.lang));
    } else {
      this.speech.cancel();
      this.set({ caption: says.voiceOff(this.state.lang) });
    }
  }

  setLang(lang: Lang) {
    if (lang === this.state.lang && this.state.notice === "") return;

    try {
      this.store?.setItem(LANG_KEY, lang);
    } catch {
      // yaad na rakh paye to chalega
    }

    this.speech.cancel();

    this.set({
      lang,
      hasVoice: this.speech.supported ? this.speech.hasVoice(lang) : null,
      notice: "",
    });

    this.respond(says.langChanged(lang));
  }

  // ---------- sawaal ----------
  ask(question: Question) {
    const lang = this.state.lang;

    if (!this.engine || !this.lastPosition) {
      this.respond(says.notNavigating(lang));
      return;
    }

    switch (question) {
      case "next":
      case "repeat": {
        const next = this.engine.currentNext();
        const text = next
          ? describeEvent({ kind: "maneuver", step: next.step, distance: next.distance, phase: "ahead" }, lang)
          : null;
        this.respond(text ?? says.noMoreTurns(lang));
        return;
      }

      case "remaining": {
        const remaining = this.engine.remaining();
        this.respond(
          remaining ? says.remaining(lang, remaining.meters, remaining.seconds) : says.notNavigating(lang)
        );
        return;
      }

      case "toll": {
        const toll = this.engine.nextToll();
        this.respond(toll ? says.tollAhead(lang, toll.name, toll.distance) : says.noToll(lang));
        return;
      }
    }
  }

  private execute(intent: Intent) {
    switch (intent.kind) {
      case "repeat":
      case "next":
      case "remaining":
      case "toll":
        this.ask(intent.kind);
        return;

      case "flyover":
        this.respond(says.flyover(this.state.lang));
        return;

      case "lang":
        this.setLang(intent.lang);
        return;

      case "unmute":
        this.setEnabled(true);
        return;

      case "mute":
        // Pehle "awaaz band" bolo, phir band karo (cancel nahi, taaki wo bol sake).
        this.respond(says.voiceOff(this.state.lang));
        this.set({ enabled: false });
        return;
    }
  }

  handleTranscript(alternatives: string[]) {
    for (const text of alternatives) {
      const intent = parseCommand(text);

      if (intent) {
        this.set({ caption: `🎤 "${text}"`, notice: "" });
        this.execute(intent);
        return;
      }
    }

    // Samajh nahi aaya: kya sunai diya wo bhi dikhao, taaki galti pakadna aasan ho.
    const answer = says.unknown(this.state.lang);
    this.respond(answer, alternatives[0] ? `🎤 "${alternatives[0]}" - ${answer}` : answer);
  }

  // ---------- mic ----------
  startListening() {
    if (!this.listen.supported) {
      this.set({
        notice: "Is browser mein awaaz se command support nahi. Chrome ya Edge use karo, ya neeche ke buttons dabao.",
      });
      return;
    }

    if (this.state.listening) return;

    this.speech.cancel(); // bolte waqt mic apni hi awaaz na sun le
    this.set({ listening: true, notice: "" });

    this.listen.start(this.state.lang, {
      onResult: (alternatives) => {
        this.set({ listening: false }); // jawab bolne se pehle, warna awaaz dab jaati
        this.handleTranscript(alternatives);
      },
      onError: (code) => this.set({ listening: false, notice: listenErrorText(code) }),
      onEnd: () => this.set({ listening: false }),
    });
  }

  stopListening() {
    this.listen.stop();
    this.set({ listening: false });
  }
}