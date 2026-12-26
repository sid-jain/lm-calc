export type DeviceCategory = 'system' | 'apple' | 'nvidia' | 'amd' | 'intel' | 'custom';

export interface Device {
  id: string;
  name: string;
  category: DeviceCategory;
  bandwidthGBps: number;
  /** Fixed VRAM in GiB: as sold for consumer cards; datacenter/cloud parts list what
   *  nvidia-smi reports (ECC on GDDR, HBM reserve). */
  memoryGB?: number;
  /** Unified memory shared with the OS (non-Apple): RAM is user-set, no default cap. */
  unifiedMemory?: boolean;
}

export const CUSTOM_DEVICE_ID = 'custom';

// Ids are stable URL keys: never rename one. (Older Apple Max ids carry CPU core counts,
// e.g. apple-m4-max-14c, while their names give GPU cores.)
export const DEVICES: Device[] = [
  { id: 'ddr4-dual', name: 'DDR4 dual-channel', category: 'system', bandwidthGBps: 51 },
  { id: 'ddr5-dual', name: 'DDR5 dual-channel', category: 'system', bandwidthGBps: 89 },
  { id: 'ddr5-quad', name: 'DDR5 quad-channel (HEDT)', category: 'system', bandwidthGBps: 178 },
  // Server sockets at DDR5-5600 like the rows above (Xeon 8-channel, EPYC 12-channel).
  { id: 'ddr5-8ch', name: 'DDR5 8-channel (server)', category: 'system', bandwidthGBps: 358 },
  { id: 'ddr5-12ch', name: 'DDR5 12-channel (server)', category: 'system', bandwidthGBps: 538 },

  { id: 'apple-m1', name: 'Apple M1', category: 'apple', bandwidthGBps: 68 },
  { id: 'apple-m1-pro', name: 'Apple M1 Pro', category: 'apple', bandwidthGBps: 200 },
  { id: 'apple-m1-max', name: 'Apple M1 Max', category: 'apple', bandwidthGBps: 400 },
  { id: 'apple-m1-ultra', name: 'Apple M1 Ultra', category: 'apple', bandwidthGBps: 800 },
  { id: 'apple-m2', name: 'Apple M2', category: 'apple', bandwidthGBps: 100 },
  { id: 'apple-m2-pro', name: 'Apple M2 Pro', category: 'apple', bandwidthGBps: 200 },
  { id: 'apple-m2-max', name: 'Apple M2 Max', category: 'apple', bandwidthGBps: 400 },
  { id: 'apple-m2-ultra', name: 'Apple M2 Ultra', category: 'apple', bandwidthGBps: 800 },
  { id: 'apple-m3', name: 'Apple M3', category: 'apple', bandwidthGBps: 100 },
  { id: 'apple-m3-pro', name: 'Apple M3 Pro', category: 'apple', bandwidthGBps: 150 },
  {
    id: 'apple-m3-max-14c',
    name: 'Apple M3 Max (30-core GPU)',
    category: 'apple',
    bandwidthGBps: 300,
  },
  { id: 'apple-m3-max', name: 'Apple M3 Max (40-core GPU)', category: 'apple', bandwidthGBps: 400 },
  { id: 'apple-m3-ultra', name: 'Apple M3 Ultra', category: 'apple', bandwidthGBps: 819 },
  { id: 'apple-m4', name: 'Apple M4', category: 'apple', bandwidthGBps: 120 },
  { id: 'apple-m4-pro', name: 'Apple M4 Pro', category: 'apple', bandwidthGBps: 273 },
  {
    id: 'apple-m4-max-14c',
    name: 'Apple M4 Max (32-core GPU)',
    category: 'apple',
    bandwidthGBps: 410,
  },
  { id: 'apple-m4-max', name: 'Apple M4 Max (40-core GPU)', category: 'apple', bandwidthGBps: 546 },
  { id: 'apple-m5', name: 'Apple M5', category: 'apple', bandwidthGBps: 153 },
  { id: 'apple-m5-pro', name: 'Apple M5 Pro', category: 'apple', bandwidthGBps: 307 },
  {
    id: 'apple-m5-max-32c',
    name: 'Apple M5 Max (32-core GPU)',
    category: 'apple',
    bandwidthGBps: 460,
  },
  { id: 'apple-m5-max', name: 'Apple M5 Max (40-core GPU)', category: 'apple', bandwidthGBps: 614 },
  { id: 'apple-m5-ultra', name: 'Apple M5 Ultra', category: 'apple', bandwidthGBps: 1228 },

  // RTX 30 series
  {
    id: 'rtx-3060-12gb',
    name: 'Nvidia RTX 3060 12GB',
    category: 'nvidia',
    bandwidthGBps: 360,
    memoryGB: 12,
  },
  {
    id: 'rtx-3060-ti',
    name: 'Nvidia RTX 3060 Ti',
    category: 'nvidia',
    bandwidthGBps: 448,
    memoryGB: 8,
  },
  { id: 'rtx-3070', name: 'Nvidia RTX 3070', category: 'nvidia', bandwidthGBps: 448, memoryGB: 8 },
  {
    id: 'rtx-3070-ti',
    name: 'Nvidia RTX 3070 Ti',
    category: 'nvidia',
    bandwidthGBps: 608,
    memoryGB: 8,
  },
  {
    id: 'rtx-3080-10gb',
    name: 'Nvidia RTX 3080 10GB',
    category: 'nvidia',
    bandwidthGBps: 760,
    memoryGB: 10,
  },
  {
    id: 'rtx-3080-12gb',
    name: 'Nvidia RTX 3080 12GB',
    category: 'nvidia',
    bandwidthGBps: 912,
    memoryGB: 12,
  },
  {
    id: 'rtx-3080-ti',
    name: 'Nvidia RTX 3080 Ti',
    category: 'nvidia',
    bandwidthGBps: 912,
    memoryGB: 12,
  },
  { id: 'rtx-3090', name: 'Nvidia RTX 3090', category: 'nvidia', bandwidthGBps: 936, memoryGB: 24 },
  {
    id: 'rtx-3090-ti',
    name: 'Nvidia RTX 3090 Ti',
    category: 'nvidia',
    bandwidthGBps: 1008,
    memoryGB: 24,
  },
  // RTX 40 series
  { id: 'rtx-4060', name: 'Nvidia RTX 4060', category: 'nvidia', bandwidthGBps: 272, memoryGB: 8 },
  {
    id: 'rtx-4060-ti-8gb',
    name: 'Nvidia RTX 4060 Ti 8GB',
    category: 'nvidia',
    bandwidthGBps: 288,
    memoryGB: 8,
  },
  {
    id: 'rtx-4060-ti-16gb',
    name: 'Nvidia RTX 4060 Ti 16GB',
    category: 'nvidia',
    bandwidthGBps: 288,
    memoryGB: 16,
  },
  { id: 'rtx-4070', name: 'Nvidia RTX 4070', category: 'nvidia', bandwidthGBps: 504, memoryGB: 12 },
  {
    id: 'rtx-4070-super',
    name: 'Nvidia RTX 4070 Super',
    category: 'nvidia',
    bandwidthGBps: 504,
    memoryGB: 12,
  },
  {
    id: 'rtx-4070-ti',
    name: 'Nvidia RTX 4070 Ti',
    category: 'nvidia',
    bandwidthGBps: 504,
    memoryGB: 12,
  },
  {
    id: 'rtx-4070-ti-super',
    name: 'Nvidia RTX 4070 Ti Super',
    category: 'nvidia',
    bandwidthGBps: 672,
    memoryGB: 16,
  },
  { id: 'rtx-4080', name: 'Nvidia RTX 4080', category: 'nvidia', bandwidthGBps: 717, memoryGB: 16 },
  {
    id: 'rtx-4080-super',
    name: 'Nvidia RTX 4080 Super',
    category: 'nvidia',
    bandwidthGBps: 736,
    memoryGB: 16,
  },
  {
    id: 'rtx-4090',
    name: 'Nvidia RTX 4090',
    category: 'nvidia',
    bandwidthGBps: 1008,
    memoryGB: 24,
  },
  // RTX 50 series
  { id: 'rtx-5060', name: 'Nvidia RTX 5060', category: 'nvidia', bandwidthGBps: 448, memoryGB: 8 },
  {
    id: 'rtx-5060-ti-8gb',
    name: 'Nvidia RTX 5060 Ti 8GB',
    category: 'nvidia',
    bandwidthGBps: 448,
    memoryGB: 8,
  },
  {
    id: 'rtx-5060-ti-16gb',
    name: 'Nvidia RTX 5060 Ti 16GB',
    category: 'nvidia',
    bandwidthGBps: 448,
    memoryGB: 16,
  },
  { id: 'rtx-5070', name: 'Nvidia RTX 5070', category: 'nvidia', bandwidthGBps: 672, memoryGB: 12 },
  {
    id: 'rtx-5070-ti',
    name: 'Nvidia RTX 5070 Ti',
    category: 'nvidia',
    bandwidthGBps: 896,
    memoryGB: 16,
  },
  { id: 'rtx-5080', name: 'Nvidia RTX 5080', category: 'nvidia', bandwidthGBps: 960, memoryGB: 16 },
  {
    id: 'rtx-5090',
    name: 'Nvidia RTX 5090',
    category: 'nvidia',
    bandwidthGBps: 1792,
    memoryGB: 32,
  },
  // Workstation
  {
    id: 'rtx-a6000',
    name: 'Nvidia RTX A6000',
    category: 'nvidia',
    bandwidthGBps: 768,
    memoryGB: 48,
  },
  {
    id: 'rtx-6000-ada',
    name: 'Nvidia RTX 6000 Ada',
    category: 'nvidia',
    bandwidthGBps: 960,
    memoryGB: 48,
  },
  {
    id: 'rtx-pro-4000-blackwell',
    name: 'Nvidia RTX PRO 4000 Blackwell',
    category: 'nvidia',
    bandwidthGBps: 672,
    memoryGB: 24,
  },
  {
    id: 'rtx-pro-4000-blackwell-sff',
    name: 'Nvidia RTX PRO 4000 Blackwell SFF',
    category: 'nvidia',
    bandwidthGBps: 432,
    memoryGB: 24,
  },
  {
    id: 'rtx-pro-5000-blackwell',
    name: 'Nvidia RTX PRO 5000 Blackwell',
    category: 'nvidia',
    bandwidthGBps: 1344,
    memoryGB: 48,
  },
  {
    id: 'rtx-pro-6000-blackwell',
    name: 'Nvidia RTX PRO 6000 Blackwell',
    category: 'nvidia',
    bandwidthGBps: 1792,
    memoryGB: 96,
  },
  // Unified LPDDR5X (128 GB, shared with the OS), so RAM stays user-set like Apple Silicon.
  {
    id: 'dgx-spark',
    name: 'Nvidia DGX Spark',
    category: 'nvidia',
    bandwidthGBps: 273,
    unifiedMemory: true,
  },
  {
    id: 'jetson-agx-thor',
    name: 'Nvidia Jetson AGX Thor',
    category: 'nvidia',
    bandwidthGBps: 273,
    unifiedMemory: true,
  },
  // Datacenter / cloud
  {
    id: 'tesla-p40',
    name: 'Nvidia Tesla P40',
    category: 'nvidia',
    bandwidthGBps: 347,
    memoryGB: 24,
  },
  // Datacenter parts list the capacity nvidia-smi reports, not the marketed figure: HBM
  // parts expose a little less than sold (V100 16160 / 32510 MiB, H100 81559, H100 NVL 95830, H200 143771, B200 183359).
  {
    id: 'v100-16gb',
    name: 'Nvidia V100 16GB',
    category: 'nvidia',
    bandwidthGBps: 900,
    memoryGB: 15.8,
  },
  {
    id: 'v100-32gb',
    name: 'Nvidia V100 32GB',
    category: 'nvidia',
    bandwidthGBps: 900,
    memoryGB: 31.7,
  },
  // ECC is on by default on these GDDR cloud cards and costs ~6% of capacity, so they
  // list what nvidia-smi reports (15360 / 23034 / 23028 / 46068 MiB), not the marketed
  // 16/24/48 GB.
  { id: 't4', name: 'Nvidia T4', category: 'nvidia', bandwidthGBps: 320, memoryGB: 15 },
  { id: 'l4', name: 'Nvidia L4', category: 'nvidia', bandwidthGBps: 300, memoryGB: 22.5 },
  { id: 'a10g', name: 'Nvidia A10G', category: 'nvidia', bandwidthGBps: 600, memoryGB: 22.5 },
  { id: 'a40', name: 'Nvidia A40', category: 'nvidia', bandwidthGBps: 696, memoryGB: 45 },
  { id: 'l40', name: 'Nvidia L40', category: 'nvidia', bandwidthGBps: 864, memoryGB: 45 },
  { id: 'l40s', name: 'Nvidia L40S', category: 'nvidia', bandwidthGBps: 864, memoryGB: 45 },
  {
    id: 'a100-40gb',
    name: 'Nvidia A100 40GB',
    category: 'nvidia',
    bandwidthGBps: 1555,
    memoryGB: 40,
  },
  {
    id: 'a100-80gb',
    name: 'Nvidia A100 80GB PCIe',
    category: 'nvidia',
    bandwidthGBps: 1935,
    memoryGB: 80,
  },
  {
    id: 'a100-80gb-sxm',
    name: 'Nvidia A100 80GB SXM',
    category: 'nvidia',
    bandwidthGBps: 2039,
    memoryGB: 80,
  },
  {
    id: 'h100-pcie',
    name: 'Nvidia H100 PCIe',
    category: 'nvidia',
    bandwidthGBps: 2000,
    memoryGB: 79.6,
  },
  {
    id: 'h100-nvl',
    name: 'Nvidia H100 NVL',
    category: 'nvidia',
    bandwidthGBps: 3938,
    memoryGB: 93.6,
  },
  {
    id: 'h100-sxm',
    name: 'Nvidia H100 SXM',
    category: 'nvidia',
    bandwidthGBps: 3350,
    memoryGB: 79.6,
  },
  {
    id: 'h200-sxm',
    name: 'Nvidia H200 SXM',
    category: 'nvidia',
    bandwidthGBps: 4800,
    memoryGB: 140.4,
  },
  { id: 'b200', name: 'Nvidia B200', category: 'nvidia', bandwidthGBps: 8000, memoryGB: 179 },

  { id: 'rx-6800-xt', name: 'AMD RX 6800 XT', category: 'amd', bandwidthGBps: 512, memoryGB: 16 },
  { id: 'rx-6900-xt', name: 'AMD RX 6900 XT', category: 'amd', bandwidthGBps: 512, memoryGB: 16 },
  { id: 'rx-7600-xt', name: 'AMD RX 7600 XT', category: 'amd', bandwidthGBps: 288, memoryGB: 16 },
  { id: 'rx-7800-xt', name: 'AMD RX 7800 XT', category: 'amd', bandwidthGBps: 624, memoryGB: 16 },
  { id: 'rx-7900-gre', name: 'AMD RX 7900 GRE', category: 'amd', bandwidthGBps: 576, memoryGB: 16 },
  { id: 'rx-7900-xt', name: 'AMD RX 7900 XT', category: 'amd', bandwidthGBps: 800, memoryGB: 20 },
  { id: 'rx-7900-xtx', name: 'AMD RX 7900 XTX', category: 'amd', bandwidthGBps: 960, memoryGB: 24 },
  {
    id: 'rx-9060-xt-16gb',
    name: 'AMD RX 9060 XT 16GB',
    category: 'amd',
    bandwidthGBps: 320,
    memoryGB: 16,
  },
  { id: 'rx-9070', name: 'AMD RX 9070', category: 'amd', bandwidthGBps: 640, memoryGB: 16 },
  { id: 'rx-9070-xt', name: 'AMD RX 9070 XT', category: 'amd', bandwidthGBps: 640, memoryGB: 16 },
  {
    id: 'radeon-ai-pro-r9700',
    name: 'AMD Radeon AI PRO R9700',
    category: 'amd',
    bandwidthGBps: 640,
    memoryGB: 32,
  },
  {
    id: 'radeon-pro-w7900',
    name: 'AMD Radeon PRO W7900',
    category: 'amd',
    bandwidthGBps: 864,
    memoryGB: 48,
  },
  {
    id: 'mi50-32gb',
    name: 'AMD Instinct MI50 32GB',
    category: 'amd',
    bandwidthGBps: 1024,
    memoryGB: 32,
  },
  // Strix Halo APU: 256-bit LPDDR5X-8000 unified memory, sold in 32–128 GB configs.
  {
    id: 'ryzen-ai-max-395',
    name: 'AMD Ryzen AI Max+ 395',
    category: 'amd',
    bandwidthGBps: 256,
    unifiedMemory: true,
  },
  {
    id: 'mi300x',
    name: 'AMD Instinct MI300X',
    category: 'amd',
    bandwidthGBps: 5300,
    memoryGB: 192,
  },

  {
    id: 'arc-a770',
    name: 'Intel Arc A770 16GB',
    category: 'intel',
    bandwidthGBps: 560,
    memoryGB: 16,
  },
  { id: 'arc-b580', name: 'Intel Arc B580', category: 'intel', bandwidthGBps: 456, memoryGB: 12 },
  {
    id: 'arc-pro-b60',
    name: 'Intel Arc Pro B60',
    category: 'intel',
    bandwidthGBps: 456,
    memoryGB: 24,
  },
  {
    id: 'arc-pro-b70',
    name: 'Intel Arc Pro B70',
    category: 'intel',
    bandwidthGBps: 608,
    memoryGB: 32,
  },
];

export const CATEGORY_LABELS: Record<Exclude<DeviceCategory, 'custom'>, string> = {
  system: 'System memory',
  apple: 'Apple Silicon',
  nvidia: 'Nvidia GPU',
  amd: 'AMD GPU / APU',
  intel: 'Intel GPU',
};

const GIB_IN_GB = 2 ** 30 / 1e9; // 1.073741824

/**
 * Memory capacities are sold in binary units: a "24 GB" GPU or a "16 GB" Mac holds
 * 24 / 16 GiB. Estimates are decimal GB (1e9 bytes), so convert before comparing.
 */
export function gibToGB(gib: number): number {
  return gib * GIB_IN_GB;
}

/** A preset's fixed VRAM in decimal GB, or undefined for user-set (unified/system) RAM. */
export function vramGB(device: Pick<Device, 'memoryGB'>): number | undefined {
  return device.memoryGB === undefined ? undefined : gibToGB(device.memoryGB);
}

/**
 * Share of unified memory macOS lets the GPU wire by default (Metal's
 * recommendedMaxWorkingSetSize): about 2/3 up to 36 GiB, 3/4 above. Raisable with
 * `sudo sysctl iogpu.wired_limit_mb=…`.
 */
export function appleGpuFraction(ramGiB: number): number {
  return ramGiB <= 36 ? 2 / 3 : 0.75;
}

/**
 * The memory budget the recommender and charts compare estimates against, in decimal GB:
 * fixed VRAM for GPU presets, otherwise the user's RAM (GiB) — capped to the GPU-wirable
 * share on Apple Silicon.
 */
export function usableMemoryGB(
  device: Pick<Device, 'memoryGB' | 'category'>,
  ramGiB: number,
): number {
  const fixed = vramGB(device);
  if (fixed !== undefined) return fixed;
  const fraction = device.category === 'apple' ? appleGpuFraction(ramGiB) : 1;
  return gibToGB(ramGiB) * fraction;
}
