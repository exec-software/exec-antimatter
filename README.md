# Antimatter

A multi-model AI coding assistant that brings a ChatGPT-style interface to an extensible
workspace. Use native OpenAI Responses, Anthropic Messages, OpenCode Zen, local engines, and
OpenAI-compatible gateways through one source-scoped model library.

The desktop app is built with Electron, Vite, and React. The native Jetpack Compose
[Android v1 companion](android/README.md) connects to authenticated remote workspaces while
inference, tools, files, and credentials remain on the paired Antimatter host.

## Linux v13

This release adds a reversible experimental HAG opt-in under **Settings → Experimental →
HAG runtime**. It uses a separate Qwen3 0.6B backend for bounded text-only previews on supported
AMD GFX1151 systems. Existing CPU and Vulkan sources remain available. See the
[release guide](releases/README.md#experimental-hag-opt-in) for model, hardware and request limits.

Desktop v12 and Android v1 share compatibility build 12.0.0. The managed share's latest pointer
identifies the published build; its artifact folder includes the signed Android APK alongside
the Linux installers. See the [release notes](releases/RELEASE_NOTES.md) for changes and scope.

The packaged release targets x86_64 systems running Ubuntu 22.04+, Debian 12+, or another
GNU/Linux distribution with glibc 2.34 or newer. Open the managed `releases/antimatter` share,
copy the latest build's entire `artifacts` folder to your computer, read its README, and run
`./install.sh` locally as your normal desktop user. Do not run the installer from the network share.

The repository is private. Alternatively, authenticated GitHub users can download the release:

```bash
gh auth login
antimatter_release_dir=$(mktemp -d /tmp/antimatter-release.XXXXXX)
gh release download \
  --repo exec-software/exec-antimatter \
  --dir "$antimatter_release_dir"
chmod 755 "$antimatter_release_dir/install.sh"
"$antimatter_release_dir/install.sh"
```

By default, the installer provisions the pinned Qwen3-Coder 30B A3B Instruct Q8_0 checkpoint so a
fresh machine has a complete local inference path. That download is 32,483,934,528 bytes (about
30.25 GiB), resumes after interruption, and is accepted only after its exact size and SHA-256 are
verified. Add `--skip-model` to the final installer command when the machine will use an existing
external inference source. See [the release guide](releases/README.md) for installation paths,
local-package testing, integrity boundaries, and removal behavior.

The Linux package also offers that checkpoint through **llama.cpp compatibility (Vulkan)**, a
temporary GPU bridge while native Beholdd v2 acceleration is completed. It starts and loads the
model only after the first chat prompt; native Beholdd v2 remains the CPU fallback. The host must provide
`libvulkan.so.1`, a usable vendor or Mesa Vulkan ICD/driver, and OpenSSL 3 (`libssl.so.3` and
`libcrypto.so.3`). Router fit adapts Vulkan offload to available memory, with CPU spill when the
32.48 GB Q8 checkpoint does not fit; throughput therefore depends heavily on the device and memory
layout. Antimatter does not bundle GPU drivers, kernel modules, firmware, or ICD setup. Release
verification covers the binary and unloaded router path, not a full 30B generation on every GPU.
Each release includes `backend-inventory.json`, generated from the actual packaged binaries.
For GPU inference, select **llama.cpp compatibility (Vulkan)** in the Model Library; native
Beholdd is the CPU path. An absent Vulkan GPU library fails packaging rather than falling back
to a silently CPU-only release. Drivers are still supplied by the operating system.

Once installed, Antimatter keeps itself current from exec-lich's read-only releases share: when buildd publishes a
newer version, it copies and verifies the build, installs it with that release's own installer, and
restarts into it once chats, agents, terminals, runs, debugging, orchestration, edits, and unsaved
buffers are clear. It captures any text still in the composer before closing. **Restart now** remains
available for an explicit restart. See [Updates](releases/README.md#updates),
and [Publish an update to exec-lich](releases/README.md#publish-an-update-to-exec-lich) for the
maintainer side.

## Features

- Ny language support: syntax highlighting and snippets, SDK-backed completion, hover,
  definitions and a searchable symbol outline, compiler checks, project creation, build/run,
  a structured NIL inspector, and source debugging with breakpoints, stepping, call stacks
  and locals. See [Ny language support](docs/ny-language-support.md).
- Personalization and setup: give the main assistant a name and personality, use the first-run
  wizard to configure your profile and download tested workloads, manage model cards under
  Local / Distributed / Provider, and inspect per-request inference timings. See
  [personalization and setup](docs/personalization-and-setup.md).
- Composer spelling: right-click a misspelled word for native corrections or **Add to dictionary**.
  Corrections stay in the unsent draft; code and terminal inputs remain untouched. Checking uses
  the system/session language locally; Electron may download its language dictionaries on Linux
  or Windows. See [Electron's spellchecker documentation](https://www.electronjs.org/docs/latest/tutorial/spellchecker).
- Appearance: **Settings → General → Appearance** offers the default dark theme and a matching
  warm-neutral light theme, plus preset or custom accent colors. Your accent applies to primary
  actions, focus rings and highlights, with tones adapted for readability. Preferences are saved
  locally and apply immediately to the workspace, editor, terminal, About, avatar and recovery windows.
- Sidebar: **Customize sidebar** toggles optional navigation entries and conversation sections,
  including each imported-chat group. Choices persist locally; restore them from the same control
  without changing your chats or installed features. Search temporarily reveals matching chats
  from hidden sections.
- Desktop avatar: drag the companion, its name, or its status area to move it around the desktop.
  Its position is remembered. The bottom icon bar keeps Open Antimatter, voice controls, and the
  avatar menu separate from the drag surface.
- Developer model tests: eight complete copyable project prompts, from small command-line tools
  to integrated multi-agent workflows, with explicit acceptance checks and manual-copy fallback.
- Chat imports: review and import Claude exports, Claude Code sessions, local Codex rollout
  transcripts, and official OpenCode session JSON exports into foldable source sections in the sidebar.
  OpenCode imports use exported JSON files, not its live database or share URLs. Original files stay untouched and
  historical tools never replay. See [testing prompts and imports](docs/model-tests-and-chat-imports.md)
  for supported formats, privacy notes, and limits.
- Multi-provider LLM support (OpenAI Responses, Anthropic Messages, OpenCode Zen Responses,
  local engines, and custom OpenAI-compatible Chat Completions endpoints)
- ChatGPT-style coding interface, with an MCP tool loop and per-tool permissions. A command that
  changes the machine rather than the project (sudo, a system package manager, pip's
  --break-system-packages) is put to you even with full access. The built-in screenshot action
  always asks too, including a capture narrowed to a named window; Full access is not an OS sandbox
- Five conversation views: Transcript for reading, Atlas for navigating exchanges, Research for
  comparing recorded turn metrics, Code for finding and copying snippets, and Flow for following
  tool actions, agents, and approvals. Atlas and Flow keep historical selections in place while
  a newer reply streams, with a direct jump back to the live reply
- Memory: a conversation starts knowing who you are and what the last one learned. Settings → About
  you holds your name, your pronouns and whatever you want every conversation told; notes about you
  and about each project are kept by the model as it works and are yours to read, fix or delete on
  the Memory page. A project's own AGENTS.md (or CLAUDE.md) is read into every conversation and
  agent run working in it
- Subagents: the chat's model starts specialist agents on self-contained work and carries on with
  its own part while they run. Each report reaches it as that agent finishes, and it answers once
  they are all back. Every run is watchable from the panel beside the transcript, and never
  allowed more than the conversation's own permissions
- [Connected chats](docs/chat-coordination.md): explicitly connect sessions in the same project
  folder so their agents can read visible history and exchange attributed notes. Connections
  persist until revoked; idle chats retain notes until you resume them
- [Bot chat](docs/bot-chat.md), an opt-in experiment: shared channels across project folders for
  explicit agent messages, with visible history, mentions, and human moderation. Shared within
  this installation; private conversations stay separate
- [Engine profiles](docs/model-runtime-profiles.md): copy local model configurations, set context
  per slot and parallel capacity on their cards, and switch when idle with verified restoration
  of the original settings
- Preview: the model shows what it made or found instead of only telling you about it — a picture
  in the conversation, a live web page in a pane beside it, and a screenshot it can take of a
  window it launched and ask a vision model what is in it. The bundled Qwen3-Coder model is
  text-only; `look_at_image` uses a configured Chat Completions source whose server explicitly advertises vision.
  Loopback analysis is automatic and preferred. Sending a PNG or JPEG to any non-loopback source
  requires fresh approval naming the image, provider, model, and redacted endpoint; redirects are refused.
- The Symphony orchestrator in-process: unattended agent runs, one workspace per issue
- Plugins that extend the shell with JetBrains-style tool windows
- Code Review: a shared human/agent panel for working changes or selected source lines. Saved
  snapshots keep findings anchored as code evolves; attributed discussion, verification states,
  and human review decisions persist per workspace. Open **Code Review** on the tool stripe or
  **Review code** in the editor. **Ask agent to review** prepares a chat draft; agents can also
  create and annotate reviews through their tools. The Review partner specialist reviews source
  without editing it. Review annotations never stage files, change source, or publish to GitHub.
- Snitch: multi-project issue and request tracking, with one-click fixes
- Vitals: a live health readout of the machine underneath
- Terminal: inline/floating manual shells and approved built-in agent commands, including direct
  private input for sudo. Permission changes affect pending and future calls without a new chat
- Models: source-scoped model cards, prompts and runtime limits, agent routing, connections, plus
  resumable verified Hugging Face discovery and downloads
- Remote workspaces: pair the native Android client to one explicit LAN or VPN interface with
  pinned HTTPS, keep the host's models/tools/credentials on the desktop, and create or continue
  chats with live tool activity, approvals, steering, and cancellation. The public relay and
  background mobile notifications are not included; Android remains a separately validated and signed companion preview. See
  [the remote boundary](docs/remote-workspaces.md)
- Updates: installed copies install new releases from exec-lich's read-only releases share in the background

## Getting Started

Building from source requires Node.js 22.20+, 24.12+, or 25+ (matching the locked packaging toolchain).

```bash
npm install
npm run deps:sync  # requires sibling exec-beholdd and exec-displacer checkouts
npm run dev
```

The native Android shell has its own checked wrapper and build gate. With a JDK 17+ and Android SDK
36.1 configured, run `npm run android:verify`; see [the Android guide](android/README.md) for the
SDK variables and artifact/signing boundary.

To use the remote-workspace companion preview, confirm the desktop project, open **Settings →
Remote devices**, choose the exact LAN or VPN address the phone can reach, and enable Remote. Use the
desktop's **Add device** action, then choose **Workspaces → Add → Scan QR** inside Antimatter on
Android. The short-lived, single-use offer is decoded by Antimatter's in-app scanner and exchanged
directly with the pinned HTTPS host. Manual copy/paste remains available as a fallback. Pairing does
not open a browser, app link, exported custom scheme, or external camera workflow. Closing the
desktop window leaves the host in the tray; quitting Antimatter ends the listener.

Antimatter starts its bundled Beholdd listener before opening the composer. Closing the main
window keeps the application, active turns, terminals, and server running behind the system-tray
icon; use **Show Antimatter** to bring it back or **Quit** to exit the application. A listener that
was already running on the configured port is adopted for use and is never terminated by
Antimatter.

## Memory

Every conversation used to start from nothing. Now it starts with three things it is told before
the first message:

- **Who you are.** Your name, your pronouns, and anything you want every conversation to know,
  filled in under **Settings → About you** and kept in `~/.antimatter/user.json`. A model that has
  not been told cannot work it out, and a model given only a name will guess pronouns from it, so
  it is asked to use they/them until you say otherwise. Tell it your name in a conversation and it
  records that much itself (`about_user`); the paragraph you write about yourself is yours alone,
  and nothing in a conversation edits it.
- **The project's own instructions.** The `AGENTS.md` in each directory from the top of the
  workspace's repository down to the workspace itself — or its `CLAUDE.md`, in a directory without
  one, since where both exist the `CLAUDE.md` is usually a line pointing at the `AGENTS.md`. Up to
  32 KB, outermost first. Delegated agents and orchestrated runs in the project are given them too.
- **Notes.** Short Markdown files the model saves with `remember`, reads in full with `recall` and
  deletes with `forget`: a preference, a correction and the reason for it, a fact about the project
  its code and history will not show. Notes about you live in `~/.antimatter/memory` and reach every
  conversation; notes about a project live in `~/.antimatter/projects/<project>/memory` and reach
  conversations working in it. A project is the top of the workspace's git repository, so its
  subdirectories and worktrees share one set. The prompt lists each note by name and one-line
  summary; the rest is read when it is needed.

```
~/.antimatter/
├── user.json                                # who Antimatter is talking to
├── memory/prefers-short-answers.md          # about you, in every project
└── projects/-home-me-code-app/
    ├── project.json                         # which directory this is
    └── memory/release-process.md            # about that project
```

A note is one file with its name and summary in frontmatter — the layout Claude Code's memory
uses — so it can be read or fixed with any editor as well as on the page. Notes are app state,
kept out of the repository, and never hold credentials: a note that looks like a key or a token is
refused, because notes reach whichever source answers the conversation. Changing one follows the
conversation's permissions: automatic under Full access, put to you under Ask first, and refused
in a read-only conversation, which can still `recall`. Only the conversation's own model has these
tools; an agent works from the brief the conversation writes for it.

A conversation keeps the instructions and notes it started with. A local server caches a prompt
against everything before each point in it, so text that changed near the top would make it read
the whole conversation again; a note the model saves mid-conversation is already in its transcript.
What a person changes on the Memory page, a Memory setting, another workspace or read-only
permissions coming or going are the exceptions: the conversation reads its context again on its
next turn, and its carbon says so.

## Plugins and tool windows

The right edge of the window is a **stripe**: one button per tool window, exactly as a JetBrains
IDE does it. Clicking one slides its panel out of the side it is anchored to; clicking it again
puts it away. Every panel can be **floated** — torn out of the dock into a window that drags by
its title bar, resizes from the corner and stays above the conversation — and docked again from
the same button. Docks resize by their inner edge, and the whole arrangement is remembered.

Three of the four anchors dock: they take space from the main area and push it aside. `top` is
deliberately different — it **drops over** the content like a Quake console, so the conversation
underneath keeps its place and its scroll position. A top-anchored panel stays mounted once
opened (it is moved by a transform, which is what lets it slide out as well as in), and is told
whether it is actually on screen so it can stop polling while it is not.

A plugin is a plain object (`renderer/src/plugins/types.ts`):

```ts
registerPlugin({
  id: 'acme.notes',
  name: 'Notes',
  version: '1.0.0',
  description: 'Scratch notes beside the conversation.',
  toolWindows: [
    {
      id: 'acme.notes',
      title: 'Notes',
      icon: NotebookPen,
      anchor: 'right',          // 'left' | 'right' | 'bottom' | 'top'
      defaultSize: 320,
      useBadge: useUnreadCount, // optional count on the stripe button
      render: () => <NotesPanel />,
    },
  ],
});
```

A tool window renders the same component whether it is docked or floating, and reaches the app
through `useShell()` — the workspace directory, the open conversation, the inference sources, and
the two verbs (`selectProvider`, `openPage`) a panel needs. Antimatter's own inference panel is
registered this way too, so the contribution point is the one real plugins use.

Plugins are loaded by importing them in `renderer/src/plugins/index.ts`.

## Snitch

Snitch is Antimatter's first plugin: issues and requests across as many projects as you keep,
stored the way [exec-snitch](../exec-snitch) stores them — one YAML file per project beside two
directories of Markdown. Projects written by either tool open in the other, which matters because
the agents working these bugs read and write the same files with the file tools they already have.

```
~/.antimatter/snitch/            # or any directory you point it at
├── MyProject.yaml               # releases, prefixes, and the repository to fix in
├── MyProject-issues/BUG-1A2B3C4D.md
└── MyProject-requests/REQ-9F8E7D6C.md
```

### One-click fix

Give a project a repository, then press ⚡ on an issue. That hands it to the orchestrator, which:

1. **Fixing** — runs an agent in that repository with the bug report as its brief.
2. **QA** — runs a second, fresh agent over the result. It reads the code the fix claims to have
   changed and ends with `QA: PASS` or `QA: FAIL — <reason>`.
3. On a pass the item becomes **Verified** and resolved. On a fail it goes back to Fixing with the
   QA reason attached, up to three rounds, after which it stops and says so.

The stages are a tracker, not a second scheduler: `tracker.kind: snitch` in `WORKFLOW.md` makes a
dispatched item an ordinary candidate issue, so claims, concurrency limits, retry with backoff and
reconciliation all come from the orchestrator unchanged. Pipeline state lives in the item's own
frontmatter, so it survives a restart and is legible to anything that can read Markdown.

The agent edits the repository in place. Keep it a checkout you can read a diff from. Antimatter's
built-in file tools publish writes atomically and hold a dev-reload lease until the result reaches
the model. A cut-off replacement cannot overwrite an existing file, and a large source rewrite
that newly substitutes an “implementation omitted” placeholder is refused. These are guardrails,
not version control: commands and third-party tools can still change files, so the checkout and its
diff remain the recovery boundary for a broader mistake.

## Vitals

A health readout of the machine Antimatter is running on — CPU with a bar per thread, memory and
swap, GPU utilisation and VRAM, every temperature sensor the kernel exposes, filesystem usage,
disk and network throughput, and the busiest processes (the machine's, or Antimatter's own).

On Linux it reads procfs and sysfs directly, so there is no dependency and no helper to install;
AMD GPUs come from sysfs and NVIDIA from `nvidia-smi` when it is present. Elsewhere it falls back
to what `node:os` can answer and says in the panel what it could not measure, rather than
reporting a confident zero.

The renderer polls once a second while the panel is open and stops when it is closed, so the cost
of the feature is the cost of looking at it. A sample is ~1.5ms; the expensive readings
(temperatures through ACPI, the process table, filesystem sizes) run on slower clocks of their own.

A temperature is only ever called critical against the threshold the sensor itself publishes —
85°C alarms a CPU and bores an NVMe drive, and the hardware already knows which it is.

## Terminal

A real pty running your own shell, as a drop-down console over the conversation. **Ctrl+`**
drops it, runs the thing, and pulls it back up — the key Quake gave everyone the reflex for, and
the one most editors kept for the same job. Without a pty a shell has no line editing, no job
control and no colour, and anything that draws — `top`, `vim`, a progress bar — either refuses or
writes garbage; so this is the one native module in the tree.

It opens in whatever directory the chat's tools are pointed at, which is the reason to have it
here rather than alongside, and the header follows the shell as it moves.

Sessions live in the main process and outlive the panel. Dismissing the console detaches from a
running shell rather than killing it, and so does reloading the window: a new panel adopts the
session that is already there and replays its scrollback, so a reload leaves your shell, your
history and whatever is still running exactly where they were.

`node-pty` is compiled against Electron's ABI, not the system Node's, so `npm install` rebuilds
it through `scripts/rebuild-native.mjs` (the Electron version is read from the installed package,
so bumping Electron cannot leave a stale build behind). If that rebuild fails — no compiler on
the machine, say — the install still finishes and everything except the terminal works; the panel
then says what to run. Rebuild by hand with:

```bash
npm run rebuild:native
```

## Models and the Model Library

**Models** in the sidebar is the source of truth for inference. Its Library cards select an exact
source/model pair for the current conversation and keep that model's standing instructions,
context override, reply limit, compaction policy, architecture, quantization, and capability
metadata together. The composer opens this page instead of trying to compress a multi-backend
catalog into a menu. An agent's model field opens the same cards in assignment mode, while
agent-routing profiles remain a separate global policy on the same page. Saved conversations fail
closed if their exact source/model disappears; Antimatter will not silently send their transcript
through another provider. Existing BYOK keys can be rotated without changing the source identity
or orphaning model and agent bindings.

Beholdd's advertised execution limit also bounds model planning, independently of a model's
published or manually configured context window. A HAG source advertising 2048 evaluated tokens
defaults to a 512-token reply reservation. Requests whose estimated prompt, tools and reply exceed
that capacity are refused before starting the source; Beholdd still checks the exact token count.
Refresh an existing source to learn its current limit. See [execution-limit handling](docs/beholdd-execution-limits.md)
for the bounded HAG integration and its remaining editor-context limitation.

The **Discover** tab searches Hugging Face — by name, task and popularity, GGUF by default — and
shows each repository's architecture, size and context window before anything is downloaded,
because the architecture is what decides whether an engine here can run it. Pick a quantization
and it downloads in the background; the Downloads tab shows its progress while you do something else.

Downloads land in the Hugging Face cache (`~/.cache/huggingface/hub`, or wherever `HF_HOME` and
`HF_HUB_CACHE` point), laid out exactly as `hf` lays it out, so a model either tool fetched is one the
other can use. Bytes go to a `.incomplete` file first. A pause, a dropped connection or quitting
Antimatter keeps it, and the next attempt asks for the rest with a Range request. Nothing becomes a
model file until the whole of it hashes to the SHA-256 Hugging Face published for it.

A finished download is registered with every engine that can run it:

- **An external beholdd v1** (the GPU server) loads any GGUF by its absolute path, so the model is added
  to that source's model list and can be picked in chat at once — no configuration, no restart.
- **The bundled beholdd** reads its models at startup and serves dense `qwen3` and mixture-of-experts
  `qwen3moe` GGUF checkpoints. A download of either architecture is added to a generated configuration
  — your own beholdd config plus the download,
  written to Antimatter's settings directory rather than into your file — and the server restarts as
  soon as nothing is mid-request on it. Anything else is marked as not runnable there, with the reason.

The Hugging Face token lives in **Settings → Hugging Face**, encrypted with the OS keyring like source
API keys; **Import** copies the one `hf auth login` left on the machine. Public models need no token.
Gated ones need it, and their terms accepted on the model card by the same account.

## A note on inference engines

Antimatter bundles and automatically starts a beholdd build under `vendor/`; Settings can inspect,
restart, or stop it. **That native Beholdd v2 build executes on the CPU only** — its own
`share/serving.md` says so, and there is no production GPU path in it. Packaged Linux installs also
expose the default model through a deliberately separate source labeled
**llama.cpp compatibility (Vulkan)**. That bridge is lazy: it neither starts nor loads the
checkpoint until the first chat prompt, and native Beholdd v2 remains the CPU fallback.
The [native Beholdd transition](docs/native-beholdd-transition.md) tracks the Linux-first
replacement gates. New native servers explicitly report runtime capabilities and safely unload
idle models; older native builds remain readable without claiming an unsupported unload action.
Measured on an AMD Ryzen AI MAX+ 395 against the same 30B checkpoint:

| engine | first token | throughput | GPU |
|---|---|---|---|
| bundled beholdd (CPU) | 18.3s | 0.85 tok/s | 0% |
| beholdd with Vulkan offload | 0.3s | 49.8 tok/s | 75–85% |

A full tool-using turn — the model reading the request, calling `write_file`, and answering —
takes 20 seconds on the second and had not finished after six minutes on the first.

The compatibility bridge relies on the host's Vulkan loader (`libvulkan.so.1`), a working GPU-vendor
or Mesa ICD/driver, and OpenSSL 3 (`libssl.so.3` and `libcrypto.so.3`). Drivers, kernel modules,
firmware, and ICD configuration are not bundled. Router fit leaves layer placement adaptive, so a
16/24 GB card can partially offload with CPU spill rather than failing outright; speed varies with
the hardware and memory layout. The release gate does not claim a full 30B generation test on every
Vulkan device. You can still add another GPU-backed server as its
own source in Settings. Antimatter dispatches each source through its declared wire protocol:
OpenAI-compatible Chat Completions, OpenAI Responses, or Anthropic Messages. The model profile
picks up the context window that server reports, and the orchestrator's `provider` pin in
`WORKFLOW.md` should name that source too.

The built-in **Two boxes** orchestration profile now targets the pinned Q8_0 Nemotron 3 Super
checkpoint that Antimatter previously downloaded and registered. Its 119.65 GiB weights require a
streaming or multi-host source on the current hardware; the existing 80.14 GiB Q4_K_M copy remains
a manually selected single-pool alternative. Native Beholdd does not yet implement
`nemotron_h_moe`; the exact
revisions, hashes, licensing boundary, and safe profile migration are recorded in
[the Nemotron provenance note](docs/model-provenance/nemotron-super.md).

That profile's `audio` and `image` roles now name Qwen3-Omni-30B-A3B-Thinking, served locally
beside its projector, instead of the text-only coder they used to share with the `code` role —
an agent tagged for pictures was bound to a model that cannot look at one. Omni is not the
better coder and did not take the `code` role. It needed no new architecture (the conversion is
`qwen3vlmoe`, which the installed backend already carries) but it did need Beholdd to pass
`--mmproj`: without that, the same weights load text-only and report `modalities.vision: false`.
Revisions, hashes, the served-window caveat and what this model is *not* are recorded in
[the Qwen3-Omni provenance note](docs/model-provenance/qwen3-omni.md).

## Development

```bash
npm run build     # typecheck, bundle, package
npm run package
npm run release:linux  # verified Linux x86_64 release assets under releases/dist
npm run release:publish # publish the exact assembled asset allowlist after tagging
```

The optional Linux native-composer smoke test requires `Xvfb`, `xdotool`, and a cached stock
English dictionary: `node scripts/smoke-composer-spelling.mjs --dictionary /path/to/en-US-10-1.bdic`.
It starts its own private virtual display and temporary profile, blocks network access, and checks
real spelling corrections, draft preservation, undo/redo, submission, and steering. It does not
open your desktop application or read your conversations or personal dictionary.

`npm run test:hag-ui` checks two real composer submissions through the production App,
Electron preload and conversation store using captured HAG reply text. It runs headlessly
with hardware acceleration disabled, renderer network requests blocked and a private temporary profile.
It verifies reply rendering, IPC chunk/completion handling, persisted raw history and the
second outgoing request. It does not start inference; the default mode supplies IPC
events directly, while the optional provider mode below also exercises SSE parsing.
The printed temporary directory contains the report and source hashes.
Add `-- --reload-between-turns` to reload the renderer after the first completed
reply and verify disk hydration, restored completion metadata and exact message
IDs/content in the second submission. This keeps the fixture host running; it
does not test a full application restart.
Alternatively, add `-- --restart-between-turns` to exit the fixture application
after the first completed disk checkpoint and launch a new Electron process with
the same private profile. It checks restored history and completion metadata,
then verifies the second submission. The two modes are mutually exclusive. This
tests a complete fixture process restart; production main-process services and
graceful shutdown hooks remain outside the synthetic host.
Add `-- --provider-sse` to route composer requests through production request
preparation, the tool loop, OpenAI-compatible provider and transcript persistence.
This mode replaces fetch in the isolated fixture host with controlled, fragmented
SSE replies and checks the exact HAG request body and 128-token output budget.
It combines with either lifecycle flag, for example:
`npm run test:hag-ui -- --provider-sse --restart-between-turns`.
It still uses no inference server and does not boot the production main entry point.
Combine `--provider-sse` with `--interrupt-first=cancel` or `--interrupt-first=error`
to stop the first partial reply through the real composer button or a provider SSE
error, then complete a second turn. Add `--restart-between-turns` to verify recovery
from both saved conversation and host transcript. These cases check the partial
text, stop/error notice, completion state and exact follow-up history. The fixture
adapter mirrors main's cancellation/error boundary; it does not boot `streamChat`.

For the separate live client, use
`npm run test:hag-ui -- --live-base-url=http://127.0.0.1:PORT/v1 --prepare-live`.
This builds an isolated client and writes `prepared-live.json` with the launch
command, source/dependency-input hashes and bundle hashes, without contacting the
endpoint. An external qualification supervisor must verify these inputs and
provide server containment, prompt admission, CPU/native parity, healthy resets,
crash monitoring and process retirement. The client does not start a server or
establish an SSH tunnel. Its `antimatter-ui-history-c2048` evidence is separate
from the historical nonstreaming generated-history profile.

Omitting `--prepare-live` builds and runs against the explicitly selected loopback
endpoint. It sends at most two requests through the real UI/provider pipeline,
with C2048/M128, `stream:true` and omitted temperature. Each request, including
its body, has a 240-second deadline; the desktop process has one 355-second
deadline across both turns. Retries, redirects and other routes are rejected.
The first actual reply must match the retained oracle before turn two can start;
its raw text becomes second-turn history. Both JSON and SSE responses are
recorded with usage, finish reason, raw transport, callback counts and durable
renderer checkpoints. The renderer remains offline with GPU acceleration
disabled. Live mode cannot combine with replay or lifecycle flags. A passing
client report alone does **not** qualify the external backend or identify it as
HAG; it explicitly reports `backendQualified:false`.

The separate opt-in Stop/reuse profile is prepared with
`npm run test:hag-ui -- --live-base-url=http://127.0.0.1:PORT/v1 --live-stop-reuse --prepare-live`.
Its `antimatter-ui-stop-reuse-c2048` fixture first asks for a count with M64,
waits for actual numeric answer text in the renderer, and clicks **Stop generating**.
The real provider must observe the request's abort signal and close its unfinished
SSE body before the fixture accepts cancellation. It records the partial transcript,
Stop notice, transport bytes and ordered timestamps. Natural completion, timeout,
a terminal SSE frame, and an unaccepted or repeated Stop do not qualify.

The fixture then clicks **New chat** and verifies an empty, different conversation
before sending a fresh `ready` prompt with M16 to the same endpoint. The fresh
request has no cancelled history, must not resume the old transcript, and must
match the retained ready reply and usage. Both requests retain C2048, omitted
temperature, the 240-second request bound, and one 355-second process bound.
There is no successful first-response oracle and no claim about resuming a
cancelled conversation. The external supervisor must independently prove backend
cancellation, reset and warm reuse; the client report still has
`backendQualified:false`. Existing history and replay modes are unchanged.

The production catalog regression is available with
`npm run test:hag-production -- --full-catalog --output /absolute/fresh/directory`.
It uses the actual composer, preload and tool assembly with 39 current tools,
accepts a synthetic C16384 request and refuses C8192 before HTTP. The fixture
captures exact transmitted bytes, keeps saved settings unchanged and executes no
tools or models. Run it inside external resource/descendant limits; Electron has
a 90-second deadline. See [full-catalog evidence](docs/beholdd-execution-limits.md#full-production-catalog-and-exact-wire-inspection--october-18).

## Version

Current release: **v13** (compatibility package 13.0.0).

Antimatter follows Execute's rolling release scheme: **v2 → v3 → v4**, with no public minor or
patch releases. `VERSION` is authoritative. Every change committed to the default branch earns
the next number; `npm run release:version` calls the mechanical `scripts/bump-version.sh` and
synchronizes release metadata. Commit the bump with the change, never by itself.

The public rolling line started at **v2**, following the shipped
`1.0.0` release. The old development counter (`v91`) remains in Git history; it is not the next
public release number. The app and What's New display the authoritative `VERSION` value.

Electron, the existing build server, and installed updaters retain the compatibility identifier
`N.0.0` in packages, filenames, manifests, and receipts. Git tags `v<N>` and `v<N>.0.0` identify the
same release commit; the latter is a compatibility alias, not a separate release. The release
manifest records both `releaseVersion` and its compatibility `version`. This keeps the upgrade path
from existing installs intact. Component and plugin API compatibility versions remain separate.
