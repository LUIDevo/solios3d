import type { FeatureCollection } from "geojson";
import {
  type GeoJSONSource,
  type MapMouseEvent,
  Map as MapLibreMap,
  NavigationControl,
} from "maplibre-gl";
import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";
import type { CellProps } from "../lib/api";
import { matrix, matrixStore } from "../store/matrix-store";
import { useStore } from "../store/solid-zustand";

const STYLE = "https://tiles.openfreemap.org/styles/dark";
const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };

/** One quantisation band is this many metres of extrusion. */
const METRES_PER_LEVEL = 34;
/** Cells outside the plan stay low so the funded ones read as the answer. */
const UNFUNDED_HEIGHT_SCALE = 0.35;
const UNSELECTED = "#1f1d19";

const bandColour = (channel: string, ramp: string[]) => [
  "match",
  ["get", "level"],
  1, ramp[1], 2, ramp[2], 3, ramp[3], 4, ramp[4], 5, ramp[5],
  UNSELECTED,
];

/** Metres between two points, near enough for a "you have panned away" check. */
function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_009;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat = ((a.lat + b.lat) / 2) * (Math.PI / 180);
  return Math.hypot(dLat, dLng * Math.cos(lat)) * R;
}

export function MatrixMap() {
  let container!: HTMLDivElement;
  const [map, setMap] = createSignal<MapLibreMap | null>(null);
  const [drifted, setDrifted] = createSignal(false);

  const cells = useStore(matrixStore, (s) => s.cells);
  const selected = useStore(matrixStore, (s) => s.selected);
  const centre = useStore(matrixStore, (s) => s.center);

  onMount(() => {
    const instance = new MapLibreMap({
      container,
      style: STYLE,
      center: [matrix.center.lng, matrix.center.lat],
      zoom: 14.1,
      pitch: 52,
      bearing: -28,
      maxPitch: 70,
      attributionControl: { compact: true },
    });

    instance.addControl(new NavigationControl({ visualizePitch: true }), "top-right");

    instance.on("load", () => {
      instance.addSource("cells", { type: "geojson", data: EMPTY });

      instance.addLayer({
        id: "cells-lattice",
        type: "line",
        source: "cells",
        paint: { "line-color": "#2a2924", "line-width": 1, "line-opacity": 0.85 },
      });

      instance.addLayer({
        id: "cells-extrusion",
        type: "fill-extrusion",
        source: "cells",
        filter: [">", ["get", "level"], 0],
        paint: {
          "fill-extrusion-height": [
            "case",
            ["get", "selected"],
            ["*", ["get", "level"], METRES_PER_LEVEL],
            ["*", ["get", "level"], METRES_PER_LEVEL * UNFUNDED_HEIGHT_SCALE],
          ] as never,
          "fill-extrusion-base": 0,
          "fill-extrusion-vertical-gradient": true,
          "fill-extrusion-color": [
            "case",
            ["!", ["get", "selected"]],
            UNSELECTED,
            ["==", ["get", "channel"], "power"],
            bandColour("power", ["", "#8d5f00", "#a87200", "#be8800", "#d79b00", "#ebb500"]),
            bandColour("cooling", ["", "#004020", "#00602f", "#008145", "#00a257", "#42cb80"]),
          ] as never,
        },
      });

      instance.addLayer({
        id: "cells-focus",
        type: "line",
        source: "cells",
        filter: ["==", ["get", "id"], "__none__"],
        paint: { "line-color": "#f5f4f0", "line-width": 2 },
      });

      instance.on("click", "cells-extrusion", (e: MapMouseEvent & { features?: unknown[] }) => {
        const feature = e.features?.[0] as { properties: CellProps } | undefined;
        if (feature) matrix.selectCell(feature.properties);
      });
      instance.on("mouseenter", "cells-extrusion", () => {
        instance.getCanvas().style.cursor = "pointer";
      });
      instance.on("mouseleave", "cells-extrusion", () => {
        instance.getCanvas().style.cursor = "";
      });

      setMap(instance);
    });

    // Panning away leaves the grid behind; offer to recompute rather than refetch
    // on every idle frame.
    instance.on("moveend", () => {
      const c = instance.getCenter();
      setDrifted(metresBetween(matrixStore.getState().center, { lat: c.lat, lng: c.lng }) > 450);
    });

    onCleanup(() => instance.remove());
  });

  createEffect(() => {
    const instance = map();
    if (!instance) return;
    const source = instance.getSource("cells") as GeoJSONSource | undefined;
    source?.setData(cells() ?? EMPTY);
  });

  createEffect(() => {
    const instance = map();
    if (!instance || !instance.getLayer("cells-focus")) return;
    instance.setFilter("cells-focus", ["==", ["get", "id"], selected()?.id ?? "__none__"]);
  });

  // Keep the camera with the study area when the centre itself changes.
  createEffect(() => {
    const instance = map();
    const c = centre();
    if (!instance) return;
    instance.easeTo({ center: [c.lng, c.lat], duration: 600 });
    setDrifted(false);
  });

  const recompute = () => {
    const instance = map();
    if (!instance) return;
    const c = instance.getCenter();
    matrix.setCenter({ lat: c.lat, lng: c.lng });
    matrix.selectCell(null);
    void matrix.run();
    setDrifted(false);
  };

  return (
    <>
      <div ref={container} class="h-full w-full" />
      <Show when={drifted()}>
        <button
          type="button"
          onClick={recompute}
          class="absolute top-4 left-1/2 z-10 -translate-x-1/2 rounded-lg border border-dark-edge bg-dark-surface px-3 py-2 text-[12.5px] font-medium text-dark-text shadow-float-dark"
        >
          Recompute for this view
        </button>
      </Show>
    </>
  );
}
