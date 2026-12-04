/**
 * Achievements — cosmetic unlocks, hidden until they fire.
 *
 * The model is a game's unlock grid rather than a checklist: you are shown how many there are and
 * nothing about what they want, and finding one is the event. That shape is what makes the idea
 * safe as well as fun. A visible "send 1000 messages" would be an instruction to spend somebody
 * else's money on a metered provider; an unlit tile cannot ask for anything. Reading the source
 * spoils it, and that is fine — someone who goes looking has decided to, and no amount of
 * indirection stops them.
 *
 * Two rules the catalogue may not break:
 *
 *   Rewards are cosmetic. A palette or a skin is a trophy. A gated feature is a paywall nobody
 *   meant to build, and the moment one exists the grid stops being a game and starts being a
 *   licence check.
 *
 *   Criteria reward breadth, not volume. "Used the whiteboard" teaches the application; "sent a
 *   thousand messages" teaches nothing and bills for the lesson. Counters exist because a couple
 *   of the long-tail ones are genuinely about persistence, not because volume is the point.
 *
 * The locked view is redacted in main, not in the renderer: see `AchievementTile`. The window is
 * sent a slot number and a series, and that is all it could leak to a curious user with devtools
 * open.
 */

/** A counter the main process keeps. Names are events that happened, not features that exist. */
export const ACHIEVEMENT_COUNTERS = [
  'messages.sent',
  'conversations.started',
  'projects.opened',
  'tools.approved',
  'builds.run',
  'whiteboard.opened',
  'themes.applied',
  'models.switched',
  'library.opened',
  'conflicts.resolved',
  'dial.spun',
] as const;
export type AchievementCounter = typeof ACHIEVEMENT_COUNTERS[number];

/**
 * What an unlock hands over. `badge` is deliberately the dull one: not every tile needs to change
 * the application's appearance, and a grid where every entry repaints the window is exhausting.
 */
export type AchievementReward =
  | { kind: 'theme'; id: string; name: string }
  | { kind: 'avatarSkin'; id: string; name: string }
  | { kind: 'badge'; name: string };

/** The series a tile belongs to. Enough structure for a grid with headings; no hint of criteria. */
export const ACHIEVEMENT_SERIES = ['groundwork', 'craft', 'persistence', 'curiosity'] as const;
export type AchievementSeries = typeof ACHIEVEMENT_SERIES[number];

export const SERIES_TITLES: Record<AchievementSeries, string> = {
  groundwork: 'Groundwork',
  craft: 'Craft',
  persistence: 'Persistence',
  curiosity: 'Curiosity',
};

/**
 * One tile as the window sees it.
 *
 * Locked tiles carry a slot and a series and nothing else — no id, because an id like
 * `send-1000-messages` is the description. The renderer cannot show what it was not sent.
 */
export type AchievementTile =
  | { state: 'locked'; slot: number; series: AchievementSeries }
  | {
      state: 'unlocked';
      slot: number;
      series: AchievementSeries;
      id: string;
      name: string;
      /** Past tense: this is read after the fact, as a record of something done. */
      description: string;
      /** A lucide icon name, resolved in the renderer against an allowed map. */
      icon: string;
      reward: AchievementReward;
      at: string;
    };

export interface AchievementsView {
  version: 1;
  tiles: AchievementTile[];
  unlocked: number;
  total: number;
  /** Cosmetics earned so far, for the theme list and the avatar picker to offer. */
  rewards: AchievementReward[];
}

export interface AchievementsAPI {
  view: () => Promise<AchievementsView>;
  /** Report something the window saw. Main decides whether it means anything. */
  record: (counter: AchievementCounter, amount?: number) => Promise<AchievementsView>;
  onChanged: (callback: (view: AchievementsView) => void) => () => void;
  /** Fires once per unlock, so the shell can say so quietly and exactly once. */
  onUnlocked: (callback: (tile: AchievementTile) => void) => () => void;
}

export const EMPTY_ACHIEVEMENTS_VIEW: AchievementsView = {
  version: 1, tiles: [], unlocked: 0, total: 0, rewards: [],
};
