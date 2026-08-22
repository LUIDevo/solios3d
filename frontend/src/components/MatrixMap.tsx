import type { FeatureCollection } from "geojson";
import {
  type GeoJSONSource,
  type MapMouseEvent,
  Map as MapLibreMap,
  NavigationControl,
} from "maplibre-gl";
import { createEffect, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import type { Bbox, BuildingProps } from "../lib/api";
import { matrix, matrixStore, type Basemap, spawnBbox } from "../store/matrix-store";
import { useStore } from "../store/solid-zustand";

/** The two vector basemaps; satellite is a raster draped over the active one. */
const VECTOR_STYLE: Record<"dark" | "light", string> = {
  dark: "https://tiles.openfreemap.org/styles/dark",
  // CARTO Positron: a clean, desaturated light basemap. The brighter "bright" style
  // has saturated water and parks that fight the building overlay and read as "map
  // with blobs on top". Positron's muted ground is the light-mode equivalent of the
  // dark style's near-black canvas.
  light: "https://tiles.openfreemap.org/styles/positron",
};
const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };

/** Unfunded building massing, chosen to suit the basemap underneath. */
const UNSELECTED = "#211f1b";          // near-black on the dark vector basemap
const INELIGIBLE = "#1a1815";
const UNSELECTED_LIGHT = "#8a877f";   // soft warm grey massing that sits IN the light map
const INELIGIBLE_LIGHT = "#b4b1a9";
/** Over imagery the near-black neutrals read as holes punched in the photo, so the
 *  unfunded stock switches to a roof-toned grey and the layer softens slightly. */
const UNSELECTED_SATELLITE = "#b0a99c";
const INELIGIBLE_SATELLITE = "#978f84";
const FOCUS_LIGHT = "#1d1c19";         // a hairline ring that survives on a light map
const FOCUS_DARK = "#f5f4f0";
const SHADE_DARK = "#0f8a4f";           // deep green shade reads as a cool glow on dark
const SHADE_LIGHT = "#0f8a4f";          // softer (lower opacity) so it reads as shade on light
const SHADE_OPACITY_DARK = 0.3;
const SHADE_OPACITY_LIGHT = 0.18;

/** Per-feature colour, with neutrals chosen to suit the basemap underneath. */
function extrusionColour(mode: Basemap) {
  const unselected =
    mode === "satellite" ? UNSELECTED_SATELLITE : mode === "light" ? UNSELECTED_LIGHT : UNSELECTED;
  const ineligible =
    mode === "satellite" ? INELIGIBLE_SATELLITE : mode === "light" ? INELIGIBLE_LIGHT : INELIGIBLE;
  return [
    "case",
    ["!", ["boolean", ["get", "eligible"], true]],
    ineligible,
    ["!", ["boolean", ["get", "selected"], false]],
    unselected,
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

/** Push the current basemap/theme into the map's layers. Called whenever the mode
 *  changes and again after every style (re)load. */
function applyBasemap(m: MapLibreMap, mode: Basemap) {
  const satellite = mode === "satellite";
  const light = mode === "light";
  m.setLayoutProperty("satellite-tiles", "visibility", satellite ? "visible" : "none");
  // Draping the imagery over a real elevation mesh is what makes it terrain rather
  // than a flat photo. The vector views stay flat on purpose.
  m.setTerrain(satellite ? { source: "terrain-dem", exaggeration: TERRAIN_EXAGGERATION } : null);
  m.setPaintProperty("cells-extrusion", "fill-extrusion-color", extrusionColour(mode) as never);
  m.setPaintProperty("cells-extrusion", "fill-extrusion-opacity", satellite ? 0.92 : 1);
  m.setPaintProperty("cells-focus", "line-color", light ? FOCUS_LIGHT : FOCUS_DARK);
  m.setPaintProperty("shade-fill", "fill-color", light ? SHADE_LIGHT : SHADE_DARK);
  m.setPaintProperty("shade-fill", "fill-opacity", light ? SHADE_OPACITY_LIGHT : SHADE_OPACITY_DARK);
}

/** Add every custom source and layer. Idempotent so it can run on the initial style
 *  load and again after a runtime setStyle() rebuilds the map's style. */
function mountLayers(m: MapLibreMap) {
  const state = matrixStore.getState();

  if (!m.getSource("satellite")) {
    m.addSource("satellite", {
      type: "raster",
      tiles: [SATELLITE_TILES],
      tileSize: 256,
      maxzoom: 19,
      attribution: "Imagery © Esri, Maxar, Earthstar Geographics",
    });
  }
  if (!m.getSource("terrain-dem")) {
    m.addSource("terrain-dem", {
      type: "raster-dem",
      tiles: [TERRAIN_TILES],
      tileSize: 256,
      maxzoom: 15,
      encoding: "terrarium",
      attribution: "Elevation: Mapzen / AWS Terrain Tiles",
    });
  }
  // Added first so the imagery sits under the shade and the buildings, and over the
  // vector basemap it replaces.
  if (!m.getLayer("satellite-tiles")) {
    m.addLayer({
      id: "satellite-tiles",
      type: "raster",
      source: "satellite",
      layout: { visibility: "none" },
      paint: { "raster-opacity": 1 },
    });
  }
  if (!m.getSource("cells")) m.addSource("cells", { type: "geojson", data: EMPTY });
  if (!m.getSource("shade")) m.addSource("shade", { type: "geojson", data: EMPTY });

  // Ground shadows first, so the buildings stand on top of them.
  if (!m.getLayer("shade-fill")) {
    m.addLayer({
      id: "shade-fill",
      type: "fill",
      source: "shade",
      paint: { "fill-color": SHADE_DARK, "fill-opacity": SHADE_OPACITY_DARK },
    });
  }
  if (!m.getLayer("cells-extrusion")) {
    m.addLayer({
      id: "cells-extrusion",
      type: "fill-extrusion",
      source: "cells",
      paint: {
        "fill-extrusion-height": ["get", "height_m"],
        "fill-extrusion-base": 0,
        "fill-extrusion-vertical-gradient": true,
        "fill-extrusion-color": extrusionColour(state.basemap) as never,
      },
    });
  }
  if (!m.getLayer("cells-focus")) {
    m.addLayer({
      id: "cells-focus",
      type: "line",
      source: "cells",
      filter: ["==", ["get", "id"], "__none__"],
      paint: { "line-color": FOCUS_DARK, "line-width": 2 },
    });
  }

  // A soft ground plane so the study area reads as a place, not a float.
  m.setLight({ anchor: "viewport", color: "#fff8ec", intensity: 0.32, position: [1.4, 200, 34] });

  // A style reload replaces sources/layers with empty ones, so re-apply the cached
  // data, the theme, and the focus ring after every mount.
  applyBasemap(m, state.basemap);
  (m.getSource("cells") as GeoJSONSource | undefined)?.setData(state.cells ?? EMPTY);
  (m.getSource("shade") as GeoJSONSource | undefined)?.setData(
    state.showShadows ? (state.shade ?? EMPTY) : EMPTY,
  );
  m.setFilter("cells-focus", ["==", ["get", "id"], state.selected?.id ?? "__none__"]);
}

export function MatrixMap() {
  let container!: HTMLDivElement;
  const [map, setMap] = createSignal<MapLibreMap | null>(null);
  // The vector style currently loaded on the map; lets us avoid a wasteful setStyle
  // reload when the mode is unchanged.
  let currentVectorStyle = VECTOR_STYLE.dark;

  const cells = useStore(matrixStore, (s) => s.cells);
  const shade = useStore(matrixStore, (s) => s.shade);
  const basemap = useStore(matrixStore, (s) => s.basemap);
  const cities = useStore(matrixStore, (s) => s.cities);
  const city = useStore(matrixStore, (s) => s.city);
  const centre = useStore(matrixStore, (s) => s.center);
  const showShadows = useStore(matrixStore, (s) => s.showShadows);
  const selected = useStore(matrixStore, (s) => s.selected);
  const status = useStore(matrixStore, (s) => s.status);
  const error = useStore(matrixStore, (s) => s.error);
  const tooLarge = useStore(matrixStore, (s) => s.tooLarge);

  // The very first sync asks for exactly the box the welcome screen prefetched, so
  // arriving from it costs no request at all. After that the viewport rules.
  let firstSync = true;

  // The study area follows the viewport; the server reads it from a local extract.
  const syncViewport = (m: MapLibreMap) => {
    if (m.getZoom() < MIN_COMPUTE_ZOOM) {
      matrix.setTooLarge(true);
      return;
    }
    const centre = m.getCenter();
    const bbox = firstSync ? spawnBbox({ lat: centre.lat, lng: centre.lng }) : studyBbox(m);
    firstSync = false;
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
  const syncShadows = (m: MapLibreMap) => matrix.setShowShadows(m.getZoom() >= SHADOW_ZOOM);

  onMount(() => {
    // Read the centre fresh rather than the module-load snapshot, so the map opens
    // on the city chosen on the landing page.
    const { center } = matrixStore.getState();
    const instance = new MapLibreMap({
      container,
      style: VECTOR_STYLE.dark,
      center: [center.lng, center.lat],
      zoom: 15.1,
      pitch: 56,
      bearing: -28,
      maxPitch: 70,
      attributionControl: { compact: true },
    });

    instance.addControl(new NavigationControl({ visualizePitch: true }), "top-right");

    // Mount the custom layers on the initial load and again after any runtime
    // setStyle() rebuilds the style. Idempotent, so double-firing is harmless.
    instance.on("load", () => mountLayers(instance));
    instance.on("style.load", () => mountLayers(instance));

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

    instance.on("zoom", () => syncShadows(instance));
    // "idle" rather than "moveend": tiles for the new view have finished parsing by
    // then, so querySourceFeatures actually has something to return.
    instance.on("idle", () => syncViewport(instance));

    // Handle for driving the map from the console (and from tests) in dev.
    if (import.meta.env.DEV) {
      (window as unknown as { __map?: MapLibreMap }).__map = instance;
    }
    setMap(instance);
    syncViewport(instance);
    syncShadows(instance);

    void matrix.loadCities();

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
    if (!instance) return;
    const mode = basemap();
    // Switching between the two vector styles rebuilds the whole map style, which
    // drops our layers; mountLayers restores them via the style.load listener.
    const vectorTarget = mode === "satellite" ? null : VECTOR_STYLE[mode];
    if (vectorTarget && vectorTarget !== currentVectorStyle) {
      currentVectorStyle = vectorTarget;
      instance.setStyle(vectorTarget);
      return;
    }
    // Same style (or satellite): just re-paint the overlay, terrain and extrusion.
    if (
      instance.getLayer("satellite-tiles") &&
      instance.getLayer("cells-extrusion") &&
      instance.getLayer("cells-focus")
    ) {
      applyBasemap(instance, mode);
    }
  });

  createEffect(() => {
    const instance = map();
    if (!instance || !instance.getLayer("cells-focus")) return;
    instance.setFilter("cells-focus", ["==", ["get", "id"], selected()?.id ?? "__none__"]);
  });

  const dark = () => basemap() !== "light";

  // Picking a city recentres the map; the viewport sync then loads its buildings.
  createEffect(() => {
    const instance = map();
    const target = centre();
    if (!instance || !city()) return;
    const at = instance.getCenter();
    if (Math.abs(at.lng - target.lng) < 0.01 && Math.abs(at.lat - target.lat) < 0.01) return;
    instance.jumpTo({ center: [target.lng, target.lat], zoom: 15.1 });
  });

  return (
    <>
      <div
        ref={container}
        class="h-full w-full"
        classList={{ light: basemap() === "light" }}
      />

      <div
        class="absolute top-4 left-4 z-10 flex gap-0.5 rounded-[10px] border p-1 shadow-float"
        classList={{
          "border-dark-edge bg-dark-surface shadow-float-dark": dark(),
          "border-edge bg-surface": !dark(),
        }}
      >
        <For each={["dark", "light", "satellite"] as const}>
          {(mode) => (
            <button
              type="button"
              onClick={() => matrix.setBasemap(mode)}
              class="h-7 rounded-[7px] px-3 text-[12.5px] capitalize transition"
              classList={{
                "bg-dark-tint font-semibold text-dark-text": basemap() === mode && dark(),
                "bg-tint font-semibold text-ink": basemap() === mode && !dark(),
                "font-medium text-dark-muted hover:text-dark-text": basemap() !== mode && dark(),
                "font-medium text-ink-50 hover:text-ink": basemap() !== mode && !dark(),
              }}
            >
              {mode}
            </button>
          )}
        </For>
      </div>
      <Show when={cities().length > 1}>
        <select
          value={city() ?? ""}
          onChange={(e) => matrix.setCity(e.currentTarget.value)}
          class="absolute top-4 left-[232px] z-10 h-9 rounded-[10px] border px-3 text-[12.5px] font-medium shadow-float outline-none"
          classList={{
            "border-dark-edge bg-dark-surface text-dark-text shadow-float-dark": dark(),
            "border-edge bg-surface text-ink": !dark(),
          }}
        >
          <For each={cities()}>{(c) => <option value={c.id}>{c.label}</option>}</For>
        </select>
      </Show>

      <Show when={tooLarge() || error() || status() === "loading"}>
        <div
          class="pointer-events-none absolute top-4 left-1/2 z-10 -translate-x-1/2 rounded-lg border px-3 py-2 shadow-float"
          classList={{
            "border-dark-edge bg-dark-surface shadow-float-dark": dark(),
            "border-edge bg-surface": !dark(),
          }}
        >
          <span
            class="flex items-center gap-2 text-[12.5px] font-medium"
            classList={{ "text-dark-text": dark(), "text-ink": !dark() }}
          >
            <span
              class="size-[7px] rounded-full"
              classList={{
                "bg-solar": status() === "loading",
                "bg-dark-muted": tooLarge() && status() !== "loading" && dark(),
                "bg-ink-50": tooLarge() && status() !== "loading" && !dark(),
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
