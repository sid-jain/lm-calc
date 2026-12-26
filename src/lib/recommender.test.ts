import { describe, expect, test } from 'vitest';
import { QUANT_LEVELS } from './quants';
import {
  type Constraints,
  compareMatches,
  explainPick,
  recommend,
  type Recommendation,
} from './recommender';
import { KV_CACHE_QUANT_LEVELS } from './kvCacheQuants';
import { decodeTokensPerSecond, estimateMemory } from './memory';
import type { Model } from './types';

const LLAMA_3_1_8B: Model = {
  id: 'llama-3-1-8b',
  displayName: 'Llama 3.1 8B',
  developer: 'Meta',
  hfRepo: 'meta-llama/Llama-3.1-8B',
  params: 8.03,
  isMoE: false,
  activeParams: null,
  arch: {
    layers: 32,
    attnHeads: 32,
    kvHeads: 8,
    headDim: 128,
    hiddenSize: 4096,
    vocabSize: 128256,
    tiedEmbeddings: false,
    maxContext: 131072,
    attentionType: 'gqa',
    slidingWindowSize: null,
    fullAttentionRatio: null,
    kvLoraRank: null,
    qkRopeHeadDim: null,
  },
};

const MIXTRAL_8X7B: Model = {
  id: 'mixtral-8x7b-v0-1',
  displayName: 'Mixtral 8x7B v0.1',
  developer: 'Mistral AI',
  hfRepo: 'mistralai/Mixtral-8x7B-v0.1',
  params: 46.703,
  isMoE: true,
  activeParams: 12.88,
  arch: {
    layers: 32,
    attnHeads: 32,
    kvHeads: 8,
    headDim: 128,
    hiddenSize: 4096,
    vocabSize: 32000,
    tiedEmbeddings: false,
    maxContext: 32768,
    attentionType: 'gqa',
    slidingWindowSize: null,
    fullAttentionRatio: null,
    kvLoraRank: null,
    qkRopeHeadDim: null,
  },
};

// 120 GB/s is chosen so that Q5_K_M just misses 10 tok/s lowTps (~8.85) while
// Q4_K_M clears it (~10.13), making Q4_K_M the highest-quality passing quant.
const BW_120 = 120;

describe('recommend — basic selection', () => {
  test('16 GB / 8k ctx / 10 tps at 120 GB/s recommends Llama-3.1-8B at Q4_K_M, not Q2_K', () => {
    const { matches } = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ramGB: 16,
      minContextLen: 8192,
      minTps: 10,
      bandwidthGBps: BW_120,
      lockQuantId: null,
      excludedDevs: new Set(),
    });
    expect(matches).toHaveLength(1);
    expect(matches[0].model.id).toBe('llama-3-1-8b');
    expect(matches[0].quant.id).toBe('q4_k_m');
    expect(matches[0].quant.id).not.toBe('q2_k');
  });

  test('minTps higher than any 8B can deliver at 50 GB/s: no matches, rejected as too_slow', () => {
    // At 50 GB/s with FP16 KV, Llama 3.1 8B Q2_K lowTps ≈ 5.6 tok/s — below minTps=6.
    // We lock kv to fp16 because the auto-KV walk would pick Q4 KV at the cheapest
    // weight, making the cheapest combo faster than this test's intended threshold.
    const { matches, rejected } = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ramGB: 16,
      minContextLen: 8192,
      minTps: 6,
      bandwidthGBps: 50,
      lockQuantId: null,
      kvCacheQuantId: 'fp16',
      excludedDevs: new Set(),
    });
    expect(matches).toHaveLength(0);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].hardwareReasons.map((r) => r.type)).toContain('too_slow');
  });
});

describe('recommend — lockQuantId', () => {
  test('lockQuantId=q4_k_m returns only Q4_K_M-quanted matches', () => {
    const { matches } = recommend([LLAMA_3_1_8B, MIXTRAL_8X7B], QUANT_LEVELS, {
      ramGB: 64,
      minContextLen: 8192,
      minTps: 5,
      bandwidthGBps: 200,
      lockQuantId: 'q4_k_m',
      excludedDevs: new Set(),
    });
    expect(matches.length).toBeGreaterThan(0);
    for (const r of matches) {
      expect(r.quant.id).toBe('q4_k_m');
    }
  });
});

describe('recommend — MoE', () => {
  test('Mixtral-8x7B appears when total params fit RAM, uses active params for speed', () => {
    // At Q2_K: total weights = 46.703 * 0.419 ≈ 19.57 GB, total ≈ 21.14 GB — fits in 32 GB.
    // Speed uses activeParams=12.88, giving ~11.6 lowTps at 150 GB/s > minTps=5.
    const { matches } = recommend([MIXTRAL_8X7B], QUANT_LEVELS, {
      ramGB: 32,
      minContextLen: 8192,
      minTps: 5,
      bandwidthGBps: 150,
      lockQuantId: null,
      excludedDevs: new Set(),
    });
    expect(matches.length).toBeGreaterThan(0);
    const rec = matches[0];
    expect(rec.model.id).toBe('mixtral-8x7b-v0-1');
    expect(rec.estimate.weightsGB).toBeGreaterThan(
      rec.model.activeParams! * rec.quant.bytesPerParam,
    );
    expect(rec.speed.lowTps).toBeGreaterThan(5);
  });

  test('Mixtral-8x7B rejected as no_quant_fits_ram when budget is too small', () => {
    // 20 GB is not enough for Mixtral at any quant (Q2_K needs ~21.1 GB)
    const { matches, rejected } = recommend([MIXTRAL_8X7B], QUANT_LEVELS, {
      ramGB: 20,
      minContextLen: 8192,
      minTps: 1,
      bandwidthGBps: 150,
      lockQuantId: null,
      excludedDevs: new Set(),
    });
    expect(matches).toHaveLength(0);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].hardwareReasons.map((r) => r.type)).toContain('no_quant_fits_ram');
  });
});

describe('recommend — KV cache quant', () => {
  test('Q4 KV reduces RAM use vs FP16 — long-context model that overflows at FP16 fits at Q4', () => {
    // Llama 3.1 8B at Q4_K_M, 131072 ctx:
    //   weights ≈ 4.85 GB, FP16 KV ≈ 17.18 GB, total ≈ 22.53 GB
    //   Q4 KV ≈ 4.83 GB, total ≈ 10.18 GB
    // RAM budget 12 GB, lockQuantId=q4_k_m: rejects under FP16, accepts under Q4.
    const baseConstraints = {
      ramGB: 12,
      minContextLen: 131072,
      minTps: 0,
      bandwidthGBps: 200,
      lockQuantId: 'q4_k_m',
      excludedDevs: new Set<string>(),
    };
    const fp16 = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ...baseConstraints,
      kvCacheQuantId: 'fp16',
    });
    expect(fp16.matches).toHaveLength(0);
    expect(fp16.rejected[0].hardwareReasons.map((r) => r.type)).toContain('no_quant_fits_ram');

    const q4 = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ...baseConstraints,
      kvCacheQuantId: 'q4_0',
    });
    expect(q4.matches).toHaveLength(1);
    expect(q4.matches[0].kvQuant.id).toBe('q4_0');
  });

  test('omitting kvCacheQuantId is auto: picks FP16 when RAM permits', () => {
    // Plenty of RAM at 8K ctx — auto-KV walk hits FP16 first and stops.
    const c = {
      ramGB: 32,
      minContextLen: 8192,
      minTps: 0,
      bandwidthGBps: 200,
      lockQuantId: null,
      excludedDevs: new Set<string>(),
    };
    const dflt = recommend([LLAMA_3_1_8B], QUANT_LEVELS, c);
    const fp16 = recommend([LLAMA_3_1_8B], QUANT_LEVELS, { ...c, kvCacheQuantId: 'fp16' });
    expect(dflt.matches[0].estimate.totalGB).toBeCloseTo(fp16.matches[0].estimate.totalGB, 9);
    expect(dflt.matches[0].kvQuant.id).toBe('fp16');
  });

  test("'auto' kvCacheQuantId behaves identically to omitting it", () => {
    const c = {
      ramGB: 32,
      minContextLen: 8192,
      minTps: 0,
      bandwidthGBps: 200,
      lockQuantId: null,
      excludedDevs: new Set<string>(),
    };
    const auto = recommend([LLAMA_3_1_8B], QUANT_LEVELS, { ...c, kvCacheQuantId: 'auto' });
    const omitted = recommend([LLAMA_3_1_8B], QUANT_LEVELS, c);
    expect(auto.matches[0].kvQuant.id).toBe(omitted.matches[0].kvQuant.id);
    expect(auto.matches[0].quant.id).toBe(omitted.matches[0].quant.id);
  });

  test('auto KV downgrades to Q4 when FP16 and Q8 KV both overflow', () => {
    // Llama 3.1 8B, lockQuantId=q4_k_m, 128K ctx, RAM=12 GB:
    //   FP16 KV: 4.85 + 17.18 + 0.5 ≈ 22.53 GB  (overflows 12 GB)
    //   Q8 KV:   4.85 +  9.13 + 0.5 ≈ 14.48 GB  (still overflows 12 GB)
    //   Q4 KV:   4.85 +  4.83 + 0.5 ≈ 10.18 GB  (fits, joint loss 0.10)
    // Joint-loss scoring enumerates all three and picks Q4 (the only one that fits).
    const { matches } = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ramGB: 12,
      minContextLen: 131072,
      minTps: 0,
      bandwidthGBps: 200,
      lockQuantId: 'q4_k_m',
      kvCacheQuantId: 'auto',
      excludedDevs: new Set(),
    });
    expect(matches).toHaveLength(1);
    expect(matches[0].kvQuant.id).toBe('q4_0');
    expect(matches[0].quant.id).toBe('q4_k_m');
  });

  test('auto KV downgrades to Q8 when FP16 KV would not fit but Q8 does', () => {
    // Pick a budget squarely between the FP16 and Q8 totals from the previous test:
    //   FP16: ~22.53 GB, Q8: ~14.48 GB. Budget=18 GB rejects FP16, accepts Q8.
    const { matches } = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ramGB: 18,
      minContextLen: 131072,
      minTps: 0,
      bandwidthGBps: 200,
      lockQuantId: 'q4_k_m',
      kvCacheQuantId: 'auto',
      excludedDevs: new Set(),
    });
    expect(matches).toHaveLength(1);
    expect(matches[0].kvQuant.id).toBe('q8_0');
  });

  test('auto KV + auto weight at 32 GB / 8K ctx: picks FP16 weights + FP16 KV (lowest loss)', () => {
    // Plenty of headroom — Q8_0 / Q6_K / FP16 weights all fit, KV at any tier fits.
    // Joint-loss scoring picks FP16 weights + FP16 KV (loss 0). FP32 weights would
    // tie on quality but barely overflow at this RAM (8.03 × 4 = 32.12 GB, plus KV).
    const { matches } = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ramGB: 32,
      minContextLen: 8192,
      minTps: 0,
      bandwidthGBps: 200,
      lockQuantId: null,
      kvCacheQuantId: 'auto',
      excludedDevs: new Set(),
    });
    expect(matches[0].kvQuant.id).toBe('fp16');
    expect(matches[0].quant.id).toBe('fp16');
  });

  test('joint-loss scoring picks Q8_0+Q8 over Q3_K_M+FP16 when both fit', () => {
    // Llama 3.1 8B at 128K ctx, RAM=22 GB:
    //   Q4_K_M+FP16 = 22.53 GB → just over
    //   Q4_0+FP16   = 22.20 GB → just over
    //   Q3_K_M+FP16 = 21.61 GB → fits, weight loss 0.15
    //   Q8_0+Q8     = 18.16 GB → fits, joint loss 0.01  ← winner
    // The pre-fix walk (outer KV / inner weight / first-fit) picked Q3_K_M+FP16 — it
    // never compared across the KV axis. Joint-loss scoring picks Q8_0+Q8: better
    // weight precision *and* near-lossless KV, with a smaller total than Q3_K_M+FP16.
    const { matches } = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ramGB: 22,
      minContextLen: 131072,
      minTps: 0,
      bandwidthGBps: 1000,
      lockQuantId: null,
      kvCacheQuantId: 'auto',
      excludedDevs: new Set(),
    });
    expect(matches).toHaveLength(1);
    expect(matches[0].quant.id).toBe('q8_0');
    expect(matches[0].kvQuant.id).toBe('q8_0');
  });

  test('joint-loss scoring picks Q4_K_M+Q8 over Q3_K_M+FP16 at a tight budget', () => {
    // Same selection logic as the user-reported Qwen 3.6 27B / RTX 3090 Ti case,
    // exercised against the existing Mixtral fixture (different arch, same shape:
    // a budget where the higher weight tier only fits once KV drops to Q8).
    //
    // Mixtral 46.703B at 32K ctx (32 layers, 8 kv_heads, 128 head_dim):
    //   FP16 KV per token = 32 × 2 × 8 × 128 × 32768 × 2 / 1e9 = 4.295 GB
    //   Q8_0 KV ≈ 2.281 GB,  Q4_0 KV ≈ 1.208 GB
    //   Q4_K_M weights = 28.21 GB → +FP16 KV + 0.75 overhead = 33.25; +Q8 KV = 31.24
    //   Q3_K_M weights = 22.84 GB → +FP16 KV + 0.75 overhead = 27.89
    //   Budget=32 GB rejects Q4_K_M+FP16 (33.25), accepts Q4_K_M+Q8 (31.24) and Q3_K_M+FP16 (27.89).
    // Joint loss: Q4_K_M+Q8 = 0.045, Q3_K_M+FP16 = 0.15 → Q4_K_M+Q8 wins.
    const { matches } = recommend([MIXTRAL_8X7B], QUANT_LEVELS, {
      ramGB: 32,
      minContextLen: 32768,
      minTps: 0,
      bandwidthGBps: 1000,
      lockQuantId: null,
      kvCacheQuantId: 'auto',
      excludedDevs: new Set(),
    });
    expect(matches).toHaveLength(1);
    expect(matches[0].quant.id).toBe('q4_k_m');
    expect(matches[0].kvQuant.id).toBe('q8_0');
  });
});

describe('recommend — cross-model ranking', () => {
  test('biggest model ranks first, even when a smaller one runs lossless', () => {
    // 32 GB / 8K ctx — both fit:
    //   Llama 3.1 8B  → FP16 weights + FP16 KV  (joint loss 0)
    //   Mixtral 8x7B  → Q4_K_M weights + FP16 KV (joint loss 0.04)
    // Mixtral has ~6x the params, so it leads: the list answers "what's the most capable
    // model I can run", and each row still shows its own best quant.
    const { matches } = recommend([LLAMA_3_1_8B, MIXTRAL_8X7B], QUANT_LEVELS, {
      ramGB: 32,
      minContextLen: 8192,
      minTps: 0,
      bandwidthGBps: 200,
      lockQuantId: null,
      excludedDevs: new Set(),
    });
    expect(matches.map((m) => m.model.id)).toEqual(['mixtral-8x7b-v0-1', 'llama-3-1-8b']);
    expect(matches[1].quant.id).toBe('fp16');
  });

  test('a tiny model on a fast GPU does not outrank a bigger one', () => {
    const tiny: Model = { ...LLAMA_3_1_8B, id: 'tiny', params: 0.494 };
    const { matches } = recommend([tiny, LLAMA_3_1_8B], QUANT_LEVELS, {
      ramGB: 64,
      minContextLen: 8192,
      minTps: 0,
      bandwidthGBps: 1008,
      lockQuantId: null,
      kvCacheQuantId: 'auto',
      excludedDevs: new Set(),
    });
    expect(matches[0].model.id).toBe('llama-3-1-8b');
  });

  test('same size → lower joint loss wins, then faster', () => {
    const a: Model = { ...LLAMA_3_1_8B, id: 'a' };
    const b: Model = { ...LLAMA_3_1_8B, id: 'b', arch: { ...LLAMA_3_1_8B.arch, kvHeads: 32 } };
    // b's 4x KV makes it slower at the same quant; loss ties at the lock.
    const { matches } = recommend([b, a], QUANT_LEVELS, {
      ramGB: 64,
      minContextLen: 8192,
      minTps: 0,
      bandwidthGBps: 200,
      lockQuantId: 'q4_k_m',
      kvCacheQuantId: 'fp16',
      excludedDevs: new Set(),
    });
    expect(matches.map((m) => m.model.id)).toEqual(['a', 'b']);
  });

  test('compareMatches: at equal params, lower joint loss beats higher speed', () => {
    const [q8, q4] = ['q8_0', 'q4_k_m'].map((id) => QUANT_LEVELS.find((q) => q.id === id)!);
    const kv = KV_CACHE_QUANT_LEVELS[0];
    const rec = (id: string, quant: typeof q8, lowTps: number): Recommendation =>
      ({
        model: { ...LLAMA_3_1_8B, id },
        quant,
        kvQuant: kv,
        speed: { lowTps },
      }) as unknown as Recommendation;
    const precise = rec('precise', q8, 10);
    const fast = rec('fast', q4, 50);
    expect([fast, precise].sort(compareMatches).map((r) => r.model.id)).toEqual([
      'precise',
      'fast',
    ]);
    // Equal loss → faster first.
    expect([rec('slow', q4, 10), fast].sort(compareMatches)[0].model.id).toBe('fast');
  });

  test('quality-loss step dominates speed even at high bandwidth', () => {
    // Locked weight = q4_k_m, auto KV. Three combos:
    //   Q4_K_M + FP16 KV: loss 0.04, slowest
    //   Q4_K_M + Q8   KV: loss 0.045, faster
    //   Q4_K_M + Q4   KV: loss 0.10, fastest
    // At 1000 GB/s the speed gaps are sizable (~10+ tok/s between tiers), but the
    // per-model pick is lowest loss whenever it fits. Picks FP16 KV.
    const { matches } = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ramGB: 64,
      minContextLen: 8192,
      minTps: 0,
      bandwidthGBps: 1000,
      lockQuantId: 'q4_k_m',
      kvCacheQuantId: 'auto',
      excludedDevs: new Set(),
    });
    expect(matches).toHaveLength(1);
    expect(matches[0].kvQuant.id).toBe('fp16');
  });

  test('a tiny model on a fast GPU still gets lossless weights + KV, not the fastest quant', () => {
    // Qwen2.5 0.5B-sized dense model at 1008 GB/s: dropping FP16 → Q6_K gains hundreds of
    // tok/s of lowTps. A weighted score let that outbid the quality penalty; the per-model
    // pick must stay lowest-loss whenever it fits and meets minTps.
    const tiny: Model = {
      ...LLAMA_3_1_8B,
      id: 'tiny',
      params: 0.494,
      arch: { ...LLAMA_3_1_8B.arch, layers: 24, kvHeads: 2, headDim: 64, maxContext: 32768 },
    };
    const { matches } = recommend([tiny], QUANT_LEVELS, {
      ramGB: 64,
      minContextLen: 8192,
      minTps: 0,
      bandwidthGBps: 1008,
      lockQuantId: null,
      kvCacheQuantId: 'auto',
      excludedDevs: new Set(),
    });
    expect(matches[0].quant.id).toBe('fp16');
    expect(matches[0].kvQuant.id).toBe('fp16');
  });

  test('minTps still pushes the pick down to the best quant that is fast enough', () => {
    const { matches } = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ramGB: 64,
      minContextLen: 8192,
      minTps: 10,
      bandwidthGBps: BW_120,
      lockQuantId: null,
      kvCacheQuantId: 'fp16',
      excludedDevs: new Set(),
    });
    expect(matches[0].quant.id).toBe('q4_k_m');
  });

  test('an unknown lock id (stale URL) is treated as unlocked instead of hiding the model', () => {
    const { matches, rejected } = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ramGB: 32,
      minContextLen: 8192,
      minTps: 0,
      bandwidthGBps: 200,
      lockQuantId: 'bogus',
      kvCacheQuantId: 'auto',
      excludedDevs: new Set(),
    });
    expect(matches).toHaveLength(1);
    expect(rejected).toHaveLength(0);
  });
});

describe('recommend — rejection reasons', () => {
  test('excluded developer produces excluded_dev filterReason', () => {
    const { matches, rejected } = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ramGB: 64,
      minContextLen: 8192,
      minTps: 5,
      bandwidthGBps: 200,
      lockQuantId: null,
      excludedDevs: new Set(['Meta']),
    });
    expect(matches).toHaveLength(0);
    expect(rejected[0].filterReasons.map((r) => r.type)).toContain('excluded_dev');
  });

  test('model with maxContext below minContextLen produces context_too_short filterReason', () => {
    const smallCtxModel: Model = {
      ...LLAMA_3_1_8B,
      id: 'small-ctx',
      arch: { ...LLAMA_3_1_8B.arch, maxContext: 4096 },
    };
    const { matches, rejected } = recommend([smallCtxModel], QUANT_LEVELS, {
      ramGB: 64,
      minContextLen: 8192,
      minTps: 1,
      bandwidthGBps: 200,
      lockQuantId: null,
      excludedDevs: new Set(),
    });
    expect(matches).toHaveLength(0);
    const ctxReason = rejected[0].filterReasons.find((r) => r.type === 'context_too_short');
    expect(ctxReason).toBeDefined();
    if (ctxReason?.type === 'context_too_short') {
      expect(ctxReason.maxContext).toBe(4096);
    }
  });

  test('filterReasons and hardwareReasons are all independent and can all apply simultaneously', () => {
    // excluded_dev + context_too_short + no_quant_fits_ram + too_slow
    const tinyCtxHugeSlowModel: Model = {
      ...MIXTRAL_8X7B,
      id: 'multi-fail',
      arch: { ...MIXTRAL_8X7B.arch, maxContext: 2048 },
    };
    const { matches, rejected } = recommend([tinyCtxHugeSlowModel], QUANT_LEVELS, {
      ramGB: 8,
      minContextLen: 8192,
      minTps: 100, // impossibly high — ensures too_slow fires even at Q2_K
      bandwidthGBps: 10,
      lockQuantId: null,
      excludedDevs: new Set(['Mistral AI']),
    });
    expect(matches).toHaveLength(0);
    const filterTypes = rejected[0].filterReasons.map((r) => r.type);
    expect(filterTypes).toContain('excluded_dev');
    expect(filterTypes).toContain('context_too_short');
    const hwTypes = rejected[0].hardwareReasons.map((r) => r.type);
    expect(hwTypes).toContain('no_quant_fits_ram');
    expect(hwTypes).toContain('too_slow');
  });
});

describe('recommend — quant floor', () => {
  // Llama 3.1 8B at 8K: Q4_K_M weights ≈ 4.85 GB, Q3_K_M ≈ 3.9 GB. A 6 GB budget fits
  // Q4_K_M + KV; 5 GB only fits below Q4.
  const base = {
    minContextLen: 8192,
    minTps: 0,
    bandwidthGBps: 200,
    lockQuantId: null,
    kvCacheQuantId: 'auto',
    excludedDevs: new Set<string>(),
  };
  const q3 = QUANT_LEVELS.find((q) => q.id === 'q3_k_m')!;
  const tight = (() => {
    // Budget between the Q3_K_M and Q4_K_M cheapest-KV totals.
    const q4 = QUANT_LEVELS.find((q) => q.id === 'q4_k_m')!;
    const kv = KV_CACHE_QUANT_LEVELS[KV_CACHE_QUANT_LEVELS.length - 1];
    const at = (w: typeof q4) => estimateMemory(LLAMA_3_1_8B, w, 8192, kv).totalGB;
    return (at(q3) + at(q4)) / 2;
  })();

  test('Auto never picks below the floor (without it, the same budget picks Q3_K_M)', () => {
    const noFloor = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ...base,
      ramGB: tight,
      minQuantId: null,
    });
    expect(noFloor.matches[0].quant.id).toBe('q3_k_m');
    const floored = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ...base,
      ramGB: tight,
      minQuantId: 'q4_k_m',
    });
    expect(floored.matches).toHaveLength(0);
  });

  test('speed-only failure at the floor gets the hint too', () => {
    // Plenty of memory; bandwidth set so Q4_K_M misses minTps but Q2_K makes it.
    const q4 = QUANT_LEVELS.find((q) => q.id === 'q4_k_m')!;
    const q2 = QUANT_LEVELS.find((q) => q.id === 'q2_k')!;
    const kv = KV_CACHE_QUANT_LEVELS[KV_CACHE_QUANT_LEVELS.length - 1];
    const bw = 100;
    const tpsAt = (w: typeof q4) => decodeTokensPerSecond(LLAMA_3_1_8B, w, 8192, bw, kv).lowTps;
    const minTps = (tpsAt(q4) + tpsAt(q2)) / 2;
    const { matches, rejected } = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ...base,
      ramGB: 64,
      bandwidthGBps: bw,
      minTps,
      minQuantId: 'q4_k_m',
    });
    expect(matches).toHaveLength(0);
    const types = rejected[0].hardwareReasons.map((r) => r.type);
    expect(types).toEqual(['too_slow', 'fits_below_floor']);
  });

  test('a locked weight quant gives no floor hint, and a locked KV quant is the probed KV', () => {
    const { rejected } = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ...base,
      ramGB: tight,
      lockQuantId: 'q4_k_m',
      kvCacheQuantId: 'q8_0',
      minQuantId: 'q4_k_m',
    });
    expect(rejected[0].hardwareReasons.map((r) => r.type)).not.toContain('fits_below_floor');
    expect(rejected[0].probedQuant.id).toBe('q4_k_m');
    expect(rejected[0].probedKv.id).toBe('q8_0');
  });

  test('a model that only fits below the floor is rejected with a "works at" hint', () => {
    const { matches, rejected } = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ...base,
      ramGB: tight,
      minQuantId: 'q4_k_m',
    });
    expect(matches).toHaveLength(0);
    const types = rejected[0].hardwareReasons.map((r) => r.type);
    expect(types).toContain('no_quant_fits_ram');
    expect(rejected[0].hardwareReasons).toContainEqual({
      type: 'fits_below_floor',
      fitsQuantId: 'q3_k_m',
    });
    // Details are probed at the floor, matching "Needs ≥X GB".
    expect(rejected[0].probedQuant.id).toBe('q4_k_m');
  });

  test('lowering the floor brings it back', () => {
    const { matches } = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ...base,
      ramGB: tight,
      minQuantId: 'q3_k_m',
    });
    expect(matches[0].quant.id).toBe('q3_k_m');
  });

  test('a locked weight quant overrides the floor', () => {
    const { matches } = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ...base,
      ramGB: 64,
      lockQuantId: 'q2_k',
      minQuantId: 'q4_k_m',
    });
    expect(matches[0].quant.id).toBe('q2_k');
  });

  test('no hint when even the cheapest quant fails, or when a filter rejects it', () => {
    const none = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ...base,
      ramGB: 1,
      minQuantId: 'q4_k_m',
    });
    expect(none.rejected[0].hardwareReasons.map((r) => r.type)).not.toContain('fits_below_floor');
    const filtered = recommend([LLAMA_3_1_8B], QUANT_LEVELS, {
      ...base,
      ramGB: tight,
      minQuantId: 'q4_k_m',
      excludedDevs: new Set([LLAMA_3_1_8B.developer]),
    });
    expect(filtered.rejected[0].hardwareReasons.map((r) => r.type)).not.toContain(
      'fits_below_floor',
    );
  });
});

describe('explainPick — why the other combos lost', () => {
  const C: Constraints = {
    ramGB: 64,
    minContextLen: 32768,
    minTps: 0,
    bandwidthGBps: 100,
    lockQuantId: null,
    minQuantId: 'q4_k_m',
    kvCacheQuantId: 'auto',
    excludedDevs: new Set<string>(),
  };
  const q = (id: string) => QUANT_LEVELS.find((x) => x.id === id)!;
  const kvq = (id: string) => KV_CACHE_QUANT_LEVELS.find((x) => x.id === id)!;
  const tps = (w: string, kv: string, ctx = C.minContextLen) =>
    decodeTokensPerSecond(LLAMA_3_1_8B, q(w), ctx, C.bandwidthGBps, kvq(kv)).lowTps;
  const mem = (w: string, kv: string) =>
    estimateMemory(LLAMA_3_1_8B, q(w), C.minContextLen, kvq(kv)).totalGB;
  const explain = (c: Constraints) => {
    const pick = recommend([LLAMA_3_1_8B], QUANT_LEVELS, c).matches[0];
    return { pick, options: explainPick(pick, QUANT_LEVELS, c) };
  };
  const key = (o: { quant: { id: string }; kvQuant: { id: string } }) =>
    `${o.quant.id}/${o.kvQuant.id}`;

  // Between FP16/Q8_0 (too big) and Q8_0/FP16 (fits): forces a real choice.
  const budget = (mem('fp16', 'q8_0') + mem('q8_0', 'fp16')) / 2;

  test('marks exactly the pick, lists only combos at least as good, best first', () => {
    const c = { ...C, ramGB: budget };
    const { pick, options } = explain(c);
    expect(options.filter((o) => o.chosen).map(key)).toEqual([
      key({ quant: pick.quant, kvQuant: pick.kvQuant }),
    ]);
    const pickLoss = pick.quant.qualityLoss + pick.kvQuant.qualityLoss;
    for (const o of options) expect(o.loss).toBeLessThanOrEqual(pickLoss);
    expect(options.map((o) => o.loss)).toEqual(
      [...options.map((o) => o.loss)].sort((a, b) => a - b),
    );
    expect(options.length).toBeGreaterThan(1);
  });

  test('each reason matches the constraint it names', () => {
    const c = { ...C, ramGB: budget, minTps: tps('q8_0', 'fp16') + 0.01 };
    const { options } = explain(c);
    for (const o of options.filter((x) => !x.chosen)) {
      const types = o.reasons.map((r) => r.type);
      expect(types.includes('over_budget')).toBe(o.estimate.totalGB > c.ramGB);
      expect(types.includes('below_min_speed')).toBe(o.speed.lowTps < c.minTps);
      expect(o.reasons.length).toBeGreaterThan(0);
    }
    // FP16 weights + FP16 KV: over budget and too slow at once.
    const fp16 = options.find((o) => key(o) === 'fp16/fp16')!;
    expect(fp16.reasons.map((r) => r.type)).toEqual(['over_budget', 'below_min_speed']);
  });

  test('a tie on quality loss that meets every constraint is reported as lost on speed', () => {
    // Q6_K/FP16 and Q8_0/Q8_0 both cost 0.010. Set min speed just above every lower-loss
    // combo, so only the two tied combos qualify and the faster one wins.
    const better = [
      ['fp16', 'fp16'],
      ['fp16', 'q8_0'],
      ['q8_0', 'fp16'],
    ] as const;
    const minTps = Math.max(...better.map(([w, kv]) => tps(w, kv))) + 0.01;
    expect(tps('q6_k', 'fp16')).toBeGreaterThanOrEqual(minTps);
    expect(tps('q8_0', 'q8_0')).toBeGreaterThanOrEqual(minTps);
    const { options } = explain({ ...C, minTps });
    const tied = options.filter((o) => o.loss === options.find((x) => x.chosen)!.loss);
    expect(tied).toHaveLength(2);
    expect(tied[0].chosen).toBe(true);
    expect(tied[1].reasons).toEqual([{ type: 'same_loss_slower' }]);
    expect(tied[1].speed.lowTps).toBeLessThanOrEqual(tied[0].speed.lowTps);
  });

  test('FP32 is left out under Auto (FP16 matches it on quality at half the size), but a locked FP32 is kept as the pick', () => {
    expect(explain(C).options.some((o) => o.quant.id === 'fp32')).toBe(false);
    const locked = explain({ ...C, lockQuantId: 'fp32' }).options;
    expect(locked.find((o) => o.chosen)?.quant.id).toBe('fp32');
  });

  test('locked quants stay locked: only the free axis varies', () => {
    const w = explain({ ...C, ramGB: budget, lockQuantId: 'q8_0' }).options;
    expect(new Set(w.map((o) => o.quant.id))).toEqual(new Set(['q8_0']));
    const kv = explain({ ...C, ramGB: budget, kvCacheQuantId: 'q8_0' }).options;
    expect(new Set(kv.map((o) => o.kvQuant.id))).toEqual(new Set(['q8_0']));
  });

  test('quantized KV speed is flagged as optimistic only past the compute-bound depth', () => {
    const at32k = explain({ ...C, ramGB: budget }).options;
    expect(new Set(at32k.map((o) => o.kvQuant.id))).toEqual(new Set(['fp16', 'q8_0']));
    for (const o of at32k) expect(o.speedOptimistic).toBe(o.kvQuant.id !== 'fp16');
    // At exactly 16K it's still bandwidth-bound: the flag is strictly "above 16K".
    for (const ctx of [8192, 16384]) {
      const opts = explain({ ...C, minContextLen: ctx, kvCacheQuantId: 'q8_0' }).options;
      expect(opts.length).toBeGreaterThan(0);
      expect(opts.every((o) => o.kvQuant.id === 'q8_0' && !o.speedOptimistic)).toBe(true);
    }
  });
});
