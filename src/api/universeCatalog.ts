/**
 * The universes and generators this release knows about.
 *
 * Data, not code: everything here is a manifest that `normalizeManifest` has to accept like any
 * other, which is what keeps the built-in universes honest. If Code or Movie needed a field that
 * an expansion could not express, the expansion format would be a fiction and the first
 * third-party universe would discover it the hard way.
 *
 * Movie's panels and stages are its own answer to the problem, and the reasoning behind that
 * shape is in `movie.ts`. In short: the units are intents that may not have media yet, so the
 * workbench puts the brief and the shot list in front of the footage rather than behind it.
 */

import type { GeneratorSpec } from './generators';
import type { UniverseManifest } from './universes';

/**
 * Code: the universe Antimatter has always been.
 *
 * Declared rather than special-cased so the switcher has something to switch away *from* — but
 * it carries `page` rather than panels, because Code already *has* a workbench: the file tree,
 * the editor, the terminal, the whole Code tab. Assembling a second one here out of generic
 * panels would be a worse copy of it, and an empty frame with its name on would be worse still.
 * Selecting Code in the switcher goes to that tab. The concept stays honest and the application
 * does not grow a hollow duplicate of the thing it started as.
 */
const CODE: UniverseManifest = {
  version: 1,
  id: 'code',
  name: 'Code',
  tagline: 'Projects, language tools, and an agent that can run them.',
  description:
    'The universe Antimatter started as: a workspace, a file tree, language tools, a terminal, ' +
    'and a conversation that can use all of them.',
  publisher: 'Execute',
  release: '1',
  entitlement: 'built-in',
  icon: 'Code2',
  documentNoun: 'project',
  page: 'environment',
  stages: [],
  // One panel because a manifest must declare at least one to parse; it is never drawn, because
  // `page` takes precedence over assembling anything.
  panels: [{ id: 'workspace', kind: 'library', title: 'Workspace', region: 'main', open: true }],
  generators: [],
};

/**
 * Movie: the first expansion.
 *
 * Six stages, and they are not a pipeline — see `movie.ts`. The order they are listed in is the
 * order most work starts in, but the panels of any stage stay reachable from any other, because
 * the actual loop is cut-then-generate-then-cut and a workbench that forbids going backwards
 * would be wrong about the work.
 */
const MOVIE: UniverseManifest = {
  version: 1,
  id: 'movie',
  name: 'Movie',
  tagline: 'Write it, board it, generate it, cut it — on one surface.',
  description:
    'A hybrid film workbench. Shots are intents that may or may not have footage yet, so the cut ' +
    'is real before anything is rendered and survives every re-generation. Bring your own ' +
    'footage, generate what is missing, or both.',
  publisher: 'Execute',
  release: '1',
  // Included for now. The licence machinery is in place so this can become `licensed` without
  // anything else in the application changing.
  entitlement: 'included',
  icon: 'Clapperboard',
  documentNoun: 'production',
  page: null,
  stages: [
    {
      id: 'quick',
      name: 'Quick',
      intent: 'Ask for one thing. No script, no shot list — just a prompt and a result.',
      panels: ['generate', 'queue'],
    },
    {
      id: 'premise',
      name: 'Premise',
      intent: 'What the film is, in your own words. Everything downstream is an attempt at this.',
      panels: ['brief', 'notes'],
    },
    {
      id: 'boards',
      name: 'Boards',
      intent: 'Beats, as cards you can shuffle before any of them costs a render.',
      panels: ['boards', 'viewer'],
    },
    {
      id: 'shots',
      name: 'Shots',
      intent: 'Turn beats into shots. A shot with no footage is still a shot.',
      panels: ['shots', 'inspector', 'viewer'],
    },
    {
      id: 'cut',
      name: 'Cut',
      intent: 'Lay out the film. Slugs play as slugs; re-generating never moves anything.',
      panels: ['timeline', 'viewer', 'shots'],
    },
    {
      id: 'finish',
      name: 'Finish',
      intent: 'Render what survived, watch the queue, and take it out.',
      panels: ['queue', 'timeline', 'viewer'],
    },
  ],
  panels: [
    // Open by default, and the first stage, because "I want one clip" is the commonest thing
    // anyone asks a video model for and should not be something you have to go and find.
    { id: 'generate', kind: 'generate', title: 'Quick generate', region: 'right', open: true },
    { id: 'brief', kind: 'brief', title: 'Brief', region: 'left', open: true },
    { id: 'boards', kind: 'boards', title: 'Storyboard', region: 'left', open: false },
    { id: 'shots', kind: 'shots', title: 'Shots', region: 'left', open: true },
    { id: 'viewer', kind: 'viewer', title: 'Viewer', region: 'main', open: true },
    { id: 'inspector', kind: 'inspector', title: 'Shot', region: 'right', open: true },
    { id: 'queue', kind: 'queue', title: 'Renders', region: 'right', open: false },
    { id: 'notes', kind: 'notes', title: 'Notes', region: 'right', open: false },
    { id: 'timeline', kind: 'timeline', title: 'Timeline', region: 'bottom', open: true },
  ],
  generators: ['wan-2-2-beholdd', 'wan-2-2-comfy', 'video-endpoint'],
};

const IMAGE: UniverseManifest = {
  version: 1,
  id: 'image',
  name: 'Image',
  tagline: 'Paint, compose, and generate on an editable canvas.',
  description: 'A layered image workbench with painting, shapes, text, imported images, and generation. ' +
    'The assistant edits the same document, and each change can be undone.',
  publisher: 'Execute',
  release: '1',
  entitlement: 'included',
  icon: 'Image',
  documentNoun: 'image',
  page: null,
  stages: [],
  panels: [{ id: 'canvas', kind: 'viewer', title: 'Canvas', region: 'main', open: true }],
  generators: [],
};

const AUDIO: UniverseManifest = {
  version: 1,
  id: 'audio',
  name: 'Audio',
  tagline: 'Arrange, mix, and generate on a multitrack timeline.',
  description: 'An audio workstation for music, sound effects, and narration. Import recordings, ' +
    'arrange editable clips, mix tracks, and generate directly into the session with the assistant.',
  publisher: 'Execute',
  release: '1',
  entitlement: 'included',
  icon: 'AudioLines',
  documentNoun: 'session',
  page: null,
  stages: [],
  panels: [{ id: 'arrangement', kind: 'timeline', title: 'Arrangement', region: 'main', open: true }],
  generators: [],
};

/**
 * 3D Studio: models, their materials, and the shaders they are drawn under.
 *
 * Declared as a universe even though its surface is a dockable side panel rather than a page.
 * That is not a contradiction — it is what the universe registry is actually for. The panel is
 * where the work happens; the universe is the bookkeeping underneath it: which document is open,
 * whether this release is entitled to the workbench at all, and the single `assertOpen` gate that
 * every handler touching a 3D document goes through. Without an entry here, 3D documents would be
 * the one kind with no enforcement point, which is exactly the inconsistency that makes a gate
 * stop being a gate.
 *
 * A side panel rather than a page because of what the work is. Judging a generated asset is a
 * thing you do *against* something — the concept art in the conversation, the brief you wrote
 * two messages ago, the note you are about to leave — and a full-screen workbench puts the chat
 * behind the viewport at the moment you most want both.
 */
const MODEL: UniverseManifest = {
  version: 1,
  id: 'model',
  name: '3D Studio',
  tagline: 'Generate, inspect, texture and shade 3D assets.',
  description:
    'A 3D workbench for game and product assets. Generate geometry from concept art, run texture ' +
    'passes over meshes you already have, swap shaders and inspect what you actually got — ' +
    'triangle counts, UV sets, missing maps — with notes anchored to the thing you are reviewing. ' +
    'The assistant edits the same document, and each change can be undone. Generation needs a ' +
    'managed local stack which the studio installs on first use, with its licences shown first.',
  publisher: 'Execute',
  release: '1',
  entitlement: 'included',
  icon: 'Box',
  documentNoun: 'model',
  page: null,
  stages: [],
  panels: [{ id: 'viewport', kind: 'viewer', title: 'Viewport', region: 'main', open: true }],
  generators: [],
};

/**
 * Heretic Ablation Studio: two evaluation reports, compared side by side.
 *
 * A companion to Heretic (https://github.com/p-e-w/heretic), the training-free language model
 * modification tool created by Philipp Emanuel Weidmann with its contributors, under
 * AGPL-3.0-or-later — its own terms, separate from this application's MIT licence. The studio
 * reuses no Heretic source; it reads evaluation reports as inert data and shows how a benign
 * model change moves accuracy, verbosity, repetition and speed, with deltas only where the
 * two reports share the settings each metric depends on.
 *
 * One panel, because the surface is a single comparison view rather than an arrangement: the
 * report cards, the metric table and the attribution all belong to one screen, and docking
 * them into regions would let someone close the half of the comparison they came for.
 */
const HERETIC_ABLATION: UniverseManifest = {
  version: 1,
  id: 'heretic-ablation',
  name: 'Heretic Ablation Studio',
  tagline: 'Compare two evaluation reports: quality, verbosity, repetition, speed.',
  description:
    'A local workspace for comparing how a benign model change moves task accuracy, repetition ' +
    'rate, response length, latency, throughput and aggregate KL divergence. Import a baseline ' +
    'and a candidate evaluation report, inspect their provenance and settings, and see deltas ' +
    'only where the two reports share the evaluation settings a metric depends on. Reports are ' +
    'read as inert data; model artifacts and inference stay outside this workflow.',
  publisher: 'Execute',
  release: '1',
  entitlement: 'included',
  icon: 'FlaskConical',
  documentNoun: 'report',
  page: null,
  stages: [],
  panels: [{ id: 'studio', kind: 'viewer', title: 'Comparison', region: 'main', open: true }],
  generators: [],
};

export const BUILT_IN_UNIVERSES: readonly UniverseManifest[] = Object.freeze([
  CODE,
  MOVIE,
  IMAGE,
  AUDIO,
  MODEL,
  HERETIC_ABLATION,
]);

/**
 * The universe the workbench opens in.
 *
 * Movie rather than Code, because Code is served by its own page: opening the Universe tab onto
 * a universe that immediately redirects somewhere else would make the tab unreachable.
 */
export const DEFAULT_UNIVERSE_ID = 'movie';

/**
 * Generator integrations available to Movie. These entries describe capabilities and model
 * metadata; they do not install weights or a runtime. Bindings point at user-configured services.
 * Image-reference upload is not wired yet, even for models that support image-to-video.
 */
export const GENERATOR_SPECS: readonly GeneratorSpec[] = Object.freeze([
  {
    id: 'wan-2-2-comfy',
    name: 'Wan 2.2 (ComfyUI)',
    kind: 'video',
    adapter: 'comfy',
    note: 'Wan 2.2 through a ComfyUI you already run. Silent output — audio is a separate pass.',
    capabilities: {
      maxWidth: 1280,
      maxHeight: 720,
      maxSeconds: 5,
      fps: 24,
      audio: false,
      imageToVideo: false,
      vramGibEstimate: 16,
    },
    weights: {
      repoId: 'Wan-AI/Wan2.2-TI2V-5B',
      revision: 'main',
      licence: 'Apache-2.0',
      licenceNote:
        'Apache-2.0. Review the upstream licence and notices before redistributing weights.',
      sizeBytes: 11_000_000_000,
    },
  },
  {
    id: 'wan-2-2-beholdd',
    name: 'Wan 2.2',
    kind: 'video',
    adapter: 'beholdd-video',
    note: 'Generate with Wan 2.2 on your Beholdd server. Beholdd manages the model and GPU; Movie keeps the renders and edits. Choose landscape or portrait at the model’s supported resolution.',
    capabilities: {
      maxWidth: 1280,
      maxHeight: 1280,
      resolutions: [{ width: 1280, height: 704 }, { width: 704, height: 1280 }],
      maxSeconds: 5,
      fps: 24,
      audio: false,
      imageToVideo: false,
      vramGibEstimate: 24,
    },
    defaults: { width: 1280, height: 704, seconds: 4, steps: 50, guidance: 5 },
    weights: {
      repoId: 'Wan-AI/Wan2.2-TI2V-5B-Diffusers',
      revision: 'b8fff7315c768468a5333511427288870b2e9635',
      licence: 'Apache-2.0',
      licenceNote:
        'Apache-2.0. Review the upstream licence and notices before redistributing weights.',
      sizeBytes: 34_201_418_400,
    },
  },
  {
    // Conservative defaults, not a capability probe: compatible servers may impose other limits.
    id: 'video-endpoint',
    name: 'Video endpoint',
    kind: 'video',
    adapter: 'openai-video',
    note: 'A hosted or local service implementing the OpenAI video API. Configure its URL, model, and credential reference.',
    capabilities: {
      maxWidth: 2048,
      maxHeight: 1152,
      maxSeconds: 15,
      fps: 25,
      audio: true,
      imageToVideo: false,
      vramGibEstimate: 0,
    },
  },
]);

export const generatorSpec = (id: string): GeneratorSpec | undefined =>
  GENERATOR_SPECS.find((spec) => spec.id === id);
