/** One place that decides how a floating panel looks in each theme.
 *
 * Every overlay is the same object: hairline edge, flat panel fill, one soft shadow.
 * The only thing that changes between light and dark is which tokens fill it, so the
 * chrome cannot drift apart panel by panel.
 */
export const panel = (dark: boolean): string =>
  dark
    ? "border border-arc-edge bg-arc-panel/95 text-arc-text shadow-float-dark backdrop-blur"
    : "border border-lite-edge bg-lite-panel/95 text-lite-text shadow-float backdrop-blur";

export const muted = (dark: boolean): string => (dark ? "text-arc-muted" : "text-lite-muted");

export const rule = (dark: boolean): string => (dark ? "border-arc-edge" : "border-lite-line");

export const inset = (dark: boolean): string => (dark ? "bg-arc-line" : "bg-lite-line");

/** Data hues. Power reads warm, shade reads green, and both are legible on either
 *  ground — the dark values would wash out on white, so they are paired. */
export const POWER = (dark: boolean): string =>
  dark ? "var(--color-arc-orange)" : "var(--color-lite-orange)";

export const SHADE = (dark: boolean): string =>
  dark ? "var(--color-arc-green)" : "var(--color-lite-green)";
