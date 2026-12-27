import { FIT_STYLES, fitStatus } from '../lib/fitStyle';
import { fmtGB, fmtTpsRange } from '../lib/format';
import { decodeTokensPerSecond } from '../lib/memory';
import { SPEED_STYLES, speedTier } from '../lib/speedTier';
import type { QuantOption } from '../lib/recommender';
import type { KvCacheQuant, MemoryEstimate, Model, QuantLevel } from '../lib/types';
import { QuantOptions } from './QuantOptions';
import { RowShell } from './RowShell';

interface Props {
  model: Model;
  quant: QuantLevel;
  kvQuant: KvCacheQuant;
  contextLen: number;
  ramGB: number;
  bandwidthGBps: number;
  estimate: MemoryEstimate;
  quantLabel?: string;
  kvQuantLabel?: string;
  /** The combos Auto weighed against this pick; computed when the row is opened. */
  explain?: () => QuantOption[];
}

export function ModelRow({
  model,
  quant,
  kvQuant,
  contextLen,
  ramGB,
  bandwidthGBps,
  estimate,
  quantLabel,
  kvQuantLabel,
  explain,
}: Props): JSX.Element {
  const status = fitStatus(estimate.totalGB, ramGB);
  const fit = FIT_STYLES[status];
  const speed = decodeTokensPerSecond(model, quant, contextLen, bandwidthGBps, kvQuant);
  const speedMid = (speed.lowTps + speed.highTps) / 2;
  const spd = SPEED_STYLES[speedTier(speedMid)];

  return (
    <RowShell
      model={model}
      quant={quant}
      kvQuant={kvQuant}
      contextLen={contextLen}
      estimate={estimate}
      speed={speed}
      budgetGB={ramGB}
      renderExtraDetails={explain && (() => <QuantOptions options={explain()} />)}
      badges={
        <>
          {quantLabel && (
            <span className="shrink-0 rounded border border-slate-300 bg-slate-50 px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {quantLabel}
            </span>
          )}
          {kvQuantLabel && (
            <span
              title={`KV cache stored at ${kvQuantLabel} (${kvQuant.bytesPerElement.toFixed(4)} bytes/elem)`}
              className="shrink-0 rounded border border-slate-300 bg-slate-50 px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300"
            >
              KV {kvQuantLabel}
            </span>
          )}
        </>
      }
      rightSlot={
        <>
          <div
            className="flex items-center justify-end gap-1.5 text-sm font-medium text-slate-700 dark:text-slate-200"
            title={fit.description}
          >
            <span>
              {fmtGB(estimate.rangeGB.low)} - {fmtGB(estimate.rangeGB.high)} GB
            </span>
            <span aria-hidden="true" className={`text-base font-bold leading-none ${fit.tone}`}>
              {fit.icon}
            </span>
            <span className="sr-only">{fit.label}</span>
          </div>
          <div
            className="flex items-center justify-end gap-1.5 text-sm text-slate-500 dark:text-slate-400"
            title={`${spd.label} (${spd.threshold})`}
          >
            <span>{fmtTpsRange(speed.lowTps, speed.highTps)}</span>
            <span
              aria-hidden="true"
              className={`text-[10px] font-bold leading-none tracking-tighter ${spd.tone}`}
            >
              {spd.icon}
            </span>
            <span className="sr-only">{spd.label}</span>
          </div>
        </>
      }
    />
  );
}
