import { For } from "solid-js";
import { RAMP } from "../lib/format";
import { muted, panel, rule } from "../lib/ui";
import { matrixStore } from "../store/matrix-store";
import { useStore } from "./../store/solid-zustand";

function Ramp(props: { label: string; steps: string[]; scale: string; dark: boolean }) {
  return (
    <div class="flex items-center gap-[11px]">
      <span class={`w-[64px] text-[10.5px] tracking-[0.06em] uppercase ${muted(props.dark)}`}>{props.label}</span>
      <div class="flex gap-0.5 overflow-hidden rounded">
        <For each={props.steps}>
          {(colour) => <div class="h-2 w-6" style={{ background: colour }} />}
        </For>
      </div>
      <span class={`font-mono text-[10px] tracking-[-0.02em] ${muted(props.dark)}`}>{props.scale}</span>
    </div>
  );
}

export function Legend() {
  const dark = useStore(matrixStore, (s) => s.basemap !== "light");
  return (
    <div class={`absolute right-[356px] bottom-[248px] z-10 rounded-xl px-3 pt-2.5 pb-2 ${panel(dark())}`}>
      <div class="flex flex-col gap-2">
        <Ramp dark={dark()} label="Yield" steps={RAMP.power.slice(1)} scale="band 1–5" />
        <Ramp dark={dark()} label="Shade" steps={RAMP.cooling.slice(1)} scale="band 1–5" />
      </div>
      <div class={`mt-2 flex items-center gap-2 border-t pt-2 ${rule(dark())}`}>
        <div class="size-2 rounded-sm" style={{ background: dark() ? "#232323" : "#cfcac2" }} />
        <span class={`text-[10.5px] ${muted(dark())}`}>Not funded at this budget</span>
      </div>
    </div>
  );
}
