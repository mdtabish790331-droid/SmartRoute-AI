import { useEffect, useRef, useState } from "react";

type Coordinate = [number, number];

type RouteGeometry = {
  type: "LineString";
  coordinates: Coordinate[];
};

type Route = {
  name: string;
  distance: number;
  duration: number;
  toll: boolean | null;
  geometry: RouteGeometry;
  congestion: string[];
};

type GPSNavigationProps = {
  destination: string;
  routeGeometry: RouteGeometry | null;
  onReroute: (routes: Route[]) => void;
  onLocationUpdate: (location: Coordinate | null) => void;
};

// UI states (Feature E). Har state ka ek badge + message hota hai.
type NavState =
  | "idle"
  | "waiting-permission"
  | "permission-denied"
  | "unsupported"
  | "tracking"
  | "weak-signal"
  | "on-route"
  | "off-route"
  | "rerouting"
  | "reroute-success"
  | "reroute-failed"
  | "stopped";

const STATE_BADGES: Record<NavState, { label: string; className: string }> = {
  idle: { label: "Ready", className: "neutral" },
  "waiting-permission": { label: "Permission needed", className: "warn" },
  "permission-denied": { label: "Permission denied", className: "bad" },
  unsupported: { label: "GPS unsupported", className: "bad" },
  tracking: { label: "GPS active", className: "good" },
  "weak-signal": { label: "Weak GPS signal", className: "warn" },
  "on-route": { label: "On route", className: "good" },
  "off-route": { label: "Off route", className: "bad" },
  rerouting: { label: "Rerouting...", className: "info" },
  "reroute-success": { label: "Rerouted", className: "good" },
  "reroute-failed": { label: "Reroute failed", className: "bad" },
  stopped: { label: "Stopped", className: "neutral" },
};

// ---- Tunable settings -------------------------------------------------
const OFF_ROUTE_DISTANCE = 50; // metres: base off-route threshold
const MAX_USABLE_ACCURACY = 75; // metres: isse kharab GPS readings ignore hoti hain
const CONFIRMATION_COUNT = 3; // itni consecutive off-route readings ke baad reroute
const REROUTE_COOLDOWN_MS = 15000; // do reroute requests ke beech minimum gap
const SUCCESS_MESSAGE_MS = 6000; // "Rerouted" message kitni der dikhe
// -----------------------------------------------------------------------

function distanceInMeters(
  point: Coordinate,
  start: Coordinate,
  end: Coordinate
): number {
  const toRadians = (value: number) =>
    (value * Math.PI) / 180;

  const latitude = toRadians(point[1]);
  const longitude = toRadians(point[0]);
  const startLatitude = toRadians(start[1]);
  const startLongitude = toRadians(start[0]);
  const endLatitude = toRadians(end[1]);
  const endLongitude = toRadians(end[0]);

  const earthRadius = 6371000;

  const x = (longitude - startLongitude) *
    Math.cos((startLatitude + endLatitude) / 2);
  const y = latitude - startLatitude;

  const dx = (endLongitude - startLongitude) *
    Math.cos((startLatitude + endLatitude) / 2);
  const dy = endLatitude - startLatitude;

  const lengthSquared = dx * dx + dy * dy;

  if (lengthSquared === 0) {
    const a = Math.sin((latitude - startLatitude) / 2) ** 2 +
      Math.cos(latitude) *
      Math.cos(startLatitude) *
      Math.sin((longitude - startLongitude) / 2) ** 2;

    return 2 * earthRadius * Math.asin(Math.sqrt(a));
  }

  const t = Math.max(
    0,
    Math.min(
      1,
      ((x * dx) + (y * dy)) / lengthSquared
    )
  );

  const nearestX = t * dx;
  const nearestY = t * dy;

  const a = Math.sin((latitude - startLatitude) / 2) ** 2 +
    Math.cos(latitude) *
    Math.cos(startLatitude) *
    Math.sin((longitude - startLongitude) / 2) ** 2;

  const pointDistance =
    2 * earthRadius * Math.asin(Math.sqrt(a));

  const projectedDistance = Math.sqrt(
    (x - nearestX) ** 2 + (y - nearestY) ** 2
  ) * earthRadius;

  return Math.min(pointDistance, projectedDistance);
}

function distanceFromRoute(
  point: Coordinate,
  coordinates: Coordinate[]
): number {
  if (coordinates.length === 0) return Infinity;
  if (coordinates.length === 1) {
    return distanceInMeters(
      point,
      coordinates[0],
      coordinates[0]
    );
  }

  let minimum = Infinity;

  for (let i = 0; i < coordinates.length - 1; i++) {
    minimum = Math.min(
      minimum,
      distanceInMeters(
        point,
        coordinates[i],
        coordinates[i + 1]
      )
    );
  }

  return minimum;
}

export default function GPSNavigation({
  destination,
  routeGeometry,
  onReroute,
  onLocationUpdate,
}: GPSNavigationProps) {
  const [tracking, setTracking] = useState(false);
  const [navState, setNavState] = useState<NavState>("idle");
  const [message, setMessage] = useState(
    "GPS navigation start karne ke liye button dabao."
  );
  const [error, setError] = useState("");
  const [currentLocation, setCurrentLocation] =
    useState<Coordinate | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);

  const watchId = useRef<number | null>(null);
  const offRouteCount = useRef(0);
  const rerouting = useRef(false);
  const lastRerouteTime = useRef(0);
  const rerouteSuccessAt = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const latestRoute = useRef(routeGeometry);
  const latestDestination = useRef(destination);
  const onRerouteRef = useRef(onReroute);
  const onLocationUpdateRef = useRef(onLocationUpdate);

  function setNav(state: NavState, text: string) {
    setNavState(state);
    setMessage(text);
  }

  // Props ke latest values refs mein rakho (watchPosition callback purani values na pakde).
  useEffect(() => {
    onRerouteRef.current = onReroute;
    onLocationUpdateRef.current = onLocationUpdate;
  });

  useEffect(() => {
    latestRoute.current = routeGeometry;
    latestDestination.current = destination;
    offRouteCount.current = 0;
  }, [routeGeometry, destination]);

  // Component unmount hone par watcher aur pending request band karo.
  useEffect(() => {
    return () => {
      if (watchId.current !== null) {
        navigator.geolocation.clearWatch(watchId.current);
        watchId.current = null;
      }
      abortRef.current?.abort();
      onLocationUpdateRef.current(null);
    };
  }, []);

  async function requestReroute(location: Coordinate) {
    if (rerouting.current) return;

    // Repeated requests ko control karo. Off-route state screen par rehti hai.
    if (Date.now() - lastRerouteTime.current < REROUTE_COOLDOWN_MS) {
      return;
    }

    rerouting.current = true;
    lastRerouteTime.current = Date.now();
    setError("");
    setNav("rerouting", "Off-route! Naya route calculate ho raha hai...");

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetch(
        "http://127.0.0.1:8000/api/routes/reroute",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            current_lng: location[0],
            current_lat: location[1],
            // Search endpoint bhi ", India" jodta hai; yahan bhi wahi karte hain
            // taaki destination alag shehar na resolve ho. (Backend fix next milestone.)
            destination: `${latestDestination.current}, India`,
          }),
          signal: controller.signal,
        }
      );

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          typeof data?.detail === "string"
            ? data.detail
            : "Naya route nahi mil saka."
        );
      }

      const newRoutes: Route[] | undefined = data?.routes;

      if (
        !Array.isArray(newRoutes) ||
        newRoutes.length === 0 ||
        !Array.isArray(newRoutes[0]?.geometry?.coordinates) ||
        newRoutes[0].geometry.coordinates.length < 2
      ) {
        throw new Error("Server ne valid route data return nahi kiya.");
      }

      // User ne Stop dabaya ho to purana result apply mat karo.
      if (controller.signal.aborted) return;

      onRerouteRef.current(newRoutes);
      offRouteCount.current = 0;
      rerouteSuccessAt.current = Date.now();
      setNav("reroute-success", "Naya route ready hai. Map update ho gaya.");
    } catch (err) {
      if (controller.signal.aborted) return;

      setError(
        err instanceof Error ? err.message : "Rerouting failed."
      );
      setNav(
        "reroute-failed",
        "Rerouting failed. Original route abhi bhi map par hai."
      );
    } finally {
      rerouting.current = false;
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }

  function startTracking() {
    setError("");

    if (!("geolocation" in navigator)) {
      setNav("unsupported", "Is browser mein GPS support nahi hai.");
      setError("Is browser mein GPS geolocation supported nahi hai.");
      return;
    }

    // Geolocation sirf HTTPS ya localhost par chalti hai.
    if (!window.isSecureContext) {
      setNav("unsupported", "GPS ke liye HTTPS ya localhost chahiye.");
      setError(
        "Browser insecure (http) page par location allow nahi karta. localhost ya HTTPS use karo."
      );
      return;
    }

    if (!latestRoute.current) {
      setError("Pehle Start aur Destination search karke route select karo.");
      return;
    }

    if (watchId.current !== null) {
      navigator.geolocation.clearWatch(watchId.current);
    }

    offRouteCount.current = 0;
    setTracking(true);
    setNav("waiting-permission", "GPS permission ka wait ho raha hai...");

    watchId.current = navigator.geolocation.watchPosition(
      (position) => {
        const location: Coordinate = [
          position.coords.longitude,
          position.coords.latitude,
        ];
        const gpsAccuracy = position.coords.accuracy;

        setCurrentLocation(location);
        setAccuracy(gpsAccuracy);
        onLocationUpdateRef.current(location);
        setError("");

        // Reroute chal raha ho to naye readings sirf marker update karein.
        if (rerouting.current) return;

        const route = latestRoute.current;

        if (!route || route.coordinates.length < 2) {
          setNav("tracking", "GPS active hai. Valid route ka wait ho raha hai.");
          return;
        }

        // Bahut weak reading: na off-route count badhao, na reset karo.
        if (gpsAccuracy > MAX_USABLE_ACCURACY) {
          setNav(
            "weak-signal",
            `GPS accuracy weak hai (±${Math.round(
              gpsAccuracy
            )} m). Better signal ka wait hai.`
          );
          return;
        }

        const distance = distanceFromRoute(location, route.coordinates);

        // Accuracy jitni kharab, utni zyada tolerance (false warnings kam).
        const allowedDistance = OFF_ROUTE_DISTANCE + gpsAccuracy;

        if (distance > allowedDistance) {
          offRouteCount.current += 1;

          if (offRouteCount.current >= CONFIRMATION_COUNT) {
            setNav(
              "off-route",
              `Aap route se ${Math.round(distance)} m door ho. Naya route dhundh rahe hain...`
            );
            void requestReroute(location);
          } else {
            setNav(
              "tracking",
              `Route se ${Math.round(distance)} m door. Confirm kar rahe hain (${offRouteCount.current}/${CONFIRMATION_COUNT})...`
            );
          }
        } else {
          offRouteCount.current = 0;

          // Reroute success message thodi der dikhne do.
          if (Date.now() - rerouteSuccessAt.current > SUCCESS_MESSAGE_MS) {
            setNav(
              "on-route",
              `Aap route par ho • Route se ${Math.round(distance)} m door`
            );
          }
        }
      },
      (geoError) => {
        if (geoError.code === 1) {
          // Permission denied: ye permanent error hai, tracking band karo.
          if (watchId.current !== null) {
            navigator.geolocation.clearWatch(watchId.current);
            watchId.current = null;
          }
          setTracking(false);
          setCurrentLocation(null);
          setAccuracy(null);
          onLocationUpdateRef.current(null);
          setNav(
            "permission-denied",
            "Location permission chahiye. Browser settings mein location allow karo, phir dobara try karo."
          );
          setError("Location permission denied.");
          return;
        }

        // Timeout / position unavailable temporary hote hain (tunnel, weak signal).
        // Watcher chalu rehne do; GPS wapas aate hi tracking apne aap continue hogi.
        setNav(
          "weak-signal",
          geoError.code === 3
            ? "GPS signal nahi mil raha (timeout). Tracking chalu hai, signal ka wait kar rahe hain."
            : "Current location abhi available nahi hai. GPS signal check karo."
        );
      },
      {
        enableHighAccuracy: true,
        maximumAge: 2000,
        timeout: 15000,
      }
    );
  }

  function stopTracking() {
    if (watchId.current !== null) {
      navigator.geolocation.clearWatch(watchId.current);
      watchId.current = null;
    }

    abortRef.current?.abort();
    abortRef.current = null;
    rerouting.current = false;

    setTracking(false);
    offRouteCount.current = 0;
    setError("");
    setNav("stopped", "GPS navigation stopped.");
    setCurrentLocation(null);
    setAccuracy(null);
    onLocationUpdateRef.current(null);
  }

  const badge = STATE_BADGES[navState];

  return (
    <section className="gps-navigation">
      <div className="gps-header">
        <h3>Live GPS Navigation</h3>
        <span className={`nav-badge ${badge.className}`}>{badge.label}</span>
      </div>

      <p role="status">{message}</p>

      {currentLocation && (
        <p className="gps-coords">
          Current GPS: {currentLocation[1].toFixed(6)},{" "}
          {currentLocation[0].toFixed(6)}
          {accuracy !== null && ` • Accuracy ±${Math.round(accuracy)} m`}
        </p>
      )}

      {error && (
        <p role="alert" className="gps-error">
          {error}
        </p>
      )}

      {!tracking ? (
        <button onClick={startTracking} type="button">
          Start GPS Navigation
        </button>
      ) : (
        <button onClick={stopTracking} type="button">
          Stop GPS Navigation
        </button>
      )}
    </section>
  );
}
