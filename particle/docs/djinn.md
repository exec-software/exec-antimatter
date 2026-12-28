# Package Particle with Djinn

The archive contains the Matrix terminal client, its build and test tools,
the local server fixtures, the manual and its templates, and the MIT license.

Start in `particle/` on x86-64 Linux with Git and Python 3.9 or later.
The launcher verifies [Execute revision 9b098a29](https://github.com/exec-software/exec/tree/9b098a2906b07c1103a6d83a22af14e8c53c7604).
Setup fetches that revision into the user cache. For offline use, set
`DJINN_KIT` to the absolute path of an existing clean checkout at that
revision before running these commands.

```sh
sh scripts/djinn.sh setup
sh scripts/djinn.sh inspect
sh scripts/djinn.sh check
sh scripts/djinn.sh package
```

The first three steps verify the kit, inspect the component and check the
[package selection](../djinn.antimatter-particle.nildata). Packaging requires the
selected files to match the Git index. Stage intentional changes first.
Djinn scans the component without starting the application.
The archive stays in the checkout at
`.execute/djinn-void/packages/antimatter-particle-v0.1.0.tar.gz`.

To compare two builds of the same revision, run the following after the
first package. Both checksums should match.

```sh
archive=.execute/djinn-void/packages/antimatter-particle-v0.1.0.tar.gz
first=$(sha256sum "$archive")
sh scripts/djinn.sh package
printf '%s\n' "$first" | sha256sum --check -
```

## Build and test the terminal client

Install Bash and Python 3.10 or later for the included test harness. Initialize
the framework's pinned source units before building it. Set `NIL_FRAMEWORK`
to the build checkout or its flat SDK, and `NIL_SHELL` to a checkout containing
`src/nilshell`. Use absolute paths for overrides. The [dependency list](../README.md#what-it-is-built-on)
links to the upstream projects.

```sh
sh scripts/djinn.sh build
sh scripts/djinn.sh test
```

`build` runs the existing build script with `--build-only` and produces
`build/particle`. The test action runs that script in full. It recompiles
the program, compares the pure fixture byte for byte and exercises the
wire protocol and terminal using a local test server and a pseudo-terminal.
No model or account is required. When nil-web is available at `NIL_WEB` or
the script’s default path, the final step also regenerates `docs/manual.html`.
Review generated changes before packaging.

See [PARTICLE-0002](design/PARTICLE-0002-djinn-source-packages.md)
and the [release checklist](roadmap.md).
