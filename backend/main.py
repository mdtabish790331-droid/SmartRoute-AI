import os
import re
import math
import logging
from urllib.parse import quote

import requests
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator

from places import PlacesError, find_attractions, find_restaurants
from tolls import load_rates, plazas_on_route, toll_cost

load_dotenv()

app = FastAPI(title="SmartRoute AI API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://localhost:5174",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:5174",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

MAPBOX_TOKEN = os.getenv("MAPBOX_ACCESS_TOKEN")


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError):
    """
    Galat input par 422 deta hai, lekin bheji hui galat value wapas NAHI likhta.
    (FastAPI ka default jawab wo value echo karta hai; NaN/Infinity echo karne par JSON
    banta hi nahi aur 422 ki jagah 500 crash ho jaata hai.)
    detail ab ek saaf string hai, taaki frontend seedha dikha sake.
    """
    problems = []

    for error in exc.errors()[:3]:
        location = [str(part) for part in error.get("loc", ()) if part != "body"]
        field = ".".join(location) or "request"
        problems.append(f"{field}: {error.get('msg', 'Invalid value')}")

    return JSONResponse(
        status_code=422,
        content={"detail": "Invalid request - " + "; ".join(problems)},
    )

logger = logging.getLogger("uvicorn.error")

# Place/destination naam ki max lambai (bahut lambi string se Mapbox ko bekaar requests na jaayein).
MAX_PLACE_NAME_LENGTH = 200

# ---------------------------------------------------------------------------
# TOLL DETECTION
# Mapbox route ke steps -> intersections -> "toll_collection" mein toll point deta hai.
# Agar kisi route par toll point NAHI mila, to iske do matlab ho sakte hain:
#   (1) sach mein toll nahi hai, ya (2) Mapbox ke paas us road ka toll data hi nahi hai.
# Jab tak aap kisi toll wale route par verify na kar lo ki toll sahi aa raha hai,
# isko False rakho (card par "Unknown" dikhega, galat "No" nahi).
# Verify karne ke baad True kar sakte ho (card par "No" dikhega).
MISSING_TOLL_DATA_MEANS_NO = False

# Is doori ke andar ke toll points ko ek hi plaza (ek hi toll point) maana jata hai.
TOLL_CLUSTER_METRES = 1000
# ---------------------------------------------------------------------------


def _metres_between(a, b):
    """Do [lng, lat] points ke beech ki doori (haversine), metres mein."""
    lng1, lat1, lng2, lat2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    )
    return 2 * 6371000 * math.asin(math.sqrt(h))


def _valid_point(value):
    return (
        isinstance(value, (list, tuple))
        and len(value) >= 2
        and all(isinstance(v, (int, float)) for v in value[:2])
    )


def analyze_toll(route):
    """
    Return (toll, toll_points):
      toll        -> True (toll mila), None (unknown) ya False (sirf agar
                     MISSING_TOLL_DATA_MEANS_NO = True ho)
      toll_points -> approx kitne alag toll points; None agar count pata nahi.
    Mapbox response ka koi bhi hissa missing ya galat format ka ho to crash nahi hoga.
    """
    counted_points = []  # route order mein alag-alag toll points ki location
    unlocated = 0  # jinki location nahi mili
    alert = False

    legs = route.get("legs") if isinstance(route, dict) else None

    for leg in legs if isinstance(legs, list) else []:
        if not isinstance(leg, dict):
            continue

        # Mapbox ka toll alert (agar response mein aaye)
        notifications = leg.get("notifications")
        for note in notifications if isinstance(notifications, list) else []:
            if (
                isinstance(note, dict)
                and note.get("type") == "alert"
                and note.get("subtype") == "toll"
            ):
                alert = True

        steps = leg.get("steps")
        for step in steps if isinstance(steps, list) else []:
            intersections = (
                step.get("intersections") if isinstance(step, dict) else None
            )

            for intersection in (
                intersections if isinstance(intersections, list) else []
            ):
                if not isinstance(intersection, dict):
                    continue

                if not intersection.get("toll_collection"):
                    continue

                location = intersection.get("location")

                if not _valid_point(location):
                    unlocated += 1
                    continue

                already_counted = any(
                    _metres_between(location, known) < TOLL_CLUSTER_METRES
                    for known in counted_points[-3:]
                )

                if not already_counted:
                    counted_points.append(location)

    found = len(counted_points) + unlocated

    if found > 0:
        return True, found

    if alert:
        return True, None

    if MISSING_TOLL_DATA_MEANS_NO:
        return False, 0

    return None, None


def build_toll_fields(route):
    """
    Route ke liye saare toll fields ek dict mein:
      toll, toll_points, toll_plazas (naam + rate), toll_amount_inr, toll_amount_complete
    Do jagah se jaankari aati hai: Mapbox ke toll signals aur NHAI plaza ki location list.
    """
    toll, toll_points = analyze_toll(route)

    geometry = route.get("geometry") if isinstance(route, dict) else None
    coords = geometry.get("coordinates") if isinstance(geometry, dict) else None

    plazas = plazas_on_route(coords)
    rates = load_rates()
    amount, complete = toll_cost(plazas, rates)

    if plazas:
        toll = True
        toll_points = len(plazas)

    return {
        "toll": toll,
        "toll_points": toll_points,
        "toll_plazas": [
            {
                "name": p["name"],
                "lat": p["lat"],
                "lon": p["lon"],
                "rate_inr": rates.get(p["name"]),
            }
            for p in plazas
        ],
        "toll_amount_inr": amount,
        "toll_amount_complete": complete,
    }


# ---------------------------------------------------------------------------
# SURAKSHA + MAPBOX HELPERS
# ---------------------------------------------------------------------------
def redact(text):
    """Log ya error text se Mapbox token hata do (requests ke error mein poora URL hota hai)."""
    text = re.sub(r"access_token=[^&\s'\")]+", "access_token=***", str(text))
    if MAPBOX_TOKEN:
        text = text.replace(MAPBOX_TOKEN, "***")
    return text


def require_token():
    if not MAPBOX_TOKEN:
        raise HTTPException(
            status_code=500,
            detail="MAPBOX_ACCESS_TOKEN is missing in backend/.env",
        )


def mapbox_get(url, params, timeout, failure_detail):
    """
    Mapbox ko GET request. Fail hone par user ko sirf failure_detail milta hai
    (token ya URL kabhi nahi); asli wajah (token hata ke) sirf backend log mein jaati hai.
    """
    try:
        response = requests.get(url, params=params, timeout=timeout)
        response.raise_for_status()
        return response.json()
    except (requests.RequestException, ValueError) as error:
        logger.warning("Mapbox request failed: %s", redact(error))
        raise HTTPException(status_code=502, detail=failure_detail)


def get_coordinates(place: str):
    require_token()

    # safe="" : "/", "?" , "#" jaise characters URL ka hissa na ban jaayein
    url = (
        "https://api.mapbox.com/geocoding/v5/"
        f"mapbox.places/{quote(place, safe='')}.json"
    )

    data = mapbox_get(
        url,
        {"country": "IN", "limit": 1, "access_token": MAPBOX_TOKEN},
        20,
        "Mapbox location search failed.",
    )

    features = data.get("features") if isinstance(data, dict) else None

    if not isinstance(features, list) or not features:
        raise HTTPException(
            status_code=404,
            detail=f"Location not found: {place}",
        )

    center = features[0].get("center") if isinstance(features[0], dict) else None

    if not _valid_point(center):
        raise HTTPException(
            status_code=502,
            detail="Mapbox location search failed.",
        )

    return center


def fetch_directions(start, end, timeout, failure_detail):
    """start aur end [lng, lat] hain. Mapbox Directions ka poora jawab (dict) return hota hai."""
    require_token()

    url = (
        "https://api.mapbox.com/directions/v5/"
        "mapbox/driving-traffic/"
        f"{start[0]},{start[1]};{end[0]},{end[1]}"
    )

    return mapbox_get(
        url,
        {
            "alternatives": "true",
            "overview": "full",
            "geometries": "geojson",
            "steps": "true",
            "annotations": "distance,duration,congestion",
            "access_token": MAPBOX_TOKEN,
        },
        timeout,
        failure_detail,
    )


def extract_steps(route):
    """
    Turn-by-turn (voice navigation) ke liye har step ki zaroori jaankari.
    Har step: maneuver type/modifier, road ka naam, doori (m), samay (s), maneuver ki location,
    roundabout exit number, aur road ki classes (jaise motorway, toll, tunnel).
    Mapbox ka koi bhi hissa galat ya adhoora ho to us step ka wo hissa None/0 ho jaata hai, crash nahi.
    """
    steps_out = []

    legs = route.get("legs") if isinstance(route, dict) else None

    for leg in legs if isinstance(legs, list) else []:
        steps = leg.get("steps") if isinstance(leg, dict) else None

        for step in steps if isinstance(steps, list) else []:
            if not isinstance(step, dict):
                continue

            maneuver = step.get("maneuver")
            maneuver = maneuver if isinstance(maneuver, dict) else {}

            location = maneuver.get("location")
            valid_location = _valid_point(location)

            distance = step.get("distance")
            duration = step.get("duration")
            name = step.get("name")
            exit_number = maneuver.get("exit")

            classes = set()
            intersections = step.get("intersections")

            for intersection in intersections if isinstance(intersections, list) else []:
                road_classes = (
                    intersection.get("classes") if isinstance(intersection, dict) else None
                )
                for road_class in road_classes if isinstance(road_classes, list) else []:
                    if isinstance(road_class, str):
                        classes.add(road_class)

            maneuver_type = maneuver.get("type")
            modifier = maneuver.get("modifier")

            steps_out.append({
                "type": maneuver_type if isinstance(maneuver_type, str) else None,
                "modifier": modifier if isinstance(modifier, str) else None,
                "name": name.strip() if isinstance(name, str) and name.strip() else None,
                "distance_m": (
                    round(distance)
                    if isinstance(distance, (int, float)) and not isinstance(distance, bool)
                    else 0
                ),
                "duration_s": (
                    round(duration)
                    if isinstance(duration, (int, float)) and not isinstance(duration, bool)
                    else 0
                ),
                "lng": location[0] if valid_location else None,
                "lat": location[1] if valid_location else None,
                "exit": (
                    exit_number
                    if isinstance(exit_number, int) and not isinstance(exit_number, bool)
                    else None
                ),
                "classes": sorted(classes),
            })

    return steps_out[:2000]


def format_routes(data, name_for_index, no_route_detail):
    """
    Mapbox ke routes ko frontend ke format mein badlo (wahi fields jo pehle the).
    Galat/adhoora route skip hota hai, crash nahi.
    """
    raw_routes = data.get("routes") if isinstance(data, dict) else None

    if (
        not isinstance(data, dict)
        or data.get("code") != "Ok"
        or not isinstance(raw_routes, list)
        or not raw_routes
    ):
        message = data.get("message") if isinstance(data, dict) else None
        raise HTTPException(
            status_code=404,
            detail=message if isinstance(message, str) and message else no_route_detail,
        )

    routes = []

    for route in raw_routes:
        if not isinstance(route, dict):
            continue

        geometry = route.get("geometry")
        distance = route.get("distance")
        duration = route.get("duration")

        if (
            not isinstance(geometry, dict)
            or not isinstance(distance, (int, float))
            or not isinstance(duration, (int, float))
        ):
            continue

        legs = route.get("legs")
        first_leg = legs[0] if isinstance(legs, list) and legs else None
        annotation = first_leg.get("annotation") if isinstance(first_leg, dict) else None
        congestion = annotation.get("congestion") if isinstance(annotation, dict) else None

        routes.append({
            "name": name_for_index(len(routes)),
            "distance": round(distance / 1000, 1),
            "duration": round(duration / 60),
            **build_toll_fields(route),
            "steps": extract_steps(route),
            "geometry": geometry,
            "congestion": congestion if isinstance(congestion, list) else [],
        })

    if not routes:
        raise HTTPException(status_code=404, detail=no_route_detail)

    return routes


# ---------------------------------------------------------------------------
# REQUEST MODELS (validation)
# ---------------------------------------------------------------------------
class RouteRequest(BaseModel):
    origin: str = Field(max_length=MAX_PLACE_NAME_LENGTH)
    destination: str = Field(max_length=MAX_PLACE_NAME_LENGTH)


class RerouteRequest(BaseModel):
    current_lng: float = Field(ge=-180, le=180)
    current_lat: float = Field(ge=-90, le=90)
    destination: str = Field(max_length=MAX_PLACE_NAME_LENGTH)


# ---------------------------------------------------------------------------
# ENDPOINTS
# ---------------------------------------------------------------------------
@app.get("/")
def home():
    return {"message": "SmartRoute AI Backend is running!"}


@app.post("/api/routes/reroute")
def reroute(request: RerouteRequest):
    destination = request.destination.strip()

    if not destination:
        raise HTTPException(
            status_code=400,
            detail="Destination is required.",
        )

    # Search wale hi get_coordinates se: wahi country=IN filter, wahi safe URL.
    end = get_coordinates(destination)

    data = fetch_directions(
        [request.current_lng, request.current_lat],
        end,
        20,
        "Mapbox Directions request failed.",
    )

    new_routes = format_routes(
        data,
        lambda index: (
            "Rerouted Fastest Route" if index == 0 else f"Rerouted Alternative {index}"
        ),
        "Naya route nahi mil saka.",
    )

    return {
        "routes": new_routes,
        "message": "Naya route calculate ho gaya.",
    }


@app.post("/api/routes/search")
def search_routes(request: RouteRequest):
    origin = request.origin.strip()
    destination = request.destination.strip()

    if not origin or not destination:
        raise HTTPException(
            status_code=400,
            detail="Origin and destination are required.",
        )

    start = get_coordinates(f"{origin}, India")
    end = get_coordinates(f"{destination}, India")

    data = fetch_directions(start, end, 30, "Mapbox Directions request failed.")

    routes = format_routes(
        data,
        lambda index: "Fastest Route" if index == 0 else f"Alternative Route {index}",
        "No driving route found.",
    )

    for index, route in enumerate(routes):
        logger.info(
            "Route %s: toll=%s, toll_points=%s, plazas=%s, amount=%s",
            index,
            route["toll"],
            route["toll_points"],
            [p["name"] for p in route["toll_plazas"]],
            route["toll_amount_inr"],
        )

    return {
        "origin": origin,
        "destination": destination,
        "routes": routes,
    }


# ---------------------------------------------------------------------------
# GHUMNE / KHANE KI JAGAH
# ---------------------------------------------------------------------------
class PlacesRequest(BaseModel):
    coordinates: list[list[float]]

    @field_validator("coordinates")
    @classmethod
    def check_coordinates(cls, value):
        if not 2 <= len(value) <= 50000:
            raise ValueError("coordinates mein 2 se 50000 points hone chahiye.")

        for point in value:
            if len(point) != 2:
                raise ValueError("Har point [longitude, latitude] hona chahiye.")

            lng, lat = point

            if not (math.isfinite(lng) and math.isfinite(lat)):
                raise ValueError("Coordinates valid number hone chahiye.")

            if not (-180 <= lng <= 180 and -90 <= lat <= 90):
                raise ValueError("Coordinates ki range galat hai.")

        return value


@app.post("/api/places/attractions")
def places_attractions(request: PlacesRequest):
    """Route ke aas-paas ghumne ki jagah (naam + photo), Wikipedia se."""
    try:
        places = find_attractions(request.coordinates)
    except PlacesError as error:
        raise HTTPException(status_code=502, detail=str(error))

    return {"places": places, "source": "Wikipedia"}


@app.post("/api/places/restaurants")
def places_restaurants(request: PlacesRequest):
    """Route ke aas-paas khane ki jagah, OpenStreetMap se (photo/rating nahi milti)."""
    try:
        places = find_restaurants(request.coordinates)
    except PlacesError as error:
        raise HTTPException(status_code=502, detail=str(error))

    return {"places": places, "source": "OpenStreetMap"}