// Map an nvidia-smi (name, memory.total MiB) pair to a src/lib/devices.ts id. Kept apart
// from detect-device.ts (which runs on import) so the table can be unit-tested.

// Pattern table for Nvidia. Order matters — most specific first (e.g. "RTX 3090
// Ti" before "RTX 3090"). VRAM tiebreaks ambiguous patterns by tolerating ±1024 MiB
// of slack against nvidia-smi's reported total (drivers reserve some).
//
// Adding a new GPU: add a row here AND a matching entry to src/lib/devices.ts.
// detect-device.ts errors out at startup if a referenced deviceId is missing.
// vramMib null: match on name alone (unified-memory parts, where nvidia-smi reports
// memory.total as [N/A]).
export const NVIDIA_PATTERNS: Array<{
  pattern: RegExp;
  vramMib: number | null;
  deviceId: string;
}> = [
  { pattern: /rtx\s*3060\s*ti/, vramMib: 8192, deviceId: 'rtx-3060-ti' },
  { pattern: /rtx\s*3060(?!\s*ti)/, vramMib: 12288, deviceId: 'rtx-3060-12gb' },
  { pattern: /rtx\s*3070\s*ti/, vramMib: 8192, deviceId: 'rtx-3070-ti' },
  { pattern: /rtx\s*3070(?!\s*ti)/, vramMib: 8192, deviceId: 'rtx-3070' },
  { pattern: /rtx\s*3080\s*ti/, vramMib: 12288, deviceId: 'rtx-3080-ti' },
  { pattern: /rtx\s*3080(?!\s*ti)/, vramMib: 10240, deviceId: 'rtx-3080-10gb' },
  { pattern: /rtx\s*3080(?!\s*ti)/, vramMib: 12288, deviceId: 'rtx-3080-12gb' },
  { pattern: /rtx\s*3090\s*ti/, vramMib: 24576, deviceId: 'rtx-3090-ti' },
  { pattern: /rtx\s*3090/, vramMib: 24576, deviceId: 'rtx-3090' },
  { pattern: /rtx\s*4060\s*ti/, vramMib: 16384, deviceId: 'rtx-4060-ti-16gb' },
  { pattern: /rtx\s*4060\s*ti/, vramMib: 8192, deviceId: 'rtx-4060-ti-8gb' },
  { pattern: /rtx\s*4060(?!\s*ti)/, vramMib: 8192, deviceId: 'rtx-4060' },
  { pattern: /rtx\s*4070\s*ti\s*super/, vramMib: 16384, deviceId: 'rtx-4070-ti-super' },
  { pattern: /rtx\s*4070\s*ti/, vramMib: 12288, deviceId: 'rtx-4070-ti' },
  { pattern: /rtx\s*4070\s*super/, vramMib: 12288, deviceId: 'rtx-4070-super' },
  { pattern: /rtx\s*4070(?!\s*(ti|super))/, vramMib: 12288, deviceId: 'rtx-4070' },
  { pattern: /rtx\s*4080\s*super/, vramMib: 16384, deviceId: 'rtx-4080-super' },
  { pattern: /rtx\s*4080/, vramMib: 16384, deviceId: 'rtx-4080' },
  { pattern: /rtx\s*4090/, vramMib: 24576, deviceId: 'rtx-4090' },
  { pattern: /rtx\s*5090/, vramMib: 32768, deviceId: 'rtx-5090' },
  { pattern: /rtx\s*5080/, vramMib: 16384, deviceId: 'rtx-5080' },
  { pattern: /rtx\s*5070\s*ti/, vramMib: 16384, deviceId: 'rtx-5070-ti' },
  { pattern: /rtx\s*5070(?!\s*ti)/, vramMib: 12288, deviceId: 'rtx-5070' },
  { pattern: /rtx\s*5060\s*ti/, vramMib: 16384, deviceId: 'rtx-5060-ti-16gb' },
  { pattern: /rtx\s*5060\s*ti/, vramMib: 8192, deviceId: 'rtx-5060-ti-8gb' },
  { pattern: /rtx\s*5060(?!\s*ti)/, vramMib: 8192, deviceId: 'rtx-5060' },
  // The SFF Edition shares the name and 24 GB but has a 192-bit bus (432 vs 672 GB/s).
  { pattern: /rtx\s*pro\s*4000.*\bsff\b/, vramMib: 24576, deviceId: 'rtx-pro-4000-blackwell-sff' },
  { pattern: /rtx\s*pro\s*4000/, vramMib: 24576, deviceId: 'rtx-pro-4000-blackwell' },
  { pattern: /rtx\s*pro\s*5000/, vramMib: 49152, deviceId: 'rtx-pro-5000-blackwell' },
  { pattern: /rtx\s*pro\s*6000/, vramMib: 98304, deviceId: 'rtx-pro-6000-blackwell' },
  { pattern: /rtx\s*6000\s*ada/, vramMib: 49152, deviceId: 'rtx-6000-ada' },
  { pattern: /rtx\s*a6000/, vramMib: 49152, deviceId: 'rtx-a6000' },
  { pattern: /\bgb10\b/, vramMib: null, deviceId: 'dgx-spark' },
  { pattern: /tesla\s*p40/, vramMib: 24576, deviceId: 'tesla-p40' },
  { pattern: /\bthor\b/, vramMib: null, deviceId: 'jetson-agx-thor' },
  { pattern: /\bv100\b/, vramMib: 16160, deviceId: 'v100-16gb' },
  { pattern: /\bv100\b/, vramMib: 32510, deviceId: 'v100-32gb' },
  // Cloud parts: VRAM values are what nvidia-smi reports (ECC reserve included).
  { pattern: /\bt4\b/, vramMib: 15360, deviceId: 't4' },
  { pattern: /\ba40\b/, vramMib: 46068, deviceId: 'a40' },
  { pattern: /\bl40\b(?!s)/, vramMib: 46068, deviceId: 'l40' },
  { pattern: /\bl4\b/, vramMib: 23034, deviceId: 'l4' },
  { pattern: /a10g/, vramMib: 23028, deviceId: 'a10g' },
  { pattern: /l40s/, vramMib: 46068, deviceId: 'l40s' },
  { pattern: /a100.*40/, vramMib: 40960, deviceId: 'a100-40gb' },
  { pattern: /a100.*sxm.*80/, vramMib: 81920, deviceId: 'a100-80gb-sxm' },
  { pattern: /a100.*80/, vramMib: 81920, deviceId: 'a100-80gb' },
  { pattern: /h100.*nvl/, vramMib: 95830, deviceId: 'h100-nvl' },
  { pattern: /h100.*(sxm|hbm)/, vramMib: 81559, deviceId: 'h100-sxm' },
  { pattern: /h100.*pcie/, vramMib: 81559, deviceId: 'h100-pcie' },
  { pattern: /h100/, vramMib: 81559, deviceId: 'h100-sxm' }, // ambiguous → SXM is the typical cloud variant
  { pattern: /h200/, vramMib: 143771, deviceId: 'h200-sxm' },
  { pattern: /b200/, vramMib: 183359, deviceId: 'b200' },
];

// Laptop parts share desktop names ("RTX 5060 Laptop GPU") and often the same VRAM, but run
// narrower/slower memory, so matching them would save bench runs under the wrong device.
// ("Max-Q" alone is not a laptop marker: RTX PRO 6000 Blackwell Max-Q is a desktop card.)
const LAPTOP = /\b(laptop|mobile)\b/;

export type NvidiaMatch =
  | { kind: 'match'; deviceId: string }
  | { kind: 'laptop' }
  | { kind: 'unknown' };

export function matchNvidia(name: string, vramMib: number): NvidiaMatch {
  const normalized = name.toLowerCase();
  if (LAPTOP.test(normalized)) return { kind: 'laptop' };
  for (const { pattern, vramMib: expected, deviceId } of NVIDIA_PATTERNS) {
    if (!pattern.test(normalized)) continue;
    if (expected !== null && !(Math.abs(vramMib - expected) <= 1024)) continue;
    return { kind: 'match', deviceId };
  }
  return { kind: 'unknown' };
}
