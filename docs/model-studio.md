# 3D Studio

A dockable panel for generating, inspecting, texturing and shading 3D assets beside the
conversation. Open it from **Tools → 3D Studio**, or from its stripe button.

## What works today, and what does not

Be clear about this before relying on it.

**Working:**

- The document model: meshes, materials, textures, shaders, notes and view settings, with undo,
  redo and a full agent tool surface.
- The viewport: glTF/GLB, OBJ, STL and PLY loading, orbit, pan and zoom, eight frame modes, four
  lighting presets, grid and axes, click-to-select and click-to-anchor.
- Measured statistics: triangles, vertices, parts, UV sets, normals, tangents, skinning and bounds,
  with problems named — meshes without UVs, materials with unbound standard channels.
- The texture and shader managers, including custom GLSL.
- Stack detection and the install plan, with real GPU and interpreter probing and real licence
  disclosure.

**Not working:**

- **Provisioning.** `ModelStackService` takes its step executors as a dependency and this build
  supplies none, so pressing Install refuses by name. The sequencing, progress, cancellation,
  manifest and removal are all real and tested; the code that downloads a torch wheel is not
  written.
- **Generation.** `ModelGenerationService` takes a runner and this build supplies none, so
  `blocked` says so and `model_studio_generate` refuses with that reason. The job lifecycle,
  queueing, cancellation and the transactions that attach a finished bake are real and tested.

Both are deliberately one argument away. Nothing above has to change when a sidecar arrives.

## Why a panel rather than a universe page

3D Studio *is* declared as a universe — `model`, in `api/universeCatalog.ts` — but its surface is a
docked tool window. The universe entry is the bookkeeping: which document is open, whether this
release is entitled to the workbench, and the single `universes.assertOpen('model')` gate that
every handler touching a 3D document passes through. Without it, 3D documents would be the one
kind with no enforcement point.

The surface is a panel because of what the work is. Judging a generated asset happens *against*
something — the concept art in the chat, the brief from two messages ago, the note you are about
to leave. A full-screen workbench hides both at the moment they matter most.

## The document

`src/api/modelStudio.ts` is the contract, and it is pure: the store, the IPC layer, the agent tools
and the viewport all validate through the same functions.

The shape is not "a glTF file with a UI on top". A generated asset arrives as geometry from one
model and textures from a second pass, and the material setup is nobody's output — it is a
decision. So the file is an **asset** and the document is the editable decisions around it:

| List | Lifetime |
| --- | --- |
| **Meshes** | Reference immutable geometry assets. Replacing geometry replaces the asset and leaves the transform, material binding and notes alone. |
| **Textures** | Reference image assets and declare which PBR channel they are. A texture outlives the material that used it. |
| **Shaders** | How a surface is lit. Separate from materials so "apply a different shader" is a one-field edit. |
| **Materials** | One surface's parameters under a shader, with a texture bound per channel. |
| **Notes** | Review marks from the person or from Atoma, anchored to a mesh or a point in space. |

Cross-references are validated as part of every write. A material pointing at a deleted shader, or
a map pointing at a texture that never existed, draws as magenta or as nothing — a failure that
surfaces three steps after the edit that caused it. The edit is refused instead.

Two rules are worth knowing because they refuse things that look legal:

- **A texture may only be bound to the channel it was created for.** A roughness map in the base
  colour slot is valid glTF, renders as a grey model, and is almost never intended. Change the
  texture's own channel if that is what you meant.
- **Only a `custom` shader may carry GLSL.** A custom shader with no fragment source yet is drawn
  as standard PBR with a warning, rather than as a black model.

### Assets

Content-addressed as `asset-<sha256>.<ext>`, under `universes/model/assets/<documentId>/`. Only
`glb`, `gltf`, `obj`, `stl`, `ply`, `png` and `jpg` are accepted, and the id is validated against
that closed set — an asset id reaches a file name, so it cannot be a free-form string.

Regenerating identical geometry costs one copy on disk. Assets nothing in the document *or its
history* refers to are discarded on save; an asset is kept while undo could still bring its mesh
back.

The viewport reads binary assets through `model-studio:readAsset`. The document store verifies
ownership, size and content hash before returning the bytes. Three.js loads each mesh from a
short-lived blob URL because Chromium blocks fetches from the file renderer to the custom media
scheme. The viewport releases mesh URLs after parsing and keeps the parsed geometry across
document edits. Texture slots sharing one image reuse its URL until the document or image set changes.

### Exporting

`exportProject` writes the decisions, not a bundle: a project with geometry and 4K maps inlined as
base64 is hundreds of megabytes of JSON that no editor opens and no diff survives. Importing one
drops the meshes and textures it cannot resolve rather than importing them broken, and always
takes a fresh id. Use **Export mesh** for the geometry itself.

## The viewport

Rendered with three.js, loaded in a chunk of its own on first open — it is about 700 KiB and most
sessions never open the panel.

The scene is rebuilt from the document rather than mutated alongside it. Atoma writes to the same
document the person is dragging in, so a viewport holding its own idea of the scene would drift,
and the drift shows up as a mesh that is in the list but not on screen. Geometry is cached by asset
id, so changing a transform, a material or the frame mode re-walks the scene without re-parsing a
large bake.

**Frame modes:** `shaded`, `wireframe`, `shaded-wireframe`, `normals`, `uv`, `depth`, `matcap`,
`unlit`. `shaded-wireframe` is listed separately rather than as a flag because it is the mode
people actually work in when judging topology against form.

**Lighting** is built from lights rather than an HDR image. Shipping an environment map means
shipping megabytes of someone else's photograph with its own licence, and three well-placed lights
judge a form better than a muddy 1K equirectangular does.

No DRACO or KTX2 decoders are configured. Both need a WASM transcoder shipped beside the bundle,
and claiming support for a compressed glTF that then fails to parse is worse than refusing it.

## The managed stack

Antimatter's generators deliberately do not install their runtimes — see the reasoning in
`api/generators.ts`, which is sound for a ComfyUI someone already runs. 3D Studio is the case that
reasoning does not cover: there is no ComfyUI people already have for this, the models need
specific revisions and specific custom code, and a workbench whose first screen is "install Python,
then clone these three repositories" is one nobody opens twice.

So this one is managed, and the price is paid in the open:

1. Every component is **declared** in `api/modelStack.ts`, with its size, licence and purpose.
   Nothing is fetched that is not on that list.
2. **Detection runs first.** A machine with a working CUDA torch does not get a second one. A
   Python outside 3.11–3.13 is reported `unusable`, not replaced.
3. **The plan is shown and accepted before a byte moves**, licences included.
4. It all lands under one directory that **Remove the stack** deletes.

| Component | Download | Licence |
| --- | --- | --- |
| Python 3.11+ | — | uses the system interpreter; never installed |
| Isolated environment | — | — |
| PyTorch | ~2.4 GiB | BSD-3-Clause |
| Studio sidecar | ~170 MiB | — |
| TRELLIS.2 4B (geometry) | ~8.6 GiB | MIT, **with NVIDIA research-only rasterisers** |
| Hunyuan3D-Paint 2.1 (texturing) | ~5.2 GiB | **Tencent Hunyuan Community** — optional |

Two of those licences restrict what you can ship, and the setup screen puts them in front of you
rather than behind a disclosure triangle:

- **TRELLIS.2** is MIT, but depends on `nvdiffrast` and `nvdiffrec` under the NVIDIA Source Code
  License, which permits research and evaluation only. Shipping assets made through this path in a
  commercial game needs those dependencies replaced or separately licensed.
- **Hunyuan3D** is free for most use including commercial below an MAU threshold, but **not in the
  EU, UK or South Korea**, and carries attribution and acceptable-use terms.

Model weights are not covered by Antimatter's MIT licence.

Texture weights are **optional**. Geometry alone is a usable studio, and making a 5.2 GiB download a
precondition for opening the panel would be exactly the "brochure for a GPU you may not have" that
the generator design exists to avoid. Detection verifies the environment on disk rather than
trusting the manifest, so deleting the venv by hand correctly returns everything downstream of it
to `absent`.

### First run

The setup screen replaces the workbench the first time the panel opens, and is reachable from the
toolbar afterwards. **Continue without generating** is a first-class choice on it: importing,
inspecting, shading and annotating all work with nothing installed.

It is shown only when the stack has *never* been set up — not whenever it is merely incomplete,
which would mean anyone who declined the optional texture weights saw the setup screen on every
open.

## Atoma's tools

Declared in `mcp/tools/modelStudio.ts`, handled in `main/modelStudioTools.ts`. They follow the
image editor's shape — read, then edit at a revision, with the document id as a precondition —
because an agent that has learned one has learned all of them.

| Tool | What it does |
| --- | --- |
| `model_studio_read` | The document, its statistics and mesh pagination. Read before editing. |
| `model_studio_edit` | An atomic batch of up to 100 edits at a given revision. |
| `model_studio_history` | Undo or redo one transaction. |
| `model_studio_stack_status` | Whether this machine can generate, and what would be installed. |
| `model_studio_generate` | Geometry from concept art or a description. |
| `model_studio_texture` | A PBR texture pass over a mesh that already exists. |
| `model_studio_generation_status` | Profile and recent jobs. |
| `model_studio_cancel_generation` | Cancel a running job. |

Three behaviours are load-bearing:

- **`expectedDocumentId` is a precondition, not a selector.** It asserts which model is open; it
  cannot address another one.
- **A stale revision is refused.** A tool call landing mid-drag fails loudly and re-reads rather
  than writing an old copy of the document over the person's work. This is the same guard in the
  other direction: the panel's edits are refused if Atoma moved first.
- **`model_studio_stack_status` answers with nothing open**, because "can this machine do it at
  all" is a question asked before there is anything to do it to. Its `guidance` field tells an
  agent not to install the stack from a shell — the installer exists to show licences that need
  accepting.

Statistics go out whole on every read rather than behind a second call: they are small, they are
what a budget question is actually asking, and making them a separate tool would mean most reads
never get them. Custom shader source is clipped to 600 characters.

## Checks

```sh
npm run typecheck
npm test                 # test/model-studio-documents.test.ts, model-stack.test.ts, model-studio-tools.test.ts
npx vite build
```

The stack service takes its executors as a dependency specifically so `npm test` can exercise
sequencing, failure and cancellation without downloading anything — `CONTRIBUTING.md` is explicit
that a model download must not be an implicit part of an ordinary test. The real executors are
therefore the only untested surface, which is the intended trade.

## Nibz integration

Not built. The seam is `ModelSource` on meshes and textures, which records what produced an asset
and from what, and the export path, which already writes geometry in its original format. Either
direction — Antimatter driving a Nibz import, or Nibz reading these documents — needs a decision
about who owns the asset pipeline first, and that decision has not been made.
