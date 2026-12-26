import { describe, expect, test } from 'vitest';
import { DEFAULT_DEVICE_ID } from './config';
import {
  CATEGORY_LABELS,
  CUSTOM_DEVICE_ID,
  DEVICES,
  appleGpuFraction,
  gibToGB,
  usableMemoryGB,
  vramGB,
} from './devices';

describe('DEVICES', () => {
  test('ids are unique and never collide with the custom sentinel', () => {
    const ids = DEVICES.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain(CUSTOM_DEVICE_ID);
  });

  test('every preset sits in a labelled category, so the picker can group it', () => {
    for (const d of DEVICES) {
      expect(d.category).not.toBe('custom');
      expect(CATEGORY_LABELS[d.category as keyof typeof CATEGORY_LABELS]).toBeTruthy();
    }
  });

  test('bandwidth and fixed memory are positive', () => {
    for (const d of DEVICES) {
      expect(d.bandwidthGBps).toBeGreaterThan(0);
      if (d.memoryGB !== undefined) expect(d.memoryGB).toBeGreaterThan(0);
    }
  });

  test('unified-memory systems leave RAM user-set', () => {
    // Apple Silicon, DGX Spark and Strix Halo ship in several RAM sizes (or share it with
    // the OS), so a fixed memoryGB would lock the RAM input to the wrong value.
    for (const id of ['apple-m5-max', 'dgx-spark', 'ryzen-ai-max-395']) {
      expect(DEVICES.find((d) => d.id === id)?.memoryGB).toBeUndefined();
    }
    for (const d of DEVICES.filter((x) => x.unifiedMemory)) expect(d.memoryGB).toBeUndefined();
  });
});

describe('memory budget', () => {
  test('presets list VRAM in GiB; the budget is the decimal-GB byte count', () => {
    expect(gibToGB(24)).toBeCloseTo(25.769803776, 9);
    expect(vramGB({ memoryGB: 12 })).toBeCloseTo(12.884901888, 9);
    expect(vramGB({})).toBeUndefined();
    expect(usableMemoryGB({ memoryGB: 24, category: 'nvidia' }, 999)).toBeCloseTo(gibToGB(24), 9);
  });

  test('Apple Silicon: GPU can wire ~2/3 of RAM up to 36 GiB, 3/4 above', () => {
    expect(appleGpuFraction(16)).toBeCloseTo(2 / 3, 12);
    expect(appleGpuFraction(36)).toBeCloseTo(2 / 3, 12);
    expect(appleGpuFraction(48)).toBe(0.75);
    expect(usableMemoryGB({ category: 'apple' }, 16)).toBeCloseTo((gibToGB(16) * 2) / 3, 9);
    expect(usableMemoryGB({ category: 'apple' }, 128)).toBeCloseTo(gibToGB(128) * 0.75, 9);
  });

  test('system RAM and custom devices use all of it', () => {
    expect(usableMemoryGB({ category: 'system' }, 64)).toBeCloseTo(gibToGB(64), 9);
    expect(usableMemoryGB({ category: 'custom' }, 64)).toBeCloseTo(gibToGB(64), 9);
  });
});

describe('default device', () => {
  // App.tsx dereferences this lookup with `!`, so a typo would crash at runtime.
  test('is the entry-level Apple M5 preset', () => {
    const d = DEVICES.find((x) => x.id === DEFAULT_DEVICE_ID);
    expect(d?.id).toBe('apple-m5');
    expect(d?.category).toBe('apple');
  });
});
