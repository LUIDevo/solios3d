import { For, Show } from "solid-js";
import type { NetworkType } from "../lib/api";
import { mapActions, mapStore, type Mode } from "../store/map-store";
import { useStore } from "../store/solid-zustand";

const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: "route", label: "Route", hint: "Click an origin, then a destination." },
  { id: "isochrone", label: "Isochrone", hint: "Click a point for 5/10/15-min reach." },
];

const NETWORK_TYPES: NetworkType[] = ["drive", "walk", "bike"];

const km = (m: number) => `${(m / 1000).toFixed(2)} km`;
const mins = (s: number) => `${Math.round(s / 60)} min`;

export function Panel() {
  const mode = useStore(mapStore, (s) => s.mode);
  const networkType = useStore(mapStore, (s) => s.networkType);
  const status = useStore(mapStore, (s) => s.status);
  const error = useStore(mapStore, (s) => s.error);
  const stats = useStore(mapStore, (s) => s.stats);
  const anchor = useStore(mapStore, (s) => s.origin ?? s.center);

  return (
    <aside class="absolute top-4 left-4 z-10 w-72 space-y-3 rounded-xl border border-white/10 bg-slate-900/85 p-4 text-sm text-slate-200 shadow-xl backdrop-blur">
      <header>
        <h1 class="text-base font-semibold tracking-tight text-white">Ignition</h1>
        <p class="text-xs text-slate-400">OSM street networks, served hot.</p>
      </header>

      <div class="grid grid-cols-2 gap-1 rounded-lg bg-slate-800/80 p-1">
        <For each={MODES}>
          {(m) => (
            <button
              type="button"
              onClick={() => mapActions.setMode(m.id)}
              class="rounded-md px-2 py-1.5 text-xs font-medium transition"
              classList={{
                "bg-orange-500 text-slate-950": mode() === m.id,
                "text-slate-300 hover:bg-slate-700": mode() !== m.id,
              }}
            >
              {m.label}
            </button>
          )}
        </For>
      </div>

      <p class="text-xs text-slate-400">{MODES.find((m) => m.id === mode())?.hint}</p>

      <label class="block space-y-1">
        <span class="text-xs font-medium text-slate-400">Network</span>
        <select
          class="w-full rounded-md border border-white/10 bg-slate-800 px-2 py-1.5 text-xs"
          value={networkType()}
          onChange={(e) => mapActions.setNetworkType(e.currentTarget.value as NetworkType)}
        >
          <For each={NETWORK_TYPES}>{(t) => <option value={t}>{t}</option>}</For>
        </select>
      </label>

      <div class="flex gap-2">
        <button
          type="button"
          disabled={!anchor()}
          onClick={() => {
            const at = anchor();
            if (at) void mapActions.loadNetwork(at);
          }}
          class="flex-1 rounded-md bg-slate-800 px-2 py-1.5 text-xs font-medium hover:bg-slate-700 disabled:opacity-40"
        >
          Show streets
        </button>
        <button
          type="button"
          onClick={() => mapActions.clear()}
          class="flex-1 rounded-md bg-slate-800 px-2 py-1.5 text-xs font-medium hover:bg-slate-700"
        >
          Clear
        </button>
      </div>

      <Show when={stats()}>
        {(s) => (
          <dl class="grid grid-cols-2 gap-2 rounded-lg bg-slate-800/60 p-3 text-xs">
            <div>
              <dt class="text-slate-400">Distance</dt>
              <dd class="font-mono text-sm text-white">{km(s().length_m)}</dd>
            </div>
            <div>
              <dt class="text-slate-400">Drive time</dt>
              <dd class="font-mono text-sm text-white">{mins(s().duration_s)}</dd>
            </div>
          </dl>
        )}
      </Show>

      <Show when={status() === "loading"}>
        <p class="text-xs text-orange-400">Working… first request for an area downloads OSM data.</p>
      </Show>
      <Show when={error()}>
        {(msg) => <p class="text-xs break-words text-red-400">{msg()}</p>}
      </Show>
    </aside>
  );
}
