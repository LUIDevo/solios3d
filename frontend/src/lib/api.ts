import type { FeatureCollection } from "geojson";

// Vite proxies /api to the FastAPI server in dev; same-origin in production.
const BASE = "/api";

export type LngLat = { lng: number; lat: number };
export type Channel = "power" | "cooling";

export type BuildingProps = {
  id: string;
  channel: Channel;
  level: number;
  selected: boolean;
  eligible: boolean;
  height_m: number;
  storeys: number;
  roof_area_m2: number;
  roof_shaded_pct: number;
  capacity_kwp: number;
  yield_mwh: number;
  street_shade_m2: number;
  cooling_c: number;
  capital_eur: number;
};

/** Kept for the panels that are parked while the map is the focus. */
export type CellProps = BuildingProps;

export type Summary = {
  buildings_total: number;
  buildings_eligible: number;
  roofs_selected: number;
  capacity_kwp: number;
  yield_gwh: number;
  cooling_c: number;
  street_shade_ha: number;
  mean_roof_shading_pct: number;
  capital_eur: number;
  budget_eur: number;
  budget_used: number;
  sun: { altitude: number; azimuth: number; hour: number };
};

export type Bbox = [west: number, south: number, east: number, north: number];

export type MatrixRequest = {
  center: LngLat;
  bbox: Bbox | null;
  budget_eur: number;
  weight: number;
};

export type MatrixResponse = { geojson: FeatureCollection; summary: Summary };

export async function fetchMatrix(req: MatrixRequest, signal?: AbortSignal): Promise<MatrixResponse> {
  const res = await fetch(`${BASE}/matrix`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      center: { lat: req.center.lat, lng: req.center.lng },
      bbox: req.bbox,
      budget_eur: req.budget_eur,
      weight: req.weight,
    }),
    signal,
  });
  if (!res.ok) {
    const payload = (await res.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(payload?.detail ?? `${res.status} ${res.statusText}`);
  }
  return res.json() as Promise<MatrixResponse>;
}
