# Solios3D

Picks which rooftops a city should cover with solar on a fixed budget, balancing
annual generation against street-level shade. Every mapped building in view is
extruded to its real OSM height, scored on both objectives, and a greedy allocator
fills the budget. Funded roofs light up in their channel colour; everything else stays
dark. The study area follows the map, so panning recomputes for the new ground.

```
frontend/   Solid + Vite + Tailwind v4 + Zustand + MapLibre GL JS
backend/    FastAPI + OSMnx + numpy/scipy/shapely
design/     the design canvas source (artboards + generated map art)
```

## Setup

```bash
make install    # venv + npm install
make dev        # API :8000, web :5173
```

Then build the data for your city, once:

```bash
make data                      # defaults to Hamburg
make data CITY=europe/germany/berlin
```

That downloads a Geofabrik extract (51 MB for Hamburg), pulls out every building with
its height, and precomputes the shadow physics. It takes about nine minutes and after
it the app makes **no remote API calls at all** — no keys, no rate limits, nothing to
be throttled by. Tiles come from [OpenFreeMap](https://openfreemap.org); the building
data is local. The backend needs Python 3.11–3.13 (OSMnx's geo stack has no 3.14
wheels yet); the Makefile pins `python3.12`.

## API

| Endpoint | Body | Returns |
| --- | --- | --- |
| `GET /api/health` | — | `{"status":"ok"}` |
| `POST /api/matrix` | `bbox` (or `center`+`dist`), `budget_eur`, `weight` | every building scored, plus the funded selection |
| `POST /api/network` | `center`, `dist`, `network_type` | street edges as GeoJSON |
| `POST /api/route` | `origin`, `dest`, `network_type` | shortest path + length/duration |
| `POST /api/isochrone` | `center`, `minutes[]`, `network_type` | travel-time hulls |

Interactive docs at <http://127.0.0.1:8000/docs>. Points are `{"lat": …, "lng": …}`.
The last three endpoints are left over from the original scaffold and have no UI.

## Where the data comes from

`scripts/build_buildings.py` reads the `.osm.pbf` through GDAL's OSM driver and writes
a spatially indexed FlatGeobuf: 355,534 buildings for Hamburg, in 11 s. A bounding-box
read off that file takes **26 ms**.

`scripts/precompute.py` then runs the whole shadow model over every building, in 1.5 km
chunks with a 250 m halo so neighbours can still cast across chunk edges, and writes
the results back as columns. 490 s for the city, once. Shadows depend only on geometry,
height and the sun, so nothing about them changes when a budget or a weight changes —
computing them per request was pure waste.

Fetching from the Overpass API is still in the code and runs when no extract is
present. It is worth knowing why it is not the default: Overpass is free and keyless,
but it is a shared service that rate-limits by IP (its status endpoint reports two
slots), and a viewport-driven map asks it a question per pan. Cold views took 8–12 s
and, once throttled, up to a minute.

| | before | now |
| --- | --- | --- |
| first view of a district | ~60 s worst case | 1.9 s |
| panning within a loaded region | 8–12 s | 0.11 s |
| moving the power/cooling weight | 8–12 s | 0.12 s |
| buildings per km² | ~600 (Overpass) · 23–137 (tiles) | ~1030 (full extract) |

## Coverage

The map fetches the buildings in its own viewport on every `moveend`, debounced, so
there is no fixed study square to fall off the edge of. Three things keep that
affordable:

- The requested box is clamped to ±1 km of the map centre. Pitch pushes MapLibre's
  `getBounds()` out toward the horizon, and without the clamp a tilted view asks for
  half the city.
- Below zoom 14 the app does not ask at all and says "Zoom in to compute this view".
- The server refuses any view holding more than 15000 buildings (`IGNITION_MAX_BUILDINGS`)
  rather than grinding through it, and reports the count back. It is a safety valve for
  absurd viewports, not a routine refusal: a normal view is around 4000. The cap was
  6000 while the shadow pass ran per request, which quietly refused the default view.

Cast shadows are drawn as a translucent layer under the buildings. For display they are
not clipped to the street or unioned together — the buildings render on top, so
anything falling on a footprint is hidden anyway, and unioning several thousand shadows
cost three seconds a request. The areas behind the *numbers* are the precomputed,
properly clipped ones.

Boxes are snapped to a ~100 m grid before they become a cache key, so a small pan
reuses the previous result. A cold view costs about 12 s; changing the budget or the
weight re-runs only the allocation, in tens of milliseconds.

## The model

Height drives the model, not just the extrusion. `app/services/matrix.py` reads each
building's height from OSM (`building:levels` plus `roof:levels`, tagged on ~82% of
Altona; the rest fall back to four storeys) and uses it twice:

- **Cooling** — the sun's altitude and azimuth are computed for a design hour with
  NOAA's solar-position algorithm, each footprint's shadow is swept geometrically from
  its own height, and the part landing on street space is that building's contribution.
- **Yield** — a roof loses output to the shadows of taller neighbours, evaluated at
  09:00, 12:00 and 15:00 from the height difference between them.

The shading pass is batched into 8 m height bands rather than run pairwise, and skips
casters whose shadow reaches less than 2 m past their own wall. Together those took it
from 45 s to about 5 s; the cost is roughly half a point of mean roof shading (3.8%
against 4.3% unpruned). A wider `reach` prune was tempting at 3.4 s but halved mean
shading outright, which is bias rather than noise, so it was left out.

Both objectives are scored as efficiency per euro, each rescaled on its 95th
percentile before the weight is applied. Weighting first and dividing after let the
cheaper objective win at every setting, so a 60/40 slider bought almost nothing but
shade.

The physics is checkable, and was checked: street shade rises with height (83 → 766 m²
median, shortest band to tallest), taller roofs sit in less shadow (correlation −0.29),
and the allocator picks roofs averaging 1% shading against 5% district-wide. Sweeping
the weight over Altona-Nord on a €12.4M budget:

| weight | annual yield | street shade | funded roofs |
| --- | --- | --- | --- |
| 0.00 (all cooling) | 6.68 GWh | 13.75 ha | 295 |
| 0.50 | 7.48 GWh | 13.08 ha | 176 |
| 0.60 (default) | 7.76 GWh | 12.56 ha | 134 |
| 1.00 (all power) | 8.41 GWh | 5.09 ha | 42 |

Measured over a 1.8 km × 1.6 km view of Altona-Nord (3540 buildings) on a €12.4M budget.

**What is still coarse:** a flat specific-yield figure stands in for an irradiance
model, roof pitch and orientation are ignored, a shadow falling across two buildings is
credited to both, and the euro figures are order-of-magnitude. The constants all sit
together at the top of `matrix.py`.

## Frontend

The app is currently the map alone. `App.tsx` mounts `MatrixMap`, which owns the
MapLibre instance and pushes store state into a GeoJSON source; buildings are extruded
by `height_m` and coloured by channel and band. State is one vanilla Zustand store
(`src/store/matrix-store.ts`); `solid-zustand.ts` turns a slice of it into a Solid
signal.

`Header`, `Rail`, `Drawer`, `Legend` and `CellCard` are built and still compile, but
are not mounted while the map is the focus — remounting one is a single import in
`App.tsx`. With the rail unmounted there is no UI for budget or weight; they run from
the store defaults (w 0.60, €12.4M). In dev the map instance is on `window.__map`.

## Commands

```bash
make api      # backend only, with reload
make web      # frontend only
make build    # production bundle
make check    # tsc --noEmit
```
