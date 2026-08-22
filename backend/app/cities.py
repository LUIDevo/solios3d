"""The cities this install can serve, discovered from the extracts on disk.

Add one with `make data CITY=<geofabrik path>` and drop an entry in CITY_SPECS. A
city is only offered if its precomputed file is actually present, so a half-built
install degrades to whatever it does have rather than erroring at request time.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

# specific_yield is unshaded annual kWh per kWp: a property of latitude and climate.
CITY_SPECS: list[dict[str, Any]] = [
    {
        "id": "nyc",
        "label": "New York",
        "lat": 40.7295,
        "lng": -73.9965,
        "extract": "data/nyc-solar.fgb",
        "specific_yield": 1300.0,
        "budget_eur": 40_000_000.0,
    },
    {
        "id": "hamburg",
        "label": "Hamburg",
        "lat": 53.5503,
        "lng": 9.9337,
        "extract": "data/buildings-solar.fgb",
        "specific_yield": 950.0,
        "budget_eur": 12_400_000.0,
    },
]


def available() -> list[dict[str, Any]]:
    return [c for c in CITY_SPECS if Path(c["extract"]).exists()]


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
