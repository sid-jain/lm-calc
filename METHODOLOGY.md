# Methodology

## Memory estimate

Total memory is the sum of three terms:

```
total = weights + kv_cache + framework_overhead
```

- **Weights** = `params × bytes_per_param` (quantization byte averages from llama.cpp). For MoE models (Mixtral, Qwen 3 -A\* variants) `params` is the **total** count — all experts must be in memory for inference.
- **KV cache** = `2 × kv_heads × head_dim × ctx × bytes_per_kv_element × layers`. The KV cache quant control sets `bytes_per_kv_element`: `FP16` = 2.0 (lossless), `Q8_0` = 1.0625 (~1.9× smaller, near-lossless), `Q4_0` = 0.5625 (~3.5× smaller, noticeable quality cost — especially on K). With **Recommend best KV cache quant** (the default), the recommender enumerates every `(weight, kv)` combination that fits and picks the lowest **joint quality loss** — using rough perplexity deltas from llama.cpp benchmarks (e.g. `Q4_K_M` weights + `Q8_0` KV ≈ 0.045 loss beats `Q3_K_M` weights + `FP16` KV ≈ 0.15, because the `Q4` → `Q3` weight cliff is much steeper than `FP16` → `Q8` KV). The chosen value is shown as a badge on each row. On Auto, weight quants stop at **Lowest allowed** (`Q4_K_M` by default), whatever the KV setting; a locked weight quant ignores the floor. Engines like llama.cpp expose this via `--cache-type-k`/`--cache-type-v`.
  - Mixed-attention models (Gemma 2/3/4, gpt-oss) use `min(ctx, sliding_window)` for sliding layers. Gemma 4's full-attention layers use their own, narrower KV shape (`num_global_key_value_heads × global_head_dim`, e.g. 4 × 512 on the 31B vs 16 × 256 on its sliding layers); K and V are both counted.
  - **Llama 4** chunked attention is treated the same way: RoPE layers attend within `attention_chunk_size` (8,192) tokens, and every 4th (NoPE) layer is global.
  - **Compressed attention** (DeepSeek V4 CSA/HCA): each layer keeps the last `sliding_window` (128) tokens plus `ctx / compress_ratio` compressed entries (ratio 4 or 128; 0 means window-only), one shared K=V vector of `head_dim` per entry. The ratio-4 (CSA) layers also cache an `index_head_dim` indexer key per compressed entry. At 1M ctx that is ~11.5% of V3.2's KV (indexer keys included on both; the model card says ~10%).
  - **MLA** models (DeepSeek V3, Kimi K2, Moonlight) store a compressed latent + small rope cache: `(kv_lora_rank + qk_rope_head_dim) × bytes_per_kv_element × layers × ctx` — typically ~30× smaller than naive GQA. Kimi K3 interleaves MLA with KDA linear-attention layers; only its MLA layers (24 of 93) count. The KDA layers' fixed recurrent state (~0.4 GB per sequence on K3) is left to the framework-overhead term. Sparse-attention (DSA) models add one `index_head_dim` (128) indexer key per token on each layer that owns an indexer (every layer on DeepSeek V3.2; the `full` layers in `indexer_types` on GLM-5.x and Mistral Large 4; `dsa_config.dsa_layers` on Kimi K3.1), and Mistral Large 4's `kv_source_layers` reuse means only 63 of its 72 layers own a cache.
  - **Hybrid-linear** models (Qwen 3.6) interleave full-attention and linear-attention layers; only the full-attention layers contribute to the KV cache.
- **Framework overhead** = a flat 0.75 GB. Bumped from 0.5 GB after Gemma 2 9B measurements on RTX 4070 / 5070 Ti showed real overhead is consistently 0.7–1.0 GB.

The displayed memory range is the point estimate scaled by **0.90× (low)** and **1.30× (high)** to reflect framework and per-tensor variability. The high band was widened from 1.20× to 1.30× after Gemma 2 9B data: large-vocab + mixed-attention models use noticeably more scratch / activation memory than the constant overhead captures. The low band was widened from 0.95× to 0.90× after Qwen3 8B data: it has _less_ overhead than the constant assumes (~0.4 GB vs the modeled 0.75 GB at small ctx), so the floor would clip otherwise. The truth is overhead is architecture-dependent and a single constant has to compromise — the wider band catches that variability.

### Memory budget

Memory is sold in binary units, so a "24 GB" GPU or a "16 GB" Mac holds 24 / 16 **GiB**. Estimates are decimal GB (10⁹ bytes); the budget they are compared against is the capacity converted to bytes (a 24 GiB card = 25.8 GB). Datacenter and cloud presets list what `nvidia-smi` reports rather than the marketed size — ECC on GDDR cards and HBM reserve take a slice — so a T4 shows 15 GiB, an L4 22.5 and an H100 79.6.

On **Apple Silicon** the GPU can only wire part of unified memory by default (Metal's `recommendedMaxWorkingSetSize`): about ⅔ of RAM up to 36 GiB and ¾ above. The budget uses that share; `sudo sysctl iogpu.wired_limit_mb=…` raises it. Other unified-memory systems (DGX Spark, Jetson AGX Thor, Ryzen AI Max) use the RAM you enter as-is — set it to what the OS lets the GPU allocate.

## Decode speed

Single-batch token generation is memory-bandwidth-bound:

```
tok/s ≈ bandwidth ÷ (active_weight_bytes + kv_bytes)
```

- For MoE, decode uses _active_ params per token (not total), so bandwidth is divided over far fewer bytes than the full weight size.
- The displayed range applies a **0.50–0.92× efficiency factor** to the theoretical maximum to reflect real engine overhead. The high end was raised from 0.85 to 0.92 after the first RTX 3060 measurements showed fp16-KV decode landed in 0.85–0.904.
- Prefill (prompt processing) is compute-bound and is not modeled here.

### Decode speed limits

The bandwidth-only formula assumes that once bytes arrive at the compute units, the matmul + attention math is "free." That holds when the cache is FP16 (no transformation between read and use), but breaks down for **quantized KV cache at high depth**:

- Q8_0 / Q4_0 KV stores values in 32-element blocks with an FP16 scale. Every read must dequantize: read int8/int4 → multiply by scale → cast to fp16 → use. That adds compute per byte, not modelled by the formula.
- At low depth this is invisible because weights dominate the byte count. Once KV bytes overtake weight bytes (depth ≳16K on a typical decoder), the dequant compute on the K/V tensors becomes the bottleneck instead of the bandwidth that delivered them.
- On low-bandwidth GPUs this hits earlier. RTX 3060 + Llama 3.1 8B + Q4_0 KV at depth 32K already runs at ~0.43 of the bandwidth-bound prediction; depth 130K runs at ~0.25.
- The calculator's rows don't flag this yet. Above 16K context, treat the tok/s of a row with a `Q8_0` or `Q4_0` KV badge as optimistic: it may miss **Min speed** in practice (at the 32K default on a 16 GiB M5, most such rows have a low end only just above the 15 tok/s cutoff). The Charts view shades this region.

The regression test in [src/lib/measurements.test.ts](src/lib/measurements.test.ts) skips the speed-band assertion when `kv_quant != fp16 AND depth > 16K` for this reason. The data is still committed in the fixtures — just not used to assert the calculator's bands. A future improvement to the formula would take `min(bandwidth_bound, compute_bound)`, with the compute term including dequant + attention FLOPS.

## Architecture data

All values (`hidden_size`, `num_hidden_layers`, `num_attention_heads`, `num_key_value_heads`, `head_dim`, `vocab_size`, `max_position_embeddings`, `tie_word_embeddings`, `sliding_window`, plus the layout keys `layer_types`, `sliding_window_pattern`, `full_attention_interval`, `kv_lora_rank`, `qk_rope_head_dim`, `linear_attn_config`, `num_global_key_value_heads`, `global_head_dim`, `attention_chunk_size`, `no_rope_layers` / `no_rope_layer_interval`, `compress_ratios`, `index_head_dim`, `indexer_types`, `dsa_config`, `kv_source_layers`; refused: `hybrid_override_pattern`, `num_kv_shared_layers`, `kv_source_layer_ids`, `loop_cycles`) are fetched from each model's `config.json` on HuggingFace, validated against a zod schema at build time, and written to `src/data/models.json`. Bad data fails the build, not the runtime.

## Limitations

- **Single-batch inference** is assumed. No multi-GPU sharding.
- **Framework overhead** is approximated as a flat 0.75 GB. Real overhead varies by engine (llama.cpp, vLLM, MLX, Transformers) and by model architecture (large-vocab models like Gemma sit toward the upper end).
- **Quant byte averages** are llama.cpp BPW values. Real GGUF sizes vary slightly because K-quants apply different bit widths to different tensors.
- **Prefill speed** (compute-bound, depends on FLOPS) isn't modeled. The displayed tok/s is decode-only.
- **MoE routing overhead** in real systems often re-reads experts due to routing variance. The 0.50× low end of the speed range accounts for this.
- **Per-engine differences** (llama.cpp vs vLLM vs MLX vs Transformers) are folded into the 0.50–0.92× efficiency band.
- **No activation memory** — negligible at batch size 1, but significant for larger batches or training.
- **Sparse lookup tables count as resident.** Qwen 4 / Qwen 3.8 Flash n-gram embeddings (20B / 51B params) are included in `params`, so weight memory assumes they sit in the RAM/VRAM budget even though engines can keep them in host memory. That is why "Qwen4 35B A3B" shows ~57B params. Decode speed uses `activeParams` and is unaffected.
- **Layouts left out.** `fetch-models` refuses configs the math can't approximate: Mamba hybrids (`hybrid_override_pattern`), KV-sharing layers (`num_kv_shared_layers`, Gemma 4 E2B/E4B), DeepSeek V4.1's encoder-decoder KV (`kv_source_layer_ids`) and looped models (`loop_cycles`, GLM-5.4).
- **Sparse attention reads less than it stores.** Decode speed counts reading the whole KV cache every token, but DSA / CSA models only read their indexer keys plus the top-k (≈2K) entries. At long context their tok/s is understated (DeepSeek V4 Pro at 1M: ~20%). Qwen 4 / 3.8's small n-gram indexer cache (~3% of KV) is also not counted.
- **Draft modules count as weights.** Checkpoints that ship speculative-decoding heads in the same repo (DeepSeek V4 0731/0813 DSpark modules, MTP layers) include them in `params`, overstating memory by a few percent for engines that don't load them.
- **Decode reads every stored weight of the active path.** Untied input-embedding tables, bundled vision/audio encoders and MTP layers are counted in bytes per token although decode doesn't stream them, so tok/s for those models (Gemma 3/4, Qwen 3.5+, Ministral 3, Mistral Medium 3.5, …) is ~1–3% pessimistic.
- **Context limits come from `config.json`.** `max_position_embeddings` is used as-is unless a source entry overrides it, so Qwen3 dense models show 40,960 tokens (their native window; 128K needs YaRN, which isn't modeled).
