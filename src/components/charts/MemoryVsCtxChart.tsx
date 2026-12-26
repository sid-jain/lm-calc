import { useMemo } from 'react';
import type { Series } from '../../lib/appState';
import { estimateMemory } from '../../lib/memory';
import { Axis, DataPoint } from './chartPrimitives';
import {
  CHAR_PX,
  bandPath,
  chartSize,
  describeSeries,
  fitVramLabel,
  fmtCtx,
  groupMemorySamplesByCtx,
  layoutVramLabelYs,
  linearScale,
  logScale,
  memoryScatter,
  memoryYDomainMax,
  mibToGB,
  niceLinearTicks,
  oomMarkerGB,
  pointsToPath,
  powerOfTwoTicks,
  resolveSeries,
  seriesColor,
  seriesSamples,
  seriesSlot,
  thinTicks,
  vramLines,
  yAxisMarginLeft,
  yTickFormatter,
} from './chartScales';
import type { MemoryGroup, ResolvedSeries } from './chartScales';
import { useContainerWidth } from './useContainerWidth';

// Y-axis is in decimal GB to match the rest of the UI (`estimateMemory().totalGB`).
// Two inputs need converting first: GPU VRAM (`Device.memoryGB` is GiB, as
// sold → `vramGB()`) and measured peaks (nvidia-smi MiB → `mibToGB()`).

const CURVE_SAMPLES = 30;
const MIN_CTX = 1024;

// Minimum spacing between x tick labels ("128K" is ~24px at 10px).
const MIN_X_TICK_SPACING_PX = 34;

export interface MemoryVsCtxChartProps {
  series: Series[];
  // Fixed size override; by default the chart lays out in real pixels at the
  // container's measured width so 10px text stays 10px on a phone.
  width?: number;
  height?: number;
}

export function MemoryVsCtxChart(props: MemoryVsCtxChartProps): JSX.Element {
  const [ref, containerWidth] = useContainerWidth<HTMLDivElement>();
  const auto = chartSize(props.width ?? containerWidth);
  const width = props.width ?? auto.width;
  const height = props.height ?? auto.height;
  return (
    <div ref={ref} className="w-full">
      <MemoryVsCtxSvg series={props.series} width={width} height={height} />
    </div>
  );
}

function MemoryVsCtxSvg({
  series,
  width,
  height,
}: {
  series: Series[];
  width: number;
  height: number;
}): JSX.Element {
  // Colour slot per series, fixed at add time (see Series.colorSlot).
  const resolved = useMemo(
    () =>
      series
        .map((s, i) => {
          const r = resolveSeries(s);
          return r ? { ...r, slot: seriesSlot(s, i) } : null;
        })
        .filter((r): r is NonNullable<typeof r> => r !== null),
    [series],
  );

  // x-domain: 1K → max maxContext across selected models. Defaults bail if
  // somehow zero series resolve (parent renders an empty state in that case).
  const xMax = Math.max(...resolved.map((r) => r.model.arch.maxContext), MIN_CTX * 2);
  const xMin = MIN_CTX;

  // Per-series prediction curve at log-spaced ctx points. Memoized on
  // `resolved` (i.e. on the `series` prop), so re-renders with the same series
  // list skip the estimateMemory sweep; any change to the list recomputes
  // every curve.
  const curves = useMemo(() => {
    return resolved.map((r) => {
      const ctxs: number[] = [];
      const lo = Math.log10(xMin);
      const hi = Math.log10(r.model.arch.maxContext);
      for (let i = 0; i < CURVE_SAMPLES; i++) {
        ctxs.push(10 ** (lo + ((hi - lo) * i) / (CURVE_SAMPLES - 1)));
      }
      const points = ctxs.map((ctx) => {
        const est = estimateMemory(r.model, r.weightQuant, ctx, r.kvQuant);
        return { ctx, ...est };
      });
      return { resolved: r, points };
    });
  }, [resolved, xMin]);

  // y-domain: comfortably above the highest predicted value, each series' own
  // (KV-matched) measured peaks, and every GPU VRAM ceiling, so the threshold
  // lines are inside the plot area. See memoryYDomainMax.
  const yMax = memoryYDomainMax(
    curves.map((c) => ({
      resolved: c.resolved,
      predictedHighGB: c.points[c.points.length - 1].rangeGB.high,
    })),
  );
  const yTicks = niceLinearTicks(0, yMax, 5);
  const yFormat = yTickFormatter(yTicks, 'GB');

  const margin = { top: 16, right: 16, bottom: 32, left: yAxisMarginLeft(yTicks.map(yFormat)) };
  const xScale = logScale([xMin, xMax], [margin.left, width - margin.right]);
  const yScale = linearScale([0, yMax], [height - margin.bottom, margin.top]);
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const xAxisY = height - margin.bottom;
  const yAxisX = margin.left;

  const xTicks = thinTicks(powerOfTwoTicks(xMin, xMax), xScale, MIN_X_TICK_SPACING_PX);
  const lines = vramLines(
    resolved.map((r) => r.device),
    resolved.map((r) => r.slot),
  );
  // Labels sit right-aligned inside the plot; keep them ≥12px apart and no
  // wider than the plot (full text goes in the <title>).
  const labelYs = layoutVramLabelYs(
    lines.map((l) => yScale(l.gb)),
    { plotTop: margin.top },
  );
  const labelMaxPx = plotWidth - 8;

  const showBand = curves.length === 1;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="block max-w-full"
      role="img"
      aria-label={`Predicted memory (GB) vs context length, with measured peaks overlaid. ${describeSeries(resolved)}.${
        lines.length > 0 ? ` VRAM: ${lines.map((l) => l.label).join('; ')}.` : ''
      }`}
    >
      <defs>
        <clipPath id="memchart-plot-area">
          <rect x={margin.left} y={margin.top} width={plotWidth} height={plotHeight} />
        </clipPath>
      </defs>

      {/* Axes first so curves render on top. axisPosition is the pixel coord
          of each spine (bottom-left of the plot), and gridSize sweeps the
          ticks toward the plot interior. */}
      <Axis
        orientation="x"
        scale={xScale}
        ticks={xTicks}
        tickFormatter={fmtCtx}
        axisPosition={xAxisY}
        gridSize={-plotHeight}
      />
      <Axis
        orientation="y"
        scale={yScale}
        ticks={yTicks}
        tickFormatter={yFormat}
        axisPosition={yAxisX}
        gridSize={plotWidth}
      />

      {/* GPU VRAM threshold lines — one per distinct VRAM size (same-size GPUs
          share a line and one label), dashed, colored to the first series on
          that size. Plotted in decimal GB, labelled in GiB as sold. */}
      {lines.map((l, li) => {
        const y = yScale(l.gb);
        const color = seriesColor(l.colorIndex);
        const text = fitVramLabel(l, labelMaxPx);
        return (
          <g key={`vram-${l.gib}`}>
            <line
              x1={margin.left}
              x2={width - margin.right}
              y1={y}
              y2={y}
              stroke={color}
              strokeWidth={1}
              strokeDasharray="4 4"
              opacity={0.6}
            />
            <text
              x={width - margin.right - 4}
              y={labelYs[li]}
              textAnchor="end"
              fontSize={10}
              fill={color}
              opacity={0.85}
              textLength={text.length * CHAR_PX > labelMaxPx ? labelMaxPx : undefined}
              lengthAdjust="spacingAndGlyphs"
            >
              {text}
              <title>{l.label}</title>
            </text>
          </g>
        );
      })}

      {/* Bands (only when single series — multi-series with bands gets noisy) */}
      {showBand &&
        curves.map((c, i) => {
          const color = seriesColor(c.resolved.slot);
          const upper: Array<[number, number]> = c.points.map((p) => [
            xScale(p.ctx),
            yScale(p.rangeGB.high),
          ]);
          const lower: Array<[number, number]> = c.points.map((p) => [
            xScale(p.ctx),
            yScale(p.rangeGB.low),
          ]);
          return (
            <path
              key={`band-${i}`}
              d={bandPath(upper, lower)}
              fill={color}
              opacity={0.12}
              clipPath="url(#memchart-plot-area)"
            />
          );
        })}

      {/* Prediction lines */}
      {curves.map((c, i) => {
        const linePts: Array<[number, number]> = c.points.map((p) => [
          xScale(p.ctx),
          yScale(p.totalGB),
        ]);
        return (
          <polyline
            key={`line-${i}`}
            points={pointsToPath(linePts)}
            fill="none"
            stroke={seriesColor(c.resolved.slot)}
            strokeWidth={2}
            clipPath="url(#memchart-plot-area)"
          />
        );
      })}

      {/* Measured scatter — one symbol per (ctx, kv) config, NOT per row.
          peak_vram_mib is sampled by nvidia-smi across the whole config run
          (see bench.sh:run_one), so every row sharing (weight, kv, ctx)
          carries the same value. If ANY row in the config OOMed, that peak
          reflects a partial allocation before crash — plotting it as a
          successful measurement next to the red × would imply two outcomes
          for one config. Collapse to one marker per group: × when any row
          OOMed (at the GPU VRAM ceiling, or at the predicted memory on a
          device with no fixed VRAM), circle at peak_vram_mib otherwise —
          filled only when the deepest OK sample filled the cache to ctx
          (depth ≥ ctx − 128); a shallower run is drawn hollow, since its peak
          is not what a full context would need. Markers from different
          series at the same (or a pixel-adjacent) ctx that also overlap in y
          get a small x-offset so they don't cover each other; a nudged
          cluster at the plot's edge is kept inside it. */}
      {memoryScatter(
        curves.flatMap((c, seriesIndex) =>
          groupMemorySamplesByCtx(seriesSamples(c.resolved.series)).map((g) => ({
            ...g,
            ...memoryMarker(c.resolved, g),
            seriesIndex,
            resolved: c.resolved,
          })),
        ),
        xScale,
        { py: (m) => yScale(m.gb), bounds: { min: margin.left, max: width - margin.right } },
      ).map(({ sample: m, dx }) => (
        <DataPoint
          key={`pt-${m.seriesIndex}-${m.ctx}`}
          cx={xScale(m.ctx) + dx}
          cy={yScale(m.gb)}
          color={seriesColor(m.resolved.slot)}
          kind={m.hasOom ? 'oom' : m.fullCache ? 'ok' : 'partial'}
          title={m.title}
        />
      ))}
    </svg>
  );
}

// Where a memory group's marker sits (decimal GB) and its tooltip: an OOM group
// at the VRAM ceiling (or the predicted memory with no ceiling), otherwise at
// its measured peak.
function memoryMarker(r: ResolvedSeries, g: MemoryGroup): { gb: number; title: string } {
  const kv = `${r.kvQuant.name} KV`;
  const oomAt = `OOM at ctx=${g.ctx}${g.oomDepth !== undefined ? `, depth=${g.oomDepth}` : ''}`;
  if (g.hasOom) {
    const predicted = estimateMemory(r.model, r.weightQuant, g.ctx, r.kvQuant).totalGB;
    const marker = oomMarkerGB(r.device, predicted);
    return {
      gb: marker.gb,
      title: marker.atCeiling
        ? `${oomAt} (${kv})`
        : `${oomAt} (${kv}); no fixed VRAM ceiling, × drawn at the predicted ${predicted.toFixed(2)} GB`,
    };
  }
  const gb = mibToGB(g.peakMib);
  return {
    gb,
    title: g.fullCache
      ? `${gb.toFixed(2)} GB measured @ ctx=${g.ctx}, cache filled (${kv})`
      : `${gb.toFixed(2)} GB peak at depth ${g.maxOkDepth}, cache not filled to ctx=${g.ctx} (${kv})`,
  };
}
