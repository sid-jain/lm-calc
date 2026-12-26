#!/usr/bin/env tsx
/**
 * detect-device.ts — resolve the local hardware to a DEVICES id.
 *
 * Used by scripts/bench.sh when --gpu-id is omitted, and by
 * scripts/cloud-orchestrate.ts to ssh-detect each remote box without making
 * the user pin gpu_id in the manifest.
 *
 * Algorithm:
 *   1. Try Nvidia via nvidia-smi → match name + VRAM against the DEVICES table.
 *   2. Try Apple Silicon via sysctl, AMD via rocm-smi — currently both exit 3
 *      because bench.sh only supports CUDA today.
 *
 * On success, prints the matching DEVICES id to stdout, exit 0.
 * On failure, prints a diagnostic to stderr, exits non-zero.
 */
import { execFileSync } from 'node:child_process';
import { DEVICES } from '../src/lib/devices';
import { NVIDIA_PATTERNS, matchNvidia } from './lib/nvidiaMatch';

// Sanity-check: every pattern must reference a real DEVICES id. Otherwise the
// pattern table has rotted away from src/lib/devices.ts and silently mismaps.
for (const { deviceId } of NVIDIA_PATTERNS) {
  if (!DEVICES.find((d) => d.id === deviceId)) {
    console.error(`detect-device.ts: pattern table references unknown deviceId "${deviceId}"`);
    process.exit(99);
  }
}

function tryQuery(cmd: string, args: string[]): string | null {
  try {
    return execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return null;
  }
}

function detectNvidia(): string | null {
  const raw = tryQuery('nvidia-smi', [
    '--query-gpu=name,memory.total',
    '--format=csv,noheader,nounits',
  ]);
  if (!raw) return null;
  const firstLine = raw.split('\n')[0];
  const [name, vramStr] = firstLine.split(',').map((s) => s.trim());
  // Unified-memory parts (DGX Spark's GB10) report memory.total as [N/A]; those rows
  // match on name alone, so pass NaN through rather than bailing out.
  const vramMib = Number(vramStr);
  if (!name) return null;

  const result = matchNvidia(name, vramMib);
  if (result.kind === 'match') return result.deviceId;
  if (result.kind === 'laptop') {
    console.error(
      `detect-device.ts: "${name}" is a laptop GPU; its memory bandwidth differs from the desktop part. Pass --gpu-id explicitly (or a custom device) instead.`,
    );
    return null;
  }
  console.error(
    `detect-device.ts: nvidia-smi reports "${name}" (${vramMib} MiB) but no NVIDIA_PATTERNS row matched.`,
  );
  console.error(
    `Add a row to scripts/lib/nvidiaMatch.ts and a DEVICES entry in src/lib/devices.ts.`,
  );
  return null;
}

function detectAppleSilicon(): boolean {
  const brand = tryQuery('sysctl', ['-n', 'machdep.cpu.brand_string']);
  return !!brand && /Apple\s+M\d/i.test(brand);
}

function detectAmd(): boolean {
  return tryQuery('rocm-smi', ['--showproductname']) !== null;
}

function main(): void {
  const nv = detectNvidia();
  if (nv) {
    console.log(nv);
    return;
  }
  if (detectAppleSilicon()) {
    console.error(
      `detect-device.ts: Apple Silicon detected but bench.sh requires CUDA. Metal/MPS support is a TODO; pass --gpu-id manually if you have a workaround.`,
    );
    process.exit(3);
  }
  if (detectAmd()) {
    console.error(
      `detect-device.ts: AMD GPU detected but bench.sh requires CUDA. ROCm support is a TODO; pass --gpu-id manually if you have a workaround.`,
    );
    process.exit(3);
  }
  console.error(
    `detect-device.ts: no supported device detected. Pass --gpu-id explicitly (one of: ${DEVICES.map((d) => d.id).join(', ')}).`,
  );
  process.exit(1);
}

main();
