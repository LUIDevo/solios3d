import { createSignal, onMount } from "solid-js";

// A full sun around the first 'o': the letter is the disc, the rays radiate from it.
// Rays sit on a 30° step with the two horizontal ones dropped, which is what keeps
// the burst clear of the 'S' and the 'l' without opening a hole in the wordmark.
const RAY_STEP_DEG = 30;
const RAY_INNER = 0.33; // em, from the centre of the 'o' — a hair outside the glyph
const RAY_OUTER = 0.45;
const RAY_WIDTH = 0.042;

const RAYS = (() => {
  const out: { x1: number; y1: number; x2: number; y2: number }[] = [];
  for (let deg = 0; deg < 360; deg += RAY_STEP_DEG) {
    if (deg === 90 || deg === 270) continue; // would run into the neighbouring letters
    const a = (deg * Math.PI) / 180;
    const dx = Math.sin(a);
    const dy = -Math.cos(a);
    const inner = (RAY_INNER / RAY_OUTER) * 50;
    out.push({
      x1: Math.round(dx * inner * 10) / 10,
      y1: Math.round(dy * inner * 10) / 10,
      x2: Math.round(dx * 50 * 10) / 10,
      y2: Math.round(dy * 50 * 10) / 10,
    });
  }
  return out;
})();

/** The rays, centred on the 'o' and drawn in the wordmark's own colour. */
function SunRays(props: { lit: boolean }) {
  return (
    <svg
      viewBox="-50 -50 100 100"
      aria-hidden="true"
      style={{
        position: "absolute",
        left: "50%",
        // Centre of the 'o', measured from the top of a line-height:1 box.
        top: "0.62em",
        width: `${RAY_OUTER * 2}em`,
        height: `${RAY_OUTER * 2}em`,
        overflow: "visible",
        transform: `translate(-50%, -50%) scale(${props.lit ? 1 : 0.55})`,
        opacity: props.lit ? 1 : 0,
        transition: "opacity 500ms ease, transform 700ms cubic-bezier(0.22,1,0.36,1)",
      }}
    >
      {RAYS.map((r) => (
        <line
          x1={r.x1}
          y1={r.y1}
          x2={r.x2}
          y2={r.y2}
          stroke="currentColor"
          stroke-width={(RAY_WIDTH / RAY_OUTER / 2) * 100}
          stroke-linecap="round"
        />
      ))}
    </svg>
  );
}

/**
 * The Solios wordmark: ordinary text "Solios3d", with the first 'o' as the sun.
 * `size` sets the vertical scale of the mark.
 */
export function Logo(props: { size?: number; tagline?: string }) {
  const size = props.size ?? 48;
  const s = size / 44;
  const fs = Math.round(34 * s); // wordmark font size
  const [lit, setLit] = createSignal(false);

  // Rays open once on mount rather than being there from the first paint.
  onMount(() => {
    const t = setTimeout(() => setLit(true), 90);
    return () => clearTimeout(t);
  });

  return (
    <div class="flex flex-col items-center">
      <div
        style={{ "font-size": `${fs}px`, "line-height": "1", "letter-spacing": "-0.02em" }}
      >
        <span class="font-bold text-ink">S</span>
        <span class="relative mx-[0.19em] inline-block font-bold text-ink">
          o
          <SunRays lit={lit()} />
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
