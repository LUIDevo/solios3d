import { For, Show } from "solid-js";
import type { BuildingProps } from "../lib/api";
import { euro, group } from "../lib/format";
import { matrix, matrixStore } from "../store/matrix-store";
import { useStore } from "../store/solid-zustand";

const COLUMNS = "grid-cols-[64px_minmax(0,1fr)_96px_92px_96px_98px_112px]";

export function Drawer() {
  const cells = useStore(matrixStore, (s) => s.cells);
  const selected = useStore(matrixStore, (s) => s.selected);

  const rows = (): BuildingProps[] => {
    const features = cells()?.features ?? [];
    return features
      .map((f) => f.properties as unknown as BuildingProps)
      .filter((p) => p.selected)
      .sort((a, b) => b.capital_eur - a.capital_eur);
  };

  return (
    <div class="absolute inset-x-0 bottom-0 z-10 flex h-[268px] flex-col overflow-hidden rounded-t-[14px] border-t border-edge bg-surface shadow-drawer">
      <div class="flex h-[50px] flex-none items-center gap-2.5 border-b border-rowline px-[18px]">
        <span class="text-[15px] font-semibold tracking-[-0.02em]">Funded roofs</span>
        <span class="flex h-[22px] items-center rounded-md bg-tint px-2 font-mono text-[11.5px] text-ink-70">
          {rows().length}
        </span>
        <div class="flex-1" />
        <span class="text-[12.5px] text-ink-50">Sorted by capital</span>
      </div>

      <div
        class={`grid ${COLUMNS} h-[30px] flex-none items-center px-[18px] text-[12px] font-medium text-ink-50`}
      >
        <span>Address</span>
        <span>Channel</span>
        <span class="text-right">Height</span>
        <span class="text-right">Capacity</span>
        <span class="text-right">Yield</span>
        <span class="text-right">Cooling</span>
        <span class="text-right">Capital</span>
      </div>

      <div class="relative min-h-0 flex-1 overflow-y-auto">
        <Show
          when={rows().length}
          fallback={
            <div class="px-[18px] py-6 text-[13px] text-ink-50">
              No cells funded yet. Raise the budget or run the allocation.
            </div>
          }
        >
          <For each={rows()}>
            {(cell) => (
              <button
                type="button"
                onClick={() => matrix.selectCell(cell)}
                class={`grid ${COLUMNS} h-9 w-full items-center border-b border-rowline px-[18px] text-left transition hover:bg-canvas`}
                classList={{ "bg-canvas": selected()?.id === cell.id }}
              >
                <span class="flex items-center gap-2">
                  <span
                    class="h-[18px] w-[3px] rounded-sm"
                    style={{
                      background: selected()?.id === cell.id ? "#dea645" : "transparent",
                    }}
                  />
                  <span class="font-mono text-[11px] text-ink-50">{cell.id}</span>
                </span>
                <span>
                  <span
                    class="flex h-[22px] w-fit items-center rounded-md px-2 text-[11.5px] font-medium"
                    classList={{
                      "bg-solar-tint text-solar-ink": cell.channel === "power",
                      "bg-cooling-tint text-cooling-ink": cell.channel === "cooling",
                    }}
                  >
                    {cell.channel === "power" ? "Power" : "Cooling"}
                  </span>
                </span>
                <span class="text-right font-mono text-[11.5px] tracking-[-0.02em] text-ink-70">
                  {cell.height_m} m
                </span>
                <span class="text-right font-mono text-[11.5px] tracking-[-0.02em] text-ink-70">
                  {group(cell.capacity_kwp)} kWp
                </span>
                <span class="text-right font-mono text-[11.5px] tracking-[-0.02em]">
                  {group(cell.yield_mwh)} MWh
                </span>
                <span class="text-right font-mono text-[11.5px] tracking-[-0.02em]">
                  {cell.cooling_c.toFixed(2)} °C
                </span>
                <span class="text-right font-mono text-[11.5px] font-medium tracking-[-0.02em]">
                  {euro(cell.capital_eur)}
                </span>
              </button>
            )}
          </For>
        </Show>
        <div class="pointer-events-none sticky bottom-0 h-6 bg-gradient-to-b from-transparent to-surface" />
      </div>
    </div>
  );
}
