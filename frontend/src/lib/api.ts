import type { FeatureCollection } from "geojson";

// Vite proxies /api to the FastAPI server in dev; same-origin in production.
const BASE = "/api";

export type LngLat = { lng: number; lat: number };
export type Channel = "power" | "cooling";

export type BuildingProps = {
  /** OSM id: the key an allocation is merged on. Unique; `label` is what is shown. */
  id: string;
  label: string;
  /** "" for private stock, otherwise government / education / health / civic. */
  civic_kind: string;
  civic_label: string;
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
  buildings_public: number;
  civic_only?: boolean;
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

export type MatrixResponse = {
  geojson: FeatureCollection;
  /** Street area in shadow at the design hour, as computed by the model. */
  shade: FeatureCollection;
  summary: Summary;
};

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
  return handle(res, signal);
}

/** Geometry + precomputed shade for a view, independent of budget and weight. */
export type RegionData = {
  bbox: Bbox;
  geojson: FeatureCollection;
  shade: FeatureCollection;
  summary: {
    buildings_total: number;
    buildings_eligible: number;
    mean_roof_shading_pct: number;
    region_bbox: number[];
    sun: Summary["sun"];
  };
};

/** Per-building selection keyed by building id, plus the headline numbers. */
export type Allocation = Record<
  string,
  { selected: boolean; channel: Channel; level: number }
>;

export type AllocateData = { allocation: Allocation; summary: Summary };

export type City = {
  id: string;
  label: string;
  lat: number;
  lng: number;
  specific_yield: number;
  /** Amounts are in the city's own currency; the field name is legacy. */
  budget_eur: number;
  currency: string;
  symbol: string;
};

/** Cities this install has data for. Empty means `make data` has not been run. */
export async function fetchCities(): Promise<City[]> {
  const res = await fetch(`${BASE}/cities`);
  if (!res.ok) return [];
  const payload = (await res.json()) as { cities: City[] };
  return payload.cities ?? [];
}

async function handle<T>(res: Response, signal?: AbortSignal): Promise<T> {
  if (!res.ok) {
    const payload = (await res.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(payload?.detail ?? `${res.status} ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

export async function fetchRegion(
  bbox: Bbox,
  city: string | null,
  signal?: AbortSignal,
): Promise<RegionData> {
  const res = await fetch(`${BASE}/region`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ bbox, city }),
    signal,
  });
  return handle<RegionData>(res, signal);
}

export async function fetchAllocate(
  bbox: Bbox,
  city: string | null,
  budget_eur: number,
  weight: number,
  civic_only: boolean,
  signal?: AbortSignal,
): Promise<AllocateData> {
  const res = await fetch(`${BASE}/allocate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ bbox, budget_eur, weight, city, civic_only }),
    signal,
  });
  return handle<AllocateData>(res, signal);
}
