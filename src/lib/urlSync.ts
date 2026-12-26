import type { AppState, Profile, RecommendState, Series, View } from './appState';
import { INITIAL_STATE, seriesKey, withColorSlots } from './appState';
import { BW_MAX, BW_MIN, MIN_TPS_MAX, RAM_MAX, RAM_MIN } from './config';
import { snapContext } from './contextSnaps';
import { CUSTOM_DEVICE_ID, DEVICES } from './devices';
import { KV_CACHE_QUANT_LEVELS, isAutoKvQuantId } from './kvCacheQuants';
import { models } from './loadModels';
import { QUANT_LEVELS, isAutoQuantId } from './quants';

// The min speed default before 0.11; calculator URLs from then omit minTps at this value.
const LEGACY_DEFAULT_MIN_TPS = 10;

export function serialize(state: AppState): URLSearchParams {
  const p = new URLSearchParams();

  // Calculator-only params — only meaningful on the calculator view, so emit
  // them only when that's what the user is looking at. On Charts /
  // Methodology, dropping them keeps the URL focused on what's actually on
  // screen (and shareable links land cleaner). Trade-off: a hard refresh on
  // Charts loses the calculator profile back to defaults; that's acceptable
  // since the user is on a view that doesn't show those values anyway.
  if (state.view === 'calculator') {
    // Profile — always written so calculator bookmarks are self-contained and survive
    // default changes. ram is kept even on fixed-VRAM devices: it's the value the RAM
    // input returns to when the user switches back to a Mac / system RAM, and Back or a
    // reload rebuilds state from the URL.
    p.set('ram', String(state.profile.ramGB));
    p.set('ctx', String(state.profile.contextLen));
    p.set('quant', state.profile.quantId);
    p.set('kvq', state.profile.kvCacheQuantId);
    p.set('device', state.profile.deviceId);
    if (state.profile.deviceId === CUSTOM_DEVICE_ID) {
      p.set('bw', String(state.profile.customBandwidthGBps));
    }

    // Min speed is always written too: it was once omitted at its default, so when the
    // default moved from 10 to 15 every bookmark silently changed meaning.
    p.set('minTps', String(state.recommend.minTps));

    // Other recommend state — omit defaults to keep URLs clean.
    if (state.recommend.minQuantId !== INITIAL_STATE.recommend.minQuantId) {
      p.set('minq', state.recommend.minQuantId);
    }
    if (state.recommend.excludedDevs.length > 0) {
      p.set('excl', [...state.recommend.excludedDevs].sort().join(','));
    }
  }

  // Charts series — only emitted on the Charts view. The three views
  // (calculator / charts / methodology) own disjoint URL surfaces; toggling
  // away should produce a URL that's exclusively about the destination,
  // matching what a user who lands on that URL would expect to see. The
  // series list still lives in reducer state across in-session navigation,
  // so toggling Charts→Calc→Charts inside one tab preserves it; only
  // browser reload on a non-Charts URL drops the comparison.
  if (state.view === 'charts' && state.series.length > 0) {
    p.set(
      'charts',
      state.series
        .map((s) => `${s.modelId}:${s.gpuId}:${s.weightQuantId}:${s.kvQuantId}`)
        .join(','),
    );
  }

  // View — calculator is the default, so we omit it; the others
  // (methodology / charts) appear so a fresh visit to the URL lands on the
  // right surface.
  if (state.view !== 'calculator') p.set('view', state.view);

  return p;
}

export function deserialize(params: URLSearchParams): Partial<AppState> {
  const result: Partial<AppState> = {};

  const profile: Partial<Profile> = {};
  // Clamp/snap to what the controls can show, so the math never runs on a value the UI
  // displays differently (ctx=5000 used to compute at 5000 while the select showed 512).
  const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
  const ram = Number(params.get('ram'));
  if (Number.isFinite(ram) && ram > 0) profile.ramGB = clamp(Math.round(ram), RAM_MIN, RAM_MAX);
  const ctx = Number(params.get('ctx'));
  if (Number.isFinite(ctx) && ctx > 0) profile.contextLen = snapContext(ctx);
  // Unknown ids (typos, ids from a newer/older build) are dropped so the control and the
  // recommender can't disagree: an unknown lock used to hide most models while the
  // picker showed the default quant.
  const quant = params.get('quant');
  if (quant && (isAutoQuantId(quant) || QUANT_LEVELS.some((q) => q.id === quant))) {
    profile.quantId = quant;
  }
  const kvq = params.get('kvq');
  if (kvq && (isAutoKvQuantId(kvq) || KV_CACHE_QUANT_LEVELS.some((q) => q.id === kvq))) {
    profile.kvCacheQuantId = kvq;
  }
  const device = params.get('device');
  if (device && (device === CUSTOM_DEVICE_ID || DEVICES.some((d) => d.id === device))) {
    profile.deviceId = device;
  }
  const bw = Number(params.get('bw'));
  if (Number.isFinite(bw) && bw > 0) {
    profile.customBandwidthGBps = clamp(Math.round(bw), BW_MIN, BW_MAX);
  }
  if (Object.keys(profile).length > 0) {
    result.profile = { ...INITIAL_STATE.profile, ...profile };
  }

  const recommend: Partial<RecommendState> = {};
  const rawMinTps = params.get('minTps');
  if (rawMinTps === null && params.has('ctx')) {
    // Every calculator URL since minTps existed (v0.5) carries ctx; ram was left out on
    // fixed-VRAM GPUs before v0.10. One without minTps was written while minTps was
    // omitted at its old default of 10: keep the list the link was shared with.
    recommend.minTps = LEGACY_DEFAULT_MIN_TPS;
  } else if (rawMinTps !== null && rawMinTps.trim() !== '') {
    const minTps = Number(rawMinTps);
    if (Number.isFinite(minTps) && minTps >= 0) {
      recommend.minTps = clamp(Math.round(minTps), 0, MIN_TPS_MAX);
    }
  }
  const minq = params.get('minq');
  if (minq !== null && QUANT_LEVELS.some((q) => q.id === minq)) recommend.minQuantId = minq;
  // Accept both 'excl' (current) and 'rexcl' (legacy from old recommend-mode param)
  const excl = params.get('excl') ?? params.get('rexcl');
  // Unknown developers (renamed, or a typo) would switch the pill filter out of its
  // "All" state while excluding nothing, so keep only developers that exist.
  if (excl) {
    const known = new Set(models.map((m) => m.developer));
    const devs = excl.split(',').filter((d) => known.has(d));
    if (devs.length > 0) recommend.excludedDevs = devs;
  }
  if (Object.keys(recommend).length > 0) {
    result.recommend = { ...INITIAL_STATE.recommend, ...recommend };
  }

  const charts = params.get('charts');
  if (charts) {
    const series: Series[] = [];
    const seen = new Set<string>();
    for (const tup of charts.split(',')) {
      const parts = tup.split(':');
      if (parts.length !== 4) continue;
      const [modelId, gpuId, weightQuantId, kvQuantId] = parts;
      // Validate against the known id sets so a stale shared link with a
      // since-renamed model just drops that series instead of breaking the page.
      if (!models.find((m) => m.id === modelId)) continue;
      if (!DEVICES.find((d) => d.id === gpuId)) continue;
      if (!QUANT_LEVELS.find((q) => q.id === weightQuantId)) continue;
      if (!KV_CACHE_QUANT_LEVELS.find((q) => q.id === kvQuantId)) continue;
      const s = { modelId, gpuId, weightQuantId, kvQuantId };
      // ADD_SERIES dedupes; a hand-edited URL must not sneak a duplicate past it.
      if (seen.has(seriesKey(s))) continue;
      seen.add(seriesKey(s));
      series.push(s);
    }
    // Capped to the palette size, with colour slots in URL order.
    if (series.length > 0) result.series = withColorSlots(series);
  }

  const rawView = params.get('view');
  if (rawView === 'methodology' || rawView === 'charts' || rawView === 'calculator') {
    result.view = rawView as View;
  }

  return result;
}

export function readUrlParams(): URLSearchParams {
  if (typeof window === 'undefined') return new URLSearchParams();
  return new URLSearchParams(window.location.search);
}

export function writeUrlParams(
  state: AppState,
  opts: { historyMethod?: 'replace' | 'push' } = {},
): void {
  if (typeof window === 'undefined') return;
  const params = serialize(state);
  const search = params.toString();
  const desired = search ? `?${search}` : '';
  if (
    window.location.search === desired &&
    !['#charts', '#methodology'].includes(window.location.hash)
  ) {
    return;
  }
  // The legacy #charts / #methodology hashes were migrated to ?view= on load; keeping them
  // would send a reload back to that view after the user navigated away.
  const hash = ['#charts', '#methodology'].includes(window.location.hash)
    ? ''
    : window.location.hash;
  const newUrl = `${window.location.pathname}${desired}${hash}`;
  // 'push' creates a history entry so the browser back button can return to
  // the previous URL — used when navigating between views. 'replace' (the
  // default) is right for noisy continuous changes like slider drags.
  if (opts.historyMethod === 'push') window.history.pushState(null, '', newUrl);
  else window.history.replaceState(null, '', newUrl);
}
