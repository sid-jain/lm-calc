import type { OptionReason } from './recommender';

// Short labels for the narrow Result column; the numbers are in the Memory and Worst tok/s
// columns. optionReasonTitle has the full wording for the tooltip.
export function optionReasonLabel(reason: OptionReason): string {
  switch (reason.type) {
    case 'over_budget':
      return 'Too big';
    case 'below_min_speed':
      return 'Too slow';
    case 'same_loss_slower':
      return 'Tied, slower';
  }
}

export function optionReasonTitle(reason: OptionReason): string {
  switch (reason.type) {
    case 'over_budget':
      return 'Needs more memory than the budget';
    case 'below_min_speed':
      return 'Worst-case speed (context full) is below Min speed';
    case 'same_loss_slower':
      return 'Same quality loss as the pick, but slower: speed breaks the tie';
  }
}
