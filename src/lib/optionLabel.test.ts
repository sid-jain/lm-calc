import { describe, expect, test } from 'vitest';
import { optionReasonLabel, optionReasonTitle } from './optionLabel';

describe('option labels', () => {
  test('name the constraint a combo missed, with a fuller tooltip', () => {
    expect(optionReasonLabel({ type: 'over_budget' })).toBe('Too big');
    expect(optionReasonLabel({ type: 'below_min_speed' })).toBe('Too slow');
    expect(optionReasonLabel({ type: 'same_loss_slower' })).toBe('Tied, slower');
    expect(optionReasonTitle({ type: 'below_min_speed' })).toMatch(/Min speed/);
  });
});
