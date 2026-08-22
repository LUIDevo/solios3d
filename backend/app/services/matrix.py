"""Matrix mode: quantised cell grid over OSM building footprints.

Every roof metric here is a transparent placeholder for a real model. Yield comes
from footprint area and a flat specific-yield figure, not from irradiance; cooling
comes from facade area, not from a shadow simulation. The shapes of the numbers are
right, the numbers themselves are not survey grade.
"""

from __future__ import annotations

import math
import threading
from collections import OrderedDict
from typing import Any

import numpy as np
import osmnx as ox
from shapely.geometry import Polygon

from app.config import get_settings
from app.services.graph import GraphError

_settings = get_settings()

# --- model constants (documented placeholders) -------------------------------
USABLE_ROOF_FRACTION = 0.65      # setbacks, plant, shading by own superstructure
PANEL_DENSITY_KWP_M2 = 0.20      # ~200 W per usable m² for current modules
SPECIFIC_YIELD_KWH_KWP = 950.0   # northern Germany, south-facing, per kWp per year
CAPEX_EUR_PER_KWP = 1400.0       # commercial rooftop, install included, on a large roof
SHADING_YIELD_PENALTY = 0.18     # worst inter-building shading vs an open roof
SMALL_ROOF_COST_PREMIUM = 0.35   # many small roofs cost more per kWp than one large one
STOREY_HEIGHT_M = 3.2
DEFAULT_STOREYS = 4.0
MAX_COOLING_C = 0.45             # cooling attributed to the best-shaded cell
LEVELS = 5                       # quantisation bands, as a contribution graph
CELL_GUTTER = 0.07               # share of the cell left empty, so prisms read apart

_cache: OrderedDict[tuple, dict] = OrderedDict()
_lock = threading.Lock()


def _storeys(value: Any) -> float:
    try:
        n = float(str(value).split(";")[0])
        return n if 0 < n < 200 else DEFAULT_STOREYS
    except (TypeError, ValueError):
        return DEFAULT_STOREYS


def _quantise(values: np.ndarray) -> np.ndarray:
    """Map positive values onto bands 1..LEVELS by quantile; zeros stay 0."""
    out = np.zeros(len(values), dtype=int)
    positive = values > 0
    if not positive.any():
        return out
    edges = np.quantile(values[positive], np.linspace(0, 1, LEVELS + 1)[1:-1])
    out[positive] = np.searchsorted(edges, values[positive], side="right") + 1
    return out


def _norm(values: np.ndarray) -> np.ndarray:
    span = values.max() - values.min()
    if span <= 0:
        return np.zeros_like(values, dtype=float)
    return (values - values.min()) / span


def _rank(values: np.ndarray) -> np.ndarray:
    """Percentile rank in 0..1. Yield is heavy-tailed and facade area is not, so
    comparing the two on a min-max scale would hand almost every cell to cooling."""
    if len(values) == 0:
        return values.astype(float)
    order = values.argsort()
    ranks = np.empty(len(values), dtype=float)
    ranks[order] = np.arange(len(values), dtype=float)
    return ranks / max(len(values) - 1, 1)


def _share(values: np.ndarray) -> np.ndarray:
    """Each cell's share of the district total, so the term is additive."""
    total = values.sum()
    return values / total if total > 0 else np.zeros_like(values, dtype=float)


def _cell_label(col: int, row: int) -> str:
    letters = ""
    n = col
    while True:
        letters = chr(ord("A") + n % 26) + letters
        n = n // 26 - 1
        if n < 0:
            break
    return f"{row + 1:02d}-{letters}"


def build_matrix(
    lat: float,
    lng: float,
    dist: int = 1200,
    cell_m: int = 110,
    budget_eur: float = 12_400_000.0,
    weight: float = 0.6,
) -> dict[str, Any]:
    """Aggregate buildings into a grid, score each cell, then fill the budget."""
    dist = min(dist, _settings.max_dist_m)
    key = (round(lat, 3), round(lng, 3), dist, cell_m)

    with _lock:
        cached = _cache.get(key)
    if cached is None:
        cached = _load_cells(lat, lng, dist, cell_m)
        with _lock:
            _cache[key] = cached
            _cache.move_to_end(key)
            while len(_cache) > _settings.graph_cache_size:
                _cache.popitem(last=False)

    return _allocate(cached, budget_eur, weight)


def _load_cells(lat: float, lng: float, dist: int, cell_m: int) -> dict[str, Any]:
    """The expensive half: download footprints and bin them into cells."""
    try:
        gdf = ox.features.features_from_point((lat, lng), tags={"building": True}, dist=dist)
    except Exception as exc:
        raise GraphError(f"could not load buildings here: {exc}") from exc

    gdf = gdf[gdf.geometry.geom_type.isin(["Polygon", "MultiPolygon"])]
    if gdf.empty:
        raise GraphError("no mapped buildings in this area")

    projected = ox.projection.project_gdf(gdf)
    crs = projected.crs
    geom = projected.geometry
    area = geom.area.to_numpy()
    perimeter = geom.length.to_numpy()
    storeys = np.array([_storeys(v) for v in projected.get("building:levels", [None] * len(projected))])

    centroids = geom.centroid
    cx = centroids.x.to_numpy()
    cy = centroids.y.to_numpy()

    # Anchor the grid on the projected centre so cells are stable between calls.
    origin_x = math.floor(cx.min() / cell_m) * cell_m
    origin_y = math.floor(cy.min() / cell_m) * cell_m
    col = ((cx - origin_x) // cell_m).astype(int)
    row = ((cy - origin_y) // cell_m).astype(int)

    keys, inverse = np.unique(np.stack([col, row], axis=1), axis=0, return_inverse=True)
    n_cells = len(keys)

    roofs = np.bincount(inverse, minlength=n_cells)
    roof_area = np.bincount(inverse, weights=area, minlength=n_cells)
    facade = np.bincount(inverse, weights=perimeter * storeys * STOREY_HEIGHT_M, minlength=n_cells)

    capacity_kwp = roof_area * USABLE_ROOF_FRACTION * PANEL_DENSITY_KWP_M2

    # The two objectives have to pull against each other or the slider means nothing.
    # Dense, tall blocks shade the street (cooling) and also shade each other's roofs
    # (less yield per kWp), while big open roofs are cheap per kWp and well lit.
    cell_area_m2 = float(cell_m * cell_m)
    facade_density = _norm(np.divide(facade, cell_area_m2))
    mean_roof = _norm(np.divide(roof_area, np.maximum(roofs, 1)))

    specific_yield = SPECIFIC_YIELD_KWH_KWP * (1.0 - SHADING_YIELD_PENALTY * facade_density)
    capex_per_kwp = CAPEX_EUR_PER_KWP * (1.0 + SMALL_ROOF_COST_PREMIUM * (1.0 - mean_roof))

    yield_mwh = capacity_kwp * specific_yield / 1000.0
    capital_eur = capacity_kwp * capex_per_kwp

    # Shade is optimised as an additive physical quantity (facade area standing over
    # the street). The °C figure is a display scaling of the same number, so summing
    # cells stays meaningful while the label stays readable.
    shade_m2 = facade
    cooling_c = facade_density * MAX_COOLING_C

    inset = cell_m * CELL_GUTTER
    polygons = [
        Polygon.from_bounds(
            origin_x + c * cell_m + inset, origin_y + r * cell_m + inset,
            origin_x + (c + 1) * cell_m - inset, origin_y + (r + 1) * cell_m - inset,
        )
        for c, r in keys
    ]
    import geopandas as gpd

    cells = gpd.GeoDataFrame(geometry=polygons, crs=crs).to_crs("EPSG:4326")
    coords = [list(p.exterior.coords) for p in cells.geometry]

    return {
        "coords": coords,
        "labels": [_cell_label(int(c), int(r)) for c, r in keys],
        "roofs": roofs,
        "roof_area": roof_area,
        "capacity_kwp": capacity_kwp,
        "yield_mwh": yield_mwh,
        "capital_eur": capital_eur,
        "cooling_c": cooling_c,
        "shade_m2": shade_m2,
        "yield_level": _quantise(yield_mwh),
        "shade_level": _quantise(cooling_c),
        "cell_m": cell_m,
    }


def _allocate(cells: dict[str, Any], budget_eur: float, weight: float) -> dict[str, Any]:
    """Greedy fill: best score per euro first, stop at the budget."""
    # Each objective as a share of the district total, so the two are additive and
    # directly comparable, and so the weight means what the label says it means.
    yield_share = _share(cells["yield_mwh"])
    shade_share = _share(cells["shade_m2"])
    score = weight * yield_share + (1 - weight) * shade_share
    capital = cells["capital_eur"]
    value_per_euro = np.divide(score, capital, out=np.zeros_like(score), where=capital > 0)

    selected = np.zeros(len(score), dtype=bool)
    spent = 0.0
    for i in np.argsort(-value_per_euro):
        if capital[i] <= 0:
            continue
        if spent + capital[i] > budget_eur:
            continue
        selected[i] = True
        spent += float(capital[i])

    # A cell shows the channel it was chosen for, at that channel's band.
    power_led = weight * yield_share >= (1 - weight) * shade_share
    channel = np.where(power_led, "power", "cooling")
    # Every cell keeps its band: the field shows potential, `selected` shows the pick.
    level = np.where(power_led, cells["yield_level"], cells["shade_level"])

    features = []
    for i, ring in enumerate(cells["coords"]):
        features.append({
            "type": "Feature",
            "geometry": {"type": "Polygon", "coordinates": [ring]},
            "properties": {
                "id": cells["labels"][i],
                "channel": str(channel[i]),
                "level": int(level[i]),
                "selected": bool(selected[i]),
                "roofs": int(cells["roofs"][i]),
                "roof_area_m2": round(float(cells["roof_area"][i])),
                "capacity_kwp": round(float(cells["capacity_kwp"][i]), 1),
                "yield_mwh": round(float(cells["yield_mwh"][i]), 1),
                "cooling_c": -round(float(cells["cooling_c"][i]), 2),
                "capital_eur": round(float(cells["capital_eur"][i])),
            },
        })

    picked = selected
    summary = {
        "cells_total": int(len(selected)),
        "cells_selected": int(picked.sum()),
        "roofs_selected": int(cells["roofs"][picked].sum()),
        "capacity_kwp": round(float(cells["capacity_kwp"][picked].sum()), 1),
        "yield_gwh": round(float(cells["yield_mwh"][picked].sum()) / 1000.0, 2),
        "cooling_c": -round(float(cells["cooling_c"][picked].max()) if picked.any() else 0.0, 2),
        "capital_eur": round(float(cells["capital_eur"][picked].sum())),
        "budget_eur": round(budget_eur),
        "budget_used": round(float(cells["capital_eur"][picked].sum()) / budget_eur * 100, 1) if budget_eur else 0.0,
        "cell_m": cells["cell_m"],
    }
    return {"geojson": {"type": "FeatureCollection", "features": features}, "summary": summary}
