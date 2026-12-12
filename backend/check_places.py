"""
Diagnostic script: apne computer par chalao taaki saaf dikhe ki Wikipedia aur OpenStreetMap
se kya jawab aa raha hai. (Backend band ya chalu, dono mein chal sakti hai.)

Chalane ka tareeka (backend folder mein, venv active):   python check_places.py
"""
import requests

import places

# Bardhaman ke aas-paas ka point (latitude, longitude). Chaho to badal ke dusra shehar try karo.
LAT, LON = 23.2324, 87.8615

print("=== 1. Wikipedia: is point ke aas-paas ke pages ===")
try:
    pages = places._wiki_nearby(LAT, LON)
except Exception as error:  # noqa: BLE001 - diagnostic script hai, har error dikhao
    print("FAIL:", type(error).__name__, error)
    pages = []

print("Total pages mile:", len(pages))
kept = 0

for page in pages:
    parsed = places._parse_wiki_page(page)
    if not parsed:
        continue

    ok = places.is_tourist_place(
        parsed["name"], parsed["description"], has_photo=bool(parsed["photo_url"])
    )
    kept += 1 if ok else 0
    mark = "RAKHA  " if ok else "hataya "
    photo = "photo=haan" if parsed["photo_url"] else "photo=nahi"
    print(f'  {mark} {parsed["name"][:38]:38} | {str(parsed["description"])[:48]:48} | {photo}')

print("Ghumne layak maane gaye:", kept)

print()
print("=== 2. OpenStreetMap (Overpass) servers ===")
query = (
    '[out:json][timeout:25];'
    'nwr["amenity"~"^(restaurant|fast_food)$"]["name"](23.20,87.83,23.26,87.90);'
    "out center 5;"
)

for url in places.OVERPASS_URLS:
    print(url)
    try:
        response = requests.post(
            url,
            data={"data": query},
            headers={"User-Agent": places.USER_AGENT},
            timeout=35,
            allow_redirects=False,
        )
    except requests.RequestException as error:
        print("   FAIL:", type(error).__name__, error)
        continue

    print("   HTTP status:", response.status_code)

    if 300 <= response.status_code < 400:
        print("   REDIRECT ho raha hai ->", response.headers.get("Location"))
        continue

    try:
        data = response.json()
    except ValueError:
        print("   JSON nahi mila. Jawab ka shuruaati hissa:", response.text[:200].replace("\n", " "))
        continue

    elements = data.get("elements", []) if isinstance(data, dict) else []
    print("   restaurant mile:", len(elements))
    if isinstance(data, dict) and data.get("remark"):
        print("   server ka remark:", str(data["remark"])[:200])
    for element in elements[:3]:
        print("     -", (element.get("tags") or {}).get("name"))

print()
print("Natija kaise padhein:")
print(" - Section 1 mein 'RAKHA' wali jagah dikhe to Wikipedia + filter theek hai.")
print(" - Section 2 mein HTTP 200 aur restaurant mile > 0 aaye to OpenStreetMap theek hai.")
print(" - HTTP 429 = bahut zyada requests (thodi der ruko), 504 = server busy.")