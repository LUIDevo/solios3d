from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="IGNITION_", env_file=".env", extra="ignore")

    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]
    cache_dir: Path = Path(".cache/osmnx")
    # Guardrail: OSM downloads grow ~quadratically with radius.
    max_dist_m: int = 5000
    # Number of street networks held in memory at once.
    graph_cache_size: int = 8
    # Above this the shadow pass takes long enough that refusing is kinder.
    max_buildings: int = 6000


@lru_cache
def get_settings() -> Settings:
    return Settings()
