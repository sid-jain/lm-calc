import { useMemo } from 'react';
import type { Series } from '../../lib/appState';
import { decodeTokensPerSecond } from '../../lib/memory';
import { Axis, DataPoint } from './chartPrimitives';
import {
  COMPUTE_DOMINATED_DEPTH,
  bandPath,
  chartSize,
  computeBoundLabel,
  decodeLineTps,
  decodeScatter,
  decodeYDomainMax,
  describeSeries,
  fmtCtx,
  linearScale,
  logScale,
  niceLinearTicks,
  pointsToPath,
  powerOfTwoTicks,
  resolveSeries,
  seriesColor,
  seriesSamples,
  seriesSlot,
  showsComputeBoundShade,
  thinTicks,
  yAxisMarginLeft,
  yTickFormatter,
} from './chartScales';
import { useContainerWidth } from './useContainerWidth';

const CURVE_SAMPLES = 30;
const MIN_DEPTH = 512;
const MIN_X_TICK_SPACING_PX = 34;

export interface DecodeVsDepthChartProps {
  series: Series[];
  // Fixed size override; by default the chart lays out in real pixels at the
  // container's measured width so 10px text stays 10px on a phone.
  width?: number;
  height?: number;
}

export function DecodeVsDepthChart(props: DecodeVsDepthChartProps): JSX.Element {
  const [ref, containerWidth] = useContainerWidth<HTMLDivElement>();
  const auto = chartSize(props.width ?? containerWidth);
  const width = props.width ?? auto.width;
  const height = props.height ?? auto.height;
  return (
    <div ref={ref} className="w-full">
      <DecodeVsDepthSvg series={props.series} width={width} height={height} />
    </div>
  );
}

function DecodeVsDepthSvg({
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

  // x-domain: 512 → max maxContext across selected models. The decode formula
  // takes depth (cache fill) — the maxContext defines the deepest meaningful
  // measurement on each model.
  const xMax = Math.max(...resolved.map((r) => r.model.arch.maxContext), MIN_DEPTH * 2);
  const xMin = MIN_DEPTH;

  const curves = useMemo(() => {
    return resolved.map((r) => {
      const depths: number[] = [];
      const lo = Math.log10(xMin);
      const hi = Math.log10(r.model.arch.maxContext);
      for (let i = 0; i < CURVE_SAMPLES; i++) {
        depths.push(10 ** (lo + ((hi - lo) * i) / (CURVE_SAMPLES - 1)));
      }
      const points = depths.map((depth) => {
        const sp = decodeTokensPerSecond(
          r.model,
          r.weightQuant,
          depth,
          r.device.bandwidthGBps,
          r.kvQuant,
        );
        return { depth, ...sp };
      });
      return { resolved: r, points };
    });
  }, [resolved, xMin]);

  // y-domain: cap at the max prediction (band high at the shallowest depth)
  // and each series' own (KV-matched) measured tg_tok_s, plus headroom.
  const yMax = decodeYDomainMax(
    curves.map((c) => ({ resolved: c.resolved, predictedHighTps: c.points[0].highTps })),
  );
  const yTicks = niceLinearTicks(0, yMax, 5);
  const yFormat = yTickFormatter(yTicks, 'tok/s');

  const margin = { top: 16, right: 16, bottom: 32, left: yAxisMarginLeft(yTicks.map(yFormat)) };
  const xScale = logScale([xMin, xMax], [margin.left, width - margin.right]);
  const yScale = linearScale([0, yMax], [height - margin.bottom, margin.top]);
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const xAxisY = height - margin.bottom;
  const yAxisX = margin.left;

  const xTicks = thinTicks(powerOfTwoTicks(xMin, xMax), xScale, MIN_X_TICK_SPACING_PX);

  const showBand = curves.length === 1;

  // Compute-bound region — METHODOLOGY.md "Decode speed limits": only
  // quantized KV pays the dequant cost, so shade only when a non-FP16-KV series
  // reaches past COMPUTE_DOMINATED_DEPTH (which also puts the region's left
  // edge inside the plot).
  const computeBoundLeft = xScale(Math.max(COMPUTE_DOMINATED_DEPTH, xMin));
  const computeBoundRight = width - margin.right;
  const showComputeBoundShade = showsComputeBoundShade(resolved);
  // Label sits left-anchored inside the shade: full text, short text, or none
  // when even the short form would spill into the unshaded area.
  const computeLabel = computeBoundLabel(computeBoundRight - computeBoundLeft);

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="block max-w-full"
      role="img"
      aria-label={`Predicted decode tokens per second vs context depth, with measured points overlaid. ${describeSeries(resolved)}.`}
    >
      <defs>
        <clipPath id="decchart-plot-area">
          <rect x={margin.left} y={margin.top} width={plotWidth} height={plotHeight} />
        </clipPath>
      </defs>

      {/* Compute-bound region shade — sits behind axes/grid. Soft amber so it
          reads as "be aware" not "broken". */}
      {showComputeBoundShade && (
        <g>
          <rect
            x={computeBoundLeft}
            y={margin.top}
            width={computeBoundRight - computeBoundLeft}
            height={plotHeight}
            fill="#f59e0b"
            opacity={0.06}
          />
          {computeLabel !== null && (
            <text
              x={computeBoundLeft + 6}
              y={margin.top + 12}
              textAnchor="start"
              fontSize={10}
              className="fill-amber-700 dark:fill-amber-300"
            >
              {computeLabel}
            </text>
          )}
        </g>
      )}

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

      {showBand &&
        curves.map((c, i) => {
          const upper: Array<[number, number]> = c.points.map((p) => [
            xScale(p.depth),
            yScale(p.highTps),
          ]);
          const lower: Array<[number, number]> = c.points.map((p) => [
            xScale(p.depth),
            yScale(p.lowTps),
          ]);
          return (
            <path
              key={`band-${i}`}
              d={bandPath(upper, lower)}
              fill={seriesColor(c.resolved.slot)}
              opacity={0.12}
              clipPath="url(#decchart-plot-area)"
            />
          );
        })}

      {curves.map((c, i) => {
        // Predicted line is the band midpoint, (lowTps + highTps) / 2 — the
        // value the calculator row uses for its speed tier (its displayed
        // range is lowTps–highTps). The band (when shown) covers that range;
        // theoreticalTps (1.0×) is a ceiling above the band, not plotted.
        const linePts: Array<[number, number]> = c.points.map((p) => [
          xScale(p.depth),
          yScale(decodeLineTps(p)),
        ]);
        return (
          <polyline
            key={`line-${i}`}
            points={pointsToPath(linePts)}
            fill="none"
            stroke={seriesColor(c.resolved.slot)}
            strokeWidth={2}
            clipPath="url(#decchart-plot-area)"
          />
        );
      })}

      {/* Measured scatter — only OK rows (OOM rows have null tg). Markers at
          the same (or a pixel-adjacent) depth that also overlap in y — from
          different ctx runs or different series — get a small x-offset so they
          don't hide each other; the spread runs once across all series, and a
          nudged cluster at the plot's edge is kept inside it. */}
      {decodeScatter(
        curves.flatMap((c, seriesIndex) =>
          seriesSamples(c.resolved.series)
            .filter((s) => s.tg_tok_s !== null)
            .map((s) => ({
              depth: s.depth,
              ctx: s.ctx,
              tps: s.tg_tok_s as number,
              seriesIndex,
              resolved: c.resolved,
            })),
        ),
        xScale,
        { py: (m) => yScale(m.tps), bounds: { min: margin.left, max: width - margin.right } },
      ).map(({ sample: m, dx }) => (
        <DataPoint
          // A fixture never repeats (ctx, depth) within one series.
          key={`pt-${m.seriesIndex}-${m.ctx}-${m.depth}`}
          cx={xScale(m.depth) + dx}
          cy={yScale(m.tps)}
          color={seriesColor(m.resolved.slot)}
          title={`${m.tps.toFixed(1)} tok/s @ depth=${m.depth}, ctx=${m.ctx} (${m.resolved.kvQuant.name} KV)`}
        />
      ))}
    </svg>
  );
}
