import { formatContext } from './contextSnaps';
import type { RejectionReason } from './recommender';

export function rejectionLabel(reason: RejectionReason): string {
  switch (reason.type) {
    case 'no_quant_fits_ram':
      // Round toward the verdict: 16.04 GB must not print as "16.0" next to a 16 GB budget.
      return `Needs ≥${(Math.ceil(reason.minRamGB * 10) / 10).toFixed(1)} GB`;
    case 'too_slow':
      // Floor, so 9.6 tok/s against a 10 tok/s floor doesn't read "Max 10".
      return `Max ${reason.maxLowTps < 1 ? '<1' : Math.floor(reason.maxLowTps)} tok/s`;
    case 'context_too_short':
      return `Max ${formatContext(reason.maxContext)} ctx`;
    case 'excluded_dev':
      return 'Dev excluded';
  }
}
