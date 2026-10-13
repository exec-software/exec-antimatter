# Training a Unimodel on this fleet

Status: research note, 2026-10-12. No training stack is installed yet; the numbers below are
derived from measured hardware, not from a run.

The question is what it would take to continue training OpenMythos 27B into something of our own,
and how large that something can get. The short answer is that **memory is not the constraint and
compute is**, which inverts the intuition the inference work has built up.

## Measured starting conditions

| | value | how |
| --- | --- | --- |
| GPU | `gfx1151`, Radeon 8060S, 40 CU | `rocminfo` |
| peak BF16 (WMMA) | ~59 TFLOPS/box | 40 CU x 512 FLOP/clk x ~2.9 GHz |
| realistic training throughput | ~12 TFLOPS/box | ~20% MFU, ROCm on RDNA3.5 |
| VRAM | 96 GiB/box, 288 GiB fleet | `rocm-smi` |
| **interconnect** | **2.5 GbE, ~280 MB/s** | `/sys/class/net/enp191s0/speed` |
| NPU | XDNA2 / AIE-ML present | `rocminfo` — not usable for training |
| training stack | **none installed** | no `torch`, `transformers`, `peft`, `bitsandbytes` |

Base model: 26,895,998,464 parameters, `Qwen3_5ForCausalLM`, BF16 safetensors 53.79 GB. Note that
**training consumes the safetensors, never the GGUF** — GGUF is an inference format and no
practical pipeline trains from it.

## Memory: what fits

Per-parameter cost of each regime, applied to 26.9B:

| Regime | Weights | Grads | Optimizer | Total | Fits |
| --- | ---: | ---: | ---: | ---: | :---: |
| Full FT, AdamW + FP32 master | 53.8 | 53.8 | 322.8 | **430.4 GB** | no, not even on 3 |
| Full FT, 8-bit optim + FP32 master | 53.8 | 53.8 | 161.4 | **269 GB** | 3 boxes, no activation room |
| Full FT, pure BF16 + 8-bit optim | 53.8 | 53.8 | 53.8 | **161.4 GB** | 3 boxes only |
| **LoRA r=32, BF16 base** | 53.8 | ~0.2 | ~0.8 | **~60 GB** | **one box, comfortably** |
| **QLoRA r=32, NF4 base** | 13.5 | ~0.2 | ~0.8 | **~19 GB** | **one box, trivially** |

Add gradient-checkpointed activations: ~3–5 GB at 4096 tokens, batch 1. LoRA on one box leaves
room for 8–16k sequences; QLoRA leaves room for 32k+ or batch 8.

So one box fine-tunes this model. The cluster is not needed for capacity.

## The interconnect is the whole story

2.5 GbE moves ~280 MB/s. That single number decides which parallelism strategies exist.

**Sharded full fine-tuning (FSDP / ZeRO-3) is not viable.** Every step must all-gather the weights
for forward, again for backward, and reduce-scatter the gradients: roughly 3 x 53.8 GB = 161 GB of
traffic per optimizer step. At 280 MB/s that is **~9.6 minutes of network per step**, against
seconds of compute. The fabric would be ~99% of wall clock.

**Data-parallel LoRA is viable, and this is the useful result.** Each box holds its own full copy
and only the adapter gradients are all-reduced — ~80M trainable parameters, so ~320 MB per step on
a ring. That is ~1.1 s of network against a 10–20 s step: 5–10% overhead, for ~2.5–2.8x
throughput. LoRA's tiny gradients are exactly what makes this fabric tolerable.

The rule that falls out: **shard nothing, replicate everything, train only adapters.**

## Offload does not rescue it

The standard escape hatch from a VRAM ceiling is ZeRO-Offload / ZeRO-Infinity: push optimizer
state to host RAM or NVMe and fully fine-tune something far larger than the GPU. It fails here,
and not for a GPU reason.

| Offload target needed | Available per box |
| --- | --- |
| ~161 GB (pure BF16 + 8-bit optimizer) | 32 GB system RAM |
| ~430 GB (BF16 + AdamW + FP32 master) | 63 GB free disk (2026-10-12, root at 97%) |

Both tiers are an order of magnitude too small, before counting the throughput penalty of
training through NVMe. So the ceiling in the table below is hard rather than soft: there is no
configuration in which this fleet fully fine-tunes 26.9B.

## Compute: the real ceiling

LoRA forward+backward through a frozen base costs ~4N FLOPs/token (no weight gradients), so
4 x 26.9e9 = 1.08e11 FLOPs/token. At ~12 TFLOPS that is **~112 tokens/s per box, ~310 tok/s on
all three.**

| Token budget | What it buys | 1 box | 3 boxes |
| ---: | --- | ---: | ---: |
| 10M | style/format adaptation, a working LoRA | ~25 h | **~9 h** |
| 50M | solid domain adaptation | ~5.2 d | **~1.9 d** |
| 500M | visible capability shift | ~52 d | ~19 d |
| 1B | the low end of real continued pretraining | ~104 d | ~37 d |

This is the answer to "how big can it grow". Not a memory wall — a calendar. Anything that
genuinely moves a 27B's capabilities wants ≥1B tokens, and that is over a month of the entire
fleet running flat out. **Adaptation is affordable here; growth is not.**

## How large a base can be trained at all

| Regime | Largest base, one box | Fleet (data-parallel, same ceiling) |
| --- | ---: | ---: |
| QLoRA, NF4 | ~120–180B | same size, ~2.7x faster |
| LoRA, BF16 base | ~40B | same size, ~2.7x faster |
| Full FT, pure BF16 + 8-bit optim | ~12–15B | ~45B on paper, impractical on 2.5 GbE |

Data parallelism never raises the size ceiling, only throughput — every box needs a whole copy.
Raising the ceiling requires sharding, and sharding requires an interconnect this fleet does not
have.

OpenMythos at 27B therefore sits in a comfortable place: too large to fully fine-tune on one box,
easily within LoRA reach, and within QLoRA reach with enormous headroom.

## The Unimodel, concretely

"Grow it" has two readings, and they cost wildly different amounts.

**Adding parameters (dense → MoE upcycling).** Cloning the FFN into N experts turns 27B into
100B+ total. Cheap to *construct* and very expensive to *recover* — upcycled experts need real
pretraining tokens to differentiate, which is the 1B-token row above. Not reachable on this fleet.

**Adding modalities — this is the one worth doing.** The LLaVA-style recipe freezes both the
language model and the encoder and trains only a projector between them:

| Component | State | Memory |
| --- | --- | ---: |
| OpenMythos 27B, NF4 | frozen | 13.5 GB |
| vision/audio encoder | frozen | ~2 GB |
| projector (~100–500M) | **trainable** | ~3 GB with optimizer |
| activations | — | ~4 GB |
| | | **~23 GB, one box** |

Projector alignment converges on ~0.5–1M pairs rather than a billion tokens, which puts it at
**1–5 days on the fleet** — the only path here that turns a text model into an omni model on a
realistic calendar. The fleet already holds the pieces to experiment with: Qwen3-Omni's encoders
and `mmproj`, and MiMo V2.6 Flash as a reference for what a 309B omni does well.

The caveat is that a projector trained against a frozen 27B gives perception, not reasoning over
perception; matching MiMo Flash's omni behaviour would need joint instruction tuning, which is
back in LoRA territory and affordable.

## Stack to install, and where it will hurt

Nothing is present. Required: ROCm PyTorch built for `gfx1151`, then `transformers`, `peft`,
`trl`, `accelerate`, `datasets`.

Three known risk points, all from `gfx1151` being new:

1. **`bitsandbytes`** — 4-bit NF4 needs the ROCm multi-backend build, and `gfx1151` support is
   thin. Expect to compile from source; if it will not cooperate, QLoRA is off the table and LoRA
   at BF16 (60 GB, still one box) is the fallback.
2. **FlashAttention** — no reliable RDNA3.5 path. Use PyTorch SDPA's memory-efficient kernel
   instead and expect lower MFU than the 20% assumed above.
3. **Unified memory accounting** — the 96 GiB carveout is not discrete VRAM, and allocator
   behaviour under `HSA_XNACK` differs from a dGPU. Verify real headroom empirically before
   trusting the table.

Given all three, treat the throughput figures as optimistic by up to 2x until a step is timed.

## Recommended first move

QLoRA r=32 on OpenMythos, one box, ~10M tokens of our own corpus, gradient checkpointing, 8k
sequences. It is a ~9–25 hour run that validates the entire toolchain for the price of one day,
and it answers the only question that matters before anything larger: what is a real step time on
`gfx1151`. Every number in this document is downstream of that one measurement.
