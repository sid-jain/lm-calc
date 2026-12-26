import { describe, expect, test } from 'vitest';
import { INITIAL_STATE, reducer, withColorSlots } from './appState';
import { MAX_SERIES } from './config';

describe('appState reducer — developer filter', () => {
  test('SET_EXCLUDED_DEVS replaces the excluded list', () => {
    const next = reducer(INITIAL_STATE, {
      type: 'SET_EXCLUDED_DEVS',
      devs: ['Google', 'Mistral AI', 'Alibaba'],
    });
    expect(next.recommend.excludedDevs).toEqual(['Google', 'Mistral AI', 'Alibaba']);
  });

  test('SET_EXCLUDED_DEVS overwrites prior selection', () => {
    const seeded = reducer(INITIAL_STATE, { type: 'SET_EXCLUDED_DEVS', devs: ['Meta'] });
    const next = reducer(seeded, { type: 'SET_EXCLUDED_DEVS', devs: ['Google'] });
    expect(next.recommend.excludedDevs).toEqual(['Google']);
  });

  test('SET_EXCLUDED_DEVS with empty array clears the filter', () => {
    const seeded = reducer(INITIAL_STATE, {
      type: 'SET_EXCLUDED_DEVS',
      devs: ['A', 'B', 'C'],
    });
    const next = reducer(seeded, { type: 'SET_EXCLUDED_DEVS', devs: [] });
    expect(next.recommend.excludedDevs).toEqual([]);
  });
});

describe('appState reducer — chart series', () => {
  const mk = (gpuId: string) => ({
    modelId: 'llama-3-1-8b',
    gpuId,
    weightQuantId: 'q4_k_m',
    kvQuantId: 'fp16',
  });

  test('colour slots survive removing an earlier series, and freed slots are reused', () => {
    let st = INITIAL_STATE;
    for (const g of ['a', 'b', 'c']) st = reducer(st, { type: 'ADD_SERIES', series: mk(g) });
    expect(st.series.map((s) => s.colorSlot)).toEqual([0, 1, 2]);
    st = reducer(st, { type: 'REMOVE_SERIES', index: 0 });
    expect(st.series.map((s) => s.colorSlot)).toEqual([1, 2]);
    st = reducer(st, { type: 'ADD_SERIES', series: mk('d') });
    expect(st.series.map((s) => s.colorSlot)).toEqual([1, 2, 0]);
  });

  test('ADD_SERIES stops at MAX_SERIES', () => {
    let st = INITIAL_STATE;
    for (let i = 0; i < MAX_SERIES + 2; i++) {
      st = reducer(st, { type: 'ADD_SERIES', series: mk(`g${i}`) });
    }
    expect(st.series).toHaveLength(MAX_SERIES);
  });

  test('withColorSlots keeps existing slots and fills gaps', () => {
    const out = withColorSlots([{ ...mk('a'), colorSlot: 1 }, mk('b'), mk('c')]);
    expect(out.map((s) => s.colorSlot)).toEqual([1, 0, 2]);
  });
});

describe('appState reducer — HYDRATE (browser Back/Forward)', () => {
  const custom = reducer(INITIAL_STATE, { type: 'SET_RAM', ramGB: 64 });

  test('a Charts/Methodology URL keeps the in-session calculator settings', () => {
    const st = reducer(custom, {
      type: 'HYDRATE',
      partial: { view: 'charts' },
      keepCalculator: true,
    });
    expect(st.view).toBe('charts');
    expect(st.profile.ramGB).toBe(64);
  });

  test('a calculator URL rebuilds from defaults plus the URL', () => {
    const st = reducer(custom, { type: 'HYDRATE', partial: { view: 'calculator' } });
    expect(st.profile.ramGB).toBe(INITIAL_STATE.profile.ramGB);
  });
});

describe('appState reducer — HYDRATE keeps the chart series across Back/Forward', () => {
  const mk = (gpuId: string) => ({
    modelId: 'llama-3-1-8b',
    gpuId,
    weightQuantId: 'q4_k_m',
    kvQuantId: 'fp16',
  });
  const withSeries = (gpus: string[]) =>
    gpus.reduce((st, g) => reducer(st, { type: 'ADD_SERIES', series: mk(g) }), INITIAL_STATE);

  test('a Calculator/Methodology URL (no charts param) keeps the in-session list', () => {
    const st = withSeries(['a', 'b']);
    const back = reducer(st, { type: 'HYDRATE', partial: { view: 'calculator' } });
    expect(back.series).toEqual(st.series);
    const meth = reducer(st, {
      type: 'HYDRATE',
      partial: { view: 'methodology' },
      keepCalculator: true,
    });
    expect(meth.series).toEqual(st.series);
  });

  test('series reloaded from a Charts URL keep their colour slots', () => {
    let st = withSeries(['a', 'b', 'c']);
    st = reducer(st, { type: 'REMOVE_SERIES', index: 0 }); // b=1, c=2 remain
    const back = reducer(st, {
      type: 'HYDRATE',
      partial: { view: 'charts', series: [mk('b'), mk('c')] },
      keepCalculator: true,
    });
    expect(back.series.map((s) => s.colorSlot)).toEqual([1, 2]);
  });

  test('a Charts URL with no series empties the list', () => {
    const st = withSeries(['a']);
    const back = reducer(st, {
      type: 'HYDRATE',
      partial: { view: 'charts' },
      keepCalculator: true,
    });
    expect(back.series).toEqual([]);
  });
});

describe('appState reducer — quant floor', () => {
  test('defaults to Q4_K_M and SET_MIN_QUANT replaces it', () => {
    expect(INITIAL_STATE.recommend.minQuantId).toBe('q4_k_m');
    const st = reducer(INITIAL_STATE, { type: 'SET_MIN_QUANT', quantId: 'q2_k' });
    expect(st.recommend.minQuantId).toBe('q2_k');
  });
});

describe('appState — calculator defaults', () => {
  test('defaults: Apple M5, 16 GiB, 32K context, 15 tok/s, Auto weight and KV quants', () => {
    expect(INITIAL_STATE.profile).toMatchObject({
      deviceId: 'apple-m5',
      ramGB: 16,
      contextLen: 32768,
      quantId: 'auto',
      kvCacheQuantId: 'auto',
    });
    expect(INITIAL_STATE.recommend.minTps).toBe(15);
  });
});
