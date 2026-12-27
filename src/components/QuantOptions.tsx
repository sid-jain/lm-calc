import { useId } from 'react';
import { fmtGBDown, fmtGBUp, fmtLowTps } from '../lib/format';
import { optionReasonLabel, optionReasonTitle } from '../lib/optionLabel';
import type { QuantOption } from '../lib/recommender';

interface Props {
  options: QuantOption[];
}

const overBudget = (o: QuantOption) => o.reasons.some((r) => r.type === 'over_budget');

// "Why not a higher-quality quant?" for a match: the pick and every combo Auto tried that
// was at least as good on quality, with why each lost. Hidden when nothing beat or tied
// the pick (e.g. it's lossless, or both quants are locked).
export function QuantOptions({ options }: Props): JSX.Element | null {
  const headingId = useId();
  if (options.length <= 1) return null;
  const anyOptimistic = options.some((o) => o.speedOptimistic);
  return (
    <div className="border-t border-slate-100 bg-slate-50 px-3 pb-3 text-sm dark:border-slate-800 dark:bg-slate-900/40">
      <h5 id={headingId} className="pt-3 text-xs font-semibold text-slate-600 dark:text-slate-300">
        Why not a higher-quality quant?
      </h5>
      <div className="mt-1 overflow-x-auto">
        <table aria-labelledby={headingId} className="text-left text-xs tabular-nums">
          <thead className="text-slate-500 dark:text-slate-400">
            <tr>
              <th scope="col" className="py-1 pr-2 sm:pr-3 font-normal">
                <span className="whitespace-nowrap">Weights / KV</span>
              </th>
              <th
                scope="col"
                className="py-1 pr-2 sm:pr-3 text-right font-normal"
                title="Joint quality loss (lower is better)"
              >
                Loss
              </th>
              <th scope="col" className="py-1 pr-2 sm:pr-3 text-right font-normal">
                Memory
              </th>
              <th
                scope="col"
                className="py-1 pr-2 sm:pr-3 text-right font-normal"
                title="Worst case: context full, low end of the range. This is what Min speed checks."
              >
                Worst tok/s
              </th>
              <th scope="col" className="py-1 font-normal">
                Result
              </th>
            </tr>
          </thead>
          <tbody className="text-slate-700 dark:text-slate-300">
            {options.map((o) => (
              <tr
                key={`${o.quant.id}/${o.kvQuant.id}`}
                className={o.chosen ? 'font-semibold text-slate-900 dark:text-slate-100' : ''}
              >
                <th
                  scope="row"
                  className={`whitespace-nowrap py-0.5 pr-2 sm:pr-3 ${o.chosen ? 'font-semibold' : 'font-normal'}`}
                >
                  {o.quant.name} / {o.kvQuant.name}
                </th>
                <td className="py-0.5 pr-2 sm:pr-3 text-right">{o.loss.toFixed(3)}</td>
                {/* Rounded toward the verdict like the Total line above and the budget hint
                    (see fmtGBDown), so a Too big row never shows a number within the budget.
                    Worst tok/s is floored: Min speed checks exactly that number. */}
                <td className="whitespace-nowrap py-0.5 pr-2 sm:pr-3 text-right">
                  {`${overBudget(o) ? fmtGBUp(o.estimate.totalGB) : fmtGBDown(o.estimate.totalGB)} GB`}
                </td>
                <td className="whitespace-nowrap py-0.5 pr-2 sm:pr-3 text-right">
                  {fmtLowTps(o.speed.lowTps)}
                  {o.speedOptimistic && (
                    <>
                      <span
                        aria-hidden="true"
                        title="Quantized KV past 16K: likely slower than shown"
                      >
                        *
                      </span>
                      <span className="sr-only"> (likely slower than shown)</span>
                    </>
                  )}
                </td>
                <td
                  className={`py-0.5 ${o.chosen ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}`}
                >
                  {o.chosen
                    ? 'Chosen'
                    : o.reasons.map((r, i) => (
                        <span key={r.type} title={optionReasonTitle(r)}>
                          {i > 0 && ' · '}
                          {optionReasonLabel(r)}
                        </span>
                      ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
        Worst tok/s is the low end with the context full, the number Min speed checks.
        {anyOptimistic &&
          ' * Quantized KV above 16K context is compute-bound, so real speed is likely lower.'}
      </p>
    </div>
  );
}
