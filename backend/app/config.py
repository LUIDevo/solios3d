from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="IGNITION_", env_file=".env", extra="ignore")

    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]
    cache_dir: Path = Path(".cache/osmnx")
    # Guardrail: OSM downloads grow ~quadratically with radius.
    max_dist_m: int = 5000
    # Number of regions held in memory at once. Regions are pinned while they are
    # under the viewport, so a panning session never evicts what it is looking at;
    # this is the budget for all the *other* regions it has visited recently.
    graph_cache_size: int = 24
    # A safety valve for absurd viewports. Scoring is columns-only and costs ~200 ms for
    # 68k buildings; DRAW_ALL_LIMIT in matrix.py governs how many are actually drawn.
    max_buildings: int = 150000
    # Local OSM extract built by scripts/build_buildings.py. When present nothing is
    # fetched from a remote API; when absent the code falls back to Overpass.
    # Unshaded annual yield per kWp. A property of latitude and climate, not of code:
    # ~950 for northern Germany, ~1300 for New York.
    specific_yield: float = 1300.0
    extract_path: Path = Path("data/nyc-solar.fgb")


@lru_cache
def get_settings() -> Settings:
    return Settings()
