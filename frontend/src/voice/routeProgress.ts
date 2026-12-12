// Route ke upar user kahan hai (kitni doori tak aage badh chuka), ye nikalne ke helpers.
// Coordinates hamesha [longitude, latitude] hote hain.

export type Coordinate = [number, number];

// Backend (extract_steps) se aane wala ek turn-by-turn step.
export type RouteStep = {
  type: string | null;
  modifier: string | null;
  name: string | null;
  distance_m: number;
  duration_s: number;
  lng: number | null;
  lat: number | null;
  exit: number | null;
  classes: string[];
};

export type Polyline = {
  coords: Coordinate[];
  cumulative: number[]; // har point tak route ki lambai (metres)
  total: number;
};

export type Located = {
  along: number; // route par aage badhi hui doori (metres)
  offRoute: number; // route ki line se doori (metres)
};

const EARTH_RADIUS_M = 6371000;
const METRES_PER_DEG_LAT = (Math.PI * EARTH_RADIUS_M) / 180;

// Pichhli jagah ke aas-paas hi dhundho (route khud ko cross kare to galat jagah na pakde).
const WINDOW_BEHIND_M = 300;
const WINDOW_AHEAD_M = 3000;
// Itna door nikal gaye to poore route mein dobara dhundho.
const GLOBAL_RESEARCH_M = 250;

export function distanceMetres(a: Coordinate, b: Coordinate): number {
  const toRad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toRad;
  const dLng = (b[0] - a[0]) * toRad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[1] * toRad) * Math.cos(b[1] * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function buildPolyline(coords: unknown): Polyline | null {
  if (!Array.isArray(coords) || coords.length < 2) return null;

  const clean: Coordinate[] = [];

  for (const point of coords) {
    if (
      !Array.isArray(point) ||
      !Number.isFinite(point[0]) ||
      !Number.isFinite(point[1])
    ) {
      return null;
    }
    clean.push([point[0], point[1]]);
  }

  const cumulative = [0];

  for (let i = 1; i < clean.length; i++) {
    cumulative.push(cumulative[i - 1] + distanceMetres(clean[i - 1], clean[i]));
  }

  return { coords: clean, cumulative, total: cumulative[cumulative.length - 1] };
}

function scan(
  poly: Polyline,
  position: Coordinate,
  isCandidate: (index: number) => boolean
): Located | null {
  const [lng, lat] = position;
  const cosLat = Math.cos((lat * Math.PI) / 180);

  let bestDistance = Infinity;
  let bestAlong = 0;

  for (let i = 0; i < poly.coords.length - 1; i++) {
    if (!isCandidate(i)) continue;

    const ax = (poly.coords[i][0] - lng) * cosLat * METRES_PER_DEG_LAT;
    const ay = (poly.coords[i][1] - lat) * METRES_PER_DEG_LAT;
    const bx = (poly.coords[i + 1][0] - lng) * cosLat * METRES_PER_DEG_LAT;
    const by = (poly.coords[i + 1][1] - lat) * METRES_PER_DEG_LAT;

    const dx = bx - ax;
    const dy = by - ay;
    const lengthSq = dx * dx + dy * dy;
    const t =
      lengthSq === 0
        ? 0
        : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSq));

    const distance = Math.hypot(ax + t * dx, ay + t * dy);

    if (distance < bestDistance) {
      bestDistance = distance;
      bestAlong =
        poly.cumulative[i] + t * (poly.cumulative[i + 1] - poly.cumulative[i]);
    }
  }

  return Number.isFinite(bestDistance)
    ? { along: bestAlong, offRoute: bestDistance }
    : null;
}

export function locateOnPolyline(
  poly: Polyline,
  position: Coordinate,
  hintAlong: number | null = null
): Located {
  if (hintAlong !== null) {
    const nearby = scan(
      poly,
      position,
      (i) =>
        poly.cumulative[i + 1] >= hintAlong - WINDOW_BEHIND_M &&
        poly.cumulative[i] <= hintAlong + WINDOW_AHEAD_M
    );

    if (nearby && nearby.offRoute <= GLOBAL_RESEARCH_M) return nearby;
  }

  return scan(poly, position, () => true) ?? { along: 0, offRoute: Infinity };
}

// Har step ki shuruaat (maneuver) route par kitni doori par hai.
// Steps ki doori ka jod aur route ki lambai thodi alag ho sakti hai, isliye scale karte hain.
export function stepStarts(steps: RouteStep[], routeLength: number): number[] {
  const starts: number[] = [];
  let running = 0;

  for (const step of steps) {
    starts.push(running);
    running += step.distance_m;
  }

  const scale =
    running > 0 && routeLength > 0 && Math.abs(routeLength / running - 1) < 0.1
      ? routeLength / running
      : 1;

  return starts.map((value) => value * scale);
}