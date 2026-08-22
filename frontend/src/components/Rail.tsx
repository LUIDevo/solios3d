import { For, Show } from "solid-js";
import { euro, fixed, group } from "../lib/format";
import { matrix, matrixStore } from "../store/matrix-store";
import { useStore } from "../store/solid-zustand";

const CELL_SIZES = [80, 110, 150];
const RADII = [600, 900, 1200];

function Card(props: { label: string; aside?: string; children: unknown }) {
  return (
    <div class="rounded-[10px] border border-edge bg-surface px-[15px] pt-[13px] pb-[14px] shadow-card">
      <div class="flex items-center justify-between">
        <span class="text-[13px] font-medium text-ink-50">{props.label}</span>
        <Show when={props.aside}>
          <span class="font-mono text-[11px] text-ink-50">{props.aside}</span>
        </Show>
      </div>
      {props.children as never}
    </div>
  );
}

function Segmented<T extends number>(props: {
  options: T[];
  value: T;
  suffix: string;
  onPick: (value: T) => void;
}) {
  return (
    <div class="mt-2 flex gap-0.5 rounded-[9px] bg-tint p-[3px]">
      <For each={props.options}>
        {(option) => (
          <button
            type="button"
            onClick={() => props.onPick(option)}
            class="flex h-[26px] flex-1 items-center justify-center rounded-[7px] text-[12.5px] transition"
            classList={{
              "bg-surface font-semibold shadow-card": props.value === option,
              "font-medium text-ink-50 hover:text-ink": props.value !== option,
            }}
          >
            {option}
            {props.suffix}
          </button>
        )}
      </For>
    </div>
  );
}

export function Rail() {
  const weight = useStore(matrixStore, (s) => s.weight);
  const budget = useStore(matrixStore, (s) => s.budget);
  const cellM = useStore(matrixStore, (s) => s.cellM);
  const dist = useStore(matrixStore, (s) => s.dist);
  const summary = useStore(matrixStore, (s) => s.summary);
  const status = useStore(matrixStore, (s) => s.status);
  const error = useStore(matrixStore, (s) => s.error);
  const lastRunMs = useStore(matrixStore, (s) => s.lastRunMs);

  let track!: HTMLDivElement;
  const setFromPointer = (clientX: number) => {
    const box = track.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
    matrix.setWeight(Math.round(ratio * 100) / 100);
  };
  const onPointerDown = (e: PointerEvent) => {
    // Synthetic events (and some browsers) reject capture; dragging still works.
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* not capturable */
    }
    setFromPointer(e.clientX);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (e.buttons === 1) setFromPointer(e.clientX);
  };

  const power = () => Math.round(weight() * 100);

  return (
    <aside class="flex w-[392px] flex-none flex-col gap-[11px] overflow-y-auto border-r border-edge bg-rail p-4">
      <div>
        <div class="flex items-center gap-1.5 text-[12.5px] text-ink-50">
          <span>Scenarios</span>
          <span class="text-ink-30">/</span>
          <span class="text-ink-70">Altona-Nord</span>
        </div>
        <div class="mt-[7px] flex items-baseline gap-2.5">
          <span class="text-[27px] leading-[1.05] font-bold tracking-[-0.035em]">
            Altona-Nord 2026
          </span>
          <span class="text-[20px] font-semibold tracking-[-0.03em] text-ink-30">#AN-26</span>
        </div>
        <div class="mt-[11px] flex gap-1.5">
          <span class="flex h-7 items-center gap-1.5 rounded-lg border border-edge bg-surface px-2.5 text-[12.5px] font-medium shadow-card">
            {summary() ? group(summary()!.roofs_selected) : "—"} roofs
          </span>
          <span class="flex h-7 items-center rounded-lg border border-edge bg-surface px-2.5 font-mono text-[12.5px] tracking-[-0.02em] shadow-card">
            w {fixed(weight(), 2)}
          </span>
          <span class="flex h-7 items-center gap-1.5 rounded-lg border border-edge bg-surface px-2.5 text-[12.5px] font-medium shadow-card">
            <span
              class="size-[6px] rounded-full"
              classList={{ "bg-cooling": status() !== "loading", "bg-solar": status() === "loading" }}
            />
            {status() === "loading" ? "Solving" : lastRunMs() ? `${lastRunMs()} ms` : "Ready"}
          </span>
        </div>
      </div>

      <Card label="Capital budget" aside="EUR">
        <div class="mt-1.5 flex items-baseline gap-[7px]">
          <span class="text-[17px] font-medium text-ink-50">€</span>
          <input
            value={group(budget())}
            inputmode="numeric"
            onInput={(e) => {
              const digits = e.currentTarget.value.replace(/\D/g, "");
              if (digits) matrix.setBudget(Number(digits));
            }}
            class="w-full bg-transparent text-[26px] font-bold tracking-[-0.035em] tabular-nums outline-none focus:text-ink"
          />
        </div>
      </Card>

      <Card label="Objective balance">
        <div class="mt-2.5 flex items-center justify-between">
          <div class="flex items-baseline gap-[7px]">
            <span class="text-[21px] font-bold tracking-[-0.03em] tabular-nums">{power()}</span>
            <span class="flex h-[22px] items-center rounded-md bg-solar-tint px-2 text-[11.5px] font-medium text-solar-ink">
              Power
            </span>
          </div>
          <div class="flex items-baseline gap-[7px]">
            <span class="flex h-[22px] items-center rounded-md bg-cooling-tint px-2 text-[11.5px] font-medium text-cooling-ink">
              Cooling
            </span>
            <span class="text-[21px] font-bold tracking-[-0.03em] tabular-nums">
              {100 - power()}
            </span>
          </div>
        </div>
        <div
          ref={track}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          class="relative mt-[11px] h-5 cursor-ew-resize touch-none"
        >
          <div class="absolute inset-x-0 top-1.5 flex h-2 overflow-hidden rounded">
            <div class="bg-solar" style={{ width: `${power()}%` }} />
            <div class="flex-1 bg-cooling" />
          </div>
          <div
            class="absolute top-0 size-5 rounded-full border border-edge-strong bg-surface shadow-card"
            style={{ left: `${power()}%`, "margin-left": "-10px" }}
          />
        </div>
      </Card>

      <Card label="Grid" aside={summary() ? `${summary()!.cells_total} cells` : undefined}>
        <Segmented options={CELL_SIZES} value={cellM()} suffix=" m" onPick={matrix.setCellM} />
        <div class="mt-3 text-[13px] font-medium text-ink-50">Study radius</div>
        <Segmented options={RADII} value={dist()} suffix=" m" onPick={matrix.setDist} />
      </Card>

      <button
        type="button"
        onClick={() => void matrix.run()}
        class="flex h-11 items-center justify-center gap-[9px] rounded-[9px] bg-ink shadow-card transition hover:opacity-90"
      >
        <span class="text-[14px] font-semibold tracking-[-0.01em] text-white">Run allocation</span>
        <span class="flex size-5 items-center justify-center rounded-[5px] bg-white/15">
          <svg width="11" height="9" viewBox="0 0 13 11" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 1 V6 H2.5" />
            <path d="M5 3 L2 6 L5 9" />
          </svg>
        </span>
      </button>

      <Show when={error()}>
        {(message) => (
          <div class="rounded-[10px] border border-edge bg-solar-tint px-[15px] py-3 text-[12.5px] text-solar-ink">
            {message()}
          </div>
        )}
      </Show>

      <Show when={summary()}>
        {(s) => (
          <div class="rounded-[10px] border border-edge bg-surface px-[15px] pt-[11px] pb-3 shadow-card">
            <div class="flex items-center justify-between">
              <span class="text-[13px] font-medium text-ink-50">Result</span>
              <span class="font-mono text-[11px] text-ink-50">{s().cells_selected} cells</span>
            </div>

            <div class="border-b border-rowline pt-[9px] pb-2">
              <div class="flex items-center gap-[7px] text-[12.5px] text-ink-70">
                <span class="size-[7px] rounded-full bg-solar" />
                Annual yield
              </div>
              <div class="mt-[5px] flex items-baseline gap-1.5">
                <span class="text-[28px] leading-none font-bold tracking-[-0.04em] tabular-nums">
                  {fixed(s().yield_gwh, 2)}
                </span>
                <span class="text-[12.5px] text-ink-50">GWh/yr</span>
              </div>
            </div>

            <div class="border-b border-rowline pt-[9px] pb-2">
              <div class="flex items-center gap-[7px] text-[12.5px] text-ink-70">
                <span class="size-[7px] rounded-full bg-cooling" />
                Peak street cooling
              </div>
              <div class="mt-[5px] flex items-baseline gap-1.5">
                <span class="text-[28px] leading-none font-bold tracking-[-0.04em] tabular-nums">
                  {fixed(s().cooling_c, 2)}
                </span>
                <span class="text-[12.5px] text-ink-50">°C</span>
              </div>
            </div>

            <div class="pt-[9px]">
              <div class="flex items-center justify-between">
                <span class="text-[12.5px] text-ink-70">Capital committed</span>
                <span class="font-mono text-[11.5px] text-ink-50">{fixed(s().budget_used, 1)} %</span>
              </div>
              <div class="mt-[5px] text-[19px] font-bold tracking-[-0.03em] tabular-nums">
                {euro(s().capital_eur)}
              </div>
              <div class="mt-[9px] h-1.5 overflow-hidden rounded-full bg-tint">
                <div
                  class="h-1.5 rounded-full bg-ink"
                  style={{ width: `${Math.min(100, s().budget_used)}%` }}
                />
              </div>
            </div>
          </div>
        )}
      </Show>
    </aside>
  );
}
