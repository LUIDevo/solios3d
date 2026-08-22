"""Matrix mode: per-building solar and shade model over real OSM footprints.

Heights are read from OSM (`building:levels` plus `roof:levels`) and drive both
halves of the model, not just the extrusion:

  * cooling  — each building's shadow is swept geometrically from its real height
               at a design hour and intersected with the street space it falls on.
  * yield    — a roof loses output to the shadows of taller neighbours, computed
               at three hours from the height difference between them.

What is still coarse: a flat specific-yield figure stands in for an irradiance
model, roof pitch and orientation are ignored, and shadows from one building onto
another's street shade are attributed to both.
"""

from __future__ import annotations

import math
import threading
from collections import OrderedDict
from datetime import datetime, timezone
from typing import Any

import numpy as np
import osmnx as ox
import shapely
from shapely.affinity import translate
from shapely.geometry import box

from app.config import get_settings
from app.services.graph import GraphError

_settings = get_settings()

# --- building geometry -------------------------------------------------------
STOREY_HEIGHT_M = 3.2
ROOF_STOREY_HEIGHT_M = 2.4
DEFAULT_STOREYS = 4.0
MIN_HEIGHT_M = 3.0

# --- solar / financial constants (documented placeholders) -------------------
USABLE_ROOF_FRACTION = 0.65      # setbacks, plant, access
PANEL_DENSITY_KWP_M2 = 0.20      # ~200 W per usable m²
SPECIFIC_YIELD_KWH_KWP = 950.0   # northern Germany, unshaded
CAPEX_EUR_PER_KWP = 1400.0       # large roof; small roofs cost more, see below
SMALL_ROOF_COST_PREMIUM = 0.35
MIN_ROOF_AREA_M2 = 60.0          # below this a rooftop array is not worth mobilising
MAX_COOLING_C = 0.45             # cooling attributed to the best-shaded building
SHADOW_BAND_M = 8.0              # width of the height bands the shading pass batches
MAX_SHADOW_BANDS = 24
MIN_SHADOW_REACH_M = 2.0         # ignore casters barely taller than the roof below
LEVELS = 5                       # display bands

# Design moments, local clock, mid-July.
DESIGN_DATE = (2026, 7, 15)
COOLING_HOUR = 15                # peak urban-heat-island hour
YIELD_HOURS = (9, 12, 15)

_cache: OrderedDict[tuple, dict] = OrderedDict()
_lock = threading.Lock()


def _first_number(value: Any, fallback: float) -> float:
    try:
        n = float(str(value).split(";")[0].replace(",", ".").strip(" m"))
        return n if 0 <= n < 200 else fallback
    except (TypeError, ValueError):
        return fallback


def solar_position(lat: float, lng: float, when: datetime) -> tuple[float, float]:
    """Solar altitude and azimuth in degrees (NOAA's low-precision algorithm)."""
    doy = when.timetuple().tm_yday
    hour = when.hour + when.minute / 60
    g = 2 * math.pi / 365 * (doy - 1 + (hour - 12) / 24)

    eqtime = 229.18 * (
        0.000075 + 0.001868 * math.cos(g) - 0.032077 * math.sin(g)
        - 0.014615 * math.cos(2 * g) - 0.040849 * math.sin(2 * g)
    )
    decl = (
        0.006918 - 0.399912 * math.cos(g) + 0.070257 * math.sin(g)
        - 0.006758 * math.cos(2 * g) + 0.000907 * math.sin(2 * g)
        - 0.002697 * math.cos(3 * g) + 0.00148 * math.sin(3 * g)
    )
    true_solar = (hour * 60 + eqtime + 4 * lng) % 1440
    hour_angle = math.radians(true_solar / 4 - 180)

    phi = math.radians(lat)
    cos_zenith = math.sin(phi) * math.sin(decl) + math.cos(phi) * math.cos(decl) * math.cos(hour_angle)
    zenith = math.acos(max(-1.0, min(1.0, cos_zenith)))
    altitude = 90 - math.degrees(zenith)

    denom = math.sin(zenith) * math.cos(phi)
    cos_az = (math.sin(decl) - math.sin(phi) * cos_zenith) / denom if abs(denom) > 1e-9 else 0.0
    azimuth = math.degrees(math.acos(max(-1.0, min(1.0, cos_az))))
    if hour_angle > 0:
        azimuth = 360 - azimuth
    return altitude, azimuth


def _shadow_offset(height: float, altitude_deg: float, azimuth_deg: float) -> tuple[float, float]:
    """Ground offset of the shadow tip, in projected metres (x east, y north)."""
    if altitude_deg <= 1:
        return 0.0, 0.0
    length = height / math.tan(math.radians(altitude_deg))
    bearing = math.radians(azimuth_deg + 180)  # shadows fall away from the sun
    return length * math.sin(bearing), length * math.cos(bearing)


def _sweep(geom, dx: float, dy: float):
    """The ground shadow a footprint sweeps as it is projected away from the sun.

    Taken as the convex hull of the footprint and its translated copy, which is exact
    for a convex footprint and slightly generous for an L-shaped one.
    """
    if dx == 0 and dy == 0:
        return geom
    return shapely.convex_hull(shapely.union_all([geom, translate(geom, dx, dy)]))


def _quantise(values: np.ndarray) -> np.ndarray:
    out = np.zeros(len(values), dtype=int)
    positive = values > 0
    if not positive.any():
        return out
    edges = np.quantile(values[positive], np.linspace(0, 1, LEVELS + 1)[1:-1])
    out[positive] = np.searchsorted(edges, values[positive], side="right") + 1
    return out


def _share(values: np.ndarray) -> np.ndarray:
    total = values.sum()
    return values / total if total > 0 else np.zeros_like(values, dtype=float)


BBOX_SNAP_DEG = 0.0015           # ~100 m; panning less than this reuses the cache


def _snap_bbox(bbox: tuple[float, float, float, float]) -> tuple[float, float, float, float]:
    """Round a viewport out to a fixed grid so small pans stay on one cache entry."""
    west, south, east, north = bbox
    return (
        math.floor(west / BBOX_SNAP_DEG) * BBOX_SNAP_DEG,
        math.floor(south / BBOX_SNAP_DEG) * BBOX_SNAP_DEG,
        math.ceil(east / BBOX_SNAP_DEG) * BBOX_SNAP_DEG,
        math.ceil(north / BBOX_SNAP_DEG) * BBOX_SNAP_DEG,
    )


def build_matrix(
    lat: float,
    lng: float,
    dist: int = 900,
    budget_eur: float = 12_400_000.0,
    weight: float = 0.6,
    bbox: tuple[float, float, float, float] | None = None,
) -> dict[str, Any]:
    dist = min(dist, _settings.max_dist_m)
    if bbox is not None:
        bbox = _snap_bbox(bbox)
        key = ("bbox",) + tuple(round(v, 4) for v in bbox)
    else:
        key = ("point", round(lat, 3), round(lng, 3), dist)
    with _lock:
        cached = _cache.get(key)
    if cached is None:
        cached = _load_buildings(lat, lng, dist, bbox)
        with _lock:
            _cache[key] = cached
            _cache.move_to_end(key)
            while len(_cache) > _settings.graph_cache_size:
                _cache.popitem(last=False)
    return _allocate(cached, budget_eur, weight)


def _load_buildings(
    lat: float, lng: float, dist: int, bbox: tuple[float, float, float, float] | None = None
) -> dict[str, Any]:
    try:
        if bbox is not None:
            gdf = ox.features.features_from_bbox(bbox, tags={"building": True})
        else:
            gdf = ox.features.features_from_point((lat, lng), tags={"building": True}, dist=dist)
    except Exception as exc:
        raise GraphError(f"could not load buildings here: {exc}") from exc

    gdf = gdf[gdf.geometry.geom_type.isin(["Polygon", "MultiPolygon"])]
    if gdf.empty:
        raise GraphError("no mapped buildings in this area")
    if len(gdf) > _settings.max_buildings:
        # The shadow pass grows faster than linearly; refuse rather than hang.
        raise GraphError(
            f"{len(gdf):,} buildings in view, over the {_settings.max_buildings:,} limit. Zoom in."
        )

    # The sun is computed for the centre of whatever was actually loaded.
    if bbox is not None:
        lng, lat = (bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2

    projected = ox.projection.project_gdf(gdf)
    crs = projected.crs
    # Building parts arrive as MultiPolygons; model the dominant part.
    def _largest(g):
        return max(g.geoms, key=lambda part: part.area) if g.geom_type == "MultiPolygon" else g

    geoms = np.array([_largest(g).simplify(0.4, preserve_topology=True) for g in projected.geometry])

    storeys = np.array([_first_number(v, DEFAULT_STOREYS)
                        for v in projected.get("building:levels", [None] * len(projected))])
    roof_storeys = np.array([_first_number(v, 0.0)
                             for v in projected.get("roof:levels", [None] * len(projected))])
    explicit = np.array([_first_number(v, 0.0)
                         for v in projected.get("height", [None] * len(projected))])

    height = np.where(
        explicit > 0,
        explicit,
        storeys * STOREY_HEIGHT_M + roof_storeys * ROOF_STOREY_HEIGHT_M,
    )
    height = np.maximum(height, MIN_HEIGHT_M)

    area = shapely.area(geoms)
    perimeter = shapely.length(geoms)

    # --- cooling: real shadows on the street at the design hour ---------------
    when = datetime(*DESIGN_DATE, COOLING_HOUR, tzinfo=timezone.utc)
    altitude, azimuth = solar_position(lat, lng, when)

    footprint_union = shapely.union_all(geoms)
    study = box(*shapely.bounds(footprint_union))
    street = study.difference(footprint_union)

    shadows = np.array([_sweep(g, *_shadow_offset(h, altitude, azimuth))
                        for g, h in zip(geoms, height)], dtype=object)
    street_shade_m2 = shapely.area(shapely.intersection(shadows, street))

    # --- yield: how much of each roof its taller neighbours shade -------------
    # Batched by height band rather than per pair: for each band, project every
    # taller building's shadow down to that band's roof level once, union it, and
    # intersect the whole band at once. Pairwise was O(n²) and took ~45 s.
    # Fixed-width bands, not quantiles: an equal-count top band spanned 25-80 m, so a
    # 80 m roof was tested against its band's 35 m mean and came out fully shadowed.
    floor = float(height.min())
    band_count = int(min(MAX_SHADOW_BANDS, max(1, math.ceil((height.max() - floor) / SHADOW_BAND_M))))
    band_width = max((height.max() - floor) / band_count, 0.1)
    band_of = np.clip(((height - floor) / band_width).astype(int), 0, band_count - 1)

    shaded_fraction = np.zeros(len(geoms))
    for hour in YIELD_HOURS:
        alt, az = solar_position(lat, lng, datetime(*DESIGN_DATE, hour, tzinfo=timezone.utc))
        if alt <= 3:
            continue
        for band in range(band_count):
            members = np.flatnonzero(band_of == band)
            if members.size == 0:
                continue
            roof_level = float(height[members].mean())
            # A caster whose shadow reaches less than a couple of metres past its own
            # wall can only clip a sliver off a neighbour it already abuts. Skipping
            # those halves the work for about half a point of mean shading.
            reach = (height - roof_level) / math.tan(math.radians(alt))
            casters = np.flatnonzero(reach >= MIN_SHADOW_REACH_M)
            if casters.size == 0:
                continue
            # A sweep contains the footprint it started from, so a caster would
            # otherwise shade its own roof. Drop each caster's own footprint.
            shadow = shapely.union_all([
                shapely.difference(
                    _sweep(geoms[j], *_shadow_offset(float(height[j] - roof_level), alt, az)),
                    geoms[j],
                )
                for j in casters
            ])
            covered = shapely.area(shapely.intersection(geoms[members], shadow))
            shaded_fraction[members] += (
                np.minimum(1.0, covered / np.maximum(area[members], 1e-9)) / len(YIELD_HOURS)
            )

    usable_area = area * USABLE_ROOF_FRACTION
    capacity_kwp = usable_area * PANEL_DENSITY_KWP_M2
    specific_yield = SPECIFIC_YIELD_KWH_KWP * (1.0 - shaded_fraction)
    yield_mwh = capacity_kwp * specific_yield / 1000.0

    # Mobilising a small roof costs more per kWp than a large one.
    size = np.clip(area / max(np.quantile(area, 0.95), 1e-9), 0.0, 1.0)
    capital_eur = capacity_kwp * CAPEX_EUR_PER_KWP * (1.0 + SMALL_ROOF_COST_PREMIUM * (1.0 - size))

    eligible = area >= MIN_ROOF_AREA_M2
    cooling_c = (street_shade_m2 / max(street_shade_m2.max(), 1e-9)) * MAX_COOLING_C

    import geopandas as gpd

    latlng = gpd.GeoSeries(geoms, crs=crs).to_crs("EPSG:4326")
    rings = [
        [[round(x, 6), round(y, 6)] for x, y in g.exterior.coords]
        for g in latlng.geometry
    ]

    names = [
        str(n) if isinstance(n, str) else ""
        for n in projected.get("addr:street", [""] * len(projected))
    ]
    numbers = [
        str(n) if isinstance(n, str) else ""
        for n in projected.get("addr:housenumber", [""] * len(projected))
    ]
    labels = [
        (f"{s} {h}".strip() if s or h else f"Building {i + 1}")
        for i, (s, h) in enumerate(zip(names, numbers))
    ]

    return {
        "rings": rings,
        "labels": labels,
        "height": height,
        "area": area,
        "perimeter": perimeter,
        "storeys": storeys,
        "shaded_fraction": shaded_fraction,
        "capacity_kwp": capacity_kwp,
        "yield_mwh": yield_mwh,
        "capital_eur": capital_eur,
        "street_shade_m2": street_shade_m2,
        "cooling_c": cooling_c,
        "eligible": eligible,
        "sun": {"altitude": round(altitude, 1), "azimuth": round(azimuth, 1), "hour": COOLING_HOUR},
    }


def _allocate(b: dict[str, Any], budget_eur: float, weight: float) -> dict[str, Any]:
    eligible = b["eligible"]
    yield_share = _share(np.where(eligible, b["yield_mwh"], 0.0))
    shade_share = _share(np.where(eligible, b["street_shade_m2"], 0.0))
    capital = b["capital_eur"]

    # Each objective's efficiency per euro, each rescaled to 0..1 before weighting.
    # Weighting first and dividing after let the cheaper objective win at every
    # setting: shade per euro simply outscales yield per euro, so a 60/40 slider
    # still bought almost nothing but shade.
    def _per_euro(share: np.ndarray) -> np.ndarray:
        eff = np.divide(share, capital, out=np.zeros_like(share), where=capital > 0)
        # Rescale on the 95th percentile, not the max: one freak roof would otherwise
        # set the scale for its whole objective and flatten the other one.
        top = np.quantile(eff[eff > 0], 0.95) if (eff > 0).any() else 0.0
        return np.clip(eff / top, 0.0, 1.5) if top > 0 else eff

    value_per_euro = weight * _per_euro(yield_share) + (1 - weight) * _per_euro(shade_share)

    selected = np.zeros(len(value_per_euro), dtype=bool)
    spent = 0.0
    for i in np.argsort(-value_per_euro):
        if not eligible[i] or capital[i] <= 0 or value_per_euro[i] <= 0:
            continue
        if spent + capital[i] > budget_eur:
            continue
        selected[i] = True
        spent += float(capital[i])

    power_led = weight * _per_euro(yield_share) >= (1 - weight) * _per_euro(shade_share)
    channel = np.where(power_led, "power", "cooling")
    level = np.where(power_led, _quantise(b["yield_mwh"]), _quantise(b["street_shade_m2"]))

    features = []
    for i, ring in enumerate(b["rings"]):
        features.append({
            "type": "Feature",
            "geometry": {"type": "Polygon", "coordinates": [ring]},
            "properties": {
                "id": b["labels"][i],
                "height_m": round(float(b["height"][i]), 1),
                "storeys": int(b["storeys"][i]),
                "roof_area_m2": round(float(b["area"][i])),
                "channel": str(channel[i]),
                "level": int(level[i]),
                "selected": bool(selected[i]),
                "eligible": bool(eligible[i]),
                "roof_shaded_pct": round(float(b["shaded_fraction"][i]) * 100),
                "capacity_kwp": round(float(b["capacity_kwp"][i]), 1),
                "yield_mwh": round(float(b["yield_mwh"][i]), 1),
                "street_shade_m2": round(float(b["street_shade_m2"][i])),
                "cooling_c": -round(float(b["cooling_c"][i]), 2),
                "capital_eur": round(float(b["capital_eur"][i])),
            },
        })

    picked = selected
    summary = {
        "buildings_total": int(len(selected)),
        "buildings_eligible": int(eligible.sum()),
        "roofs_selected": int(picked.sum()),
        "capacity_kwp": round(float(b["capacity_kwp"][picked].sum()), 1),
        "yield_gwh": round(float(b["yield_mwh"][picked].sum()) / 1000.0, 2),
        "street_shade_ha": round(float(b["street_shade_m2"][picked].sum()) / 10_000.0, 2),
        "cooling_c": -round(float(b["cooling_c"][picked].max()) if picked.any() else 0.0, 2),
        "mean_roof_shading_pct": round(float(b["shaded_fraction"][picked].mean() * 100) if picked.any() else 0.0),
        "capital_eur": round(float(b["capital_eur"][picked].sum())),
        "budget_eur": round(budget_eur),
        "budget_used": round(float(b["capital_eur"][picked].sum()) / budget_eur * 100, 1) if budget_eur else 0.0,
        "sun": b["sun"],
    }
    return {"geojson": {"type": "FeatureCollection", "features": features}, "summary": summary}
