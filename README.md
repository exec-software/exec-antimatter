# Antimatter

[![M8ven Score](https://m8ven.ai/badge/mcp/exec-software-exec-antimatter-2f92pm?v=34607048016f027b74a6df9ca9027808)](https://m8ven.ai/mcp/exec-software-exec-antimatter-2f92pm?s=readme)

Antimatter is a desktop workspace for coding with local and hosted AI models.
Open a project, ask a model to make a change, and review the edits, commands,
and test results alongside the conversation. You can assign a separate model
to review the change while keeping your original chat on the same provider.

[Download for Linux](https://github.com/exec-software/exec-antimatter/releases) ·
[Build from source](#build-from-source) · [Model setup](docs/byok-and-model-library.md) ·
[Android companion](android/README.md) ·
[Support Execute Software on Ko-fi](https://ko-fi.com/execsoftware)

![Antimatter showing a Rust health endpoint change, the files edited, and the test results](docs/screenshots/desktop-workspace.png)

## Install on Linux

The desktop installer targets x86_64 Linux with glibc 2.34 or newer, including
Ubuntu 22.04+ and Debian 12+. Download the complete set of assets for one
[GitHub release](https://github.com/exec-software/exec-antimatter/releases)
into a local directory. Read its release notes, then run the following commands
in that directory as your normal desktop user.

```sh
sha256sum --check SHA256SUMS
```

Continue only if every file passes verification.

```sh
chmod 755 ./install.sh
./install.sh --skip-model
```

The `--skip-model` option lets you connect a provider or use a model you
already have. Omit it if you want the installer to download the default
Qwen3-Coder 30B A3B Instruct Q8_0 checkpoint. Allow about 30.25 GiB for
the weights alone.

Use the instructions bundled with your download. The source tree can include
features newer than the published binaries. The [release guide](releases/README.md)
covers system tools, installation paths, and removal. For updates, download a
new release or select a trusted local or mounted feed in **Settings → Updates**.

## Start your first project

1. Open a project folder and start a chat. Choose **Ask first** to review
   each proposed edit and command.
2. Configure a connection in **Settings**. Choose a local engine, OpenAI,
   Anthropic, OpenCode Zen, or an OpenAI-compatible endpoint.
3. Open **Models**, select a profile in the library, and choose
   **Use in this chat**. Each profile keeps the connection, model, instructions,
   and limits together.
4. Try a focused request such as “Find where this project registers HTTP
   routes and show me the test for one endpoint.” Inspect the file references
   before asking for a change.

Review generated changes and commands before accepting them. Full access
does not isolate a project from the host operating system. A hosted provider
receives the context sent with a request. See the [provider and credential
guide](docs/byok-and-model-library.md) and [setup walkthrough](docs/personalization-and-setup.md).

![Model Library showing a code review profile with its prompt, context window, and reply limits](docs/screenshots/model-library.png)

### Choose a local engine

| Engine | When to use it |
| --- | --- |
| [Beholdd](docs/beholdd-execution-limits.md) | Run supported models on the CPU with explicit memory and request limits. |
| [llama.cpp compatibility](releases/README.md#vulkan-compatibility-bridge) | Offload work to a GPU with a working system Vulkan driver. |
| [HAG preview](releases/README.md#experimental-hag-opt-in) | Try the text-only Qwen3 0.6B profile on supported AMD GFX1151 hardware. |

Model downloads and local inference are optional. See [runtime profiles](docs/model-runtime-profiles.md)
for model-specific settings and [recipes](docs/recipes.md) for deployments
that span multiple machines.

## Work with a project

- **Edit and debug.** Use the terminal, previews, and code review alongside
  the editor. [Native language tools](docs/native-language-tools.md) integrate
  Rust and C/C++ language servers. See also [Ny support](docs/ny-language-support.md).
- **Delegate work.** Assign [agent workloads](docs/model-workloads-and-orchestration.md),
  monitor progress, and steer or stop a task. [Connected chats](docs/chat-coordination.md)
  and [local extensions](docs/local-extensions.md) support shared workflows.
- **Explore results.** Ask the agent for [interactive reports](docs/inline-transcript-reports.md)
  with tables, charts, and metrics in the transcript.
- **Reuse instructions.** Build a prompt with fillable fields in
  [Prompt Studio](docs/prompt-studio.md), save it, and open it in a new chat.
  [Model tests and imports](docs/model-tests-and-chat-imports.md) cover
  repeatable prompts and transcript review.
- **Connect tools.** Configure [Comms and Email](docs/connections.md),
  inspect [cluster and security dashboards](docs/cluster-security.md), or add
  native features with the [C and Matrix SDK](sdk/features/README.md).

### Goetic work tracking

If your team uses Goetic, open the Goetic panel’s **Settings** tab and enter
the instance URL and an agent credential. You can also configure `GOETIC_URL`
and `GOETIC_TOKEN` outside the repository. Use HTTPS for non-loopback hosts.

The panel and [Goetic tools](mcp/tools/goetic.ts) share one agent identity.
Its grants determine which boards and actions are available, and its changes
appear under that identity in card history. Goetic administrators manage
credentials and permissions. A card update records the agent’s report.
Verify the underlying work before a release or deployment.

### Android and terminal clients

The [Android preview](android/README.md) pairs with a running desktop over
a reachable LAN or VPN. Scan the host’s pairing code to continue a conversation,
review tool activity, or respond to an approval request. Files, tools, and
provider credentials stay on the [desktop host](docs/remote-workspaces.md).
[Atoma Host](docs/atoma-host.md) can keep a configured Linux workspace available
without opening a desktop window.

For terminal use, [Particle](particle/README.md) offers an interactive chat
and a single-question command for a configured chat-completions server.
It can [resume shared chats](particle/README.md#shared-chats) through the desktop.
See [Particle’s Djinn guide](particle/docs/djinn.md) to build, test or package the terminal client.

## Build from source

Use npm and a Node.js version accepted by [`package.json`](package.json)
(`^22.20.0 || ^24.12.0 || >=25.0.0`). From the repository root, install
the locked dependencies and run the checks.

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
```

To launch the Electron desktop, prepare the runtime and native terminal
module after installing or updating dependencies.

```sh
npm run setup:desktop
npm run dev
```

The repository includes the Displacer tokens needed for renderer development.
Packaging local inference engines requires additional source inputs and
verification. See [development and validation](docs/development.md),
[release assembly](releases/README.md#maintainer-assembly-contract), and
[publication checks](docs/publication.md).

For Android, install JDK 17+, Android SDK Platform 36.1, and Build Tools
36.1.0, then follow the [Android setup guide](android/README.md) and run
`npm run android:verify`.

<!-- The release scripts maintain this package marker. Published binaries are listed on GitHub Releases.
Current release: **v66** (compatibility package 66.0.0).
-->

## Contributing and license

[Contributing](CONTRIBUTING.md) · [Contributors](CONTRIBUTORS.md) ·
[Security](SECURITY.md) · [Release notes](releases/RELEASE_NOTES.md)

Antimatter is available under the [MIT License](LICENSE). Bundled software
and model weights retain their own [licenses and notices](releases/THIRD_PARTY_NOTICES.md).

[Enterprise licensing and support](mailto:admin@executesoftware.com)
