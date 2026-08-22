from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from app.config import get_settings
from app.routers import network

settings = get_settings()

app = FastAPI(title="Ignition API", version="0.1.0")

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
