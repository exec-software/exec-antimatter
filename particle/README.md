# Antimatter: Particle

Particle brings [Antimatter](https://github.com/exec-software/exec-antimatter)
to the terminal. Chat with a configured model, check the connection or send
a single answer through a pipeline.

Antimatter is a desktop application: a window, a model library, agents,
transcripts, a whiteboard. Particle is the part of it that fits in a terminal
and starts in a tenth of a second.

```
particle                     talk to the model, on a surface
particle ask <question>      one answer, as plain text
particle models              what the server is holding
particle chats               list shared Antimatter chats
particle resume [id]         open a shared chat
particle doctor              check the settings and the server
particle settings            write a starting settings file
```

Written in Matrix. No native code of its own.

## What it looks like

```
  ANTIMATTER · PARTICLE                  laguna-xs-2.1-q8_0 · 127.0.0.1:6767
  ──────────────────────────────────────────────────────────────────────────

  ▌ you
    Name three kinds of particle, one line each.

  ◆ laguna-xs-2.1-q8_0
    Proton
    Neutron
    Electron

  ╭────────────────────────────────────────────────────────────────────────╮
  │ › ⠹  thinking · 2s  · Ctrl-C to stop waiting                           │
  ╰────────────────────────────────────────────────────────────────────────╯
  Enter send · /help commands · PgUp PgDn scroll · Ctrl-C quit      2 turns
```

The animation is not decoration. A local model can think for ten seconds before
its first token, and a terminal that prints nothing for ten seconds is
indistinguishable from a terminal that has hung. The spinner says the program is
alive, the count says how long it has been thinking, and the mark changes when
the answer starts arriving. Each is a fact a person can act on.

## Build or package Particle

[Package Particle with Djinn](docs/djinn.md) to create a local source archive,
or use its build and test actions with your NIL checkouts. To run the
existing build script directly, follow the steps below.

Particle needs a built NIL Framework checkout or its installed SDK, plus
nil-shell. Initialize the framework's pinned source units before building it.
Add nil-web to regenerate the manual. The script finds sibling checkouts
under the current and previous repository names. Set the following paths for
a specific SDK or a different workspace layout. Run it from `particle/`.

```sh
NIL_FRAMEWORK=../../exec-nilf \
NIL_SHELL=../../exec-nilf-shell \
NIL_WEB=../../exec-nilf-web \
  ./scripts/build.sh
```

Then write a settings file and check it:

```sh
./build/particle settings     # writes ~/.antimatter/particle.nildata, with comments
./build/particle models       # what your server is holding
./build/particle doctor       # and whether Particle can use it
```

`doctor` prints facts it checked, in order, and stops at the first one that is
not true. It does not print the settings back at you, because reading settings
is not checking anything.

## What it talks to

A server speaking the chat-completions shape, named in the settings. Every local
model server in this house already does: beholdd, llama-server, LM Studio, vLLM.
There is no provider abstraction and no list of supported services. An
abstraction over two providers is a guess about the third, and the cost of being
wrong is paid at the moment someone is trying to get an answer out of a model.

Particle sends requests to the model endpoint in its settings. Antimatter
shares chat history with Particle over a local connection.

## Shared chats

Keep Antimatter desktop running under the same user account and profile as
Particle. Run `particle chats` to find a chat ID, then `particle resume <id>`
to open it. Inside Particle, use `/chats` to list chats and `/open <id>` to
switch. Without an ID, `particle resume` and `/open` pick the most recently
updated chat if its reply was interrupted. Otherwise, they pick the active
desktop chat or fall back to the most recently updated chat.

Particle sends the chat's visible text to the model configured in its settings.
Antimatter retains the original tools, attachments, and workspace binding.
Saved turns are available in Antimatter desktop and to paired phones with
access to the chat's workspace.

Press Ctrl+C during a reply to stop and keep the text that arrived. Use
`/resume` to continue. When Particle is idle and its reply is saved, Ctrl+C
closes it. Use `/sync` to retry a failed save or `/save <path>` to export a
local copy if another client changed the chat before your reply could be saved.

## Two shapes, chosen for you

`particle` opens the surface. `particle ask` writes one answer to standard
output as plain text.

That is not a flag, because it is not a preference. A full-screen interface
drawn into a pipe is an unusable file, and a program that asks which you meant
has asked a question it can see the answer to. `ask` always writes plain text,
so it composes; the surface refuses to open when nothing is watching, and says
`ask` is what you wanted.

```sh
particle ask "what changed in this diff" < diff.txt
```

## Where things are

| Page | What is in it |
| --- | --- |
| `src/particle/types.matrix` | every record, on one page |
| `src/particle/settings.matrix` | the NILData settings file, and what happens when it is absent |
| `src/particle/provider.matrix` | the chat-completions wire, whole and streamed |
| `src/particle/commands.matrix` | the slash commands |
| `src/particle/chat.matrix` | the surface: layout, the frame loop, keys |
| `src/particle/main.matrix` | the subcommands |
| `tools/make-docs.matrix` | renders `docs/manual.nilhtml` to `docs/manual.html` |

Settings are NILData, the manual is `.nilhtml` rendered by nil-web's template
engine, and a saved conversation is Markdown. Each is the house rule for its
job, and each rule earns its place here: loading NILData never evaluates
anything, a generated manual cannot disagree with the program's own list of
commands, and a saved conversation is something a person reads.

## What it is built on

| | |
| --- | --- |
| [exec-nilf](https://github.com/exec-software/exec-nilf) | the Matrix language, and `nil.std.io.terminal` |
| [exec-nilf-shell](https://github.com/exec-software/exec-nilf-shell) | nil-shell: frames, keys, drawing, motion |
| [exec-nilf-web](https://github.com/exec-software/exec-nilf-web) | nil-web's template engine, for the manual only |

The HTTP client Particle talks over is `nil.std.net.http_client`, in the
standard library. It was written for Particle and put there rather than here,
because an HTTP client is not a thing about Particle.

## State

Early, and honest about which parts.

| | |
| --- | --- |
| The surface, streaming, commands, settings | working, and checked on a pseudo-terminal |
| `ask`, `models`, `doctor`, `settings` | working |
| Tools, agents, files, images | **absent.** Antimatter has them; Particle does not reach them yet |
| Shared chats | Reopen a desktop chat or an interrupted reply. `/save` exports the transcript as Markdown. |
| Windows | **refused**, because `nil.std.io.terminal` has no Windows implementation |

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Manual](docs/manual.html)
