import type { FeatureCollection } from "geojson";
import { createStore } from "zustand/vanilla";
import {
  fetchAllocate,
  fetchCities,
  fetchRegion,
  type Allocation,
  type Bbox,
  type City,
  type BuildingProps,
  type LngLat,
  type RegionData,
  type Summary,
} from "../lib/api";

export type Basemap = "dark" | "light" | "satellite";

export type Status = "idle" | "loading" | "error";

/** What a run is actually doing. Fetching a region is seconds and fetching an
 *  allocation is milliseconds, so reporting both as "solving" made the fast half
 *  look broken and the slow half look hung. */
export type Phase = "region" | "allocate" | null;

export type MatrixState = {
  center: LngLat;
  bbox: Bbox | null;
  tooLarge: boolean;
  budget: number;
  /** Hold the allocator to public estate — the only roofs a city can actually fund. */
  civicOnly: boolean;
  basemap: Basemap;
  city: string | null;
  prefetch: "idle" | "loading" | "ready";
  cities: City[];

  cells: FeatureCollection | null;
  summary: Summary | null;
  selected: BuildingProps | null;
  status: Status;
  phase: Phase;
  error: string | null;
  lastRunMs: number | null;
  /** When the current run started, so the UI can count up while it waits. */
  startedAt: number | null;

  // Geometry is immutable per region, so it lives in a client-side cache keyed by
  // the snapped region bbox. Moving the budget re-runs only the
  // (tiny) allocation against the region the viewport already holds — the buildings
  // and shadows are never re-downloaded or recomputed while they are in frame.
  regions: Record<string, RegionData>;
  currentRegionKey: string | null;

  setBudget: (budget: number) => void;
  setCivicOnly: (civicOnly: boolean) => void;
  setBbox: (bbox: Bbox) => void;
  setTooLarge: (tooLarge: boolean) => void;
  setCenter: (center: LngLat) => void;
  setBasemap: (basemap: Basemap) => void;
  setCity: (id: string) => void;
  /** Load a city's opening view up front, so entering the map paints immediately. */
  prefetchCity: (id: string) => Promise<void>;
  loadCities: () => Promise<void>;
  selectCell: (cell: BuildingProps | null) => void;
  run: () => Promise<void>;
};

// One request in flight; a newer one supersedes it.
let inflight: AbortController | null = null;
let debounce: ReturnType<typeof setTimeout> | null = null;

const isAbort = (err: unknown) => err instanceof DOMException && err.name === "AbortError";

// Matches the backend's BBOX_SNAP_DEG so a small pan stays on one cached region.
const BBOX_SNAP = 0.0015;
// The most regions held client-side. Regions are big; beyond this we evict the
// least-recently visited ones (insertion order, string keys are ordered).
const MAX_REGIONS = 16;

/** The opening view's footprint. The welcome screen fetches exactly this box while
 *  it is on screen, and the map asks for exactly this box on its first sync, so the
 *  handover costs no requests at all. */
export const SPAWN_HALF_M = 2600;

export function spawnBbox(c: LngLat): Bbox {
  const dLat = SPAWN_HALF_M / 110_574;
  const dLng = SPAWN_HALF_M / (111_320 * Math.cos((c.lat * Math.PI) / 180));
  return [c.lng - dLng, c.lat - dLat, c.lng + dLng, c.lat + dLat];
}

function snapBbox(b: Bbox): Bbox {
  return [
    Math.floor(b[0] / BBOX_SNAP) * BBOX_SNAP,
    Math.floor(b[1] / BBOX_SNAP) * BBOX_SNAP,
    Math.ceil(b[2] / BBOX_SNAP) * BBOX_SNAP,
    Math.ceil(b[3] / BBOX_SNAP) * BBOX_SNAP,
  ];
}

const bboxKey = (b: Bbox): string => b.map((v) => v.toFixed(4)).join(",");

/** Is `inner` fully inside `outer`? */
function covers(outer: Bbox, inner: Bbox): boolean {
  return outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3];
}

/** Merge a per-building allocation into a region's static geometry features. */
function applyAllocation(geojson: FeatureCollection, allocation: Allocation): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: geojson.features.map((feature) => {
      const props = feature.properties as Record<string, unknown> | null;
      const id = props?.id as string | undefined;
      const alloc = id ? allocation[id] : undefined;
      if (!alloc) return feature;
      return { ...feature, properties: { ...feature.properties, ...alloc } };
    }),
  };
}

function pruneRegions(regions: Record<string, RegionData>): Record<string, RegionData> {
  const keys = Object.keys(regions);
  if (keys.length <= MAX_REGIONS) return regions;
  const drop = keys.slice(0, keys.length - MAX_REGIONS);
  const next = { ...regions };
  for (const key of drop) delete next[key];
  return next;
}

export const matrixStore = createStore<MatrixState>((set, get) => {
  /** Re-running after a budget change only redoes the allocation, so it is
      cheap enough to fire while a slider handle is still moving. */
  const scheduleRun = (ms = 220) => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => void get().run(), ms);
  };

  return {
    center: { lat: 40.7295, lng: -73.9965 },
    bbox: null,
    tooLarge: false,
    budget: 12_400_000,
    civicOnly: true,
    basemap: "dark",
    city: null,
    prefetch: "idle",
    cities: [],

    cells: null,
    summary: null,
    selected: null,
    status: "idle",
    phase: null,
    error: null,
    lastRunMs: null,
    startedAt: null,

    regions: {},
    currentRegionKey: null,

    setBudget: (budget) => {
      set({ budget });
      scheduleRun(400);
    },
    setCivicOnly: (civicOnly) => {
      set({ civicOnly });
      scheduleRun(0);
    },
    setBbox: (bbox) => {
      set({ bbox, tooLarge: false });
      scheduleRun(150);
    },
    setTooLarge: (tooLarge) => set({ tooLarge }),
    setCenter: (center) => set({ center }),
    setBasemap: (basemap) => set({ basemap }),

    loadCities: async () => {
      const cities = await fetchCities();
      if (!cities.length) return;
      const current = get().city ?? cities[0]!.id;
      const city = cities.find((c) => c.id === current) ?? cities[0]!;
      set({ cities, city: city.id, center: { lat: city.lat, lng: city.lng }, budget: city.budget_eur });
    },

    prefetchCity: async (id) => {
      const city = get().cities.find((c) => c.id === id);
      if (!city) return;
      if (get().city !== id) get().setCity(id);
      set({ prefetch: "loading" });
      try {
        const centre = { lat: city.lat, lng: city.lng };
        const snapped = snapBbox(spawnBbox(centre));
        const key = bboxKey(snapped);
        const res = await fetchRegion(snapped, id);
        const region = {
          bbox: res.summary.region_bbox as Bbox,
          geojson: res.geojson,
          summary: res.summary,
        };
        const { allocation, summary } = await fetchAllocate(
          region.bbox, id, city.budget_eur, get().civicOnly,
        );
        // Picking a second city before the first has answered used to let the older
        // response land last, writing its centre and its buildings over the city the
        // user actually chose — the label said one city while the map showed another.
        if (get().city !== id) return;
        set({
          regions: pruneRegions({ ...get().regions, [key]: region }),
          currentRegionKey: key,
          cells: applyAllocation(region.geojson, allocation),
          summary,
          bbox: snapped,
          center: centre,
          status: "idle",
          prefetch: "ready",
        });
      } catch {
        // Not fatal: the map will just load it the usual way on arrival.
        if (get().city === id) set({ prefetch: "idle" });
      }
    },

    setCity: (id) => {
      const city = get().cities.find((c) => c.id === id);
      if (!city || id === get().city) return;
      // Regions are keyed by bbox alone, so they have to go: the same coordinates
      // mean different buildings in a different city.
      set({
        city: id,
        center: { lat: city.lat, lng: city.lng },
        budget: city.budget_eur,
        regions: {},
        currentRegionKey: null,
        cells: null,
            summary: null,
        selected: null,
        bbox: null,
        error: null,
        prefetch: "idle",
      });
    },
    selectCell: (selected) => set({ selected }),

    run: async () => {
      const { bbox, budget, civicOnly } = get();
      if (!bbox) return;
      inflight?.abort();
      inflight = new AbortController();
      const signal = inflight.signal;
      const startedAt = performance.now();
      set({ status: "loading", phase: "allocate", error: null, startedAt });
      try {
        // --- region: geometry, fetched once and cached per region ---
        const snapped = snapBbox(bbox);
        let key = bboxKey(snapped);
        let region = get().regions[key];
        if (!region) {
          // A previously-loaded region may already cover this view under a different
          // snapped key (a small pan within a loaded region). Reuse it — no fetch.
          const existing = Object.entries(get().regions).find(([, r]) => covers(r.bbox, snapped));
          if (existing) {
            key = existing[0];
            region = existing[1];
          } else {
            // The only slow half. Everything else in a run is milliseconds.
            set({ phase: "region" });
            const res = await fetchRegion(snapped, get().city, signal);
            region = {
              bbox: res.summary.region_bbox as Bbox,
              geojson: res.geojson,
                  summary: res.summary,
            };
            set({ regions: pruneRegions({ ...get().regions, [key]: region }) });
          }
        }
        const current = region;

        // --- allocation: budget only, never re-downloads geometry ---
        set({ phase: "allocate" });
        const requested = get().city;
        const { allocation, summary } = await fetchAllocate(current.bbox, requested, budget, civicOnly, signal);
        if (get().city !== requested) return;
        set({
          cells: applyAllocation(current.geojson, allocation),
          summary,
          currentRegionKey: key,
          status: "idle",
          phase: null,
          startedAt: null,
          lastRunMs: Math.round(performance.now() - startedAt),
        });
      } catch (err) {
        if (isAbort(err)) return;
        // Drop the bbox: it describes a view we never actually computed.
        set({
          status: "error",
          phase: null,
          startedAt: null,
          error: (err as Error).message ?? String(err),
          bbox: null,
        });
      }
    },
  };
});

/** The selected city's currency symbol, for anything that prints money. */
export const currencySymbol = (state: MatrixState): string =>
  state.cities.find((c) => c.id === state.city)?.symbol ?? "$";

export const matrix = matrixStore.getState();

// Handle for driving state from the console (and from tests) in dev.
if (import.meta.env.DEV) {
  (window as unknown as { __store?: typeof matrixStore }).__store = matrixStore;
}
