"""The cities this install can serve, discovered from the extracts on disk.

Add one with `make data CITY=<geofabrik path>` and drop an entry in CITY_SPECS. A
city is only offered if its precomputed file is actually present, so a half-built
install degrades to whatever it does have rather than erroring at request time.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

# specific_yield is unshaded annual kWh per kWp: a property of latitude and climate.
# The money fields are still named *_eur for wire compatibility; the amounts are in
# each city's own currency, which `symbol` names.
CITY_SPECS: list[dict[str, Any]] = [
    {
        "id": "nyc",
        "label": "New York",
        "lat": 40.7295,
        "lng": -73.9965,
        "extracts": [
            "data/nyc-solar-walk.fgb",
            "data/nyc-solar-wide.fgb",
            "data/nyc-solar.fgb",
        ],
        # Full metro, no precomputed physics. Used wherever `extract` runs out.
        "raw": "data/nyc-buildings.fgb",
        "civic": "data/nyc-civic.csv",
        # Fixed UTM zone. OSMnx's estimate_utm_crs unions every geometry in the view
        # to find its centroid, which was 2.7 s of a wide request on its own.
        "crs": "EPSG:32618",       # UTM 18N
        "specific_yield": 1300.0,
        "currency": "USD",
        "symbol": "$",
        "budget_eur": 40_000_000.0,
    },
    {
        "id": "toronto",
        "label": "Toronto",
        "lat": 43.6532,
        "lng": -79.3832,
        "extracts": ["data/toronto-solar-walk.fgb", "data/toronto-solar.fgb"],
        "raw": "data/toronto-buildings.fgb",
        "civic": "data/toronto-civic.csv",
        "crs": "EPSG:32617",       # UTM 17N
        "specific_yield": 1150.0,
        "currency": "CAD",
        "symbol": "C$",
        "budget_eur": 25_000_000.0,
    },
    {
        "id": "hamburg",
        "label": "Hamburg",
        "lat": 53.5503,
        "lng": 9.9337,
        # buildings*.fgb are the original hand-built names; hamburg-* is what
        # `make data NAME=hamburg` writes. First one present wins.
        "extracts": [
            "data/hamburg-solar-walk.fgb",
            "data/buildings-solar.fgb",
            "data/hamburg-solar.fgb",
        ],
        "raw": "data/buildings.fgb",
        "civic": "data/hamburg-civic.csv",
        "crs": "EPSG:32632",       # UTM 32N
        "specific_yield": 950.0,
        "currency": "EUR",
        "symbol": "€",
        "budget_eur": 12_400_000.0,
    },
]


def available() -> list[dict[str, Any]]:
    """Cities with data, each pointed at the widest precomputed file it has.

    `wider` is written by a longer precompute run; when it appears, it simply takes
    over from the smaller study-area file on the next server start.
    """
    out = []
    for spec in CITY_SPECS:
        city = dict(spec)
        # First candidate that exists wins, so a freshly built model file takes over
        # from the older one without any config change.
        city["extract"] = next(
            (p for p in city.get("extracts", []) if Path(p).exists()),
            city.get("extracts", [""])[0],
        )
        if Path(city["extract"]).exists():
            out.append(city)
        elif city.get("raw") and Path(city["raw"]).exists():
            # Raw data but no precomputed physics yet: offer the city anyway and let
            # it compute per request. Slower, but a city with data should be usable
            # the moment its extract is built, not only once a batch job has run.
            city["extract"] = city["raw"]
            out.append(city)
    return out


def get(city_id: str | None) -> dict[str, Any]:
    """The requested city, or the first one that has data."""
    cities = available()
    if not cities:
        raise FileNotFoundError("no city extracts found — run `make data`")
    if city_id:
        for c in cities:
            if c["id"] == city_id:
                return c
    return cities[0]
