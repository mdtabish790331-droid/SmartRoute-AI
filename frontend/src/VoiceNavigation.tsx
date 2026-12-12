import { useEffect, useState, useSyncExternalStore } from "react";
import { VoiceController, type KeyValueStore, type Question } from "./voice/controller";
import type { TollPlazaPoint } from "./voice/guide";
import type { Lang } from "./voice/phrases";
import type { Coordinate, RouteStep } from "./voice/routeProgress";
import { createBrowserListen, createBrowserSpeech } from "./voice/speech";

type VoiceNavigationProps = {
  steps?: RouteStep[];
  geometry: {
    coordinates: Coordinate[];
  };
  tollPlazas?: TollPlazaPoint[];
  userLocation: Coordinate | null;
};

function safeStorage(): KeyValueStore | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const QUICK_QUESTIONS: { question: Question; label: string }[] = [
  { question: "next", label: "➡️ Agla mod" },
  { question: "remaining", label: "📏 Kitna door" },
  { question: "toll", label: "🛣️ Toll?" },
  { question: "repeat", label: "🔁 Dobara" },
];

export default function VoiceNavigation({
  steps,
  geometry,
  tollPlazas,
  userLocation,
}: VoiceNavigationProps) {
  const [controller] = useState(
    () => new VoiceController(createBrowserSpeech(), createBrowserListen(), safeStorage())
  );

  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);

  // Route badle to engine naya bane; position badle to guidance chale.
  useEffect(() => {
    controller.setRoute(steps, geometry.coordinates, tollPlazas);
  }, [controller, steps, geometry, tollPlazas]);

  useEffect(() => {
    controller.onPosition(userLocation);
  }, [controller, userLocation]);

  useEffect(() => controller.attach(), [controller]);

  const languages: { lang: Lang; label: string }[] = [
    { lang: "hi", label: "हिंदी" },
    { lang: "en", label: "English" },
  ];

  return (
    <section className="voice-nav">
      <div className="voice-header">
        <h3>🔊 Voice navigation</h3>
        <span className={`nav-badge ${state.enabled ? "good" : "neutral"}`}>
          {state.enabled ? "Voice ON" : "Voice OFF"}
        </span>
      </div>

      <div className="voice-controls">
        <button
          type="button"
          className={state.enabled ? "active" : ""}
          onClick={() => controller.setEnabled(!state.enabled)}
          disabled={!state.speechSupported}
        >
          {state.enabled ? "🔇 Voice band karo" : "🔊 Voice chalu karo"}
        </button>

        <div className="voice-lang" role="group" aria-label="Voice language">
          {languages.map((item) => (
            <button
              key={item.lang}
              type="button"
              className={state.lang === item.lang ? "active" : ""}
              aria-pressed={state.lang === item.lang}
              onClick={() => controller.setLang(item.lang)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className={state.listening ? "active" : ""}
          onClick={() =>
            state.listening ? controller.stopListening() : controller.startListening()
          }
          disabled={!state.listenSupported}
        >
          {state.listening ? "⏹ Sun raha hoon..." : "🎤 Bolo"}
        </button>
      </div>

      <div className="voice-quick" role="group" aria-label="Quick questions">
        {QUICK_QUESTIONS.map((item) => (
          <button
            key={item.question}
            type="button"
            onClick={() => controller.ask(item.question)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {state.caption && (
        <p className="voice-caption" role="status" aria-live="polite">
          {state.caption}
        </p>
      )}

      {state.notice && (
        <p className="voice-notice" role="alert">
          {state.notice}
        </p>
      )}

      {!state.speechSupported && (
        <p className="voice-notice">
          Is browser mein awaaz bolne ki suvidha nahi hai. Sirf text dikhega.
        </p>
      )}

      {state.speechSupported && state.hasVoice === false && (
        <p className="voice-notice">
          {state.lang === "hi"
            ? "Is device par Hindi awaaz install nahi mili, isliye awaaz na aaye ya ajeeb aaye to device ki speech/voice settings mein Hindi voice add karo, ya English chuno."
            : "Is device par English awaaz nahi mili. Device ki speech/voice settings mein voice add karo."}
        </p>
      )}

      {!state.listenSupported && (
        <p className="voice-note">
          Awaaz se command (🎤) sirf Chrome, Edge ya Safari mein chalta hai. Neeche ke buttons har browser mein chalte hain.
        </p>
      )}

      {!state.hasGuidance && (
        <p className="voice-notice">
          Is route ke turn-by-turn steps nahi mile, isliye mod ki awaaz nahi aayegi. Backend ka naya
          main.py chalao.
        </p>
      )}

      {state.hasGuidance && !state.navigating && (
        <p className="voice-note">
          Upar &quot;Start GPS Navigation&quot; dabao, tab chalte waqt mod ki awaaz aayegi.
        </p>
      )}

      <p className="voice-note">
        Bol ke pooch sakte ho: &quot;agla mod&quot;, &quot;kitna door&quot;, &quot;toll&quot;, &quot;dobara bolo&quot;,
        &quot;English&quot; / &quot;हिंदी&quot;, &quot;chup&quot;. 🎤 dabane par Chrome aapki awaaz Google ke server par bhejta hai
        (internet chahiye).
      </p>
    </section>
  );
}