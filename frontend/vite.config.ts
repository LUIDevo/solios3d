import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import solid from "vite-plugin-solid";

export default defineConfig({
  plugins: [solid(), tailwindcss()],
  // MapLibre ships a web worker the dep optimizer can't resolve; pre-bundling it
  // leaves the map blank in dev.
  optimizeDeps: { exclude: ["maplibre-gl"] },
  server: {
    port: 5173,
    // Same-origin /api in dev, so no CORS and no base-URL juggling.
    proxy: {
      "/api": { target: "http://127.0.0.1:8000", changeOrigin: true },
    },
  },
  build: {
    target: "es2022",
    rollupOptions: {
      // maplibre-gl is most of the bundle; keep it out of the app chunk.
      output: {
        manualChunks: (id) => (id.includes("maplibre-gl") ? "maplibre" : undefined),
      },
    },
  },
});
