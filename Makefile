.PHONY: install dev api web build check clean data

install:
	cd backend && python3.12 -m venv .venv && .venv/bin/pip install -e .
	cd frontend && npm install

# One-off, per city: download an OSM extract and precompute the shadow physics.
# After this the app makes no remote API calls at all. CITY is the Geofabrik path;
# NAME is the id in app/cities.py, and every output is named after it. Both have to
# be given together, or you will build one city into another city's files.
CITY ?= europe/germany/hamburg
NAME ?= hamburg
data:
	mkdir -p backend/data
	curl -L -o backend/data/$(NAME).osm.pbf https://download.geofabrik.de/$(CITY)-latest.osm.pbf
	cd backend && .venv/bin/python scripts/build_buildings.py data/$(NAME).osm.pbf data/$(NAME)-buildings.fgb
	cd backend && .venv/bin/python scripts/build_civic.py data/$(NAME).osm.pbf data/$(NAME)-civic.csv
	cd backend && .venv/bin/python scripts/precompute.py data/$(NAME)-buildings.fgb data/$(NAME)-solar.fgb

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
