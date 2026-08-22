"""Turn a Geofabrik .osm.pbf into a local, spatially indexed building file.

Run once per city. After this the app never touches a remote API: views are read
straight out of the FlatGeobuf by bounding box.

    python scripts/build_buildings.py data/hamburg-latest.osm.pbf data/buildings.fgb
"""

from __future__ import annotations

import re
import sys
import time
from pathlib import Path

import geopandas as gpd
import numpy as np
import pyogrio

# OSM stores everything not promoted to a column in an HSTORE blob.
TAG = re.compile(r'"([^"]+)"=>"([^"]*)"')
WANTED = ("height", "building:levels", "roof:levels", "addr:street", "addr:housenumber")


def parse_tags(blob: object) -> dict[str, str]:
    # Untagged rows come back as NaN rather than None.
    if not isinstance(blob, str) or not blob:
        return {}
    found = dict(TAG.findall(blob))
    return {k: found[k] for k in WANTED if k in found}


def main(pbf: str, out: str) -> None:
    started = time.perf_counter()
    print(f"reading {pbf} ...", flush=True)
    gdf = pyogrio.read_dataframe(
        pbf,
        layer="multipolygons",
        columns=["osm_id", "osm_way_id", "building", "other_tags"],
    )
    print(f"  {len(gdf):,} multipolygons in {time.perf_counter() - started:.1f} s", flush=True)

    gdf = gdf[gdf["building"].notna()]
    gdf = gdf[gdf.geometry.notna() & ~gdf.geometry.is_empty]
    print(f"  {len(gdf):,} buildings", flush=True)

    tags = [parse_tags(t) for t in gdf["other_tags"]]
    out_gdf = gpd.GeoDataFrame(
        {
            "id": np.where(gdf["osm_way_id"].notna(), gdf["osm_way_id"], gdf["osm_id"]).astype(str),
            "height": [t.get("height", "") for t in tags],
            "levels": [t.get("building:levels", "") for t in tags],
            "roof_levels": [t.get("roof:levels", "") for t in tags],
            "street": [t.get("addr:street", "") for t in tags],
            "housenumber": [t.get("addr:housenumber", "") for t in tags],
        },
        geometry=gdf.geometry.values,
        crs=gdf.crs,
    )

    Path(out).parent.mkdir(parents=True, exist_ok=True)
    out_gdf.to_file(out, driver="FlatGeobuf", spatial_index=True)
    tagged = sum(1 for t in tags if "building:levels" in t or "height" in t)
    print(f"wrote {out}  ({Path(out).stat().st_size / 1e6:.0f} MB)")
    print(f"  {tagged / max(len(tags), 1) * 100:.0f}% carry an explicit height or storey count")
    print(f"  total {time.perf_counter() - started:.1f} s")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
