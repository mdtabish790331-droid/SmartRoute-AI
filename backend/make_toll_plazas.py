"""
Ek baar chalao: NHAI toll plaza ki list (naam + location) download karke data/toll_plazas.json banata hai.
Chalane ka tareeka (backend folder mein, venv active):   python make_toll_plazas.py
Source: github.com/ajitccdc/toll-plazas-india (NHAI ka 2020 ka snapshot). Purane rates jaan-boojhkar nahi liye.
"""
import json
import os

import requests

URL = (
    "https://raw.githubusercontent.com/ajitccdc/toll-plazas-india/"
    "master/data/30-06-2020/tolls-basic.json"
)

response = requests.get(URL, timeout=60)
response.raise_for_status()
items = response.json()

plazas, seen = [], set()

for item in items:
    lat, lon, name = item.get("lat"), item.get("lon"), item.get("name")

    # India ke andar ki valid location aur naam chahiye
    if not isinstance(name, str) or not name.strip():
        continue
    if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
        continue
    if not (6 <= lat <= 38 and 67 <= lon <= 99):
        continue

    key = (name.strip(), round(lat, 3), round(lon, 3))
    if key in seen:
        continue
    seen.add(key)

    plazas.append({"name": name.strip(), "lat": round(lat, 6), "lon": round(lon, 6)})

output = {
    "_info": (
        "NHAI toll plaza LOCATIONS (2020 snapshot). Source: "
        "github.com/ajitccdc/toll-plazas-india (scraped from NHAI Toll Information System). "
        "Purane rates jaan-boojhkar hata diye hain. Naye/band hue plaza is list mein galat ho sakte hain."
    ),
    "plazas": plazas,
}

os.makedirs("data", exist_ok=True)

with open(os.path.join("data", "toll_plazas.json"), "w", encoding="utf-8") as f:
    json.dump(output, f, ensure_ascii=False, indent=1)

print(f"Done: {len(plazas)} toll plaza data/toll_plazas.json mein likh diye.")