export function fmtGB(n: number): string {
  if (n >= 100) return n.toFixed(0);
  if (n >= 10) return n.toFixed(1);
  return n.toFixed(2);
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
