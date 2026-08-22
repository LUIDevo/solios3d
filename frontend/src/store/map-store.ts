import type { Feature, FeatureCollection, LineString } from "geojson";
import { createStore } from "zustand/vanilla";
import { api, type LngLat, type NetworkType } from "../lib/api";

export type Mode = "route" | "isochrone";
export type Status = "idle" | "loading" | "error";

export type MapState = {
  mode: Mode;
  networkType: NetworkType;
  origin: LngLat | null;
  dest: LngLat | null;
  center: LngLat | null;
  route: Feature<LineString> | null;
  stats: { length_m: number; duration_s: number } | null;
  isochrone: FeatureCollection | null;
  network: FeatureCollection | null;
  status: Status;
  error: string | null;

  setMode: (mode: Mode) => void;
  setNetworkType: (networkType: NetworkType) => void;
  pick: (at: LngLat) => void;
  loadNetwork: (at: LngLat, dist?: number) => Promise<void>;
  clear: () => void;
};

// One in-flight request at a time; a new pick cancels the stale one.
let inflight: AbortController | null = null;

function begin(): AbortSignal {
  inflight?.abort();
  inflight = new AbortController();
  return inflight.signal;
}

const isAbort = (err: unknown) => err instanceof DOMException && err.name === "AbortError";

export const mapStore = createStore<MapState>((set, get) => ({
  mode: "route",
  networkType: "drive",
  origin: null,
  dest: null,
  center: null,
  route: null,
  stats: null,
  isochrone: null,
  network: null,
  status: "idle",
  error: null,

  setMode: (mode) =>
    set({ mode, status: "idle", error: null, route: null, stats: null, isochrone: null }),

  setNetworkType: (networkType) => set({ networkType }),

  pick: (at) => {
    const { mode, networkType, origin, dest } = get();

    if (mode === "isochrone") {
      set({ center: at, status: "loading", error: null });
      const signal = begin();
      api
        .isochrone(at, [5, 10, 15], networkType, signal)
        .then(({ geojson }) => set({ isochrone: geojson, status: "idle" }))
        .catch((err) => {
          if (!isAbort(err)) set({ status: "error", error: String(err.message ?? err) });
        });
      return;
    }

    // Route mode: first click sets the origin, second the destination, third restarts.
    if (!origin || dest) {
      set({ origin: at, dest: null, route: null, stats: null, status: "idle", error: null });
      return;
    }

    set({ dest: at, status: "loading", error: null });
    const signal = begin();
    api
      .route(origin, at, networkType, signal)
      .then((res) =>
        set({
          route: res.geojson,
          stats: { length_m: res.length_m, duration_s: res.duration_s },
          status: "idle",
        }),
      )
      .catch((err) => {
        if (!isAbort(err)) set({ status: "error", error: String(err.message ?? err) });
      });
  },

  loadNetwork: async (at, dist = 1200) => {
    set({ status: "loading", error: null });
    try {
      const { geojson } = await api.network(at, dist, get().networkType);
      set({ network: geojson, status: "idle" });
    } catch (err) {
      if (!isAbort(err)) set({ status: "error", error: String((err as Error).message ?? err) });
    }
  },

  clear: () => {
    inflight?.abort();
    set({
      origin: null,
      dest: null,
      center: null,
      route: null,
      stats: null,
      isochrone: null,
      network: null,
      status: "idle",
      error: null,
    });
  },
}));

export const mapActions = mapStore.getState();
