import { createSignal, onMount } from "solid-js";

const INK = "#1d1c19";

// A small crest of rays across the top of the 'o' — short, so it reads as a sun
// rising over the letter rather than a hat. Base sits just off the 'o's top.
const RAY_ANGLES = [-60, -30, 0, 30, 60];
const RAY_BASE_X = 12;
const RAY_BASE_Y = 8;
const RAY_LENGTH = 4;
const RAYS = RAY_ANGLES.map((deg) => {
  const a = (deg * Math.PI) / 180;
  return {
    x2: Math.round((RAY_BASE_X + Math.sin(a) * RAY_LENGTH) * 10) / 10,
    y2: Math.round((RAY_BASE_Y - Math.cos(a) * RAY_LENGTH) * 10) / 10,
  };
});

/**
 * The first 'o' of the wordmark is ordinary text; for a moment a fan of rays grows
 * up from its top — a rising sun — then they retract back out of sight.
 */
function SunRays(props: { sunny: boolean }) {
  return (
    <svg
      viewBox="0 0 24 8"
      aria-hidden="true"
      style={{
        position: "absolute",
        left: "50%",
        bottom: "0.56em",
        width: "1.05em",
        height: "0.35em",
        overflow: "visible",
        transform: `translateX(-50%) scale(${props.sunny ? 1 : 0.25})`,
        "transform-origin": "bottom center",
        opacity: props.sunny ? 1 : 0,
        transition:
          "opacity 400ms ease, transform 650ms cubic-bezier(0.22,1,0.36,1)",
      }}
    >
      {RAYS.map((r) => (
        <line
          x1={RAY_BASE_X}
          y1={RAY_BASE_Y}
          x2={r.x2}
          y2={r.y2}
          stroke={INK}
          stroke-width="2"
          stroke-linecap="round"
        />
      ))}
    </svg>
  );
}

/**
 * The Solios wordmark: ordinary text "Solios3d", with a rising-sun fan over the
 * first 'o'. `size` sets the vertical scale of the mark.
 */
export function Logo(props: { size?: number; tagline?: string }) {
  const size = props.size ?? 48;
  const s = size / 44;
  const fs = Math.round(34 * s); // wordmark font size
  const [sunny, setSunny] = createSignal(true);

  onMount(() => {
    const t = setTimeout(() => setSunny(false), 1150);
    return () => clearTimeout(t);
  });

  return (
    <div class="flex flex-col items-center">
      <div
        style={{ "font-size": `${fs}px`, "line-height": "1", "letter-spacing": "-0.02em" }}
      >
        <span class="font-bold text-ink">S</span>
        <span class="relative inline-block font-bold text-ink">
          o
          <SunRays sunny={sunny()} />
        </span>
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
