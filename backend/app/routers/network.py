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
        )
    except graph_service.GraphError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return schemas.MatrixResponse(**result)
