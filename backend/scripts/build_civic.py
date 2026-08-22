"""List the public-sector buildings in an extract, so the allocator can be held to them.

A city can only decide to put panels on roofs it owns or controls. This reads the same
.osm.pbf the building file comes from, keeps everything that reads as public estate,
and writes an id -> kind table the model joins on at request time. Kept separate from
buildings.fgb on purpose: the classification changes far more often than the geometry,
and rebuilding it costs seconds instead of re-running the whole shadow precompute.

    python scripts/build_civic.py data/toronto.osm.pbf data/toronto-civic.csv
"""

from __future__ import annotations

import re
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import pyogrio

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.services.civic import classify  # noqa: E402

TAG = re.compile(r'"([^"]+)"=>"([^"]*)"')


def main(pbf: str, out: str) -> None:
    started = time.perf_counter()
    print(f"reading {pbf} ...", flush=True)
    gdf = pyogrio.read_dataframe(
        pbf,
        layer="multipolygons",
        columns=["osm_id", "osm_way_id", "name", "building", "amenity", "office", "other_tags"],
        read_geometry=False,
    )
    gdf = gdf[gdf["building"].notna()]
    print(f"  {len(gdf):,} buildings in {time.perf_counter() - started:.1f} s", flush=True)

    def text(col: str) -> list[str]:
        return ["" if not isinstance(v, str) else v for v in gdf[col]]

    buildings, amenities, offices, names = (text(c) for c in ("building", "amenity", "office", "name"))
    # Parsing the HSTORE blob is the slow part, so only touch rows that could match.
    blobs = [
        b if isinstance(b, str) and ("operator:type" in b or "government" in b
                                     or "amenity" in b or "office" in b) else ""
        for b in gdf["other_tags"]
    ]
    kinds = [
        classify(b, a, o, dict(TAG.findall(blob)) if blob else {})
        for b, a, o, blob in zip(buildings, amenities, offices, blobs)
    ]

    ids = np.where(gdf["osm_way_id"].notna(), gdf["osm_way_id"], gdf["osm_id"]).astype(str)
    frame = pd.DataFrame({"id": ids, "kind": kinds, "name": names})
    frame = frame[frame["kind"] != ""]

    Path(out).parent.mkdir(parents=True, exist_ok=True)
    frame.to_csv(out, index=False)
    print(f"wrote {out}  ({len(frame):,} public buildings, "
          f"{len(frame) / max(len(gdf), 1) * 100:.2f}% of the stock)")
    for kind, n in frame["kind"].value_counts().items():
        named = int((frame["kind"].eq(kind) & frame["name"].ne("")).sum())
        print(f"  {kind:<11} {n:>6,}   {named / max(n, 1) * 100:.0f}% named")
    print(f"  total {time.perf_counter() - started:.1f} s")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
