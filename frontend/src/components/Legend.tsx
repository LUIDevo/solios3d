import { For } from "solid-js";
import { RAMP } from "../lib/format";

function Ramp(props: { label: string; steps: string[]; scale: string }) {
  return (
    <div class="flex items-center gap-[11px]">
      <span class="w-[74px] text-[12px] text-dark-muted">{props.label}</span>
      <div class="flex gap-0.5 overflow-hidden rounded">
        <For each={props.steps}>
          {(colour) => <div class="h-2 w-6" style={{ background: colour }} />}
        </For>
      </div>
      <span class="font-mono text-[10.5px] tracking-[-0.02em] text-dark-muted">{props.scale}</span>
    </div>
  );
}

export function Legend() {
  return (
    <div class="absolute right-4 bottom-[284px] z-10 rounded-[10px] border border-dark-edge bg-dark-surface px-[13px] pt-[11px] pb-3 shadow-float-dark">
      <div class="flex flex-col gap-2">
        <Ramp label="Yield" steps={RAMP.power.slice(1)} scale="band 1–5" />
        <Ramp label="Cooling" steps={RAMP.cooling.slice(1)} scale="band 1–5" />
      </div>
      <div class="mt-2.5 flex items-center gap-2 border-t border-dark-edge pt-2.5">
        <div class="size-2 rounded-sm bg-dark-tint" />
        <span class="text-[11.5px] text-dark-muted">Not funded at this budget</span>
      </div>
    </div>
  );
}
