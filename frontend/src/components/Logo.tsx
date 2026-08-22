import { createSignal, For, onMount } from "solid-js";

const INK = "#1d1c19";

/**
 * The first 'o' of the wordmark. A moment on load it is a smiling sun with rays
 * radiating out past the letterform; then the rays and the face retreat and it
 * settles back into a plain, matching 'o'.
 */
function SunO(props: { size: number; sunny: boolean }) {
  return (
    <svg
      viewBox="0 0 28 28"
      width={props.size}
      height={props.size}
      style={{ overflow: "visible", flex: "none" }}
      aria-hidden="true"
    >
      {/* the letterform itself — a ring that keeps the wordmark intact */}
      <path
        fill={INK}
        fill-rule="evenodd"
        d="M28 14 A14 14 0 1 1 0 14 A14 14 0 1 1 28 14 Z
           M22.5 14 A8.5 8.5 0 1 1 5.5 14 A8.5 8.5 0 1 1 22.5 14 Z"
      />
      {/* sun rays — grow in, then retract back inside the letter */}
      <g
        style={{
          opacity: props.sunny ? 1 : 0,
          transform: props.sunny ? "scale(1)" : "scale(0.4)",
          "transform-origin": "14px 14px",
          transition:
            "opacity 450ms ease, transform 650ms cubic-bezier(0.22,1,0.36,1)",
        }}
      >
        <For each={Array.from({ length: 8 })}>
          {(_, i) => (
            <line
              x1="14"
              y1="0"
              x2="14"
              y2="-6.5"
              stroke={INK}
              stroke-width="2.4"
              stroke-linecap="round"
              transform={`rotate(${i() * 45} 14 14)`}
            />
          )}
        </For>
      </g>
      {/* the face — fades out when the sun calms down */}
      <g
        style={{
          opacity: props.sunny ? 1 : 0,
          transition: "opacity 320ms ease 140ms",
        }}
      >
        <circle cx="11" cy="12.2" r="1.6" fill={INK} />
        <circle cx="17" cy="12.2" r="1.6" fill={INK} />
        <path
          d="M9.5 15.5 Q14 21 18.5 15.5"
          fill="none"
          stroke={INK}
          stroke-width="2.2"
          stroke-linecap="round"
        />
      </g>
    </svg>
  );
}

/**
 * The Solios wordmark: "Solios3d", where the first 'o' is briefly a smiling sun.
 * `size` is the vertical scale of the mark (the tile's historical size).
 */
export function Logo(props: { size?: number; tagline?: string }) {
  const size = props.size ?? 48;
  const s = size / 44;
  const fs = Math.round(34 * s); // wordmark font size
  const sunSize = Math.max(16, Math.round(fs * 0.52)); // the 'o' is x-height
  const [sunny, setSunny] = createSignal(true);

  onMount(() => {
    const t = setTimeout(() => setSunny(false), 1150);
    return () => clearTimeout(t);
  });

  return (
    <div class="flex flex-col items-center">
      <div
        class="flex items-center"
        style={{ "font-size": `${fs}px`, "line-height": "1", "letter-spacing": "-0.02em" }}
      >
        <span class="font-bold text-ink">S</span>
        <SunO size={sunSize} sunny={sunny()} />
        <span class="font-bold text-ink">lios</span>
        <span class="font-bold text-ink-70">3d</span>
      </div>
      <span
        class="mt-2 font-medium uppercase tracking-[0.2em] text-ink-50"
        style={{ "font-size": `${Math.max(9, Math.round(10 * s))}px` }}
      >
        {props.tagline ?? "Urban solar planning"}
      </span>
    </div>
  );
}
