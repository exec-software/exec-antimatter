# Universes

A universe is the workbench Antimatter is wearing.

Antimatter began as a coding tool with a chat down one side. That is one universe — **Code** — and
it opens the existing Code editor. The Universes page also opens Movie, Image, and Audio. Someone cutting a film, mixing a record or grading
photographs needs a different surface, different tools and a different vocabulary, but the same
conversation, the same models, the same workspace and the same machine underneath. A universe is
that surface: a declared workbench the application assembles, not a second application you
alt-tab to.

Three properties make it a concept rather than another page.

**It is declared, not coded.** A universe is a manifest — stages, panels, generators — and the
workbench is built from it. Adding one means writing a manifest and, where it needs a surface
nothing else has, one panel implementation. It is not a fork of the shell. The built-in manifests
go through exactly the parser an expansion goes through, and there is a test that asserts it: if
Code or Movie needed a field the parser rejects, the format would be a fiction and the first
third-party universe would discover it the hard way.

**It is self-contained.** Everything a universe owns — documents, assets, licence, any weights it
was packaged with — lives under its own root and goes when it goes. That is what makes an
expansion shippable separately from the application, and what keeps uninstalling one from being
an archaeology exercise.

**It is entitled.** Some universes are built in and always there; others are expansions that may
one day be bought. Entitlement is a property of the manifest and is checked in exactly one place,
so "is this licensed" is never a question each panel answers for itself.

## What ships

| Universe | Entitlement | What it is |
| --- | --- | --- |
| Code | built-in | The workspace, file tree, language tools and terminal Antimatter started as. |
| Movie | included | A hybrid film workbench. The first expansion. |
| Image | included | A layered canvas for painting, composition, and generated images. |
| Audio | included | A multitrack workstation for arranging recordings, music, sound effects, and speech. |
| Heretic Ablation Studio | included | A side-by-side comparison of two local evaluation reports, with deltas only where the settings agree. |

These are declared in `src/api/universeCatalog.ts`. Code is `built-in`, which means it can never be
closed by a licence check — see *Licensing* below.

## The parts

| File | What it holds |
| --- | --- |
| `src/api/universes.ts` | Manifests, panels, layouts, and the parser both built-ins and expansions go through. |
| `src/api/universeCatalog.ts` | The built-in universe manifests and generator specs. Data only. |
| `src/api/universeLicences.ts` | Grants, entitlement, and the canonical payload a signature covers. Pure. |
| `src/api/generators.ts` | The generator contract: adapters, capabilities, requests, jobs. |
| `src/api/movie.ts` | The production document and its edits. |
| `src/main/universes.ts` | The registry: manifests, layouts, grants, bindings. The one enforcement point. |
| `src/main/movie.ts` | Production documents and their assets, one directory each. |
| `src/main/generatorQueue.ts` | Persistent render jobs and backend adapters. |
| `src/api/audioEditor.ts`, `src/main/audioDocuments.ts` | Audio sessions, non-destructive edits, WAV assets, and portable projects. |
| `src/api/audioGeneration.ts`, `src/main/audioGeneration.ts` | Music, effects, and speech profiles and persisted generation jobs. |
| `src/api/ablationStudio.ts` | The ablation report contract, validation, comparison, example pair, and attribution. Pure. |
| `src/main/ablationStudioIpc.ts` | Reading a chosen report file within its size bound, with sha256 provenance. |
| Beholdd `runtimes/media/` | Server-owned Wan model worker; Antimatter connects through Beholdd's video API. |
| `src/main/movieTools.ts` | The Movie tools, answered here because the store is here. |
| `mcp/tools/movie.ts` | The same tools as the model reads them. |
| `renderer/src/components/universes/` | The workbench, the Movie panels, and Atoma. |

Three kinds of state are kept deliberately apart under `userData/universes`:

```
universes/
  layouts/<id>.json      how the person arranged that workbench
  licences/<id>.json     the grant, if any
  expansions/<id>/       an installed expansion's own manifest and files
  generators.json        local model/runtime folders and external backend settings
  queue.json             render history and one-off library metadata
  audio-generation.json  audio profiles and generation history
  audio/                 audio sessions, WAV assets, and edit history
  image-generation.json  image profile and generation history
  image/                 layered image documents, assets, and edit history
  movie/
    productions/<id>.json
    assets/<id>/         every take for that production
    one-offs/            generated clips with no production
```

Layouts are not inside the expansion's directory, so an expansion update cannot disturb how
someone arranged it. Grants are separate again, so reinstalling an expansion does not lose the
licence and removing a licence does not touch the work.

## The workbench

Panels dock into four regions — `left`, `main`, `right`, `bottom`. The manifest says where each
panel would like to be; the person's layout outranks it, and is remembered per universe.

Panel *implementations* are compiled into the application and selected by kind
(`UniversePanelKind`). A manifest cannot ship executable code. That is deliberate: an expansion is
data the app renders, not a plugin with the run of the process. An unknown kind is dropped at
parse time and the rest of the workbench opens, so a manifest from a newer expansion than the
installed build degrades instead of blanking.

**Stages** name the shape of the work and bring panels forward. They are not a wizard: entering a
stage opens what it asks for and closes nothing. Someone who keeps the render queue open through
every stage keeps it. A workbench that forbade going backwards would be wrong about the work.

## Audio

Choose **Audio** from the universe switcher and create a session or open an `.antaudio` project.
The arrangement, inspector, generation controls, and floating Atoma conversation share one session.

- Import mono or stereo WAV files and arrange their waveforms on up to 32 tracks.
- Move and trim clips without changing their source samples; split, duplicate, and remove clips.
- Adjust clip gain and fades, track gain and pan, mute/solo, and master gain.
- Play, pause, seek, loop a selected time range, and snap edits to beats or bars. Tempo controls the
  grid; changing it does not time-stretch existing audio.
- Undo and redo edits, including agent edits. Completed transactions save automatically.
- Export an editable `.antaudio` project with embedded sources, or a stereo PCM16 WAV mix at
  48 kHz. Mix exports are limited to ten minutes; reduce gain if the export reports clipping.

The **Generate audio** tab offers all three capabilities. Each has a saved Beholdd connection and
model profile, also available under its model's Default profile in **Models**:

| Capability | Initial checkpoint | Controls |
| --- | --- | --- |
| Music | `ACE-Step/acestep-v15-xl-turbo-diffusers` | Prompt, optional lyrics and session tempo, length, steps, optional seed. |
| Sound effects | `OpenMOSS-Team/MOSS-SoundEffect-v2.0` | Prompt, length, steps, optional seed. |
| Speech | `hexgrad/Kokoro-82M` | Script and voice. |

Generation inserts a new clip on the selected track at the captured playhead position. Changing
the open session while a job runs does not redirect its result. Deleting the destination prevents
attachment. Existing clips remain editable, and adding a generated clip is undoable. Beholdd owns
the runtimes and checkpoints; configure them using its audio runtime documentation. Antimatter
uses `/v1/audio/models` and `/v1/audio/generations`, and keeps source credentials in the main process.

Jobs persist across launches; interrupted jobs are marked failed rather than submitted again.
Cancellation targets the particular backend job. Automatic application restarts wait for audio
generation, playback, and export. Closing the client does not shut down the shared Beholdd service.

Atoma can inspect the open arrangement, edit tracks and clips, undo/redo, and generate audio.
Mutations require the open document ID and, for edits, its revision. Normal conversation access
permissions apply, and these editing tools are unavailable to unattended background tasks.

Sessions live in `userData/universes/audio`. Undo history retains up to 50 transactions and 16 MiB
of document metadata. A session permits 1,024 clips, 128 source assets, and a two-hour timeline;
source data has separate byte and decoded-sample limits. Portable projects are capped at 192 MiB.
Imports accept validated PCM16/24/32 or float32 mono/stereo WAV, including supported extensible
WAV headers. MP3/FLAC import, microphone recording, MIDI, instruments, plugins, automation lanes,
time stretching, and mastering effects are future work.

## Image

Choose **Image** from the universe switcher and create a canvas or open an `.antimage` project.
The editor uses the application's appearance settings and the same floating Atoma conversation.

- Paint and erase on paint layers; add editable rectangles, ellipses, and text.
- Import PNG or JPEG as a raster layer. WebP, SVG, and animated imports are not supported in this release.
- Move, scale, rotate, reorder, duplicate, hide, or lock layers. Adjust opacity and blend mode.
- Use a rectangular selection to crop, or resize the canvas with or without scaling its contents.
- Zoom, fit, and pan the canvas. Tool shortcuts are shown in their tooltips; Ctrl/Cmd+Z undoes
  a transaction, and Ctrl/Cmd+Shift+Z redoes it.
- Export a flattened PNG or an editable `.antimage` file with its raster assets embedded.

Documents save after each completed edit in `userData/universes/image`. Undo and redo survive
reopening a document, bounded to 50 transactions and 16 MiB of history. Canvas size is limited
to 16 megapixels, with up to 128 layers and a separate aggregate raster allocation limit.
Portable projects preserve layers and assets; they start a new document and undo history when imported.
This release does not import PSD files or implement adjustment layers, masks, or color-managed print workflows.

The **Generate** tab uses the saved image model profile. Select a Beholdd connection serving
`Tongyi-MAI/Z-Image-Turbo`, or configure an OpenAI-compatible image endpoint that returns
base64 image data. Beholdd image jobs use `/v1/images` and are separate from chat and video jobs.
Credentials remain in the main process. A result becomes a new raster layer in the document that
requested it, even if another document is now open. Failed or cancelled requests do not replace
existing layers. Explicit application exit cancels the owned request; closing the window to the
tray keeps it running.

Z-Image-Turbo is text-to-image. The generation prompt does not send the current canvas as an
image reference or perform instruction-based inpainting. The current Beholdd implementation
runs the official Diffusers pipeline in its managed ROCm worker; it does not claim native HAG execution.

Atoma can inspect the open document with `image_editor_read`, apply atomic `image_editor_edit`
transactions, and undo/redo with `image_editor_history`. The current revision is required for
edits so a stale agent response cannot overwrite newer work. Editing, history, and generation
also require `expectedDocumentId` from the preceding read. This checks that the same image is
still open; it does not select another document. `image_editor_generate`,
`image_editor_generation_status`, and `image_editor_cancel_generation` operate on the same
image generation profile and document. These interactive tools do not grant an unattended agent
access to whichever image a person happens to have open.

## Movie, and why it is not Lightroom

The traditional shape — Lightroom's, and every NLE's — is a one-way ladder: import, organise,
select, edit, grade, export. It assumes the footage already exists and that the work is choosing
among it.

Generation breaks that assumption. When a shot can be *made* at any point, a pipeline that treats
media as the input and the cut as the output has the dependency backwards half the time: you cut
first to find out what is missing, generate the missing thing, then cut again.

So a production is built the other way round:

> **A shot is an intent that may or may not have media yet.**

Every shot carries what it is *for* — a slug, a line of intent, a prompt, references, a duration —
independently of any file. A shot with no takes is still a real shot: it occupies its place in the
cut, it has a length, it plays as a slug. Generating a take fills it in. Generating another gives
you a choice without disturbing the cut, because **the cut points at the shot, never at a file.**
Dragging in footage you shot yourself is the same operation as a generator finishing one; neither
is privileged.

Two consequences worth stating:

- **Re-generating never costs you the edit.** The timeline survives every take, including the one
  where you changed the prompt and started over. There is a test named after this claim.
- **The cut is meaningful before any pixels exist.** Lay out a five-minute film in slugs, feel its
  rhythm, and only then spend GPU-hours on the shots that survived.

A take retains its submitted prompt, generator, dimensions, and any seed the adapter supports.
These records stay with the take when the shot changes. Hosted video APIs do not necessarily
accept or report a seed; those takes make no promise of reproducibility.

The stages are Quick → Premise → Boards → Shots → Cut → Finish. That is the order work usually starts in,
not an order it has to proceed in.

## Heretic Ablation Studio

Choose **Heretic Ablation Studio** from the universe switcher. One screen: two evaluation reports
side by side, the six metrics they recorded, and the deltas those reports have earned. It is named
for [Heretic](https://github.com/p-e-w/heretic), the training-free language model modification tool
by Philipp Emanuel Weidmann, and the workbench footer carries the dedication, the upstream, its
contributors, and Heretic's own licence (AGPL-3.0-or-later, separate from Antimatter's MIT) at all
times — empty state included. This studio reuses no Heretic source: it reads evaluation reports
as data.

- Import a baseline and a candidate report (`.json`), or load the bundled example pair to see the
  workflow before any file exists. Each card shows provenance — file name, byte size, sha256,
  import time — alongside the model, checkpoint, dataset revision, sample count, scorer, and every
  recorded setting, including the safety behaviour both configurations retained.
- A delta appears only where both reports share every setting that metric depends on **and** report
  the same unit. Otherwise the cell is an explained dash and the status area says why, per metric:
  a differing `generation.temperature` blocks task accuracy and repetition rate but not latency;
  `ms` against `seconds` blocks a speed delta outright. Nothing is silently omitted and nothing is
  silently repaired.
- Deltas are signed so a small change cannot read as no change; green marks the favourable
  direction, grey is a descriptive change (response length moves either way and the studio does
  not presume which way you wanted).
- Reports are inert data. The studio never loads weights, never runs inference, never contacts the
  network, and never changes the safety behaviour recorded in either configuration. Files are read
  in the main process within a 1 MiB bound; missing, oversized, malformed, or foreign files come
  back as a sentence you can act on, not a crash. Comparison state lives in the component — no
  document store, no path on disk for files whose whole role is to be read once.
- The comparison is session state: **Clear** empties it, and leaving the universe starts fresh.

The contract, validation, and comparison logic are in `src/api/ablationStudio.ts` (pure, tested in
`test/ablation-studio.test.ts`); the file dialog and bounded read are
`src/main/ablationStudioIpc.ts`, gated on the universe being open.

## Generators

Video generation uses a separate media-job contract: submit a prompt, follow a job, and save its
result. It does not depend on the model selected for the chat. Generators are optional; a production
can be written, boarded, and arranged before a backend is configured.

### Configure a backend

Open **Universes → Movie → Generators**, enable **Wan 2.2**, choose an existing **Beholdd
connection**, and select **Save generator**. **Manage connections** opens Settings → Models →
Sources. The selector offers saved Beholdd connections and keeps the chosen connection identity;
it never switches to another server when the selected connection disappears. Connection updates
are reflected without reopening the Movie workbench. Configuration drafts survive closing the panel.

The server address is displayed read-only. Movie uses the saved connection and its credential in
the main process; it does not ask for a separate endpoint, key, model directory, runtime directory,
or service. **Advanced** contains only generation steps and guidance. Wan defaults to 50 steps and
guidance 5. More steps take longer, and guidance above 1 increases memory use. Explicitly saved
sampling settings are preserved when defaults change.

A **configured** badge confirms the saved settings, not server health or GPU readiness. Before
submitting a render, Antimatter checks the selected server's `GET /v1/videos/models` capability
route. A missing model, older server without video support, or connection error is reported on
the job before video submission. Worker imports and GPU initialization happen in Beholdd when
it loads the model; runtime failures also appear on the render job.

| Integration | Required setup |
| --- | --- |
| Wan 2.2 | A saved Beholdd connection with its Wan video backend configured. |
| Wan 2.2 (ComfyUI) | An existing ComfyUI URL and an absolute path to a working API-format workflow JSON on the desktop host. |
| Video endpoint | An OpenAI-compatible video API base URL, a model name if required, and a credential environment-variable name if authenticated. |

For an authenticated endpoint, **Credential reference** is the name of an environment variable,
for example `OPENAI_API_KEY`. Its value must be available to the Antimatter desktop process; the
settings file stores only the name. A missing referenced variable prevents submission. Do not put
a key in the endpoint URL or the model field.

ComfyUI requires an **API-format** export, not the editor's nodes-and-links JSON. The workflow must
load checkpoints and nodes that exist on that server and save video output. Put `%prompt%` in the positive-prompt node's actual input; a placeholder
in a label or metadata does not count. An export with only a baked-in prompt is refused before
submission. Antimatter substitutes
`%prompt%`, `%negative%`, `%width%`, `%height%`, `%frames%`, `%fps%`, `%seconds%`, `%seed%`, and `%model%`
in the graph. A placeholder that fills an entire value preserves its numeric type. Only a seed
substituted into a node input is recorded as a supplied seed. Unbound size, timing, or negative
prompt controls are noted on the job; the workflow keeps its own values for those inputs.
For Wan 2.2, `%frames%` is aligned to the model's `4n + 1` frame count (121 frames for a
five-second request at 24 fps), following [its generation contract](https://github.com/Wan-Video/Wan2.2/blob/main/generate.py).
The adapter
uses ComfyUI's [prompt, history, and media routes](https://docs.comfy.org/development/comfyui-server/comms_routes)
and selects video output rather than an intermediate still preview.

The endpoint adapter submits JSON to `POST /videos`, polls `GET /videos/{id}`, and fetches
`GET /videos/{id}/content`. It follows the [OpenAI video API](https://developers.openai.com/api/reference/resources/videos/methods/create).
For `api.openai.com`, requests are fitted to supported duration/resolution choices. Compatible
third-party services can have different limits. Seed and negative-prompt fields are omitted for
this adapter, with a note on the job; they are supported through ComfyUI placeholders. Failed
submissions are not automatically retried, to avoid creating duplicate paid jobs.

### Wan through Beholdd

The Movie test model is [Wan2.2-TI2V-5B-Diffusers](https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B-Diffusers).
Its catalogue metadata carries the pinned revision, Apache-2.0 licence, and expected download size.
Selecting it does not download weights. The existing checkpoint can stay in its downloaded folder.

Beholdd owns model loading, GPU execution, progress, cancellation, and generated media. Its initial
Wan backend runs Diffusers/PyTorch in a supervised worker under `runtimes/media`. The current
validated dependency profile targets Linux x86_64, Python 3.12, and ROCm gfx1151. Other accelerator
profiles need their own dependency qualification. From the **Beholdd** checkout:

```bash
python3 tools/install-media-runtime.py \
  --runtime-dir /absolute/path/to/beholdd-media-runtime \
  --profile rocm-gfx1151
```

The installer uses pinned, hash-checked dependencies. To adopt compatible packages already on the
machine, add `--adopt-env /absolute/path/to/existing/python3.12/venv`. This copies supported
third-party packages into an independent environment and omits project code, editable startup
hooks, and entrypoints. The runtime directory contains `venv/bin/python`, `lib`, and `runtime.json`.
Configure that interpreter, the shipped worker, checkpoint folder, and output directory in
Beholdd's video configuration; its runtime README documents the process contract and installation.
The installer does not download weights. Antimatter connects through the ordinary saved Beholdd
source and does not spawn a model worker or require the proof-of-concept project.

Wan uses the checkpoint's supported sizes: 1280×704 landscape or 704×1280 portrait, with landscape
selected by default. Smaller draft dimensions are not offered for this checkpoint. The server retains its loaded model between renders; the first load
can take several minutes. Queue phases distinguish loading, generation, and video output. Saved
takes use actual output dimensions, frame count, duration, and seed. Reference-image upload is not
connected in this version. Closing the desktop client does not stop Beholdd.

The Image universe uses media generation and agent integration with its own
layered image documents and editing tools. Those editing operations are not part of Movie's
shot/take/cut document model.

### Render a clip or a shot

**Quick generate** accepts a prompt without a production. Choose a configured generator, select
the landscape or portrait resolution for Wan, and render;
the result appears in the one-off library with a playable preview. Use **Show more** to reach
older clips. **Make a shot** copies the clip
into the open production, preserves its generation details, selects that take, and appends the shot
to the cut. Deleting the original library clip does not break the production.

For a production, select a shot, choose the render resolution, and use **Render** in its inspector.
The resolution selector appears for generators with fixed supported sizes. Buffered prompt and lookbook
edits are saved before the render request is assembled. The result becomes a new take on that
shot, and the cut keeps its shot references. If the shot or production was deleted while the job
was waiting, the queue refuses to attach media or recreate the deleted document.

The queue runs one job at a time. Jobs report progress when the backend supplies it, or an
indeterminate state otherwise. Cancellation stops Antimatter's polling and prevents the result
from being attached. For Wan on Beholdd, it also requests cancellation of that specific server job. Generic adapters
do **not** promise to stop a remote job or refund it; the adapter does not
send ComfyUI's global interrupt, which could stop someone else's work on a shared server.

Queue and library metadata persist across launches. After a restart, unfinished jobs are marked
interrupted rather than resubmitted. Automatic application updates wait for active renders. A
corrupt queue file is preserved and blocks new submissions until repaired or moved aside.

Limits are 200 active jobs, 200 retained finished jobs, and 500 one-off clips. A full library
rejects another one-off rather than silently discarding an older clip. Wan jobs have a two-hour timeout; other adapters have a 30-minute timeout; workflow/API JSON is limited to 1 MiB and downloaded media to 512 MiB. Media is published
atomically, and failed attachment removes the new file. Capability adjustments are recorded on
the job; Beholdd Wan output uses measured dimensions and duration. Generic adapters retain
the submitted dimensions and duration because they do not probe the video.

## Licensing

Every universe that ships today is included, so nothing in the licence machinery currently stands
between anyone and their work. It exists now anyway, because the alternative — bolting entitlement
on once something is for sale — is how applications end up asking the network for permission to
open a file the person already has.

- **Offline by construction.** A grant is a signed file; verification is an Ed25519 check against
  a key compiled into the application. There is no server to reach, so there is no state in which
  a working licence stops working because something else is down. The licence manager says this
  on screen, where someone is about to paste a licence.
- **It gates the universe, not the work.** An expired grant closes the workbench and never touches
  documents, media or weights, all of which are the person's. The closed-universe screen says so.
- **One check, one place.** `universes.assertOpen()` is called by every IPC handler that touches a
  universe's documents. No panel decides for itself whether it may draw, which is what keeps a
  half-licensed state from existing.
- **Free universes never consult a grant.** A `built-in` or `included` universe returns `granted`
  without looking at the licence directory at all. This is not an optimisation: it means a corrupt
  or expired file on disk can never close something that was free, which is precisely the failure
  that makes people distrust licensing.
- **A grant for a free universe is still checked.** Installing a bogus licence for Movie fails
  rather than being waved through — and still does not close Movie.

The signature covers a canonical, field-ordered serialization rather than the file bytes, so a
grant can be pretty-printed or reflowed by a form and still verify. What is signed is the meaning,
not the whitespace. **The field order in `canonicalGrant` must never be sorted or derived from
`Object.keys`** — every existing grant would stop verifying.

`SIGNING_KEYS` in `src/main/universes.ts` is empty while everything ships included. There is
nothing to verify yet, and a key published before it is needed is a key that has to be rotated
before it is used. Adding the first paid expansion means adding its key and shipping a release.
An unknown key id fails closed.

## Atoma

The floating assistant over a workbench. What matters about it is what it is *not*: not a second
assistant, no history of its own, and it does not start a fresh thread when you open it. It is the
conversation you already had open in the chat view — same thread, same model, same tools, same
memory of what you worked out ten minutes ago.

That is the entire reason it is worth building. An assistant living inside the video workbench that
knows nothing about the chat where you decided what the film was is a worse assistant than the one
you just navigated away from, and people would simply navigate back. Sharing the thread means
leaving the chat for the workbench costs nothing.

It is a presentation layer over state `App.tsx` owns: messages arrive as props, and submitting
calls the same handler the real composer does. Nothing about a turn is duplicated, because two
code paths that run turns are two code paths that drift. The conversation is application state and
the panel's placement is part of a universe's layout, so `UniversePage` takes Atoma as a render
callback and each side owns the half it knows about.

## Keeping the workbench and the document in step

The production is one document with two writers: the person at the workbench and the model
mid-turn. Main owns it and broadcasts `movie:changed` after every edit, including the ones its own
tools make, and the workbench re-reads. Without that a tool call changes the film under a stale
page and the next thing the person does writes their old copy back over the model's work.

The other half of that is text fields. Every edit is a round trip, so a textarea bound straight to
the document is replaced mid-sentence by what the disk had a moment ago, and under any IPC delay
characters land out of order. The brief, the look, notes, slugs, intents and prompts are therefore
buffered locally and committed on a pause or on blur — and while a field is dirty an update from
elsewhere does not overwrite the sentence being typed; it lands as soon as the typing stops.

## Media

Takes are tens of megabytes. The existing preview path answers with a data URL, which is right for
a screenshot in a transcript and wrong here — it would copy every clip through IPC as base64 on
every draw. So universe media is served over its own scheme:

```
antimatter-media://movie/<productionId>/<path>
```

Registered with `stream` privileges so a long take can be seeked rather than re-downloaded on
every timeline drag. It resolves inside the named production's assets directory, or the one-off library for
`antimatter-media://movie/one-offs/<path>`, after
`realpathSync`, so a symbolic link planted there cannot reach out of it. Failures return a uniform
404 for both "not there" and "not allowed", so the scheme cannot be used to discover what exists
elsewhere on the disk.

Asset paths in a production are stored **relative** to its assets directory, so copying the
directory to another machine — or pointing Antimatter at a different root — leaves every take
resolving.

## Tools

The Movie tools are declared in `mcp/tools/movie.ts` and answered in `src/main/movieTools.ts`,
intercepted before they reach the tool server. The store is in the main process and an edit has to
be serialised against the person dragging a shot on the same timeline.

**Which production is not a tool argument.** It is whichever one the person has open in the
workbench, read from `UniverseLayout.documentId`. A model that could name a production could name
one belonging to work it was never shown. A test asserts no tool declares a `production*`
argument.

Every refusal names what to do instead. These are called mid-turn by a model that cannot see the
screen, so "no shot sc-3" is a dead end and "no shot sc-3; call movie_read again" is a turn that
recovers.

`test/movie-tools.test.ts` checks the seam in both directions — every intercepted name is
declared, every declared name is intercepted, and all of them are in `ALL_TOOLS`. A tool declared
and never intercepted reaches a stub that throws "route your turn through the app", which reads as
a bug in the app rather than a missing registration; a tool intercepted and never declared is
simply invisible to every model. Neither shows up in a test of the handler alone.

## Central model configuration

The Model Library includes one Wan 2.2 entry with a Video capability pill and a direct Default
profile child. Its Beholdd connection, enable switch, steps and guidance edit the same generator
binding as Movie → Generators. There is no second media configuration store. This release has
one current generation profile for Wan; named media profile creation is not implemented.
Video models are excluded from chat model assignment and cannot be activated as chat models.
Render requests still originate in Movie.

A conversation model can carry several deployment tags when its saved profiles use different
arrangements. The Distributed filter includes a local model with a distributed child profile;
its matching profiles appear beneath the same model root.

## Verification and remaining work

`test/generator-queue.test.ts` exercises adapter requests, persistence, progress, cancellation,
queue capacity, malformed data, transfer limits, and output handling using local fixtures.
`test/movie-generation.test.ts` covers adopting clips and refusing missing or corrupt destinations.
`scripts/smoke-movie-renderer.mjs` runs an isolated Electron workbench against a fixture bridge to
check configuration, delayed replies, quick generation, adoption, shot rendering, and Code
navigation. These checks do not establish GPU performance or real-model output quality.
`test/ablation-studio.test.ts` covers the report contract, malformed and oversized refusals, and
per-metric comparability gating; `scripts/smoke-ablation-renderer.mjs` drives the workbench through
navigation, attribution, the example pair, import failures, an incompatible pair, and the narrow
layout against a network-free fixture.

Still to build:

- **Ingesting footage.** Takes can be added by tools or the store, but drag-and-drop import,
  media probing, and poster extraction are not implemented.
- **Export.** The cut can be laid out but not rendered to a finished movie file.
- **Model/runtime installation and image references.** Backend installation is external and the
  current render controls are text-to-video.
- **Expanded audio and image workflows.** The initial workbenches ship; advanced DAW and image
  editing features are listed in their respective sections above.
- **Expansion installation.** `expansions/<id>/universe.json` is read when present, but there is
  no package installation or removal flow.
