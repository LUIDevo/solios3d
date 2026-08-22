import { Show } from "solid-js";
import { euro, group } from "../lib/format";
import { muted, panel, rule } from "../lib/ui";
import { matrix, matrixStore } from "../store/matrix-store";
import { useStore } from "../store/solid-zustand";

function Row(props: { label: string; value: string; dot?: string }) {
  return (
    <div class="flex h-6 items-center justify-between">
      <span class="flex items-center gap-[7px] text-[12.5px] opacity-70">
        <Show when={props.dot}>
          <span class="size-[7px] rounded-full" style={{ background: props.dot }} />
        </Show>
        {props.label}
      </span>
      <span class="font-mono text-[12px] tracking-[-0.02em] ">{props.value}</span>
    </div>
  );
}

export function CellCard() {
  const dark = useStore(matrixStore, (s) => s.basemap !== "light");
  const cell = useStore(matrixStore, (s) => s.selected);

  return (
    <Show when={cell()}>
      {(c) => (
        <div class={`absolute top-4 right-4 z-20 w-[248px] overflow-hidden rounded-xl ${panel(dark())}`}>
          <div class={`border-b px-[14px] pt-3 pb-[11px] ${rule(dark())}`}>
            <div class="flex items-center justify-between gap-2">
              <span class="text-[13.5px] font-semibold tracking-[-0.02em]">
                {c().id}
              </span>
              <button
                type="button"
                onClick={() => matrix.selectCell(null)}
                class={`rounded px-1 text-[13px] ${muted(dark())} hover:opacity-100`}
                aria-label="Close"
              >
                ×
              </button>
            </div>
            <div class={`mt-[3px] text-[11.5px] ${muted(dark())}`}>
              {c().storeys} storeys · {group(c().roof_area_m2)} m² ·{" "}
              {c().selected ? "in the plan" : "not funded"}
            </div>
          </div>
          <div class="px-[14px] pt-1.5 pb-[11px]">
            <Row label="Height" value={`${c().height_m} m`} />
            <Row label="Roof in shadow" value={`${c().roof_shaded_pct} %`} />
            <Row label="Capacity" value={`${group(c().capacity_kwp)} kWp`} />
            <Row label="Annual yield" value={`${group(c().yield_mwh)} MWh`} dot="#dea645" />
            <Row label="Heat relief" value={`${c().cooling_c.toFixed(2)} °C`} dot="#007e4b" />
            <div class={`mt-[5px] flex h-7 items-center justify-between border-t pt-1.5 ${rule(dark())}`}>
              <span class="text-[12.5px] opacity-70">Capital</span>
              <span class="font-mono text-[12.5px] font-medium tracking-[-0.02em] ">
                {euro(c().capital_eur)}
              </span>
            </div>
          </div>
        </div>
      )}
    </Show>
  );
}
