import type { FeatureCollection } from "geojson";
import mapboxgl from "mapbox-gl";
import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";
import { mapActions, mapStore } from "../store/map-store";
import { useStore } from "../store/solid-zustand";

const TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;
const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };

const setData = (map: mapboxgl.Map, id: string, data: GeoJSON.GeoJSON) => {
  const source = map.getSource(id) as mapboxgl.GeoJSONSource | undefined;
  source?.setData(data);
};

export function MapView() {
  let container!: HTMLDivElement;
  const [map, setMap] = createSignal<mapboxgl.Map | null>(null);

  const route = useStore(mapStore, (s) => s.route);
  const isochrone = useStore(mapStore, (s) => s.isochrone);
  const network = useStore(mapStore, (s) => s.network);
  const marks = useStore(mapStore, (s) => [s.origin, s.dest, s.center] as const);

  onMount(() => {
    if (!TOKEN) return;
    mapboxgl.accessToken = TOKEN;

    const instance = new mapboxgl.Map({
      container,
      style: "mapbox://styles/mapbox/dark-v11",
      center: [-73.9857, 40.7484],
      zoom: 13,
    });

    instance.addControl(new mapboxgl.NavigationControl({ visualizePitch: true }), "bottom-right");
    instance.on("click", (e) => mapActions.pick({ lng: e.lngLat.lng, lat: e.lngLat.lat }));
    instance.getCanvas().style.cursor = "crosshair";

    instance.on("load", () => {
      for (const id of ["network", "isochrone", "route", "marks"]) {
        instance.addSource(id, { type: "geojson", data: EMPTY });
      }

      instance.addLayer({
        id: "network-lines",
        type: "line",
        source: "network",
        paint: { "line-color": "#64748b", "line-width": 1, "line-opacity": 0.55 },
      });

      instance.addLayer({
        id: "isochrone-fill",
        type: "fill",
        source: "isochrone",
        paint: {
          "fill-color": [
            "interpolate",
            ["linear"],
            ["get", "minutes"],
            5,
            "#22d3ee",
            10,
            "#6366f1",
            15,
            "#a855f7",
          ],
          "fill-opacity": 0.22,
        },
      });
      instance.addLayer({
        id: "isochrone-line",
        type: "line",
        source: "isochrone",
        paint: { "line-color": "#e2e8f0", "line-width": 1, "line-opacity": 0.5 },
      });

      instance.addLayer({
        id: "route-casing",
        type: "line",
        source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#0f172a", "line-width": 8 },
      });
      instance.addLayer({
        id: "route-line",
        type: "line",
        source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#f97316", "line-width": 4 },
      });

      instance.addLayer({
        id: "marks-dots",
        type: "circle",
        source: "marks",
        paint: {
          "circle-radius": 6,
          "circle-color": ["match", ["get", "role"], "origin", "#22c55e", "dest", "#ef4444", "#38bdf8"],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#0f172a",
        },
      });

      setMap(instance);
    });

    onCleanup(() => instance.remove());
  });

  // Push store state into map sources whenever either side changes.
  createEffect(() => {
    const instance = map();
    if (!instance) return;
    setData(instance, "route", route() ?? EMPTY);
    setData(instance, "isochrone", isochrone() ?? EMPTY);
    setData(instance, "network", network() ?? EMPTY);
    setData(instance, "marks", {
      type: "FeatureCollection",
      features: marks().flatMap((p, i) =>
        p
          ? [
              {
                type: "Feature" as const,
                geometry: { type: "Point" as const, coordinates: [p.lng, p.lat] },
                properties: { role: ["origin", "dest", "center"][i] },
              },
            ]
          : [],
      ),
    });
  });

  return (
    <>
      <div ref={container} class="absolute inset-0" />
      <Show when={!TOKEN}>
        <div class="absolute inset-0 grid place-items-center bg-slate-950 p-8 text-center text-slate-300">
          <div class="max-w-md space-y-2">
            <p class="text-lg font-medium text-slate-100">No Mapbox token</p>
            <p class="text-sm">
              Copy <code class="rounded bg-slate-800 px-1">frontend/.env.example</code> to{" "}
              <code class="rounded bg-slate-800 px-1">.env</code> and set{" "}
              <code class="rounded bg-slate-800 px-1">VITE_MAPBOX_TOKEN</code>.
            </p>
          </div>
        </div>
      </Show>
    </>
  );
}
