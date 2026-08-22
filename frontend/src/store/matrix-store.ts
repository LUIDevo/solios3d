import type { FeatureCollection } from "geojson";
import { createStore } from "zustand/vanilla";
import { fetchMatrix, type Bbox, type BuildingProps, type LngLat, type Summary } from "../lib/api";

export type Status = "idle" | "loading" | "error";

export type MatrixState = {
  center: LngLat;
  bbox: Bbox | null;
  tooLarge: boolean;
  budget: number;
  weight: number;

  cells: FeatureCollection | null;
  shade: FeatureCollection | null;
  summary: Summary | null;
  selected: BuildingProps | null;
  status: Status;
  error: string | null;
  lastRunMs: number | null;

  setWeight: (weight: number) => void;
  setBudget: (budget: number) => void;
  setBbox: (bbox: Bbox) => void;
  setTooLarge: (tooLarge: boolean) => void;
  setCenter: (center: LngLat) => void;
  selectCell: (cell: BuildingProps | null) => void;
  run: () => Promise<void>;
};

// One request in flight; a newer one supersedes it.
let inflight: AbortController | null = null;
let debounce: ReturnType<typeof setTimeout> | null = null;

const isAbort = (err: unknown) => err instanceof DOMException && err.name === "AbortError";

export const matrixStore = createStore<MatrixState>((set, get) => {
  /** Re-running after a weight change only redoes the allocation server-side,
      so it is cheap enough to fire while the handle is still moving. */
  const scheduleRun = (ms = 220) => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => void get().run(), ms);
  };

  return {
    center: { lat: 53.5503, lng: 9.9337 },
    bbox: null,
    tooLarge: false,
    budget: 12_400_000,
    weight: 0.6,

    cells: null,
    shade: null,
    summary: null,
    selected: null,
    status: "idle",
    error: null,
    lastRunMs: null,

    setWeight: (weight) => {
      set({ weight });
      scheduleRun();
    },
    setBudget: (budget) => {
      set({ budget });
      scheduleRun(400);
    },
    setBbox: (bbox) => {
      set({ bbox, tooLarge: false });
      scheduleRun(150);
    },
    setTooLarge: (tooLarge) => set({ tooLarge }),
    setCenter: (center) => set({ center }),
    selectCell: (selected) => set({ selected }),

    run: async () => {
      const { center, bbox, budget, weight } = get();
      inflight?.abort();
      inflight = new AbortController();
      const startedAt = performance.now();
      set({ status: "loading", error: null });
      try {
        const { geojson, shade, summary } = await fetchMatrix(
          { center, bbox, budget_eur: budget, weight },
          inflight.signal,
        );
        set({
          cells: geojson,
          shade,
          summary,
          status: "idle",
          lastRunMs: Math.round(performance.now() - startedAt),
        });
      } catch (err) {
        if (isAbort(err)) return;
        // Drop the bbox: it describes a view we never actually computed.
        set({ status: "error", error: (err as Error).message ?? String(err), bbox: null });
      }
    },
  };
});

export const matrix = matrixStore.getState();
