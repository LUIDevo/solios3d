from fastapi import APIRouter, HTTPException

from app import schemas
from app.services import graph as graph_service
from app.services import matrix as matrix_service

router = APIRouter(prefix="/api", tags=["network"])


# Plain `def` (not `async def`): OSMnx work is blocking, so let Starlette run it
# in the threadpool and keep the event loop free.
@router.post("/network", response_model=schemas.GeoJSONResponse)
def network(req: schemas.NetworkRequest) -> schemas.GeoJSONResponse:
    """Street network around a point, as GeoJSON line features."""
    try:
        G = graph_service.get_graph(req.center.lat, req.center.lng, req.dist, req.network_type)
        return schemas.GeoJSONResponse(geojson=graph_service.edges_geojson(G))
    except graph_service.GraphError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/route", response_model=schemas.RouteResponse)
def route(req: schemas.RouteRequest) -> schemas.RouteResponse:
    """Shortest path between two points on the OSM network."""
    try:
        result = graph_service.shortest_route(
            (req.origin.lat, req.origin.lng),
            (req.dest.lat, req.dest.lng),
            network_type=req.network_type,
            dist=req.dist,
            weight=req.weight,
        )
    except graph_service.GraphError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return schemas.RouteResponse(**result)


@router.post("/isochrone", response_model=schemas.GeoJSONResponse)
def isochrone(req: schemas.IsochroneRequest) -> schemas.GeoJSONResponse:
    """Travel-time bands reachable from a point."""
    try:
        fc = graph_service.isochrones(
            (req.center.lat, req.center.lng),
            req.minutes,
            network_type=req.network_type,
            dist=req.dist,
        )
    except graph_service.GraphError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return schemas.GeoJSONResponse(geojson=fc)


@router.post("/matrix", response_model=schemas.MatrixResponse)
def matrix(req: schemas.MatrixRequest) -> schemas.MatrixResponse:
    """Quantised cell grid over OSM buildings, with a budget-filled selection."""
    try:
        result = matrix_service.build_matrix(
            req.center.lat,
            req.center.lng,
            dist=req.dist,
            budget_eur=req.budget_eur,
            weight=req.weight,
            bbox=tuple(req.bbox) if req.bbox else None,
            civic_only=req.civic_only,
        )
    except graph_service.GraphError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return schemas.MatrixResponse(**result)


@router.post("/region", response_model=schemas.RegionResponse)
def region(req: schemas.RegionRequest) -> schemas.RegionResponse:
    """Building geometry and precomputed shade for a view, cached per region.

    Independent of budget and weight, so the frontend fetches it once and re-colours
    locally when the sliders move. The region is pinned in the cache while active.
    """
    try:
        result = matrix_service.region_payload(tuple(req.bbox), req.city)
    except graph_service.GraphError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return schemas.RegionResponse(**result)


@router.post("/allocate", response_model=schemas.AllocateResponse)
def allocate(req: schemas.AllocateRequest) -> schemas.AllocateResponse:
    """Re-run only the budget/weight allocation against a cached region.

    Geometry and shade are untouched, so this is milliseconds and never recomputes
    physics. The frontend merges the returned selection into the geometry it already
    holds, so moving a slider does not re-download buildings.
    """
    try:
        result = matrix_service.allocate_view(
            tuple(req.bbox), req.budget_eur, req.weight, req.city, req.civic_only
        )
    except graph_service.GraphError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return schemas.AllocateResponse(**result)


@router.get("/cities")
def cities() -> dict[str, list[dict[str, object]]]:
    """Cities this install has data for, for the picker in the map."""
    from app import cities as city_registry

    return {"cities": city_registry.available()}
