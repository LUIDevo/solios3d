# Solios3D

Picks which public rooftops a city should cover with solar on a fixed budget. The app
extrudes every mapped building in view to its real OSM height, then spends the budget
on the roofs returning the most annual yield per euro. Only public estate counts, the
roofs a city can actually decide to cover. Town halls, schools, hospitals, libraries.
Funded roofs light up. Everything else stays dark.

```
frontend/   Solid + Vite + Tailwind v4 + Zustand + MapLibre GL JS
backend/    FastAPI + OSMnx + shapely
```

## Setup

```bash
make install    # venv + npm install
make dev        # API :8000, web :5173
```

## Getting a city to run

**A fresh clone has no data and the map will be empty.** `backend/data/` holds about
1.8 GB of OSM extracts and precomputed FlatGeobuf, far past what belongs in git, so it
is gitignored. You build it locally, once per city, and after that the app makes no
remote API calls at runtime.

```bash
make data                                                  # Hamburg
make data CITY=north-america/us/new-york   NAME=nyc        # New York
make data CITY=north-america/canada/ontario NAME=toronto   # Toronto
```

`CITY` is the path on <https://download.geofabrik.de>. `NAME` is the city id in
`backend/app/cities.py`, and every output file is named after it. Pass both together
or you will build one city into another city's files.

Each run downloads the extract, keeps every building carrying a height, lists the
public-sector ones, and precomputes the shadow physics. Budget roughly:

| | download | buildings | precompute |
| --- | --- | --- | --- |
| Hamburg | 54 MB | 356k, 20 s | 8 min |
| Toronto | 102 MB | 735k, 35 s | ~17 min |
| New York | 152 MB | 1.6M, 70 s | ~37 min |

Only the Hamburg row is measured. The other two scale off its building count, so treat
them as the right order of magnitude and not a promise. The precompute is the slow part
and it happens once. Start with Hamburg if you just want to see the thing work.

The city list comes from whatever extracts sit on disk, so a half-built install still
runs with what it has. One city is enough. Tiles come from OpenFreeMap and Esri, both
keyless, so nothing here needs an account or an API key.

## API

| Endpoint | Body | Returns |
| --- | --- | --- |
| `GET /api/cities` | none | the cities this install can serve |
| `POST /api/region` | `bbox`, `city` | building geometry, scored |
| `POST /api/allocate` | `bbox`, `city`, `budget_eur`, `civic_only` | per-building selection + summary |
| `POST /api/matrix` | bbox, budget | full view, for convenience |
| `POST /api/network` · `/route` · `/isochrone` | none | left over from the original scaffold, no UI |

Interactive docs live at <http://127.0.0.1:8000/docs>.

## The map

A landing page collects the city, then the map opens on it. One control switches
between three basemaps. Dark, light, and satellite, which drapes aerial imagery over
real terrain. `height_m` drives the extrusion and the yield band drives the colour.

The study area follows the viewport, debounced. The server sends geometry separately
from the allocation, so footprints never change when the budget moves. The frontend
caches a region and re-colours it locally, and the server pins the region under the
viewport so a panning session never recomputes it. Shading between buildings, the thing
that costs a roof its yield, gets precomputed once per city.

A cold view costs about a second and a half. Moving the budget costs tens of
milliseconds.

## The model

Height does more than shape the extrusion. `backend/app/services/matrix.py` reads each
roof's height from OSM, `building:levels` plus `roof:levels`, falling back to four
storeys. Taller neighbours then cast shadows that cost a roof output, measured at
09:00, 12:00 and 15:00 from the height difference between them. The allocator is a
greedy 0/1 knapsack over annual yield per euro, restricted to the public stock.

Three things stay coarse. A flat specific-yield figure stands in for an irradiance
model, the model ignores roof pitch and orientation, and the euro figures are
order-of-magnitude.

## Commands

```bash
make api      # backend only, with reload
make web      # frontend only
make build    # production bundle
make check    # tsc --noEmit
```
