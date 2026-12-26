import type { Series } from '../../lib/appState';
import { DecodeVsDepthChart } from './DecodeVsDepthChart';
import { MemoryVsCtxChart } from './MemoryVsCtxChart';
import { SeriesManager } from './SeriesManager';
import { MAX_SERIES } from './chartScales';

export interface ChartsViewProps {
  series: Series[];
  // Seed for the add-series popover: the calculator's current device, weight
  // quant and KV quant, plus a placeholder model (App passes the first model in
  // the list — the calculator has no single selected model).
  // pickDefaultSeries swaps in a measured fixture when that pair has none,
  // preferring one on the same GPU.
  defaultSeries: Series;
  onAdd: (s: Series) => void;
  onRemove: (index: number) => void;
  onClear: () => void;
}

export function ChartsView({
  series,
  defaultSeries,
  onAdd,
  onRemove,
  onClear,
}: ChartsViewProps): JSX.Element {
  return (
    <div>
      <p className="mb-4 text-sm text-slate-600 dark:text-slate-400">
        Compare predicted memory and decode throughput across configurations. Each series is one
        (model, GPU, weight quant, KV quant) tuple — add up to {MAX_SERIES} to compare. Measured
        points from <code className="text-xs">benchmarks/measurements/</code> overlay the prediction
        lines where data exists. OOM rows render as a red × on the memory chart; the decode chart
        leaves them out (an OOM run has no tok/s).
      </p>

      <SeriesManager
        series={series}
        defaultSeries={defaultSeries}
        onAdd={onAdd}
        onRemove={onRemove}
        onClear={onClear}
      />

      {series.length === 0 ? (
        <div className="rounded border border-dashed border-slate-300 px-4 py-12 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
          Add a series above to start comparing configs.
        </div>
      ) : (
        <div className="space-y-6">
          <section>
            <h3 className="mb-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
              Memory vs context length
            </h3>
            <div className="rounded border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-950">
              <MemoryVsCtxChart series={series} />
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Solid line: predicted total memory. Shaded band (single-series only): the calculator's
              0.90×–1.30× confidence range. Dashed horizontal line: GPU VRAM (labelled in GiB, as
              sold; plotted in GB like everything else). Unified-memory devices (e.g. Apple Silicon,
              DGX Spark) and system RAM have no fixed VRAM, so they get no ceiling line. Filled
              circles: measured peak VRAM with the cache filled to that context. Hollow circles:
              peak from a run that stopped short of a full cache, so not proof the full context
              fits. Red ×: measured OOM, drawn at the VRAM ceiling (or at the predicted memory on a
              device with no ceiling). Markers from different series at the same (or a nearly equal)
              context and memory are nudged sideways so none hide.
            </p>
          </section>

          <section>
            <h3 className="mb-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
              Decode tok/s vs context depth
            </h3>
            <div className="rounded border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-950">
              <DecodeVsDepthChart series={series} />
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Solid line: predicted tok/s, the midpoint of the 0.50×–0.92× bandwidth-efficiency
              range the calculator shows (and uses for its speed tier). Shaded band (single-series
              only): that range. When a series uses quantized (Q8_0 / Q4_0) KV and its model's
              context reaches past 16K, an amber region from depth 16K onward marks where KV-dequant
              compute starts to dominate the bandwidth-bound formula — measured quantized-KV points
              there often fall below the prediction by design. FP16 KV needs no dequant and isn't
              affected. Dots: measured tok/s. Markers at the same (or a nearly equal) depth and
              speed, from different context runs or series, are nudged sideways so none hide.
            </p>
          </section>
        </div>
      )}
    </div>
  );
}
