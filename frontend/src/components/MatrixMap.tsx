import type { FeatureCollection } from "geojson";
import {
  type GeoJSONSource,
  type MapMouseEvent,
  Map as MapLibreMap,
  NavigationControl,
} from "maplibre-gl";
import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";
import type { Bbox, BuildingProps } from "../lib/api";
import { matrix, matrixStore } from "../store/matrix-store";
import { useStore } from "../store/solid-zustand";

const STYLE = "https://tiles.openfreemap.org/styles/dark";
const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };

/** Buildings are extruded to their real OSM height; nothing is invented. */
const UNSELECTED = "#211f1b";
const INELIGIBLE = "#1a1815";

const bandColour = (channel: string, ramp: string[]) => [
  "match",
  ["get", "level"],
  1, ramp[1], 2, ramp[2], 3, ramp[3], 4, ramp[4], 5, ramp[5],
  UNSELECTED,
];

/** Below this the viewport covers more city than the shadow pass can chew. */
const MIN_COMPUTE_ZOOM = 14;
/** Pitch pushes getBounds() out to the horizon, so clamp what we ask for. */
const MAX_HALF_SPAN_M = 1200;

/** The slice of the viewport worth computing, clamped so pitch cannot blow it up. */
function studyBbox(map: MapLibreMap): Bbox {
  const bounds = map.getBounds();
  const centre = map.getCenter();
  const dLat = MAX_HALF_SPAN_M / 110_574;
  const dLng = MAX_HALF_SPAN_M / (111_320 * Math.cos((centre.lat * Math.PI) / 180));
  return [
    Math.max(bounds.getWest(), centre.lng - dLng),
    Math.max(bounds.getSouth(), centre.lat - dLat),
    Math.min(bounds.getEast(), centre.lng + dLng),
    Math.min(bounds.getNorth(), centre.lat + dLat),
  ];
}

export function MatrixMap() {
  let container!: HTMLDivElement;
  const [map, setMap] = createSignal<MapLibreMap | null>(null);

  const cells = useStore(matrixStore, (s) => s.cells);
  const selected = useStore(matrixStore, (s) => s.selected);
  const status = useStore(matrixStore, (s) => s.status);
  const error = useStore(matrixStore, (s) => s.error);
  const tooLarge = useStore(matrixStore, (s) => s.tooLarge);

  onMount(() => {
    const instance = new MapLibreMap({
      container,
      style: STYLE,
      center: [matrix.center.lng, matrix.center.lat],
      zoom: 15.1,
      pitch: 56,
      bearing: -28,
      maxPitch: 70,
      attributionControl: { compact: true },
    });

    instance.addControl(new NavigationControl({ visualizePitch: true }), "top-right");

    instance.on("load", () => {
      instance.addSource("cells", { type: "geojson", data: EMPTY });

      instance.addLayer({
        id: "cells-extrusion",
        type: "fill-extrusion",
        source: "cells",
        paint: {
          "fill-extrusion-height": ["get", "height_m"],
          "fill-extrusion-base": 0,
          "fill-extrusion-vertical-gradient": true,
          "fill-extrusion-color": [
            "case",
            ["!", ["get", "eligible"]],
            INELIGIBLE,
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

      // A soft ground plane so the study area reads as a place, not a float.
      instance.setLight({ anchor: "viewport", color: "#fff8ec", intensity: 0.32, position: [1.4, 200, 34] });

      instance.on("click", "cells-extrusion", (e: MapMouseEvent & { features?: unknown[] }) => {
        const feature = e.features?.[0] as { properties: BuildingProps } | undefined;
        if (feature) matrix.selectCell(feature.properties);
      });
      instance.on("mouseenter", "cells-extrusion", () => {
        instance.getCanvas().style.cursor = "pointer";
      });
      instance.on("mouseleave", "cells-extrusion", () => {
        instance.getCanvas().style.cursor = "";
      });

      setMap(instance);
      syncViewport(instance);
      // Handle for driving the map from the console (and from tests) in dev.
      if (import.meta.env.DEV) {
        (window as unknown as { __map?: MapLibreMap }).__map = instance;
      }
    });

    // The study area follows the viewport. The store debounces the refetch and
    // snaps the box server-side, so small pans reuse the cached result.
    const syncViewport = (m: MapLibreMap) => {
      if (m.getZoom() < MIN_COMPUTE_ZOOM) {
        matrix.setTooLarge(true);
        return;
      }
      matrix.setBbox(studyBbox(m));
    };
    instance.on("moveend", () => syncViewport(instance));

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

  return (
    <>
      <div ref={container} class="h-full w-full" />
      <Show when={tooLarge() || error() || status() === "loading"}>
        <div class="pointer-events-none absolute top-4 left-1/2 z-10 -translate-x-1/2 rounded-lg border border-dark-edge bg-dark-surface px-3 py-2 shadow-float-dark">
          <span class="flex items-center gap-2 text-[12.5px] font-medium text-dark-text">
            <span
              class="size-[7px] rounded-full"
              classList={{
                "bg-solar": status() === "loading",
                "bg-dark-muted": tooLarge() && status() !== "loading",
                "bg-cooling": !tooLarge() && status() === "error",
              }}
            />
            {status() === "loading"
              ? "Computing shadows for this view"
              : tooLarge()
                ? "Zoom in to compute this view"
                : error()}
          </span>
        </div>
      </Show>
    </>
  );
}
