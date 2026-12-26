import { Suspense, lazy, useEffect, useReducer, useRef } from 'react';

// ChartsView pulls in the bundled benchmarks/measurements/*.json (~30 KB
// gzip) plus the SVG chart components. Calculator-only users never trigger
// it, so lazy-loading keeps the initial bundle lean. The Suspense boundary
// shows a placeholder for the brief moment between view toggle and the
// chunk arriving — typically imperceptible since it's a same-origin fetch.
const ChartsView = lazy(() =>
  import('./components/charts/ChartsView').then((m) => ({ default: m.ChartsView })),
);
import { Controls } from './components/Controls';
import { Methodology } from './components/Methodology';
import { Recommender } from './components/Recommender';
import { INITIAL_STATE, reducer } from './lib/appState';
import { DEFAULT_DEVICE_ID, DEFAULT_QUANT_ID } from './lib/config';
import { DEVICES, CUSTOM_DEVICE_ID, usableMemoryGB } from './lib/devices';
import {
  AUTO_KV_QUANT,
  DEFAULT_KV_CACHE_QUANT,
  isAutoKvQuantId,
  resolveKvCacheQuant,
} from './lib/kvCacheQuants';
import { models } from './lib/loadModels';
import { AUTO_QUANT, QUANT_LEVELS, isAutoQuantId } from './lib/quants';
import { deserialize, readUrlParams, writeUrlParams } from './lib/urlSync';
import { useTheme } from './lib/useTheme';

function init(state: typeof INITIAL_STATE) {
  const params = readUrlParams();
  const partial = deserialize(params);
  // One-time migration: a pre-#view bookmark with #methodology or #charts in
  // the URL hash still lands on the right view; writeUrlParams then replaces the
  // hash with ?view=….
  if (!partial.view && typeof window !== 'undefined') {
    if (window.location.hash === '#methodology') partial.view = 'methodology';
    else if (window.location.hash === '#charts') partial.view = 'charts';
  }
  return {
    ...state,
    ...partial,
    profile: { ...state.profile, ...partial.profile },
    recommend: { ...state.recommend, ...partial.recommend },
  };
}

export function App(): JSX.Element {
  const [state, dispatch] = useReducer(reducer, INITIAL_STATE, init);
  const showMethodology = state.view === 'methodology';
  const showCharts = state.view === 'charts';
  const { theme, toggle } = useTheme();

  const { profile, recommend } = state;

  const isAutoQuant = isAutoQuantId(profile.quantId);
  const resolvedQuant =
    QUANT_LEVELS.find((q) => q.id === (isAutoQuant ? DEFAULT_QUANT_ID : profile.quantId)) ??
    QUANT_LEVELS[5];
  const resolvedKvQuant = isAutoKvQuantId(profile.kvCacheQuantId)
    ? AUTO_KV_QUANT
    : resolveKvCacheQuant(profile.kvCacheQuantId);
  const device =
    profile.deviceId === CUSTOM_DEVICE_ID
      ? {
          id: CUSTOM_DEVICE_ID,
          name: 'Custom',
          category: 'custom' as const,
          bandwidthGBps: profile.customBandwidthGBps,
        }
      : (DEVICES.find((d) => d.id === profile.deviceId) ??
        DEVICES.find((d) => d.id === DEFAULT_DEVICE_ID)!);
  const bandwidthGBps = device.bandwidthGBps;
  // Decimal GB the estimates are compared against: fixed VRAM (sold as GiB), or the
  // user's RAM, capped to the GPU-wirable share on Apple Silicon.
  const effectiveRamGB = usableMemoryGB(device, profile.ramGB);

  // Track the last-written view so the URL writer can choose pushState (when
  // the view changes — adds a history entry, browser back works) vs.
  // replaceState (continuous edits like slider drags, which would otherwise
  // pollute history with thousands of entries).
  const lastViewRef = useRef(state.view);
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const viewChanged = lastViewRef.current !== state.view;
      writeUrlParams(state, { historyMethod: viewChanged ? 'push' : 'replace' });
      lastViewRef.current = state.view;
    });
    return () => cancelAnimationFrame(id);
  }, [state]);

  // Browser back/forward: re-hydrate state from the URL whenever the user
  // navigates through the history stack. A calculator URL is merged against
  // INITIAL_STATE (matching first load); a Charts/Methodology URL keeps the
  // in-session calculator settings.
  useEffect(() => {
    const onPop = () => {
      const partial = deserialize(readUrlParams());
      // Charts / Methodology URLs omit calculator params; don't reset them on Back.
      const keepCalculator = partial.view !== undefined && partial.view !== 'calculator';
      dispatch({ type: 'HYDRATE', partial, keepCalculator });
      lastViewRef.current = partial.view ?? 'calculator';
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-y-2">
        <div className="flex items-baseline gap-2">
          <h1 className="text-xl font-bold tracking-tight">
            {/* Home: back to the calculator with the current settings (like Back would).
                Modified / middle clicks fall through to the plain link, so a new tab
                opens a fresh "/" with defaults. */}
            <a
              href="/"
              onClick={(e) => {
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                dispatch({ type: 'SET_VIEW', view: 'calculator' });
                window.scrollTo({ top: 0 });
              }}
              className="inline-flex items-baseline gap-2 rounded hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:hover:text-slate-300"
            >
              {/* Baseline-aligned link so the version badge still lines up with the title. */}
              <svg viewBox="0 0 32 32" aria-hidden="true" className="h-6 w-6 shrink-0 self-center">
                <rect width="32" height="32" rx="6" fill="#0f172a" />
                <rect x="6" y="8" width="20" height="4" rx="2" fill="#34d399" />
                <rect x="6" y="14" width="14" height="4" rx="2" fill="#34d399" />
                <rect x="6" y="20" width="8" height="4" rx="2" fill="#34d399" />
              </svg>
              LM Calc
            </a>
          </h1>
          <span
            title="Pre-release — math, model list, and UI may all change"
            className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-300"
          >
            v{__APP_VERSION__}
          </span>
        </div>
        <nav className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-slate-600 dark:text-slate-400">
          <button
            type="button"
            aria-pressed={showCharts}
            onClick={() =>
              dispatch({ type: 'SET_VIEW', view: showCharts ? 'calculator' : 'charts' })
            }
            className={
              showCharts
                ? 'font-medium text-slate-900 dark:text-slate-100'
                : 'hover:text-slate-900 dark:hover:text-slate-100'
            }
          >
            Charts
          </button>
          <button
            type="button"
            aria-pressed={showMethodology}
            onClick={() =>
              dispatch({ type: 'SET_VIEW', view: showMethodology ? 'calculator' : 'methodology' })
            }
            className={
              showMethodology
                ? 'font-medium text-slate-900 dark:text-slate-100'
                : 'hover:text-slate-900 dark:hover:text-slate-100'
            }
          >
            Methodology
          </button>
          <a
            href="https://github.com/sid-jain/lm-calc"
            target="_blank"
            rel="noreferrer"
            className="hover:text-slate-900 dark:hover:text-slate-100"
          >
            GitHub
          </a>
          <button
            type="button"
            onClick={toggle}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-300 text-base text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <span aria-hidden="true">{theme === 'dark' ? '☀' : '☾'}</span>
          </button>
        </nav>
      </header>

      {showMethodology ? (
        <Methodology />
      ) : showCharts ? (
        <Suspense
          fallback={
            <div className="text-sm text-slate-500 dark:text-slate-400">Loading charts…</div>
          }
        >
          <ChartsView
            series={state.series}
            defaultSeries={{
              modelId: models[0]?.id ?? '',
              gpuId:
                device.id === CUSTOM_DEVICE_ID
                  ? (DEVICES.find((d) => d.category === 'nvidia')?.id ?? DEFAULT_DEVICE_ID)
                  : device.id,
              weightQuantId: resolvedQuant.id,
              kvQuantId: isAutoKvQuantId(profile.kvCacheQuantId)
                ? DEFAULT_KV_CACHE_QUANT.id
                : profile.kvCacheQuantId,
            }}
            onAdd={(s) => dispatch({ type: 'ADD_SERIES', series: s })}
            onRemove={(i) => dispatch({ type: 'REMOVE_SERIES', index: i })}
            onClear={() => dispatch({ type: 'CLEAR_SERIES' })}
          />
        </Suspense>
      ) : (
        <>
          <p className="mb-6 text-sm text-slate-600 dark:text-slate-400">
            Set your hardware constraints and get the open-weight LLMs that fit, biggest first —
            each shown at the highest-quality quant that fits your memory and meets your speed
            floor. Models that don't fit are listed below with the reason.
          </p>

          <main>
            <Controls
              ramGB={profile.ramGB}
              usableGB={effectiveRamGB}
              contextLen={profile.contextLen}
              quant={isAutoQuant ? AUTO_QUANT : resolvedQuant}
              kvQuant={resolvedKvQuant}
              device={device}
              customBandwidthGBps={profile.customBandwidthGBps}
              minTps={recommend.minTps}
              minQuantId={recommend.minQuantId}
              onMinQuant={(id) => dispatch({ type: 'SET_MIN_QUANT', quantId: id })}
              onRamGB={(v) => dispatch({ type: 'SET_RAM', ramGB: v })}
              onContextLen={(v) => dispatch({ type: 'SET_CONTEXT', contextLen: v })}
              onQuant={(q) => dispatch({ type: 'SET_QUANT', quantId: q.id })}
              onKvQuant={(q) => dispatch({ type: 'SET_KV_CACHE_QUANT', kvCacheQuantId: q.id })}
              onDevice={(d) => {
                dispatch({ type: 'SET_DEVICE', deviceId: d.id });
                if (d.id === CUSTOM_DEVICE_ID) {
                  dispatch({ type: 'SET_CUSTOM_BANDWIDTH', bw: d.bandwidthGBps });
                }
              }}
              onCustomBandwidth={(v) => dispatch({ type: 'SET_CUSTOM_BANDWIDTH', bw: v })}
              onMinTps={(v) => dispatch({ type: 'SET_MIN_TPS', minTps: v })}
            />

            <section className="mt-6">
              <h3 className="mb-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
                Models
              </h3>
              <Recommender
                models={models}
                ramGB={effectiveRamGB}
                contextLen={profile.contextLen}
                bandwidthGBps={bandwidthGBps}
                lockQuantId={isAutoQuant ? null : resolvedQuant.id}
                minQuantId={recommend.minQuantId}
                kvCacheQuantId={profile.kvCacheQuantId}
                minTps={recommend.minTps}
                excludedDevs={recommend.excludedDevs}
                onSetExcludedDevs={(devs) => dispatch({ type: 'SET_EXCLUDED_DEVS', devs })}
              />
            </section>
          </main>
        </>
      )}
    </div>
  );
}
