"""
Route par kaun-kaun se NHAI toll plaza padte hain, ye nikalta hai.
Plaza ki list (naam + location) data/toll_plazas.json se aati hai (2020 ka snapshot).
Rate data/toll_rates.json se aata hai, jo aap khud current rate se bharte ho.
"""
import json
from pathlib import Path

from geo import nearest_on_polyline

DATA_DIR = Path(__file__).parent / "data"

# Plaza route ki line se itne metres ke andar ho to "route par" maana jayega.
TOLL_MATCH_METRES = 200

# Route ke bounding box ke bahar itne degrees tak ke plaza bhi check hote hain (tez filter).
_BBOX_MARGIN_DEG = 0.01


def _read_json(filename, default):
    try:
        with open(DATA_DIR / filename, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def _load_plazas():
    data = _read_json("toll_plazas.json", {})
    plazas = data.get("plazas") if isinstance(data, dict) else None
    clean = []
    for p in plazas if isinstance(plazas, list) else []:
        if (
            isinstance(p, dict)
            and isinstance(p.get("name"), str)
            and isinstance(p.get("lat"), (int, float))
            and isinstance(p.get("lon"), (int, float))
        ):
            clean.append(p)
    return clean


PLAZAS = _load_plazas()


def load_rates():
    """Rates file har baar padhi jaati hai, to edit karne ke baad restart ki zaroorat nahi."""
    data = _read_json("toll_rates.json", {})
    rates = data.get("rates") if isinstance(data, dict) else None
    clean = {}
    for name, value in (rates.items() if isinstance(rates, dict) else []):
        # bool int ka subclass hota hai, use rate mat maano
        if isinstance(value, (int, float)) and not isinstance(value, bool) and value >= 0:
            clean[name] = value
    return clean


def plazas_on_route(coords, match_metres=TOLL_MATCH_METRES, plazas=None):
    """
    Route ke coordinates ([lng, lat] list) par padne wale plaza, route ke order mein.
    Har item: {"name", "lat", "lon", "distance_m"}
    """
    plazas = PLAZAS if plazas is None else plazas

    if not isinstance(coords, list) or len(coords) < 2:
        return []

    try:
        lngs = [c[0] for c in coords]
        lats = [c[1] for c in coords]
        min_lng, max_lng = min(lngs) - _BBOX_MARGIN_DEG, max(lngs) + _BBOX_MARGIN_DEG
        min_lat, max_lat = min(lats) - _BBOX_MARGIN_DEG, max(lats) + _BBOX_MARGIN_DEG
    except (TypeError, IndexError, ValueError):
        return []

    found = []
    for p in plazas:
        if not (min_lng <= p["lon"] <= max_lng and min_lat <= p["lat"] <= max_lat):
            continue
        distance, index = nearest_on_polyline(p["lon"], p["lat"], coords)
        if distance <= match_metres:
            found.append(
                {
                    "name": p["name"],
                    "lat": p["lat"],
                    "lon": p["lon"],
                    "distance_m": round(distance),
                    "_order": index,
                }
            )

    found.sort(key=lambda item: item["_order"])
    for item in found:
        del item["_order"]
    return found


def toll_cost(plazas_found, rates=None):
    """
    Plaza list se kul toll nikalo.
    Return: (amount_inr, complete)
      amount_inr -> jin plaza ka rate file mein hai unka jod (koi bhi rate na ho to None)
      complete   -> True sirf tab jab har plaza ka rate pata ho
    """
    if not plazas_found:
        return None, False

    rates = load_rates() if rates is None else rates
    known = [rates[p["name"]] for p in plazas_found if p["name"] in rates]

    if not known:
        return None, False

    return round(sum(known), 2), len(known) == len(plazas_found)