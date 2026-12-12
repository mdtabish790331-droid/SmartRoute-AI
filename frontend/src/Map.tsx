import { useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import type { MapPin } from "./mapPins";

mapboxgl.accessToken = import.meta.env.VITE_MAPBOX_TOKEN;

type Coordinates = [number, number];

type RouteGeometry = {
  type: "LineString";
  coordinates: Coordinates[];
};

type MapProps = {
  origin: string;
  destination: string;
  routeGeometry: RouteGeometry | null;
  routeName: string;
  routeDistance: number | null;
  routeDuration: number | null;
  routeCongestion: string[];
  userLocation?: Coordinates | null;
  pins?: MapPin[];
};

type RouteFeature = {
  type: "Feature";
  properties: {
    color: string;
  };
  geometry: {
    type: "LineString";
    coordinates: Coordinates[];
  };
};

const PIN_STYLES: Record<MapPin["kind"], { emoji: string; className: string }> = {
  attraction: { emoji: "🏞️", className: "pin-attraction" },
  restaurant: { emoji: "🍽️", className: "pin-restaurant" },
  toll: { emoji: "🛣️", className: "pin-toll" },
};

function isValidPin(pin: MapPin) {
  return (
    Number.isFinite(pin.lat) &&
    Number.isFinite(pin.lon) &&
    Math.abs(pin.lat) <= 90 &&
    Math.abs(pin.lon) <= 180
  );
}

// Popup DOM se banta hai (textContent), HTML string se nahi, taaki Wikipedia/OSM ke
// naam mein kuch bhi ho, wo sirf text ki tarah dikhe.
function createPinMarker(pin: MapPin) {
  const style = PIN_STYLES[pin.kind];

  const element = document.createElement("div");
  element.className = `map-pin ${style.className}`;
  element.textContent = style.emoji;
  element.title = pin.name;

  const content = document.createElement("div");
  content.className = "pin-popup";

  const title = document.createElement("strong");
  title.textContent = pin.name;
  content.appendChild(title);

  if (pin.detail) {
    const detail = document.createElement("div");
    detail.textContent = pin.detail;
    content.appendChild(detail);
  }

  if (typeof pin.url === "string" && pin.url.startsWith("https://")) {
    const link = document.createElement("a");
    link.href = pin.url;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = "Google Maps";
    content.appendChild(link);
  }

  return new mapboxgl.Marker({ element })
    .setLngLat([pin.lon, pin.lat])
    .setPopup(new mapboxgl.Popup({ offset: 20 }).setDOMContent(content));
}

function Map({
  origin,
  destination,
  routeGeometry,
  routeName,
  routeDistance,
  routeDuration,
  routeCongestion,
  userLocation = null,
  pins = [],
}: MapProps) {
  const mapContainer = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<mapboxgl.Marker[]>([]);
  const userMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const pinMarkersRef = useRef<mapboxgl.Marker[]>([]);
  const [message, setMessage] = useState("");

  // Initialize map only once
  useEffect(() => {
    if (!mapContainer.current || !mapboxgl.accessToken) {
      setMessage("Mapbox token missing. Check frontend/.env");
      return;
    }

    const map = new mapboxgl.Map({
      container: mapContainer.current,
      style: "mapbox://styles/mapbox/streets-v12",
      center: [87.32, 23.52],
      zoom: 8,
    });

    mapRef.current = map;
    map.addControl(new mapboxgl.NavigationControl(), "top-right");

    return () => {
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];

      userMarkerRef.current?.remove();
      userMarkerRef.current = null;

      pinMarkersRef.current.forEach((marker) => marker.remove());
      pinMarkersRef.current = [];

      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update the map whenever the selected route changes
  useEffect(() => {
    const map = mapRef.current;

    if (!map || !origin || !destination || !routeGeometry) {
      return;
    }

    let cancelled = false;

    const drawRoute = () => {
      if (cancelled || !mapRef.current) return;

      const currentMap = mapRef.current;

      // Remove the previous route layer and source
      if (currentMap.getLayer("route-line")) {
        currentMap.removeLayer("route-line");
      }

      if (currentMap.getSource("route")) {
        currentMap.removeSource("route");
      }

      // Map congestion levels to road segment colors
      const colors: Record<string, string> = {
        low: "#22c55e",
        moderate: "#eab308",
        heavy: "#f97316",
        severe: "#dc2626",
        unknown: "#9ca3af",
      };

      const coordinates = routeGeometry.coordinates;

      const hasTrafficData = routeCongestion.some((level) =>
        ["low", "moderate", "heavy", "severe"].includes(
          level.toLowerCase()
        )
      );

      let sourceData:
        | {
            type: "Feature";
            properties: Record<string, never>;
            geometry: RouteGeometry;
          }
        | {
            type: "FeatureCollection";
            features: RouteFeature[];
          };

      if (hasTrafficData) {
        const features: RouteFeature[] = routeCongestion
          .map((level, index): RouteFeature | null => {
            const start = coordinates[index];
            const end = coordinates[index + 1];

            if (!start || !end) return null;

            const normalizedLevel = level.toLowerCase();

            return {
              type: "Feature",
              properties: {
                color: colors[normalizedLevel] ?? "#9ca3af",
              },
              geometry: {
                type: "LineString",
                coordinates: [start, end],
              },
            };
          })
          .filter((feature): feature is RouteFeature => feature !== null);

        // Use neutral full route if annotation alignment is insufficient
        if (features.length > 0) {
          sourceData = {
            type: "FeatureCollection",
            features,
          };
        } else {
          sourceData = {
            type: "Feature",
            properties: {},
            geometry: routeGeometry,
          };
        }
      } else {
        sourceData = {
          type: "Feature",
          properties: {},
          geometry: routeGeometry,
        };
      }

      // Add the route source only once
      currentMap.addSource("route", {
        type: "geojson",
        data: sourceData,
      });

      currentMap.addLayer({
        id: "route-line",
        type: "line",
        source: "route",
        layout: {
          "line-join": "round",
          "line-cap": "round",
        },
        paint: {
          "line-color": hasTrafficData
            ? ["coalesce", ["get", "color"], "#9ca3af"]
            : "#9ca3af",
          "line-width": 6,
        },
      });

      // Remove previous start/end markers
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];

      const start = coordinates[0];
      const end = coordinates[coordinates.length - 1];

      if (start && end) {
        markersRef.current.push(
          new mapboxgl.Marker({ color: "#16a34a" })
            .setLngLat(start)
            .setPopup(new mapboxgl.Popup().setText(`Start: ${origin}`))
            .addTo(currentMap)
        );

        markersRef.current.push(
          new mapboxgl.Marker({ color: "#dc2626" })
            .setLngLat(end)
            .setPopup(
              new mapboxgl.Popup().setText(`Destination: ${destination}`)
            )
            .addTo(currentMap)
        );
      }

      const bounds = new mapboxgl.LngLatBounds();

      coordinates.forEach((coordinate) => {
        bounds.extend(coordinate);
      });

      currentMap.fitBounds(bounds, {
        padding: 60,
        maxZoom: 14,
      });

      setMessage(
        `${routeName}: ${
          routeDistance !== null
            ? `${routeDistance} km`
            : "Distance unavailable"
        } · ${
          routeDuration !== null
            ? `${routeDuration} min (estimated)`
            : "Duration unavailable"
        } · ${
          hasTrafficData
            ? "Traffic annotations available"
            : "Traffic data unavailable"
        }`
      );
    };

    if (map.isStyleLoaded()) {
      drawRoute();
    } else {
      map.once("load", drawRoute);
    }

    return () => {
      cancelled = true;
      map.off("load", drawRoute);
    };
  }, [
    origin,
    destination,
    routeGeometry,
    routeName,
    routeDistance,
    routeDuration,
    routeCongestion,
  ]);

  // Ghumne/khane ki jagah aur toll plaza ke pins. Purane pins pehle hatte hain,
  // isliye duplicate pins nahi bante.
  useEffect(() => {
    const map = mapRef.current;

    if (!map) return;

    const created = pins
      .filter(isValidPin)
      .map((pin) => createPinMarker(pin).addTo(map));

    pinMarkersRef.current = created;

    return () => {
      created.forEach((marker) => marker.remove());

      if (pinMarkersRef.current === created) {
        pinMarkersRef.current = [];
      }
    };
  }, [pins]);

  // Live GPS marker: alag marker, start/destination markers ko touch nahi karta
  useEffect(() => {
    const map = mapRef.current;

    if (!map) return;

    if (!userLocation) {
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      return;
    }

    if (!userMarkerRef.current) {
      const element = document.createElement("div");
      element.className = "user-location-marker";
      element.setAttribute("aria-label", "Your current GPS location");

      userMarkerRef.current = new mapboxgl.Marker({ element })
        .setLngLat(userLocation)
        .addTo(map);
    } else {
      userMarkerRef.current.setLngLat(userLocation);
    }
  }, [userLocation]);

  return (
    <div>
      <div ref={mapContainer} className="map-container" />

      {message && <p className="map-message">{message}</p>}

      <div className="traffic-legend">
        <strong>Traffic levels</strong>
        <span>🟢 Low</span>
        <span>🟡 Moderate</span>
        <span>🟠 Heavy</span>
        <span>🔴 Severe</span>
        <span>⚪ Unavailable</span>
      </div>
    </div>
  );
}

export default Map;