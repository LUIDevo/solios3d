# ignition

SolidJS + MapLibre GL front end over a FastAPI + OSMnx street-network back end.

```
frontend/   Solid + Vite + Tailwind v4 + Zustand + MapLibre GL JS
backend/    FastAPI + OSMnx + NetworkX + numpy/scipy
```

## Setup

```bash
make install    # venv + npm install
make dev        # API :8000, web :5173
```

No API keys, no config files. Tiles come from [OpenFreeMap](https://openfreemap.org) —
keyless, no signup, no quota — and the street data comes from OpenStreetMap via
Overpass. The basemap is the `STYLE` constant at the top of `MapView.tsx`; swap in
`positron`, `bright`, `liberty`, `fiord`, or any other MapLibre style URL.

Vite proxies `/api` to `127.0.0.1:8000`, so there is no CORS or base-URL wiring in dev.
The backend needs Python 3.11–3.13 (OSMnx's geo stack has no 3.14 wheels yet); the
Makefile pins `python3.12`.

## API

| Endpoint | Body | Returns |
| --- | --- | --- |
| `GET /api/health` | — | `{"status":"ok"}` |
| `POST /api/network` | `center`, `dist`, `network_type` | street edges as GeoJSON |
| `POST /api/route` | `origin`, `dest`, `network_type` | shortest path LineString + length/duration |
| `POST /api/isochrone` | `center`, `minutes[]`, `network_type` | travel-time hulls as polygons |

Interactive docs at <http://127.0.0.1:8000/docs>.

Points are `{"lat": ..., "lng": ...}`. First request for an area downloads from
Overpass (seconds); after that it is served from an in-memory LRU plus OSMnx's
on-disk cache in `backend/.cache/`.

## How it fits together

**Backend** — `app/services/graph.py` holds all the OSMnx work: graph download and
caching, a scipy KD-tree for nearest-node snapping (avoids OSMnx's scikit-learn
dependency), shortest paths, and numpy/scipy convex-hull isochrones. Routes in
`app/routers/network.py` are plain `def`, so Starlette runs the blocking geo work in
its threadpool instead of the event loop. Validation and response shapes live in
`app/schemas.py`; knobs (CORS, cache size, max radius) in `app/config.py` via env
vars prefixed `IGNITION_`.

**Frontend** — state is one vanilla Zustand store (`src/store/map-store.ts`) holding
picks, results, and request status; `src/store/solid-zustand.ts` is a 10-line adapter
turning a store slice into a Solid signal. `MapView.tsx` owns the MapLibre instance and
pushes store state into GeoJSON sources through `setData` — the map is never
re-rendered by the framework, only fed. `Panel.tsx` is pure UI over the same store.
Adding a feature usually means: an endpoint in the router, a method on the store, a
source/layer pair in `MapView`.

## Commands

```bash
make api      # backend only, with reload
make web      # frontend only
make build    # production bundle
make check    # tsc --noEmit
```
