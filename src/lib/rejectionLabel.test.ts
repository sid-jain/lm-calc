import { describe, expect, test } from 'vitest';
import { rejectionLabel } from './rejectionLabel';

describe('rejectionLabel', () => {
  test('no_quant_fits_ram shows the minimum required RAM', () => {
    // Rounded up, so the label never reads at-or-below a budget it exceeds.
    expect(rejectionLabel({ type: 'no_quant_fits_ram', minRamGB: 16.42 })).toBe('Needs ≥16.5 GB');
    expect(rejectionLabel({ type: 'no_quant_fits_ram', minRamGB: 16.04 })).toBe('Needs ≥16.1 GB');
    expect(rejectionLabel({ type: 'no_quant_fits_ram', minRamGB: 16 })).toBe('Needs ≥16.0 GB');
    expect(rejectionLabel({ type: 'no_quant_fits_ram', minRamGB: 5.231 })).toBe('Needs ≥5.24 GB');
    expect(rejectionLabel({ type: 'no_quant_fits_ram', minRamGB: 140.2 })).toBe('Needs ≥141 GB');
  });

  test('too_slow floors tps to an integer when ≥ 1', () => {
    // Rounded down, so 9.6 against a 10 tok/s floor doesn't read "Max 10".
    expect(rejectionLabel({ type: 'too_slow', maxLowTps: 11.6 })).toBe('Max 11 tok/s');
    expect(rejectionLabel({ type: 'too_slow', maxLowTps: 9.6 })).toBe('Max 9 tok/s');
  });

  test('too_slow shows "<1" when sub-unit', () => {
    expect(rejectionLabel({ type: 'too_slow', maxLowTps: 0.4 })).toBe('Max <1 tok/s');
  });

  test('context_too_short uses formatted context', () => {
    expect(rejectionLabel({ type: 'context_too_short', maxContext: 4096 })).toBe('Max 4K ctx');
  });

  test('excluded_dev returns the static label', () => {
    expect(rejectionLabel({ type: 'excluded_dev' })).toBe('Dev excluded');
  });

  test('fits_below_floor names the quant it would match at', () => {
    expect(rejectionLabel({ type: 'fits_below_floor', fitsQuantId: 'q3_k_m' })).toBe(
      'Works at Q3_K_M',
    );
  });
});
