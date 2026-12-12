import { useMemo, useState } from "react";
import "./App.css";
import RouteCard from "./RouteCard";
import Map from "./Map";
import GPSNavigation from "./GPSNavigation";
import TollDetails from "./TollDetails";
import PlacesPanel from "./PlacesPanel";
import VoiceNavigation from "./VoiceNavigation";
import type { RouteStep } from "./voice/routeProgress";
import type { MapPin } from "./mapPins";
type Route = {
  name: string;
  distance: number;
  duration: number;
  toll: boolean | null;
  toll_points?: number | null;
  toll_plazas?: {
    name: string;
    lat?: number;
    lon?: number;
    rate_inr: number | null;
  }[];
  toll_amount_inr?: number | null;
  toll_amount_complete?: boolean;
  steps?: RouteStep[];
  geometry: {
    type: "LineString";
    coordinates: [number, number][];
  };
  congestion: string[];
};

type RoutePreference = "fastest" | "shortest" | "compare";

function App() {
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  

  const [searchedOrigin, setSearchedOrigin] = useState("");
  const [searchedDestination, setSearchedDestination] = useState("");

  const [selectedRoute, setSelectedRoute] = useState("");
  const [routePreference, setRoutePreference] =
    useState<RoutePreference>("fastest");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [routes, setRoutes] = useState<Route[]>([]);

  const selectedRouteData = routes.find(
    (route) => route.name === selectedRoute
  );

  // Map par dikhne wale pins: route ke toll plaza + jo list khuli hai (ghumne/khane ki jagah).
  const [placePins, setPlacePins] = useState<MapPin[]>([]);

  const mapPins = useMemo<MapPin[]>(() => {
    const tollPins: MapPin[] = (selectedRouteData?.toll_plazas ?? []).flatMap(
      (plaza) =>
        typeof plaza.lat === "number" && typeof plaza.lon === "number"
          ? [
              {
                kind: "toll" as const,
                name: plaza.name,
                lat: plaza.lat,
                lon: plaza.lon,
                detail:
                  plaza.rate_inr !== null
                    ? `Toll plaza • ₹${plaza.rate_inr}`
                    : "Toll plaza • rate add nahi hai",
              },
            ]
          : []
    );

    return [...tollPins, ...placePins];
  }, [selectedRouteData, placePins]);

  const [currentLocation, setCurrentLocation] =
    useState<[number, number] | null>(null);

  const fastestDuration =
    routes.length > 0
      ? Math.min(...routes.map((route) => route.duration))
      : 0;
  const handleReroute = (newRoutes: Route[]) => {
    if (newRoutes.length === 0) return;

    setRoutes(newRoutes);

    // Naye route ka start ab user ki GPS location hai, purana origin naam nahi.
    setSearchedOrigin("Current GPS location");

    // Default: pehla route. Phir user ki preference (fastest/shortest) apply karo.
    // "compare" mode mein pehla route hi selected rehta hai.
    setSelectedRoute(newRoutes[0].name);
    chooseRoutePreference(routePreference, newRoutes);
  };

  const shortestDistance =
    routes.length > 0
      ? Math.min(...routes.map((route) => route.distance))
      : 0;

  function chooseRoutePreference(
    preference: RoutePreference,
    availableRoutes: Route[] = routes
  ) {
    setRoutePreference(preference);

    if (preference === "compare") {
      return;
    }

    if (availableRoutes.length === 0) {
      return;
    }

    const chosenRoute =
      preference === "fastest"
        ? [...availableRoutes].sort(
            (a, b) => a.duration - b.duration
          )[0]
        : [...availableRoutes].sort(
            (a, b) => a.distance - b.distance
          )[0];

    if (chosenRoute) {
      setSelectedRoute(chosenRoute.name);
    }
  }

  async function searchRoutes() {
    if (!origin.trim() || !destination.trim()) {
      setError("Please enter both starting point and destination.");
      return;
    }

    setLoading(true);
    setError("");
    setRoutes([]);
    setSelectedRoute("");
    setSearchedOrigin("");
    setSearchedDestination("");
    setCurrentLocation(null);

    try {
      const response = await fetch(
        "http://127.0.0.1:8000/api/routes/search",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            origin: origin.trim(),
            destination: destination.trim(),
          }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.detail || "Unable to find routes. Please try again."
        );
      }

      const availableRoutes: Route[] = data.routes;

      if (!availableRoutes || availableRoutes.length === 0) {
        throw new Error("No routes found for these locations.");
      }

      setSearchedOrigin(data.origin);
      setSearchedDestination(data.destination);
      setRoutes(availableRoutes);

      chooseRoutePreference(routePreference, availableRoutes);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="app">
      <h1>🚗 SmartRoute AI</h1>
      <p>Smart and simple navigation</p>

      <Map
        origin={searchedOrigin}
        destination={searchedDestination}
        routeGeometry={selectedRouteData?.geometry ?? null}
        routeName={selectedRouteData?.name ?? "Select a route"}
        routeDistance={selectedRouteData?.distance ?? null}
        routeDuration={selectedRouteData?.duration ?? null}
        routeCongestion={selectedRouteData?.congestion ?? []}
        userLocation={currentLocation}
        pins={mapPins}
      />

      {selectedRouteData && (
        <GPSNavigation
          destination={searchedDestination}
          routeGeometry={selectedRouteData.geometry}
          onReroute={handleReroute}
          onLocationUpdate={setCurrentLocation}
        />
      )}

      {selectedRouteData && (
        <VoiceNavigation
          steps={selectedRouteData.steps}
          geometry={selectedRouteData.geometry}
          tollPlazas={selectedRouteData.toll_plazas}
          userLocation={currentLocation}
        />
      )}

      <h2>Plan Your Route</h2>

      <div className="route-preferences">
        <label htmlFor="routePreference">Route preference</label>

        <select
          id="routePreference"
          value={routePreference}
          onChange={(event) =>
            chooseRoutePreference(
              event.target.value as RoutePreference
            )
          }
        >
          <option value="fastest">⚡ Fastest Route</option>
          <option value="shortest">📏 Shortest Route</option>
          <option value="compare">🔎 Compare All Routes</option>
        </select>
      </div>

      <form
        className="search-box"
        onSubmit={(event) => {
          event.preventDefault();
          void searchRoutes();
        }}
      >
        <input
          type="text"
          placeholder="Enter starting point..."
          value={origin}
          onChange={(event) => setOrigin(event.target.value)}
          aria-label="Starting point"
        />

        <input
          type="text"
          placeholder="Enter destination..."
          value={destination}
          onChange={(event) => setDestination(event.target.value)}
          aria-label="Destination"
        />

        <button type="submit" disabled={loading}>
          {loading ? "Finding routes..." : "🔍 Find Routes"}
        </button>
      </form>

      {error && <p className="error-message">{error}</p>}

      {loading && <p>🔄 Finding the best available routes...</p>}

      {!loading && searchedOrigin && searchedDestination && routes.length > 0 && (
        <>
          <h3>
            📍 {searchedOrigin} → {searchedDestination}
          </h3>

          <h2>Available Routes</h2>

          {routePreference === "compare" && (
            <p>Compare the available options and select your preferred route.</p>
          )}

          <div className="route-container">
            {routes.map((route) => (
              <RouteCard
                key={route.name}
                name={route.name}
                distance={route.distance}
                duration={route.duration}
                toll={route.toll}
                tollPoints={route.toll_plazas?.length || route.toll_points}
                isSelected={selectedRoute === route.name}
                fastestDuration={fastestDuration}
                shortestDistance={shortestDistance}
                onSelect={setSelectedRoute}
              />
            ))}
          </div>

          {selectedRouteData && (
            <div className="selected-route">
              <h3>✅ Selected Route: {selectedRouteData.name}</h3>
              <p>Distance: {selectedRouteData.distance} km</p>
              <p>Estimated time: {selectedRouteData.duration} minutes</p>

              <TollDetails
                toll={selectedRouteData.toll}
                tollPoints={selectedRouteData.toll_points}
                tollPlazas={selectedRouteData.toll_plazas}
                tollAmount={selectedRouteData.toll_amount_inr}
                tollAmountComplete={selectedRouteData.toll_amount_complete}
              />
            </div>
          )}

          {selectedRouteData && (
            <PlacesPanel
              geometry={selectedRouteData.geometry}
              onPinsChange={setPlacePins}
            />
          )}
        </>
      )}
    </div>
  );
}

export default App;