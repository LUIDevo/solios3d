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
from functools import lru_cache
import threading
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
from typing import Any

from pathlib import Path

import numpy as np
import osmnx as ox
import shapely
from shapely import STRtree
from shapely.geometry import box

from app.cities import get as get_city
from app.config import get_settings
from app.services import civic
from app.services.graph import GraphError

_settings = get_settings()

# Overpass is a shared public service that limits by IP (its status endpoint reports
# two slots for us), so never run two downloads at once. Note: do NOT change
# ox.settings.requests_timeout to bound the hang — the value is interpolated into the
# Overpass QL query text, which is what the on-disk cache is keyed on, so touching it
# silently invalidates every cached response.
_download_lock = threading.Lock()

# --- building geometry -------------------------------------------------------
STOREY_HEIGHT_M = 3.2
ROOF_STOREY_HEIGHT_M = 2.4
DEFAULT_STOREYS = 4.0
MIN_HEIGHT_M = 3.0
MAX_HEIGHT_M = 900.0             # taller than any building; only rejects junk tags

# --- solar / financial constants (documented placeholders) -------------------
USABLE_ROOF_FRACTION = 0.65      # setbacks, plant, access
PANEL_DENSITY_KWP_M2 = 0.20      # ~200 W per usable m²
# City-specific: northern Germany ~950, New York ~1300. Set IGNITION_SPECIFIC_YIELD.
SPECIFIC_YIELD_KWH_KWP = _settings.specific_yield
CAPEX_EUR_PER_KWP = 1400.0       # large roof; small roofs cost more, see below
SMALL_ROOF_COST_PREMIUM = 0.35
MIN_ROOF_AREA_M2 = 60.0          # below this a rooftop array is not worth mobilising
MAX_COOLING_C = 0.45             # legacy scale, for extracts without walkway data
# Pedestrian heat relief at the 95th-percentile shader. Street-level shading studies
# put mid-afternoon relief from built shade in the region of a degree; this is the
# scale factor that turns weighted shade-hours into something a planner can read.
HEAT_RELIEF_MAX_C = 1.2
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
# The region currently under the viewport. It is pinned in the cache so a panning
# session never evicts the very region it is looking at, which would force a cold
# recompute on the next frame. Refreshed on every hit or load in get_region().
_active_key: tuple | None = None


def _first_number(value: Any, fallback: float, limit: float = 200.0) -> float:
    """First number out of an OSM tag, rejecting nonsense above `limit`.

    The limit has to differ by tag. 200 is a sane ceiling for a storey count, but it
    is far below a supertall in metres: with one cap for both, the CN Tower's
    `height=553` was rejected and it fell back to the four-storey default, so a 553 m
    landmark modelled as a 12.8 m shed. Pass the metre ceiling for height tags.
    """
    try:
        n = float(str(value).split(";")[0].replace(",", ".").strip(" m"))
        return n if 0 <= n < limit else fallback
    except (TypeError, ValueError):
        return fallback


def design_moment(hour: float, lng: float) -> datetime:
    """A local-solar-time hour, expressed in UTC.

    The design hours are meant as "3 in the afternoon where the city is". Passing them
    straight to a UTC clock only worked because Hamburg sits near the meridian; in New
    York it would have modelled 11 a.m. and pointed every shadow the wrong way.
    """
    return datetime(*DESIGN_DATE, tzinfo=timezone.utc) + timedelta(hours=hour - lng / 15.0)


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


def _shadow_offsets(heights: np.ndarray, altitude_deg: float, azimuth_deg: float) -> np.ndarray:
    """Ground offsets of the shadow tips, in projected metres (x east, y north)."""
    if altitude_deg <= 1:
        return np.zeros((len(heights), 2))
    length = heights / math.tan(math.radians(altitude_deg))
    bearing = math.radians(azimuth_deg + 180)  # shadows fall away from the sun
    return np.column_stack([length * math.sin(bearing), length * math.cos(bearing)])


def _sweep_many(geoms: np.ndarray, offsets: np.ndarray) -> np.ndarray:
    """Ground shadows swept by an array of footprints, one offset each.

    Each is the convex hull of the footprint and its translated copy: exact for a
    convex footprint, slightly generous for an L-shaped one. Built on shapely's
    array API rather than a Python loop, which measured 7.4x faster for identical
    geometry, and this runs on every pan.
    """
    coords, index = shapely.get_coordinates(geoms, return_index=True)
    moved = coords + offsets[index]
    both = np.vstack([coords, moved])
    both_index = np.concatenate([index, index])
    order = np.argsort(both_index, kind="stable")
    return shapely.convex_hull(shapely.multipoints(both[order], indices=both_index[order]))


# Scoring is columns-only and costs milliseconds, so a wide view can be scored in
# full. Drawing is what costs: projecting, sweeping shadows and serialising. Past this
# many buildings only the strongest candidates get geometry.
DRAW_LIMIT = 12000


def _potential_rank(values: np.ndarray) -> np.ndarray:
    """Percentile rank in 0..1, so the two objectives compare on one scale."""
    if len(values) == 0:
        return values.astype(float)
    order = values.argsort()
    ranks = np.empty(len(values), dtype=float)
    ranks[order] = np.arange(len(values), dtype=float)
    return ranks / max(len(values) - 1, 1)


def _draw_mask(yield_mwh: np.ndarray, street_shade_m2: np.ndarray) -> np.ndarray:
    """Indices worth drawing: everything, or the best candidates on either objective.

    The ranking deliberately ignores budget and weight. The frontend caches region
    geometry and re-colours it locally when the sliders move, so what is drawn has to
    stay the same as they move or that cache would be invalidated on every drag.
    """
    n = len(yield_mwh)
    if n <= DRAW_LIMIT:
        return np.arange(n)
    potential = np.maximum(_potential_rank(yield_mwh), _potential_rank(street_shade_m2))
    return np.sort(np.argsort(-potential)[:DRAW_LIMIT])


def _quantise(values: np.ndarray) -> np.ndarray:
    out = np.zeros(len(values), dtype=int)
    positive = values > 0
    if not positive.any():
        return out
    edges = np.quantile(values[positive], np.linspace(0, 1, LEVELS + 1)[1:-1])
    out[positive] = np.searchsorted(edges, values[positive], side="right") + 1
    return out


def _heat_relief(shade: np.ndarray) -> np.ndarray:
    """Pedestrian heat relief in °C, from weighted walkway shade-hours.

    Scaled on the 95th percentile rather than the maximum: one freak shader would
    otherwise flatten every other building to nearly nothing.
    """
    top = float(shade.max()) if shade.size else 0.0
    if top <= 0:
        return np.zeros_like(shade, dtype=float)
    # Square root rather than a linear ramp with a clip. Shade-hours are heavy-tailed,
    # and the funded set is by definition drawn from the tail, so a clipped linear
    # scale pinned every funded roof to the same number and the column read as a
    # constant. The compression keeps them apart across the whole range.
    return HEAT_RELIEF_MAX_C * np.sqrt(np.clip(shade / top, 0.0, 1.0))


def _share(values: np.ndarray) -> np.ndarray:
    total = values.sum()
    return values / total if total > 0 else np.zeros_like(values, dtype=float)


BBOX_SNAP_DEG = 0.0015           # ~100 m; panning less than this reuses the cache
REGION_PAD_M = 200               # loaded area around a requested view
# Outside the precomputed study area every shadow is computed per request, so a wide
# view has to be trimmed: at Harlem a full-width request pulled 60,633 buildings and
# never finished. Inside the precomputed area there is no such limit.
LIVE_HALF_M = 2000


def _snap_bbox(bbox: tuple[float, float, float, float]) -> tuple[float, float, float, float]:
    """Round a viewport out to a fixed grid so small pans stay on one cache entry."""
    west, south, east, north = bbox
    return (
        math.floor(west / BBOX_SNAP_DEG) * BBOX_SNAP_DEG,
        math.floor(south / BBOX_SNAP_DEG) * BBOX_SNAP_DEG,
        math.ceil(east / BBOX_SNAP_DEG) * BBOX_SNAP_DEG,
        math.ceil(north / BBOX_SNAP_DEG) * BBOX_SNAP_DEG,
    )


def _pad_bbox(bbox: tuple[float, float, float, float], metres: float) -> tuple[float, float, float, float]:
    west, south, east, north = bbox
    d_lat = metres / 110_574
    d_lng = metres / (111_320 * math.cos(math.radians((south + north) / 2)))
    return (west - d_lng, south - d_lat, east + d_lng, north + d_lat)


def _shrink_bbox(bbox: tuple[float, float, float, float], metres: float) -> tuple[float, float, float, float]:
    """Trim a box to at most `metres` either side of its centre."""
    west, south, east, north = bbox
    lng, lat = (west + east) / 2, (south + north) / 2
    d_lat = metres / 110_574
    d_lng = metres / (111_320 * math.cos(math.radians(lat)))
    return (
        max(west, lng - d_lng), max(south, lat - d_lat),
        min(east, lng + d_lng), min(north, lat + d_lat),
    )


def _covers(outer: tuple[float, float, float, float], inner: tuple[float, float, float, float]) -> bool:
    return (
        outer[0] <= inner[0] and outer[1] <= inner[1]
        and outer[2] >= inner[2] and outer[3] >= inner[3]
    )


def _region_key(region_bbox: tuple[float, float, float, float]) -> tuple:
    return ("region",) + tuple(round(v, 4) for v in region_bbox)


def get_region(bbox: tuple[float, float, float, float], city_id: str | None = None) -> dict[str, Any]:
    """The region covering `bbox`, loading a padded region when none is cached.

    Loading — reading the extract, running the physics — is the expensive part and
    happens at most once per region. Every later view inside that region is a cache
    lookup, and the region is pinned while it is active so a panning session never
    evicts the region it is currently rendering.
    """
    global _active_key
    bbox = tuple(bbox)
    city = get_city(city_id)
    with _lock:
        key, region = None, None
        for k in reversed(list(_cache.keys())):
            if _cache[k].get("city") == city["id"] and _covers(_cache[k]["bbox"], bbox):
                key, region = k, _cache[k]
                break
        if region is not None:
            _cache.move_to_end(key)
            _active_key = key
    if region is not None:
        return region

    region_bbox = _snap_bbox(_pad_bbox(bbox, REGION_PAD_M))

    # Will this be served by the precomputed file, or computed live?
    fast = Path(city["extract"])
    if not (fast.exists() and _covers(_extract_bounds(str(fast)), region_bbox)):
        region_bbox = _snap_bbox(_shrink_bbox(region_bbox, LIVE_HALF_M))

    local = _read_extract(region_bbox, city)
    if local is not None:
        region = _from_extract(local, region_bbox, city)
    else:
        lat = (bbox[1] + bbox[3]) / 2
        lng = (bbox[0] + bbox[2]) / 2
        region = _load_buildings(lat, lng, _settings.max_dist_m, region_bbox)
    region["bbox"] = region_bbox
    region["city"] = city["id"]

    key = (city["id"],) + _region_key(region_bbox)
    with _lock:
        _cache[key] = region
        _active_key = key
        # Evict the least-recently-used non-active region so the viewport's region
        # can never be dropped underneath the renderer.
        while len(_cache) > _settings.graph_cache_size:
            evict = next((k for k in _cache if k != _active_key), None)
            if evict is None:
                break
            _cache.pop(evict)
    return region


def region_payload(bbox: tuple[float, float, float, float], city_id: str | None = None) -> dict[str, Any]:
    """Geometry + precomputed shade for a view, served from a cached region.

    Budget and weight do not change any of this, so the frontend caches it once per
    region and re-colours locally when the sliders move instead of re-downloading
    every building.
    """
    b = get_region(bbox, city_id)
    summary = {
        "buildings_total": int(len(b["eligible"])),
        "buildings_eligible": int(b["eligible"].sum()),
        "buildings_public": int((b["civic"] & b["eligible"]).sum()),
        "buildings_drawn": int(len(b["keep"])),
        "draw_all": bool(len(b["keep"]) == len(b["eligible"])),
        "mean_roof_shading_pct": (
            round(float(b["shaded_fraction"].mean() * 100), 1) if len(b["eligible"]) else 0.0
        ),
        "region_bbox": [round(v, 6) for v in b["bbox"]],
        "sun": b["sun"],
    }
    return {
        "geojson": {
            "type": "FeatureCollection",
            "features": _build_features(b, None, None, None),
        },
        "shade": _shade_fc(b),
        "summary": summary,
    }


def allocate_view(
    bbox: tuple[float, float, float, float], budget_eur: float, weight: float,
    city_id: str | None = None, civic_only: bool = True,
) -> dict[str, Any]:
    """Re-run only the greedy allocation against a cached region.

    Geometry and shade are untouched, so this is milliseconds and never recomputes
    physics. Returns per-building selection keyed by id for the frontend to merge
    into the geometry it already holds.
    """
    region = get_region(bbox, city_id)
    result = _allocate(region, budget_eur, weight, civic_only)
    allocation = {
        f["properties"]["id"]: {
            "selected": f["properties"]["selected"],
            "channel": f["properties"]["channel"],
            "level": f["properties"]["level"],
        }
        for f in result["geojson"]["features"]
    }
    result["summary"]["region_bbox"] = [round(v, 6) for v in region["bbox"]]
    return {"allocation": allocation, "summary": result["summary"]}


def build_matrix(
    lat: float,
    lng: float,
    dist: int = 900,
    budget_eur: float = 12_400_000.0,
    weight: float = 0.6,
    bbox: tuple[float, float, float, float] | None = None,
    city_id: str | None = None,
    civic_only: bool = True,
) -> dict[str, Any]:
    """Single-call convenience serving a fully allocated view (geometry + shade + selection).

    Kept for the original /api/matrix endpoint; the frontend now uses region_payload
    and allocate_view separately so it can cache the geometry. The unit of work is a
    region, not a view: one download and one shadow pass, then every view inside it
    is a cache lookup.
    """
    dist = min(dist, _settings.max_dist_m)
    if bbox is None:
        bbox = _pad_bbox((lng, lat, lng, lat), dist)
    region = get_region(bbox, city_id)
    result = _allocate(region, budget_eur, weight, civic_only)
    result["summary"]["region_bbox"] = [round(v, 6) for v in region["bbox"]]
    return result


@lru_cache(maxsize=16)
def _extract_bounds(path: str) -> tuple[float, float, float, float]:
    import pyogrio

    return tuple(pyogrio.read_info(path)["total_bounds"])


def _clean_polygon(geom):
    """Largest valid polygon part of a footprint, or None if it cannot be repaired."""
    if not geom.is_valid:
        geom = shapely.make_valid(geom)
    parts = [g for g in shapely.get_parts(geom) if g.geom_type == "Polygon" and not g.is_empty]
    if not parts:
        return None
    return max(parts, key=lambda g: g.area).simplify(0.4, preserve_topology=True)


def _read_extract(bbox: tuple[float, float, float, float], city: dict[str, Any] | None = None):
    """Buildings for a view, straight off local disk via the FlatGeobuf index."""
    import pyogrio

    path = Path(city["extract"]) if city else _settings.extract_path

    # The precomputed file covers a study area, not the whole metro. Outside it, or
    # straddling its edge, fall back to the full extract and pay for the physics at
    # request time — a partial answer is worse than a slow one, because it silently
    # truncates the city at an invisible line.
    raw = Path(city["raw"]) if city and city.get("raw") else None
    if path.exists() and not _covers(_extract_bounds(str(path)), bbox):
        if raw is not None and raw.exists():
            path = raw
    if not path.exists():
        path = raw if raw is not None and raw.exists() else path
    if not path.exists():
        return None
    try:
        return pyogrio.read_dataframe(path, bbox=bbox)
    except Exception as exc:
        raise GraphError(f"could not read the local extract: {exc}") from exc


def _from_extract(gdf, bbox: tuple[float, float, float, float], city: dict[str, Any] | None = None) -> dict[str, Any]:
    gdf = gdf[gdf.geometry.notna() & ~gdf.geometry.is_empty]
    gdf = gdf[gdf.geometry.geom_type.isin(["Polygon", "MultiPolygon"])]
    if gdf.empty:
        raise GraphError("no mapped buildings in this area")
    if len(gdf) > _settings.max_buildings:
        raise GraphError(
            f"{len(gdf):,} buildings in view, over the {_settings.max_buildings:,} limit. Zoom in."
        )

    def _largest(g):
        return max(g.geoms, key=lambda part: part.area) if g.geom_type == "MultiPolygon" else g

    # id -> (kind, name) for the public stock. Joined here rather than stored in the
    # building file: the classification is revised far more often than the geometry.
    public = civic.for_city(city)
    ids = [str(v) for v in gdf["id"]] if "id" in gdf.columns else [""] * len(gdf)
    civic_kind = np.array([public.get(i, ("", ""))[0] for i in ids])

    def _heights_and_labels(frame, rows):
        """Tag parsing is a Python loop, so only run it over what gets drawn."""
        storeys = np.array([_first_number(v, DEFAULT_STOREYS) for v in frame["levels"]])
        roof_storeys = np.array([_first_number(v, 0.0) for v in frame["roof_levels"]])
        explicit = np.array([_first_number(v, 0.0, MAX_HEIGHT_M) for v in frame["height"]])
        height = np.maximum(
            np.where(explicit > 0, explicit,
                     storeys * STOREY_HEIGHT_M + roof_storeys * ROOF_STOREY_HEIGHT_M),
            MIN_HEIGHT_M,
        )
        # A public building's own name beats its address: "Toronto City Hall" is what
        # someone reading the plan is looking for, "Queen Street West" is not.
        labels = [
            (public.get(ids[i], ("", ""))[1] or f"{street} {number}".strip()
             or f"Building {i + 1}")
            for i, street, number in zip(rows, frame["street"], frame["housenumber"])
        ]
        return storeys, height, labels

    lng, lat = (bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2

    # Columns written by scripts/precompute.py: the shadow pass is already done, and
    # every input the draw mask needs is a column. Deciding what to draw before
    # projecting matters — projecting and simplifying 74k geometries to then discard
    # most of them was 20 s of a wide view.
    if {"street_shade", "roof_shaded"}.issubset(gdf.columns):
        # Walkway shade-hours are the objective when the extract carries them: shade
        # is only worth buying where people actually walk. Older files fall back to
        # the undifferentiated street-space measure.
        shade_col = "walk_shade" if "walk_shade" in gdf.columns else "street_shade"
        street_shade_m2 = gdf[shade_col].to_numpy(dtype=float)
        shaded_fraction = gdf["roof_shaded"].to_numpy(dtype=float)
        area = gdf["roof_area"].to_numpy(dtype=float)
        keep = _draw_mask(
            area * USABLE_ROOF_FRACTION * PANEL_DENSITY_KWP_M2
            * SPECIFIC_YIELD_KWH_KWP * (1.0 - shaded_fraction) / 1000.0,
            street_shade_m2,
        )
        sub = gdf.iloc[keep]
        storeys, height, labels = _heights_and_labels(sub, keep)
        drawn = ox.projection.project_gdf(sub)
        drawn_geoms = np.array(
            [_largest(g).simplify(0.4, preserve_topology=True) for g in drawn.geometry]
        )
        return _assemble(
            drawn_geoms, height, drawn.crs, lat, lng, labels, storeys,
            street_shade_m2=street_shade_m2,
            shaded_fraction=shaded_fraction,
            area=area,
            keep=keep,
            ids=ids,
            civic_kind=civic_kind,
            specific_yield=(city or {}).get("specific_yield", SPECIFIC_YIELD_KWH_KWP),
        )

    # Live-physics fallback, for views the precomputed file does not cover. The raw
    # extract carries self-intersecting footprints; unioning them for the street
    # polygon raises a side-location conflict and takes the whole request down, so
    # repair them here the same way the precompute does.
    projected = ox.projection.project_gdf(gdf)
    cleaned = [_clean_polygon(g) for g in projected.geometry]
    usable = np.array([g is not None for g in cleaned])
    if not usable.all():
        gdf = gdf[usable]
        projected = projected[usable]
        ids = [i for i, ok in zip(ids, usable) if ok]
        civic_kind = civic_kind[usable]
    geoms = np.array([g for g in cleaned if g is not None])
    if geoms.size == 0:
        raise GraphError("no usable building geometry in this area")

    storeys, height, labels = _heights_and_labels(gdf, range(len(gdf)))
    return _physics(geoms, height, projected.crs, lat, lng, labels=labels, storeys=storeys,
                    ids=ids, civic_kind=civic_kind)


def _load_buildings(
    lat: float, lng: float, dist: int, bbox: tuple[float, float, float, float] | None = None
) -> dict[str, Any]:
    try:
        with _download_lock:
            if bbox is not None:
                gdf = ox.features.features_from_bbox(bbox, tags={"building": True})
            else:
                gdf = ox.features.features_from_point((lat, lng), tags={"building": True}, dist=dist)
    except Exception as exc:
        raise GraphError(f"could not reach OpenStreetMap for this area: {exc}") from exc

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
    explicit = np.array([_first_number(v, 0.0, MAX_HEIGHT_M)
                         for v in projected.get("height", [None] * len(projected))])

    height = np.where(
        explicit > 0,
        explicit,
        storeys * STOREY_HEIGHT_M + roof_storeys * ROOF_STOREY_HEIGHT_M,
    )
    height = np.maximum(height, MIN_HEIGHT_M)

    names = [str(n) if isinstance(n, str) else ""
             for n in projected.get("addr:street", [""] * len(projected))]
    numbers = [str(n) if isinstance(n, str) else ""
               for n in projected.get("addr:housenumber", [""] * len(projected))]
    # This path has the raw tags in hand, so classify from them directly rather than
    # going through the per-city table (which is keyed on the extract's ids).
    def _col(name: str) -> list[str]:
        return [v if isinstance(v, str) else ""
                for v in projected.get(name, [""] * len(projected))]

    civic_kind = np.array([
        civic.classify(b, a, o, {})
        for b, a, o in zip(_col("building"), _col("amenity"), _col("office"))
    ])
    civic_names = _col("name")
    ids = [str(i[-1]) if isinstance(i, tuple) else str(i) for i in projected.index]

    labels = [(civic_names[i] if civic_kind[i] and civic_names[i]
               else f"{street} {number}".strip() or f"Building {i + 1}")
              for i, (street, number) in enumerate(zip(names, numbers))]

    return _physics(geoms, height, crs, lat, lng, labels=labels, storeys=storeys,
                    ids=ids, civic_kind=civic_kind)


def _physics(
    geoms: np.ndarray,
    height: np.ndarray,
    crs: Any,
    lat: float,
    lng: float,
    labels: list[str] | None,
    storeys: np.ndarray,
    ids: list[str] | None = None,
    civic_kind: np.ndarray | None = None,
) -> dict[str, Any]:
    """Shadows, yields and costs for a set of projected footprints with real heights."""
    area = shapely.area(geoms)

    # --- cooling: real shadows on the street at the design hour ---------------
    when = design_moment(COOLING_HOUR, lng)
    altitude, azimuth = solar_position(lat, lng, when)

    footprint_union = shapely.union_all(geoms)
    study = box(*shapely.bounds(footprint_union))
    street = study.difference(footprint_union)

    shadows = _sweep_many(geoms, _shadow_offsets(height, altitude, azimuth))
    street_shade = shapely.intersection(shadows, street)
    street_shade_m2 = shapely.area(street_shade)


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
        alt, az = solar_position(lat, lng, design_moment(hour, lng))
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
            cast_geoms = geoms[casters]
            sweeps = shapely.difference(
                _sweep_many(cast_geoms, _shadow_offsets(height[casters] - roof_level, alt, az)),
                cast_geoms,
            )
            # Union only the handful of shadows that actually touch each roof. One
            # union of every shadow in the band was 3.9x slower for identical numbers.
            tree = STRtree(sweeps)
            targets, casts = tree.query(geoms[members], predicate="intersects")
            if targets.size == 0:
                continue
            order = np.argsort(targets, kind="stable")
            targets, casts = targets[order], casts[order]
            edges = np.searchsorted(targets, np.arange(len(members) + 1))
            for k in range(len(members)):
                lo, hi = edges[k], edges[k + 1]
                if lo == hi:
                    continue
                roof = geoms[members[k]]
                covered = shapely.area(
                    shapely.intersection(roof, shapely.union_all(sweeps[casts[lo:hi]]))
                )
                shaded_fraction[members[k]] += (
                    min(1.0, covered / max(area[members[k]], 1e-9)) / len(YIELD_HOURS)
                )

    return _assemble(
        geoms, height, crs, lat, lng, labels, storeys,
        street_shade_m2=street_shade_m2,
        shaded_fraction=shaded_fraction,
        street_shade=street_shade,
        ids=ids,
        civic_kind=civic_kind,
    )


def _assemble(
    geoms: np.ndarray,
    height: np.ndarray,
    crs: Any,
    lat: float,
    lng: float,
    labels: list[str] | None,
    storeys: np.ndarray,
    street_shade_m2: np.ndarray,
    shaded_fraction: np.ndarray,
    street_shade: np.ndarray | None = None,
    area: np.ndarray | None = None,
    keep: np.ndarray | None = None,
    ids: list[str] | None = None,
    civic_kind: np.ndarray | None = None,
    specific_yield: float = SPECIFIC_YIELD_KWH_KWP,
) -> dict[str, Any]:
    """Economics and display geometry, given the shadow numbers from either source.

    When `keep` is supplied, `geoms` holds only the drawn buildings and every other
    array still covers all of them.
    """
    if area is None:
        area = shapely.area(geoms)
    perimeter = shapely.length(geoms) if keep is None else np.zeros(len(area))

    when = design_moment(COOLING_HOUR, lng)
    altitude, azimuth = solar_position(lat, lng, when)

    if keep is None:
        keep = _draw_mask(
            area * USABLE_ROOF_FRACTION * PANEL_DENSITY_KWP_M2
            * SPECIFIC_YIELD_KWH_KWP * (1.0 - shaded_fraction) / 1000.0,
            street_shade_m2,
        )
        drawn_geoms = geoms[keep]
        drawn_height = height[keep]
        # Everything the features read positionally has to follow the mask down with
        # the geometry, or a wide view labels each drawn roof with another's address.
        height, storeys = height[keep], storeys[keep]
        if labels is not None:
            labels = [labels[i] for i in keep]
    else:
        # geoms, height, storeys and labels already cover only the drawn buildings
        drawn_geoms = geoms
        drawn_height = height

    if street_shade is None:
        # Geometry for drawing only; the areas behind the numbers were precomputed.
        # No street clipping and no union: the buildings render on top of this layer,
        # so anything falling on a footprint is hidden anyway, and unioning several
        # thousand shadows was three seconds of the request on its own.
        shade_parts = shapely.difference(
            _sweep_many(drawn_geoms, _shadow_offsets(drawn_height, altitude, azimuth)),
            drawn_geoms,
        )
    else:
        shade_parts = shapely.get_parts(
            shapely.union_all(street_shade[keep]).simplify(0.5)
        )

    usable_area = area * USABLE_ROOF_FRACTION
    capacity_kwp = usable_area * PANEL_DENSITY_KWP_M2
    yield_mwh = capacity_kwp * specific_yield * (1.0 - shaded_fraction) / 1000.0

    # Mobilising a small roof costs more per kWp than a large one.
    size = np.clip(area / max(np.quantile(area, 0.95), 1e-9), 0.0, 1.0)
    capital_eur = capacity_kwp * CAPEX_EUR_PER_KWP * (1.0 + SMALL_ROOF_COST_PREMIUM * (1.0 - size))

    eligible = area >= MIN_ROOF_AREA_M2
    cooling_c = _heat_relief(street_shade_m2)

    if civic_kind is None:
        civic_kind = np.full(len(area), "", dtype=object)
    if ids is None:
        ids = [str(i) for i in range(len(area))]
    # `ids` and `labels` are indexed by drawn building; every other array here is
    # indexed by building, because scoring still covers all of them.
    ids = [ids[i] for i in keep]

    import geopandas as gpd

    shade_wgs = gpd.GeoSeries(shade_parts, crs=crs).to_crs("EPSG:4326")

    def _ring(coords) -> list[list[float]]:
        return [[round(x, 6), round(y, 6)] for x, y in coords]

    # Unioning and simplifying can yield a GeometryCollection with stray lines; keep
    # the polygons, and keep their holes — the holes are where buildings stand, and
    # dropping them would paint shade straight over the roofs.
    shade_rings = [
        [_ring(part.exterior.coords), *(_ring(h.coords) for h in part.interiors)]
        for part in shade_wgs.geometry
        if part is not None and part.geom_type == "Polygon" and not part.is_empty
    ]

    latlng = gpd.GeoSeries(drawn_geoms, crs=crs).to_crs("EPSG:4326")
    rings = [
        [[round(x, 6), round(y, 6)] for x, y in g.exterior.coords]
        for g in latlng.geometry
    ]

    if labels is None:
        labels = [f"Building {i + 1}" for i in range(len(geoms))]

    return {
        "rings": rings,
        "shade_rings": shade_rings,
        # rings is indexed by position within `keep`; every other array here is
        # indexed by building, because scoring still covers all of them.
        "keep": keep,
        "labels": labels,
        "ids": ids,
        "civic_kind": civic_kind,
        "civic": civic_kind != "",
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


def _build_features(
    b: dict[str, Any],
    selected: np.ndarray | None,
    channel: np.ndarray | None,
    level: np.ndarray | None,
) -> list[dict[str, Any]]:
    """Building GeoJSON features.

    When `selected` is None the allocation fields (selected/channel/level) are
    omitted entirely — that is the geometry-only region payload the frontend caches
    and re-colours locally when the budget or weight moves.
    """
    features = []
    for k, i in enumerate(b["keep"]):
        ring = b["rings"][k]
        kind = str(b["civic_kind"][i])
        props = {
            # The OSM id is the merge key the frontend joins an allocation on, so it
            # has to be unique; the label is only ever displayed. They used to be the
            # same field, which quietly merged every roof sharing a street name.
            "id": b["ids"][k],
            "label": b["labels"][k],
            "civic_kind": kind,
            "civic_label": civic.LABELS.get(kind, ""),
            "height_m": round(float(b["height"][k]), 1),
            "storeys": int(b["storeys"][k]),
            "roof_area_m2": round(float(b["area"][i])),
            "eligible": bool(b["eligible"][i]),
            "roof_shaded_pct": round(float(b["shaded_fraction"][i]) * 100),
            "capacity_kwp": round(float(b["capacity_kwp"][i]), 1),
            "yield_mwh": round(float(b["yield_mwh"][i]), 1),
            "street_shade_m2": round(float(b["street_shade_m2"][i])),
            "cooling_c": -round(float(b["cooling_c"][i]), 2),
            "capital_eur": round(float(b["capital_eur"][i])),
        }
        if selected is not None:
            props.update(
                {
                    "selected": bool(selected[i]),
                    "channel": str(channel[i]),
                    "level": int(level[i]),
                }
            )
        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "Polygon", "coordinates": [ring]},
                "properties": props,
            }
        )
    return features


def _shade_fc(b: dict[str, Any]) -> dict[str, Any]:
    """The drawn street-shade layer as a FeatureCollection."""
    return {
        "type": "FeatureCollection",
        "features": [
            {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": rings}, "properties": {}}
            for rings in b["shade_rings"]
        ],
    }


def _allocate(
    b: dict[str, Any], budget_eur: float, weight: float, civic_only: bool = True
) -> dict[str, Any]:
    # A city can only fund roofs it controls, so by default only public estate is a
    # candidate. Everything else is still scored and drawn — it just cannot be bought.
    eligible = b["eligible"] & b["civic"] if civic_only else b["eligible"]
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

    features = _build_features(b, selected, channel, level)

    picked = selected
    summary = {
        "buildings_total": int(len(selected)),
        "buildings_eligible": int(eligible.sum()),
        # Public and large enough to be worth mobilising, so it matches what the
        # region payload reports for the same view.
        "buildings_public": int((b["civic"] & b["eligible"]).sum()),
        "civic_only": bool(civic_only),
        "roofs_selected": int(picked.sum()),
        "capacity_kwp": round(float(b["capacity_kwp"][picked].sum()), 1),
        "yield_gwh": round(float(b["yield_mwh"][picked].sum()) / 1000.0, 2),
        "street_shade_ha": round(float(b["street_shade_m2"][picked].sum()) / 10_000.0, 2),
        # Mean over funded roofs, not max: the max saturates at the clip and reads
        # identically at every weight, which makes the tradeoff invisible.
        "cooling_c": -round(float(b["cooling_c"][picked].mean()) if picked.any() else 0.0, 2),
        "walk_shade_m2h": round(float(b["street_shade_m2"][picked].sum())),
        "mean_roof_shading_pct": round(float(b["shaded_fraction"][picked].mean() * 100) if picked.any() else 0.0),
        "capital_eur": round(float(b["capital_eur"][picked].sum())),
        "budget_eur": round(budget_eur),
        "budget_used": round(float(b["capital_eur"][picked].sum()) / budget_eur * 100, 1) if budget_eur else 0.0,
        "sun": b["sun"],
    }
    return {
        "geojson": {"type": "FeatureCollection", "features": features},
        "shade": _shade_fc(b),
        "summary": summary,
    }
