import type { FeatureCollection } from "geojson";
import {
  type GeoJSONSource,
  type MapMouseEvent,
  Map as MapLibreMap,
  NavigationControl,
} from "maplibre-gl";
import { createEffect, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import type { Bbox, BuildingProps } from "../lib/api";
import { matrix, matrixStore } from "../store/matrix-store";
import { useStore } from "../store/solid-zustand";

const STYLE = "https://tiles.openfreemap.org/styles/dark";
const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };

/** Buildings are extruded to their real OSM height; nothing is invented. */
const UNSELECTED = "#211f1b";
/** Over imagery the near-black neutrals read as holes punched in the photo, so the
 *  unfunded stock switches to a roof-toned grey and the layer softens slightly. */
const UNSELECTED_SATELLITE = "#b0a99c";
const INELIGIBLE_SATELLITE = "#978f84";
const INELIGIBLE = "#1a1815";

/** Per-feature colour, with neutrals chosen to suit the basemap underneath. */
function extrusionColour(mode: "matrix" | "satellite") {
  return [
    "case",
    ["!", ["boolean", ["get", "eligible"], true]],
    mode === "satellite" ? INELIGIBLE_SATELLITE : INELIGIBLE,
    ["!", ["boolean", ["get", "selected"], false]],
    mode === "satellite" ? UNSELECTED_SATELLITE : UNSELECTED,
    ["==", ["get", "channel"], "power"],
    bandColour("power", ["", "#8d5f00", "#a87200", "#be8800", "#d79b00", "#ebb500"]),
    bandColour("cooling", ["", "#004020", "#00602f", "#008145", "#00a257", "#42cb80"]),
  ];
}

const bandColour = (channel: string, ramp: string[]) => [
  "match",
  ["get", "level"],
  1, ramp[1], 2, ramp[2], 3, ramp[3], 4, ramp[4], 5, ramp[5],
  UNSELECTED,
];

/** Below this the viewport covers more city than the shadow pass can chew. */
const MIN_COMPUTE_ZOOM = 12;
/** Above this the translucent shade layer is drawn. The shade is still fetched and
    cached with every region, so zooming past this threshold shows it instantly —
    nothing is recomputed, only toggled. */
const SHADOW_ZOOM = 15;

/** Aerial imagery and elevation, both keyless. Esri serves {z}/{y}/{x}, not {z}/{x}/{y}. */
const SATELLITE_TILES =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const TERRAIN_TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
/** Hamburg tops out around 100 m, so relief needs help to read at all. */
const TERRAIN_EXAGGERATION = 1.6;
/** Pitch pushes getBounds() out to the horizon, so clamp what we ask for. */
const MAX_HALF_SPAN_M = 5000;

/** Is `inner` fully inside `outer`? */
function covers(outer: Bbox, inner: Bbox): boolean {
  return outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3];
}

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
  const shade = useStore(matrixStore, (s) => s.shade);
  const basemap = useStore(matrixStore, (s) => s.basemap);
  const showShadows = useStore(matrixStore, (s) => s.showShadows);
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
      instance.addSource("satellite", {
        type: "raster",
        tiles: [SATELLITE_TILES],
        tileSize: 256,
        maxzoom: 19,
        attribution: "Imagery © Esri, Maxar, Earthstar Geographics",
      });
      instance.addSource("terrain-dem", {
        type: "raster-dem",
        tiles: [TERRAIN_TILES],
        tileSize: 256,
        maxzoom: 15,
        encoding: "terrarium",
        attribution: "Elevation: Mapzen / AWS Terrain Tiles",
      });
      // Added first so the imagery sits under the shade and the buildings, and over
      // the vector basemap it replaces.
      instance.addLayer({
        id: "satellite-tiles",
        type: "raster",
        source: "satellite",
        layout: { visibility: "none" },
        paint: { "raster-opacity": 1 },
      });

      instance.addSource("cells", { type: "geojson", data: EMPTY });
      instance.addSource("shade", { type: "geojson", data: EMPTY });

      // Ground shadows first, so the buildings stand on top of them.
      instance.addLayer({
        id: "shade-fill",
        type: "fill",
        source: "shade",
        paint: { "fill-color": "#0f8a4f", "fill-opacity": 0.3 },
      });

      instance.addLayer({
        id: "cells-extrusion",
        type: "fill-extrusion",
        source: "cells",
        paint: {
          "fill-extrusion-height": ["get", "height_m"],
          "fill-extrusion-base": 0,
          "fill-extrusion-vertical-gradient": true,
          "fill-extrusion-color": extrusionColour("matrix") as never,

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

      const syncShadows = (m: MapLibreMap) => matrix.setShowShadows(m.getZoom() >= SHADOW_ZOOM);
      instance.on("zoom", () => syncShadows(instance));

      setMap(instance);
      syncViewport(instance);
      syncShadows(instance);
      // Handle for driving the map from the console (and from tests) in dev.
      if (import.meta.env.DEV) {
        (window as unknown as { __map?: MapLibreMap }).__map = instance;
      }
    });

    // The study area follows the viewport; the server reads it from a local extract.
    const syncViewport = (m: MapLibreMap) => {
      if (m.getZoom() < MIN_COMPUTE_ZOOM) {
        matrix.setTooLarge(true);
        return;
      }
      const bbox = studyBbox(m);
      // Rendering the result makes the map go idle again. Without this the redraw
      // would request the same view forever. After a failure the stored bbox is not
      // trustworthy, though: skipping on it left the map permanently empty.
      const { bbox: computed, status: last } = matrixStore.getState();
      if (computed && covers(computed, bbox) && last !== "error") {
        // Zooming back in from too-far-out lands here, so the warning has to be
        // cleared on the way past or it hangs around over a perfectly good view.
        matrix.setTooLarge(false);
        return;
      }
      matrix.setBbox(bbox);
    };
    // "idle" rather than "moveend": tiles for the new view have finished parsing by
    // then, so querySourceFeatures actually has something to return.
    instance.on("idle", () => syncViewport(instance));

    onCleanup(() => instance.remove());
  });

  createEffect(() => {
    const instance = map();
    if (!instance) return;
    (instance.getSource("cells") as GeoJSONSource | undefined)?.setData(cells() ?? EMPTY);
    // The shade is cached with the region; zooming out just stops drawing it. Zooming
    // back in re-draws it from that cache with no fetch or recompute.
    (instance.getSource("shade") as GeoJSONSource | undefined)?.setData(
      showShadows() ? (shade() ?? EMPTY) : EMPTY,
    );
  });

  createEffect(() => {
    const instance = map();
    const mode = basemap();
    if (!instance || !instance.getLayer("satellite-tiles")) return;
    instance.setLayoutProperty(
      "satellite-tiles", "visibility", mode === "satellite" ? "visible" : "none",
    );
    // Draping the imagery over a real elevation mesh is what makes it terrain rather
    // than a flat photo. The matrix view stays flat on purpose.
    instance.setTerrain(
      mode === "satellite"
        ? { source: "terrain-dem", exaggeration: TERRAIN_EXAGGERATION }
        : null,
    );
    instance.setPaintProperty("cells-extrusion", "fill-extrusion-color", extrusionColour(mode) as never);
    instance.setPaintProperty("cells-extrusion", "fill-extrusion-opacity", mode === "satellite" ? 0.92 : 1);
  });

  createEffect(() => {
    const instance = map();
    if (!instance || !instance.getLayer("cells-focus")) return;
    instance.setFilter("cells-focus", ["==", ["get", "id"], selected()?.id ?? "__none__"]);
  });

  return (
    <>
      <div ref={container} class="h-full w-full" />

      <div class="absolute top-4 left-4 z-10 flex gap-0.5 rounded-[10px] border border-dark-edge bg-dark-surface p-1 shadow-float-dark">
        <For each={["matrix", "satellite"] as const}>
          {(mode) => (
            <button
              type="button"
              onClick={() => matrix.setBasemap(mode)}
              class="h-7 rounded-[7px] px-3 text-[12.5px] capitalize transition"
              classList={{
                "bg-dark-tint font-semibold text-dark-text": basemap() === mode,
                "font-medium text-dark-muted hover:text-dark-text": basemap() !== mode,
              }}
            >
              {mode}
            </button>
          )}
        </For>
      </div>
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
