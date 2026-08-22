"""Precompute the shadow physics for every building in the extract.

Shadows depend only on geometry, height and the sun, so none of it changes when a
budget or a weight changes. Doing it here turns a cold view from ten seconds of
shapely into a bounding-box read.

    python scripts/precompute.py data/buildings.fgb data/buildings-solar.fgb
"""

from __future__ import annotations

import math
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import geopandas as gpd
import numpy as np
import pyogrio
import shapely
from shapely import STRtree

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.services.matrix import (  # noqa: E402
    DEFAULT_STOREYS,
    MAX_HEIGHT_M,
    MIN_HEIGHT_M,
    ROOF_STOREY_HEIGHT_M,
    SHADOW_BAND_M,
    STOREY_HEIGHT_M,
    YIELD_HOURS,
    COOLING_HOUR,
    DESIGN_DATE,
    MIN_SHADOW_REACH_M,
    _first_number,
    _shadow_offsets,
    _sweep_many,
    design_moment,
    solar_position,
)

# Hours of the heat window, in local solar time, and how much shade at each is worth.
# Pedestrian heat stress peaks mid-afternoon, so shade at 15:00 counts for more than
# the same square metre at 11:00.
HEAT_HOURS = {11: 0.7, 13: 1.0, 15: 1.0, 17: 0.6}

CHUNK_M = 1500      # tile size for the batch pass
HALO_M = 250        # neighbours outside the tile that can still cast onto it


def walkway_shade(geoms, height, lat, lng, surfaces):
    """Weighted pedestrian shade-hours per building, in m²·h.

    For each hour of the heat window the building's shadow is swept from its real
    height and intersected with the public pedestrian surface. Walkways and open
    space are carried separately because the same square metre of shade is not worth
    the same on each; the weights ride along with the geometry.
    """
    total = np.zeros(len(geoms))
    usable = [(g, w) for g, w in surfaces if g is not None and not g.is_empty]
    if not usable:
        return total
    # Sweep once per hour, then intersect against each surface class. Sweeping inside
    # the class loop recomputed the same shadows for every class.
    for hour, hour_weight in HEAT_HOURS.items():
        alt, az = solar_position(lat, lng, design_moment(hour, lng))
        if alt <= 3:
            continue
        # A shadow never falls on the roof that casts it.
        shadows = shapely.difference(
            _sweep_many(geoms, _shadow_offsets(height, alt, az)), geoms
        )
        for surface, surface_weight in usable:
            covered = shapely.area(shapely.intersection(shadows, surface))
            total += covered * surface_weight * hour_weight
    return total


def physics_for_chunk(geoms, height, area, lat, lng, surfaces=()):
    """Pedestrian shade-hours and roof shading for one chunk, casters included."""
    altitude, azimuth = solar_position(lat, lng, design_moment(COOLING_HOUR, lng))
    walk_shade = walkway_shade(geoms, height, lat, lng, surfaces)

    footprints = shapely.union_all(geoms)
    street = shapely.box(*shapely.bounds(footprints)).difference(footprints)
    shadows = _sweep_many(geoms, _shadow_offsets(height, altitude, azimuth))
    street_shade = shapely.area(shapely.intersection(shadows, street))

    floor = float(height.min())
    span = max(height.max() - floor, 0.1)
    bands = max(1, min(24, math.ceil(span / SHADOW_BAND_M)))
    width = span / bands
    band_of = np.clip(((height - floor) / width).astype(int), 0, bands - 1)

    shaded = np.zeros(len(geoms))
    for hour in YIELD_HOURS:
        alt, az = solar_position(lat, lng, design_moment(hour, lng))
        if alt <= 3:
            continue
        for band in range(bands):
            members = np.flatnonzero(band_of == band)
            if members.size == 0:
                continue
            level = float(height[members].mean())
            reach = (height - level) / math.tan(math.radians(alt))
            casters = np.flatnonzero(reach >= MIN_SHADOW_REACH_M)
            if casters.size == 0:
                continue
            cast_geoms = geoms[casters]
            sweeps = shapely.difference(
                _sweep_many(cast_geoms, _shadow_offsets(height[casters] - level, alt, az)),
                cast_geoms,
            )
            tree = STRtree(sweeps)
            targets, hits = tree.query(geoms[members], predicate="intersects")
            if targets.size == 0:
                continue
            order = np.argsort(targets, kind="stable")
            targets, hits = targets[order], hits[order]
            edges = np.searchsorted(targets, np.arange(len(members) + 1))
            for k in range(len(members)):
                lo, hi = edges[k], edges[k + 1]
                if lo == hi:
                    continue
                covered = shapely.area(
                    shapely.intersection(geoms[members[k]], shapely.union_all(sweeps[hits[lo:hi]]))
                )
                shaded[members[k]] += min(1.0, covered / max(area[members[k]], 1e-9)) / len(YIELD_HOURS)
    return street_shade, shaded, walk_shade


def main(src: str, out: str, bbox: tuple[float, ...] | None = None,
         walkways: str | None = None) -> None:
    started = time.perf_counter()
    # A whole-metro extract will not fit in memory as shapely geometry; pass a bbox to
    # precompute the study area instead. Anything outside it simply has no columns and
    # falls back to the slower per-request path.
    gdf = pyogrio.read_dataframe(src, bbox=bbox) if bbox else pyogrio.read_dataframe(src)
    gdf = gdf[gdf.geometry.notna() & ~gdf.geometry.is_empty]
    gdf = gdf[gdf.geometry.geom_type.isin(["Polygon", "MultiPolygon"])].reset_index(drop=True)
    print(f"{len(gdf):,} buildings", flush=True)

    projected = gdf.to_crs(gdf.estimate_utm_crs())

    def clean(g):
        """Largest valid polygon part. NYC's extract has self-intersecting footprints
        that make union_all raise a side-location conflict partway through a run."""
        if not g.is_valid:
            g = shapely.make_valid(g)
        parts = [q for q in shapely.get_parts(g) if q.geom_type == "Polygon" and not q.is_empty]
        if not parts:
            return None
        return max(parts, key=lambda q: q.area).simplify(0.4, preserve_topology=True)

    cleaned = [clean(g) for g in projected.geometry]
    ok = np.array([g is not None for g in cleaned])
    if not ok.all():
        print(f"  dropped {(~ok).sum():,} unrepairable footprints", flush=True)
        gdf = gdf[ok].reset_index(drop=True)
        projected = projected[ok]
    geoms = np.array([g for g in cleaned if g is not None])
    storeys = np.array([_first_number(v, DEFAULT_STOREYS) for v in gdf["levels"]])
    roof_storeys = np.array([_first_number(v, 0.0) for v in gdf["roof_levels"]])
    explicit = np.array([_first_number(v, 0.0, MAX_HEIGHT_M) for v in gdf["height"]])
    height = np.maximum(
        np.where(explicit > 0, explicit, storeys * STOREY_HEIGHT_M + roof_storeys * ROOF_STOREY_HEIGHT_M),
        MAX_HEIGHT_M,
    MIN_HEIGHT_M,
    )
    area = shapely.area(geoms)
    cx = shapely.get_x(shapely.centroid(geoms))
    cy = shapely.get_y(shapely.centroid(geoms))

    street_shade = np.zeros(len(geoms))
    shaded = np.zeros(len(geoms))
    walk = np.zeros(len(geoms))
    if walkways:
        print(f"  pedestrian surface from {walkways}", flush=True)
    col = ((cx - cx.min()) // CHUNK_M).astype(int)
    row = ((cy - cy.min()) // CHUNK_M).astype(int)
    chunks = sorted(set(zip(col.tolist(), row.tolist())))
    centre = gdf.geometry.union_all().centroid

    for n, (c, r) in enumerate(chunks, 1):
        inside = np.flatnonzero((col == c) & (row == r))
        if inside.size == 0:
            continue
        x0, x1 = cx[inside].min() - HALO_M, cx[inside].max() + HALO_M
        y0, y1 = cy[inside].min() - HALO_M, cy[inside].max() + HALO_M
        near = np.flatnonzero((cx >= x0) & (cx <= x1) & (cy >= y0) & (cy <= y1))

        # Pedestrian surface for just this chunk, unioned per weight class so the
        # per-building intersection is one vectorised call per class per hour.
        surfaces: list = []
        if walkways:
            wgs = gpd.GeoSeries([shapely.box(x0, y0, x1, y1)], crs=projected.crs)
            wgs = tuple(wgs.to_crs("EPSG:4326").total_bounds)
            try:
                surf = pyogrio.read_dataframe(walkways, bbox=wgs)
            except Exception:
                surf = None
            if surf is not None and len(surf):
                surf = surf.to_crs(projected.crs)
                for w in sorted(surf["weight"].unique()):
                    sel = surf[surf["weight"] == w]
                    merged = shapely.union_all(shapely.make_valid(sel.geometry.values))
                    surfaces.append((merged, float(w)))

        shade_near, shaded_near, walk_near = physics_for_chunk(
            geoms[near], height[near], area[near], centre.y, centre.x, surfaces
        )
        keep = np.isin(near, inside)
        street_shade[near[keep]] = shade_near[keep]
        shaded[near[keep]] = shaded_near[keep]
        walk[near[keep]] = walk_near[keep]
        if n % 25 == 0 or n == len(chunks):
            done = time.perf_counter() - started
            print(f"  chunk {n}/{len(chunks)}  {done:.0f}s elapsed, ~{done/n*(len(chunks)-n):.0f}s left", flush=True)

    gdf["height_m"] = np.round(height, 1)
    gdf["roof_area"] = np.round(area, 1)
    gdf["street_shade"] = np.round(street_shade, 1)
    gdf["walk_shade"] = np.round(walk, 1)
    gdf["roof_shaded"] = np.round(shaded, 4)
    gdf.to_file(out, driver="FlatGeobuf", spatial_index=True)
    print(f"wrote {out} ({Path(out).stat().st_size/1e6:.0f} MB) in {time.perf_counter()-started:.0f} s")


if __name__ == "__main__":
    box = tuple(float(v) for v in sys.argv[3].split(",")) if len(sys.argv) > 3 and sys.argv[3] else None
    walk = sys.argv[4] if len(sys.argv) > 4 else None
    main(sys.argv[1], sys.argv[2], box, walk)
