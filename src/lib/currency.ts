/**
 * Rupees <-> paise at the admin form boundary ONLY. The API and database stay in integer paise;
 * people type and read rupees. Never multiply or divide by 100 inline in a page: use these.
 */

/** `2000` -> `"20"`, `150` -> `"1.5"`, `1999` -> `"19.99"`. No trailing `.00`, at most 2 decimals. */
export function paiseToRupeesInput(paise: number): string {
  if (!Number.isFinite(paise)) return '';
  return (Math.round(paise) / 100).toFixed(2).replace(/\.?0+$/, '');
}

/**
 * `"19.99"` -> `1999`. `Math.round` is what makes this safe: `19.99 * 100` is `1998.9999999999998` in JS.
 * Blank or non-numeric input gives `NaN`, so callers must validate before sending (see `isValidRupees`).
 */
export function rupeesToPaise(rupees: string | number): number {
  if (typeof rupees === 'string' && rupees.trim() === '') return NaN;
  return Math.round(Number(rupees) * 100);
}

/** A usable money amount: a finite, non-negative number with at most 2 decimal places. */
export function isValidRupees(rupees: string | number): boolean {
  const p = rupeesToPaise(rupees);
  return Number.isFinite(p) && p >= 0 && Math.abs(p / 100 - Number(rupees)) < 1e-9;
}
