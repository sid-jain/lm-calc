import { FIT_STYLES } from '../lib/fitStyle';
import { decodeTokensPerSecond, estimateMemory } from '../lib/memory';
import type { RejectedRecommendation, RejectionReason } from '../lib/recommender';
import { rejectionLabel } from '../lib/rejectionLabel';
import { RowShell } from './RowShell';

const REJECTION_TONES: Record<RejectionReason['type'], string> = {
  no_quant_fits_ram: FIT_STYLES.over.tone, // rose  — hard RAM blocker
  too_slow: 'text-amber-600 dark:text-amber-400', // amber — speed threshold miss
  context_too_short: 'text-sky-600 dark:text-sky-400', // sky   — model ctx capability
  excluded_dev: 'text-slate-400 dark:text-slate-500', // slate — user filter choice
  fits_below_floor: 'text-emerald-700 dark:text-emerald-400', // hint — lower the quant floor
};

interface Props extends RejectedRecommendation {
  contextLen: number;
  ramGB: number;
  bandwidthGBps: number;
}

export function RejectedRow({
  model,
  filterReasons,
  hardwareReasons,
  contextLen,
  ramGB,
  bandwidthGBps,
  probedQuant,
  probedKv,
}: Props): JSX.Element {
  const reasons: RejectionReason[] = [...filterReasons, ...hardwareReasons];

  // Details use the combo the recommender probed (cheapest allowed weight quant — the
  // locked one, or the quant floor — and the cheapest KV candidate), so the panel's
  // total matches the "Needs ≥X GB" label. Calculations clamp context to the model's max.
  const detailQuant = probedQuant;
  const kvQuant = probedKv;
  const effectiveContext = Math.min(contextLen, model.arch.maxContext);
  const estimate = estimateMemory(model, detailQuant, effectiveContext, kvQuant);
  const speed = decodeTokensPerSecond(model, detailQuant, effectiveContext, bandwidthGBps, kvQuant);

  return (
    <RowShell
      model={model}
      quant={detailQuant}
      kvQuant={kvQuant}
      contextLen={contextLen}
      estimate={estimate}
      speed={speed}
      budgetGB={ramGB}
      muted
      rightSlot={
        <>
          {reasons.map((reason) => (
            <div key={reason.type} className={`text-sm ${REJECTION_TONES[reason.type]}`}>
              {rejectionLabel(reason)}
            </div>
          ))}
        </>
      }
    />
  );
}
