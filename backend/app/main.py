import logging
import math
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from app import cities
from app.config import get_settings
from app.routers import network

settings = get_settings()
log = logging.getLogger("uvicorn.error")

# Enough around the centre to cover the opening viewport, so the demo's first frame
# is served from cache rather than paying for a cold region.
WARM_HALF_KM = 2.5


def _warm_default_city() -> None:
    from app.services import matrix

    try:
        city = cities.get(None)
    except FileNotFoundError as exc:
        log.warning("no city data: %s", exc)
        return
    d_lat = WARM_HALF_KM / 110.574
    d_lng = WARM_HALF_KM / (111.320 * math.cos(math.radians(city["lat"])))
    bbox = (
        city["lng"] - d_lng, city["lat"] - d_lat,
        city["lng"] + d_lng, city["lat"] + d_lat,
    )
    try:
        region = matrix.get_region(bbox, city["id"])
        log.info("warmed %s: %d buildings ready", city["label"], len(region["eligible"]))
    except Exception as exc:  # a cold start should never take the server down
        log.warning("could not warm %s: %s", city["label"], exc)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Off-thread so the server answers /health immediately while this runs.
    threading.Thread(target=_warm_default_city, daemon=True).start()
    yield


app = FastAPI(title="Ignition API", version="0.1.0", lifespan=lifespan)

# GeoJSON compresses extremely well; this is the cheapest win on the wire.
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(network.router)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
