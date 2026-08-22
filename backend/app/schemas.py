from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field

Lat = Annotated[float, Field(ge=-90, le=90)]
Lng = Annotated[float, Field(ge=-180, le=180)]
NetworkType = Literal["drive", "walk", "bike", "all"]


class Point(BaseModel):
    lat: Lat
    lng: Lng


class NetworkRequest(BaseModel):
    center: Point
    dist: Annotated[int, Field(ge=100, le=20_000)] = 1200
    network_type: NetworkType = "drive"


class RouteRequest(BaseModel):
    origin: Point
    dest: Point
    network_type: NetworkType = "drive"
    # Radius of the network downloaded around the origin/dest midpoint.
    dist: Annotated[int, Field(ge=200, le=20_000)] = 2500
    weight: Literal["travel_time", "length"] = "travel_time"


class IsochroneRequest(BaseModel):
    center: Point
    minutes: Annotated[list[Annotated[int, Field(ge=1, le=60)]], Field(min_length=1, max_length=6)] = [5, 10]
    network_type: NetworkType = "walk"
    dist: Annotated[int, Field(ge=200, le=20_000)] = 2000


class RouteResponse(BaseModel):
    geojson: dict[str, Any]
    length_m: float
    duration_s: float
    node_count: int


class GeoJSONResponse(BaseModel):
    geojson: dict[str, Any]
