# Solios3D

Picks which public rooftops a city should cover with solar on a fixed budget. Every
mapped building in view is extruded to its real OSM height; the allocator fills the
budget with the roofs that give the most annual yield per euro, held to the public
estate a city can actually decide to cover: town halls, schools, hospitals, libraries.
Funded roofs light up; everything else stays dark.

```
frontend/   Solid + Vite + Tailwind v4 + Zustand + MapLibre GL JS
backend/    FastAPI + OSMnx + shapely
```

## Setup

```bash
make install    # venv + npm install
make dev        # API :8000, web :5173
```

Build the data for a city once (defaults to Hamburg):

```bash
make data
make data CITY=europe/germany/berlin
```

That downloads a Geofabrik extract, keeps every building with its height, lists the
public-sector buildings, and precomputes the shadow physics. After it the app makes
no remote API calls at runtime. Tiles come from OpenFreeMap and Esri.

Cities are discovered from the extracts on disk, so a half-built install degrades to
whatever it has. Currently New York, Toronto and Hamburg ship with data.

## API

| Endpoint | Body | Returns |
| --- | --- | --- |
| `GET /api/cities` | none | the cities this install can serve |
| `POST /api/region` | `bbox`, `city` | building geometry, scored |
| `POST /api/allocate` | `bbox`, `city`, `budget_eur`, `civic_only` | per-building selection + summary |
| `POST /api/matrix` | bbox, budget | full view, for convenience |
| `POST /api/network` · `/route` · `/isochrone` | none | left over from the original scaffold, no UI |

Interactive docs at <http://127.0.0.1:8000/docs>.

## The map

A landing page collects the city, then the map opens on it. Three basemaps switch from
a control: dark, light, and satellite (aerial imagery draped over real terrain).
Buildings are extruded by `height_m` and coloured by yield band.

The study area follows the viewport, debounced. Geometry is served separately from the
allocation, so nothing about the footprints changes when the budget moves: the frontend
caches a region and re-colours locally, and the server pins the region under the
viewport so a panning session never recomputes it. The inter-building shading that
costs a roof its yield is precomputed once per city.

A cold view costs about a second and a half. Moving the budget is tens of milliseconds.

## The model

Height drives the model, not just the extrusion. `backend/app/services/matrix.py`
reads each roof's height from OSM (`building:levels` plus `roof:levels`, defaulting to
four storeys) and a roof loses output to the shadows of its taller neighbours,
evaluated at 09:00, 12:00 and 15:00 from the height difference. The allocator is a
greedy 0/1 knapsack over annual yield per euro, restricted to the public stock.

What is still coarse: a flat specific-yield figure stands in for an irradiance model,
roof pitch and orientation are ignored, and the euro figures are order-of-magnitude.

## Commands

```bash
make api      # backend only, with reload
make web      # frontend only
make build    # production bundle
make check    # tsc --noEmit
```
