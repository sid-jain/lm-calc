import { describe, expect, test } from 'vitest';
import {
  fmtBytes,
  fmtGB,
  fmtGBDown,
  fmtGBUp,
  fmtGBVsBudget,
  fmtLowTps,
  fmtTpsRange,
} from './format';

describe('fmtGB', () => {
  test('uses two decimals below 10', () => {
    expect(fmtGB(0.5)).toBe('0.50');
    expect(fmtGB(2.456)).toBe('2.46');
    expect(fmtGB(9.99)).toBe('9.99');
  });

  test('uses one decimal between 10 and 100', () => {
    expect(fmtGB(10)).toBe('10.0');
    expect(fmtGB(42.789)).toBe('42.8');
  });

  test('uses no decimals at 100 or above', () => {
    expect(fmtGB(100)).toBe('100');
    expect(fmtGB(362.5)).toBe('363');
  });

  test('a value that rounds up into the next step uses that step', () => {
    expect(fmtGB(9.996)).toBe('10.0');
    expect(fmtGB(99.96)).toBe('100');
  });
});

describe('fmtGBDown / fmtGBUp', () => {
  test("round toward the verdict at fmtGB's precision", () => {
    expect(fmtGBDown(11.453)).toBe('11.4');
    expect(fmtGBUp(11.453)).toBe('11.5');
    expect(fmtGBDown(4.719)).toBe('4.71');
    expect(fmtGBUp(4.711)).toBe('4.72');
    expect(fmtGBDown(362.9)).toBe('362');
    expect(fmtGBUp(362.1)).toBe('363');
  });

  test('values already on the grid are unchanged, despite float noise', () => {
    // 4.7 * 100 is 470.00000000000006 and 0.29 * 100 is 28.999999999999996.
    expect(fmtGBUp(4.7)).toBe('4.70');
    expect(fmtGBDown(0.29)).toBe('0.29');
    expect(fmtGBUp(16)).toBe('16.0');
    expect(fmtGBDown(16)).toBe('16.0');
  });

  test('rounding up across a precision step formats at the new step', () => {
    expect(fmtGBUp(9.995)).toBe('10.0');
    expect(fmtGBUp(99.95)).toBe('100');
    expect(fmtGBDown(99.99)).toBe('99.9');
  });
});

describe('fmtGBVsBudget', () => {
  test('a total never lands on the wrong side of the shown budget', () => {
    // Deterministic LCG so a failure is reproducible.
    let seed = 1;
    const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let i = 0; i < 20000; i++) {
      const budget = 0.5 + rand() * 300;
      // Totals within ±2% of the budget, where rounding can collide.
      const total = budget * (0.98 + rand() * 0.04);
      const shownBudget = Number(fmtGBDown(budget));
      const shownTotal = Number(fmtGBVsBudget(total, budget));
      if (total > budget) expect(shownTotal).toBeGreaterThan(shownBudget);
      else expect(shownTotal).toBeLessThanOrEqual(shownBudget);
    }
  });

  test('the over-budget case from the "Why not" table', () => {
    // 2/3 of 16 GiB is 11.45 GB; nearest rounding showed both as "11.5".
    expect(fmtGBDown(11.453)).toBe('11.4');
    expect(fmtGBVsBudget(11.48, 11.453)).toBe('11.5');
    expect(fmtGBVsBudget(11.44, 11.453)).toBe('11.4');
  });
});

describe('fmtTpsRange', () => {
  test('renders normal ranges', () => {
    expect(fmtTpsRange(42, 71)).toBe('42 - 71 tok/s');
  });

  test('clamps very-low low end to "<1"', () => {
    expect(fmtTpsRange(0.4, 5)).toBe('<1 - 5 tok/s');
  });

  test('returns "<1 tok/s" when both ends are sub-unit', () => {
    expect(fmtTpsRange(0.2, 0.5)).toBe('<1 tok/s');
  });

  test('rounds to integers: the low end down, the high end to nearest', () => {
    expect(fmtTpsRange(41.4, 68.9)).toBe('41 - 69 tok/s');
    expect(fmtTpsRange(15.65, 28.8)).toBe('15 - 29 tok/s');
  });

  test('the low end never reads above a minimum it missed', () => {
    expect(fmtLowTps(14.97)).toBe('14');
    expect(fmtLowTps(15)).toBe('15');
    expect(fmtLowTps(0.4)).toBe('<1');
  });
});

describe('fmtBytes', () => {
  test('GB scale', () => {
    expect(fmtBytes(2_500_000_000)).toBe('2.50 GB');
  });

  test('MB scale', () => {
    expect(fmtBytes(2_500_000)).toBe('2.5 MB');
  });

  test('KB scale', () => {
    expect(fmtBytes(2500)).toBe('2.5 KB');
  });

  test('raw bytes below 1000', () => {
    expect(fmtBytes(512)).toBe('512 B');
  });
});
