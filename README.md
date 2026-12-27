# <img src="public/favicon.svg" width="32" align="center" alt="" /> LM Calc

Which open-weight LLMs will actually run on your hardware, and at which quant? Tell the calculator your RAM, context length, minimum decode speed, and device — get back a ranked list of models, each at the highest-quality quantization that still fits. Fully client-side. No backend, no accounts, no sign-up.

## Use it

<https://lmcalc.app>

> **Status: alpha.** The math and [methodology](METHODOLOGY.md) are still being validated against real-world measurements. Predicted RAM and tok/s ranges should be treated as estimates, not guarantees. Reports of what you actually observe — especially when they disagree with the calculator — are the most useful contribution right now. See [Contributing](CONTRIBUTING.md#reporting-real-world-measurements).

## What it does

### Constraints (inputs)

| Control            | What it sets                                                                                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Memory**         | RAM in GiB as sold (fixed by GPU presets); converted to bytes, and capped to the GPU-usable share (~⅔–¾) on Apple Silicon                                                  |
| **Context length** | Required token context; models that don't support it are filtered out                                                                                                      |
| **Min speed**      | Minimum acceptable decode rate (tok/s); models that can't reach it are filtered out                                                                                        |
| **Weight quant**   | _Recommend best quant_ (default) lets the engine pick, no lower than **Lowest allowed** (`Q4_K_M` by default); selecting a specific quant locks every result to that quant |
| **KV cache quant** | _Recommend best KV cache quant_ (default) enumerates every (weight, KV) pair and picks the lowest joint quality loss; selecting a specific value locks every row           |
| **Device**         | Sets memory bandwidth used for speed estimation; pick from common Apple, Nvidia, AMD, Intel, and DDR presets or enter a custom GB/s value                                  |
| **Developers**     | Pill filter to include or exclude specific model families                                                                                                                  |

### Results (outputs)

**Matched models** — biggest model first (total parameters, so MoE models rank by their total and Qwen 4's n-gram tables count), so the top of the list is the most capable model your hardware can run; ties go to higher quant quality, then speed. Each row shows:

- Recommended weight + KV cache quant badges (the highest-quality combo that satisfies all constraints)
- Memory range (weights + KV cache + overhead, ×0.90 – ×1.30 of point estimate)
- Decode speed range (×0.50 – ×0.92 of theoretical maximum)
- Click to expand: full memory breakdown, architectural details, HuggingFace link

**Why not a higher-quality quant?** — the expanded row lists every weight + KV combo Auto tried that was at least as good on quality as the pick, and why each lost:

| Result       | Meaning                                                                                 |
| ------------ | --------------------------------------------------------------------------------------- |
| Too big      | Needs more memory than the budget                                                       |
| Too slow     | Worst-case speed (context full, low end of the range) is below min speed                |
| Tied, slower | Same joint quality loss as the pick, which is faster: speed breaks the tie              |
| `*`          | Quantized KV above 16K context: dequant is compute-bound, so real speed is likely lower |

Worse-quality combos aren't listed (their answer is always "more quality loss"), nor is FP32, which FP16 matches on quality at half the size. The table is hidden when nothing beat or tied the pick.

**Quant floor** — below Q4 quality falls off a cliff (`Q3_K_M` ≈ 0.15 loss, `Q2_K` ≈ 0.4, vs 0.04 for `Q4_K_M`), and with biggest-first ranking those heavily quantized models would top the list, so Auto stops at `Q4_K_M` unless you lower **Lowest allowed**.

**Filtered-out models** — listed below the matches. Each filtered model shows all reasons that apply:

| Reason       | Meaning                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------- |
| Needs ≥X GB  | Even the lowest allowed quant (with the lowest KV quant) exceeds your memory budget                     |
| Max Y tok/s  | Fits in RAM (or would, if budget were larger) but can't reach min speed                                 |
| Max ZK ctx   | Model's maximum context is below your required context length                                           |
| Dev excluded | Filtered out by your developer selection                                                                |
| Works at Qx  | Would match (fit and meet min speed) at a quant below **Lowest allowed**; lower the floor to include it |

RAM and speed failures are computed independently: a model can show both if it's too large _and_ too slow on your bandwidth.

Numbers checked against a limit are rounded toward the verdict, so one never looks like it's on the wrong side: the usable-memory budget and totals that fit it round down, totals over it round up, and the low end of a speed range (what **Min speed** checks) rounds down.

## Methodology

See [METHODOLOGY.md](METHODOLOGY.md). It is also rendered directly in the app (click **Methodology** in the header).

## How to add a model

There are two flows. Use **A** when you already know the HuggingFace repo. Use **B** to sweep recent releases from tracked developers — and, for MoE models, to have `activeParams` filled in automatically.

### Flow A — hand-add a known model

```bash
# 1. Add an entry to scripts/model-sources.json. For most dense models,
#    just the repo is enough:
#      { "hfRepo": "Qwen/Qwen3.6-27B" }
#    For MoE, activeParams is required (see Optional overrides below):
#      { "hfRepo": "Qwen/Qwen3-30B-A3B", "activeParams": 3.3 }

# 2. Regenerate src/data/models.json from HuggingFace.
#    Reads config.json (architecture), safetensors metadata (exact param
#    count), and a small owner→developer map to fill in everything else.
npm run fetch-models

# 3. Verify the math fixtures still pass.
npm test

# 4. (Optional) eyeball the new row in the dev server.
npm run dev

# 5. Commit both files together.
git add scripts/model-sources.json src/data/models.json
git commit -m "Add <model name>"
```

### Flow B — discover recent releases

`npm run discover-models` lists recent LLMs (text-generation and image/audio/video-text-to-text or any-to-any tags, plus untagged repos whose config names a causal-LM head) from the tracked developers (Meta, Alibaba, Google, Mistral, Microsoft, DeepSeek, Moonshot AI, OpenAI, Z.ai) that aren't in `model-sources.json` yet, with paste-ready JSON lines. Quantized variants (`-GGUF`, `-AWQ`, `-FP8`, etc.) and training-step checkpoints are filtered out. Repos with a layout `fetch-models` would refuse, and repos with no HF param count, are listed separately and never appended. Default lookback is 30 days; override with `SINCE_DAYS=N`.

```bash
# Plain run — uses repo-name suffix heuristics (-A3B, -A22B) for MoE.
npm run discover-models

# With ANTHROPIC_API_KEY set, the script hands each MoE model's HF README
# to Haiku 4.5 to extract activeParams, so the emitted JSON is ready to
# paste with no manual lookup. This is the recommended path for MoE.
ANTHROPIC_API_KEY=sk-ant-... npm run discover-models

# Or have it append every candidate directly to model-sources.json.
ANTHROPIC_API_KEY=sk-ant-... npm run discover-models -- --write

# Then the same fetch / test / commit dance as Flow A:
npm run fetch-models && npm test
```

Without `ANTHROPIC_API_KEY`, anything the suffix heuristic can't infer gets `"activeParams": 0` as a placeholder. `npm run fetch-models` rejects 0 with a pointed error, so no entry silently lands with the wrong number — you'll just have to fill it in by hand from the model card.

### Optional overrides

Add any of these fields to the entry when auto-derivation can't cover the case:

```json
{ "hfRepo": "Qwen/Qwen3-30B-A3B", "activeParams": 3.3 }
```

| Override            | When you need it                                                                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `activeParams`      | **Required for MoE.** Per-token active param count in billions. The script will refuse to proceed without it.                                                      |
| `maxContext`        | Native context (tokens) from the model card when `max_position_embeddings` overstates it.                                                                          |
| `params`            | Total param count in billions, from the model card, when HF can't count it (e.g. `consolidated-*` shards only).                                                    |
| `configRepo`        | When `hfRepo` is gated. The script fetches `config.json` and safetensors metadata from this mirror instead.                                                        |
| `developer`         | When the HF org slug isn't in the built-in map.                                                                                                                    |
| `attentionOverride` | Last-resort escape hatch: forces `full` / `gqa` / `mqa` / `mla` when detection is wrong, or to accept a layout `fetch-models` refuses (approximated as that type). |

The displayed name is mechanically derived from the repo's tail (dashes → spaces, first letter capitalized). It is intentionally not curated — `Llama 3.3 70B Instruct` and `Gemma 3 27b pt` are what HuggingFace publishes, and that's what we show.

### What the script auto-detects

- **Attention type**: compressed (`compress_ratios`, DeepSeek V4), MLA (`kv_lora_rank`; MLA + linear hybrids via `linear_attn_config`; sparse-attention indexer keys via `index_head_dim` / `indexer_types` / `dsa_config`; cross-layer KV reuse via `kv_source_layers`), hybrid-linear (`full_attention_interval`, or `layer_types` listing `linear_attention`), Gemma-style mixed (`layer_types` / `sliding_window_pattern` / `model_type: gemma2`, with Gemma 4's separate global-layer KV shape), Llama 4 chunked (`attention_chunk_size`), and GQA/MQA/full from head counts. Phi-3.5's misleading `sliding_window` is correctly ignored. Configs with layouts the math can't represent (Mamba hybrids, cross-layer KV sharing, encoder-decoder KV, looped layers) are refused with an error instead of silently read as GQA.
- **MoE**: presence of `num_experts` / `num_local_experts` / `n_routed_experts` in config.
- **Parameter count**: HF API `safetensors.total` first; falls back to `model.safetensors.index.json` `metadata.total_size` divided by bytes-per-param from `torch_dtype` (refused for quantized checkpoints, whose `torch_dtype` doesn't describe the stored bytes); final fallback is a HEAD on the single-shard `model.safetensors`.

### Gated repos

Some official repos (Meta, Google) require auth. Two ways to handle them:

- Set `HF_TOKEN=hf_...` (or `HUGGINGFACE_HUB_TOKEN`) before running `npm run fetch-models`.
- Or pass `"configRepo": "some-public/mirror"` in the object form — the script will fetch from the mirror while keeping `hfRepo` pointing at the canonical source.

## Local development

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # run unit tests
npm run build        # type-check + production bundle
npm run fetch-models # regenerate src/data/models.json from HuggingFace
npm run discover-models # list recent unlisted models from tracked developers
```

## License

MIT.

## Credits

Inspired by the various community LLM RAM calculators that came before. The goal here is to be more honest about what the math models and what it doesn't, by deriving everything from `config.json` and showing an explicit range rather than a single number.
