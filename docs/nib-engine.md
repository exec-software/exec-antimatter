# Nib Engine

A panel for building, running and diagnosing the engine targets a workspace declares. Open it from
**Tools → Nib Engine**.

This is Antimatter's equivalent of what UnrealVS is to Visual Studio, and it is shaped the same
way on purpose: the engine ships the knowledge, the editor ships the surface. Antimatter does not
know that Nibz is a survival game, which script builds Heroos, or where the engine binary lands.
It reads `nib.workspace.nildata` and renders what it finds. Adding an eighth game is an edit in the
engine repository and no change here at all.

## Finding the manifest

The panel looks in the open folder and then climbs to its ancestors, because a lot of this work
starts from inside a project rather than at its root — you open `exec-nibz/heroos` because that is
where the game is, and the pipeline that builds it is declared two directories up.

- **The nearest manifest wins**, even if it is malformed. Quietly preferring a grandparent's
  working manifest over the broken one beside you hides the thing you need to fix.
- **The climb stops at the filesystem root and at the home directory.** A manifest sitting directly
  in either is a mistake rather than a project.
- **At most sixteen levels**, so a mistyped path does not end up reading something from far away.
- **Where it came from is shown.** Inheriting a build pipeline from a directory you did not open is
  the normal case in a monorepo, and it is fine as long as it is said out loud — every path in the
  panel is relative to the manifest's directory, not to where you are. `nib_workspace_status`
  carries the same thing as `openedAt` and `foundAbove`.
- **The target containing the open folder is preselected.** Opening `exec-nibz/heroos` selects
  Heroos rather than whichever target the manifest lists first; the deepest match wins, so a target
  nested inside another is preferred over its parent.

## What it gives you

- **A target picker** — UnrealVS calls this the startup project.
- **Per-stage freshness**: which of engine, Matrix and native extension is up to date, out of
  date or never built, **and the file that made it stale**. This is the part that earns the panel:
  a 40-minute engine build you did not need is the whole cost of guessing.
- **Prerequisite awareness**: a stage whose own artifact is current but whose engine build is
  stale is flagged, because building it alone compiles against stale output.
- **The version gate**, run on request. The build scripts enforce it anyway; finding out here is
  cheaper than finding out from a failed build.
- **Launches** — editor, client, server, smoke test, profile — each with its own argument field.
- **Build output with diagnostics parsed out of it**, clickable through to the file and line.
- **Declared knobs** such as `JOBS`, as a field rather than something to remember.

## Who may start a build

You. Not Atoma.

Atoma can read everything on this surface — which stage is stale and why, what a build printed,
which file a compiler complained about — and it can start nothing. The engine build is tens of
minutes of every core on the machine; a smoke test starts real engine processes that open windows
and bind ports. Those begin with a click.

This is enforced rather than asked for: `engineToolHandler` is constructed with a pipeline it can
query and no path to start anything on it, and `test/nib-engine-tools.test.ts` fails if a tool
named like a start is ever added. Every status answer also carries a `policy` field saying so, so
an agent learns it before it wastes a turn trying.

One build runs at a time. These compete for every core and several of them write the same output
trees, so two at once is slower than one and sometimes corrupt.

## The manifest

`nib.workspace.nildata`, at the project root, in NILData — the NIL framework's own format, so it
sits beside the seven `nil.project.nildata` files rather than being a foreign object among them.
Antimatter reads it with `src/api/nildata.ts`, a strict parse-only reader for that format.

```nildata
nildata 1
object
  schema is "nib.workspace.v1"
  name is "Nib"

  shared is an array
    item is an object
      id is "engine"
      label is "Nib engine"
      command is an array
        item is "devel/build-engine.sh"
      end array
      produces is an array
        item is "engine/bin/nib.linuxbsd.editor.x86_64"
      end array
      watches is an array
        item is "engine/core"
        item is "engine/scene"
      end array
      estimate is "20-45 min from clean"
      options is an array
        item is an object
          name is "JOBS"
          minimum is 1
          maximum is 16
          value is 6
        end object
      end array
    end object
  end array

  targets is an array
    item is an object
      id is "heroos"
      name is "Heroos"
      directory is "heroos"
      versionFile is "VERSION"
      nilProject is "nil.project.nildata"
      stages is an array
        item is an object
          id is "matrix"
          command is an array
            item is "devel/build-heroos.sh"
          end array
          produces is an array
            item is "heroos/bin/heroos.nil"
          end array
          watches is an array
            item is "heroos/matrix"
            item is "engine-matrix/matrix"
          end array
          requires is an array
            item is "engine"
          end array
        end object
      end array
      launches is an array
        item is an object
          id is "play"
          label is "Play"
          kind is "client"
          command is an array
            item is "devel/run-heroos.sh"
          end array
          acceptsArguments is true
        end object
      end array
    end object
  end array
end object
```

### Rules the reader enforces

- **Commands are argument arrays, never shell strings.** No globbing, no pipes, no `&&`. The
  local-plugin format already makes this choice and for the same reason: a declared string gets
  concatenated with a path one day, and the path has a space or a semicolon in it. `/bin/sh` as a
  program is refused outright, because the first element must be a workspace-relative path.
- **Every path is relative to the root and must stay inside it.** Checked twice: as a string, so
  `..` and absolute forms never get joined to anything, and again against the real filesystem,
  because a repository can contain `heroos/bin -> /usr/lib` and that passes every string check.
- **A manifest that is a symbolic link is not read.**
- **`requires` must name a stage that exists, and may not form a cycle.** A target stage may
  require a shared one; that is how every game depends on the engine build. Both are checked at
  load time, so the panel never offers a build whose prerequisite can never go green.
- **Options are bounded integers**, because they become environment values. A value outside its
  declared range is refused rather than clamped: silently building with `JOBS=16` when you asked
  for 64 is a confusing machine.
- **Diagnostic patterns must compile**, and may not reference a capture group the pattern has not
  got. A broken pattern would otherwise show up as the panel going quiet rather than as an error.

The commands themselves are **trusted**. This manifest declares build scripts you are about to
run, so its authority is the repository's authority — the same standing a `Makefile` has. It is
not a sandbox. The panel never runs anything unasked, which is the actual protection.

### Staleness

A stage is judged by comparing the **newest** file under `watches` against the **oldest** file in
`produces`. The oldest artifact decides, because one stale output means the stage has to run again.

Three things make this behave:

- **Artifacts are excluded from their own source walk.** A stage that watches `heroos` and
  produces `heroos/bin/heroos.nil` would otherwise compare the output against itself.
- **Compiled files are never sources**, wherever they sit. Without this, a stage watching
  `gehenna/src` reads `gehenna/src/nib_headless.o` as a source and reports itself stale
  immediately after building — because compiling is what wrote that object file.
- **Symlinks are not followed during the walk**, and `.git`, `.godot`, `node_modules`,
  `__pycache__` and `work` are skipped. A big tree is also bounded at 20,000 entries and twelve
  levels, and truncation is disclosed in the reason rather than hidden.

Declare `watches` precisely. `engine/core` and `engine/scene` tell you what `engine` would, far
faster, and without walking a vendored `thirdparty` tree that never changes.

### Diagnostic patterns

Tried in **declaration order**, first match wins, one diagnostic per line. A narrower pattern must
come first: a warning declared after the general `file:line: message` pattern will be read as an
error, because the general one matches it too.

```nildata
    item is an object
      id is "matrix-warning"
      severity is "warning"
      pattern is "^\\s*(\\S+\\.(?:matrix|mat|ny)):(\\d+)(?::(\\d+))?:\\s*(warning\\b.*)$"
      file is 1
      line is 2
      column is 3
      message is 4
    end object
```

Regular expressions are NILData text, so a backslash is written twice: `\\d`, not `\d`. Capture
group indices are 1-based; `0` means the field is not captured, and the whole line becomes the
message. A pattern with no `file` still reports — that is how `ERROR:` lines from the engine, which
carry their location on the *following* line, are handled.

A file a diagnostic points at came out of build output, so it is not trusted as a path: opening
one resolves it against the workspace and refuses anything outside, symlinks included. A compiler
that prints `/etc/passwd:1` does not turn into Antimatter opening it.

## Matrix in the editor

Antimatter already provides Matrix and Ny language intelligence — `nillsp`, project discovery
through `nil.project.nildata`, `nilbuild` check and build, and DAP debugging. The panel does not
duplicate any of it. What it adds is the link: a target declares its `nilProject`, the panel shows
which project the selected target resolves to, and compiler diagnostics from a Matrix build become
clickable entries. Completion and go-to-definition come from the language server, as before.

## Atoma's tools

| Tool | What it does |
| --- | --- |
| `nib_workspace_status` | Every target, its version, and where each stage stands with the reason. Start here. |
| `nib_target_status` | One target in full: commands, artifacts, watched sources, freshness, launches. |
| `nib_pipeline_state` | What is building now and the recent runs with exit codes and error counts. |
| `nib_run_output` | One run's output and parsed diagnostics, newest lines last. |

`nib_run_output` defaults to the end of the most recent run's log, because that is where a failure
is. `diagnosticsOnly` skips the log entirely, which is the usual case — the diagnostics are what
the patterns already found, and the raw output of an engine build is tens of thousands of lines.

Runs are kept for the current session only, ten at a time, with output ring-buffered at 2,000
lines per run.

## Why a panel rather than a universe

3D Studio is a universe because it owns a document type and needs an entitlement gate. This owns
no documents and stores nothing — it reads a manifest in the open workspace, exactly as the NIL
project layer reads `nil.project.nildata`, and that layer is base workspace tooling rather than a
licensed surface. Registering a universe for it would have added a gate with nothing behind it.

## Checks

```sh
npm run typecheck
npm test     # nildata, engine-workspace, engine-pipeline, nib-engine-tools
npx vite build
```

The spawner and the step executors are injected, so `npm test` exercises sequencing, prerequisite
chaining, cancellation, option validation, output buffering and diagnostic parsing without
compiling anything. A real build would take longer than the rest of the suite and prove none of it.

`test/nildata.test.ts` also parses the engine checkout's real project manifests when one is beside
this one, and skips that case when it is not.
