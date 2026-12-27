import { useEffect, useState, useRef } from 'react';
import { CONTEXT_SNAPS, formatContext } from '../lib/contextSnaps';
import { AUTO_KV_QUANT, AUTO_KV_QUANT_ID, KV_CACHE_QUANT_LEVELS } from '../lib/kvCacheQuants';
import { AUTO_QUANT, AUTO_QUANT_ID, QUANT_LEVELS } from '../lib/quants';
import { BW_MAX, BW_MIN, MIN_TPS_MAX, RAM_MAX, RAM_MIN } from '../lib/config';
import { fmtGBDown } from '../lib/format';
import {
  CATEGORY_LABELS,
  CUSTOM_DEVICE_ID,
  DEVICES,
  appleGpuFraction,
  type Device,
} from '../lib/devices';
import type { KvCacheQuantOption, WeightQuantOption } from '../lib/types';

interface Props {
  ramGB: number;
  /** Decimal GB the estimates are compared against (VRAM, or capped unified RAM). */
  usableGB: number;
  contextLen: number;
  quant: WeightQuantOption;
  kvQuant: KvCacheQuantOption;
  device: Device;
  customBandwidthGBps: number;
  minTps: number;
  minQuantId: string;
  onMinQuant: (id: string) => void;
  onRamGB: (v: number) => void;
  onContextLen: (v: number) => void;
  onQuant: (q: WeightQuantOption) => void;
  onKvQuant: (q: KvCacheQuantOption) => void;
  onDevice: (d: Device) => void;
  onCustomBandwidth: (v: number) => void;
  onMinTps: (v: number) => void;
}

function groupDevices(): { group: string; devices: Device[] }[] {
  const order: Device['category'][] = ['system', 'apple', 'nvidia', 'amd', 'intel'];
  return order.map((cat) => ({
    group: CATEGORY_LABELS[cat as keyof typeof CATEGORY_LABELS],
    devices: DEVICES.filter((d) => d.category === cat),
  }));
}

export function Controls({
  ramGB,
  usableGB,
  contextLen,
  quant,
  kvQuant,
  device,
  customBandwidthGBps,
  minTps,
  minQuantId,
  onMinQuant,
  onRamGB,
  onContextLen,
  onQuant,
  onKvQuant,
  onDevice,
  onCustomBandwidth,
  onMinTps,
}: Props): JSX.Element {
  const isCustom = device.id === CUSTOM_DEVICE_ID;
  const fixedMemoryGB = device.memoryGB;
  const ramFixed = fixedMemoryGB !== undefined;
  const displayedRamGB = ramFixed ? fixedMemoryGB : ramGB;
  const [ramText, setRamText] = useState(String(displayedRamGB));
  // Resync from state, but while the user is typing leave a partial entry alone: typing
  // "1.6" commits 2, and rewriting the field to "2" mid-typing would fight them. Changes
  // from elsewhere (device switch, Back) always resync.
  const ramFocused = useRef(false);
  useEffect(() => {
    setRamText((t) =>
      ramFocused.current && Math.round(Number(t)) === displayedRamGB ? t : String(displayedRamGB),
    );
  }, [displayedRamGB]);
  // Same local-text pattern as RAM: a controlled number input that only accepts valid
  // values can't be cleared, so backspacing "150" got stuck at "1".
  const [bwText, setBwText] = useState(String(customBandwidthGBps));
  const bwFocused = useRef(false);
  useEffect(() => {
    setBwText((t) =>
      bwFocused.current && Math.round(Number(t)) === customBandwidthGBps
        ? t
        : String(customBandwidthGBps),
    );
  }, [customBandwidthGBps]);
  const commitBw = (n: number) => {
    onCustomBandwidth(n);
    onDevice({ id: CUSTOM_DEVICE_ID, name: 'Custom', category: 'custom', bandwidthGBps: n });
  };
  const isApple = device.category === 'apple';
  // Rounded down: it's the budget every memory total is checked against (see fmtGBDown).
  const usable = fmtGBDown(usableGB);
  const ramHint = ramFixed
    ? `Fixed by device (~${usable} GB). Offload not modeled.`
    : isApple
      ? `GPU can wire ~${usable} GB (${Math.round(appleGpuFraction(ramGB) * 100)}% by default; raise with sysctl iogpu.wired_limit_mb).`
      : device.unifiedMemory
        ? `Unified memory: enter what the OS lets the GPU allocate, not the total (~${usable} GB).`
        : `RAM available for the model and KV cache (~${usable} GB).`;
  return (
    <div className="space-y-4">
      {/* Row 1 — hardware: device + memory */}
      <section>
        <h3 className="mb-2 text-sm font-semibold text-slate-700 dark:text-slate-200">Hardware</h3>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-5">
          <div className="rounded-lg border border-slate-200 p-4 md:col-span-3 dark:border-slate-800">
            <label
              htmlFor="device-select"
              className="block text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400"
            >
              Device
            </label>
            <div className="mt-2 flex items-center gap-2">
              <select
                id="device-select"
                value={device.id}
                onChange={(e) => {
                  const id = e.target.value;
                  if (id === CUSTOM_DEVICE_ID) {
                    // Start from the device being left, so Custom is "this, but tweaked":
                    // its bandwidth, and a fixed-VRAM card's memory. (An Apple preset's
                    // RAM is kept as entered; Custom applies no GPU cap.)
                    // Floor: Custom must not get more memory than the card (L4 22.5 → 22).
                    if (device.memoryGB !== undefined) onRamGB(Math.floor(device.memoryGB));
                    onDevice({
                      id: CUSTOM_DEVICE_ID,
                      name: 'Custom',
                      category: 'custom',
                      bandwidthGBps: device.bandwidthGBps,
                    });
                    return;
                  }
                  const next = DEVICES.find((d) => d.id === id);
                  if (next) onDevice(next);
                }}
                className="h-11 min-w-0 flex-1 rounded border border-slate-300 bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100 px-3 text-lg font-semibold focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700"
              >
                {groupDevices().map(({ group, devices }) => (
                  <optgroup key={group} label={group}>
                    {devices.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} | {d.bandwidthGBps} GB/s
                        {d.memoryGB !== undefined ? ` · ${d.memoryGB} GiB VRAM` : ''}
                      </option>
                    ))}
                  </optgroup>
                ))}
                <option value={CUSTOM_DEVICE_ID}>Custom…</option>
              </select>
              {isCustom ? (
                <>
                  <input
                    type="number"
                    min={BW_MIN}
                    max={BW_MAX}
                    step={1}
                    value={bwText}
                    onFocus={() => (bwFocused.current = true)}
                    onChange={(e) => {
                      const v = e.target.value;
                      setBwText(v);
                      const n = Number(v);
                      if (v !== '' && Number.isFinite(n) && n >= BW_MIN && n <= BW_MAX) {
                        commitBw(Math.round(n));
                      }
                    }}
                    onBlur={() => {
                      bwFocused.current = false;
                      const n = Number(bwText);
                      if (bwText !== '' && Number.isFinite(n)) {
                        const clamped = Math.max(BW_MIN, Math.min(BW_MAX, Math.round(n)));
                        setBwText(String(clamped));
                        commitBw(clamped);
                      } else {
                        setBwText(String(customBandwidthGBps));
                      }
                    }}
                    className="h-11 w-24 shrink-0 rounded border border-slate-300 bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100 px-3 text-right text-lg font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700"
                    aria-label="Custom memory bandwidth in GB/s"
                  />
                  <span className="shrink-0 text-sm text-slate-500 dark:text-slate-400">GB/s</span>
                </>
              ) : null}
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              Memory bandwidth caps token generation speed.
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 p-4 md:col-span-2 dark:border-slate-800">
            <label
              htmlFor="ram-input"
              className="block text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400"
            >
              Memory <span className="text-slate-400 dark:text-slate-500">· GiB</span>
            </label>
            <input
              id="ram-input"
              type="number"
              min={RAM_MIN}
              max={RAM_MAX}
              step={1}
              value={ramFixed ? String(displayedRamGB) : ramText}
              onFocus={() => (ramFocused.current = true)}
              disabled={ramFixed}
              onChange={(e) => {
                const v = e.target.value;
                setRamText(v);
                const n = Number(v);
                if (v !== '' && Number.isFinite(n) && n >= RAM_MIN && n <= RAM_MAX) {
                  onRamGB(Math.round(n));
                }
              }}
              onBlur={() => {
                ramFocused.current = false;
                const n = Number(ramText);
                if (Number.isFinite(n) && ramText !== '') {
                  const clamped = Math.max(RAM_MIN, Math.min(RAM_MAX, Math.round(n)));
                  setRamText(String(clamped));
                  onRamGB(clamped);
                } else {
                  setRamText(String(displayedRamGB));
                }
              }}
              className="mt-2 h-11 w-full rounded border border-slate-300 bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100 px-3 text-lg font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-500 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700"
            />
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{ramHint}</p>
          </div>
        </div>
      </section>

      {/* Row 2 — workload: context, min speed, weight quant, KV quant.
          Four cards wrap 2 per row on md+ so the quant selects + descriptions stay readable. */}
      <section>
        <h3 className="mb-2 text-sm font-semibold text-slate-700 dark:text-slate-200">Workload</h3>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
            <label
              htmlFor="ctx-select"
              className="block text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400"
            >
              Context length <span className="text-slate-400 dark:text-slate-500">· tokens</span>
            </label>
            <select
              id="ctx-select"
              value={contextLen}
              onChange={(e) => onContextLen(Number(e.target.value))}
              className="mt-2 h-11 w-full rounded border border-slate-300 bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100 px-3 text-lg font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700"
            >
              {CONTEXT_SNAPS.map((c) => (
                <option key={c} value={c}>
                  {formatContext(c)}
                </option>
              ))}
            </select>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              Tokens in scope (in + out)
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
            <label
              htmlFor="min-tps"
              className="block text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400"
            >
              Min speed <span className="text-slate-400 dark:text-slate-500">· tok/s</span>
            </label>
            <div className="mt-2 flex h-11 items-center gap-3">
              <input
                id="min-tps"
                aria-valuetext={`${minTps} tokens per second`}
                type="range"
                min={0}
                max={MIN_TPS_MAX}
                step={1}
                value={minTps}
                onChange={(e) => onMinTps(Number(e.target.value))}
                className="flex-1 accent-sky-600"
              />
              <span className="w-8 shrink-0 text-right tabular-nums text-lg font-semibold text-slate-900 dark:text-slate-100">
                {minTps}
              </span>
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              Slower models are filtered out.
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
            <label
              htmlFor="quant-select"
              className="block text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400"
            >
              Weight quant
            </label>
            <select
              id="quant-select"
              value={quant.id}
              onChange={(e) => {
                const id = e.target.value;
                if (id === AUTO_QUANT_ID) {
                  onQuant(AUTO_QUANT);
                  return;
                }
                const next = QUANT_LEVELS.find((q) => q.id === id);
                if (next) onQuant(next);
              }}
              className="mt-2 h-11 w-full rounded border border-slate-300 bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100 px-3 text-lg font-semibold focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700"
            >
              <option value={AUTO_QUANT_ID}>{AUTO_QUANT.name}</option>
              <option disabled>──────────</option>
              {QUANT_LEVELS.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.name}
                </option>
              ))}
            </select>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{quant.description}</p>
            {quant.id === AUTO_QUANT_ID && (
              <div className="mt-2 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <label htmlFor="min-quant-select">Lowest allowed</label>
                <select
                  id="min-quant-select"
                  value={minQuantId}
                  onChange={(e) => onMinQuant(e.target.value)}
                  className="h-9 min-w-0 flex-1 rounded border border-slate-300 bg-white px-1 text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  {QUANT_LEVELS.map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
            <label
              htmlFor="kv-quant-select"
              className="block text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400"
            >
              KV cache quant
            </label>
            <select
              id="kv-quant-select"
              value={kvQuant.id}
              onChange={(e) => {
                const id = e.target.value;
                if (id === AUTO_KV_QUANT_ID) {
                  onKvQuant(AUTO_KV_QUANT);
                  return;
                }
                const next = KV_CACHE_QUANT_LEVELS.find((q) => q.id === id);
                if (next) onKvQuant(next);
              }}
              className="mt-2 h-11 w-full rounded border border-slate-300 bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100 px-3 text-lg font-semibold focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700"
            >
              <option value={AUTO_KV_QUANT_ID}>{AUTO_KV_QUANT.name}</option>
              <option disabled>──────────</option>
              {KV_CACHE_QUANT_LEVELS.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.name}
                </option>
              ))}
            </select>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{kvQuant.description}</p>
          </div>
        </div>
      </section>
    </div>
  );
}
