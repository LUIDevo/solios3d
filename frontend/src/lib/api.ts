import type { FeatureCollection } from "geojson";

// Vite proxies /api to the FastAPI server in dev; same-origin in production.
const BASE = "/api";

export type LngLat = { lng: number; lat: number };
export type Channel = "power" | "cooling";

export type CellProps = {
  id: string;
  channel: Channel;
  level: number;
  selected: boolean;
  roofs: number;
  roof_area_m2: number;
  capacity_kwp: number;
  yield_mwh: number;
  cooling_c: number;
  capital_eur: number;
};

export type Summary = {
  cells_total: number;
  cells_selected: number;
  roofs_selected: number;
  capacity_kwp: number;
  yield_gwh: number;
  cooling_c: number;
  capital_eur: number;
  budget_eur: number;
  budget_used: number;
  cell_m: number;
};

export type MatrixRequest = {
  center: LngLat;
  dist: number;
  cell_m: number;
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
      dist: req.dist,
      cell_m: req.cell_m,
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
