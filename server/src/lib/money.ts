// Money is handled in cents to avoid rounding drift, and stored as fixed 2-decimal strings.
export const toCents = (v: string | number | null | undefined) => Math.round(Number(v ?? 0) * 100);
export const fromCents = (c: number) => (c / 100).toFixed(2);
export const fmtUSD = (v: string | number) =>
  Number(v).toLocaleString("en-US", { style: "currency", currency: "USD" });

/**
 * Split a total by percentages so the parts always add back up to the exact total.
 * Remainder cents go to the largest shares first.
 */
export function splitByPct(totalCents: number, pcts: number[]): number[] {
  const raw = pcts.map((p) => (totalCents * p) / 100);
  const floors = raw.map(Math.floor);
  const target = Math.round(totalCents * pcts.reduce((a, b) => a + b, 0) / 100);
  let remainder = target - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac);
  for (const { i } of order) {
    if (remainder <= 0) break;
    floors[i] += 1;
    remainder -= 1;
  }
  return floors;
}
