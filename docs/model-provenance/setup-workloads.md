# Setup workload catalog

The catalog in `src/main/workloads.ts` freezes three GGUF downloads and records the scope of
the evidence behind their settings. The term **prepared workload** does not mean certified
on every supported machine. This implementation pass did not download weights or run inference.

All revisions, file sizes, and SHA-256 LFS identities were checked through the publishers'
Hugging Face model APIs on 2026-10-03. Downloading uses Antimatter's existing Hub queue, with
resume, free-space checks, and SHA-256 verification before activation. Paths and file lists
come from the main-process catalog. The renderer supplies only a catalog ID.

| Workload | Frozen revision | Payload | Runtime |
| --- | --- | ---: | --- |
| Qwen3-Coder 30B A3B Instruct Q8_0 | `e9eb3e611bdcd5842e021c014b392c70746da574` | 32,483,934,528 bytes | llama.cpp Vulkan |
| DeepSeek V4 Flash 0731 UD-Q2_K_XL | `fbbb5b93fb787c21338159b0af3318bb3f4d9768` | 96,832,508,352 bytes | llama.cpp Vulkan |
| MiMo V2.6 Flash RL MXFP4 | `a5d1269fdcf9c3346934411f700038e9cd9d5102` | 167,369,465,152 bytes | llama.cpp Vulkan across configured RPC peers |

## Consumer coding workload

Qwen uses the exact file, revision, size, and hash already in `releases/model-manifest.json`.
The existing installer and Beholdd serving documentation are the integration evidence. The
[upstream model card](https://huggingface.co/Qwen/Qwen3-Coder-30B-A3B-Instruct) describes a
30.5B-total/3.3B-active text coding model with tool calling. The frozen quantization is from
[lmstudio-community](https://huggingface.co/lmstudio-community/Qwen3-Coder-30B-A3B-Instruct-GGUF/tree/e9eb3e611bdcd5842e021c014b392c70746da574).

The setup preset uses one slot and a 32,768-token context floor, with an 8,192-token reply
ceiling. GPU offload remains adaptive with explicit `fit = on`. With no RPC peers it selects
the local `Vulkan0` device; with peers it leaves the device list open so remote GPUs participate.
This is a conservative prepared preset, not a claim
that the Q8 weights fit entirely on a 16 or 24 GiB card; those machines need CPU spill and
enough host memory. The existing native Beholdd CPU streaming installer profile remains
separate; this workload does not automatically fall back to that engine.

## DeepSeek

The three [Unsloth GGUF shards](https://huggingface.co/unsloth/DeepSeek-V4-Flash-0731-GGUF/tree/fbbb5b93fb787c21338159b0af3318bb3f4d9768/UD-Q2_K_XL)
have the same pinned revision and SHA-256 identities as the local download metadata under
`/Incubator/Execute/Models/deepseek-v4-flash-0731-ud-q2_k_xl/.cache/huggingface/download`.
Only metadata was read, not the weight files. The existing `llama-deepseek.service` uses
131,072 context tokens, one slot, and full GPU offload. Its documented hardware is a 96 GiB
GPU allocation. `src/main/agents/profiles.ts` independently records this exact quantization
as the one-box generalist. The setup preset preserves those values.

The older DeepSeek notebooks in `Notebooks/exec-bog` describe the custom DS4 engine and a
different checkpoint format. They establish related research history, not a new benchmark
for this GGUF deployment. Native bundled Beholdd is not advertised as a DeepSeek server.

## MiMo

The [ggml-org two-shard MXFP4 set](https://huggingface.co/ggml-org/MiMo-V2.6-Flash-RL-GGUF/tree/a5d1269fdcf9c3346934411f700038e9cd9d5102)
matches the filename, quantization, and 155.87 GiB size in the Beholdd MiMo decode gate. That
gate compared a native correctness harness with llama.cpp Vulkan across two machines. It
explicitly did not claim production native Beholdd serving support. The local gate notes do
not record SHA-256 identities, so this catalog does not claim a retrospective hash match to
that experiment; the download hashes are independently frozen from the publisher's metadata.

Antimatter's `src/main/modelProfiles.ts` documents actual MiMo session behavior and the
16,384-token reply ceiling and 16-call batch limit derived from it. The prepared preset uses
those limits and a 131,072-token context. No developer LAN addresses or SSH commands are
copied into the catalog. A person supplies reachable RPC peers running the same llama.cpp
build. The 155.87 GiB weights need combined memory beyond one 96 GiB GPU, plus runtime and
context space. Configuration is lazy: selecting the model starts its runtime.

## Verification boundaries

The catalog tests check complete shard grouping, trusted IDs, frozen installer identity,
exact revision matching, settings bounds, and rejection of injected preset fields. Setup
tests cover private atomic persistence, resumed first launch, preservation of existing
installations, and write failures. Target-hardware inference and multi-host peer validation
remain separate runtime checks; a successful download alone is not a model capability test.

See [the single-box restoration](single-box-restoration.md) for the subsequent
live DeepSeek/Omni/Kokoro checks, CPU memory correction, and remaining voice limitation.
