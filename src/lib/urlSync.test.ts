import { describe, expect, test } from 'vitest';
import { INITIAL_STATE } from './appState';
import type { AppState } from './appState';
import { MAX_SERIES } from './config';
import { deserialize, serialize } from './urlSync';

function roundTrip(state: AppState): AppState {
  const params = serialize(state);
  const partial = deserialize(params);
  return {
    ...INITIAL_STATE,
    ...partial,
    profile: { ...INITIAL_STATE.profile, ...partial.profile },
    recommend: { ...INITIAL_STATE.recommend, ...partial.recommend },
    series: partial.series ?? INITIAL_STATE.series,
    view: partial.view ?? INITIAL_STATE.view,
  };
}

describe('urlSync — round-trip', () => {
  test('INITIAL_STATE round-trips correctly', () => {
    const result = roundTrip(INITIAL_STATE);
    expect(result.profile).toEqual(INITIAL_STATE.profile);
    expect(result.recommend.minTps).toBe(INITIAL_STATE.recommend.minTps);
    expect(result.recommend.excludedDevs).toEqual([]);
  });

  test('profile values round-trip', () => {
    const state: AppState = {
      ...INITIAL_STATE,
      profile: {
        ramGB: 64,
        contextLen: 65536, // not the default, so a dropped ctx would fail
        quantId: 'q6_k',
        kvCacheQuantId: 'q8_0',
        deviceId: 'ddr5-dual',
        customBandwidthGBps: 500,
      },
    };
    const result = roundTrip(state);
    expect(result.profile.ramGB).toBe(64);
    expect(result.profile.contextLen).toBe(65536);
    expect(result.profile.quantId).toBe('q6_k');
    expect(result.profile.kvCacheQuantId).toBe('q8_0');
    expect(result.profile.deviceId).toBe('ddr5-dual');
  });

  test('kvq is always written, auto included', () => {
    expect(serialize(INITIAL_STATE).get('kvq')).toBe('auto');
    expect(roundTrip(INITIAL_STATE).profile.kvCacheQuantId).toBe('auto');
  });

  test('an empty minTps param is ignored, not read as 0', () => {
    const st = deserialize(new URLSearchParams('minTps='));
    expect(st.recommend?.minTps).toBeUndefined();
  });

  test('non-default kvCacheQuantId round-trips via kvq param', () => {
    const state: AppState = {
      ...INITIAL_STATE,
      profile: { ...INITIAL_STATE.profile, kvCacheQuantId: 'q4_0' },
    };
    expect(serialize(state).get('kvq')).toBe('q4_0');
    expect(roundTrip(state).profile.kvCacheQuantId).toBe('q4_0');
  });

  test('explicit fp16 (now non-default) is preserved in URL', () => {
    // Now that auto is the default, an explicit FP16 selection must serialize.
    const state: AppState = {
      ...INITIAL_STATE,
      profile: { ...INITIAL_STATE.profile, kvCacheQuantId: 'fp16' },
    };
    expect(serialize(state).get('kvq')).toBe('fp16');
    expect(roundTrip(state).profile.kvCacheQuantId).toBe('fp16');
  });

  test('ram is kept on fixed-memory devices, so switching back to a Mac restores it', () => {
    const state: AppState = {
      ...INITIAL_STATE,
      profile: { ...INITIAL_STATE.profile, deviceId: 'rtx-4090', ramGB: 64 },
    };
    expect(serialize(state).get('ram')).toBe('64');
    expect(roundTrip(state).profile.ramGB).toBe(64);
  });

  test('custom device bw only serialized when deviceId=custom', () => {
    const withCustom: AppState = {
      ...INITIAL_STATE,
      profile: { ...INITIAL_STATE.profile, deviceId: 'custom', customBandwidthGBps: 250 },
    };
    expect(serialize(withCustom).get('bw')).toBe('250');

    const withRealDevice: AppState = {
      ...INITIAL_STATE,
      profile: { ...INITIAL_STATE.profile, deviceId: 'rtx-4090', customBandwidthGBps: 250 },
    };
    expect(serialize(withRealDevice).get('bw')).toBeNull();
  });

  test('recommend excludedDevs round-trip', () => {
    const state: AppState = {
      ...INITIAL_STATE,
      recommend: { ...INITIAL_STATE.recommend, minTps: 20, excludedDevs: ['Meta', 'Google'] },
    };
    const result = roundTrip(state);
    expect(result.recommend.minTps).toBe(20);
    expect(result.recommend.excludedDevs).toEqual(expect.arrayContaining(['Meta', 'Google']));
    expect(result.recommend.excludedDevs).toHaveLength(2);
  });

  test('empty excludedDevs omits excl param', () => {
    expect(serialize(INITIAL_STATE).get('excl')).toBeNull();
  });

  test('minTps is written even at its default, so bookmarks survive default changes', () => {
    expect(serialize(INITIAL_STATE).get('minTps')).toBe(String(INITIAL_STATE.recommend.minTps));
  });

  test('a calculator URL without minTps predates that and means the old default, 10', () => {
    const st = deserialize(new URLSearchParams('ram=16&ctx=8192&device=apple-m4'));
    expect(st.recommend?.minTps).toBe(10);
    // Before v0.10, GPU URLs had no ram.
    const gpu = deserialize(new URLSearchParams('ctx=8192&quant=q4_k_m&device=rtx-4090'));
    expect(gpu.recommend?.minTps).toBe(10);
  });

  test('a URL with no profile (e.g. bare / or ?view=charts) keeps the current default', () => {
    expect(deserialize(new URLSearchParams('')).recommend?.minTps).toBeUndefined();
    expect(deserialize(new URLSearchParams('view=charts')).recommend?.minTps).toBeUndefined();
  });

  test('non-default minTps round-trips', () => {
    const state: AppState = {
      ...INITIAL_STATE,
      recommend: { ...INITIAL_STATE.recommend, minTps: 25 },
    };
    expect(roundTrip(state).recommend.minTps).toBe(25);
  });

  test('legacy rexcl param is read as excludedDevs', () => {
    const params = new URLSearchParams('ram=32&rexcl=Mistral+AI');
    const partial = deserialize(params);
    expect(partial.recommend?.excludedDevs).toContain('Mistral AI');
  });

  test('invalid sort key from old browse URL is silently ignored', () => {
    const params = new URLSearchParams('ram=64&sort=speed-desc');
    const partial = deserialize(params);
    // 'sort' is a browse-era param — deserializer ignores unknown keys
    expect(partial.profile?.ramGB).toBe(64);
    expect(partial.recommend).toBeUndefined();
  });

  test('empty series omits charts param', () => {
    expect(serialize(INITIAL_STATE).get('charts')).toBeNull();
  });

  test('series list round-trips via charts param (when view=charts)', () => {
    const state: AppState = {
      ...INITIAL_STATE,
      view: 'charts',
      series: [
        {
          modelId: 'llama-3-1-8b',
          gpuId: 'rtx-3060-12gb',
          weightQuantId: 'q4_k_m',
          kvQuantId: 'fp16',
        },
        {
          modelId: 'llama-3-1-8b',
          gpuId: 'rtx-4070',
          weightQuantId: 'q4_k_m',
          kvQuantId: 'q4_0',
        },
      ],
    };
    const params = serialize(state);
    expect(params.get('charts')).toBe(
      'llama-3-1-8b:rtx-3060-12gb:q4_k_m:fp16,llama-3-1-8b:rtx-4070:q4_k_m:q4_0',
    );
    // Colour slots aren't in the URL; loaded series get them in URL order.
    expect(roundTrip(state).series).toEqual(state.series.map((x, i) => ({ ...x, colorSlot: i })));
  });

  test('charts param is capped at MAX_SERIES', () => {
    const tuples = ['fp16', 'q8_0', 'q4_0'].flatMap((kv) =>
      ['rtx-3060-12gb', 'rtx-4070', 'rtx-4090'].map((g) => `llama-3-1-8b:${g}:q4_k_m:${kv}`),
    );
    expect(tuples).toHaveLength(9);
    expect(deserialize(new URLSearchParams(`charts=${tuples.join(',')}`)).series).toHaveLength(
      MAX_SERIES,
    );
  });

  test('charts param drops tuples that reference unknown ids', () => {
    // Stale-link guard — a since-renamed model shouldn't break the page.
    const params = new URLSearchParams(
      'charts=llama-3-1-8b:rtx-3060-12gb:q4_k_m:fp16,phantom-model:rtx-3060-12gb:q4_k_m:fp16',
    );
    const partial = deserialize(params);
    expect(partial.series).toHaveLength(1);
    expect(partial.series?.[0].modelId).toBe('llama-3-1-8b');
  });

  test('duplicate charts tuples from a hand-edited URL collapse to one series', () => {
    const t = 'llama-3-1-8b:rtx-3060-12gb:q4_k_m:fp16';
    expect(deserialize(new URLSearchParams(`charts=${t},${t}`)).series).toHaveLength(1);
  });

  test('unknown quant / kvq / device ids are dropped, known and auto ids kept', () => {
    const bad = deserialize(new URLSearchParams('quant=bogus&kvq=q3&device=rtx-9999&ctx=8192'));
    expect(bad.profile?.quantId).toBe(INITIAL_STATE.profile.quantId);
    expect(bad.profile?.kvCacheQuantId).toBe(INITIAL_STATE.profile.kvCacheQuantId);
    expect(bad.profile?.deviceId).toBe(INITIAL_STATE.profile.deviceId);
    const good = deserialize(new URLSearchParams('quant=auto&kvq=q8_0&device=custom'));
    expect(good.profile?.quantId).toBe('auto');
    expect(good.profile?.kvCacheQuantId).toBe('q8_0');
    expect(good.profile?.deviceId).toBe('custom');
  });

  test('hand-edited numbers are clamped/snapped to what the controls can show', () => {
    const p = deserialize(
      new URLSearchParams('ram=1e9&ctx=5000&bw=1e9&device=custom&minTps=999&excl=Nope'),
    ).profile!;
    expect(p.ramGB).toBe(1024);
    expect(p.contextLen).toBe(4096);
    expect(p.customBandwidthGBps).toBe(20000);
    const r = deserialize(new URLSearchParams('minTps=999&excl=Nope,Meta')).recommend!;
    expect(r.minTps).toBe(100);
    expect(r.excludedDevs).toEqual(['Meta']);
    expect(deserialize(new URLSearchParams('ram=0.3')).profile?.ramGB).toBe(1);
  });

  test('malformed charts tuples are silently dropped', () => {
    const params = new URLSearchParams('charts=broken,llama-3-1-8b:rtx-3060-12gb:q4_k_m:fp16');
    const partial = deserialize(params);
    expect(partial.series).toHaveLength(1);
  });

  test('default view (calculator) is omitted from URL', () => {
    expect(serialize(INITIAL_STATE).get('view')).toBeNull();
  });

  test('non-default view round-trips via view param', () => {
    const onCharts: AppState = { ...INITIAL_STATE, view: 'charts' };
    expect(serialize(onCharts).get('view')).toBe('charts');
    expect(roundTrip(onCharts).view).toBe('charts');

    const onMethodology: AppState = { ...INITIAL_STATE, view: 'methodology' };
    expect(serialize(onMethodology).get('view')).toBe('methodology');
    expect(roundTrip(onMethodology).view).toBe('methodology');
  });

  test('on Charts view, calculator-only params are dropped from the URL', () => {
    const onCharts: AppState = {
      ...INITIAL_STATE,
      view: 'charts',
      profile: {
        ...INITIAL_STATE.profile,
        ramGB: 64,
        contextLen: 32768,
        quantId: 'q4_k_m',
        deviceId: 'rtx-4070',
        kvCacheQuantId: 'q4_0',
      },
      recommend: {
        ...INITIAL_STATE.recommend,
        minTps: 30,
        minQuantId: 'q2_k',
        excludedDevs: ['Meta'],
      },
    };
    const params = serialize(onCharts);
    // None of the calculator-state params should leak onto the Charts URL.
    expect(params.get('ram')).toBeNull();
    expect(params.get('ctx')).toBeNull();
    expect(params.get('quant')).toBeNull();
    expect(params.get('device')).toBeNull();
    expect(params.get('kvq')).toBeNull();
    expect(params.get('minTps')).toBeNull();
    expect(params.get('minq')).toBeNull();
    expect(params.get('excl')).toBeNull();
    // But the view itself, and the series list (if any), still appear.
    expect(params.get('view')).toBe('charts');
  });

  test('on Calculator view, calculator params are written as before', () => {
    const onCalc: AppState = {
      ...INITIAL_STATE,
      view: 'calculator',
      profile: { ...INITIAL_STATE.profile, ramGB: 64, contextLen: 32768 },
    };
    const params = serialize(onCalc);
    expect(params.get('ctx')).toBe('32768');
    expect(params.get('view')).toBeNull();
  });

  test('unknown view value is ignored', () => {
    const params = new URLSearchParams('view=garbage');
    expect(deserialize(params).view).toBeUndefined();
  });

  test('on Calculator, the charts series does NOT leak onto the URL', () => {
    // Each view owns a disjoint URL surface — toggling Charts→Calculator
    // produces a URL that's purely about the calculator.
    const onCalc: AppState = {
      ...INITIAL_STATE,
      view: 'calculator',
      series: [
        {
          modelId: 'llama-3-1-8b',
          gpuId: 'rtx-3060-12gb',
          weightQuantId: 'q4_k_m',
          kvQuantId: 'fp16',
        },
      ],
    };
    expect(serialize(onCalc).get('charts')).toBeNull();
  });

  test('on Methodology, neither calculator nor charts params leak', () => {
    const onMeth: AppState = {
      ...INITIAL_STATE,
      view: 'methodology',
      profile: { ...INITIAL_STATE.profile, ramGB: 64 },
      series: [
        {
          modelId: 'llama-3-1-8b',
          gpuId: 'rtx-3060-12gb',
          weightQuantId: 'q4_k_m',
          kvQuantId: 'fp16',
        },
      ],
    };
    const params = serialize(onMeth);
    expect(params.get('charts')).toBeNull();
    expect(params.get('ram')).toBeNull();
    expect(params.get('ctx')).toBeNull();
    expect(params.get('view')).toBe('methodology');
  });
});

describe('urlSync — quant floor (minq)', () => {
  test('default floor is omitted; a changed floor round-trips', () => {
    expect(serialize(INITIAL_STATE).get('minq')).toBeNull();
    const state: AppState = {
      ...INITIAL_STATE,
      recommend: { ...INITIAL_STATE.recommend, minQuantId: 'q3_k_m' },
    };
    expect(serialize(state).get('minq')).toBe('q3_k_m');
    expect(deserialize(serialize(state)).recommend?.minQuantId).toBe('q3_k_m');
  });

  test('an unknown or empty minq is ignored', () => {
    expect(deserialize(new URLSearchParams('minq=q1_tiny')).recommend?.minQuantId).toBeUndefined();
    expect(deserialize(new URLSearchParams('minq=')).recommend?.minQuantId).toBeUndefined();
  });
});
