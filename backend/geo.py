"""Route (polyline) ke saath kaam karne ke chhote helpers. Coordinates hamesha [lng, lat] hote hain."""
import math

EARTH_RADIUS_M = 6371000.0
METRES_PER_DEG_LAT = math.pi * EARTH_RADIUS_M / 180.0  # ~111195 m


def haversine_m(a, b):
    lng1, lat1, lng2, lat2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    )
    return 2 * EARTH_RADIUS_M * math.asin(math.sqrt(min(1.0, h)))


def nearest_on_polyline(lng, lat, coords):
    """
    Point (lng, lat) se polyline tak ki sabse chhoti doori (metres) aur us segment ka index.
    Return: (distance_m, segment_index). Polyline mein 2 se kam point hon to (inf, -1).
    """
    best_dist = math.inf
    best_index = -1
    cos_lat = math.cos(math.radians(lat))

    for i in range(len(coords) - 1):
        ax = (coords[i][0] - lng) * cos_lat * METRES_PER_DEG_LAT
        ay = (coords[i][1] - lat) * METRES_PER_DEG_LAT
        bx = (coords[i + 1][0] - lng) * cos_lat * METRES_PER_DEG_LAT
        by = (coords[i + 1][1] - lat) * METRES_PER_DEG_LAT

        # Tez reject: poora segment already mile hue best se door hai
        if (ay > best_dist and by > best_dist) or (ay < -best_dist and by < -best_dist):
            continue
        if (ax > best_dist and bx > best_dist) or (ax < -best_dist and bx < -best_dist):
            continue

        dx, dy = bx - ax, by - ay
        length_sq = dx * dx + dy * dy
        t = 0.0 if length_sq == 0 else max(0.0, min(1.0, -(ax * dx + ay * dy) / length_sq))
        dist = math.hypot(ax + t * dx, ay + t * dy)

        if dist < best_dist:
            best_dist = dist
            best_index = i

    return best_dist, best_index


def simplify_by_distance(coords, step_m):
    """Route ke points kam karo: kam se kam step_m ke gap par point rakho (start/end hamesha)."""
    if len(coords) <= 2:
        return list(coords)
    kept = [coords[0]]
    for point in coords[1:-1]:
        if haversine_m(kept[-1], point) >= step_m:
            kept.append(point)
    kept.append(coords[-1])
    return kept


def route_length_m(coords):
    return sum(haversine_m(coords[i], coords[i + 1]) for i in range(len(coords) - 1))


def split_into_windows(coords, window_m):
    """
    Route ko lagbhag window_m lambe tukdon mein todo. Har tukda points ki list hai
    (agle tukde ka pehla point is tukde ka aakhri point bhi hota hai, taaki gap na bane).
    """
    if len(coords) < 2:
        return []
    windows, current, travelled = [], [coords[0]], 0.0
    for i in range(1, len(coords)):
        travelled += haversine_m(coords[i - 1], coords[i])
        current.append(coords[i])
        if travelled >= window_m and i < len(coords) - 1:
            windows.append(current)
            current, travelled = [coords[i]], 0.0
    if len(current) >= 2:
        windows.append(current)
    return windows


def sample_along(coords, spacing_m, max_points):
    """Route par lagbhag barabar doori par points chuno (start aur end shamil). max_points se zyada nahi."""
    if len(coords) < 2:
        return list(coords)
    total = route_length_m(coords)
    if total == 0:
        return [coords[0]]
    spacing = max(spacing_m, total / max(1, max_points - 1))
    samples, travelled, next_at = [coords[0]], 0.0, spacing
    for i in range(1, len(coords)):
        seg = haversine_m(coords[i - 1], coords[i])
        while seg > 0 and travelled + seg >= next_at:
            f = (next_at - travelled) / seg
            samples.append([
                coords[i - 1][0] + f * (coords[i][0] - coords[i - 1][0]),
                coords[i - 1][1] + f * (coords[i][1] - coords[i - 1][1]),
            ])
            next_at += spacing
        travelled += seg
    if haversine_m(samples[-1], coords[-1]) > spacing * 0.3:
        samples.append(list(coords[-1]))
    return samples[:max_points]