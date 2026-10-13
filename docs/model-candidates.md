# Model candidates

Status: research note, 2026-10-12. Nothing here is a prepared workload; `src/main/workloads.ts`
remains the catalog of record.

What this records is which checkpoints are worth the disk, measured against the fleet rather than
against a review. Every size below was read from a publisher's Hugging Face API on 2026-10-12, not
from a model card's prose.

## The fleet is the specification

Three identical boxes — AMD Ryzen AI MAX+ 395, Strix Halo — each carving **96 GiB of VRAM** out of
128 GB of unified memory and leaving ~32 GB as system RAM. `kobold` (local), `beholder`
(192.0.2.189), `mimic` (192.0.2.220), RPC on 50052 each.

| | one box | all three |
| --- | ---: | ---: |
| VRAM for weights + KV | 96 GiB | **288 GiB** |
| system RAM | 32 GB | 96 GB |
| cores | 32 | 96 |

Two limits that are easy to conflate, and are not the same limit:

- **VRAM decides what can load.** 288 GiB striped, 96 GiB on one box.
- **One box's free disk decides what can be downloaded,** because the RPC host reads the whole
  GGUF. The aggregate is irrelevant. As of 2026-10-12: kobold 133 GB, beholder 44 GB, mimic 53 GB.
  Only kobold can host anything large, and its root filesystem is 93% full.

The second limit is the one that actually binds, and the `stripe-235b.yaml` recipe still carries a
comment claiming kobold has "1.4T free". That was true on 2026-09-30 and is wrong now.

## The Flash tier, which is the single-box ceiling

| Model | Total / active | Low quant | State |
| --- | --- | ---: | --- |
| DeepSeek V4 Flash 0731 | 284B / **13B** | 96.8 GB UD-Q2_K_XL | serving on kobold |
| MiMo V2.6 Flash RL | 309B / **15B** | 167 GB MXFP4 · 126 GB Q2_K | striped, profiled |
| GLM-5.3-Flash | 320B / **18B** | ~109 GB UD-Q2_K_XL | not held |

These three are one class and that class is as good as a single box gets. The reason aggressive
quantization has cost so little here is in the middle column: **13–18B active per token.**
Quantization removes bytes per weight, never FLOPs per token, so both speed and quality survived
because the active path never grew. That stops being true one tier up.

## The tier above

| Model | Total / active | Smallest real build | 288 GiB? | Disk? |
| --- | --- | ---: | :---: | :---: |
| **GLM-5.3** (flagship) | ~744–753B / **~40B** | 236.4 GiB UD-Q2_K_XL | yes, ~50 GiB spare | **already held** |
| **MiMo V2.6 Pro RL** | ~1T / **~42B** | 220 GiB @ 2.0 BPW | yes, ~68 GiB spare | needs 236 GB |
| MiMo V2.6 Pro RL | — | 297.78 GiB @ 2.5 BPW | **no**, over by ~10 GiB | — |
| DeepSeek V4.1 Flash | 552B / 8B–16B | 335 GB Q2_K-Q5 | no | no |
| Kimi K3 | ~2.8T | — | no | no |
| Mistral Large 4 | 1T / 49B | weights due ~2026-10-31 | ~250 GB at 2 bpw, maybe | watch |

### GLM-5.3 — held, striped, and already judged

`/Incubator/Execute/Models/glm-5.3-ud-q2_k_xl/UD-Q2_K_XL/` holds all seven shards,
253,878,406,789 bytes (236.4 GiB), no partials. It is **already wired and has already run**:
`llama-stripe-glm.service` serves it across beholder + mimic + kobold on :8082 with MTP
self-speculation, and the source entry `local-stripe-glm-5-3` points at it.

The unit carries the measurement: at a 131,072 window, residency was **83.8 + 81.0 + 87.7 =
252.5 GiB across the three boxes** against 237 GiB of weights, so KV and compute buffers together
cost only ~15.5 GiB and the unit now runs at 262,144. It is not confused with GLM-5.3-Flash; the
[GLM-5 paper](https://arxiv.org/html/2602.15763v2) gives the flagship as 744B with 40B active,
256 experts, 80 layers.

**The verdict is already in, and it is that this tier is not a tier.** Nathan's judgement after
running it is that GLM-5.3 sits in the same class as DeepSeek V4 Flash — a 744B/40B-active model,
striped over three boxes, not meaningfully better than a 284B/13B-active model on one.

That is the single most important finding in this document, because it is evidence against the
premise of the whole table above: going up in total parameters bought nothing here. Any candidate
in the tier above needs a reason to believe it differs from GLM-5.3 in kind, not just in size.

### MiMo V2.6 Pro — the one to want

The 309B Flash sibling does very well on this hardware, and that — rather than total parameter
count — is the reason to want the Pro. ~1T total, ~42B active. Note that it has to clear the bar
GLM-5.3 failed: 42B active over three-box RPC is the same shape that bought nothing last time, so
the case for Pro rests on it being a better *model*, not a bigger one. [AesSedai's GGUF](https://huggingface.co/AesSedai/MiMo-V2.6-Pro-RL-GGUF)
quant ladder:

| BPW | Size | Fits 288 GiB |
| ---: | ---: | :---: |
| 4.52 (MXFP4) | 538 GiB | no |
| 3.50 | 416.88 GiB | no |
| 2.50 | 297.78 GiB | no, by ~10 GiB |
| **2.00** | **~220 GiB** | **yes** |

So there is exactly one usable rung, and it is the bottom one. That is the right rung for this
fleet anyway.

**Two things to settle before spending the disk.** First, the omni claim is unverified for Pro:
the Flash card documents text/image/video/audio with a 681M vision encoder and 308M + 127M audio
encoders, but ggml-org's Pro repo is tagged `Image-Text-to-Text` and no source found so far
confirms audio in a Pro GGUF. If the all-in-one stack is the goal, **Flash is the confirmed omni
model and Pro may be vision-only.** Second, the disk: 220 GiB is ~236 GB, and kobold cannot hold
both this and GLM-5.3. They are alternatives, not a sequence.

### Ruled out, with the reason

- **DeepSeek V4.1 Flash** — 552B backbone, but the smallest genuine GGUF in
  [smalinin's repo](https://huggingface.co/smalinin/DeepSeek-V4.1-Flash-GGUF) is 335 GB, and its
  Engram tensors alone are two 104 GB shards. Even IQ2_XXS totals 371 GB. Out of reach by VRAM and
  by disk.
- **Kimi K3** — ~2.8T. Not close.
- **GLM-5.3 at Q3_K_XL** — 343 GB. Over.
- **Mistral Large 4** — 1T / 49B active, weights promised end of October 2026. Worth a look when
  they land; at 2 bpw it should come in near 250 GB, which fits VRAM and not kobold's disk.

## Specialist candidates

### OpenMythos 27B — held and wired

A security-focused fine-tune of Qwen3.6-27B from a hackathon, Apache-2.0, trained on
[CVE_Vulnerailities_Detailed](https://huggingface.co/datasets/build-small-hackathon/CVE_Vulnerailities_Detailed)
and a filtered arXiv import. 26,895,998,464 parameters, architecture `qwen35`, 262,144 context.

| Build | Size | Purpose |
| --- | ---: | --- |
| [Q6_K GGUF](https://huggingface.co/jabbatheduck/OpenMythos-GGUF) | 22.08 GB | serving |
| Q5_K GGUF | 19.23 GB | — |
| Q4_K GGUF | 16.55 GB | — |
| [BF16 safetensors](https://huggingface.co/build-small-hackathon/OpenMythos) | 53.79 GB | training base |

**There is no F16 GGUF in that repo** — the three quants above are all of it. The full-precision
weights exist only as BF16 safetensors in the base repo, which is also the only form any training
pipeline can consume.

This is the first model here where precision genuinely matters: at 27B there is no 13B-active MoE
sparsity to hide quantization error, so Q6_K is the floor worth serving rather than the ceiling.

Architecture support is confirmed in the pinned build: `vendor/llama-vulkan/runtime/libllama.so`
at build 11223 exports `llama_model_qwen35` and was compiled from `src/models/qwen35.cpp`.

Read from the checkpoint rather than the card: 64 blocks, 851 tensors, embedding 5120, FFN 17408,
24 attention heads over 4 KV heads of 256, rope base 1e7, vocab ~248320.

**It is a hybrid, and that is the interesting part.** `qwen35.ssm.*` is present and
`full_attention_interval = 4`, so only 16 of the 64 blocks hold a KV cache and the rest are
recurrent with state that is O(1) in sequence length. At 4 KiB per token per attending block that
is ~64 KiB/token, so the full native 262,144 window costs ~16 GiB — the whole model at maximum
context is ~37 GiB of a 96 GiB carveout. This is the cheapest full-context model held.

Wired and served on 2026-10-12: `llama-openmythos.service` on :8090, source
`local-openmythos-27b`, two workloads (`full-window`, `co-resident`), and the
`openmythos-security` orchestration profile. Two things were learned doing it and are recorded in
the unit: this architecture aborts on the first request under `--spec-type draft-mtp`, and
`--jinja` is mandatory because the packed template emits `<tool_call><function=...>` XML and
opens `<think>` unconditionally.

Measured on first boot: ready in ~10 s, **40.4 GiB resident** against a predicted ~37, full
262,144 window in one slot. `cache_reuse` is refused by this context, as a hybrid should refuse
it. Reasoning returns separately in `reasoning_content`; a tool call came back as a real
`finish_reason=tool_calls` with parsed arguments rather than as prose.

**It runs at 7.2 tok/s, and that number is the most instructive thing here.** It is slow next to
DeepSeek V4 Flash on the same box, and the reason is the active-parameter rule running backwards:
this model is effectively dense, so every token reads all 20.6 GiB of weights. 22.1 GB/token at
7.2 tok/s is ~159 GB/s, about 62% of the platform's theoretical LPDDR5X bandwidth — a healthy
figure, not a fault. DeepSeek has 10x the total parameters and is far faster because it reads only
a 13B-active slice.

So on this one model, **a lower quant buys speed and not merely disk** — the opposite of every MoE
in this fleet, where quant level barely moves tok/s. Q5_K predicts ~8.3 tok/s and Q4_K ~9.6, both
already published in the same repo. Re-time at Q4_K before assuming Q6_K is the right rung.

The fleet already has a `security` role in every orchestration profile, and it has always been
bound to whichever coder was loaded. This is the first held checkpoint with an actual claim to it.

## Open questions

1. Does MiMo V2.6 Pro's GGUF carry audio, or only vision? Decides whether Pro can be the
   all-in-one or whether Flash keeps that job.
2. Given GLM-5.3 struck Nathan as DeepSeek-class, what would make MiMo V2.6 Pro different?
   Worth answering before spending 236 GB of kobold's disk, since Pro displaces GLM-5.3 rather
   than joining it.
3. Does a `security`-dedicated model earn its residency, now that OpenMythos makes that testable
   for the first time?

The interconnect question is settled: `enp191s0` reports **2500 Mb/s**, so the fabric is 2.5 GbE
at ~280 MB/s. See `training-a-unimodel.md` for what that bounds.
