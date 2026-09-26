# Antimatter 1.0.0

Antimatter v1 brings the multi-provider coding workspace together: a flat desktop interface,
chronological chat and tool activity, an integrated terminal, and a persistent Preview side panel.
This release targets **Linux x86_64**. Android companion development is included in the source
tree, but a signed public mobile release is a separate distribution and validation milestone.

## What changed since alpha 2

### Conversations and control

- **Live permissions.** Change access without starting a new conversation. Pending and future
  tool calls, including child-agent calls, use the current mode. Ask → Full releases only calls
  the policy now permits; sudo, screenshots, and other always-confirm operations still ask.
  Downgrades are checked before execution. Changes do not undo or stop an action already running.
- **Integrated terminal.** Approved built-in `run_command` calls in interactive chats and their
  child agents run once in dedicated sessions in the existing inline/floating terminal. A session
  picker keeps manual workspace shells and command output together. Sudo input is entered there,
  not in chat. Any user input withholds that command's entire output from model context and Carbon;
  only its exit status and a private-interaction notice return. Hiding the panel does not stop work.
- **Preview as a workspace panel.** Web and Images views sit beside the conversation and can dock
  or float. Agents can show a workspace image or a live HTTP(S)/localhost application there; users
  can navigate, reload, retry failures, and browse the conversation's images. Preview pages cannot
  access Antimatter's desktop bridge. Downloads, permission requests, and unsolicited popups stay
  blocked. Locally served Electron renderer pages are supported, not arbitrary native windows.
- **Clearer child-agent activity.** Text and tool calls remain in chronological order, histories
  can be reopened, and active child tasks accept guidance or cancellation. Children inherit the
  calling chat's model unless explicitly pinned and cannot exceed its current permissions.
- **Suggested follow-ups.** After a successful response, an empty composer can offer an editable
  next message. Click it or press Tab to fill the draft; nothing is sent automatically and no extra
  inference request is made.

### Models, workspace tools, and settings

- **Bring your own provider.** Native OpenAI Responses, Anthropic Messages, OpenCode Zen Responses,
  local engines, and OpenAI-compatible Chat Completions endpoints share a source-scoped Model
  Library. Model cards collect prompts, runtime limits, and routing configuration; model availability
  and capabilities still depend on the selected source.
- **Memory and project instructions.** The About you profile, project instructions, and editable
  personal/project notes carry useful context across conversations. Memory tools follow the live
  conversation permissions.
- **Local skills and plugins.** Discover project and personal skills, inspect complete instructions
  and linked text resources, and insert a skill into a draft. Local plugins import disabled and
  require review before skills or declared stdio MCP servers are enabled. This is not a marketplace
  or automatic dependency installer. Plugin processes run as the user's OS account and must be trusted.
- **Scheduled work.** The persistent task queue exposes workspace, agent, model, access, timing,
  and outcomes. Antimatter must remain running, including in the tray; schedules do not wake a
  powered-off or suspended host.
- **Pull requests.** Browse and inspect the selected workspace's GitHub.com pull requests through
  an authenticated GitHub CLI. Review opens an unsent read-only chat draft. Browsing does not check
  out branches, comment, merge, or otherwise change a pull request.
- **Grouped settings.** General, Models & providers, Voice, Remote devices, and Updates & about
  replace the long mixed settings page. Advanced infrastructure controls expand on demand, and
  unsaved forms survive category changes.

### Voice and desktop companion

- Choose an opt-in **Atom, Robot, or Cat avatar**. It shows work and approval state and has compact
  voice controls; visibility, choice, and position are saved.
- Explicit microphone sessions use the main conversation and its coding model. Speech starts a
  turn when idle or queues ordered guidance while the agent works; spoken words never approve tools.
- This first voice mode is **utterance-based and half-duplex**, not realtime speech-to-speech or
  automatic spoken barge-in. A compatible transcription/audio-input source and an optional speech
  output source must be configured separately. The Linux installer does not download Omni or Kokoro
  weights. Audio clips stay in bounded memory, while recognized text follows normal chat history.
- Voice can continue with the main window hidden only while the avatar remains visible. Automatic
  updates wait for voice to stop. See the source documentation in `docs/live-voice.md` for setup,
  latency, privacy, and recovery details.

### Android companion progress

The phone uses a paired desktop's real projects, models, and conversations rather than a temporary
workspace. QR pairing uses a short-lived offer and pinned HTTPS on an explicitly enabled LAN/VPN
interface. Host-authorized operations include chat creation, rename, pin, confirmed deletion,
streaming turns, approvals, guidance, and stop. Reconnection uses cursor-based event replay, and
unsent drafts are encrypted with Android Keystore and scoped to the host and conversation.

Android does not run inference or receive provider keys. Mobile attachment/host-preview transfer,
terminal access, desktop agent/extension management, background completion notifications, public
Internet relay, and wake-on-demand are not included. Only public HTTPS pages can load directly on
the phone; desktop localhost is not the phone's localhost. Debug APKs are sideload test artifacts,
not production installers. Physical-device/network validation and a protected signing/upgrade path
remain required for mobile distribution; see `android/README.md` in the source tree.

## Linux installation and inference backends

- Ubuntu 22.04+, Debian 12+, or a compatible x86_64 Linux desktop with glibc 2.34+.
- The user-local installer requires Bash, Python 3, GNU tar/coreutils, and `curl` or `wget`.
  It does not request root or install system GPU drivers. The unpacked archive does not need
  AppImage/FUSE support; an AppImage is an alternative.
- **Native Beholdd CPU** and the **llama.cpp compatibility (Vulkan)** runtime are separate bundled
  execution paths. The Vulkan bridge is not native Beholdd acceleration and is loaded only when
  selected. It uses adaptive GPU offload with CPU spill when a model does not fit in VRAM.
- Vulkan requires the host's `libvulkan.so.1`, a usable vendor or Mesa Vulkan ICD/driver, and
  OpenSSL 3 (`libssl.so.3` and `libcrypto.so.3`). GPU drivers, firmware, kernel modules, and ICD
  setup are not bundled. This package does not claim a CUDA or ROCm runtime.
- Unless `--skip-model` is supplied, the installer downloads the pinned **Qwen3-Coder 30B A3B
  Instruct Q8_0** checkpoint, exactly 32,483,934,528 bytes (about 30.25 GiB). Downloads resume and
  require the expected size and SHA-256 before activation. Existing model/server configurations
  are preserved. Nemotron and voice-model experiments are not the installer's default model.
- The default coder is text-only. Image analysis requires a separately configured source that
  advertises vision. Native Beholdd vision and Nemotron architecture parity are not claimed by this
  desktop release. Compatibility depends on the selected model and runtime, not a model-card label.

The installer, model manifest, runtime provenance, `backend-inventory.json`, and exact asset
checksums accompany the build. The backend inventory identifies the packaged runtimes and their
host-driver requirements; a build-host device probe is not a compatibility claim for every GPU.
Checksums detect corrupt or incomplete files; they are not a signed release attestation. Use the
managed project release share or the project's authenticated GitHub release, not an untrusted copy.
See the accompanying `README.md` for install commands, supported host libraries, and troubleshooting.

## Updates and data

Installed builds check the configured managed release share, verify and stage new payloads, then
install alongside the running version. With automatic updates enabled, Antimatter restarts only
when chats, agents, commands, voice, orchestration, edits, and unsaved buffers are clear. The live
composer draft is saved before restart. Settings shows blockers, offers **Restart now**, and lets
you disable automatic installation/restart. A source checkout is notified of a release but is not
replaced by the updater.

Closing the main window leaves work and the server running in the tray; explicitly **Quit** before
uninstalling. The uninstaller removes verified installer-owned application files and preserves
models, configuration, conversations, workspaces, and user projects.

## Scope and known limitations

- Doctor/conversation-repair mode is a design proposal, not a shipped feature. It does not yet edit
  or repair retained tool history.
- Preview's 3D, audio, and dedicated code viewers are extension points, not implemented viewers.
- Arbitrary recursive agent trees, an editable desktop project catalog, plugin marketplaces/hooks,
  GitHub Enterprise/write-side pull request management, and OS-level scheduling are not included.
- Interactive terminals apply to bundled chat command tools. Unattended scheduled/orchestrator work
  and third-party command tools retain their own noninteractive execution paths; long-lived servers
  continue to use `launch_program`.
- Voice latency and GPU memory contention depend on the configured audio/coding models. Automated
  tests and synthetic smoke checks do not establish compatibility with every microphone, GPU,
  window manager, phone, or network. Target-device and clean-machine checks remain release gates;
  this changelog does not declare those checks complete.
