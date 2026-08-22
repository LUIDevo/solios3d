/** The Solios mark: a rooftop roofline under a sun — solar across the city.
 *  A working identity until a proper one is commissioned. */
export function LogoMark(props: { size?: number }) {
  const size = props.size ?? 44;
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden="true">
      <rect x="2" y="2" width="44" height="44" rx="12" fill="#1d1c19" />
      <circle cx="24" cy="15" r="5" fill="#f5f4f0" />
      <path
        fill="#f5f4f0"
        d="M9 35 L13 27 L17 35 L21 27 L25 35 L29 27 L33 35 L37 27 L41 35 Z"
      />
    </svg>
  );
}

/** Wordmark + tagline, scaled to sit beside a mark of the given size. */
export function Logo(props: { size?: number; tagline?: string }) {
  const size = props.size ?? 44;
  const s = size / 44;
  return (
    <div class="flex items-center gap-3">
      <LogoMark size={size} />
      <div class="flex flex-col">
        <span
          class="font-semibold leading-none tracking-tight text-ink"
          style={{ "font-size": `${Math.round(28 * s)}px` }}
        >
          Solios
        </span>
        <span
          class="mt-1.5 font-medium uppercase tracking-[0.2em] text-ink-50"
          style={{ "font-size": `${Math.max(9, Math.round(10 * s))}px` }}
        >
          {props.tagline ?? "Urban solar planning"}
        </span>
      </div>
    </div>
  );
}
