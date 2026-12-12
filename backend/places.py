"""
Route ke aas-paas ghumne ki jagah (Wikipedia se, photo ke saath) aur khane ki jagah
(OpenStreetMap / Overpass se) dhundhta hai. Dono free hain aur API key nahi chahiye.

Dhyan do:
- Wikipedia: sirf wahi jagah milti hain jinka Wikipedia article hai (mashhoor jagah). Chhoti jagah nahi.
- OpenStreetMap: restaurant ka naam/jagah milti hai, photo ya rating NAHI milti.
- Photos Wikipedia/Wikimedia ki hain; har card par Wikipedia ka link attribution ke liye diya gaya hai.
"""
import hashlib
import json
import logging
import math
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlparse

import requests

from geo import (
    METRES_PER_DEG_LAT,
    haversine_m,
    nearest_on_polyline,
    route_length_m,
    sample_along,
    simplify_by_distance,
    split_into_windows,
)

logger = logging.getLogger("uvicorn.error")

WIKI_API = "https://en.wikipedia.org/w/api.php"

# Overpass ke public servers (OpenStreetMap wiki ki "Public Overpass API instances" list se).
# Pehla fail ho to doosra, phir teesra try hota hai.
# overpass.kumi.systems ka naya naam overpass.private.coffee hai.
# (Inhe maine apne sandbox se live test nahi kiya; check_places.py se aap dekh sakte ho.)
OVERPASS_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]

# Wikipedia/OSM ki policy ke mutabik apni pehchaan (project + email) yahan likho.
USER_AGENT = "SmartRouteAI/1.0 (student project; change-this@example.com)"

# ---- Ghumne ki jagah ----
ATTRACTION_SAMPLE_SPACING_M = 10000  # route par har itni doori par ek search
ATTRACTION_RADIUS_M = 10000  # har search ka radius (Wikipedia ki max limit 10000 hai)
ATTRACTION_PAGES_PER_SEARCH = 50  # har search mein itne sabse nazdeeki pages (max 50 tak photo milti hai)
MAX_ATTRACTION_SAMPLES = 30  # ek route ke liye max itne Wikipedia requests
MAX_ATTRACTION_DETOUR_M = 10000  # route se isse door ki jagah nahi dikhayenge
MAX_ATTRACTIONS = 30

# ---- Khane ki jagah ----
RESTAURANT_MIN_WINDOW_M = 5000  # route ko kam se kam itne lambe tukdon mein baanto
RESTAURANT_RADIUS_M = 1500  # route ki line se itni door tak ke restaurant
RESTAURANT_FETCH_PER_WINDOW = 60  # OSM se har tukde ke liye itne tak mangao
RESTAURANTS_KEPT_PER_WINDOW = 2  # har tukde mein route ke sabse paas wale itne rakho
MAX_RESTAURANT_WINDOWS = 45
MAX_RESTAURANTS = 40

CACHE_SECONDS = 3600
_CACHE = {}
_CACHE_MAX_ENTRIES = 64


class PlacesError(Exception):
    """User ko dikhane layak error message."""


# ---------------------------------------------------------------------------
# chhota cache: same route par baar-baar free APIs ko tang na karein
# ---------------------------------------------------------------------------
def _cache_key(kind, coords):
    rounded = [[round(c[0], 3), round(c[1], 3)] for c in simplify_by_distance(coords, 1000)]
    return kind + ":" + hashlib.sha1(json.dumps(rounded).encode()).hexdigest()


def _cache_get(key):
    entry = _CACHE.get(key)
    if entry and time.time() - entry[0] < CACHE_SECONDS:
        return entry[1]
    _CACHE.pop(key, None)
    return None


def _cache_set(key, value):
    if len(_CACHE) >= _CACHE_MAX_ENTRIES:
        oldest = min(_CACHE, key=lambda k: _CACHE[k][0])
        _CACHE.pop(oldest, None)
    _CACHE[key] = (time.time(), value)


def _map_url(lat, lon):
    return f"https://www.google.com/maps/search/?api=1&query={lat},{lon}"


def _spread(items, limit):
    """Agar items limit se zyada hon to poori list mein se barabar-barabar chuno
    (sirf shuru ke items nahi), taaki route ke beech aur aakhir ki jagah bhi aayein."""
    if len(items) <= limit:
        return items
    return [items[int(i * len(items) / limit)] for i in range(limit)]


# ---------------------------------------------------------------------------
# GHUMNE KI JAGAH (Wikipedia)
# ---------------------------------------------------------------------------
# Description/title mein inme se koi shabd ho to jagah "ghumne layak" maani jayegi.
_ATTRACTION_WORDS = (
    "temple", "mandir", "fort", "palace", "museum", "park", "lake", "waterfall",
    "falls", "dam", "sanctuary", "mosque", "church", "cathedral", "monument",
    "heritage", "garden", "zoo", "beach", "hill", "ghat", "cave", "reservoir",
    "barrage", "tomb", "mausoleum", "shrine", "pilgrimage", "tourist", "wildlife",
    "forest", "island", "bridge", "minar", "stupa", "monastery", "ashram",
    "gurdwara", "botanical", "memorial", "archaeological", "terracotta",
    "viewpoint", "resort", "math", "tank", "bagh", "mahal", "bhavan",
    "gate", "gateway", "rajbari", "darbar", "sayar", "sagar", "dighi", "pond",
    "science centre", "science city", "planetarium", "gallery", "picnic",
    "amusement", "landmark", "historic", "historical", "fountain", "arch",
)

# Description in shabdon se SHURU ho to ye gaon/station/school jaisi cheez hai, jagah nahi.
_EXCLUDED_PREFIXES = (
    "village", "town", "census town", "city", "locality", "suburb", "neighbourhood",
    "neighborhood", "railway station", "railway junction", "railway", "school",
    "college", "university", "hospital", "district", "community development block",
    "gram panchayat", "mouza", "block", "municipality", "subdivision", "ward",
    "police station", "post office", "institute", "company", "airport",
)

# Jin pages mein upar wala koi keyword nahi mila, unhe sirf tab rakho jab photo ho
# AUR description mein ye "gair-jagah" shabd na hon.
_NOISE_WORDS = (
    "school", "college", "university", "hospital", "railway", "station",
    "constituency", "census", "village", "town", "city", "district", "block",
    "panchayat", "municipal", "locality", "suburb", "neighbourhood", "neighborhood",
    "company", "bank", "airport", "institute", "politician", "footballer",
    "cricketer", "actor", "actress", "singer", "writer", "poet", "party",
    "police", "post office", "ward", "highway", "expressway", "junction",
    "tehsil", "taluk", "mouza", "organisation", "organization",
)


def is_tourist_place(title, description, has_photo=False):
    text = f"{title or ''} {description or ''}".lower()
    desc = (description or "").lower().strip()

    if any(desc.startswith(prefix) for prefix in _EXCLUDED_PREFIXES):
        return False

    if any(word in text for word in _ATTRACTION_WORDS):
        return True

    # Keyword nahi mila: photo wale aur saaf-suthri description wale pages rakho.
    if has_photo and desc and not any(word in desc for word in _NOISE_WORDS):
        return True

    return False


def _wiki_nearby(lat, lon):
    params = {
        "action": "query",
        "format": "json",
        "generator": "geosearch",
        "ggscoord": f"{lat}|{lon}",
        "ggsradius": ATTRACTION_RADIUS_M,
        "ggslimit": ATTRACTION_PAGES_PER_SEARCH,
        "prop": "coordinates|pageimages|description|info",
        "inprop": "url",
        "pithumbsize": 400,
        "pilimit": 50,
        "colimit": "max",
    }
    response = requests.get(
        WIKI_API, params=params, headers={"User-Agent": USER_AGENT}, timeout=15
    )
    response.raise_for_status()
    data = response.json()
    pages = (data.get("query") or {}).get("pages") or {}
    return list(pages.values()) if isinstance(pages, dict) else []


def _parse_wiki_page(page):
    if not isinstance(page, dict):
        return None

    title = page.get("title")
    coordinates = page.get("coordinates")
    first = coordinates[0] if isinstance(coordinates, list) and coordinates else None

    if not isinstance(title, str) or not isinstance(first, dict):
        return None

    lat, lon = first.get("lat"), first.get("lon")
    if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
        return None

    description = page.get("description")
    thumbnail = page.get("thumbnail")
    photo = thumbnail.get("source") if isinstance(thumbnail, dict) else None
    wiki_url = page.get("fullurl")

    return {
        "pageid": page.get("pageid"),
        "name": title,
        "description": description if isinstance(description, str) else None,
        "photo_url": photo if isinstance(photo, str) and photo.startswith("https://") else None,
        "wiki_url": wiki_url if isinstance(wiki_url, str) and wiki_url.startswith("https://") else None,
        "lat": lat,
        "lon": lon,
    }


def find_attractions(coords):
    key = _cache_key("attractions", coords)
    cached = _cache_get(key)
    if cached is not None:
        return cached

    route = simplify_by_distance(coords, 500)
    samples = sample_along(route, ATTRACTION_SAMPLE_SPACING_M, MAX_ATTRACTION_SAMPLES)

    def fetch(sample):
        try:
            return True, _wiki_nearby(sample[1], sample[0])
        except (requests.RequestException, ValueError):
            return False, []

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(fetch, samples))

    if not any(ok for ok, _ in results):
        raise PlacesError("Wikipedia se ghumne ki jagah ka data nahi mil paya. Thodi der baad try karo.")

    seen, places, pages_seen = set(), [], 0
    for _, pages in results:
        for page in pages:
            parsed = _parse_wiki_page(page)
            if not parsed:
                continue

            identity = parsed["pageid"] or parsed["name"]
            if identity in seen:
                continue
            seen.add(identity)
            pages_seen += 1

            if not is_tourist_place(
                parsed["name"], parsed["description"], has_photo=bool(parsed["photo_url"])
            ):
                continue

            distance, index = nearest_on_polyline(parsed["lon"], parsed["lat"], route)
            if distance > MAX_ATTRACTION_DETOUR_M:
                continue

            places.append(
                {
                    "name": parsed["name"],
                    "description": parsed["description"],
                    "photo_url": parsed["photo_url"],
                    "wiki_url": parsed["wiki_url"],
                    "map_url": _map_url(parsed["lat"], parsed["lon"]),
                    "lat": parsed["lat"],
                    "lon": parsed["lon"],
                    "distance_from_route_km": round(distance / 1000, 1),
                    "_order": (index, distance),
                }
            )

    places.sort(key=lambda p: p["_order"])
    logger.info(
        "Attractions: %s searches, %s unique pages, %s kept as tourist places",
        len(samples), pages_seen, len(places),
    )
    places = _spread(places, MAX_ATTRACTIONS)
    for p in places:
        del p["_order"]

    _cache_set(key, places)
    return places


# ---------------------------------------------------------------------------
# KHANE KI JAGAH (OpenStreetMap / Overpass)
# ---------------------------------------------------------------------------
def _window_bbox(window):
    """Route ke ek tukde ka bounding box (south, west, north, east), radius ke margin ke saath."""
    lats = [p[1] for p in window]
    lngs = [p[0] for p in window]
    margin_lat = RESTAURANT_RADIUS_M / METRES_PER_DEG_LAT
    mean_lat = (min(lats) + max(lats)) / 2
    margin_lng = margin_lat / max(0.01, math.cos(math.radians(mean_lat)))
    return (
        min(lats) - margin_lat,
        min(lngs) - margin_lng,
        max(lats) + margin_lat,
        max(lngs) + margin_lng,
    )


def _build_overpass_query(windows):
    # Bounding-box query: Overpass ke liye "around" (route ki line) se bahut halki hoti hai.
    parts = ["[out:json][timeout:25];"]
    for n, window in enumerate(windows):
        south, west, north, east = _window_bbox(window)
        parts.append(
            f'nwr["amenity"~"^(restaurant|fast_food)$"]["name"]'
            f"({south:.5f},{west:.5f},{north:.5f},{east:.5f})->.w{n};"
        )
        parts.append(f".w{n} out center {RESTAURANT_FETCH_PER_WINDOW};")
    return "\n".join(parts)


def _run_overpass(query):
    """
    Query ko Overpass servers par chalao. Ek fail ho to agla try karo.
    Har server ne kya kaha, wo log hota hai aur error message mein bhi dikhta hai.
    """
    problems = []

    for url in OVERPASS_URLS:
        host = urlparse(url).netloc

        try:
            # allow_redirects=False: redirect par requests POST ko GET bana deti hai aur query gum ho jaati hai.
            response = requests.post(
                url,
                data={"data": query},
                headers={"User-Agent": USER_AGENT},
                timeout=35,
                allow_redirects=False,
            )
        except requests.RequestException as error:
            problems.append(f"{host}: {type(error).__name__}")
            logger.warning("Overpass %s failed: %s", url, error)
            continue

        if response.status_code != 200:
            note = " (redirect)" if 300 <= response.status_code < 400 else ""
            problems.append(f"{host}: code {response.status_code}{note}")
            logger.warning(
                "Overpass %s -> HTTP %s: %s", url, response.status_code, response.text[:200]
            )
            continue

        try:
            data = response.json()
        except ValueError:
            problems.append(f"{host}: galat jawab")
            logger.warning("Overpass %s -> JSON nahi mila: %s", url, response.text[:200])
            continue

        # Overpass kabhi-kabhi HTTP 200 ke saath "runtime error" remark deta hai (timeout/overload).
        if isinstance(data, dict) and not data.get("elements") and data.get("remark"):
            problems.append(f"{host}: query timeout")
            logger.warning("Overpass %s remark: %s", url, str(data.get("remark"))[:200])
            continue

        return data

    raise PlacesError(
        "OpenStreetMap se khane ki jagah ka data nahi mil paya ("
        + "; ".join(problems)
        + "). Thodi der baad try karo."
    )


def _pretty_cuisine(value):
    if not isinstance(value, str) or not value.strip():
        return None
    items = [v.strip().replace("_", " ").title() for v in value.split(";") if v.strip()]
    return ", ".join(items[:3]) or None


def _parse_overpass_element(element):
    if not isinstance(element, dict):
        return None

    tags = element.get("tags")
    if not isinstance(tags, dict):
        return None

    name = tags.get("name")
    if not isinstance(name, str) or not name.strip():
        return None

    center = element.get("center") if isinstance(element.get("center"), dict) else element
    lat, lon = center.get("lat"), center.get("lon")
    if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
        return None

    diet = tags.get("diet:vegetarian")
    hours = tags.get("opening_hours")

    return {
        "id": (element.get("type"), element.get("id")),
        "name": name.strip(),
        "cuisine": _pretty_cuisine(tags.get("cuisine")),
        "veg": diet if diet in ("only", "yes") else None,
        "opening_hours": hours if isinstance(hours, str) else None,
        "lat": lat,
        "lon": lon,
    }


def find_restaurants(coords):
    key = _cache_key("restaurants", coords)
    cached = _cache_get(key)
    if cached is not None:
        return cached

    route = simplify_by_distance(coords, 500)
    if len(route) < 2:
        return []

    # Lambe route par tukde bade ho jaate hain taaki poora route covered rahe.
    window_m = max(
        RESTAURANT_MIN_WINDOW_M, route_length_m(route) / (MAX_RESTAURANT_WINDOWS - 2)
    )
    windows = split_into_windows(route, window_m)[:MAX_RESTAURANT_WINDOWS]

    if not windows:
        return []

    data = _run_overpass(_build_overpass_query(windows))

    # Route par har point tak ki cumulative doori (tukde/bucket nikalne ke liye)
    cumulative = [0.0]
    for i in range(1, len(route)):
        cumulative.append(cumulative[-1] + haversine_m(route[i - 1], route[i]))

    elements = data.get("elements") if isinstance(data, dict) else None
    seen, buckets = set(), {}

    for element in elements if isinstance(elements, list) else []:
        parsed = _parse_overpass_element(element)
        if not parsed or parsed["id"] in seen:
            continue
        seen.add(parsed["id"])

        distance, index = nearest_on_polyline(parsed["lon"], parsed["lat"], route)
        if distance > RESTAURANT_RADIUS_M:
            continue

        bucket = int(cumulative[max(0, index)] // window_m)
        buckets.setdefault(bucket, []).append(
            {
                "name": parsed["name"],
                "cuisine": parsed["cuisine"],
                "veg": parsed["veg"],
                "opening_hours": parsed["opening_hours"],
                "map_url": _map_url(parsed["lat"], parsed["lon"]),
                "lat": parsed["lat"],
                "lon": parsed["lon"],
                "distance_from_route_km": round(distance / 1000, 1),
                "_distance": distance,
                "_order": (index, distance),
            }
        )

    # Har tukde se route ke sabse paas wale kuch hi rakho, taaki ek shehar saari list na bhar de.
    places = []
    for bucket in sorted(buckets):
        closest = sorted(buckets[bucket], key=lambda p: p["_distance"])[:RESTAURANTS_KEPT_PER_WINDOW]
        places.extend(closest)

    places.sort(key=lambda p: p["_order"])
    places = _spread(places, MAX_RESTAURANTS)
    for p in places:
        del p["_order"]
        del p["_distance"]

    _cache_set(key, places)
    return places