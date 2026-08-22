"""Extract the public pedestrian surface a shadow can usefully fall on.

Shade is only worth buying where people actually stand and walk, so "cooling" is
measured against footways, pedestrian streets, steps and open space — not against
every square metre that happens not to be a building. Roadways, rail corridors and
private gardens are deliberately excluded.

    python scripts/build_walkways.py data/newyork.osm.pbf data/nyc-walkways.fgb
"""

from __future__ import annotations

import sys
import time
from pathlib import Path

import geopandas as gpd
import pandas as pd
import pyogrio
import shapely

# Half-widths in metres: an OSM way is a centreline, so this is what turns it into a
# surface. Deliberately conservative — a footway is nearer 2 m wide than 4.
HALF_WIDTH_M = {
    "footway": 1.0,
    "steps": 1.0,
    "path": 1.0,
    "pedestrian": 4.0,     # a pedestrianised street is the full carriageway
    "living_street": 2.5,
    "cycleway": 1.0,
    "track": 1.0,
}
# Open space that reads as public realm. Gardens are included only when public, which
# OSM does not reliably tag, so they are left out.
AREA_LEISURE = {"park", "playground", "pitch", "dog_park", "common", "village_green"}
AREA_LANDUSE = {"grass", "recreation_ground", "village_green"}

# Not all pedestrian surface is worth the same shade. A sidewalk is circulation: people
# are on it in the heat whether they like it or not. Open space is amenity, is often
# already shaded by trees, and people can choose when to use it. Measured near NYU,
# parks are 2.00 km² against 0.61 km² of walkway, so merging them unweighted would let
# one park decide the whole allocation.
WEIGHT_WALKWAY = 1.0
WEIGHT_OPEN_SPACE = 0.35


def main(pbf: str, out: str) -> None:
    started = time.perf_counter()

    lines = pyogrio.read_dataframe(pbf, layer="lines", columns=["osm_id", "highway"])
    lines = lines[lines["highway"].isin(HALF_WIDTH_M)]
    print(f"  {len(lines):,} pedestrian ways", flush=True)

    areas = pyogrio.read_dataframe(
        pbf, layer="multipolygons", columns=["osm_id", "leisure", "landuse"]
    )
    areas = areas[areas["leisure"].isin(AREA_LEISURE) | areas["landuse"].isin(AREA_LANDUSE)]
    print(f"  {len(areas):,} open-space polygons", flush=True)

    if lines.empty and areas.empty:
        raise SystemExit("no pedestrian geometry found")

    # Buffer in metres, so everything has to go through a projected CRS.
    crs = lines.estimate_utm_crs() if not lines.empty else areas.estimate_utm_crs()
    pieces = []

    weights = []

    if not lines.empty:
        projected = lines.to_crs(crs)
        widths = projected["highway"].map(HALF_WIDTH_M).to_numpy()
        buffered = shapely.buffer(
            projected.geometry.values, widths, cap_style="flat", join_style="round"
        )
        pieces.append(gpd.GeoSeries(buffered, crs=crs))
        weights.append(pd.Series([WEIGHT_WALKWAY] * len(buffered)))

    if not areas.empty:
        valid = areas[areas.geometry.notna() & ~areas.geometry.is_empty].to_crs(crs)
        geoms = shapely.make_valid(valid.geometry.values)
        pieces.append(gpd.GeoSeries(geoms, crs=crs))
        weights.append(pd.Series([WEIGHT_OPEN_SPACE] * len(geoms)))

    surface = gpd.GeoSeries(pd.concat(pieces).values, crs=crs)
    weight = pd.concat(weights).to_numpy()
    keep = shapely.is_valid(surface.values) & ~shapely.is_empty(surface.values)
    surface, weight = surface[keep], weight[keep]

    frame = gpd.GeoDataFrame({"weight": weight}, geometry=surface.values, crs=crs).to_crs("EPSG:4326")
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    frame.to_file(out, driver="FlatGeobuf", spatial_index=True)

    walk = shapely.area(surface.values[weight == WEIGHT_WALKWAY]).sum() / 1e6
    open_space = shapely.area(surface.values[weight == WEIGHT_OPEN_SPACE]).sum() / 1e6
    print(f"wrote {out} ({Path(out).stat().st_size / 1e6:.0f} MB)")
    print(f"  {len(frame):,} pieces: {walk:.1f} km² walkway, {open_space:.1f} km² open space")
    print(f"  total {time.perf_counter() - started:.0f} s")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
