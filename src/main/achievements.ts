/**
 * Achievements, kept in main because the window must not be able to read what it has not earned.
 *
 * The catalogue lives here and never crosses the bridge whole. `view()` builds the window's copy
 * and a locked entry is reduced to a slot number and a series on the way out, so "hidden until
 * found" is a property of the wire format rather than a promise the renderer keeps. A curious
 * person reads this file instead, which is a fair trade: they had to decide to.
 *
 * Unlocks are recorded with the time and never removed. Re-earning is not a thing, and a
 * counter that goes backwards — a conversation deleted, a project closed — does not take a tile
 * away. A trophy you can lose is a chore.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ACHIEVEMENT_COUNTERS, EMPTY_ACHIEVEMENTS_VIEW,
  type AchievementCounter, type AchievementReward, type AchievementSeries,
  type AchievementTile, type AchievementsView,
} from '../api/achievements';

interface Definition {
  id: string;
  series: AchievementSeries;
  name: string;
  /** Past tense. It is only ever read after the fact. */
  description: string;
  icon: string;
  reward: AchievementReward;
  counter: AchievementCounter;
  /** Hitting this value, or passing it, lights the tile. */
  at: number;
}

/**
 * The order here is the order of the grid, and a tile's slot is its index — so inserting one in
 * the middle renumbers the slots after it. That is only cosmetic (slots are not stored), but it
 * does mean an existing player's unlit tiles shuffle, so append rather than insert when you can.
 *
 * Three of these have no call site yet -- green-build, trusted-hand and untangled, whose
 * counters are builds.run, tools.approved and conflicts.resolved. Their tiles are reachable the
 * moment someone calls `record` from those paths, and until then they read exactly like an
 * unfound one, which is the only reason it is tolerable to ship them dark. Wire them before
 * adding anything new here.
 *
 * Breadth first: eight of these ten are "you have now used this part of the application", which
 * is the tutorial doing its work. Only two are about persistence, and both are long enough that
 * nobody games them by accident.
 */
const CATALOGUE: readonly Definition[] = [
  { id: 'first-light', series: 'groundwork', name: 'First Light', description: 'Opened a conversation and said something to it.', icon: 'Sunrise', reward: { kind: 'badge', name: 'First Light' }, counter: 'messages.sent', at: 1 },
  { id: 'library-card', series: 'groundwork', name: 'Library Card', description: 'Went looking in the Model Library.', icon: 'Library', reward: { kind: 'badge', name: 'Library Card' }, counter: 'library.opened', at: 1 },
  { id: 'on-the-board', series: 'groundwork', name: 'On the Board', description: 'Planned something on a whiteboard instead of in prose.', icon: 'Presentation', reward: { kind: 'badge', name: 'On the Board' }, counter: 'whiteboard.opened', at: 1 },
  { id: 'house-style', series: 'groundwork', name: 'House Style', description: 'Made the window look like your own.', icon: 'Palette', reward: { kind: 'badge', name: 'House Style' }, counter: 'themes.applied', at: 1 },

  { id: 'green-build', series: 'craft', name: 'Green Build', description: 'Ran a build from inside the editor.', icon: 'Hammer', reward: { kind: 'theme', id: 'reactor', name: 'Reactor' }, counter: 'builds.run', at: 1 },
  { id: 'trusted-hand', series: 'craft', name: 'Trusted Hand', description: 'Read a tool call and let it through.', icon: 'ShieldCheck', reward: { kind: 'badge', name: 'Trusted Hand' }, counter: 'tools.approved', at: 1 },
  { id: 'untangled', series: 'craft', name: 'Untangled', description: 'Took two versions of the same thing and made one.', icon: 'GitMerge', reward: { kind: 'badge', name: 'Untangled' }, counter: 'conflicts.resolved', at: 1 },
  { id: 'many-rooms', series: 'craft', name: 'Many Rooms', description: 'Pointed a conversation at a project folder ten times.', icon: 'FolderTree', reward: { kind: 'theme', id: 'graphite', name: 'Graphite' }, counter: 'projects.opened', at: 10 },

  { id: 'thousand-exchanges', series: 'persistence', name: 'A Thousand Exchanges', description: 'A thousand messages in. This one takes a while.', icon: 'MessagesSquare', reward: { kind: 'avatarSkin', id: 'atoma', name: 'Atoma' }, counter: 'messages.sent', at: 1000 },
  { id: 'spin-cycle', series: 'curiosity', name: 'Spin Cycle', description: 'Span something far faster than anyone needed to.', icon: 'RotateCw', reward: { kind: 'avatarSkin', id: 'scram', name: 'SCRAM' }, counter: 'dial.spun', at: 20 },
];

export const total = (): number => CATALOGUE.length;

interface Stored {
  version: 1;
  counters: Partial<Record<AchievementCounter, number>>;
  unlocked: Record<string, string>;
}

const blank = (): Stored => ({ version: 1, counters: {}, unlocked: {} });
let location = '';
let state: Stored = blank();

const known = new Set<string>(ACHIEVEMENT_COUNTERS);
const ids = new Set(CATALOGUE.map((entry) => entry.id));

/** A corrupt or hand-edited file loses progress rather than breaking startup. */
function read(): Stored {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(location, 'utf8'));
    if (!raw || typeof raw !== 'object') return blank();
    const input = raw as Partial<Stored>;
    const counters: Stored['counters'] = {};
    for (const [key, value] of Object.entries(input.counters ?? {})) {
      if (known.has(key) && typeof value === 'number' && Number.isFinite(value) && value > 0) {
        counters[key as AchievementCounter] = Math.floor(value);
      }
    }
    const unlocked: Stored['unlocked'] = {};
    for (const [key, value] of Object.entries(input.unlocked ?? {})) {
      // Drop unlocks for ids the catalogue no longer has, so a removed tile cannot haunt the grid.
      if (ids.has(key) && typeof value === 'string') unlocked[key] = value;
    }
    return { version: 1, counters, unlocked };
  } catch {
    return blank();
  }
}

function write(): void {
  if (!location) return;
  fs.mkdirSync(path.dirname(location), { recursive: true });
  const temporary = `${location}.${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temporary, location);
}

export function open(file: string): void {
  location = file;
  state = read();
}

export const storeLocation = (): string => location;

const tileFor = (entry: Definition, slot: number): AchievementTile => {
  const at = state.unlocked[entry.id];
  if (!at) return { state: 'locked', slot, series: entry.series };
  return {
    state: 'unlocked', slot, series: entry.series, id: entry.id, name: entry.name,
    description: entry.description, icon: entry.icon, reward: entry.reward, at,
  };
};

export function view(): AchievementsView {
  if (!location) return EMPTY_ACHIEVEMENTS_VIEW;
  const tiles = CATALOGUE.map(tileFor);
  return {
    version: 1,
    tiles,
    unlocked: tiles.filter((tile) => tile.state === 'unlocked').length,
    total: CATALOGUE.length,
    rewards: rewards(),
  };
}

/** Cosmetics earned, for the theme list and the avatar picker to offer. */
export function rewards(): AchievementReward[] {
  return CATALOGUE.filter((entry) => state.unlocked[entry.id]).map((entry) => entry.reward);
}

export const hasReward = (kind: AchievementReward['kind'], id: string): boolean =>
  rewards().some((reward) => reward.kind === kind && 'id' in reward && reward.id === id);

/**
 * Count something and return whatever it lit.
 *
 * Returns the newly unlocked tiles so the caller can announce each exactly once. Nothing is
 * announced from in here, because main does not know whether a window is up yet.
 */
export function record(counter: unknown, amount: unknown = 1): AchievementTile[] {
  if (!location || typeof counter !== 'string' || !known.has(counter)) return [];
  const step = typeof amount === 'number' && Number.isFinite(amount) ? Math.floor(amount) : 1;
  if (step <= 0) return [];
  const key = counter as AchievementCounter;
  const next = (state.counters[key] ?? 0) + step;
  state.counters[key] = next;

  const fired: AchievementTile[] = [];
  CATALOGUE.forEach((entry, slot) => {
    if (entry.counter !== key || state.unlocked[entry.id] || next < entry.at) return;
    state.unlocked[entry.id] = new Date().toISOString();
    fired.push(tileFor(entry, slot));
  });
  write();
  return fired;
}

/** Testing seam: the counters as they stand, which the window is never given. */
export const counters = (): Stored['counters'] => ({ ...state.counters });
