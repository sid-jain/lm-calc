#!/usr/bin/env tsx
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setDefaultResultOrder } from 'node:dns';
import { ModelsSchema } from '../src/lib/schema';
import type { AttentionType, Model } from '../src/lib/types';
import {
  checkParamsOverride,
  checkSourceOverrides,
  flattenConfig,
  isQuantizedCheckpoint,
  compressedLayout,
  detectAttention,
  mlaExtras,
  unmodeledAttentionKeys,
  fullLayerKvShape,
  mixedWindow,
  type HfConfig,
} from './lib/hfArch';

setDefaultResultOrder('ipv4first');

const __dirname = dirname(fileURLToPath(import.meta.url));
const SOURCES_PATH = resolve(__dirname, 'model-sources.json');
const OUTPUT_PATH = resolve(__dirname, '../src/data/models.json');
const HF_TOKEN = process.env.HF_TOKEN ?? process.env.HUGGINGFACE_HUB_TOKEN;

// One entry per model. `hfRepo` is the only required field — everything else is auto-derived
// from the model's config.json and safetensors metadata. The optional overrides handle the
// cases auto-derivation can't (MoE active params, gated repos, hand-crafted display names).
interface SourceEntry {
  hfRepo: string;
  configRepo?: string;
  displayName?: string;
  developer?: string;
  activeParams?: number;
  // Total params in billions, for repos HF can't count (e.g. consolidated-* shards with no
  // model.safetensors.index.json). Take it from the model card.
  params?: number;
  // Native context in tokens when config.json's max_position_embeddings overstates it
  // (e.g. a RoPE-scaled ceiling the model card doesn't support). Take it from the card.
  maxContext?: number;
  attentionOverride?: AttentionType;
}

interface HfApiResponse {
  safetensors?: {
    parameters?: Record<string, number>;
    total?: number;
  };
}

// Owner-prefix → developer name. Falls back to a prettified slug if unknown,
// or the user can override with `developer` in the source entry.
const DEVELOPER_BY_OWNER: Record<string, string> = {
  'meta-llama': 'Meta',
  Qwen: 'Alibaba',
  mistralai: 'Mistral AI',
  google: 'Google',
  microsoft: 'Microsoft',
  'deepseek-ai': 'DeepSeek',
  moonshotai: 'Moonshot AI',
  openai: 'OpenAI',
  'zai-org': 'Z.ai',
};

function repoTail(hfRepo: string): string {
  const slash = hfRepo.indexOf('/');
  return slash === -1 ? hfRepo : hfRepo.slice(slash + 1);
}

function deriveId(hfRepo: string): string {
  return repoTail(hfRepo)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Mechanical: take the repo's tail, replace dashes/underscores with spaces, capitalize the
// first letter. No suffix stripping, no size-letter uppercasing, no letter-digit splitting —
// every transformation past this point is a curation decision, and we'd rather show what HF
// actually publishes than make per-model judgment calls.
function deriveDisplayName(hfRepo: string): string {
  const tail = repoTail(hfRepo).replace(/[-_]+/g, ' ').trim();
  return tail.charAt(0).toUpperCase() + tail.slice(1);
}

function deriveDeveloper(hfRepo: string): string {
  const owner = hfRepo.split('/')[0] ?? hfRepo;
  if (DEVELOPER_BY_OWNER[owner]) return DEVELOPER_BY_OWNER[owner];
  // Prettify the slug as a fallback. Users can override.
  return owner.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

async function fetchConfig(repo: string): Promise<HfConfig> {
  const url = `https://huggingface.co/${repo}/raw/main/config.json`;
  const headers: Record<string, string> = {};
  if (HF_TOKEN) headers.Authorization = `Bearer ${HF_TOKEN}`;
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const hint =
      res.status === 401
        ? ' (gated repo — set HF_TOKEN or use a public mirror via "configRepo")'
        : '';
    throw new Error(`Failed to fetch ${url}: ${res.status} ${res.statusText}${hint}`);
  }
  // Multimodal models (Gemma 3 4B+, Llama 4, Qwen 3.6) nest the text architecture under
  // text_config; flattenConfig keeps the top-level storage keys alongside it.
  return flattenConfig((await res.json()) as Record<string, unknown>);
}

// Bytes-per-param for the dtype labels HF uses in `torch_dtype` / `dtype`.
const BYTES_PER_DTYPE: Record<string, number> = {
  float16: 2,
  bfloat16: 2,
  float32: 4,
  float: 4,
  float64: 8,
};

function bytesPerParam(cfg: HfConfig): number {
  const dtype = cfg.torch_dtype ?? cfg.dtype;
  if (typeof dtype === 'string' && BYTES_PER_DTYPE[dtype]) return BYTES_PER_DTYPE[dtype];
  return 2; // bf16/fp16 is the modern default
}

async function fetchHfJson<T>(url: string): Promise<T | null> {
  const headers: Record<string, string> = {};
  if (HF_TOKEN) headers.Authorization = `Bearer ${HF_TOKEN}`;
  const res = await fetch(url, { headers });
  if (!res.ok) return null;
  return (await res.json()) as T;
}

async function fetchParams(repo: string, cfg: HfConfig): Promise<number> {
  // Fast path: HF API exposes parameter counts directly when its scanner has run.
  const apiUrl = `https://huggingface.co/api/models/${repo}`;
  const api = await fetchHfJson<HfApiResponse>(apiUrl);
  if (api?.safetensors) {
    const total =
      api.safetensors.total ??
      (api.safetensors.parameters
        ? Object.values(api.safetensors.parameters).reduce((a, b) => a + b, 0)
        : null);
    if (total) return Math.round((total / 1e9) * 1000) / 1000;
  }

  // The byte-count fallbacks below divide by torch_dtype, but quantized checkpoints (FP8
  // DeepSeek / GLM / Mistral Large, MXFP4 gpt-oss) still declare bfloat16 and would come
  // out at half or a quarter of their real size. Make the human supply the count.
  if (isQuantizedCheckpoint(cfg)) {
    throw new Error(
      `${repo}: HF API has no param count and the checkpoint is quantized, so bytes can't ` +
        `be converted to params. Add a "params" override (billions) from the model card.`,
    );
  }

  // Fallback: read the safetensors shard index for sharded repos. metadata.total_size is
  // raw bytes — divide by bytes-per-param from the model's dtype.
  const indexUrl = `https://huggingface.co/${repo}/raw/main/model.safetensors.index.json`;
  const index = await fetchHfJson<{ metadata?: { total_size?: number } }>(indexUrl);
  const totalSize = index?.metadata?.total_size;
  if (totalSize) {
    const params = totalSize / bytesPerParam(cfg);
    return Math.round((params / 1e9) * 1000) / 1000;
  }

  // Final fallback: a single-shard repo with model.safetensors. The HEAD's X-Linked-Size
  // header carries the LFS-pointed file size; Content-Length lies for LFS pointers.
  const headRes = await fetch(`https://huggingface.co/${repo}/resolve/main/model.safetensors`, {
    method: 'HEAD',
    redirect: 'follow',
    headers: HF_TOKEN ? { Authorization: `Bearer ${HF_TOKEN}` } : {},
  });
  if (headRes.ok) {
    const size = Number(
      headRes.headers.get('x-linked-size') ?? headRes.headers.get('content-length'),
    );
    if (size > 0) {
      const params = size / bytesPerParam(cfg);
      return Math.round((params / 1e9) * 1000) / 1000;
    }
  }

  throw new Error(
    `${repo}: could not determine parameter count from HF API, safetensors index, or single-file HEAD. ` +
      `The repo may use pytorch_model.bin only — add a "params" override or check the repo.`,
  );
}

function detectMoE(cfg: HfConfig): boolean {
  return Boolean(cfg.num_experts || cfg.num_local_experts || cfg.n_routed_experts);
}

function requireField<T>(value: T | undefined | null, name: string, repo: string): T {
  if (value === undefined || value === null) {
    throw new Error(`Missing required field "${name}" in config.json for ${repo}`);
  }
  return value;
}

async function buildModel(src: SourceEntry): Promise<Model> {
  const fetchFrom = src.configRepo ?? src.hfRepo;
  const cfg = await fetchConfig(fetchFrom);
  checkParamsOverride(src.hfRepo, src.params);
  const params = src.params ?? (await fetchParams(fetchFrom, cfg));

  const hiddenSize = requireField(cfg.hidden_size, 'hidden_size', fetchFrom);
  const layers = requireField(cfg.num_hidden_layers, 'num_hidden_layers', fetchFrom);
  const attnHeads = requireField(cfg.num_attention_heads, 'num_attention_heads', fetchFrom);
  const kvHeads = cfg.num_key_value_heads ?? attnHeads;
  const vocabSize = requireField(cfg.vocab_size, 'vocab_size', fetchFrom);
  const maxContext =
    src.maxContext ??
    requireField(cfg.max_position_embeddings, 'max_position_embeddings', fetchFrom);
  const tiedEmbeddings = cfg.tie_word_embeddings ?? false;
  const headDim = cfg.head_dim ?? Math.floor(hiddenSize / attnHeads);

  const isMoE = detectMoE(cfg);
  checkSourceOverrides(src, isMoE);

  const { type: attentionType, fullAttentionRatio } = detectAttention(
    src.attentionOverride,
    attnHeads,
    kvHeads,
    cfg,
  );

  // Refuse layouts the KV math can't represent, unless a human chose an override.
  if (!src.attentionOverride) {
    const unmodeled = unmodeledAttentionKeys(cfg);
    if (unmodeled.length > 0) {
      throw new Error(
        `${src.hfRepo}: config uses ${unmodeled.join(', ')}, which the KV math doesn't model. ` +
          `Leave the model out, or set "attentionOverride" after checking the approximation.`,
      );
    }
  }
  const compressed = attentionType === 'compressed' ? compressedLayout(cfg) : null;
  const slidingWindowSize =
    attentionType === 'mixed'
      ? mixedWindow(cfg)
      : attentionType === 'compressed'
        ? (cfg.sliding_window ?? null)
        : null;
  const fullShape = attentionType === 'mixed' ? fullLayerKvShape(cfg) : null;

  return {
    id: deriveId(src.hfRepo),
    displayName: src.displayName ?? deriveDisplayName(src.hfRepo),
    developer: src.developer ?? deriveDeveloper(src.hfRepo),
    hfRepo: src.hfRepo,
    params,
    isMoE,
    activeParams: isMoE ? (src.activeParams ?? null) : null,
    arch: {
      layers,
      attnHeads,
      kvHeads,
      headDim,
      hiddenSize,
      vocabSize,
      tiedEmbeddings,
      maxContext,
      attentionType,
      slidingWindowSize,
      fullAttentionRatio,
      kvLoraRank: cfg.kv_lora_rank ?? null,
      qkRopeHeadDim: cfg.qk_rope_head_dim ?? null,
      ...(fullShape?.fullKvHeads ? { fullKvHeads: fullShape.fullKvHeads } : {}),
      ...(fullShape?.fullHeadDim ? { fullHeadDim: fullShape.fullHeadDim } : {}),
      ...(compressed ?? {}),
      ...(attentionType === 'mla' ? mlaExtras(cfg) : {}),
    },
  };
}

async function main() {
  const raw = JSON.parse(readFileSync(SOURCES_PATH, 'utf-8')) as unknown[];
  for (const [i, entry] of raw.entries()) {
    if (
      typeof entry !== 'object' ||
      entry === null ||
      typeof (entry as SourceEntry).hfRepo !== 'string'
    ) {
      throw new Error(
        `model-sources.json[${i}]: expected an object with an "hfRepo" field, got ${JSON.stringify(entry)}`,
      );
    }
  }
  const sources = raw as SourceEntry[];
  const models: Model[] = [];
  const failures: string[] = [];

  for (const src of sources) {
    const fetchFrom = src.configRepo ?? src.hfRepo;
    try {
      console.log(`Fetching ${fetchFrom} ...`);
      const model = await buildModel(src);
      models.push(model);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      failures.push(`${src.hfRepo}: ${message}`);
      console.error(`  ✗ ${message}`);
    }
  }

  if (failures.length > 0) {
    console.error(`\n${failures.length} model(s) failed to fetch:`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }

  // Output preserves the order of entries in model-sources.json (grouped by developer).
  // Display order is decided by the recommender (compareMatches), not this file.

  const parsed = ModelsSchema.safeParse(models);
  if (!parsed.success) {
    console.error('Validation failed:');
    console.error(JSON.stringify(parsed.error.format(), null, 2));
    process.exit(1);
  }

  writeFileSync(OUTPUT_PATH, JSON.stringify(parsed.data, null, 2) + '\n');
  console.log(`\nWrote ${parsed.data.length} models to ${OUTPUT_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
