// Default profile values
export const DEFAULT_RAM = 16;
export const DEFAULT_CTX = 32768;
export const DEFAULT_QUANT_ID = 'q4_k_m';
// The entry-level M5 Macs (MacBook Air / Pro) ship with 16 GB, so the default pair is a
// real, current Mac.
export const DEFAULT_DEVICE_ID = 'apple-m5';
export const DEFAULT_BW = 150;

// Memory bucket thresholds (as a fraction of ramGB).
// totalGB ≤ ramGB * BUCKET_FITS_THRESHOLD → fits comfortably
// totalGB ≤ ramGB                          → tight
// otherwise                                → over
export const BUCKET_FITS_THRESHOLD = 0.9;

// Default recommender constraints
// Checked against the pessimistic end of the range at a full context window, so a 15
// floor still means ~25 tok/s typical: comfortable, not merely tolerable.
export const DEFAULT_MIN_TPS = 15;
// Lowest weight quant the recommender may pick on Auto. Below Q4 quality drops off a
// cliff (Q3_K_M loses ~0.15, Q2_K ~0.4 vs ~0.04 for Q4_K_M), and with biggest-first
// ranking those heavily-quantized models would otherwise top the list.
export const DEFAULT_MIN_QUANT_ID = 'q4_k_m';

// Above this decode depth, quantized (non-FP16) KV stops being bandwidth-bound: dequant
// compute dominates. The measurement tests skip the speed band there and the decode chart
// shades it. See METHODOLOGY.md "Decode speed limits".
export const COMPUTE_DOMINATED_DEPTH = 16384;

// Charts: one series per palette colour (the palette in chartScales.ts has this many).
export const MAX_SERIES = 6;

// Input limits, shared by the controls and the URL parser so a hand-edited link can't
// set a value the UI can't display.
export const RAM_MIN = 1;
export const RAM_MAX = 1024;
export const MIN_TPS_MAX = 100;
export const BW_MIN = 1;
export const BW_MAX = 20000;
