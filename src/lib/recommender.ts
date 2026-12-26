import { KV_CACHE_QUANT_LEVELS, isAutoKvQuantId, resolveKvCacheQuant } from './kvCacheQuants';
import { decodeTokensPerSecond, estimateMemory } from './memory';
import type { KvCacheQuant, MemoryEstimate, Model, QuantLevel, SpeedEstimate } from './types';

export interface Constraints {
  ramGB: number;
  minContextLen: number;
  minTps: number;
  bandwidthGBps: number;
  lockQuantId: string | null;
  /** Lowest weight quant Auto may pick. Ignored while lockQuantId is set (an explicit
   *  choice wins); unknown / null → no floor. */
  minQuantId?: string | null;
  /** KV cache quant id. 'auto' / undefined → recommender picks; concrete id locks. */
  kvCacheQuantId?: string;
  excludedDevs: Set<string>;
}

export interface Recommendation {
  model: Model;
  quant: QuantLevel;
  kvQuant: KvCacheQuant;
  estimate: MemoryEstimate;
  speed: SpeedEstimate;
}

// User-controlled or model-capability filters — any combination can apply simultaneously.
export type FilterReason =
  | { type: 'excluded_dev' }
  | { type: 'context_too_short'; maxContext: number };

// Hardware constraints — both can apply simultaneously.
// no_quant_fits_ram: even the cheapest quant needs more RAM than the budget.
// too_slow: even the cheapest (fastest) quant's lowTps is below minTps.
// Speed is computed from bandwidth alone, so it is independent of whether the model fits in RAM.
// fits_below_floor: not a blocker of its own — the model fails at the quant floor but
// would match at fitsQuantId, a quant below it. Shown so the user knows lowering the
// floor brings it back.
export type HardwareReason =
  | { type: 'no_quant_fits_ram'; minRamGB: number }
  | { type: 'too_slow'; maxLowTps: number }
  | { type: 'fits_below_floor'; fitsQuantId: string };

export type RejectionReason = FilterReason | HardwareReason;

export interface RejectedRecommendation {
  model: Model;
  filterReasons: FilterReason[]; // 0–2, any combination
  hardwareReasons: HardwareReason[]; // 0–3, any combination
  // The combo hardware feasibility was probed at (cheapest allowed weight × cheapest KV
  // candidate), so the row's details match its "Needs ≥X GB" / "Max Y tok/s" labels.
  probedQuant: QuantLevel;
  probedKv: KvCacheQuant;
}

export interface RecommendOutput {
  matches: Recommendation[];
  rejected: RejectedRecommendation[];
}

// Two separate decisions:
//   1. Per model, the (weight, KV) combo is the lowest joint quality loss that fits and
//      meets minTps; speed only breaks exact ties. A weighted score can't do this: on a
//      fast GPU a 0.5B model's tps gain from dropping FP16 → Q6_K (hundreds of tok/s)
//      outweighed any quality penalty, contradicting "highest quality that fits".
//   2. Across models, rows rank biggest model first (total params): the list answers
//      "what's the most capable model I can run". Ties go to the lower joint quality loss,
//      then the higher lowTps. (A quality-first composite score put 0.5B models at the top
//      on any fast GPU, ahead of 8B models running lossless.)
//
// Quality-loss values live on QuantLevel/KvCacheQuant directly (see quants.ts and
// kvCacheQuants.ts). Key fact those tables capture: the Q4 → Q3 weight step is a
// quality cliff (~0.11 perplexity), much larger than any FP16 → Q8 step (~0.005),
// so the recommender will trade FP16 KV for Q8 KV before sliding past Q4_K_M.
const jointLoss = (r: Recommendation): number => r.quant.qualityLoss + r.kvQuant.qualityLoss;

export function compareMatches(a: Recommendation, b: Recommendation): number {
  return (
    b.model.params - a.model.params ||
    jointLoss(a) - jointLoss(b) ||
    b.speed.lowTps - a.speed.lowTps ||
    a.model.id.localeCompare(b.model.id)
  );
}

export function recommend(models: Model[], quants: QuantLevel[], c: Constraints): RecommendOutput {
  const matches: Recommendation[] = [];
  const rejected: RejectedRecommendation[] = [];

  // Build the candidate sets for the cartesian walk.
  // - Auto KV (id 'auto' or undefined) → consider every KV quant, highest quality first.
  // - Locked KV → just that one.
  const kvCandidates = isAutoKvQuantId(c.kvCacheQuantId)
    ? KV_CACHE_QUANT_LEVELS
    : [resolveKvCacheQuant(c.kvCacheQuantId)];
  // An unknown lock id (stale URL) would leave no candidates and silently drop every
  // model, so treat it as unlocked.
  const locked = c.lockQuantId ? quants.filter((q) => q.id === c.lockQuantId) : [];
  // `quants` is ordered best → cheapest, so the floor keeps a prefix.
  const floorIdx = c.minQuantId ? quants.findIndex((q) => q.id === c.minQuantId) : -1;
  const weightCandidates =
    locked.length > 0 ? locked : floorIdx >= 0 ? quants.slice(0, floorIdx + 1) : quants;
  const belowFloor = locked.length === 0 && floorIdx >= 0 ? quants.slice(floorIdx + 1) : [];

  // Lowest-joint-loss (weight, KV) combo that fits and meets minTps; speed breaks exact
  // ties. The earlier "outer KV / inner weight / first-fit" walk wrongly preferred
  // Q3_K_M+FP16 KV over Q4_K_M+Q8 KV because it never compared across the KV axis. Joint
  // loss recognizes that an FP16→Q8 KV step (~0.005 perplexity) is far cheaper than the
  // Q4→Q3 weight cliff (~0.11), so it picks Q4_K_M+Q8 in that scenario.
  const pickBest = (model: Model, weights: QuantLevel[]): Recommendation | null => {
    let best: Recommendation | null = null;
    for (const kv of kvCandidates) {
      for (const weight of weights) {
        const estimate = estimateMemory(model, weight, c.minContextLen, kv);
        if (estimate.totalGB > c.ramGB) continue;
        const speed = decodeTokensPerSecond(model, weight, c.minContextLen, c.bandwidthGBps, kv);
        if (speed.lowTps < c.minTps) continue;
        const loss = weight.qualityLoss + kv.qualityLoss;
        const bestLoss: number =
          best === null ? Infinity : best.quant.qualityLoss + best.kvQuant.qualityLoss;
        if (
          best !== null &&
          (loss > bestLoss || (loss === bestLoss && speed.lowTps <= best.speed.lowTps))
        ) {
          continue;
        }
        best = { model, quant: weight, kvQuant: kv, estimate, speed };
      }
    }
    return best;
  };

  for (const model of models) {
    const filterReasons: FilterReason[] = [];

    if (c.excludedDevs.has(model.developer)) {
      filterReasons.push({ type: 'excluded_dev' });
    }
    if (model.arch.maxContext < c.minContextLen) {
      filterReasons.push({ type: 'context_too_short', maxContext: model.arch.maxContext });
    }

    // Hardware feasibility uses the cheapest combo (lowest weight bpw × lowest KV bpe):
    //   - worst case for RAM  → minRamGB is the absolute minimum needed
    //   - best case for speed → maxLowTps is the absolute maximum achievable
    // Speed is bandwidth-bound and independent of whether the model fits in RAM,
    // so both hardware reasons can apply simultaneously.
    const cheapestWeight =
      weightCandidates[weightCandidates.length - 1] ?? quants[quants.length - 1];
    const cheapestKv = kvCandidates[kvCandidates.length - 1];
    const hardwareReasons: HardwareReason[] = [];

    const ramAtCheapest = estimateMemory(
      model,
      cheapestWeight,
      c.minContextLen,
      cheapestKv,
    ).totalGB;
    if (ramAtCheapest > c.ramGB) {
      hardwareReasons.push({ type: 'no_quant_fits_ram', minRamGB: ramAtCheapest });
    }

    const speedAtCheapest = decodeTokensPerSecond(
      model,
      cheapestWeight,
      c.minContextLen,
      c.bandwidthGBps,
      cheapestKv,
    );
    if (speedAtCheapest.lowTps < c.minTps) {
      hardwareReasons.push({ type: 'too_slow', maxLowTps: speedAtCheapest.lowTps });
    }

    if (filterReasons.length === 0 && hardwareReasons.length === 0) {
      // Guaranteed non-null: the cheapest combo passed the feasibility checks above.
      const best = pickBest(model, weightCandidates);
      if (best) matches.push(best);
    } else {
      if (filterReasons.length === 0 && belowFloor.length > 0) {
        const below = pickBest(model, belowFloor);
        if (below) hardwareReasons.push({ type: 'fits_below_floor', fitsQuantId: below.quant.id });
      }
      rejected.push({
        model,
        filterReasons,
        hardwareReasons,
        probedQuant: cheapestWeight,
        probedKv: cheapestKv,
      });
    }
  }

  return {
    matches: matches.sort(compareMatches),
    rejected,
  };
}
