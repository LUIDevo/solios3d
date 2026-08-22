import type { FeatureCollection } from "geojson";
import {
  type GeoJSONSource,
  type MapMouseEvent,
  Map as MapLibreMap,
  NavigationControl,
} from "maplibre-gl";
import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";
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
const UNSELECTED = "#232323";          // near-black on the dark vector basemap
const INELIGIBLE = "#1a1815";
const UNSELECTED_LIGHT = "#8a877f";   // soft warm grey massing that sits IN the light map
const INELIGIBLE_LIGHT = "#b4b1a9";
/** Over imagery the near-black neutrals read as holes punched in the photo, so the
 *  unfunded stock switches to a roof-toned grey and the layer softens slightly. */
const UNSELECTED_SATELLITE = "#b0a99c";
const INELIGIBLE_SATELLITE = "#978f84";
const FOCUS_LIGHT = "#1d1c19";         // a hairline ring that survives on a light map
const FOCUS_DARK = "#f5f4f0";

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
    bandColour(["", "#6b4708", "#9c6a0d", "#c98a15", "#e79f1e", "#f5a623"]),
  ];
}

const bandColour = (ramp: string[]) => [
  "match",
  ["get", "level"],
  1, ramp[1], 2, ramp[2], 3, ramp[3], 4, ramp[4], 5, ramp[5],
  UNSELECTED,
];

/** Below this the viewport covers more city than the shadow pass can chew. */
const MIN_COMPUTE_ZOOM = 12;

/** Aerial imagery and elevation, both keyless. Esri serves {z}/{y}/{x}, not {z}/{x}/{y}. */
const SATELLITE_TILES =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const TERRAIN_TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
/** Hamburg tops out around 100 m, so relief needs help to read at all. */
const TERRAIN_EXAGGERATION = 1.6;
/** Pitch pushes getBounds() out to the horizon, so clamp what we ask for. */
const MAX_HALF_SPAN_M = 5000;
/** How much wider than the flat-on view the study box may get. A pitched view's far
 *  half is buildings two pixels tall; a flat ±5 km clamp asked New York for 74,000 of
 *  them and spent six seconds on the opening frame. */
const HORIZON_SLACK = 1.25;

/** Is `inner` fully inside `outer`? */
function covers(outer: Bbox, inner: Bbox): boolean {
  return outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3];
}

/** The slice of the viewport worth computing, clamped so pitch cannot blow it up.
 *
 *  The clamp is derived from what is actually on screen — the ground the same canvas
 *  would cover lying flat, plus a quarter — rather than a fixed radius, so it tracks
 *  the zoom instead of asking for ten kilometres of city at every one.
 */
function studyBbox(map: MapLibreMap): Bbox {
  const bounds = map.getBounds();
  const centre = map.getCenter();
  const el = map.getContainer();
  const mPerPx =
    (156_543.03392 * Math.cos((centre.lat * Math.PI) / 180)) / 2 ** map.getZoom();
  const halfEW = Math.min((el.clientWidth / 2) * mPerPx * HORIZON_SLACK, MAX_HALF_SPAN_M);
  const halfNS = Math.min((el.clientHeight / 2) * mPerPx * HORIZON_SLACK, MAX_HALF_SPAN_M);
  const dLat = halfNS / 110_574;
  const dLng = halfEW / (111_320 * Math.cos((centre.lat * Math.PI) / 180));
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
  // Added first so the imagery sits under the buildings, and over the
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
  m.setFilter("cells-focus", ["==", ["get", "id"], state.selected?.id ?? "__none__"]);
}

export function MatrixMap() {
  let container!: HTMLDivElement;
  const [map, setMap] = createSignal<MapLibreMap | null>(null);
  // The vector style currently loaded on the map; lets us avoid a wasteful setStyle
  // reload when the mode is unchanged.
  let currentVectorStyle = VECTOR_STYLE.dark;

  const cells = useStore(matrixStore, (s) => s.cells);
  const basemap = useStore(matrixStore, (s) => s.basemap);
  const city = useStore(matrixStore, (s) => s.city);
  const centre = useStore(matrixStore, (s) => s.center);
  const selected = useStore(matrixStore, (s) => s.selected);
  const status = useStore(matrixStore, (s) => s.status);
  const error = useStore(matrixStore, (s) => s.error);
  const tooLarge = useStore(matrixStore, (s) => s.tooLarge);
  const phase = useStore(matrixStore, (s) => s.phase);
  const startedAt = useStore(matrixStore, (s) => s.startedAt);

  // A wide cold view is a few seconds of real work. Without a number on it there is
  // no way to tell a slow request from a hung one, which is the whole complaint.
  const [now, setNow] = createSignal(performance.now());
  const timer = setInterval(() => setNow(performance.now()), 100);
  onCleanup(() => clearInterval(timer));
  const elapsed = () => {
    const from = startedAt();
    if (from === null) return "";
    const secs = (now() - from) / 1000;
    return secs < 0.4 ? "" : ` · ${secs.toFixed(1)} s`;
  };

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

    instance.addControl(new NavigationControl({ visualizePitch: true }), "bottom-left");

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

    // "idle" rather than "moveend": tiles for the new view have finished parsing by
    // then, so querySourceFeatures actually has something to return.
    instance.on("idle", () => syncViewport(instance));

    // Handle for driving the map from the console (and from tests) in dev.
    if (import.meta.env.DEV) {
      (window as unknown as { __map?: MapLibreMap }).__map = instance;
    }
    setMap(instance);
    syncViewport(instance);

    void matrix.loadCities();

    onCleanup(() => instance.remove());
  });

  createEffect(() => {
    const instance = map();
    if (!instance) return;
    // Read the signals BEFORE touching the sources. Written as
    //   getSource("cells")?.setData(cells() ?? EMPTY)
    // the optional chain short-circuits whenever the source is not mounted yet, so
    // cells() never gets evaluated, the effect never tracks it, and it then never
    // re-runs when the data changes — which is why switching city left the map empty
    // while the store held the new city's buildings.
    const cellData = cells() ?? EMPTY;
    (instance.getSource("cells") as GeoJSONSource | undefined)?.setData(cellData);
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
                "bg-solar": status() === "loading" || status() === "error",
                "bg-dark-muted": tooLarge() && status() !== "loading" && dark(),
                "bg-ink-50": tooLarge() && status() !== "loading" && !dark(),
              }}
            />
            {status() === "loading"
              ? phase() === "region"
                ? `Loading buildings for this view${elapsed()}`
                : `Allocating the budget${elapsed()}`
              : tooLarge()
                ? "Zoom in to compute this view"
                : error()}
          </span>
        </div>
      </Show>
    </>
  );
}
