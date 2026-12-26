import {
  DEFAULT_BW,
  DEFAULT_CTX,
  DEFAULT_DEVICE_ID,
  DEFAULT_MIN_QUANT_ID,
  DEFAULT_MIN_TPS,
  DEFAULT_RAM,
  MAX_SERIES,
} from './config';
import { DEFAULT_KV_CACHE_QUANT_ID } from './kvCacheQuants';
import { AUTO_QUANT_ID } from './quants';

export interface Profile {
  ramGB: number;
  contextLen: number;
  quantId: string;
  kvCacheQuantId: string;
  deviceId: string;
  customBandwidthGBps: number;
}

export interface RecommendState {
  minTps: number;
  /** Lowest weight quant Auto may pick (ignored while a weight quant is locked). */
  minQuantId: string;
  excludedDevs: string[];
}

// One line on the Charts view. The tuple `(modelId, gpuId, weightQuantId, kvQuantId)` is
// the entire identity — also the dedup key in ADD_SERIES. colorSlot is presentation only.
export interface Series {
  modelId: string;
  gpuId: string;
  weightQuantId: string;
  kvQuantId: string;
  // Palette slot, fixed when the series is added so removing another series doesn't
  // recolour this one. Not part of the identity (seriesKey) and not in the URL.
  colorSlot?: number;
}

// Cap at MAX_SERIES and give every series a distinct colour slot, keeping slots already
// assigned. Used for URL-loaded lists (which carry no slots) and on every add.
export function withColorSlots(series: Series[]): Series[] {
  const capped = series.slice(0, MAX_SERIES);
  const used = new Set(capped.map((s) => s.colorSlot).filter((c): c is number => c !== undefined));
  let next = 0;
  return capped.map((s) => {
    if (s.colorSlot !== undefined) return s;
    while (used.has(next)) next++;
    used.add(next);
    return { ...s, colorSlot: next };
  });
}

export type View = 'calculator' | 'methodology' | 'charts';

export interface AppState {
  profile: Profile;
  recommend: RecommendState;
  series: Series[];
  view: View;
}

export type Action =
  | { type: 'SET_RAM'; ramGB: number }
  | { type: 'SET_CONTEXT'; contextLen: number }
  | { type: 'SET_QUANT'; quantId: string }
  | { type: 'SET_KV_CACHE_QUANT'; kvCacheQuantId: string }
  | { type: 'SET_DEVICE'; deviceId: string }
  | { type: 'SET_CUSTOM_BANDWIDTH'; bw: number }
  | { type: 'SET_MIN_TPS'; minTps: number }
  | { type: 'SET_MIN_QUANT'; quantId: string }
  | { type: 'SET_EXCLUDED_DEVS'; devs: string[] }
  | { type: 'ADD_SERIES'; series: Series }
  | { type: 'REMOVE_SERIES'; index: number }
  | { type: 'CLEAR_SERIES' }
  | { type: 'SET_VIEW'; view: View }
  // Used by the popstate handler to re-hydrate after the user hits browser
  // back/forward. Performs a deep merge on top of INITIAL_STATE so the state
  // ends up exactly mirroring whatever's in the URL right now.
  // keepCalculator: the URL is a Charts/Methodology one, which carries no calculator
  // params; keep the in-session profile instead of resetting it to defaults.
  | { type: 'HYDRATE'; partial: Partial<AppState>; keepCalculator?: boolean };

export function seriesKey(s: Series): string {
  return `${s.modelId}|${s.gpuId}|${s.weightQuantId}|${s.kvQuantId}`;
}

export const INITIAL_STATE: AppState = {
  profile: {
    ramGB: DEFAULT_RAM,
    contextLen: DEFAULT_CTX,
    quantId: AUTO_QUANT_ID,
    kvCacheQuantId: DEFAULT_KV_CACHE_QUANT_ID,
    deviceId: DEFAULT_DEVICE_ID,
    customBandwidthGBps: DEFAULT_BW,
  },
  recommend: {
    minTps: DEFAULT_MIN_TPS,
    minQuantId: DEFAULT_MIN_QUANT_ID,
    excludedDevs: [],
  },
  series: [],
  view: 'calculator',
};

export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'SET_RAM':
      return { ...state, profile: { ...state.profile, ramGB: action.ramGB } };
    case 'SET_CONTEXT':
      return { ...state, profile: { ...state.profile, contextLen: action.contextLen } };
    case 'SET_QUANT':
      return { ...state, profile: { ...state.profile, quantId: action.quantId } };
    case 'SET_KV_CACHE_QUANT':
      return {
        ...state,
        profile: { ...state.profile, kvCacheQuantId: action.kvCacheQuantId },
      };
    case 'SET_DEVICE':
      return { ...state, profile: { ...state.profile, deviceId: action.deviceId } };
    case 'SET_CUSTOM_BANDWIDTH':
      return { ...state, profile: { ...state.profile, customBandwidthGBps: action.bw } };
    case 'SET_MIN_TPS':
      return { ...state, recommend: { ...state.recommend, minTps: action.minTps } };
    case 'SET_MIN_QUANT':
      return { ...state, recommend: { ...state.recommend, minQuantId: action.quantId } };
    case 'SET_EXCLUDED_DEVS':
      return { ...state, recommend: { ...state.recommend, excludedDevs: action.devs } };
    case 'ADD_SERIES': {
      const key = seriesKey(action.series);
      // Dedup by tuple — adding the same combo twice is a no-op (and would
      // render two identical lines on top of each other anyway).
      if (state.series.some((s) => seriesKey(s) === key)) return state;
      if (state.series.length >= MAX_SERIES) return state;
      // A caller-supplied slot could collide with one in use; always assign a fresh one.
      const fresh = { ...action.series, colorSlot: undefined };
      return { ...state, series: withColorSlots([...state.series, fresh]) };
    }
    case 'REMOVE_SERIES':
      return { ...state, series: state.series.filter((_, i) => i !== action.index) };
    case 'CLEAR_SERIES':
      return { ...state, series: [] };
    case 'SET_VIEW':
      return { ...state, view: action.view };
    case 'HYDRATE': {
      const series = hydrateSeries(state.series, action.partial);
      if (action.keepCalculator) {
        return { ...state, series, view: action.partial.view ?? INITIAL_STATE.view };
      }
      return {
        ...INITIAL_STATE,
        ...action.partial,
        profile: { ...INITIAL_STATE.profile, ...action.partial.profile },
        recommend: { ...INITIAL_STATE.recommend, ...action.partial.recommend },
        series,
        view: action.partial.view ?? INITIAL_STATE.view,
      };
    }
  }
}

// Series after Back/Forward. Only Charts URLs carry the list; Calculator / Methodology
// entries omit it, so the in-session list is kept rather than wiped. Series already on
// screen keep their colour slots (the URL doesn't store them).
function hydrateSeries(current: Series[], partial: Partial<AppState>): Series[] {
  if (partial.series === undefined) {
    return partial.view === 'charts' ? [] : current;
  }
  const slotByKey = new Map(current.map((s) => [seriesKey(s), s.colorSlot]));
  return withColorSlots(
    partial.series.map((s) => ({ ...s, colorSlot: slotByKey.get(seriesKey(s)) })),
  );
}
