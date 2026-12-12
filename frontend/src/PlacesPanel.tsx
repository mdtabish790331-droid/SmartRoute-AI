import { useEffect, useMemo, useRef, useState } from "react";
import type { MapPin } from "./mapPins";

type Coordinate = [number, number];

type PlacesPanelProps = {
  geometry: {
    type: "LineString";
    coordinates: Coordinate[];
  };
  // Map par pins dikhane ke liye. Stable function (jaise setState) hi do.
  onPinsChange?: (pins: MapPin[]) => void;
};

type Attraction = {
  name: string;
  description: string | null;
  photo_url: string | null;
  wiki_url: string | null;
  map_url: string;
  lat: number;
  lon: number;
  distance_from_route_km: number;
};

type Kind = "attractions";

type PlacesData = {
  attractions?: Attraction[];
};

export default function PlacesPanel({ geometry, onPinsChange }: PlacesPanelProps) {
  const [active, setActive] = useState<Kind | null>(null);
  const [data, setData] = useState<PlacesData>({});
  const [loadingKind, setLoadingKind] = useState<Kind | null>(null);
  const [error, setError] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  // Route badalte hi purane results hata do (React ka recommended tareeka:
  // render ke dauran prop ka naya value dekhkar state reset karna).
  const [trackedGeometry, setTrackedGeometry] = useState(geometry);

  if (trackedGeometry !== geometry) {
    setTrackedGeometry(geometry);
    setActive(null);
    setData({});
    setLoadingKind(null);
    setError("");
  }

  // Route badle ya component hate, to chal rahi request roko.
  useEffect(() => {
    return () => abortRef.current?.abort();
  }, [geometry]);

  // Jo list abhi khuli hai, uske pins map ko do. Band/route badalne par khaali.
  const pins = useMemo<MapPin[]>(() => {
    if (active === "attractions" && data.attractions) {
      return data.attractions.map((place) => ({
        kind: "attraction" as const,
        name: place.name,
        lat: place.lat,
        lon: place.lon,
        detail: place.description,
        url: place.map_url,
      }));
    }

    return [];
  }, [active, data]);

  useEffect(() => {
    onPinsChange?.(pins);
  }, [pins, onPinsChange]);

  // Panel hatte hi map se pins hata do.
  useEffect(() => {
    return () => onPinsChange?.([]);
  }, [onPinsChange]);

  async function loadPlaces(kind: Kind) {
    setError("");

    // Wahi button dobara dabao to band ho jaye.
    if (active === kind) {
      setActive(null);
      return;
    }

    setActive(kind);

    // Is route ke liye pehle se aa chuka data dobara mat mangao.
    if (data[kind]) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoadingKind(kind);

    try {
      const response = await fetch(
        `http://127.0.0.1:8000/api/places/${kind}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ coordinates: geometry.coordinates }),
          signal: controller.signal,
        }
      );

      const body = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          typeof body?.detail === "string"
            ? body.detail
            : "Jagah ka data nahi mil paya."
        );
      }

      if (!Array.isArray(body?.places)) {
        throw new Error("Server ne valid data return nahi kiya.");
      }

      if (controller.signal.aborted) return;

      setData((previous) => ({ ...previous, [kind]: body.places }));
    } catch (err) {
      if (controller.signal.aborted) return;

      setError(
        err instanceof Error && err.name !== "TypeError"
          ? err.message
          : "Backend server se connect nahi ho paya."
      );
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoadingKind(null);
      }
    }
  }

  const attractions = data.attractions ?? [];

  return (
    <section className="places-panel">
      <div className="places-buttons">
        <button
          type="button"
          className={active === "attractions" ? "active" : ""}
          onClick={() => loadPlaces("attractions")}
          disabled={loadingKind !== null}
        >
          🏞️ Ghumne ki jagah
        </button>
      </div>

      {pins.length > 0 && (
        <p className="places-attribution">
          Map par pins dikh rahe hain. Pin dabao to naam aur link khulega.
        </p>
      )}

      {loadingKind && <p role="status">Route ke aas-paas dhundh rahe hain...</p>}

      {error && (
        <p role="alert" className="places-error">
          {error}
        </p>
      )}

      {active === "attractions" && data.attractions && (
        <>
          {attractions.length === 0 ? (
            <p>Is route ke paas Wikipedia par koi mashhoor jagah nahi mili.</p>
          ) : (
            <div className="places-grid">
              {attractions.map((place) => (
                <article className="place-card" key={`${place.name}-${place.map_url}`}>
                  {place.photo_url ? (
                    <img
                      src={place.photo_url}
                      alt={place.name}
                      loading="lazy"
                      onError={(event) => {
                        event.currentTarget.style.display = "none";
                      }}
                    />
                  ) : (
                    <div className="place-photo-missing">📷 Photo nahi mili</div>
                  )}

                  <h4>{place.name}</h4>
                  {place.description && <p>{place.description}</p>}
                  <p className="place-meta">
                    Route se {place.distance_from_route_km} km door
                  </p>

                  <div className="place-links">
                    <a href={place.map_url} target="_blank" rel="noreferrer">
                      Google Maps
                    </a>
                    {place.wiki_url && (
                      <a href={place.wiki_url} target="_blank" rel="noreferrer">
                        Wikipedia
                      </a>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
          <p className="places-attribution">
            Jagah aur photos: Wikipedia / Wikimedia Commons. Sirf mashhoor jagah
            milti hain, har chhoti jagah nahi.
          </p>
        </>
      )}
    </section>
  );
}