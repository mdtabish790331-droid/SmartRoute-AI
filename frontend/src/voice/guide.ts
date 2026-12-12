// Turn-by-turn guidance engine: GPS position se tay karta hai ki ab kya bolna hai.
// Ye React se alag, simple class hai, taaki akele test ho sake.

import {
  buildPolyline,
  locateOnPolyline,
  stepStarts,
  type Coordinate,
  type Polyline,
  type RouteStep,
} from "./routeProgress";

export type TollPlazaPoint = { name: string; lat?: number; lon?: number };

export type GuideEvent =
  | { kind: "start"; step: RouteStep | null; distance: number }
  | { kind: "continue"; distance: number }
  | { kind: "maneuver"; step: RouteStep; distance: number; phase: "ahead" | "now" }
  | { kind: "arrive" }
  | { kind: "offRoute" }
  | { kind: "backOnRoute" }
  | { kind: "toll"; name: string; distance: number };

export type NextInfo = { step: RouteStep; distance: number };

// Maneuver se itni doori par bolo (metres). Sabse chhota = "ab" (40 m: 50 km/h par lagbhag 3 second pehle).
export const THRESHOLDS = [1000, 300, 100, 40];
const NOW_THRESHOLD = 40;
const TOLL_THRESHOLDS = [2000, 500];
const OFF_ROUTE_M = 150;
const OFF_ROUTE_READINGS = 3;
const PASSED_TOLERANCE_M = 5;
const PAST_MANEUVER_M = 25; // mod ke itna aage nikalne ke baad hi "seedha chalte raho" bolo
const CONTINUE_MIN_M = 1500;
const NEAR_GAP_M = 60;
const LATE_M = 50; // threshold se itna zyada paas par pehli baar bol rahe hon to "der se" maano
const TOLL_MAX_OFF_ROUTE_M = 300;

const ANNOUNCE_TYPES = new Set([
  "turn",
  "fork",
  "merge",
  "on ramp",
  "off ramp",
  "end of road",
  "roundabout",
  "rotary",
  "roundabout turn",
  "arrive",
]);

// Kaun se maneuver bolne layak hain (baaki chup-chaap nikal jaate hain).
function isAnnounceable(step: RouteStep): boolean {
  if (!step.type) return false;

  if (step.type === "turn") {
    return !!step.modifier && step.modifier !== "straight";
  }

  if (step.type === "continue") {
    return !!step.modifier && step.modifier !== "straight";
  }

  return ANNOUNCE_TYPES.has(step.type);
}

function validStep(value: unknown): value is RouteStep {
  if (typeof value !== "object" || value === null) return false;
  const step = value as Partial<RouteStep>;
  return typeof step.distance_m === "number" && Number.isFinite(step.distance_m);
}

export class VoiceGuide {
  readonly ready: boolean;

  private steps: RouteStep[] = [];
  private poly: Polyline | null = null;
  private starts: number[] = [];
  private plazas: { name: string; along: number }[] = [];

  private lastAlong: number | null = null;
  private started = false;
  private announced = new Set<string>();
  private offCount = 0;
  private offSpoken = false;

  constructor(
    rawSteps: unknown,
    coords: unknown,
    plazas: TollPlazaPoint[] = []
  ) {
    const steps = Array.isArray(rawSteps) ? rawSteps.filter(validStep) : [];
    const poly = buildPolyline(coords);

    this.ready = !!poly && steps.length >= 2 && poly.total > 0;

    if (!poly || !this.ready) return;

    this.steps = steps;
    this.poly = poly;
    this.starts = stepStarts(steps, poly.total);

    for (const plaza of plazas) {
      if (typeof plaza.lat !== "number" || typeof plaza.lon !== "number") continue;

      const located = locateOnPolyline(poly, [plaza.lon, plaza.lat]);

      if (located.offRoute <= TOLL_MAX_OFF_ROUTE_M) {
        this.plazas.push({ name: plaza.name, along: located.along });
      }
    }
  }

  reset() {
    this.lastAlong = null;
    this.started = false;
    this.announced.clear();
    this.offCount = 0;
    this.offSpoken = false;
  }

  private currentIndex(along: number): number {
    let index = 0;

    for (let i = 0; i < this.starts.length; i++) {
      if (this.starts[i] <= along + PASSED_TOLERANCE_M) index = i;
      else break;
    }

    return index;
  }

  private nextTarget(along: number): (NextInfo & { index: number }) | null {
    for (let n = this.currentIndex(along) + 1; n < this.steps.length; n++) {
      if (isAnnounceable(this.steps[n])) {
        return { index: n, step: this.steps[n], distance: this.starts[n] - along };
      }
    }

    return null;
  }

  update(position: Coordinate): GuideEvent[] {
    if (!this.ready || !this.poly) return [];

    const events: GuideEvent[] = [];
    const located = locateOnPolyline(this.poly, position, this.lastAlong);

    // Route se door: maneuver bolna band, sirf ek baar chetavni.
    if (located.offRoute > OFF_ROUTE_M) {
      this.offCount += 1;

      if (this.offCount >= OFF_ROUTE_READINGS && !this.offSpoken) {
        this.offSpoken = true;
        events.push({ kind: "offRoute" });
      }

      return events;
    }

    this.offCount = 0;

    if (this.offSpoken) {
      this.offSpoken = false;
      events.push({ kind: "backOnRoute" });
    }

    const along = located.along;
    this.lastAlong = along;

    const firstUpdate = !this.started;
    const target = this.nextTarget(along);

    if (firstUpdate) {
      this.started = true;
      events.push({
        kind: "start",
        step: target ? target.step : null,
        distance: target ? Math.max(0, target.distance) : 0,
      });
    }

    // Pahunchne ki jaanch alag aur pakki: aakhri step ke NOW_THRESHOLD ke andar aate hi, ek baar.
    // (Tez ya shor-wale GPS mein maneuver wali jaanch se ye kabhi chhoot sakta tha.)
    const lastIndex = this.steps.length - 1;

    if (
      this.steps[lastIndex].type === "arrive" &&
      !this.announced.has("arrived") &&
      along >= this.starts[lastIndex] - NOW_THRESHOLD
    ) {
      this.announced.add("arrived");

      if (!firstUpdate) events.push({ kind: "arrive" });
    }

    if (target) {
      const key = (part: string | number) => `${target.index}:${part}`;
      const distance = target.distance;

      // Pichhla mod nikalne ke baad: lamba seedha raasta ho to ek baar bata do.
      const pastPrevious = along - this.starts[this.currentIndex(along)] >= PAST_MANEUVER_M;

      if (!this.announced.has(key("seen")) && (firstUpdate || pastPrevious)) {
        this.announced.add(key("seen"));

        if (distance >= CONTINUE_MIN_M && !firstUpdate) {
          events.push({ kind: "continue", distance });
        }
      }

      const satisfied = THRESHOLDS.filter(
        (t) => distance <= t && !this.announced.has(key(t))
      );

      if (satisfied.length > 0) {
        satisfied.forEach((t) => this.announced.add(key(t)));

        const smallest = Math.min(...satisfied);

        // Der se (threshold se kaafi andar) bol rahe hon, to bahut paas wale agle thresholds par
        // dobara na bolein. Normal chalte waqt ye nahi lagta, warna "ab" wali awaaz dab jaati.
        if (smallest - distance >= LATE_M) {
          THRESHOLDS.forEach((t) => {
            if (t < distance && distance - t < NEAR_GAP_M) this.announced.add(key(t));
          });
        }

        if (!firstUpdate) {

          if (target.step.type === "arrive" && smallest === NOW_THRESHOLD) {
            // "Pahunch gaye" upar wali pakki jaanch bol chuki hai.
          } else {
            events.push({
              kind: "maneuver",
              step: target.step,
              distance: Math.max(0, distance),
              phase: smallest === NOW_THRESHOLD ? "now" : "ahead",
            });
          }
        }
      }
    }

    // Toll plaza ki chetavni (2 km aur 500 m par, ek-ek baar).
    for (const plaza of this.plazas) {
      const distance = plaza.along - along;
      const key = (part: number) => `toll:${plaza.name}:${plaza.along.toFixed(0)}:${part}`;

      if (distance <= 0) {
        TOLL_THRESHOLDS.forEach((t) => this.announced.add(key(t)));
        continue;
      }

      const satisfied = TOLL_THRESHOLDS.filter(
        (t) => distance <= t && !this.announced.has(key(t))
      );

      if (satisfied.length > 0) {
        satisfied.forEach((t) => this.announced.add(key(t)));
        events.push({ kind: "toll", name: plaza.name, distance });
      }
    }

    return events;
  }

  // "Agla mod kya hai?" ke liye: abhi ka agla maneuver aur uski doori.
  currentNext(): NextInfo | null {
    if (!this.ready || this.lastAlong === null) return null;

    const target = this.nextTarget(this.lastAlong);

    return target
      ? { step: target.step, distance: Math.max(0, target.distance) }
      : null;
  }

  // "Kitna door / kitna time?" ke liye.
  remaining(): { meters: number; seconds: number } | null {
    if (!this.ready || !this.poly || this.lastAlong === null) return null;

    const along = this.lastAlong;
    const meters = Math.max(0, this.poly.total - along);
    const current = this.currentIndex(along);

    let seconds = 0;

    for (let i = current; i < this.steps.length; i++) {
      const step = this.steps[i];

      if (i === current) {
        const end = this.starts[i + 1] ?? this.poly.total;
        const length = Math.max(1, end - this.starts[i]);
        const fraction = Math.max(0, Math.min(1, (end - along) / length));
        seconds += step.duration_s * fraction;
      } else {
        seconds += step.duration_s;
      }
    }

    return { meters, seconds };
  }

  // "Toll kab aayega?" ke liye: sabse paas ka toll plaza jo abhi aage hai.
  nextToll(): { name: string; distance: number } | null {
    if (!this.ready || this.lastAlong === null) return null;

    const ahead = this.plazas
      .map((plaza) => ({ name: plaza.name, distance: plaza.along - this.lastAlong! }))
      .filter((plaza) => plaza.distance > 0)
      .sort((a, b) => a.distance - b.distance);

    return ahead[0] ?? null;
  }

  hasTollData(): boolean {
    return this.plazas.length > 0;
  }
}