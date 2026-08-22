import { For, Show } from "solid-js";
import { fixed, group, money } from "../lib/format";
import { muted, panel, POWER, rule, SHADE } from "../lib/ui";
import { currencySymbol, matrix, matrixStore, type Basemap } from "../store/matrix-store";
import { useStore } from "../store/solid-zustand";

const MODES: Basemap[] = ["dark", "light", "satellite"];

/** Every control in one column: view, city, inputs, result. Previously the basemap
 *  switcher and the city picker floated separately over the map, which left three
 *  unrelated objects competing along the top edge. */
export function Rail() {
  const dark = useStore(matrixStore, (s) => s.basemap !== "light");
  const basemap = useStore(matrixStore, (s) => s.basemap);
  const weight = useStore(matrixStore, (s) => s.weight);
  const budget = useStore(matrixStore, (s) => s.budget);
  const summary = useStore(matrixStore, (s) => s.summary);
  const status = useStore(matrixStore, (s) => s.status);
  const cities = useStore(matrixStore, (s) => s.cities);
  const city = useStore(matrixStore, (s) => s.city);
  const civicOnly = useStore(matrixStore, (s) => s.civicOnly);

  const symbol = useStore(matrixStore, currencySymbol);

  const power = () => Math.round(weight() * 100);

  let track!: HTMLDivElement;
  const setFromPointer = (clientX: number) => {
    const box = track.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
    matrix.setWeight(Math.round(ratio * 100) / 100);
  };

  const Label = (props: { children: unknown; aside?: string }) => (
    <div class="flex items-center justify-between">
      <span class={`text-[10.5px] font-medium tracking-[0.08em] uppercase ${muted(dark())}`}>
        {props.children as never}
      </span>
      <Show when={props.aside}>
        <span class={`font-mono text-[10.5px] tracking-[-0.02em] ${muted(dark())}`}>
          {props.aside}
        </span>
      </Show>
    </div>
  );

  return (
    <aside
      class={`pointer-events-auto absolute top-4 right-4 z-20 w-[320px] overflow-hidden rounded-xl ${panel(dark())}`}
    >
      <div class={`flex items-center gap-1 border-b p-2 ${rule(dark())}`}>
        <For each={MODES}>
          {(mode) => (
            <button
              type="button"
              onClick={() => matrix.setBasemap(mode)}
              class="h-7 flex-1 rounded-md text-[11.5px] capitalize transition"
              classList={{
                "bg-arc-line font-semibold text-arc-text": basemap() === mode && dark(),
                "bg-lite-line font-semibold text-lite-text": basemap() === mode && !dark(),
                "font-medium text-arc-muted hover:text-arc-text": basemap() !== mode && dark(),
                "font-medium text-lite-muted hover:text-lite-text": basemap() !== mode && !dark(),
              }}
            >
              {mode}
            </button>
          )}
        </For>
      </div>

      <div class={`border-b px-4 py-3 ${rule(dark())}`}>
        <select
          onChange={(e) => matrix.setCity(e.currentTarget.value)}
          class="w-full bg-transparent text-[19px] font-bold tracking-[-0.03em] outline-none"
        >
          {/* `selected` on the option, not `value` on the select: Solid assigns the
              select's value before <For> has rendered any options, so a city chosen
              on the welcome screen left this reading "New York" over a Toronto map. */}
          <For each={cities()}>
            {(c) => (
              <option value={c.id} selected={c.id === city()}>
                {c.label}
              </option>
            )}
          </For>
        </select>
        <div class={`mt-0.5 font-mono text-[10.5px] tracking-[-0.02em] ${muted(dark())}`}>
          {summary() ? `${group(summary()!.buildings_total)} buildings in view` : "loading…"}
        </div>
      </div>

      <div class={`border-b px-4 py-3 ${rule(dark())}`}>
        {/* buildings_eligible already has the public-estate rule applied, so it is
            the candidate count under either setting. */}
        <Label aside={summary() ? `${group(summary()!.buildings_eligible)} candidates` : ""}>
          Eligible stock
        </Label>
        <div class="mt-2 flex gap-1">
          <For each={[true, false] as const}>
            {(only) => (
              <button
                type="button"
                onClick={() => matrix.setCivicOnly(only)}
                class="h-7 flex-1 rounded-md text-[11.5px] transition"
                classList={{
                  "bg-arc-line font-semibold text-arc-text": civicOnly() === only && dark(),
                  "bg-lite-line font-semibold text-lite-text": civicOnly() === only && !dark(),
                  "font-medium text-arc-muted hover:text-arc-text": civicOnly() !== only && dark(),
                  "font-medium text-lite-muted hover:text-lite-text": civicOnly() !== only && !dark(),
                }}
              >
                {only ? "Public estate" : "All roofs"}
              </button>
            )}
          </For>
        </div>
        <div class={`mt-1.5 text-[10.5px] leading-[1.45] ${muted(dark())}`}>
          <Show
            when={civicOnly()}
            fallback="Every roof in view is a candidate, whoever owns it."
          >
            <Show
              when={!summary() || summary()!.buildings_public > 0}
              fallback="No public buildings in this view — pan or switch to all roofs."
            >
              Town halls, schools, hospitals, libraries and depots: the roofs a city
              can actually decide to cover.
            </Show>
          </Show>
        </div>
      </div>

      <div class={`border-b px-4 py-3 ${rule(dark())}`}>
        <Label aside={cities().find((c) => c.id === city())?.currency ?? ""}>Capital budget</Label>
        <div class="mt-1 flex items-baseline gap-2">
          <span class={`text-[15px] ${muted(dark())}`}>{symbol()}</span>
          <input
            value={group(budget())}
            inputmode="numeric"
            onInput={(e) => {
              const digits = e.currentTarget.value.replace(/\D/g, "");
              if (digits) matrix.setBudget(Number(digits));
            }}
            class="w-full bg-transparent text-[22px] font-bold tracking-[-0.035em] tabular-nums outline-none"
          />
        </div>
      </div>

      <div class={`border-b px-4 py-3 ${rule(dark())}`}>
        <Label aside={`w ${fixed(weight(), 2)}`}>Objective balance</Label>
        <div class="mt-2 flex items-center justify-between">
          <div class="flex items-baseline gap-[7px]">
            <span class="text-[18px] font-bold tracking-[-0.03em] tabular-nums">{power()}</span>
            <span class="text-[11px] font-medium" style={{ color: POWER(dark()) }}>
              POWER
            </span>
          </div>
          <div class="flex items-baseline gap-[7px]">
            <span class="text-[11px] font-medium" style={{ color: SHADE(dark()) }}>
              SHADE
            </span>
            <span class="text-[18px] font-bold tracking-[-0.03em] tabular-nums">
              {100 - power()}
            </span>
          </div>
        </div>
        <div
          ref={track}
          onPointerDown={(e) => {
            try {
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            } catch {
              /* not capturable */
            }
            setFromPointer(e.clientX);
          }}
          onPointerMove={(e) => e.buttons === 1 && setFromPointer(e.clientX)}
          class="relative mt-2 h-5 cursor-ew-resize touch-none"
        >
          <div class="absolute inset-x-0 top-2 flex h-1.5 overflow-hidden rounded-full">
            <div style={{ width: `${power()}%`, background: POWER(dark()) }} />
            <div class="flex-1" style={{ background: SHADE(dark()) }} />
          </div>
          <div
            class="absolute top-0 size-5 rounded-full border-2 shadow-float"
            style={{
              left: `${power()}%`,
              "margin-left": "-10px",
              background: dark() ? "var(--color-arc-text)" : "#fff",
              "border-color": dark() ? "var(--color-arc-edge)" : "var(--color-lite-edge)",
            }}
          />
        </div>
      </div>

      <div class="px-4 py-3">
        <button
          type="button"
          onClick={() => void matrix.run()}
          class="h-9 w-full rounded-lg text-[12.5px] font-semibold tracking-[0.02em] uppercase transition hover:opacity-90"
          style={{
            background: dark() ? "var(--color-arc-text)" : "var(--color-lite-text)",
            color: dark() ? "var(--color-arc-ground)" : "#fff",
          }}
        >
          {status() === "loading" ? "Solving…" : "Run allocation"}
        </button>
      </div>

      <Show when={summary()}>
        {(s) => (
          <div class={`border-t px-4 py-3 ${rule(dark())}`}>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <Label>Yield</Label>
                <div class="mt-1 flex items-baseline gap-1">
                  <span
                    class="text-[22px] leading-none font-bold tracking-[-0.04em] tabular-nums"
                    style={{ color: POWER(dark()) }}
                  >
                    {fixed(s().yield_gwh, 2)}
                  </span>
                  <span class={`text-[10.5px] ${muted(dark())}`}>GWh/yr</span>
                </div>
              </div>
              <div>
                <Label>Heat relief</Label>
                <div class="mt-1 flex items-baseline gap-1">
                  <span
                    class="text-[22px] leading-none font-bold tracking-[-0.04em] tabular-nums"
                    style={{ color: SHADE(dark()) }}
                  >
                    {fixed(s().cooling_c, 2)}
                  </span>
                  <span class={`text-[10.5px] ${muted(dark())}`}>°C</span>
                </div>
              </div>
            </div>
            <div class={`mt-3 border-t pt-2 ${rule(dark())}`}>
              <div class="flex items-baseline justify-between">
                <span class="font-mono text-[12px] tracking-[-0.02em]">
                  {money(s().capital_eur, symbol())}
                </span>
                <span class={`font-mono text-[10.5px] ${muted(dark())}`}>
                  {fixed(s().budget_used, 1)} % of budget
                </span>
              </div>
              <div
                class="mt-1.5 h-1 overflow-hidden rounded-full"
                style={{ background: dark() ? "var(--color-arc-line)" : "var(--color-lite-line)" }}
              >
                <div
                  class="h-1 rounded-full"
                  style={{
                    width: `${Math.min(100, s().budget_used)}%`,
                    background: dark() ? "var(--color-arc-text)" : "var(--color-lite-text)",
                  }}
                />
              </div>
            </div>
          </div>
        )}
      </Show>
    </aside>
  );
}
