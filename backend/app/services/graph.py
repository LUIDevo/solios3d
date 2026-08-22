"""Street-network loading, caching, and analysis on top of OSMnx.

Everything here is blocking/CPU-bound; call it from plain `def` FastAPI routes so
Starlette runs it in the threadpool instead of the event loop.
"""

from __future__ import annotations

import json
import math
import threading
from collections import OrderedDict
from typing import Any

import networkx as nx
import numpy as np
import osmnx as ox
from scipy.spatial import ConvexHull, QhullError

from app.config import get_settings

_settings = get_settings()
_settings.cache_dir.mkdir(parents=True, exist_ok=True)

ox.settings.use_cache = True
ox.settings.cache_folder = str(_settings.cache_dir)
ox.settings.log_console = False

_cache: OrderedDict[tuple, nx.MultiDiGraph] = OrderedDict()
_lock = threading.Lock()


class GraphError(RuntimeError):
    """Raised when a network can't be built or a query can't be answered."""


def _key(lat: float, lng: float, dist: int, network_type: str) -> tuple:
    # ~100 m grid so nearby requests reuse the same download.
    return (round(lat, 3), round(lng, 3), dist, network_type)


def get_graph(lat: float, lng: float, dist: int, network_type: str = "drive") -> nx.MultiDiGraph:
    """Download (or reuse) a routable graph centered on a point, with speeds attached."""
    dist = min(dist, _settings.max_dist_m)
    key = _key(lat, lng, dist, network_type)

    with _lock:
        hit = _cache.get(key)
        if hit is not None:
            _cache.move_to_end(key)
            return hit

    try:
        G = ox.graph.graph_from_point(
            (lat, lng), dist=dist, network_type=network_type, simplify=True
        )
        G = ox.routing.add_edge_speeds(G)
        G = ox.routing.add_edge_travel_times(G)
    except Exception as exc:  # network down, empty area, Overpass hiccup...
        raise GraphError(f"could not build a {network_type} network here: {exc}") from exc

    with _lock:
        _cache[key] = G
        _cache.move_to_end(key)
        while len(_cache) > _settings.graph_cache_size:
            _cache.popitem(last=False)
    return G


def edges_geojson(G: nx.MultiDiGraph) -> dict[str, Any]:
    """Edges as a GeoJSON FeatureCollection, trimmed to the fields a map needs."""
    gdf = ox.convert.graph_to_gdfs(G, nodes=False)
    keep = [c for c in ("name", "highway", "length", "speed_kph") if c in gdf.columns]
    gdf = gdf[[*keep, "geometry"]].reset_index(drop=True)
    # Lists (OSM ways can carry several names) don't survive JSON round-trips cleanly.
    for col in keep:
        if gdf[col].map(lambda v: isinstance(v, list)).any():
            gdf[col] = gdf[col].map(lambda v: ", ".join(map(str, v)) if isinstance(v, list) else v)
    return json.loads(gdf.to_json())


def _edge_coords(G: nx.MultiDiGraph, u: int, v: int, weight: str) -> list[list[float]]:
    """Coordinates along the cheapest u->v edge (parallel edges are common in OSM)."""
    data = min(G[u][v].values(), key=lambda d: d.get(weight, math.inf))
    geom = data.get("geometry")
    if geom is not None:
        return [[x, y] for x, y in geom.coords]
    return [[G.nodes[u]["x"], G.nodes[u]["y"]], [G.nodes[v]["x"], G.nodes[v]["y"]]]


def shortest_route(
    origin: tuple[float, float],
    dest: tuple[float, float],
    network_type: str = "drive",
    dist: int = 2500,
    weight: str = "travel_time",
) -> dict[str, Any]:
    """Shortest path between two lat/lng points as a GeoJSON LineString."""
    mid_lat, mid_lng = (origin[0] + dest[0]) / 2, (origin[1] + dest[1]) / 2
    # The network must cover both endpoints plus slack for detours.
    span = ox.distance.great_circle(origin[0], origin[1], dest[0], dest[1])
    G = get_graph(mid_lat, mid_lng, max(dist, int(span / 2) + 500), network_type)

    nodes = ox.distance.nearest_nodes(G, X=[origin[1], dest[1]], Y=[origin[0], dest[0]])
    orig_node, dest_node = int(nodes[0]), int(nodes[1])
    if orig_node == dest_node:
        raise GraphError("origin and destination snap to the same intersection")

    path = ox.routing.shortest_path(G, orig_node, dest_node, weight=weight)
    if not path:
        raise GraphError("no route found between those points")

    coords: list[list[float]] = []
    length_m = 0.0
    duration_s = 0.0
    for u, v in zip(path[:-1], path[1:]):
        data = min(G[u][v].values(), key=lambda d: d.get(weight, math.inf))
        length_m += float(data.get("length", 0.0))
        duration_s += float(data.get("travel_time", 0.0))
        segment = _edge_coords(G, u, v, weight)
        coords.extend(segment[1:] if coords else segment)

    return {
        "geojson": {
            "type": "Feature",
            "geometry": {"type": "LineString", "coordinates": coords},
            "properties": {"length_m": length_m, "duration_s": duration_s},
        },
        "length_m": length_m,
        "duration_s": duration_s,
        "node_count": len(path),
    }


def isochrones(
    center: tuple[float, float],
    minutes: list[int],
    network_type: str = "walk",
    dist: int = 2000,
) -> dict[str, Any]:
    """Convex-hull travel-time bands around a point (numpy + scipy, no extra deps)."""
    G = get_graph(center[0], center[1], dist, network_type)
    node = int(ox.distance.nearest_nodes(G, X=center[1], Y=center[0]))

    features = []
    for m in sorted(minutes, reverse=True):  # draw largest first so smaller bands sit on top
        sub = nx.ego_graph(G, node, radius=m * 60, distance="travel_time")
        pts = np.array([[d["x"], d["y"]] for _, d in sub.nodes(data=True)], dtype=float)
        if len(pts) < 3:
            continue
        try:
            hull = ConvexHull(pts)
        except QhullError:  # degenerate: all reachable nodes are collinear
            continue
        ring = pts[hull.vertices]
        ring = np.vstack([ring, ring[:1]])  # GeoJSON rings must close
        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "Polygon", "coordinates": [ring.tolist()]},
                "properties": {"minutes": m, "nodes": int(len(pts))},
            }
        )

    if not features:
        raise GraphError("not enough reachable network around that point")
    return {"type": "FeatureCollection", "features": features}
