import { createSignal, For, onMount, Show } from "solid-js";
import type { City } from "../lib/api";
import { matrixStore } from "../store/matrix-store";
import { useStore } from "../store/solid-zustand";
import { Logo } from "./Logo";

/**
 * The landing page: the brand settles into place, then a city search appears.
 * Submitting pins the chosen city in the store and hands off to the map.
 */
export function Welcome(props: { onDone: () => void }) {
  const cities = useStore(matrixStore, (s) => s.cities);
  const prefetch = useStore(matrixStore, (s) => s.prefetch);
  const [phase, setPhase] = createSignal<"intro" | "settled">("intro");
  const [query, setQuery] = createSignal("");
  const [selected, setSelected] = createSignal<City | null>(null);
  const [focused, setFocused] = createSignal(false);
  let inputRef!: HTMLInputElement;

  onMount(() => {
    void matrixStore.getState().loadCities().then(() => {
      // The logo animation is ~1.3s of otherwise idle time; spend it loading the
      // city the user will almost certainly enter, so the handover is instant.
      const first = matrixStore.getState().city;
      if (first) void matrixStore.getState().prefetchCity(first);
    });
    // Let the sun smile, then settle the brand up and reveal the search.
    const settle = setTimeout(() => setPhase("settled"), 1700);
    const focus = setTimeout(() => inputRef?.focus(), 2150);
    return () => {
      clearTimeout(settle);
      clearTimeout(focus);
    };
  });

  const settled = () => phase() === "settled";
  const matches = () =>
    cities().filter((c) => c.label.toLowerCase().includes(query().trim().toLowerCase()));
  const dropdownOpen = () => focused() && query().trim().length > 0;

  const pick = (c: City) => {
    setSelected(c);
    setQuery(c.label);
    setFocused(false);
    void matrixStore.getState().prefetchCity(c.id);
  };
  const submit = () => {
    const city = selected() ?? matches()[0] ?? cities()[0];
    if (!city) return;
    matrixStore.getState().setCity(city.id);
    props.onDone();
  };

  return (
    <div class="relative flex h-full w-full flex-col items-center justify-center overflow-hidden bg-canvas">
      {/* One centred column: the brand settles up, then the search expands beneath it.
          Centring the whole stack means the logo rises naturally as the input appears,
          without hand-tuned pixel offsets that break with content height. */}
      <div class="flex flex-col items-center">
        <div
          style={{
            transform: settled() ? "translateY(-16px) scale(0.85)" : "translateY(0) scale(1)",
            "transform-origin": "center",
            transition: settled() ? "transform 900ms cubic-bezier(0.22,1,0.36,1)" : "none",
          }}
        >
          <div class="enter-logo">
            <Logo size={60} />
          </div>
        </div>

        {/* City search — expands and fades in below the settled brand. */}
        <div
          class="w-[420px] overflow-hidden"
          style={{
            "max-height": settled() ? "260px" : "0px",
            opacity: settled() ? 1 : 0,
            transition:
              "max-height 800ms cubic-bezier(0.22,1,0.36,1), opacity 550ms ease 180ms",
            "pointer-events": settled() ? "auto" : "none",
          }}
        >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          class="flex flex-col items-center"
        >
          <label for="city" class="text-[13px] font-medium text-ink-70">
            Which city would you like to plan?
          </label>

          <div class="relative mt-3 w-full">
            <input
              id="city"
              ref={inputRef}
              type="text"
              role="combobox"
              aria-expanded={dropdownOpen()}
              aria-autocomplete="list"
              autocomplete="off"
              spellcheck={false}
              placeholder="Search a city"
              value={query()}
              onInput={(e) => {
                setQuery(e.currentTarget.value);
                setSelected(null);
              }}
              onFocus={() => setFocused(true)}
              onBlur={() => setTimeout(() => setFocused(false), 120)}
              onKeyDown={(e) => {
                const first = matches()[0];
                if (e.key === "Enter" && first) pick(first);
              }}
              class="h-11 w-full rounded-xl border border-edge bg-surface px-4 text-[15px] text-ink shadow-card outline-none transition placeholder:text-ink-30 focus:border-ink-30 focus:ring-2 focus:ring-ink-30/30"
            />
            <Show when={dropdownOpen()}>
              <ul class="absolute top-full left-0 z-30 mt-1.5 max-h-60 w-full overflow-auto rounded-xl border border-edge bg-surface p-1 shadow-float">
                <For each={matches()}>
                  {(c) => (
                    <li>
                      <button
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          pick(c);
                        }}
                        class="flex h-9 w-full items-center rounded-lg px-3 text-left text-[14px] text-ink transition hover:bg-tint"
                      >
                        {c.label}
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </div>

          <button
            type="submit"
            disabled={!selected() && !matches().length}
            class="mt-3 inline-flex h-10 items-center justify-center rounded-lg bg-ink px-5 text-[14px] font-medium text-canvas transition hover:bg-ink-70 disabled:cursor-not-allowed disabled:opacity-35"
          >
            Plan this city
          </button>

          <div class="mt-2 h-4 text-center text-[12px] text-ink-50">
            <Show when={prefetch() !== "idle"}>
              {prefetch() === "loading" ? "Preparing rooftops…" : "Ready"}
            </Show>
          </div>
        </form>

        <Show when={cities().length > 0}>
          <div class="mt-6 flex items-center justify-center gap-2">
            <For each={cities()}>
              {(c) => (
                <button
                  type="button"
                  onClick={() => pick(c)}
                  class="rounded-full border border-edge bg-surface px-3 py-1 text-[12.5px] text-ink-70 transition hover:border-edge-strong hover:text-ink"
                >
                  {c.label}
                </button>
              )}
            </For>
          </div>
        </Show>
        </div>
      </div>

      {/* Quiet footer — the institutional voice. */}
      <div class="absolute bottom-6 left-0 right-0 text-center text-[11px] text-ink-30">
        Built for municipal energy &amp; planning departments
      </div>
    </div>
  );
}
