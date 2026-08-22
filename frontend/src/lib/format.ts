/** Thin-space thousands, the way the figures are set in the design. */
export const group = (n: number): string =>
  Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");

export const euro = (n: number): string => `€ ${group(n)}`;

export const fixed = (n: number, places = 2): string =>
  n.toLocaleString("en-GB", { minimumFractionDigits: places, maximumFractionDigits: places });

/** Quantised band colours, matching the legend and the extrusion ramp. */
export const RAMP: Record<"power" | "cooling", string[]> = {
  power: ["#3a2a00", "#8d5f00", "#a87200", "#be8800", "#d79b00", "#ebb500"],
  cooling: ["#002e18", "#004020", "#00602f", "#008145", "#00a257", "#42cb80"],
};
