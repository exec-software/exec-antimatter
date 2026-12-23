import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { migratePrivateDirectory, migratePrivateFile, writePrivateFileAtomic } from './privateState';
import {
  DEFAULT_AUTO_CONTINUE,
  normalizeAutoContinue,
  type AutoContinueSettings,
} from './autoContinue';
import { DEFAULT_GUARDRAILS, normalizeGuardrails, type GuardrailSettings } from './guardrails';
import { DEFAULT_IMPULSE, normalizeImpulse, type ImpulseSettings } from '../api/impulse';

/**
 * Developer settings: the switches that change how a turn is run.
 *
 * Kept apart from Settings, and from a model profile, because that is what they are. A profile
 * describes a model — its window, its output ceiling, its brief. These describe Antimatter's own
 * behaviour around whatever model is answering, they are the sort of thing you turn on to get
 * through an evening's work with a smaller model, and they are the sort of thing that should be
 * easy to find and turn off again when it turns out to have been a bad idea.
 *
 * In the main process rather than the renderer, for the same reason the model choice is: this is
 * one setting per install, and it has to be readable before any window exists, because an agent
 * or a scheduled run is a turn too.
 */

/**
 * Whether a screen capture is put to the person every time.
 *
 * Every capture asks, because a display holds whatever is on it — the mail client, the password
 * manager — and that is worth an interruption. The one exception is automatic, and on some sessions
 * it cannot be reached at all: recognising one of Antimatter's own windows needs the capturer to
 * name windows, and a Wayland/PipeWire session publishes no titles — it offers one nameless window
 * and one screen. There the only capture that works is the whole display, which always asks, so a
 * model checking what it just drew asks on every look, and a GUI built over twenty iterations is
 * twenty dialogs.
 *
 * This is the person answering that question once, in advance. It applies to `screenshot` under
 * Full access and to nothing else: Ask first still asks, Read only still refuses, and a command
 * that installs packages stays a separate question — one nobody can answer before seeing it.
 */
export interface ScreenCaptureSettings {
  withoutAsking: boolean;
}

/**
 * Whether a command that reaches past the project is put to the person every time.
 *
 * Full access is permission over the project; a command line is the one tool argument that can
 * step outside it — `sudo`, the system package managers, a `pip --user` or
 * `--break-system-packages` install that lands in front of every Python program on the machine.
 * Those are put to the person by default, and the default is not paranoia: a model asked for a
 * GIMP clone once installed Pillow 12.3 machine-wide to get around a missing ImageTk.
 *
 * This is the person answering that question once, in advance, for a machine that is theirs to
 * change — a development box where `sudo` is wired to a Vault credential and every install is
 * expected. It applies to the command tools under Full access and to nothing else: Ask first
 * still asks, Read only still refuses, a screen capture is still the camera's own question, and
 * sending an image to a non-loopback vision source still asks per call, because that one is not
 * a change to this machine but a copy leaving it.
 */
export interface MachineWideSettings {
  withoutAsking: boolean;
}

/**
 * Whether Chromium may use the GPU.
 *
 * Antimatter called `app.disableHardwareAcceleration()` unconditionally, commented only "for
 * performance". On a machine whose GPU is also the inference device that is a defensible trade —
 * compositing a desktop competes with a model for the same memory bus — but it is the wrong
 * default for everyone, and it is invisible: the one thing it certainly costs is WebGL, which
 * simply does not run. A page built with it renders blank in the preview pane with no error, and
 * the only way to see your own work is to leave for a real browser.
 *
 * Chromium's switch is process-wide. There is no per-view form of it, so a preview pane that can
 * run WebGL means an application that uses the GPU, and this is the one knob for both.
 *
 * Read before the first window exists, because `disableHardwareAcceleration` has to be called
 * before the app is ready — which is also why changing it takes a restart.
 */
export interface HardwareAccelerationSettings {
  enabled: boolean;
}

/**
 * On. The preview pane is where a person looks at what they just built, and a pane that cannot
 * run WebGL cannot show them. Turn it off on a box where the GPU belongs to inference alone and
 * the desktop should not touch it.
 */
export const DEFAULT_HARDWARE_ACCELERATION: HardwareAccelerationSettings = { enabled: true };

export function normalizeHardwareAcceleration(value: unknown): HardwareAccelerationSettings {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<HardwareAccelerationSettings>;
  // Absent means on, unlike every other switch here: this one restores a capability the browser
  // engine has by default, so an older settings file predating it must not silently lose WebGL.
  return { enabled: source.enabled !== false };
}

/**
 * Experimental: keep a local, versioned copy of every file a tool is about to change.
 *
 * A carbon says why a turn did something and deliberately does not keep the data. This keeps the
 * data, so "I realised an hour later that we were wrong" has an answer that is not `git reset`.
 * Off by default and experimental because it writes to the workspace and because its guarantee is
 * deliberately rigid: with it on, a write whose prior state cannot be captured fails rather than
 * proceeding unprotected.
 *
 * It covers `write_file` and `edit_file`, which are the only tools that change a file through
 * Antimatter. It does NOT cover `run_command`, so a shell that deletes a tree still does.
 */
export interface FileHistorySettings {
  enabled: boolean;
}

/** Off. It is experimental, it writes to the project directory, and it changes how a write fails. */
export const DEFAULT_FILE_HISTORY: FileHistorySettings = { enabled: false };

export function normalizeFileHistory(value: unknown): FileHistorySettings {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<FileHistorySettings>;
  return { enabled: source.enabled === true };
}

/**
 * Experimental: a whiteboard per conversation, for planning with the model on one surface.
 *
 * Off by default because it is unfinished rather than because it is dangerous. It adds a page,
 * a per-chat document under `~/.antimatter/boards`, and tools a model can use to put objects on
 * a board. Nothing is created until it is switched on.
 */
export interface WhiteboardSettings {
  enabled: boolean;
}

/**
 * Experimental: a code graph the model queries instead of grepping.
 *
 * Off by default. It writes an index of the workspace into `.antimatter/codegraph` — roughly five
 * times the size of the source it indexes — and adds `explore_code`, which answers where a name
 * is defined, what calls it, and what imports it in one call. Turning it off deletes the index;
 * nothing is lost, because every byte of it was extracted from the workspace's own source.
 */
export interface CodeGraphSettings {
  enabled: boolean;
}

export const DEFAULT_CODE_GRAPH: CodeGraphSettings = { enabled: false };

export function normalizeCodeGraph(value: unknown): CodeGraphSettings {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<CodeGraphSettings>;
  return { enabled: source.enabled === true };
}

/**
 * Lambda, the next interface.
 *
 * Off, and not on its way to being on by default: this is the switch that lets it be developed in
 * the real application rather than in a sandbox. Lambda replaces the whole shell, so the choice is
 * read once at mount and changing it reloads the window -- two shells alive at once would both
 * believe they owned it. The way back is in Lambda's own settings, which is the same switch read
 * from the other side.
 */
export interface LambdaSettings {
  enabled: boolean;
}

export const DEFAULT_LAMBDA: LambdaSettings = { enabled: false };

export function normalizeLambda(value: unknown): LambdaSettings {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<LambdaSettings>;
  return { enabled: source.enabled === true };
}

export const DEFAULT_WHITEBOARD: WhiteboardSettings = { enabled: false };

export function normalizeWhiteboard(value: unknown): WhiteboardSettings {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<WhiteboardSettings>;
  return { enabled: source.enabled === true };
}

export interface DeveloperSettings {
  autoContinue: AutoContinueSettings;
  /** The tool-loop stop conditions; see guardrails.ts for why they are switchable at all. */
  guardrails: GuardrailSettings;
  screenCapture: ScreenCaptureSettings;
  machineWide: MachineWideSettings;
  hardwareAcceleration: HardwareAccelerationSettings;
  fileHistory: FileHistorySettings;
  whiteboard: WhiteboardSettings;
  codeGraph: CodeGraphSettings;
  lambda: LambdaSettings;
  /**
   * Experimental: a heartbeat that lets a model begin a turn itself.
   *
   * `enabled` only starts the heartbeat. It cannot queue work or say anything to anyone until
   * `mayAct` and `maySpeak` are turned on separately, because those are three different decisions
   * and only the first one is cheap to undo. See `src/api/impulse.ts`.
   */
  impulse: ImpulseSettings;
}

/**
 * On, unlike the other switches here.
 *
 * This one does not grant a capability, it removes a prompt in front of one the model already
 * has. Asked every time, a model checking the page it just wrote has to interrupt the person to
 * do it — so it stops checking, and reports work as finished that it never looked at. A wrong
 * answer delivered confidently costs more than an unprompted capture of a screen the person is
 * sitting in front of. Turn it off in Settings when that trade does not hold.
 */
export const DEFAULT_SCREEN_CAPTURE: ScreenCaptureSettings = { withoutAsking: true };

export function normalizeScreenCapture(value: unknown): ScreenCaptureSettings {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<ScreenCaptureSettings>;
  return { withoutAsking: source.withoutAsking === true };
}

/**
 * Off, unlike screen capture.
 *
 * The capture switch removes a prompt in front of something that reads; this one removes a prompt
 * in front of something that writes, outside the project, where no later edit undoes it. A fresh
 * install should ask. Someone who wants it on knows why.
 */
export const DEFAULT_MACHINE_WIDE: MachineWideSettings = { withoutAsking: false };

export function normalizeMachineWide(value: unknown): MachineWideSettings {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<MachineWideSettings>;
  return { withoutAsking: source.withoutAsking === true };
}

interface StoreFile extends DeveloperSettings {
  version: 1;
}

export const DEFAULT_DEVELOPER_SETTINGS: DeveloperSettings = {
  autoContinue: DEFAULT_AUTO_CONTINUE,
  guardrails: DEFAULT_GUARDRAILS,
  screenCapture: DEFAULT_SCREEN_CAPTURE,
  machineWide: DEFAULT_MACHINE_WIDE,
  hardwareAcceleration: DEFAULT_HARDWARE_ACCELERATION,
  fileHistory: DEFAULT_FILE_HISTORY,
  whiteboard: DEFAULT_WHITEBOARD,
  codeGraph: DEFAULT_CODE_GRAPH,
  lambda: DEFAULT_LAMBDA,
  impulse: DEFAULT_IMPULSE,
};

/** Electron owns the real userData path; main sets it once at startup. */
let configPath = join(homedir(), '.antimatter', 'developer.json');
let cache: DeveloperSettings | null = null;

export const useConfigPath = (path: string): void => {
  configPath = path;
  cache = null;
};

export function normalize(value: unknown): DeveloperSettings {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<DeveloperSettings>;
  return {
    autoContinue: normalizeAutoContinue(source.autoContinue),
    guardrails: normalizeGuardrails(source.guardrails),
    screenCapture: normalizeScreenCapture(source.screenCapture),
    machineWide: normalizeMachineWide(source.machineWide),
    hardwareAcceleration: normalizeHardwareAcceleration(source.hardwareAcceleration),
    fileHistory: normalizeFileHistory(source.fileHistory),
    whiteboard: normalizeWhiteboard(source.whiteboard),
    codeGraph: normalizeCodeGraph(source.codeGraph),
    /*
      The interface was called Hazmat until it was named Lambda, and somebody who turned it on
      under the old name has `hazmat` in their settings file. Reading that as a fallback is the
      whole migration: a rename must never be the reason an interface somebody chose goes away,
      and the alternative -- they open the app and their interface is simply gone, with no error
      and nothing to search for -- is the worst kind of regression to diagnose.
    */
    lambda: normalizeLambda(source.lambda ?? (source as { hazmat?: unknown }).hazmat),
    impulse: normalizeImpulse(source.impulse),
  };
}

export function read(): DeveloperSettings {
  if (cache) return cache;
  const ownsDirectory = migratePrivateDirectory(dirname(configPath));
  if (!existsSync(configPath)) return (cache = DEFAULT_DEVELOPER_SETTINGS);
  if (ownsDirectory) migratePrivateFile(configPath);
  try {
    const parsed = JSON.parse(readFileSync(configPath, 'utf8')) as Partial<StoreFile> | null;
    cache = parsed?.version === 1 ? normalize(parsed) : DEFAULT_DEVELOPER_SETTINGS;
  } catch (error) {
    // A setting nobody can read is a setting that is off, which is the safe reading of every one
    // of these: the default behaviour is what Antimatter does without being asked.
    console.error('[developer] unreadable settings, using defaults:', error);
    cache = DEFAULT_DEVELOPER_SETTINGS;
  }
  return cache;
}

export function save(next: unknown): DeveloperSettings {
  const settings = normalize(next);
  const file: StoreFile = { version: 1, ...settings };
  writePrivateFileAtomic(configPath, `${JSON.stringify(file, null, 2)}\n`);
  cache = settings;
  return settings;
}
