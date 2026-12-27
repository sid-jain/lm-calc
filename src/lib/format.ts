function gbDecimals(n: number): number {
  return n >= 100 ? 0 : n >= 10 ? 1 : 2;
}

export function fmtGB(n: number): string {
  // Re-bucket after rounding: 99.96 rounds to 100, which prints as "100", not "100.0".
  const r = Number(n.toFixed(gbDecimals(n)));
  return r.toFixed(gbDecimals(r));
}

function roundGB(n: number, dir: 'down' | 'up'): number {
  const f = 10 ** gbDecimals(n);
  const s = n * f;
  // Snap float noise first: 4.7 * 100 is 470.00000000000006, which must not ceil to 4.71.
  // (A total a hair over an on-grid budget then ties it; real budgets are GiB-derived
  // and never on the grid.)
  const near = Math.round(s);
  if (Math.abs(s - near) < 1e-9) return near / f;
  return (dir === 'down' ? Math.floor(s) : Math.ceil(s)) / f;
}

// Memory is shown next to a budget, so it is rounded toward its verdict at fmtGB's
// precision: the budget and totals that fit round down, totals over it round up. A shown
// total then never lands on the wrong side of the shown budget, e.g. 11.48 GB over an
// 11.45 GB budget reads "11.5" against "11.4", not "11.5" against "11.5".
export function fmtGBDown(n: number): string {
  return fmtGB(roundGB(n, 'down'));
}

export function fmtGBUp(n: number): string {
  return fmtGB(roundGB(n, 'up'));
}

/** A memory total against the budget it is checked against (`totalGB > budgetGB` is over). */
export function fmtGBVsBudget(totalGB: number, budgetGB: number): string {
  return totalGB > budgetGB ? fmtGBUp(totalGB) : fmtGBDown(totalGB);
}

// The low end is rounded down: it's the lower bound Min speed checks, so 15.65 must not
// read "16", and 14.97 against a 15 minimum must not read "15".
export function fmtLowTps(lowTps: number): string {
  return lowTps < 1 ? '<1' : String(Math.floor(lowTps));
}

export function fmtTpsRange(low: number, high: number): string {
  if (high < 1) return '<1 tok/s';
  return `${fmtLowTps(low)} - ${Math.round(high)} tok/s`;
}

export function fmtBytes(b: number): string {
  if (b >= 1e9) return `${(b / 1e9).toFixed(2)} GB`;
  if (b >= 1e6) return `${(b / 1e6).toFixed(1)} MB`;
  if (b >= 1e3) return `${(b / 1e3).toFixed(1)} KB`;
  return `${b} B`;
}
