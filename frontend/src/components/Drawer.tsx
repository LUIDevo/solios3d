import { For, Show } from "solid-js";
import type { BuildingProps } from "../lib/api";
import { group, money } from "../lib/format";
import { muted, panel, POWER, rule, SHADE } from "../lib/ui";
import { currencySymbol, matrix, matrixStore } from "../store/matrix-store";
import { useStore } from "../store/solid-zustand";

const COLUMNS = "grid-cols-[minmax(0,1fr)_84px_92px_92px_92px_104px]";

/** The funded roofs, as a floating dark table that sits beside the control panel
 *  rather than docking to the window edge — same object language as the map's own
 *  overlays, so the map stays the thing you are looking at. */
export function Drawer() {
  const dark = useStore(matrixStore, (s) => s.basemap !== "light");
  const symbol = useStore(matrixStore, currencySymbol);
  const cells = useStore(matrixStore, (s) => s.cells);
  const selected = useStore(matrixStore, (s) => s.selected);

  const rows = (): BuildingProps[] =>
    (cells()?.features ?? [])
      .map((f) => f.properties as unknown as BuildingProps)
      .filter((p) => p.selected)
      .sort((a, b) => b.capital_eur - a.capital_eur);

  return (
    <div class={`pointer-events-auto absolute right-[356px] bottom-4 left-4 z-10 flex h-[216px] flex-col overflow-hidden rounded-xl ${panel(dark())}`}>
      <div class={`flex h-10 flex-none items-center gap-2.5 border-b px-4 ${rule(dark())}`}>
        <span class="text-[12.5px] font-semibold tracking-[0.02em] uppercase">
          Funded roofs
        </span>
        <span class={`flex h-[19px] items-center rounded px-1.5 font-mono text-[10.5px] ${muted(dark())}`}>
          {rows().length}
        </span>
        <div class="flex-1" />
        <span class={`text-[11px] ${muted(dark())}`}>Sorted by capital</span>
      </div>

      <div
        class={`grid ${COLUMNS} h-6 flex-none items-center px-4 text-[10.5px] font-medium tracking-[0.06em] uppercase ${muted(dark())}`}
      >
        <span>Building</span>
        <span class="text-right">Height</span>
        <span class="text-right">Capacity</span>
        <span class="text-right">Yield</span>
        <span class="text-right">Heat relief</span>
        <span class="text-right">Capital</span>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto">
        <Show
          when={rows().length}
          fallback={
            <div class={`px-4 py-5 text-[12.5px] ${muted(dark())}`}>
              Nothing funded yet. Raise the budget or run the allocation.
            </div>
          }
        >
          <For each={rows()}>
            {(b) => (
              <button
                type="button"
                onClick={() => matrix.selectCell(b)}
                class={`grid ${COLUMNS} h-8 w-full items-center border-t px-4 text-left transition ${rule(dark())}`}
                classList={{ "bg-arc-line": selected()?.id === b.id && dark(), "bg-lite-line": selected()?.id === b.id && !dark() }}
              >
                <span class="flex items-center gap-2 truncate">
                  <span
                    class="h-[14px] w-[3px] flex-none rounded-sm"
                    style={{
                      background:
                        b.channel === "power" ? POWER(dark()) : SHADE(dark()),
                    }}
                  />
                  <span class="truncate text-[12.5px]">{b.label}</span>
                  <Show when={b.civic_label}>
                    <span class={`flex-none text-[10.5px] ${muted(dark())}`}>
                      {b.civic_label}
                    </span>
                  </Show>
                </span>
                <span class="text-right font-mono text-[11.5px] tracking-[-0.02em] opacity-70">
                  {b.height_m} m
                </span>
                <span class="text-right font-mono text-[11.5px] tracking-[-0.02em] opacity-70">
                  {group(b.capacity_kwp)} kWp
                </span>
                <span class="text-right font-mono text-[11.5px] tracking-[-0.02em] ">
                  {group(b.yield_mwh)} MWh
                </span>
                <span class="text-right font-mono text-[11.5px] tracking-[-0.02em] ">
                  {b.cooling_c.toFixed(2)} °C
                </span>
                <span class="text-right font-mono text-[11.5px] font-medium tracking-[-0.02em] ">
                  {money(b.capital_eur, symbol())}
                </span>
              </button>
            )}
          </For>
        </Show>
      </div>
    </div>
  );
}
