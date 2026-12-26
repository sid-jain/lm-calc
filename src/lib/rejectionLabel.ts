import { formatContext } from './contextSnaps';
import { fmtLowTps } from './format';
import { QUANT_LEVELS } from './quants';
import type { RejectionReason } from './recommender';

export function rejectionLabel(reason: RejectionReason): string {
  switch (reason.type) {
    case 'no_quant_fits_ram':
      // Round toward the verdict: 16.04 GB must not print as "16.0" next to a 16 GB budget.
      return `Needs ≥${(Math.ceil(reason.minRamGB * 10) / 10).toFixed(1)} GB`;
    case 'too_slow':
      // Floored (fmtLowTps), so 9.6 tok/s against a 10 tok/s minimum doesn't read "Max 10".
      return `Max ${fmtLowTps(reason.maxLowTps)} tok/s`;
    case 'context_too_short':
      return `Max ${formatContext(reason.maxContext)} ctx`;
    case 'excluded_dev':
      return 'Dev excluded';
    case 'fits_below_floor':
      // "Works", not "Fits": the failure may be speed alone (it already fits in memory).
      return `Works at ${QUANT_LEVELS.find((q) => q.id === reason.fitsQuantId)?.name ?? reason.fitsQuantId}`;
  }
}
