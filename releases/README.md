# Antimatter Linux releases

Current release: **v10** (compatibility package 10.0.0).

This is the artifact contract for the v9 source line, not a publication receipt. The latest
published tester binaries remain v2; use their accompanying installer/README until v9 is built.

These files define the user-local Linux x86_64 release for Antimatter. The target
platforms are Ubuntu 22.04 or newer and Debian 12 or newer with GNU libc 2.34 or newer. The
installer refuses root and does not use `sudo`, a package manager, or system directories.
It uses Bash, Python 3, GNU tar/coreutils, and either `curl` or `wget` for the model transfer. The
GitHub CLI is required only when a release asset is not already beside the installer.

## Install from the managed build share (recommended)

Open `smb://releases.example.invalid/releases/antimatter` in the file manager while connected to the
team LAN/VPN. Open the latest build and copy its **entire artifacts folder** to a local directory.
Read that folder's release notes, then run `chmod +x install.sh` and `./install.sh` from that local
folder as your normal user. Do not run installers directly from the share. The managed index
retains the last ten builds; installed copies use the same feed for verified automatic updates.

Allow about 30.25 GiB for the default model download, plus the app and temporary files. Use
`./install.sh --skip-model` if you will configure your own model or API provider instead.
For GPU inference, select **llama.cpp compatibility (Vulkan)** in the Model Library. Native
Beholdd is the CPU source; the bundled Vulkan runtime still needs a working system GPU driver.

## Install from the private GitHub release

Invited testers must authenticate the GitHub CLI before downloading assets; anonymous release URLs
for this private repository return `404`. Download the installer and all of its required sibling
inputs locally rather than piping a network response into a shell:

```bash
gh auth login
antimatter_release_dir=$(mktemp -d /tmp/antimatter-release.XXXXXX)
gh release download v10.0.0 \
  --repo exec-software/exec-antimatter \
  --pattern install.sh \
  --pattern uninstall.sh \
  --pattern Antimatter-10.0.0-linux-x86_64.tar.gz \
  --pattern SHA256SUMS \
  --pattern beholdd.streaming.yaml \
  --pattern co.antimatter.app.svg \
  --dir "$antimatter_release_dir"
chmod 755 "$antimatter_release_dir/install.sh"
"$antimatter_release_dir/install.sh"
```

If `Antimatter-10.0.0-linux-x86_64.tar.gz` and `SHA256SUMS` are beside `install.sh`, those
local assets are used. Otherwise the installer downloads them from the same GitHub release. The
tarball is the preferred Linux payload: it contains the unpacked application and does not require
AppImage/FUSE support. Missing release assets are fetched only through an authenticated `gh`
session; the installer does not attempt an anonymous GitHub download.

## Published assets

| Asset | Purpose |
| --- | --- |
| `Antimatter-10.0.0-linux-x86_64.tar.gz` | Preferred FUSE-free application payload used by the installer |
| `Antimatter-10.0.0-linux-x86_64.AppImage` | Standalone desktop application alternative |
| `beholdd-10.0.0-linux-x86_64.tar.gz` | Standalone copy of the exact bundled inference server |
| `install.sh`, `uninstall.sh` | User-local lifecycle scripts |
| `beholdd.streaming.yaml`, `co.antimatter.app.svg` | Hash-pinned installer support files |
| `model-manifest.json`, `release-manifest.json` | Exact model, source, build, dependency, ABI, and artifact provenance |
| `backend-inventory.json` | Verified packaged CPU/Vulkan runtime identities, library hashes, host requirements, and build-host device enumeration |
| `SHA256SUMS` | Digest inventory covering every other published asset |
| `LICENSE-APACHE-2.0.txt` | Full Apache License 2.0 text used by Beholdd and the default model |
| `LLAMA_CPP_LICENSE.txt` | MIT license for the pinned llama.cpp Vulkan compatibility runtime |
| `BEHOLDD_THIRD_PARTY_LICENSES.txt`, `BEHOLDD_THIRD_PARTY_LICENSES.manifest.json` | License corpus and inventory for Beholdd's exact 71-package Rust runtime graph |
| `README.md`, `RELEASE_NOTES.md`, `THIRD_PARTY_NOTICES.md` | Installation, release, and dependency documentation |

The default installation also downloads Qwen3-Coder 30B A3B Instruct Q8_0 from its pinned Hugging
Face revision. The checkpoint is 32,483,934,528 bytes (about 30.25 GiB). Its exact size and SHA-256
must match `model-manifest.json`; a failed verification never replaces the final model. Downloads
use a `.part` file and resume on the next run.

To install only the application and configure an inference source yourself from the download
directory created above:

```bash
"$antimatter_release_dir/install.sh" --skip-model
```

`--skip-model` still creates the streaming Beholdd configuration when no configuration exists. It
points at the standard model destination so a later completed model download becomes usable without
rewriting the config.

## Install or test a local package

The release assembler places the installer, archive, and checksums together under `releases/dist`.
Run the sibling installer there, or name an archive explicitly:

```bash
./install.sh --package ./Antimatter-10.0.0-linux-x86_64.tar.gz
```

The package must have exactly one matching entry in a sibling `SHA256SUMS`. A checksum file in a
different location can be selected with `--checksums PATH`. Isolated installer QA should use a
temporary set of XDG directories and avoid the 32 GB download:

```bash
antimatter_qa_root=$(mktemp -d /tmp/antimatter-qa.XXXXXX)
XDG_DATA_HOME="$antimatter_qa_root/data" \
XDG_CONFIG_HOME="$antimatter_qa_root/config" \
XDG_STATE_HOME="$antimatter_qa_root/state" \
XDG_BIN_HOME="$antimatter_qa_root/bin" \
./install.sh --skip-model --package ./Antimatter-10.0.0-linux-x86_64.tar.gz
```

The installer validates the archive layout before extracting, rejects all archive links and special
files, stages the payload on the destination filesystem, and activates it with an atomic `current`
symlink. Installing the identical version again re-hashes the complete installed payload. A changed
regular-file payload is replaced from the verified archive; unsafe links, special files, foreign
ownership, and cross-filesystem entries are rejected for manual inspection.

## Installed locations

All paths honor the XDG variables in effect while the installer runs:

| Purpose | Default path |
| --- | --- |
| Versioned application | `~/.local/share/antimatter/releases/10.0.0` |
| Active-version link | `~/.local/share/antimatter/current` |
| Model and resumable part | `~/.local/share/antimatter/models/qwen3-coder-30b/` |
| Beholdd configuration | `~/.config/antimatter/beholdd/config.yaml` |
| Command-line launcher | `~/.local/bin/antimatter` |
| Desktop entry | `~/.local/share/applications/co.antimatter.app.desktop` |
| Scalable icon | `~/.local/share/icons/hicolor/scalable/apps/co.antimatter.app.svg` |
| Install receipt | `~/.local/state/antimatter/install.json` |
| Installed uninstaller | `~/.local/share/antimatter/uninstall.sh` |

The generated launcher exports `BEHOLDD_HOME` before starting Antimatter. It also exports
`ANTIMATTER_LLAMA_VULKAN_MODEL` as the absolute path to the installer's standard checkpoint:
`${XDG_DATA_HOME:-$HOME/.local/share}/antimatter/models/qwen3-coder-30b/Qwen3-Coder-30B-A3B-Instruct-Q8_0.gguf`.
The path is exported even after a `--skip-model` install, but the compatibility source is not
offered until that checkpoint exists (restart Antimatter after installing it). If either
`config.v2.yaml` or `config.yaml` already exists in
`BEHOLDD_HOME`, the installer reports and preserves it byte-for-byte. A corrupt existing final
model is also preserved and causes installation to stop; remove or relocate it yourself only after
inspection.

The validated profile requests a 14,000,000,000-byte runtime budget and keeps
`allow_unsafe_storage: false`. The installer warns when Linux reports less available memory, and
Beholdd can refuse a rotational, network, mixed, or unidentified model filesystem. Prefer a local
SSD/NVMe volume with sufficient free memory and storage.

The application also carries a temporary llama.cpp b11223 Vulkan compatibility runtime for Linux
x86_64. It is separate from native Beholdd v2 and requires the host's `libvulkan.so.1` plus a
working Vulkan ICD/driver. Antimatter does not redistribute GPU drivers. The package verifier runs
the bundled server's `--version` command in a minimal environment, resolves every ELF dependency,
and checks the complete materialized runtime tree against its tracked manifest.

To place the application and the large model on another mounted filesystem, set an absolute
`XDG_DATA_HOME` before the first install. Run later upgrades and the uninstaller with the same XDG
values.

## Vulkan compatibility bridge

This release exposes the installed default checkpoint to the package-private source labeled
**llama.cpp compatibility (Vulkan)**. It is a temporary compatibility bridge while native Beholdd
v2 GPU execution is completed. Native Beholdd v2 remains the bundled CPU path and the fallback
when the compatibility source is unavailable.

The compatibility service is lazy: it does not start or load the roughly 30 GiB checkpoint merely
because Antimatter starts. The model stays unloaded until **llama.cpp compatibility (Vulkan)** is
selected for inference, and is released again when that compatibility service stops. This avoids
loading the same checkpoint in both the native and compatibility services during ordinary use.

Antimatter bundles the application-side Vulkan compatibility runtime, not a graphics driver. The
host must provide all of the following:

- a Vulkan loader exposing `libvulkan.so.1`;
- a working Vulkan ICD for the installed GPU, supplied by the hardware vendor or by Mesa; and
- the OpenSSL 3 runtime libraries `libssl.so.3` and `libcrypto.so.3`.

The preset leaves layer placement to llama.cpp's fit logic. A 16/24 GB card can therefore use
adaptive partial Vulkan offload with CPU spill instead of failing because the 32.48 GB Q8 checkpoint
does not fit wholly in VRAM; performance depends on the device and memory layout. Release
verification covers dependency resolution and the unloaded router, not a full 30B generation on
every Vulkan device.

On Ubuntu 22.04 and Debian 12 the loader and OpenSSL ABI are normally provided by `libvulkan1` and
`libssl3`; the correct vendor or Mesa ICD package depends on the GPU. GPU drivers, kernel modules,
firmware, and ICD configuration are deliberately not bundled. A machine without a usable Vulkan
device continues on native Beholdd v2's CPU path.

## Updates

An installed Antimatter keeps itself current from exec-lich's read-only `releases` share, where
buildd publishes verified releases. Two seconds after it starts, and every four hours after
that, it reads buildd's `latest.json` from `/mnt/releases/antimatter` — or from the `releases` share
opened in the file manager, or a folder chosen under Settings → Updates. Existing machines using
the older `/mnt/builds/managed/antimatter` path or the `builds` share remain supported. When a newer
version is published it:

1. copies that build's `install.sh`, support files, `SHA256SUMS`, and application archive into
   `~/.cache/antimatter/updates`, checking every file's size and SHA-256 against what buildd
   recorded. A copy cut off by a network drop resumes where it stopped;
2. runs the copied installer as `install.sh --skip-model --package … --checksums …`, which verifies
   the archive again, installs the new version beside the running one, and moves `current`; and
3. confirms that the receipt and `current` both name the new version, then deletes the staged copy
   and keeps only `last-install.log`.

With automatic updates on, Antimatter restarts through the launcher only after chats, provider
requests, agents, terminals, environment runs, debugging, orchestration, recovery work, and file
edits are idle. The renderer must also report no unsaved editor buffers, capture the composer's live
draft, freeze interaction, and complete an awaited stable conversation checkpoint. Main releases
the renderer freeze whenever its final checks do not proceed to exit. Settings shows what is keeping a
restart waiting. The old/new version pair
is recorded before the detached relaunch helper starts, preventing an old launcher from repeatedly
restarting the same binary; a helper failure leaves the current app open. **Restart now** (Settings
→ Updates, or the notice in the sidebar) remains available for an explicit restart. Turn off
**Install updates automatically** to be asked before anything is copied and to disable automatic
restart. A failed installer changes nothing: its output is shown with the log path, and the verified
copy is kept for **Retry**.

An AppImage replaces itself in a single rename once the new image verifies. A copy running from
source, or unpacked without the installer, only reports what is published.

Before reading the share, Antimatter asks the server behind the mount whether it answers, so a
laptop away from the LAN reports that it is offline within seconds instead of waiting out the CIFS
timeouts. Updating does not cost the model its verification: with `--skip-model`, the installer keeps
`modelVerified` when the previous receipt verified the model and the same file is still there at its
exact size.

Every installed version stays under `releases/` until the uninstaller removes them.

## Uninstall

Quit Antimatter from its tray menu, then run:

```bash
~/.local/share/antimatter/uninstall.sh
```

The uninstaller never kills a process. It requires the mode-`0600` install receipt, reconstructs and
checks each receipted payload manifest, and removes only those validated version directories plus
installer-managed launch metadata. A changed payload is left in place until a verified reinstall
repairs it. It deliberately preserves:

- the downloaded model and any `.part` download;
- Beholdd configuration;
- Electron settings under `~/.config/antimatter`, including update preferences;
- conversations, carbons, agents, and workspaces under `~/.antimatter`; and
- user projects or external Beholdd services.

Delete preserved data manually only when you have verified the exact paths and no other install
uses them.

## Integrity boundary

`install.sh` verifies the selected tarball against `SHA256SUMS`. Its configuration, icon, and
uninstaller inputs are also pinned by SHA-256 inside the installer. The model is pinned to Hugging
Face revision `e9eb3e611bdcd5842e021c014b392c70746da574`, exact size `32483934528`, and SHA-256
`a4a0207f4653bfece73d9818c83acf714f5593525fe3aab7026347fd73090fcc`.

`SHA256SUMS` is not a cryptographic publisher signature: a checksum downloaded from
the same compromised origin as an artifact cannot establish provenance. Obtain assets only from the
project's GitHub Releases page and compare release metadata before running them.

## Maintainer assembly contract

First build the internal projects from clean sibling checkouts with
`node scripts/sync-deps.mjs --release beholdd displacer`; their exact commits and artifact hashes
land in the tracked vendor manifests. Import the pinned upstream Vulkan payload with
`npm run deps:llama-vulkan -- --archive /path/to/llama-b11223-bin-ubuntu-vulkan-x64.tar.gz` (or omit
`--archive` to download it), then run `npm run deps:llama-vulkan:verify`. The importer requires the
exact 31,348,616-byte archive with SHA-256
`d4505b5752a967e070fb418ec1d365d4448d692eccea1d7d4d0a6e75b7300025`, validates every tar member,
rejects traversal and special files, and materializes safe in-tree archive symlinks as regular
files. Run `npm run licenses:beholdd` whenever Beholdd's commit or
locked runtime graph changes, and review the generated attribution corpus. `npm run release:linux`
then creates a detached worktree at the clean Antimatter `HEAD`, copies only those verified vendor
payloads into it, runs a fresh `npm ci`, and publishes the result atomically to the ignored
`releases/dist` directory after every check passes. The live development checkout and its
`node_modules` remain untouched.

The application archive has one top-level directory named
`Antimatter-10.0.0-linux-x86_64` containing the unpacked Electron payload and an executable
named `antimatter`. `SHA256SUMS` covers every published file, while `release-manifest.json` records
the exact asset allowlist. The tracked inputs in this directory remain separate from generated
binaries so the release contract is reviewable without committing an application or model
artifact.

Before assembly, perform the shell syntax check without executing either lifecycle script:

```bash
bash -n releases/linux-x86_64/install.sh releases/linux-x86_64/uninstall.sh
```

`npm run release:verify` checks shell syntax, the sealed Beholdd license graph, and every duplicated
installer version, repository, model identity, filename, size, support-file hash, and the Android
application/version metadata. Assembly also runs `npm run android:verify`, the full desktop test
suite, packaged PTY and MCP execution, Beholdd health/model discovery, local-path leakage,
normalized archive ownership and modes, the glibc 2.34 ABI ceiling, install/repair/idempotence,
configuration preservation, and receipt-scoped uninstall. Android release assembly in this gate
is deliberately unsigned; signing and publication remain a separate protected step.

After reviewing the generated manifest and checksums, tag and push the assembled commit, then run
`npm run release:publish` when publishing to GitHub as well. The publisher refuses dirt, mismatched
tags/commits, missing or extra assets, and failed checksums. It verifies a draft's uploaded assets
before publishing a stable GitHub release or an explicitly labeled alpha prerelease.

## Publish an update to exec-lich

The public release follows Execute's rolling `v<N>` convention. Electron, the existing buildd
feed, and old installed updaters require `N.0.0` compatibility identities; filenames and receipts
retain that form. These are two names for one build, not separate release lines. The root
`VERSION` file is authoritative, and `release-manifest.json` includes its `releaseVersion`.
Every default-branch commit earns the next rolling number, committed together with its changes.
buildd will not publish a version twice:

```bash
npm run release:version   # next rolling release; calls scripts/bump-version.sh
# describe the release in releases/RELEASE_NOTES.md, then commit
git tag "$(tr -d '\n' < VERSION)"
git tag "v$(node -p 'require("./package.json").version')"
npm run release:linux
npm run release:lich
```

`release:version` mechanically increments root `VERSION` and updates `package.json`, `package-lock.json`, the installer's compatibility `VERSION`, the root
and release-guide versions, the release-notes heading, Android's `versionName` and monotonically
increasing `versionCode`, and the Android guide. If any copy has drifted, it refuses the whole change
before writing anything; otherwise it runs `release:verify`. Do not hand-edit or skip release
numbers. The public and compatibility tags must both point at the assembled commit. New rolling
releases use the `stable` update channel; legacy alpha releases remain readable. The private
GitHub release uses the compatibility tag so existing installer downloads keep working, with
the rolling release name as its title.

`release:lich` checks `releases/dist` the way `release:publish` does: the exact asset set,
`SHA256SUMS`, a clean checkout at the manifest's commit, and the tag. It also refuses a version or
commit that buildd has already published with a different identity. It then copies the release
atomically into `/mnt/builds/antimatter/.incoming/<version>-<commit>`, never into the managed tree,
and prints both trust anchors along with the import to run as `nyoung` on exec-lich. Lich's buildd
is a user-local binary configured by its user-local bootstrap file; it is not the old system-wide
`/usr/local/bin` and `/etc` installation:

```bash
cd /mnt/builds/antimatter/.incoming/<version>-<commit>
chmod 0755 .
find . -maxdepth 1 -type f -exec chmod 0644 {} +
chmod 0755 Antimatter-<version>-linux-x86_64.AppImage install.sh uninstall.sh
/home/nyoung/.local/bin/buildd --config /home/nyoung/.config/buildd/bootstrap.yaml import \
  --project antimatter --version <version> --git-ref v<version> --commit <commit> \
  --manifest-sha256 <printed> --checksums-sha256 <printed> \
  --source /mnt/builds/antimatter/.incoming/<version>-<commit>
```

The importer atomically publishes beneath `/mnt/builds/managed/antimatter` and retains the newest
ten Antimatter builds according to `bootstrap.yaml`. Samba exposes `/mnt/builds/managed` as the
separate read-only `releases` share, so non-technical testers browse `releases/antimatter` without
seeing writable incoming files or buildd's private staging area.

Samba sets the modes of files written from another machine. buildd accepts only the installer
scripts and the AppImage as executable, and wants the snapshot writable by no one else while it
verifies and copies, so the modes are set on exec-lich first. `--dry-run` checks everything and
prints the import without copying. Installed copies pick up the build at their next check.
