# Antimatter 0.1.0-alpha.2

Alpha 2 is the first tester-oriented reliability release of Antimatter. It keeps the flat,
Codex-style desktop shell from alpha 1 and hardens the complete path from a submitted message to
inference, tool execution, recovery, and a durable transcript.

## Highlights

- The transcript now reads in execution order: assistant text, each tool call, its result, and the
  next text span stay together instead of being split into a tool stack above a wall of prose.
- Context accounting includes the actual tool definitions sent to the model. Rolling compaction
  preserves complete tool-call/result groups, the current request, and the newest useful context.
- Tool execution is checkpointed at the call boundary. After an interruption Antimatter can tell a
  completed result from a call that never started, and marks an in-flight call whose outcome must be
  verified before retrying.
- Self-development is safer: file writes are durable and atomic across dev reloads, a cut-off tool
  call cannot replace a file that already exists, and a source rewrite that removes most of a file
  while introducing an “implementation omitted” placeholder is refused without changing the file.
- Conversations, partial assistant output, Carbons, and orchestrator runs are persisted throughout
  a turn rather than only after it finishes.
- Preview now renders validated workspace images and isolated live web applications, can capture
  desktop and Electron windows into the conversation, and includes browser history, reload,
  failure recovery, workspace-bound image loading, and guarded image dimensions.
- The bundled Beholdd server starts with Antimatter, while closing the window leaves active work and
  the server behind the tray icon until the user explicitly quits.
- Linux packages include a temporary source labeled **llama.cpp compatibility (Vulkan)** for
  interactive GPU inference while native Beholdd v2 acceleration is completed. The compatibility
  model remains unloaded until that source is selected.
- Installed builds can discover, verify, stage, and install newer releases from exec-lich's
  read-only release share without restarting active work.

## Inference and orchestration

- OpenAI-compatible streaming now rejects malformed, content-free streams instead of treating a
  role-only frame followed by `[DONE]` as a successful answer.
- Persisted malformed tool arguments are repaired before being replayed to a provider.
- The orchestrator has durable transcripts and Carbons, bounded failure retries, correct
  cancellation and stall accounting, stale-generation rejection, stable issue identity, and exact
  provider/model pinning.
- Snitch protects active fix and QA runs from deletion and removes their transcript sidecars once a
  completed item or project is deleted.
- Vision capability reported by a source is retained when the source is added, refreshed, or
  adopted. The existing OpenAI/llama.cpp vision path remains available while native Beholdd
  vision is developed. Loopback analysis is automatic and preferred; every non-loopback look asks
  for approval naming the image and redacted destination before reading or sending the pixels,
  and pixel-bearing requests are never allowed to redirect.

## Beholdd vision boundary

Beholdd v2 now advertises binding-derived per-model compatibility and recognizes OpenAI multimodal
content shapes. A cold configured path is `unverified` with no claimed capabilities; after the
bundled text-only model binds successfully it reports `completion`. Image input receives a precise
unsupported-content error rather than being accepted or discarded. Beholdd does **not** yet claim
native vision: the Qwen3.6 text architecture, vision tower, merger, image preprocessing, and M-RoPE
path still need parity-checked native implementations before Antimatter can remove its configured
vision compatibility path.

## Platform

- Ubuntu 22.04 or newer, or Debian 12 or newer
- x86_64 CPU
- X11 or Wayland desktop session
- A user-local installation; root access is neither needed nor requested
- Bash, Python 3, GNU tar/coreutils, and `curl` or `wget`; authenticated GitHub CLI access when
  downloading from the private release

The release archive contains an unpacked Electron application and does not depend on AppImage
FUSE support. An AppImage is also published for users who prefer it.

## Default local model

Unless `--skip-model` is supplied, the installer downloads the pinned Q8_0 checkpoint for
Qwen3-Coder 30B A3B Instruct. It is exactly 32,483,934,528 bytes (about 30.25 GiB). Interrupted
downloads remain as a `.part` file and resume on the next installer run. The file is accepted only
after its exact size and SHA-256 match `model-manifest.json`.

The installed Beholdd configuration is the validated streaming profile: a 14 GB execution budget,
4 GiB runtime headroom, 4 GB pinned cache, 6 GB demand cache, and 1 GiB prefetch allocation. The
installer never replaces an existing `config.v2.yaml` or `config.yaml`. The profile keeps unsafe
storage disabled, so Beholdd can refuse rotational, network, mixed, or unidentified model storage.

The launcher exports the checkpoint's absolute installed path as
`ANTIMATTER_LLAMA_VULKAN_MODEL`. The temporary source labeled **llama.cpp compatibility (Vulkan)**
uses that path only when selected, so launching Antimatter does not load a second copy of the model.

Native Beholdd v2 currently executes this checkpoint on the CPU and remains the fallback. First
load reads model metadata and weight ranges from disk, and generation can be slow. The Vulkan
compatibility runtime requires the host's `libvulkan.so.1`, a working hardware-vendor or Mesa Vulkan
ICD/driver, and OpenSSL 3 (`libssl.so.3` and `libcrypto.so.3`). Antimatter does not bundle GPU
drivers, kernel modules, firmware, or ICD configuration. Layer placement remains adaptive, so
16/24 GB devices may partially offload with CPU spill; throughput depends on the hardware and
memory layout. The release gate verifies the binary and unloaded router path, not full 30B
generation on every Vulkan device. Native Beholdd v2 on CPU remains the fallback.

## Alpha limitations

- Beholdd's native path currently accepts dense `qwen3` and routed `qwen3moe` GGUF models; later
  Qwen families such as `qwen3next` and `qwen35moe` remain separate, unsupported architectures.
- The bundled Qwen3-Coder model is text-only. `look_at_image` requires a separately configured
  source that advertises a vision-capable model.
- **llama.cpp compatibility (Vulkan)** is an explicitly temporary bridge rather than native
  Beholdd v2 GPU support. Its model is lazy and remains unloaded until the source is selected.
- Closing the main window backgrounds Antimatter. Quit it from the tray before uninstalling.
- Release `SHA256SUMS` detects corrupt or incomplete assets but is not yet a signed release
  attestation. Download release files only from the project's GitHub Releases page.
- The model is downloaded from Hugging Face. A network interruption is recoverable, but the initial
  installation can take a long time and needs at least 30.25 GiB of model storage.

## Data and removal

Application versions are installed under `${XDG_DATA_HOME:-~/.local/share}/antimatter/releases`.
The model lives under the adjacent `models` directory. The launcher, desktop entry, icon, install
receipt, model, Beholdd configuration, conversations, and projects are outside the versioned
application payload.

`uninstall.sh` removes only installer-owned application files: the launcher, desktop entry, icon,
active-version link, versioned payload, install receipt, installed uninstaller, and installer lock.
It deliberately preserves the model, Beholdd configuration, Antimatter settings, conversations,
workspaces, and any unknown release directory it cannot prove belongs to this installer.
