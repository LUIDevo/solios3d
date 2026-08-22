import type { Feature, FeatureCollection, LineString } from "geojson";

// Vite proxies /api to the FastAPI server in dev; same-origin in production.
const BASE = "/api";

export type LngLat = { lng: number; lat: number };
export type NetworkType = "drive" | "walk" | "bike" | "all";

export type RouteResponse = {
  geojson: Feature<LineString>;
  length_m: number;
  duration_s: number;
  node_count: number;
};

async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const payload = (await res.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(payload?.detail ?? `${res.status} ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

const point = (p: LngLat) => ({ lat: p.lat, lng: p.lng });

export const api = {
  health: () => fetch(`${BASE}/health`).then((r) => r.ok),

  network: (center: LngLat, dist: number, network_type: NetworkType, signal?: AbortSignal) =>
    post<{ geojson: FeatureCollection }>(
      "/network",
      { center: point(center), dist, network_type },
      signal,
    ),

  route: (origin: LngLat, dest: LngLat, network_type: NetworkType, signal?: AbortSignal) =>
    post<RouteResponse>("/route", { origin: point(origin), dest: point(dest), network_type }, signal),

  isochrone: (
    center: LngLat,
    minutes: number[],
    network_type: NetworkType,
    signal?: AbortSignal,
  ) =>
    post<{ geojson: FeatureCollection }>(
      "/isochrone",
      { center: point(center), minutes, network_type },
      signal,
    ),
};
