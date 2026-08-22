.PHONY: install dev api web build check clean data

install:
	cd backend && python3.12 -m venv .venv && .venv/bin/pip install -e .
	cd frontend && npm install

# One-off, per city: download an OSM extract and precompute the shadow physics.
# After this the app makes no remote API calls at all.
CITY ?= europe/germany/hamburg
data:
	mkdir -p backend/data
	curl -L -o backend/data/city-latest.osm.pbf https://download.geofabrik.de/$(CITY)-latest.osm.pbf
	cd backend && .venv/bin/python scripts/build_buildings.py data/city-latest.osm.pbf data/buildings.fgb
	cd backend && .venv/bin/python scripts/build_civic.py data/city-latest.osm.pbf data/hamburg-civic.csv
	cd backend && .venv/bin/python scripts/precompute.py data/buildings.fgb data/buildings-solar.fgb

api:
	cd backend && .venv/bin/uvicorn app.main:app --reload --port 8000

web:
	cd frontend && npm run dev

# Both servers in one terminal; Ctrl-C stops both.
dev:
	$(MAKE) -j2 api web

build:
	cd frontend && npm run build

check:
	cd frontend && npm run typecheck

clean:
	rm -rf frontend/node_modules frontend/dist backend/.venv backend/.cache backend/data
