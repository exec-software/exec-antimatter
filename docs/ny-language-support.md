# Ny language support

Antimatter uses the installed Ny SDK for completion, hover, definition lookup,
compilation, execution, and source debugging. Syntax highlighting and starter
snippets also work without an SDK. The integration targets Ny's current v1
toolchain contracts; it does not certify the language's release readiness.

## Start a project

Open the coding environment and choose **New Ny project**. Enter a name and
choose its parent folder. Antimatter creates a new folder containing
`src/main.ny`, `tests/smoke.ny`, `.gitignore`, and a README, then opens the entry
file. An existing folder is never overwritten. The smoke test is a standalone
Ny program: open it and choose **Run**.

Use **Ny SDK** to select the full SDK directory, or the Ny repository containing
`build/sdk`. It must provide `nycompiler`, `nyinterpreter`, `nylsp`, and
`nydebugger`. Antimatter also discovers coherent SDKs through `NY_SDK_PATH`,
`NY_SDK_DIR`, `NY_HOME`, the workspace, `PATH`, and a sibling `exec-lang-ny`
checkout. An explicit SDK selection takes precedence. Tools from different
SDK installations are not combined.

## Edit, check, and run

Ny files have Ny-specific highlighting, indentation, comments, bracket
matching, and snippets. **Ctrl+Space** requests completion; hover shows symbol
information and **F12** opens a definition within the project. Language-server
requests include the current editor buffer, including unsaved edits. The
editor identifies when only local snippets are available because an SDK could
not be started.

The **Outline** panel lists the current buffer's modules, types, functions,
parameters, and local declarations using the SDK's hierarchical symbol index.
Filter by name or signature and select a symbol to jump to its declaration.
Matching members retain their parent context. The outline refreshes after edits,
uses unsaved text, and discards results from a previous file or buffer version.
Its toolbar toggle leaves more room for the editor when the outline is hidden.

The current `nylsp` provides document-local semantic information. Whole-project
import resolution, references, rename, formatting, signature help, inherited
member resolution, and full compiler type inference are not implemented by this
SDK. Antimatter does not substitute guessed results for those capabilities.

**Check**, **Build**, **Run**, and **Debug** save open modified files first.
Saving stops if a file changed on disk, so a failed save does not silently run
an older version. Check performs a real compiler invocation without executing
the program. Compiler diagnostics appear in the Ny tools panel and the editor;
click a diagnostic to navigate to its line. Editing a checked buffer retires
the old diagnostics. The SDK's structural LSP diagnostics are not treated as
authoritative compiler errors.

Build writes fresh NIL beneath `.antimatter/build/`. The default Ny runner
compiles first and starts `nyinterpreter` only after a successful build; a
failed compile never runs an earlier artifact. **Stop** cancels a pending Run
compile or stops the running program. **Cancel build** cancels Check or Build.
Custom commands remain available beside the default runner.

## Inspect NIL

Open a `.nil` file from the project tree, or choose **Inspect NIL** after a
successful Build. The read-only inspector displays module metadata, functions
and signatures, named instructions and operands, constants, retained annotations,
structs, enums, classes, and source records. Search functions or instruction
contents; the instruction index is local to its function, not a byte address.
Large instruction and constant lists are paged.

Build includes debug information so mapped instructions can link back to Ny
source and show retained lexical binding metadata. These bindings describe the
compiled scope; live values remain in the debugger. Source links open only
existing Ny files inside the selected project. Artifacts without source maps
remain inspectable; line hints alone do not identify a source file.

The inspector reads text NIL and supported binary versions 1–5 without running
the artifact or starting an SDK process. It accepts modules up to 16 MiB and
50,000 instructions, with additional record/string limits. Unsupported versions,
opcodes, truncated records, and invalid sections produce an actionable error.
Inspection explains the stored structure; the compiler and VM still determine
whether a program is valid and runnable. **Reload** refreshes an artifact changed
on disk. **Run** explicitly executes the selected compiled NIL with the SDK;
**Debug** requires its source maps.

## Debug

Choose **Debug** on a `.ny` file to compile an owned temporary NIL artifact with
`--debug-info` and launch `nydebugger --dap`. Execution stops at the entry point.
Click the editor gutter to set breakpoints, then use Continue, Pause, Step Over,
Step Into, Step Out, or Stop. Verified executable positions are distinguished
from breakpoints the adapter cannot resolve. Breakpoints can be replaced or
cleared during a session, including while the program is running.

The console exposes live program output, lexical variables, and the call
stack. Selecting a caller frame changes the displayed locals and evaluation
context. Ny evaluation supports read-only names and member access. Runtime
exceptions retain their source location and error details. Existing `.nil`
artifacts can be debugged only if they contain source maps; otherwise the
adapter asks for recompilation with `--debug-info`. Temporary debug artifacts
are removed when the session ends or launch fails.

The current SDK debugs source-mapped NIL in its VM. Native executable attach,
DWARF, interactive debuggee stdin, individually stepping parallel workers,
variable mutation, and arbitrary expression execution are not supported by
this adapter. Source-backed libraries can be stepped into; library files outside
the open project remain visible as stack locations but are not opened by the
workspace editor. Binary-only library
frames can retain their function names without an editor-openable source
location. Pause is cooperative inside the VM; Stop also terminates the owned
adapter process if a blocking operation prevents a timely exit.

## Verification

The debugger integration tests exercise the actual installed compiler and DAP
adapter, including Unicode source paths, entry and source breakpoints,
step-in/over/out, caller-local inspection, stale-frame rejection, live output,
pause, breakpoint replacement and clearing, cancellation, clean exit, runtime
exceptions, invalid-source rejection, missing-source-map rejection, and
temporary artifact cleanup. Separate tests cover bounded DAP framing and
outstanding requests when an adapter exits.

Set `ANTIMATTER_NY_TEST_SDK` to the complete SDK directory when running the test
suite to include these installed-toolchain checks. Without that environment
variable, the installed-SDK debugger cases are explicitly skipped; the
protocol tests still run. The Ny SDK source and binaries are not modified by
these integration tests.
