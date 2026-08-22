.PHONY: install dev api web build check clean

install:
	cd backend && python3.12 -m venv .venv && .venv/bin/pip install -e .
	cd frontend && npm install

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
	rm -rf frontend/node_modules frontend/dist backend/.venv backend/.cache
