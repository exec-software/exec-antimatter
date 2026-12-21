/**
 * The Nib workspace manifest: how an engine checkout describes its own build pipeline.
 *
 * Antimatter does not know that Nibz is a survival game, that Heroos builds its Matrix through
 * `devel/build-heroos.sh`, or that the engine binary is called `nib.linuxbsd.editor.x86_64`. The
 * engine declares all of it in `nib.workspace.nildata` at its root, and this module is the only
 * place that decides what such a declaration may say.
 *
 * That split is deliberate and it is the same one Unreal uses: UnrealVS ships with the engine and
 * knows about UBT, while Visual Studio knows only how to host an extension. Here the engine owns
 * the target list and the commands; Antimatter owns the panel, the scheduling and the reporting.
 * Adding an eighth game is an edit in the engine repository and no change here at all.
 *
 * Two rules shape everything below:
 *
 * - **Commands are argument arrays, never shell strings.** The local-plugin format already makes
 *   this choice and for the same reason: a declared string gets concatenated with a path one day,
 *   and the path has a space or a semicolon in it.
 * - **Every path is relative to the workspace root and must stay inside it.** A manifest is a file
 *   in a repository that may have been cloned from anywhere, and `../../../etc` is a path.
 *
 * The commands themselves are trusted: this manifest declares build scripts that the person is
 * about to run, so the manifest's authority is the repository's authority. That is the same
 * standing a `Makefile` has. It is not a sandbox, and the panel never runs anything unasked.
 */

import {
  NilDataError, nilBoolean, nilInteger, nilItems, nilMember, nilOptionalText, nilText, nilTextArray,
  parseNilData, type NilValue,
} from './nildata';

export const WORKSPACE_MANIFEST = 'nib.workspace.nildata';
export const WORKSPACE_SCHEMA = 'nib.workspace.v1';

/** What a launch does, which decides how the panel offers it and what it warns about. */
export const LAUNCH_KINDS = ['editor', 'client', 'server', 'check', 'profile', 'tool'] as const;
export type LaunchKind = (typeof LAUNCH_KINDS)[number];

export const SEVERITIES = ['error', 'warning'] as const;
export type DiagnosticSeverity = (typeof SEVERITIES)[number];

/** A knob a stage exposes, surfaced as a field rather than as something to remember. */
export interface StageOption {
  /** An environment variable name, so `JOBS` reaches the script the way its author expects. */
  name: string;
  label: string;
  /** Inclusive integer range; a free-text option would be a command injection with extra steps. */
  minimum: number;
  maximum: number;
  value: number;
}

export interface PipelineStage {
  id: string;
  label: string;
  description: string;
  /** argv. The first element is resolved against the workspace root when it is relative. */
  command: string[];
  /** Relative to the workspace root; defaults to the root itself. */
  cwd: string;
  /** Artifacts this stage writes. Their absence means it has never run. */
  produces: string[];
  /** Files and directories whose change makes `produces` stale. */
  watches: string[];
  /** Stage ids that must be fresh first, shared ones included. */
  requires: string[];
  /** Free text such as "1-3 min". Shown so a 40-minute build is never a surprise. */
  estimate: string;
  options: StageOption[];
}

export interface LaunchConfiguration {
  id: string;
  label: string;
  description: string;
  kind: LaunchKind;
  command: string[];
  cwd: string;
  /** Whether the panel offers a free-text argument field, as UnrealVS does for its own. */
  acceptsArguments: boolean;
}

export interface DiagnosticPattern {
  id: string;
  severity: DiagnosticSeverity;
  /** A JavaScript regular expression source, applied per output line. */
  pattern: string;
  /** 1-based capture group indices; 0 means the field is not captured. */
  file: number;
  line: number;
  column: number;
  message: number;
  /**
   * Prefixed to the captured file, for a tool that prints paths relative to its own root.
   *
   * The engine reports `at: add_child (scene/main/node.cpp:1529)` — relative to `engine/`, not to
   * the workspace. Without this those locations resolve to nothing and the most useful diagnostic
   * of all, the one from a crash during a smoke test, is the one you cannot click.
   */
  base: string;
}

export interface EngineTarget {
  id: string;
  name: string;
  description: string;
  /** Relative to the workspace root. */
  directory: string;
  /** Relative to `directory`. Read for the rolling version, e.g. `v44`. */
  versionFile: string | null;
  /** argv for the gate that refuses a build until the version has been advanced. */
  versionGate: string[] | null;
  /** Relative to `directory`; hands Antimatter's existing NIL layer the right project. */
  nilProject: string | null;
  /** Relative to `directory`; the engine project this target runs as. */
  engineProject: string | null;
  stages: PipelineStage[];
  launches: LaunchConfiguration[];
}

export interface EngineWorkspace {
  schema: typeof WORKSPACE_SCHEMA;
  /** Absolute, canonical. */
  root: string;
  manifestPath: string;
  name: string;
  description: string;
  /** Stages shared by every target, such as the engine build itself. */
  shared: PipelineStage[];
  targets: EngineTarget[];
  diagnostics: DiagnosticPattern[];
}

/* -------------------------------------------------------------------------- validation */

const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const ENV_NAME = /^[A-Z][A-Z0-9_]{0,31}$/;

const LIMITS = {
  targets: 32,
  stages: 16,
  launches: 24,
  diagnostics: 32,
  commandLength: 32,
  paths: 32,
  options: 8,
  /** A pattern is applied to every output line of a long build; keep it short enough to read. */
  patternLength: 512,
  text: 400,
};

const identifier = (value: string, label: string): string => {
  if (!ID.test(value)) {
    throw new NilDataError(`${label} must be lowercase letters, digits and dashes, up to 48 characters.`, 0);
  }
  return value;
};

const shortText = (value: string, label: string): string => {
  if (value.length > LIMITS.text) throw new NilDataError(`${label} must be ${LIMITS.text} characters or fewer.`, 0);
  return value;
};

/**
 * A workspace-relative path.
 *
 * Checked as a string here and canonicalised against the real filesystem by the main process,
 * which is the only side that can resolve a symlink. Both checks are needed: this one rejects
 * the obvious `../` and absolute forms before they are ever joined to anything.
 */
export function relativePath(value: string, label: string): string {
  if (!value || value.length > 1024 || value.includes('\0')) throw new NilDataError(`${label} must be a path.`, 0);
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value) || value.startsWith('\\\\')) {
    throw new NilDataError(`${label} must be relative to the workspace, not absolute.`, 0);
  }
  const parts = value.split(/[/\\]/);
  if (parts.some((part) => part === '..')) throw new NilDataError(`${label} must stay inside the workspace.`, 0);
  return parts.filter((part) => part !== '.' && part !== '').join('/');
}

function readCommand(value: NilValue | null, label: string): string[] {
  const parts = nilTextArray(value, label);
  if (parts.length === 0) throw new NilDataError(`${label} must name a program.`, 0);
  if (parts.length > LIMITS.commandLength) throw new NilDataError(`${label} may hold up to ${LIMITS.commandLength} arguments.`, 0);
  for (const [index, part] of parts.entries()) {
    if (!part || part.length > 1024 || part.includes('\0')) throw new NilDataError(`${label}[${index}] is not a valid argument.`, 0);
  }
  // Only the program is a path; arguments are passed through as written.
  relativePath(parts[0], `${label}[0]`);
  return parts;
}

function readPaths(value: NilValue | null, label: string): string[] {
  const paths = nilTextArray(value, label);
  if (paths.length > LIMITS.paths) throw new NilDataError(`${label} may hold up to ${LIMITS.paths} paths.`, 0);
  return paths.map((path, index) => relativePath(path, `${label}[${index}]`));
}

function readOptions(value: NilValue | null, label: string): StageOption[] {
  if (!value) return [];
  const items = nilItems(value, label);
  if (items.length > LIMITS.options) throw new NilDataError(`${label} may declare up to ${LIMITS.options} options.`, 0);
  return items.map((item, index) => {
    const where = `${label}[${index}]`;
    const name = nilText(nilMember(item, 'name'), `${where}.name`);
    if (!ENV_NAME.test(name)) throw new NilDataError(`${where}.name must be an environment variable name such as JOBS.`, 0);
    const minimum = nilInteger(nilMember(item, 'minimum'), `${where}.minimum`, 1);
    const maximum = nilInteger(nilMember(item, 'maximum'), `${where}.maximum`, 16);
    const fallback = nilInteger(nilMember(item, 'value'), `${where}.value`, minimum);
    if (minimum < 0 || maximum < minimum || maximum > 1024) throw new NilDataError(`${where} declares an impossible range.`, 0);
    if (fallback < minimum || fallback > maximum) throw new NilDataError(`${where}.value is outside its own range.`, 0);
    return {
      name,
      label: shortText(nilOptionalText(nilMember(item, 'label'), `${where}.label`) ?? name, `${where}.label`),
      minimum, maximum, value: fallback,
    };
  });
}

function readStage(item: NilValue, where: string): PipelineStage {
  const id = identifier(nilText(nilMember(item, 'id'), `${where}.id`), `${where}.id`);
  return {
    id,
    label: shortText(nilOptionalText(nilMember(item, 'label'), `${where}.label`) ?? id, `${where}.label`),
    description: shortText(nilOptionalText(nilMember(item, 'description'), `${where}.description`) ?? '', `${where}.description`),
    command: readCommand(nilMember(item, 'command'), `${where}.command`),
    cwd: nilMember(item, 'cwd') ? relativePath(nilText(nilMember(item, 'cwd'), `${where}.cwd`), `${where}.cwd`) : '',
    produces: readPaths(nilMember(item, 'produces'), `${where}.produces`),
    watches: readPaths(nilMember(item, 'watches'), `${where}.watches`),
    requires: nilTextArray(nilMember(item, 'requires'), `${where}.requires`)
      .map((value, index) => identifier(value, `${where}.requires[${index}]`)),
    estimate: shortText(nilOptionalText(nilMember(item, 'estimate'), `${where}.estimate`) ?? '', `${where}.estimate`),
    options: readOptions(nilMember(item, 'options'), `${where}.options`),
  };
}

function readStages(value: NilValue | null, where: string): PipelineStage[] {
  if (!value) return [];
  const items = nilItems(value, where);
  if (items.length > LIMITS.stages) throw new NilDataError(`${where} may declare up to ${LIMITS.stages} stages.`, 0);
  const stages = items.map((item, index) => readStage(item, `${where}[${index}]`));
  const seen = new Set<string>();
  for (const stage of stages) {
    if (seen.has(stage.id)) throw new NilDataError(`${where} declares stage "${stage.id}" twice.`, 0);
    seen.add(stage.id);
  }
  return stages;
}

function readLaunch(item: NilValue, where: string): LaunchConfiguration {
  const id = identifier(nilText(nilMember(item, 'id'), `${where}.id`), `${where}.id`);
  const kind = nilOptionalText(nilMember(item, 'kind'), `${where}.kind`) ?? 'client';
  if (!(LAUNCH_KINDS as readonly string[]).includes(kind)) {
    throw new NilDataError(`${where}.kind must be one of ${LAUNCH_KINDS.join(', ')}.`, 0);
  }
  return {
    id,
    label: shortText(nilOptionalText(nilMember(item, 'label'), `${where}.label`) ?? id, `${where}.label`),
    description: shortText(nilOptionalText(nilMember(item, 'description'), `${where}.description`) ?? '', `${where}.description`),
    kind: kind as LaunchKind,
    command: readCommand(nilMember(item, 'command'), `${where}.command`),
    cwd: nilMember(item, 'cwd') ? relativePath(nilText(nilMember(item, 'cwd'), `${where}.cwd`), `${where}.cwd`) : '',
    acceptsArguments: nilBoolean(nilMember(item, 'acceptsArguments'), `${where}.acceptsArguments`, false),
  };
}

/**
 * Compile a declared pattern, and refuse one that is not a usable regular expression.
 *
 * The pattern is applied to every line a long build prints, so a mistake here is noticed as the
 * panel going quiet rather than as an error. Compiling at load time turns that into a refusal
 * naming the pattern.
 */
function readDiagnostic(item: NilValue, where: string): DiagnosticPattern {
  const id = identifier(nilText(nilMember(item, 'id'), `${where}.id`), `${where}.id`);
  const severity = nilOptionalText(nilMember(item, 'severity'), `${where}.severity`) ?? 'error';
  if (!(SEVERITIES as readonly string[]).includes(severity)) {
    throw new NilDataError(`${where}.severity must be error or warning.`, 0);
  }
  const pattern = nilText(nilMember(item, 'pattern'), `${where}.pattern`);
  if (pattern.length > LIMITS.patternLength) throw new NilDataError(`${where}.pattern must be ${LIMITS.patternLength} characters or fewer.`, 0);
  let groups = 0;
  try {
    // The capture count comes from the engine's own behaviour on an empty match attempt.
    groups = new RegExp(`${pattern}|`).exec('')!.length - 1;
  } catch {
    throw new NilDataError(`${where}.pattern is not a valid regular expression.`, 0);
  }
  const group = (name: 'file' | 'line' | 'column' | 'message', fallback: number): number => {
    const value = nilInteger(nilMember(item, name), `${where}.${name}`, fallback);
    if (value < 0 || value > groups) throw new NilDataError(`${where}.${name} refers to capture group ${value}, and the pattern has ${groups}.`, 0);
    return value;
  };
  const base = nilMember(item, 'base')
    ? relativePath(nilText(nilMember(item, 'base'), `${where}.base`), `${where}.base`)
    : '';
  if (base && group('file', 0) === 0) throw new NilDataError(`${where}.base has nothing to prefix: the pattern captures no file.`, 0);
  return {
    id, severity: severity as DiagnosticSeverity, pattern, base,
    file: group('file', 0), line: group('line', 0), column: group('column', 0), message: group('message', 0),
  };
}

function readTarget(item: NilValue, where: string): EngineTarget {
  const id = identifier(nilText(nilMember(item, 'id'), `${where}.id`), `${where}.id`);
  const launchValue = nilMember(item, 'launches');
  const launchItems = launchValue ? nilItems(launchValue, `${where}.launches`) : [];
  if (launchItems.length > LIMITS.launches) throw new NilDataError(`${where}.launches may declare up to ${LIMITS.launches} entries.`, 0);
  const launches = launchItems.map((launch, index) => readLaunch(launch, `${where}.launches[${index}]`));
  const seen = new Set<string>();
  for (const launch of launches) {
    if (seen.has(launch.id)) throw new NilDataError(`${where}.launches declares "${launch.id}" twice.`, 0);
    seen.add(launch.id);
  }
  return {
    id,
    name: shortText(nilOptionalText(nilMember(item, 'name'), `${where}.name`) ?? id, `${where}.name`),
    description: shortText(nilOptionalText(nilMember(item, 'description'), `${where}.description`) ?? '', `${where}.description`),
    directory: relativePath(nilText(nilMember(item, 'directory'), `${where}.directory`), `${where}.directory`),
    versionFile: nilMember(item, 'versionFile')
      ? relativePath(nilText(nilMember(item, 'versionFile'), `${where}.versionFile`), `${where}.versionFile`) : null,
    versionGate: nilMember(item, 'versionGate') ? readCommand(nilMember(item, 'versionGate'), `${where}.versionGate`) : null,
    nilProject: nilMember(item, 'nilProject')
      ? relativePath(nilText(nilMember(item, 'nilProject'), `${where}.nilProject`), `${where}.nilProject`) : null,
    engineProject: nilMember(item, 'engineProject')
      ? relativePath(nilText(nilMember(item, 'engineProject'), `${where}.engineProject`), `${where}.engineProject`) : null,
    stages: readStages(nilMember(item, 'stages'), `${where}.stages`),
    launches,
  };
}

/**
 * Read a manifest's text into a validated workspace.
 *
 * `root` and `manifestPath` are supplied by the caller because only the main process can
 * canonicalise them; this function is pure so the contract can be tested without a filesystem.
 */
export function parseEngineWorkspace(source: string, root: string, manifestPath: string): EngineWorkspace {
  const document = parseNilData(source);
  const schema = nilText(nilMember(document, 'schema'), 'schema');
  if (schema !== WORKSPACE_SCHEMA) {
    throw new NilDataError(`This manifest declares schema "${schema}"; Antimatter reads ${WORKSPACE_SCHEMA}.`, 0);
  }

  const shared = readStages(nilMember(document, 'shared'), 'shared');
  const targetItems = nilItems(nilMember(document, 'targets'), 'targets');
  if (targetItems.length === 0) throw new NilDataError('A workspace must declare at least one target.', 0);
  if (targetItems.length > LIMITS.targets) throw new NilDataError(`A workspace may declare up to ${LIMITS.targets} targets.`, 0);
  const targets = targetItems.map((item, index) => readTarget(item, `targets[${index}]`));

  const ids = new Set<string>();
  for (const target of targets) {
    if (ids.has(target.id)) throw new NilDataError(`Target "${target.id}" is declared twice.`, 0);
    ids.add(target.id);
  }

  const diagnosticValue = nilMember(document, 'diagnostics');
  const diagnosticItems = diagnosticValue ? nilItems(diagnosticValue, 'diagnostics') : [];
  if (diagnosticItems.length > LIMITS.diagnostics) throw new NilDataError(`A workspace may declare up to ${LIMITS.diagnostics} diagnostic patterns.`, 0);
  const diagnostics = diagnosticItems.map((item, index) => readDiagnostic(item, `diagnostics[${index}]`));

  const workspace: EngineWorkspace = {
    schema: WORKSPACE_SCHEMA,
    root,
    manifestPath,
    name: shortText(nilOptionalText(nilMember(document, 'name'), 'name') ?? 'Engine', 'name'),
    description: shortText(nilOptionalText(nilMember(document, 'description'), 'description') ?? '', 'description'),
    shared,
    targets,
    diagnostics,
  };

  /*
   * Every `requires` must name a stage that exists, or the panel would offer a build whose
   * prerequisite can never go green. Resolved after both lists are read, because a target stage
   * is allowed to require a shared one — that is how every game depends on the engine build.
   */
  for (const target of targets) {
    const reachable = new Set([...shared.map((stage) => stage.id), ...target.stages.map((stage) => stage.id)]);
    for (const stage of target.stages) {
      for (const need of stage.requires) {
        if (!reachable.has(need)) {
          throw new NilDataError(`Target "${target.id}" stage "${stage.id}" requires "${need}", which no stage declares.`, 0);
        }
      }
    }
    for (const stage of shared) {
      for (const need of stage.requires) {
        if (!shared.some((other) => other.id === need)) {
          throw new NilDataError(`Shared stage "${stage.id}" requires "${need}", which is not a shared stage.`, 0);
        }
      }
    }
  }

  // A cycle would make ordering impossible, and it is easy to write across three edits.
  for (const target of targets) {
    const all = new Map([...shared, ...target.stages].map((stage) => [stage.id, stage]));
    const visiting = new Set<string>();
    const done = new Set<string>();
    const visit = (id: string, trail: string[]): void => {
      if (done.has(id)) return;
      if (visiting.has(id)) throw new NilDataError(`Target "${target.id}" has a stage cycle: ${[...trail, id].join(' → ')}.`, 0);
      visiting.add(id);
      for (const need of all.get(id)?.requires ?? []) visit(need, [...trail, id]);
      visiting.delete(id);
      done.add(id);
    };
    for (const id of all.keys()) visit(id, []);
  }

  return workspace;
}

/* --------------------------------------------------------------------------- live state */

/** How a stage's artifacts stand against its sources. */
export type Freshness = 'fresh' | 'stale' | 'missing' | 'unknown';

export interface StageState {
  stageId: string;
  freshness: Freshness;
  /** Why: the newest watched file for `stale`, the absent artifact for `missing`. */
  reason: string;
  /** ISO, or null when nothing has been produced. */
  builtAt: string | null;
  /** Stage ids that are not fresh and must run first. */
  blockedBy: string[];
}

export interface VersionState {
  /** The file's contents, trimmed — `v44`. */
  version: string | null;
  /** Whether the declared gate passes. `null` when no gate is declared or it has not been run. */
  gate: 'pass' | 'fail' | 'unknown';
  detail: string;
}

export interface TargetState {
  targetId: string;
  version: VersionState;
  stages: StageState[];
  /** Resolved absolute path, present only when the declared directory really exists. */
  directory: string | null;
  nilProject: string | null;
}

export type RunPhase = 'idle' | 'running' | 'done' | 'failed' | 'cancelled';

export interface RunDiagnostic {
  severity: DiagnosticSeverity;
  /** Workspace-relative where the pattern captured one, otherwise null. */
  file: string | null;
  line: number | null;
  column: number | null;
  message: string;
  /** The output line it was found in, for when the capture is not the whole story. */
  raw: string;
}

export interface PipelineRun {
  id: string;
  targetId: string;
  /** A stage id, or a launch id prefixed `launch:`. */
  what: string;
  label: string;
  phase: RunPhase;
  startedAt: string;
  finishedAt: string | null;
  exitCode: number | null;
  /** Ring-buffered; `outputTruncated` says whether earlier lines were dropped. */
  output: string[];
  outputTruncated: boolean;
  diagnostics: RunDiagnostic[];
  error: string | null;
}

export interface PipelineState {
  /** At most one runs at a time: these builds compete for the same cores and output trees. */
  active: PipelineRun | null;
  recent: PipelineRun[];
  /** Why starting is refused right now, if it is. */
  blocked: string | null;
}

export const OUTPUT_LIMIT = 2000;
export const RECENT_LIMIT = 10;

/** Freshness, in words, for the panel and for an agent reading the state. */
export function describeFreshness(state: StageState): string {
  switch (state.freshness) {
    case 'fresh': return `Up to date${state.builtAt ? ` (built ${state.builtAt})` : ''}.`;
    case 'stale': return `Out of date: ${state.reason}`;
    case 'missing': return `Never built: ${state.reason}`;
    default: return state.reason || 'Nothing declared to judge this by.';
  }
}

/**
 * Order the stages a request implies, prerequisites first.
 *
 * Returned rather than run: the caller decides whether to run the whole chain or to report that a
 * prerequisite is stale and stop. Both are legitimate and the panel offers both.
 */
export function stageOrder(workspace: EngineWorkspace, target: EngineTarget, stageId: string): PipelineStage[] {
  const all = new Map([...workspace.shared, ...target.stages].map((stage) => [stage.id, stage]));
  const ordered: PipelineStage[] = [];
  const seen = new Set<string>();
  const visit = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    const stage = all.get(id);
    if (!stage) return;
    for (const need of stage.requires) visit(need);
    ordered.push(stage);
  };
  visit(stageId);
  return ordered;
}

export const findTarget = (workspace: EngineWorkspace, id: string): EngineTarget | null =>
  workspace.targets.find((target) => target.id === id) ?? null;

export const findStage = (workspace: EngineWorkspace, target: EngineTarget, id: string): PipelineStage | null =>
  target.stages.find((stage) => stage.id === id) ?? workspace.shared.find((stage) => stage.id === id) ?? null;
