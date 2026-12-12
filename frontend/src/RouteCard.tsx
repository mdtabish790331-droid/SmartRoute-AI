type RouteCardProps = {
  name: string;
  distance: number;
  duration: number;
  toll: boolean | null;
  tollPoints?: number | null;
  isSelected: boolean;
  fastestDuration: number;
  shortestDistance: number;
  onSelect: (routeName: string) => void;
};

function RouteCard({
  name,
  distance,
  duration,
  toll,
  tollPoints,
  isSelected,
  fastestDuration,
  shortestDistance,
  onSelect,
}: RouteCardProps) {
  const isFastest = duration === fastestDuration;
  const isShortest = distance === shortestDistance;
  const timeSaved = duration - fastestDuration;

  return (
    <div
      className={`route-card ${isSelected ? "selected" : ""}`}
    >
      <div className="route-card-header">
        <h3>{name}</h3>
        {isSelected && <span className="selected-badge">Selected</span>}
      </div>

      <div className="route-badges">
        {isFastest && <span className="route-badge fastest">⚡ Fastest</span>}
        {isShortest && <span className="route-badge shortest">📏 Shortest</span>}
      </div>

      <div className="route-detail">
        <span>📍 Distance</span>
        <strong>{distance} km</strong>
      </div>

      <div className="route-detail">
        <span>⏱️ Estimated time</span>
        <strong>{duration} min</strong>
      </div>

      {timeSaved > 0 && (
        <p className="time-difference">
          Takes {timeSaved} min longer than the fastest route
        </p>
      )}

      {timeSaved === 0 && (
        <p className="time-difference positive">
          Best estimated travel time
        </p>
      )}

      <div className="route-detail">
        <span>🛣️ Toll</span>
        <strong>
          {toll === null
            ? "Unknown"
            : toll
            ? tollPoints
              ? `Yes • ${tollPoints} toll point${tollPoints > 1 ? "s" : ""}`
              : "Yes"
            : "No"}
        </strong>
      </div>

      <button
        className="select-route-btn"
        onClick={() => onSelect(name)}
        disabled={isSelected}
      >
        {isSelected ? "✓ Selected Route" : "Select This Route"}
      </button>
    </div>
  );
}

export default RouteCard;