"""Which buildings are public estate.

A city can only put panels on roofs it owns or controls, so the allocator is held to
the public stock: town halls, schools, hospitals, libraries, depots. The test is about
who runs the building rather than what it looks like — a school is public estate, an
office block with a government tenant is not.

The table is built once per city by `scripts/build_civic.py` and joined on the OSM id
at request time. It lives outside buildings.fgb because the classification changes far
more often than the geometry does, and rebuilding it is seconds rather than a full
shadow precompute.
"""

from __future__ import annotations

import csv
from functools import lru_cache
from pathlib import Path
from typing import Any

# The first heading that matches wins, so the specific arm of government beats the
# generic "public building".
BUILDING_KIND = {
    "government": "government",
    "civic": "government",
    "public": "civic",
    "fire_station": "government",
    "school": "education",
    "university": "education",
    "college": "education",
    "kindergarten": "education",
    "hospital": "health",
}
AMENITY_KIND = {
    "townhall": "government",
    "courthouse": "government",
    "police": "government",
    "fire_station": "government",
    "prison": "government",
    "post_office": "government",
    "public_building": "government",
    "school": "education",
    "college": "education",
    "university": "education",
    "kindergarten": "education",
    "hospital": "health",
    "library": "civic",
    "community_centre": "civic",
    "social_facility": "civic",
    "arts_centre": "civic",
}
OFFICE_KIND = {"government": "government", "administrative": "government"}
# operator:type says outright who runs the place, and is the only signal that catches
# an unremarkable `building=yes` the council happens to own.
OPERATOR_KIND = {"government": "government", "public": "civic", "university": "education"}

KIND_ORDER = ("government", "education", "health", "civic")

LABELS = {
    "government": "Government",
    "education": "Education",
    "health": "Health",
    "civic": "Civic",
}


def classify(building: str, amenity: str, office: str, tags: dict[str, str]) -> str:
    """The heading this building falls under, or "" if it is not public estate."""
    kinds = {
        BUILDING_KIND.get(building, ""),
        AMENITY_KIND.get(amenity, ""),
        OFFICE_KIND.get(office, ""),
        OPERATOR_KIND.get(tags.get("operator:type", ""), ""),
        "government" if tags.get("government") else "",
        AMENITY_KIND.get(tags.get("amenity", ""), ""),
        OFFICE_KIND.get(tags.get("office", ""), ""),
    }
    for kind in KIND_ORDER:
        if kind in kinds:
            return kind
    return ""


@lru_cache(maxsize=8)
def table(path: str) -> dict[str, tuple[str, str]]:
    """id -> (kind, name) for one city. Small enough to hold whole: a few thousand rows."""
    if not path or not Path(path).exists():
        return {}
    with open(path, newline="", encoding="utf-8") as fh:
        return {
            row["id"]: (row["kind"], row.get("name", ""))
            for row in csv.DictReader(fh)
            if row.get("kind")
        }


def for_city(city: dict[str, Any] | None) -> dict[str, tuple[str, str]]:
    return table((city or {}).get("civic", ""))
