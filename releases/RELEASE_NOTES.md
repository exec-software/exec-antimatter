# Antimatter 0.1.0-alpha.1

This is the first Linux alpha of Antimatter, a multi-model coding assistant with local tools,
MCP support, persistent conversations, and Codex-style orchestration.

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

The bundled Beholdd build currently executes this checkpoint on the CPU. First load reads model
metadata and weight ranges from disk, and generation can be slow. An external OpenAI-compatible,
GPU-backed source remains the recommended choice for interactive work.

## Alpha limitations

- Beholdd's native path currently accepts `qwen3moe` GGUF models; other architectures are rejected.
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
