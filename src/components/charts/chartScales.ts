// Pure-function helpers for the Charts view: scales, tick generators, color
// palette, path encoders, and series resolution. Split out from
// chartPrimitives.tsx so the .tsx file holds only React components (keeps
// react-refresh's only-export-components rule happy and lets future refactors
// test the math without React).
import { fixtures, findSamples, samplesCount } from '../../data/measurements';
import type { Sample } from '../../data/measurements';
import { seriesKey } from '../../lib/appState';
import type { Series } from '../../lib/appState';
import { COMPUTE_DOMINATED_DEPTH, MAX_SERIES } from '../../lib/config';
import { DEVICES, vramGB } from '../../lib/devices';
import { KV_CACHE_QUANT_LEVELS } from '../../lib/kvCacheQuants';
import { models } from '../../lib/loadModels';
import { QUANT_LEVELS } from '../../lib/quants';
import type { KvCacheQuant, Model, QuantLevel } from '../../lib/types';
import type { Device } from '../../lib/devices';

export interface Scale {
  (value: number): number;
  invert: (px: number) => number;
  domain: [number, number];
  range: [number, number];
}

export function linearScale(domain: [number, number], range: [number, number]): Scale {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const span = d1 - d0;
  const f = (v: number) => r0 + ((v - d0) / span) * (r1 - r0);
  f.invert = (px: number) => d0 + ((px - r0) / (r1 - r0)) * span;
  f.domain = domain;
  f.range = range;
  return f as Scale;
}

export function logScale(domain: [number, number], range: [number, number]): Scale {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const l0 = Math.log10(d0);
  const l1 = Math.log10(d1);
  const lspan = l1 - l0;
  const f = (v: number) => r0 + ((Math.log10(v) - l0) / lspan) * (r1 - r0);
  f.invert = (px: number) => 10 ** (l0 + ((px - r0) / (r1 - r0)) * lspan);
  f.domain = domain;
  f.range = range;
  return f as Scale;
}

// Pretty log-scale ticks at powers of 2 (memory ctx + depth are token counts;
// 2^n ticks are the natural labels — 1K, 4K, 16K, 64K, 256K, …).
export function powerOfTwoTicks(min: number, max: number): number[] {
  const out: number[] = [];
  let v = 1;
  while (v < min) v *= 2;
  while (v <= max) {
    out.push(v);
    v *= 2;
  }
  return out;
}

// Step between ~`count` evenly-spaced rounded ticks (1, 2 or 5 × 10^k).
export function niceLinearStep(min: number, max: number, count = 5): number {
  const span = max - min;
  if (!(span > 0)) return 0;
  const rough = span / count;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  if (norm < 1.5) return mag;
  if (norm < 3.5) return 2 * mag;
  if (norm < 7.5) return 5 * mag;
  return 10 * mag;
}

// Pretty linear-scale ticks: ~5 evenly-spaced rounded values. Ticks are
// computed by index (not by accumulating `v += step`) so 0.1-steps don't
// drift to 0.30000000000000004.
export function niceLinearTicks(min: number, max: number, count = 5): number[] {
  const step = niceLinearStep(min, max, count);
  if (step === 0) return [min];
  const out: number[] = [];
  const first = Math.ceil(min / step);
  for (let i = first; i * step <= max + step * 0.0001; i++)
    out.push(Number((i * step).toPrecision(12)));
  return out;
}

// Fewest decimals that keep adjacent ticks distinct: step 1 → 0, 0.5/0.2/0.1 →
// 1, 0.05 → 2, ….
export function decimalsForStep(step: number): number {
  if (!(step > 0)) return 0;
  return Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
}

// Y-axis tick formatter. Decimals follow the tick step (so a 0–1 tok/s axis
// reads 0.0, 0.2, … rather than 0, 0, 0, 1, 1), and large values switch to a
// compact unit (TB, k tok/s) so labels stay short enough for the left margin.
// The zero tick is a bare "0" — "0k tok/s" / "0.0 TB" read as noise.
export type YUnit = 'GB' | 'tok/s';
export function yTickFormatter(ticks: readonly number[], unit: YUnit): (v: number) => string {
  const step = ticks.length > 1 ? ticks[1] - ticks[0] : Math.abs(ticks[0] ?? 0) || 1;
  const maxTick = Math.max(0, ...ticks.map(Math.abs));
  const compact = maxTick >= 1000;
  const scale = compact ? 1000 : 1;
  const suffix = unit === 'GB' ? (compact ? ' TB' : ' GB') : compact ? 'k tok/s' : ' tok/s';
  const decimals = decimalsForStep(step / scale);
  return (v) => (v === 0 ? '0' : `${(v / scale).toFixed(decimals)}${suffix}`);
}

// Left margin wide enough for the longest y tick label (10px font ≈ 6px per
// character, plus the 6px tick gap and a little breathing room).
export const MIN_LEFT_MARGIN = 44;
export function yAxisMarginLeft(labels: readonly string[]): number {
  const longest = Math.max(0, ...labels.map((l) => l.length));
  return Math.max(MIN_LEFT_MARGIN, Math.ceil(longest * 6 + 12));
}

// Upper bound of a [0, max] y-domain: the largest finite positive candidate
// plus headroom. Falls back to 1 when nothing is positive (empty or all-zero
// data) so the scale never collapses to a zero span.
export function yDomainMax(candidates: readonly number[], headroom = 1.15): number {
  const usable = candidates.filter((v) => Number.isFinite(v) && v > 0);
  return usable.length > 0 ? Math.max(...usable) * headroom : 1;
}

export function fmtCtx(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(0)}M`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)}K`;
  return String(n);
}

// Drop x ticks that would sit closer than `minSpacingPx` to the previous kept
// tick (narrow charts: 1K…1M is 11 power-of-two ticks, too many for ~300px).
// Keeps the first tick and every n-th after it, so spacing stays even.
export function thinTicks(
  ticks: readonly number[],
  scale: (v: number) => number,
  minSpacingPx: number,
): number[] {
  if (ticks.length < 2) return [...ticks];
  const gap = Math.abs(scale(ticks[1]) - scale(ticks[0]));
  const every = gap > 0 ? Math.max(1, Math.ceil(minSpacingPx / gap)) : 1;
  return ticks.filter((_, i) => i % every === 0);
}

// Chart box in real pixels for a measured container width. Text is drawn at
// its nominal size (no viewBox scaling), so a phone gets a shorter, narrower
// plot rather than shrunken labels.
export const DEFAULT_CHART_WIDTH = 720;
export function chartSize(containerWidth: number): { width: number; height: number } {
  const width = Math.max(240, Math.round(containerWidth));
  const height = Math.round(Math.min(320, Math.max(220, width * 0.6)));
  return { width, height };
}

// Six-color palette tuned to read in both light + dark themes. Lifted from
// Tailwind's 500-tier (vibrant enough on light bg) — paired with stroke-2 in
// the chart components so they don't get washed out. No red: red is reserved
// for the OOM × marker (#dc2626), so a series must never look like an error.
export const SERIES_COLORS = [
  '#0ea5e9', // sky-500
  '#10b981', // emerald-500
  '#f59e0b', // amber-500
  '#a855f7', // purple-500
  '#ec4899', // pink-500
  '#14b8a6', // teal-500
];

// One distinct colour per series: the reducer and series manager refuse to add
// more than MAX_SERIES (src/lib/config.ts), and the palette has exactly that
// many entries (asserted in chartScales.test.ts), so colours never repeat.
export { MAX_SERIES };

export function seriesColor(index: number): string {
  return SERIES_COLORS[index % SERIES_COLORS.length];
}

// A series' palette slot: the one fixed when it was added (so removing another
// series doesn't recolour it), falling back to its list position.
export function seriesSlot(s: Pick<Series, 'colorSlot'>, index: number): number {
  return s.colorSlot ?? index;
}
export function seriesColorOf(s: Pick<Series, 'colorSlot'>, index: number): string {
  return seriesColor(seriesSlot(s, index));
}

// Model dropdown order: natural sort so "Qwen3 8B" precedes "Qwen3 14B" and
// "Llama 3.1" precedes "Llama 3.10".
export function sortByDisplayName<T extends { displayName: string }>(list: readonly T[]): T[] {
  return [...list].sort((a, b) =>
    a.displayName.localeCompare(b.displayName, undefined, { numeric: true }),
  );
}

// Polyline `points` attribute string from an array of (x, y) pairs.
export function pointsToPath(points: Array<[number, number]>): string {
  return points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
}

// Filled area between two paths (upper and lower). Used for the prediction band.
export function bandPath(upper: Array<[number, number]>, lower: Array<[number, number]>): string {
  const top = upper.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' L ');
  const bot = [...lower]
    .reverse()
    .map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' L ');
  return `M ${top} L ${bot} Z`;
}

// Convert nvidia-smi-reported MiB (binary) to the calculator's decimal-GB
// units used by `estimateMemory().rangeGB` (device VRAM, sold in GiB, goes
// through `vramGB()`). Putting measured peaks and predicted curves on the same
// y-axis (decimal GB) matches the rest of the UI, which displays GB everywhere
// else.
export const BYTES_PER_MIB = 1024 ** 2;
export const BYTES_PER_GB_DECIMAL = 1e9;
export function mibToGB(mib: number): number {
  return (mib * BYTES_PER_MIB) / BYTES_PER_GB_DECIMAL;
}

// Group a sample list (already filtered to one (model, gpu, weight, kv)
// series) into one entry per ctx. peak_vram_mib is shared across rows of
// the same config in the bench output, so plotting one marker per row would
// stack identical points on top of each other. OOM rows get a distinct
// hasOom flag (the chart renders ×) and DON'T contribute their
// peak_vram_mib to the group's peak — that value is the partial allocation
// captured just before the crash, not a real measurement. This mirrors the
// grouping logic in src/lib/measurements.test.ts:96-129.
//
// peak_vram_mib is only a full-context measurement when the run actually
// filled the cache: bench.sh's deepest probe is depth = ctx − 128. A group
// whose deepest successful sample is shallower (e.g. fp16 KV at 32K stopped at
// depth 16K) is `fullCache: false` — the chart draws it hollow and must not
// present it as "fits at ctx". oomDepth is the SMALLEST failing depth.
export const FULL_CACHE_SLACK = 128;
export interface MemoryGroup {
  ctx: number;
  peakMib: number;
  hasOom: boolean;
  oomDepth?: number;
  // Deepest non-OOM sample (-1 when every row OOMed).
  maxOkDepth: number;
  fullCache: boolean;
}
export function groupMemorySamplesByCtx(
  samples: ReadonlyArray<{
    ctx: number;
    depth: number;
    peak_vram_mib: number;
    status?: 'oom';
  }>,
): MemoryGroup[] {
  const groups = new Map<number, MemoryGroup>();
  for (const s of samples) {
    const g = groups.get(s.ctx) ?? {
      ctx: s.ctx,
      peakMib: 0,
      hasOom: false,
      maxOkDepth: -1,
      fullCache: false,
    };
    if (s.status === 'oom') {
      g.hasOom = true;
      g.oomDepth = g.oomDepth === undefined ? s.depth : Math.min(g.oomDepth, s.depth);
    } else {
      g.peakMib = Math.max(g.peakMib, s.peak_vram_mib);
      g.maxOkDepth = Math.max(g.maxOkDepth, s.depth);
    }
    g.fullCache = g.maxOkDepth >= g.ctx - FULL_CACHE_SLACK;
    groups.set(s.ctx, g);
  }
  return Array.from(groups.values()).sort((a, b) => a.ctx - b.ctx);
}

// Resolve a `(modelId, gpuId, weightQuantId, kvQuantId)` series tuple to the
// typed objects the math + chart layers need. Returns null when any id
// doesn't resolve — callers filter those out (the URL deserializer already
// drops unknown ids, but defense-in-depth here costs nothing).
export interface ResolvedSeries {
  series: Series;
  model: Model;
  device: Device;
  weightQuant: QuantLevel;
  kvQuant: KvCacheQuant;
}
export function resolveSeries(s: Series): ResolvedSeries | null {
  const model = models.find((m) => m.id === s.modelId);
  const device = DEVICES.find((d) => d.id === s.gpuId);
  const weightQuant = QUANT_LEVELS.find((q) => q.id === s.weightQuantId);
  const kvQuant = KV_CACHE_QUANT_LEVELS.find((q) => q.id === s.kvQuantId);
  if (!model || !device || !weightQuant || !kvQuant) return null;
  return { series: s, model, device, weightQuant, kvQuant };
}

// Measured samples for exactly this series (weight AND kv quant). findSamples
// only filters by weight quant; every chart wants the kv filter too.
export function seriesSamples(s: Series): Sample[] {
  return findSamples({
    modelId: s.modelId,
    gpuId: s.gpuId,
    weightQuantId: s.weightQuantId,
  }).filter((x) => x.kv_quant_id === s.kvQuantId);
}

// Memory chart y-domain max (decimal GB): each series' predicted high, its
// GPU's VRAM ceiling, and its own measured (non-OOM) peaks. OOM rows' peaks
// are partial allocations before the crash, so they don't count.
export function memoryYDomainMax(
  entries: ReadonlyArray<{ resolved: ResolvedSeries; predictedHighGB: number }>,
): number {
  const candidates: number[] = [];
  for (const { resolved, predictedHighGB } of entries) {
    candidates.push(predictedHighGB);
    const ceiling = vramGB(resolved.device);
    if (ceiling !== undefined) candidates.push(ceiling);
    for (const s of seriesSamples(resolved.series)) {
      if (s.status !== 'oom') candidates.push(mibToGB(s.peak_vram_mib));
    }
  }
  return yDomainMax(candidates);
}

// The decode chart's solid line: the band midpoint, i.e. the same
// (lowTps + highTps) / 2 the calculator row uses for its speed tier — not the
// 1.0× theoretical ceiling, which sits above its own 0.50–0.92× band.
export function decodeLineTps(sp: { lowTps: number; highTps: number }): number {
  return (sp.lowTps + sp.highTps) / 2;
}

// Small deterministic x-offsets (px) for markers that land on (or within a
// marker's width of) the same pixel, so they sit side by side instead of
// hiding each other. Bench probes at ctx − 128 sit within a pixel of the next
// ctx's power-of-two probes (32640 vs 32768 on a 720px log axis is ~1.5px
// apart), so grouping by exact x would miss them; this works in pixel space.
//
// Markers are sorted by pixel x (ties by `order`, compared element-wise when
// it is a tuple, then input order) and chained into clusters: a marker joins
// when it lands within MARKER_CLUSTER_PX (or the pair's step, if wider) of its
// left neighbour's spread position. Within a cluster each marker is pushed
// right until it is at least the pair's step from its left neighbour (a pair's
// step is the mean of the two markers' steps), then the whole cluster is
// shifted so its mean stays at the mean true x. Markers already a step or more
// apart keep their spacing, and n coincident markers get centred offsets
// (k − (n − 1) / 2) · step.
//
// Options:
// - `py` (pixel y): only markers that are also within that distance in y are
//   spread against each other, so markers on distinct curves at the same x
//   keep their true x. Groups are chained (A near B near C spread together).
// - `bounds` (plot x-range) and `radius`: a nudged cluster (two or more
//   markers) is shifted inward so its outermost markers stay at least their
//   radius inside the plot — centring a cluster on the plot's left edge would
//   otherwise push half of it into the axis margin. A lone marker keeps its
//   true x.
// Markers with a non-finite pixel x are returned with dx 0 and take no part
// in clustering.
export const DECODE_JITTER_PX = 4;
// OOM × is 8px wide (DataPoint, r = 4); two ×s 4px apart smear into one.
export const OOM_JITTER_PX = 8;
// A filled circle's diameter (DataPoint, r = 3).
export const MARKER_CLUSTER_PX = 6;
// A hollow ring's radius (DataPoint 'partial'); a filled circle is 3.
export const MARKER_RADIUS_PX = 3.5;
export interface SpreadOptions<T> {
  py?: (item: T) => number;
  bounds?: { min: number; max: number };
  radius?: number | ((item: T) => number);
}
type SpreadOrder = number | readonly number[];
function compareOrder(a: SpreadOrder, b: SpreadOrder): number {
  const as = typeof a === 'number' ? [a] : a;
  const bs = typeof b === 'number' ? [b] : b;
  for (let k = 0; k < Math.max(as.length, bs.length); k++) {
    const d = (as[k] ?? 0) - (bs[k] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}
export function spreadByPx<T>(
  items: readonly T[],
  px: (item: T) => number,
  order: (item: T) => SpreadOrder,
  stepPx: number | ((item: T) => number) = DECODE_JITTER_PX,
  opts: SpreadOptions<T> = {},
): Array<{ sample: T; dx: number }> {
  const step = typeof stepPx === 'number' ? () => stepPx : stepPx;
  const rOpt = opts.radius ?? MARKER_CLUSTER_PX / 2;
  const radius = typeof rOpt === 'number' ? () => rOpt : rOpt;
  const { bounds, py } = opts;
  const all = items.map((item, i) => ({
    item,
    i,
    x: px(item),
    y: py ? py(item) : 0,
    o: order(item),
    s: step(item),
    r: radius(item),
  }));
  type Point = (typeof all)[number];
  const sorted = all
    .filter((p) => Number.isFinite(p.x))
    .sort((a, b) => a.x - b.x || compareOrder(a.o, b.o) || a.i - b.i);
  const gap = (a: Point, b: Point) => (a.s + b.s) / 2;
  const reach = (a: Point, b: Point) => Math.max(MARKER_CLUSTER_PX, gap(a, b));
  // Keep a nudged cluster's outermost markers ≥ their radius inside bounds;
  // one too wide for the plot is centred in it.
  const fit = (pts: Point[], pos: number[]): number[] => {
    if (!bounds || pts.length < 2) return pos;
    const lo = bounds.min + pts[0].r - pos[0];
    const hi = bounds.max - pts[pts.length - 1].r - pos[pos.length - 1];
    // lo > hi: no shift fits both edges (cluster wider than the plot) → centre it.
    const shift = lo > hi ? (lo + hi) / 2 : lo > 0 ? lo : hi < 0 ? hi : 0;
    return pos.map((x) => x + shift);
  };
  // Sweep each marker right to at least a step from its left neighbour, then
  // shift the run so its mean stays at the mean true x.
  const layout = (pts: Point[]): number[] => {
    const pos: number[] = [];
    pts.forEach((p, j) => pos.push(j === 0 ? p.x : Math.max(p.x, pos[j - 1] + gap(pts[j - 1], p))));
    const shift = pts.reduce((acc, p, j) => acc + p.x - pos[j], 0) / pts.length;
    return fit(
      pts,
      pos.map((x) => x + shift),
    );
  };
  // Spread one x-sorted run. Centring (or a bounds shift) can pull a cluster
  // into its neighbour, so clusters merge until every neighbouring pair sits at
  // least MARKER_CLUSTER_PX (or the pair's step) apart.
  const spreadRun = (run: Point[], out: number[]) => {
    const clusters: Array<{ pts: Point[]; pos: number[] }> = [];
    for (const p of run) {
      let cur = { pts: [p], pos: [p.x] };
      for (let top = clusters.at(-1); top; top = clusters.at(-1)) {
        const last = top.pts.length - 1;
        if (cur.pos[0] - top.pos[last] >= reach(top.pts[last], cur.pts[0])) break;
        clusters.pop();
        const pts = [...top.pts, ...cur.pts];
        cur = { pts, pos: layout(pts) };
      }
      clusters.push(cur);
    }
    for (const { pts, pos } of clusters) pts.forEach((p, j) => (out[p.i] = pos[j]));
  };

  const pos: number[] = [];
  if (!py) {
    spreadRun(sorted, pos);
  } else {
    // Group markers that overlap in y as well as (spread) x, spread each group
    // on its own, and repeat until no two groups' markers collide.
    const parent = new Map<Point, Point>(sorted.map((p) => [p, p]));
    const find = (p: Point): Point => {
      while (parent.get(p) !== p) p = parent.get(p)!;
      return p;
    };
    for (;;) {
      const groups = new Map<Point, Point[]>();
      for (const p of sorted) {
        const root = find(p);
        groups.set(root, [...(groups.get(root) ?? []), p]);
      }
      for (const run of groups.values()) spreadRun(run, pos);
      let merged = false;
      for (let a = 0; a < sorted.length; a++) {
        for (let b = a + 1; b < sorted.length; b++) {
          const p = sorted[a];
          const q = sorted[b];
          const rp = find(p);
          const rq = find(q);
          if (rp === rq) continue;
          const d = reach(p, q);
          // NaN y never compares as close, so it never groups.
          if (Math.abs(p.y - q.y) < d && Math.abs(pos[p.i] - pos[q.i]) < d) {
            parent.set(rq, rp);
            merged = true;
          }
        }
      }
      if (!merged) break;
    }
  }
  return [
    ...sorted.map((p) => ({ sample: p.item, dx: pos[p.i] - p.x })),
    ...all.filter((p) => !Number.isFinite(p.x)).map((p) => ({ sample: p.item, dx: 0 })),
  ];
}

// Measured decode points: samples at the same (or a pixel-adjacent) depth from
// different series or ctx runs (e.g. depth 512 at ctx 8K / 32K / 64K, 32640 at
// ctx 32K next to 32768 at ctx 64K, or a q8_0-KV and a q4_0-KV series on the
// same model and GPU) are spread by (seriesIndex, ctx) — the memory chart's
// series-index order, then ctx within a series. `px` maps depth to pixels;
// with `py` (pixel y) only markers that also overlap in y are spread, and
// `bounds` (the plot's x-range) keeps a spread cluster inside the plot.
export function decodeScatter<T extends { depth: number; ctx: number; seriesIndex?: number }>(
  samples: readonly T[],
  px: (depth: number) => number,
  opts: Pick<SpreadOptions<T>, 'py' | 'bounds'> = {},
): Array<{ sample: T; dx: number }> {
  return spreadByPx(
    samples,
    (s) => px(s.depth),
    (s) => [s.seriesIndex ?? 0, s.ctx],
    DECODE_JITTER_PX,
    { ...opts, radius: MARKER_CLUSTER_PX / 2 },
  );
}

// Measured memory markers: one group per (series, ctx), so markers at the same
// ctx come from different series (e.g. Qwen3 8B fp16 at 8K on RTX 4070 vs 5070
// Ti, 6.55 vs 6.57 GB) and would otherwise cover each other. Spread them by
// series index; OOM ×s get the wider OOM_JITTER_PX step. `px` maps ctx to
// pixels; `py` and `bounds` work as in decodeScatter.
export function memoryScatter<T extends { ctx: number; seriesIndex: number; hasOom?: boolean }>(
  markers: readonly T[],
  px: (ctx: number) => number,
  opts: Pick<SpreadOptions<T>, 'py' | 'bounds'> = {},
): Array<{ sample: T; dx: number }> {
  return spreadByPx(
    markers,
    (m) => px(m.ctx),
    (m) => m.seriesIndex,
    (m) => (m.hasOom ? OOM_JITTER_PX : DECODE_JITTER_PX),
    { ...opts, radius: (m) => (m.hasOom ? OOM_JITTER_PX / 2 : MARKER_RADIUS_PX) },
  );
}

// Where to draw an OOM ×: at the device's VRAM ceiling when it has one; a
// unified-memory or system-RAM device (vramGB() undefined) has no ceiling line,
// so the × sits on the series' predicted memory at that ctx instead.
export function oomMarkerGB(
  device: Pick<Device, 'memoryGB'>,
  predictedGB: number,
): { gb: number; atCeiling: boolean } {
  const ceiling = vramGB(device);
  return ceiling !== undefined
    ? { gb: ceiling, atCeiling: true }
    : { gb: predictedGB, atCeiling: false };
}

// Decode chart y-domain max (tok/s): each series' predicted high and its own
// measured tg_tok_s.
export function decodeYDomainMax(
  entries: ReadonlyArray<{ resolved: ResolvedSeries; predictedHighTps: number }>,
): number {
  const candidates: number[] = [];
  for (const { resolved, predictedHighTps } of entries) {
    candidates.push(predictedHighTps);
    for (const s of seriesSamples(resolved.series)) {
      if (typeof s.tg_tok_s === 'number') candidates.push(s.tg_tok_s);
    }
  }
  return yDomainMax(candidates);
}

// One dashed VRAM line per distinct VRAM size. GPUs with the same VRAM share a
// line and a single label ("RTX 4070 / RTX 3060 12GB · 12 GiB") instead of
// drawing overlapping labels at the same y. `gb` is the plotted value (decimal
// GB, via vramGB); the label shows GiB as the card is sold. colorIndex is the
// colour slot of the first series on that VRAM size (`slots[i]`, defaulting to
// the device's position).
export interface VramLine {
  gib: number;
  gb: number;
  label: string;
  names: string[];
  colorIndex: number;
}
export function vramLines(
  devices: ReadonlyArray<Pick<Device, 'id' | 'name' | 'memoryGB'>>,
  slots?: readonly number[],
): VramLine[] {
  const byGib = new Map<
    number,
    { gb: number; names: string[]; ids: Set<string>; colorIndex: number }
  >();
  devices.forEach((d, i) => {
    const gb = vramGB(d);
    if (d.memoryGB === undefined || gb === undefined) return;
    let entry = byGib.get(d.memoryGB);
    if (!entry) {
      entry = { gb, names: [], ids: new Set(), colorIndex: slots?.[i] ?? i };
      byGib.set(d.memoryGB, entry);
    }
    if (!entry.ids.has(d.id)) {
      entry.ids.add(d.id);
      entry.names.push(d.name);
    }
  });
  return Array.from(byGib, ([gib, e]) => ({
    gib,
    gb: e.gb,
    label: `${e.names.join(' / ')} · ${gib} GiB`,
    names: e.names,
    colorIndex: e.colorIndex,
  }));
}

// Approximate advance width of one character of the 10px chart font.
export const CHAR_PX = 6;

// Fit a VRAM label into `maxPx`: the full label when it fits, else
// "3 GPUs · 12 GiB", else the (single) name cut with an ellipsis, else just
// "12 GiB". The caller puts the full label in a <title>.
export function fitVramLabel(
  line: Pick<VramLine, 'gib' | 'label' | 'names'>,
  maxPx: number,
): string {
  const maxChars = Math.floor(maxPx / CHAR_PX);
  if (line.label.length <= maxChars) return line.label;
  const suffix = `${line.gib} GiB`;
  if (line.names.length > 1) {
    const count = `${line.names.length} GPUs · ${suffix}`;
    if (count.length <= maxChars) return count;
  } else if (line.names.length === 1) {
    const room = maxChars - ` · ${suffix}`.length - 1; // 1 for the ellipsis
    if (room >= 4) return `${line.names[0].slice(0, room).trimEnd()}… · ${suffix}`;
  }
  return suffix;
}

// Vertical placement of VRAM labels. Each label wants to sit just above its
// line (lineY − 4); labels closer than `minGap` px are pushed apart — upward
// first (bottom-up pass), then back down if that would leave the plot's top
// (top-down pass). Returns label baselines in the input order.
export function layoutVramLabelYs(
  lineYs: readonly number[],
  opts: { plotTop: number; minGap?: number; fontPx?: number },
): number[] {
  const minGap = opts.minGap ?? 12;
  const top = opts.plotTop + (opts.fontPx ?? 10);
  const order = lineYs.map((y, i) => ({ y, i })).sort((a, b) => b.y - a.y);
  const out = new Array<number>(lineYs.length);
  let prev = Infinity;
  for (const { y, i } of order) {
    const want = Math.min(y - 4, prev - minGap);
    out[i] = want;
    prev = want;
  }
  prev = -Infinity;
  for (const { i } of [...order].reverse()) {
    out[i] = Math.max(out[i], top, prev + minGap);
    prev = out[i];
  }
  return out;
}

// Shared with src/lib/measurements.test.ts; defined in src/lib/config.ts.
export { COMPUTE_DOMINATED_DEPTH };

// The compute-bound caveat only applies to quantized KV — FP16 KV reads need
// no dequant, so shading an all-FP16 chart would be misleading — and only to a
// series whose model can reach the region (maxContext > COMPUTE_DOMINATED_DEPTH):
// a q4_0-KV Gemma 2 9B (8K max) next to an FP16 Qwen3 8B never gets there.
export function showsComputeBoundShade(
  resolved: ReadonlyArray<{
    kvQuant: Pick<KvCacheQuant, 'id'>;
    model: { arch: Pick<Model['arch'], 'maxContext'> };
  }>,
): boolean {
  return resolved.some(
    (r) => r.kvQuant.id !== 'fp16' && r.model.arch.maxContext > COMPUTE_DOMINATED_DEPTH,
  );
}

// Label for the compute-bound region, left-anchored inside it: the full text
// when it fits the shaded width, else the short form, else nothing (so it never
// spills into the unshaded plot to the left).
export const COMPUTE_LABEL = 'compute-bound (KV dequant)';
export const COMPUTE_LABEL_SHORT = 'compute-bound';
export const COMPUTE_LABEL_PAD_PX = 12;
export function computeBoundLabel(regionPx: number): string | null {
  for (const label of [COMPUTE_LABEL, COMPUTE_LABEL_SHORT]) {
    if (label.length * CHAR_PX + COMPUTE_LABEL_PAD_PX <= regionPx) return label;
  }
  return null;
}

// A series' measured rows split into OK and OOM, as "12 measured samples,
// 5 OOM" ('' when it has none). Shared by the charts' aria-label and the
// series chips / add-form status, so they never disagree on the count.
export function measuredSummary(s: Series): string {
  const samples = seriesSamples(s);
  const oom = samples.filter((x) => x.status === 'oom').length;
  const ok = samples.length - oom;
  return [ok > 0 ? `${ok} measured sample${ok === 1 ? '' : 's'}` : '', oom > 0 ? `${oom} OOM` : '']
    .filter(Boolean)
    .join(', ');
}

// Plain-text summary of the plotted series for the SVG's aria-label, so the
// chart isn't only described by per-point hover tooltips.
export function describeSeries(resolved: readonly ResolvedSeries[]): string {
  if (resolved.length === 0) return 'no series';
  const parts = resolved.map((r) => {
    const measured = measuredSummary(r.series);
    return `${r.model.displayName} on ${r.device.name}, ${r.weightQuant.name} weights, ${r.kvQuant.name} KV (${measured || 'prediction only'})`;
  });
  return `${resolved.length} series: ${parts.join('; ')}`;
}

// Starting point for the add-series form. Keeps the given tuple when it has
// measurements (all four ids match a sample); otherwise switches to a bundled fixture
// whose ids still resolve, so the first add shows measured points. Fixtures on
// the requested GPU are preferred (the calculator's device is the user's real
// choice; the incoming model is just the list's first entry), then fixtures of
// the requested model, then any. Weight/KV quant stay as given when that pair
// measured them; otherwise the same weight quant, then the same KV quant, is
// preferred over the fixture's first row. Tuples in `exclude` (already on the charts) are skipped, so
// the form never opens on a combination it would refuse to add.
export function pickDefaultSeries(def: Series, exclude: readonly Series[] = []): Series {
  const taken = new Set(exclude.map(seriesKey));
  const base: Series = {
    modelId: def.modelId,
    gpuId: def.gpuId,
    weightQuantId: def.weightQuantId,
    kvQuantId: def.kvQuantId,
  };
  if (samplesCount(base) > 0 && !taken.has(seriesKey(base))) return base;
  // The requested pair itself (other quants, when its tuple is taken), then the
  // requested GPU, then the requested model, then anything.
  const rank = (fx: (typeof fixtures)[number]) =>
    (fx.gpu_id === def.gpuId ? 0 : 2) + (fx.model_id === def.modelId ? 0 : 1);
  const ordered = fixtures
    .map((fx, i) => ({ fx, i }))
    .sort((a, b) => rank(a.fx) - rank(b.fx) || a.i - b.i)
    .map(({ fx }) => fx);
  for (const fx of ordered) {
    if (!models.some((m) => m.id === fx.model_id)) continue;
    if (!DEVICES.some((d) => d.id === fx.gpu_id)) continue;
    const usable = fx.samples.filter(
      (x) =>
        QUANT_LEVELS.some((q) => q.id === x.weight_quant_id) &&
        KV_CACHE_QUANT_LEVELS.some((q) => q.id === x.kv_quant_id) &&
        !taken.has(
          seriesKey({
            ...base,
            modelId: fx.model_id,
            gpuId: fx.gpu_id,
            weightQuantId: x.weight_quant_id,
            kvQuantId: x.kv_quant_id,
          }),
        ),
    );
    const pick =
      usable.find(
        (x) => x.weight_quant_id === def.weightQuantId && x.kv_quant_id === def.kvQuantId,
      ) ??
      usable.find((x) => x.weight_quant_id === def.weightQuantId) ??
      usable.find((x) => x.kv_quant_id === def.kvQuantId) ??
      usable[0];
    if (!pick) continue;
    return {
      modelId: fx.model_id,
      gpuId: fx.gpu_id,
      weightQuantId: pick.weight_quant_id,
      kvQuantId: pick.kv_quant_id,
    };
  }
  return base;
}

// Why the draft can't be added, or null when it can.
export function addSeriesBlocker(series: readonly Series[], draft: Series): string | null {
  if (series.length >= MAX_SERIES) {
    return `Up to ${MAX_SERIES} series (one per colour) — remove one to add another.`;
  }
  const key = seriesKey(draft);
  if (series.some((s) => seriesKey(s) === key)) return 'This combination is already on the charts.';
  return null;
}
