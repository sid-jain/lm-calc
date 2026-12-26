import { describe, expect, test } from 'vitest';
import { findSamples, samplesCount } from '../../data/measurements';
import { INITIAL_STATE, reducer, seriesKey } from '../../lib/appState';
import type { Series } from '../../lib/appState';
import { MAX_SERIES as CONFIG_MAX_SERIES } from '../../lib/config';
import { DEVICES, vramGB } from '../../lib/devices';
import { KV_CACHE_QUANT_LEVELS } from '../../lib/kvCacheQuants';
import { decodeTokensPerSecond } from '../../lib/memory';
import {
  CHAR_PX,
  COMPUTE_LABEL,
  COMPUTE_LABEL_SHORT,
  DECODE_JITTER_PX,
  MARKER_CLUSTER_PX,
  MAX_SERIES,
  MIN_LEFT_MARGIN,
  SERIES_COLORS,
  addSeriesBlocker,
  chartSize,
  computeBoundLabel,
  decodeLineTps,
  decodeScatter,
  describeSeries,
  fitVramLabel,
  groupMemorySamplesByCtx,
  layoutVramLabelYs,
  logScale,
  measuredSummary,
  memoryScatter,
  memoryYDomainMax,
  mibToGB,
  niceLinearTicks,
  OOM_JITTER_PX,
  oomMarkerGB,
  pickDefaultSeries,
  resolveSeries,
  seriesColor,
  seriesColorOf,
  seriesSamples,
  showsComputeBoundShade,
  sortByDisplayName,
  spreadByPx,
  thinTicks,
  vramLines,
  yAxisMarginLeft,
  yDomainMax,
  yTickFormatter,
} from './chartScales';
import type { ResolvedSeries } from './chartScales';

const identity = (x: number) => x;

describe('mibToGB', () => {
  test('converts MiB (binary) to decimal GB', () => {
    // 1 GiB = 1024 MiB = 2^30 bytes ≈ 1.0737 decimal GB
    expect(mibToGB(1024)).toBeCloseTo(1.0737, 4);
    // 18450 MiB (a peak from the qwen3-6-27b 3090-Ti fixture) ≈ 19.346 GB
    expect(mibToGB(18450)).toBeCloseTo(19.346, 3);
  });
});

describe('groupMemorySamplesByCtx', () => {
  test('collapses one row per (ctx) and ignores depth duplication', () => {
    // bench.sh emits one CSV row per (ctx, depth) but peak_vram_mib is
    // sampled once per config — so multiple depths at the same ctx all
    // carry the same peak. Plot one marker per ctx, not per row.
    const groups = groupMemorySamplesByCtx([
      { ctx: 8192, depth: 512, peak_vram_mib: 6244 },
      { ctx: 8192, depth: 4096, peak_vram_mib: 6244 },
      { ctx: 8192, depth: 8064, peak_vram_mib: 6244 },
      { ctx: 32768, depth: 512, peak_vram_mib: 9692 },
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ ctx: 8192, peakMib: 6244, hasOom: false });
    expect(groups[1]).toMatchObject({ ctx: 32768, peakMib: 9692, hasOom: false });
  });

  test('OOM rows mark the group but do NOT contribute their peak', () => {
    // Real failure mode from bench.sh: the synthetic max-depth probe OOMs,
    // and peak_vram_mib reflects the partial allocation before the crash —
    // it's NOT a real "this fits at X" measurement. The chart wants the OK
    // peak from the same config (which was a clean run at lower depth) and
    // an explicit OOM marker; not the partial peak.
    const groups = groupMemorySamplesByCtx([
      { ctx: 65536, depth: 512, peak_vram_mib: 8000 },
      { ctx: 65536, depth: 65408, peak_vram_mib: 10200, status: 'oom' },
    ]);
    expect(groups).toHaveLength(1);
    // peakMib reflects only the OK row (8000), NOT the OOM row's 10200.
    expect(groups[0]).toMatchObject({
      ctx: 65536,
      peakMib: 8000,
      hasOom: true,
      oomDepth: 65408,
    });
  });

  test('an all-OOM group has hasOom=true and peakMib=0', () => {
    // No OK row to anchor a peak; the chart will plot the × at the GPU
    // ceiling, ignoring peakMib.
    const groups = groupMemorySamplesByCtx([
      { ctx: 131072, depth: 130944, peak_vram_mib: 5349, status: 'oom' },
    ]);
    expect(groups).toEqual([
      {
        ctx: 131072,
        peakMib: 0,
        hasOom: true,
        oomDepth: 130944,
        maxOkDepth: -1,
        fullCache: false,
      },
    ]);
  });

  test('oomDepth is the smallest failing depth, whatever the row order', () => {
    const groups = groupMemorySamplesByCtx([
      { ctx: 65536, depth: 512, peak_vram_mib: 8000 },
      { ctx: 65536, depth: 32768, peak_vram_mib: 9000, status: 'oom' },
      { ctx: 65536, depth: 65408, peak_vram_mib: 10200, status: 'oom' },
      { ctx: 65536, depth: 16384, peak_vram_mib: 8800, status: 'oom' },
    ]);
    expect(groups[0].oomDepth).toBe(16384);
  });

  test('fullCache only when the deepest OK sample reaches ctx − 128', () => {
    const groups = groupMemorySamplesByCtx([
      { ctx: 8192, depth: 512, peak_vram_mib: 1 },
      { ctx: 8192, depth: 8064, peak_vram_mib: 1 },
      { ctx: 32768, depth: 512, peak_vram_mib: 1 },
      { ctx: 32768, depth: 16384, peak_vram_mib: 1 },
      { ctx: 32768, depth: 32700, peak_vram_mib: 1, status: 'oom' },
    ]);
    expect(groups[0]).toMatchObject({ maxOkDepth: 8064, fullCache: true });
    expect(groups[1]).toMatchObject({ maxOkDepth: 16384, fullCache: false });
  });

  test('qwen3-14b on RTX 4070: partial-cache runs are not marked as fits', () => {
    // fp16 KV at 20K/32K/40K and q8_0 at 40K stopped well short of ctx − 128,
    // so their peaks are not full-context measurements.
    const groups = (kvQuantId: string) =>
      groupMemorySamplesByCtx(
        seriesSamples({
          modelId: 'qwen3-14b',
          gpuId: 'rtx-4070',
          weightQuantId: 'q4_k_m',
          kvQuantId,
        }),
      );
    const full = (kv: string) => Object.fromEntries(groups(kv).map((g) => [g.ctx, g.fullCache]));
    expect(full('fp16')).toEqual({ 8192: true, 20480: false, 32768: false, 40960: false });
    expect(full('q8_0')).toEqual({ 8192: true, 20480: true, 32768: true, 40960: false });
    expect(Object.values(full('q4_0')).every(Boolean)).toBe(true);
    expect(groups('fp16')[2].maxOkDepth).toBe(16384);
  });

  test('groups are sorted by ctx ascending', () => {
    const groups = groupMemorySamplesByCtx([
      { ctx: 65536, depth: 0, peak_vram_mib: 100 },
      { ctx: 8192, depth: 0, peak_vram_mib: 200 },
      { ctx: 32768, depth: 0, peak_vram_mib: 300 },
    ]);
    expect(groups.map((g) => g.ctx)).toEqual([8192, 32768, 65536]);
  });
});

describe('niceLinearTicks', () => {
  test('ticks are exact multiples of the step (no float drift)', () => {
    expect(niceLinearTicks(0, 1.15)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
  });
});

describe('yTickFormatter', () => {
  const labels = (max: number, unit: 'GB' | 'tok/s') => {
    const ticks = niceLinearTicks(0, max, 5);
    return ticks.map(yTickFormatter(ticks, unit));
  };

  test('small values keep enough decimals for distinct labels', () => {
    // Was "0|0|0|1|1 tok/s" with toFixed(0).
    const l = labels(1.15, 'tok/s');
    expect(l).toEqual(['0', '0.2 tok/s', '0.4 tok/s', '0.6 tok/s', '0.8 tok/s', '1.0 tok/s']);
    expect(new Set(l).size).toBe(l.length);
    expect(labels(0.23, 'GB')).toEqual(['0', '0.05 GB', '0.10 GB', '0.15 GB', '0.20 GB']);
  });

  test('integer steps use no decimals', () => {
    expect(labels(23, 'GB')).toEqual(['0', '5 GB', '10 GB', '15 GB', '20 GB']);
  });

  test('large values switch to compact units', () => {
    expect(labels(16000 * 1.15, 'GB')).toEqual(['0', '5 TB', '10 TB', '15 TB']);
    expect(labels(25000 * 1.15, 'tok/s')).toEqual([
      '0',
      '5k tok/s',
      '10k tok/s',
      '15k tok/s',
      '20k tok/s',
      '25k tok/s',
    ]);
    expect(labels(1500, 'tok/s')).toContain('1.2k tok/s');
  });

  test('zero tick is a bare "0", never "0k tok/s" or "0.0 TB"', () => {
    expect(labels(1500, 'tok/s')[0]).toBe('0');
    expect(labels(2300, 'GB')[0]).toBe('0');
    expect(labels(1.15, 'GB')[0]).toBe('0');
  });
});

describe('yAxisMarginLeft', () => {
  test('never narrower than the default, widens for long labels', () => {
    expect(yAxisMarginLeft(['0 GB', '20 GB'])).toBe(MIN_LEFT_MARGIN);
    const wide = yAxisMarginLeft(['0.00 tok/s', '15k tok/s', '250.0 tok/s']);
    // 11 chars × 6px + 12px padding
    expect(wide).toBe(78);
  });
});

describe('yDomainMax', () => {
  test('adds headroom to the largest positive candidate', () => {
    expect(yDomainMax([0.4, 0.8, 0.2])).toBeCloseTo(0.92);
  });
  test('no floor of 1 for small data, but a fallback for empty / all-zero data', () => {
    expect(yDomainMax([0.5])).toBeLessThan(1);
    expect(yDomainMax([])).toBe(1);
    expect(yDomainMax([0, 0, Number.NaN])).toBe(1);
  });
});

describe('VRAM lines', () => {
  const rtx4070 = DEVICES.find((d) => d.id === 'rtx-4070')!;
  const rtx3060 = DEVICES.find((d) => d.id === 'rtx-3060-12gb')!;
  const rtx3090ti = DEVICES.find((d) => d.id === 'rtx-3090-ti')!;

  test('plotted at vramGB (GiB → decimal GB), labelled in GiB', () => {
    const [line] = vramLines([rtx4070]);
    expect(line.gb).toBe(vramGB(rtx4070));
    expect(line.gb).toBeCloseTo(12.885, 3); // 12 GiB, not 12 GB
    expect(line.label).toBe('Nvidia RTX 4070 · 12 GiB');
  });

  test('same-size GPUs merge into one line + label; repeats of a GPU are not re-listed', () => {
    const lines = vramLines([rtx4070, rtx3090ti, rtx3060, rtx4070]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      gib: 12,
      label: 'Nvidia RTX 4070 / Nvidia RTX 3060 12GB · 12 GiB',
      colorIndex: 0,
    });
    expect(lines[1]).toMatchObject({ gib: rtx3090ti.memoryGB, colorIndex: 1 });
  });

  test('line colour follows the series colour slot', () => {
    const lines = vramLines([rtx4070, rtx3090ti], [3, 5]);
    expect(lines.map((l) => l.colorIndex)).toEqual([3, 5]);
  });

  test('long merged labels are shortened to fit the plot', () => {
    const line = {
      gib: 12,
      names: ['Nvidia RTX 4070', 'Nvidia RTX 3060 12GB', 'Nvidia RTX 5070'],
      label: 'Nvidia RTX 4070 / Nvidia RTX 3060 12GB / Nvidia RTX 5070 · 12 GiB',
    };
    expect(fitVramLabel(line, 1000)).toBe(line.label);
    expect(fitVramLabel(line, 200)).toBe('3 GPUs · 12 GiB');
    expect(fitVramLabel(line, 40)).toBe('12 GiB');
    const single = {
      gib: 80,
      names: ['Nvidia H100 SXM5 80GB HBM3'],
      label: 'Nvidia H100 SXM5 80GB HBM3 · 80 GiB',
    };
    const cut = fitVramLabel(single, 120);
    expect(cut).toMatch(/^Nvidia H.*… · 80 GiB$/);
    // Never wider than the space it was given, so it can't run past the plot's left edge.
    for (const px of [40, 80, 120, 200, 300]) {
      expect(fitVramLabel(line, px).length * CHAR_PX).toBeLessThanOrEqual(
        Math.max(px, 6 * CHAR_PX),
      );
      expect(fitVramLabel(single, px).length * CHAR_PX).toBeLessThanOrEqual(
        Math.max(px, 6 * CHAR_PX),
      );
    }
  });

  test('labels closer than 12px are pushed apart and stay inside the plot', () => {
    // 24 and 32 GiB lines on a TB-scale axis land ~2px apart.
    const ys = layoutVramLabelYs([250, 248, 100], { plotTop: 16 });
    const sorted = [...ys].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++)
      expect(sorted[i] - sorted[i - 1]).toBeGreaterThanOrEqual(12);
    expect(ys[2]).toBe(96); // isolated label keeps its spot just above its line
    // Lines crowded at the top get pushed down rather than out of the plot.
    const top = layoutVramLabelYs([30, 28, 27], { plotTop: 16 });
    expect(Math.min(...top)).toBeGreaterThanOrEqual(26);
    const st = [...top].sort((a, b) => a - b);
    expect(st[1] - st[0]).toBeGreaterThanOrEqual(12);
    expect(st[2] - st[1]).toBeGreaterThanOrEqual(12);
  });

  test('devices without fixed VRAM draw no line', () => {
    const unified = DEVICES.find((d) => d.memoryGB === undefined)!;
    expect(vramLines([unified])).toEqual([]);
  });
});

describe('memoryYDomainMax', () => {
  // mistral-7b-v0-3 on rtx-4070 was measured with fp16, q8_0 and q4_0 KV; the
  // q4_0 peaks are far below the fp16 ones.
  const base = {
    modelId: 'mistral-7b-v0-3',
    gpuId: 'rtx-4070',
    weightQuantId: 'q4_k_m',
  };
  const peakGB = (kv: string) =>
    Math.max(
      ...findSamples(base)
        .filter((s) => s.kv_quant_id === kv && s.status !== 'oom')
        .map((s) => mibToGB(s.peak_vram_mib)),
    );
  // Strip the VRAM ceiling so only measured peaks drive the domain.
  const noCeiling = (kvQuantId: string): ResolvedSeries => {
    const r = resolveSeries({ ...base, kvQuantId })!;
    return { ...r, device: { ...r.device, memoryGB: undefined } };
  };

  test('only counts measured peaks matching the series KV quant', () => {
    expect(peakGB('fp16')).toBeGreaterThan(peakGB('q4_0'));
    expect(memoryYDomainMax([{ resolved: noCeiling('q4_0'), predictedHighGB: 0 }])).toBeCloseTo(
      peakGB('q4_0') * 1.15,
    );
  });

  test('includes the VRAM ceiling in decimal GB', () => {
    const r = resolveSeries({ ...base, kvQuantId: 'q4_0' })!;
    expect(memoryYDomainMax([{ resolved: r, predictedHighGB: 0 }])).toBeCloseTo(
      vramGB(r.device)! * 1.15,
    );
  });
});

describe('decode line and scatter', () => {
  test('the solid line is the band midpoint, not the 1.0× theoretical ceiling', () => {
    const r = resolveSeries({
      modelId: 'qwen3-14b',
      gpuId: 'rtx-4070',
      weightQuantId: 'q4_k_m',
      kvQuantId: 'fp16',
    })!;
    const sp = decodeTokensPerSecond(
      r.model,
      r.weightQuant,
      4096,
      r.device.bandwidthGBps,
      r.kvQuant,
    );
    const line = decodeLineTps(sp);
    expect(line).toBeCloseTo((sp.lowTps + sp.highTps) / 2);
    expect(line).toBeGreaterThan(sp.lowTps);
    expect(line).toBeLessThan(sp.highTps);
    expect(line).toBeLessThan(sp.theoreticalTps);
  });

  test('samples at the same depth get centred, deterministic x-offsets by ctx', () => {
    const out = decodeScatter(
      [
        { depth: 512, ctx: 32768 },
        { depth: 512, ctx: 8192 },
        { depth: 4096, ctx: 8192 },
        { depth: 512, ctx: 65536 },
      ],
      identity,
    );
    const at512 = out.filter((p) => p.sample.depth === 512).map((p) => [p.sample.ctx, p.dx]);
    expect(at512).toEqual([
      [8192, -DECODE_JITTER_PX],
      [32768, 0],
      [65536, DECODE_JITTER_PX],
    ]);
    expect(out.find((p) => p.sample.depth === 4096)!.dx).toBe(0);
  });

  test('ctx − 128 probes a pixel from the next power of two are spread apart', () => {
    // Llama 3.1 8B on RTX 3060 12GB, Q4_K_M weights, Q8_0 KV: depth 32640 at
    // ctx 32K sits ~1.5px from depth 32768 at ctx 64K on a 720px chart.
    const samples = seriesSamples({
      modelId: 'llama-3-1-8b',
      gpuId: 'rtx-3060-12gb',
      weightQuantId: 'q4_k_m',
      kvQuantId: 'q8_0',
    }).filter((s) => s.tg_tok_s !== null);
    const xScale = logScale([512, 131072], [40, 720 - 16]);
    const out = decodeScatter(samples, xScale);
    expect(out).toHaveLength(samples.length);
    const at = (depth: number, ctx: number) => {
      const p = out.find((q) => q.sample.depth === depth && q.sample.ctx === ctx)!;
      return { px: xScale(depth), cx: xScale(depth) + p.dx };
    };
    for (const [[d1, c1], [d2, c2]] of [
      [
        [32640, 32768],
        [32768, 65536],
      ],
      [
        [65408, 65536],
        [65536, 131072],
      ],
      [
        [8064, 8192],
        [8192, 32768],
      ],
    ]) {
      const a = at(d1, c1);
      const b = at(d2, c2);
      expect(b.px - a.px).toBeLessThan(2);
      // Spread, and the shallower probe stays on the left.
      expect(b.cx - a.cx).toBeGreaterThanOrEqual(DECODE_JITTER_PX - 1e-9);
    }
    // No two markers end up closer than a step.
    const cxs = out.map((p) => xScale(p.sample.depth) + p.dx).sort((a, b) => a - b);
    for (let k = 1; k < cxs.length; k++) {
      expect(cxs[k] - cxs[k - 1]).toBeGreaterThanOrEqual(DECODE_JITTER_PX - 1e-9);
    }
    // Markers far from any neighbour stay put.
    expect(out.find((p) => p.sample.depth === 2048)!.dx).toBe(0);
  });

  test('a centred cluster never collides with its left neighbour', () => {
    const items = [0, MARKER_CLUSTER_PX, MARKER_CLUSTER_PX, MARKER_CLUSTER_PX, MARKER_CLUSTER_PX];
    const out = spreadByPx(
      items.map((x, i) => ({ x, i })),
      (p) => p.x,
      (p) => p.i,
    );
    const cxs = out.map((p) => p.sample.x + p.dx);
    for (let k = 1; k < cxs.length; k++) {
      expect(cxs[k] - cxs[k - 1]).toBeGreaterThanOrEqual(DECODE_JITTER_PX - 1e-9);
    }
    // The spread stays centred on the markers' mean true x.
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(mean(cxs)).toBeCloseTo(mean(items));
  });

  test('a cluster wider than the plot is centred in it, not pushed past the far edge', () => {
    const out = spreadByPx(
      Array.from({ length: 30 }, (_, i) => ({ x: 0, i })),
      (p) => p.x,
      (p) => p.i,
      4,
      { bounds: { min: 0, max: 100 }, radius: 3 },
    );
    const cxs = out.map((p) => p.sample.x + p.dx).sort((a, b) => a - b);
    // 30 markers 4px apart span 116px; centred in [0, 100] → mean 50.
    expect((cxs[0] + cxs[cxs.length - 1]) / 2).toBeCloseTo(50);
  });

  test('groups merged across y compare spread positions, not true x', () => {
    // Three markers stacked at (0, 0) spread to -4/0/4; the one at (7, 3) is close in y
    // and must not land on the third.
    const pts = [
      { x: 0, y: 0, i: 0 },
      { x: 0, y: 0, i: 1 },
      { x: 0, y: 0, i: 2 },
      { x: 7, y: 3, i: 3 },
    ];
    const out = spreadByPx(
      pts,
      (p) => p.x,
      (p) => p.i,
      4,
      { py: (p) => p.y },
    );
    const cxs = out.map((p) => p.sample.x + p.dx).sort((a, b) => a - b);
    for (let k = 1; k < cxs.length; k++) {
      expect(cxs[k] - cxs[k - 1]).toBeGreaterThanOrEqual(4 - 1e-9);
    }
  });

  test('a cluster at the plot edge is shifted inward so its markers stay inside', () => {
    // Qwen3 8B on RTX 4070, Q4_K_M weights, FP16 KV: four ctx runs probe depth
    // 512, which is the decode chart's x-domain minimum (the plot's left edge).
    const xScale = logScale([512, 40960], [44, 240 - 16]);
    const samples = seriesSamples({
      modelId: 'qwen3-8b',
      gpuId: 'rtx-4070',
      weightQuantId: 'q4_k_m',
      kvQuantId: 'fp16',
    }).filter((s) => s.tg_tok_s !== null);
    expect(samples.filter((s) => s.depth === 512).length).toBeGreaterThanOrEqual(2);
    const bounds = { min: 44, max: 240 - 16 };
    const r = MARKER_CLUSTER_PX / 2;
    const out = decodeScatter(samples, xScale, { bounds });
    const cxs = out.map((p) => xScale(p.sample.depth) + p.dx);
    for (const cx of cxs) expect(cx).toBeGreaterThanOrEqual(bounds.min);
    const at512 = out.filter((p) => p.sample.depth === 512).map((p) => bounds.min + p.dx);
    expect(Math.min(...at512)).toBeCloseTo(bounds.min + r);
    for (let k = 1; k < at512.length; k++) {
      expect(at512[k] - at512[k - 1]).toBeGreaterThanOrEqual(DECODE_JITTER_PX - 1e-9);
    }
    // Without bounds the same cluster is centred on the edge, half outside.
    const unbounded = decodeScatter(samples, xScale).filter((p) => p.sample.depth === 512);
    expect(Math.min(...unbounded.map((p) => p.dx))).toBeLessThan(0);
  });

  test('the right edge and a lone edge marker', () => {
    const bounds = { min: 0, max: 100 };
    const right = spreadByPx(
      [100, 100, 100].map((x, i) => ({ x, i })),
      (p) => p.x,
      (p) => p.i,
      DECODE_JITTER_PX,
      { bounds, radius: 3 },
    );
    expect(right.map((p) => p.sample.x + p.dx)).toEqual([89, 93, 97]);
    // A lone marker isn't nudged, so it keeps its true x.
    const lone = spreadByPx(
      [{ x: 0 }],
      (p) => p.x,
      () => 0,
      DECODE_JITTER_PX,
      { bounds },
    );
    expect(lone[0].dx).toBe(0);
  });

  test('a shifted edge cluster merges with a neighbour it now reaches', () => {
    const out = spreadByPx(
      [0, 0, 8].map((x, i) => ({ x, i })),
      (p) => p.x,
      (p) => p.i,
      DECODE_JITTER_PX,
      { bounds: { min: 0, max: 100 }, radius: 3 },
    );
    const cxs = out.map((p) => p.sample.x + p.dx);
    expect(cxs[0]).toBeGreaterThanOrEqual(3 - 1e-9);
    for (let k = 1; k < cxs.length; k++) {
      expect(cxs[k] - cxs[k - 1]).toBeGreaterThanOrEqual(DECODE_JITTER_PX - 1e-9);
    }
  });

  test('markers from different series spread only when they also overlap in y', () => {
    const py = (m: { y: number }) => m.y;
    // Two series at the same depth and ctx, 1px apart in y (e.g. q8_0 vs q4_0
    // KV on the same model and GPU): spread, series 0 on the left.
    const close = decodeScatter(
      [
        { depth: 4096, ctx: 8192, seriesIndex: 1, y: 101 },
        { depth: 4096, ctx: 8192, seriesIndex: 0, y: 100 },
      ],
      identity,
      { py },
    );
    expect(close.map((p) => [p.sample.seriesIndex, p.dx])).toEqual([
      [0, -DECODE_JITTER_PX / 2],
      [1, DECODE_JITTER_PX / 2],
    ]);
    // Far apart in y (distinct curves): both keep their true x.
    const far = decodeScatter(
      [
        { depth: 4096, ctx: 8192, seriesIndex: 0, y: 100 },
        { depth: 4096, ctx: 8192, seriesIndex: 1, y: 100 + MARKER_CLUSTER_PX },
      ],
      identity,
      { py },
    );
    expect(far.map((p) => p.dx)).toEqual([0, 0]);
    // A marker far in y between two close ones doesn't block their spread.
    const mixed = decodeScatter(
      [
        { depth: 4096, ctx: 8192, seriesIndex: 0, y: 100 },
        { depth: 4096, ctx: 8192, seriesIndex: 1, y: 40 },
        { depth: 4096, ctx: 8192, seriesIndex: 2, y: 102 },
      ],
      identity,
      { py },
    );
    expect(mixed.map((p) => [p.sample.seriesIndex, p.dx])).toEqual([
      [0, -DECODE_JITTER_PX / 2],
      [1, 0],
      [2, DECODE_JITTER_PX / 2],
    ]);
  });

  test('two KV quants on the same model and GPU no longer share x-offsets', () => {
    // Qwen3 8B on RTX 4070: q8_0 and q4_0 KV decode within a pixel of each other.
    const xScale = logScale([512, 40960], [44, 720 - 16]);
    const yScale = (t: number) => 300 - t * 2;
    const markers = (['q8_0', 'q4_0'] as const).flatMap((kvQuantId, seriesIndex) =>
      seriesSamples({ modelId: 'qwen3-8b', gpuId: 'rtx-4070', weightQuantId: 'q4_k_m', kvQuantId })
        .filter((s) => s.tg_tok_s !== null)
        .map((s) => ({ depth: s.depth, ctx: s.ctx, seriesIndex, tps: s.tg_tok_s as number })),
    );
    const out = decodeScatter(markers, xScale, { py: (m) => yScale(m.tps) });
    const pts = out.map((p) => ({
      x0: xScale(p.sample.depth),
      x: xScale(p.sample.depth) + p.dx,
      y: yScale(p.sample.tps),
    }));
    let overlapping = 0;
    for (let a = 0; a < pts.length; a++) {
      for (let b = a + 1; b < pts.length; b++) {
        if (Math.abs(pts[a].y - pts[b].y) < MARKER_CLUSTER_PX) {
          if (Math.abs(pts[a].x0 - pts[b].x0) < 2) overlapping++;
          expect(Math.abs(pts[a].x - pts[b].x)).toBeGreaterThanOrEqual(DECODE_JITTER_PX - 1e-9);
        }
      }
    }
    // The fixture does have cross-series markers that would otherwise overlap.
    expect(overlapping).toBeGreaterThan(5);
  });

  test('a non-finite x is left alone and does not poison the others', () => {
    const out = spreadByPx(
      [-Infinity, -Infinity, 5, NaN, 5].map((x, i) => ({ x, i })),
      (p) => p.x,
      (p) => p.i,
    );
    expect(out).toHaveLength(5);
    for (const p of out) expect(Number.isFinite(p.dx)).toBe(true);
    const finite = out.filter((p) => Number.isFinite(p.sample.x)).map((p) => p.dx);
    expect(finite).toEqual([-DECODE_JITTER_PX / 2, DECODE_JITTER_PX / 2]);
    expect(out.filter((p) => !Number.isFinite(p.sample.x)).map((p) => p.dx)).toEqual([0, 0, 0]);
    // A non-finite y only keeps that marker out of every group.
    const withY = spreadByPx(
      [
        { x: 5, y: NaN },
        { x: 5, y: 10 },
        { x: 5, y: 10 },
      ],
      (p) => p.x,
      () => 0,
      DECODE_JITTER_PX,
      { py: (p) => p.y },
    );
    expect(withY.map((p) => p.dx)).toEqual([0, -DECODE_JITTER_PX / 2, DECODE_JITTER_PX / 2]);
  });
});

describe('responsive layout', () => {
  test('narrow containers keep real pixel sizes with a shorter plot', () => {
    expect(chartSize(720)).toEqual({ width: 720, height: 320 });
    const phone = chartSize(330);
    expect(phone.width).toBe(330);
    expect(phone.height).toBeGreaterThanOrEqual(220);
    expect(phone.height).toBeLessThan(320);
  });

  test('x ticks are thinned to keep labels apart', () => {
    const ticks = [1, 2, 4, 8, 16, 32, 64, 128];
    const px = (v: number) => Math.log2(v) * 20; // 20px apart
    expect(thinTicks(ticks, px, 34)).toEqual([1, 4, 16, 64]);
    expect(thinTicks(ticks, px, 10)).toEqual(ticks);
  });
});

describe('compute-bound region', () => {
  const fp16 = KV_CACHE_QUANT_LEVELS.find((q) => q.id === 'fp16')!;
  const q4 = KV_CACHE_QUANT_LEVELS.find((q) => q.id === 'q4_0')!;
  const deep = { arch: { maxContext: 32768 } };

  test('shading only applies with non-FP16 KV', () => {
    expect(showsComputeBoundShade([{ kvQuant: fp16, model: deep }])).toBe(false);
    expect(
      showsComputeBoundShade([
        { kvQuant: fp16, model: deep },
        { kvQuant: q4, model: deep },
      ]),
    ).toBe(true);
    expect(showsComputeBoundShade([])).toBe(false);
  });

  test('a quantized-KV series that never reaches the region does not shade it', () => {
    const mk = (modelId: string, kvQuantId: string) =>
      resolveSeries({ modelId, gpuId: 'rtx-4070', weightQuantId: 'q4_k_m', kvQuantId })!;
    const gemmaQ4 = mk('gemma-2-9b', 'q4_0');
    expect(gemmaQ4.model.arch.maxContext).toBeLessThanOrEqual(16384);
    expect(showsComputeBoundShade([gemmaQ4, mk('qwen3-8b', 'fp16')])).toBe(false);
    expect(showsComputeBoundShade([gemmaQ4, mk('mistral-7b-v0-3', 'q4_0')])).toBe(true);
    // Exactly at the threshold is not past it.
    expect(showsComputeBoundShade([{ kvQuant: q4, model: { arch: { maxContext: 16384 } } }])).toBe(
      false,
    );
  });

  test('label is full, short, or hidden by the shaded width', () => {
    const fullPx = COMPUTE_LABEL.length * CHAR_PX + 12;
    const shortPx = COMPUTE_LABEL_SHORT.length * CHAR_PX + 12;
    expect(computeBoundLabel(400)).toBe(COMPUTE_LABEL);
    expect(computeBoundLabel(fullPx)).toBe(COMPUTE_LABEL);
    expect(computeBoundLabel(fullPx - 1)).toBe(COMPUTE_LABEL_SHORT);
    // 720px chart, Mistral 7B q4_0 KV: the shade is ~106px wide.
    expect(computeBoundLabel(106)).toBe(COMPUTE_LABEL_SHORT);
    expect(computeBoundLabel(shortPx)).toBe(COMPUTE_LABEL_SHORT);
    expect(computeBoundLabel(shortPx - 1)).toBeNull();
    expect(computeBoundLabel(0)).toBeNull();
  });
});

describe('memory scatter', () => {
  test('markers at the same ctx from different series are spread by series index', () => {
    const out = memoryScatter(
      [
        { ctx: 8192, seriesIndex: 1 },
        { ctx: 8192, seriesIndex: 0 },
        { ctx: 32768, seriesIndex: 0 },
        { ctx: 8192, seriesIndex: 2 },
      ],
      identity,
    );
    const at8k = out.filter((p) => p.sample.ctx === 8192).map((p) => [p.sample.seriesIndex, p.dx]);
    expect(at8k).toEqual([
      [0, -DECODE_JITTER_PX],
      [1, 0],
      [2, DECODE_JITTER_PX],
    ]);
    expect(out.find((p) => p.sample.ctx === 32768)!.dx).toBe(0);
  });

  test('two coincident markers sit either side of the true ctx', () => {
    const out = memoryScatter(
      [
        { ctx: 8192, seriesIndex: 0 },
        { ctx: 8192, seriesIndex: 1 },
      ],
      identity,
    );
    expect(out.map((p) => p.dx)).toEqual([-DECODE_JITTER_PX / 2, DECODE_JITTER_PX / 2]);
  });

  test('OOM ×s get the wider step; a × next to a circle splits the difference', () => {
    const twoOom = memoryScatter(
      [
        { ctx: 8192, seriesIndex: 0, hasOom: true },
        { ctx: 8192, seriesIndex: 1, hasOom: true },
      ],
      identity,
    );
    expect(twoOom.map((p) => p.dx)).toEqual([-OOM_JITTER_PX / 2, OOM_JITTER_PX / 2]);
    const mixed = memoryScatter(
      [
        { ctx: 8192, seriesIndex: 0, hasOom: false },
        { ctx: 8192, seriesIndex: 1, hasOom: true },
      ],
      identity,
    );
    const step = (OOM_JITTER_PX + DECODE_JITTER_PX) / 2;
    expect(mixed.map((p) => p.dx)).toEqual([-step / 2, step / 2]);
  });

  test('memory markers spread only when they also overlap in y, and stay inside the plot', () => {
    const py = (m: { y: number }) => m.y;
    const far = memoryScatter(
      [
        { ctx: 8192, seriesIndex: 0, y: 50 },
        { ctx: 8192, seriesIndex: 1, y: 150 },
      ],
      identity,
      { py },
    );
    expect(far.map((p) => p.dx)).toEqual([0, 0]);
    // Two OOM ×s at the same VRAM ceiling on the plot's left edge: spread by
    // the OOM step and kept a × half-width inside.
    const edge = memoryScatter(
      [
        { ctx: 1024, seriesIndex: 0, y: 50, hasOom: true },
        { ctx: 1024, seriesIndex: 1, y: 50, hasOom: true },
      ],
      identity,
      { py, bounds: { min: 1024, max: 4096 } },
    );
    expect(edge.map((p) => p.sample.ctx + p.dx)).toEqual([
      1024 + OOM_JITTER_PX / 2,
      1024 + OOM_JITTER_PX / 2 + OOM_JITTER_PX,
    ]);
  });

  test('OOM × sits on the VRAM ceiling, or on the prediction without one', () => {
    const rtx = DEVICES.find((d) => d.id === 'rtx-4070')!;
    expect(oomMarkerGB(rtx, 5)).toEqual({ gb: vramGB(rtx), atCeiling: true });
    for (const id of ['apple-m4-pro', 'dgx-spark', 'ryzen-ai-max-395', 'ddr5-dual']) {
      const d = DEVICES.find((x) => x.id === id)!;
      expect(vramGB(d)).toBeUndefined();
      expect(oomMarkerGB(d, 7.5)).toEqual({ gb: 7.5, atCeiling: false });
    }
  });
});

describe('describeSeries', () => {
  test('measured summary splits OK rows from OOM rows', () => {
    const s = {
      modelId: 'qwen2-5-14b',
      gpuId: 'rtx-4070',
      weightQuantId: 'q4_k_m',
      kvQuantId: 'fp16',
    };
    expect(samplesCount(s)).toBe(17);
    expect(measuredSummary(s)).toBe('12 measured samples, 5 OOM');
    expect(describeSeries([resolveSeries(s)!])).toContain('(12 measured samples, 5 OOM)');
    expect(measuredSummary({ ...s, gpuId: 'ddr5-dual' })).toBe('');
  });

  test('counts OOM rows separately from measured samples', () => {
    const s: Series = {
      modelId: 'qwen2-5-14b',
      gpuId: 'rtx-4070',
      weightQuantId: 'q4_k_m',
      kvQuantId: 'fp16',
    };
    const samples = seriesSamples(s);
    const oom = samples.filter((x) => x.status === 'oom').length;
    expect(oom).toBeGreaterThan(0);
    const text = describeSeries([resolveSeries(s)!]);
    expect(text).toContain(`(${samples.length - oom} measured samples, ${oom} OOM)`);
  });

  test('prediction-only series say so', () => {
    const r = resolveSeries({
      modelId: 'qwen3-14b',
      gpuId: 'ddr5-dual',
      weightQuantId: 'q4_k_m',
      kvQuantId: 'fp16',
    })!;
    expect(describeSeries([r])).toContain('(prediction only)');
  });
});

describe('model sort', () => {
  test('numeric-aware: 8B before 14B, 3.1 before 3.10', () => {
    const names = sortByDisplayName([
      { displayName: 'Qwen3 14B' },
      { displayName: 'Qwen3 8B' },
      { displayName: 'Llama 3.10' },
      { displayName: 'Llama 3.1' },
    ]).map((m) => m.displayName);
    expect(names).toEqual(['Llama 3.1', 'Llama 3.10', 'Qwen3 8B', 'Qwen3 14B']);
  });
});

describe('colour slots', () => {
  test('palette size is the configured series cap', () => {
    expect(SERIES_COLORS).toHaveLength(CONFIG_MAX_SERIES);
    expect(MAX_SERIES).toBe(CONFIG_MAX_SERIES);
  });

  test('removing a series keeps the others’ colours', () => {
    const mk = (modelId: string): Series => ({
      modelId,
      gpuId: 'rtx-4070',
      weightQuantId: 'q4_k_m',
      kvQuantId: 'fp16',
    });
    let state = INITIAL_STATE;
    for (const id of ['a', 'b', 'c'])
      state = reducer(state, { type: 'ADD_SERIES', series: mk(id) });
    const before = new Map(state.series.map((s, i) => [s.modelId, seriesColorOf(s, i)]));
    state = reducer(state, { type: 'REMOVE_SERIES', index: 0 });
    const after = state.series.map((s, i) => [s.modelId, seriesColorOf(s, i)]);
    expect(after).toEqual([
      ['b', before.get('b')],
      ['c', before.get('c')],
    ]);
    // A new series takes the freed slot, not a colour already in use.
    state = reducer(state, { type: 'ADD_SERIES', series: mk('d') });
    expect(seriesColorOf(state.series[2], 2)).toBe(before.get('a'));
  });

  test('without a slot, colour falls back to list position', () => {
    expect(seriesColorOf({}, 2)).toBe(seriesColor(2));
    expect(seriesColorOf({ colorSlot: 4 }, 0)).toBe(seriesColor(4));
  });
});

describe('add-series defaults and guards', () => {
  test('keeps a default pair that has measurements', () => {
    const def = {
      modelId: 'llama-3-1-8b',
      gpuId: 'rtx-3060-12gb',
      weightQuantId: 'q4_k_m',
      kvQuantId: 'q8_0',
    };
    expect(pickDefaultSeries(def)).toEqual(def);
  });

  test('a measured pair with an unmeasured quant moves to a measured tuple on that pair', () => {
    const def = {
      modelId: 'qwen3-14b',
      gpuId: 'rtx-4070',
      weightQuantId: 'q8_0',
      kvQuantId: 'fp16',
    };
    expect(samplesCount({ modelId: def.modelId, gpuId: def.gpuId })).toBeGreaterThan(0);
    expect(samplesCount(def)).toBe(0);
    const picked = pickDefaultSeries(def);
    expect(picked).toMatchObject({ modelId: 'qwen3-14b', gpuId: 'rtx-4070', kvQuantId: 'fp16' });
    expect(samplesCount(picked)).toBeGreaterThan(0);
  });

  test('with the weight quant unmeasured, keeps the KV quant when the fixture has it', () => {
    const def = {
      modelId: 'no-such-model',
      gpuId: 'rtx-4070',
      weightQuantId: 'q8_0',
      kvQuantId: 'q8_0',
    };
    const picked = pickDefaultSeries(def);
    expect(picked).toMatchObject({ gpuId: 'rtx-4070', kvQuantId: 'q8_0' });
    expect(samplesCount(picked)).toBeGreaterThan(0);
  });

  test('falls back to a measured (model, gpu) pair otherwise', () => {
    const picked = pickDefaultSeries({
      modelId: 'no-such-model',
      gpuId: 'ddr5-dual',
      weightQuantId: 'q4_k_m',
      kvQuantId: 'fp16',
    });
    expect(seriesSamples(picked).length).toBeGreaterThan(0);
    expect(resolveSeries(picked)).not.toBeNull();
    expect(picked).toMatchObject({ weightQuantId: 'q4_k_m', kvQuantId: 'fp16' });
  });

  test('with no fixture for the pair, prefers one on the requested GPU', () => {
    const def = {
      modelId: 'no-such-model',
      gpuId: 'rtx-4070',
      weightQuantId: 'q4_k_m',
      kvQuantId: 'fp16',
    };
    const picked = pickDefaultSeries(def);
    expect(picked.gpuId).toBe('rtx-4070');
    expect(seriesSamples(picked).length).toBeGreaterThan(0);
  });

  test('then a fixture of the requested model', () => {
    const def = {
      modelId: 'qwen3-14b',
      gpuId: 'ddr5-dual',
      weightQuantId: 'q4_k_m',
      kvQuantId: 'fp16',
    };
    expect(samplesCount({ modelId: def.modelId, gpuId: def.gpuId })).toBe(0);
    expect(pickDefaultSeries(def).modelId).toBe('qwen3-14b');
  });

  test('skips tuples already on the charts', () => {
    const def = {
      modelId: 'qwen3-14b',
      gpuId: 'rtx-4070',
      weightQuantId: 'q4_k_m',
      kvQuantId: 'fp16',
    };
    const next = pickDefaultSeries(def, [def]);
    expect(seriesKey(next)).not.toBe(seriesKey(def));
    expect(addSeriesBlocker([def], next)).toBeNull();
    expect(next).toMatchObject({ modelId: 'qwen3-14b', gpuId: 'rtx-4070' });
  });

  test('blocks duplicates and a full palette', () => {
    const s = { modelId: 'a', gpuId: 'b', weightQuantId: 'c', kvQuantId: 'd' };
    expect(addSeriesBlocker([], s)).toBeNull();
    expect(addSeriesBlocker([s], s)).toMatch(/already/);
    const full = Array.from({ length: MAX_SERIES }, (_, i) => ({ ...s, modelId: `m${i}` }));
    expect(addSeriesBlocker(full, s)).toMatch(/remove one/);
  });

  test('palette has one distinct, non-red colour per series slot', () => {
    const colors = Array.from({ length: MAX_SERIES }, (_, i) => seriesColor(i));
    expect(new Set(colors).size).toBe(MAX_SERIES);
    expect(colors).not.toContain('#ef4444');
    expect(colors).not.toContain('#dc2626');
  });
});
