import { ArrowLeft, FolderTree, GitMerge, Hammer, Library, Lock, MessagesSquare, Palette, Presentation, RotateCw, ShieldCheck, Sunrise, Trophy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ACHIEVEMENT_SERIES, SERIES_TITLES } from '../../../../src/api/achievements';
import type { AchievementSeries, AchievementTile, AchievementsView } from '../../types';

/**
 * The trophy case.
 *
 * A locked tile has nothing to draw but its own outline, and that is the design rather than a
 * gap in it: main sends a slot and a series, so there is no name, no description and no progress
 * bar here to leak what the thing wants. The grid tells you how many there are and that you have
 * not found this one. Everything else is the reward for finding it.
 *
 * This is also the only place an unlock is ever described in full. The shell says a single line
 * when one fires and then stops talking about it, so a person who wants the detail comes here.
 */

/** Resolved against a fixed map: the catalogue names an icon, it does not hand one over. */
const ICONS: Record<string, typeof Trophy> = {
  Sunrise, Library, Presentation, Palette, Hammer, ShieldCheck, GitMerge, FolderTree, MessagesSquare, RotateCw,
};

const REWARD_LABEL: Record<string, string> = {
  theme: 'Theme', avatarSkin: 'Avatar', badge: 'Badge',
};

function Tile({ tile }: { tile: AchievementTile }) {
  if (tile.state === 'locked') {
    return (
      <div
        aria-label="Locked"
        title="Not found yet"
        className="flex aspect-square flex-col items-center justify-center rounded-lg border border-dashed border-line bg-surface-2/40"
      >
        <Lock size={18} className="text-ink-3/40" aria-hidden="true" />
      </div>
    );
  }
  const Icon = ICONS[tile.icon] ?? Trophy;
  const earned = new Date(tile.at);
  return (
    <div
      className="flex aspect-square flex-col items-center justify-center gap-1.5 rounded-lg border border-primary/30 bg-primary/5 px-2 text-center"
      title={`${tile.name} — ${tile.description}`}
    >
      <Icon size={20} className="text-primary" aria-hidden="true" />
      <div className="text-[11px] font-medium leading-tight text-ink">{tile.name}</div>
      <div className="text-[10px] leading-tight text-ink-3">{tile.description}</div>
      <div className="text-[9px] uppercase tracking-wide text-ink-3">
        {REWARD_LABEL[tile.reward.kind] ?? 'Reward'}
        {' · '}
        {Number.isNaN(earned.getTime()) ? '' : earned.toLocaleDateString()}
      </div>
    </div>
  );
}

export function AchievementsPage({ onLeave }: { onLeave: () => void }) {
  const [view, setView] = useState<AchievementsView | null>(null);

  useEffect(() => {
    const api = window.electronAPI?.achievements;
    if (!api) return;
    let live = true;
    void api.view().then((next) => { if (live) setView(next); });
    const stop = api.onChanged((next) => setView(next));
    return () => { live = false; stop(); };
  }, []);

  // A window whose preload predates this namespace, which is every window open across the update.
  if (!window.electronAPI?.achievements) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-ink-3">
        <Trophy size={24} aria-hidden="true" />
        <div>Achievements need a restart of the app to appear.</div>
      </div>
    );
  }

  const tiles = view?.tiles ?? [];
  const series = ACHIEVEMENT_SERIES.filter((name) => tiles.some((tile) => tile.series === name));

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex items-center gap-3 border-b border-line px-4 py-3">
        <button
          type="button"
          onClick={onLeave}
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-ink-2 transition hover:bg-surface-3/60 hover:text-ink"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          Back
        </button>
        <div className="flex items-center gap-2">
          <Trophy size={16} className="text-primary" aria-hidden="true" />
          <h1 className="text-sm font-medium text-ink">Achievements</h1>
        </div>
        <div className="ml-auto text-xs text-ink-3">
          {view ? `${view.unlocked} of ${view.total} found` : 'Loading…'}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4">
        <p className="mb-4 max-w-prose text-xs leading-relaxed text-ink-3">
          There is nothing to read here until you find it. Every unlock is cosmetic — a palette, a
          skin for the desktop agent, a badge — and nothing in the application is ever locked
          behind one.
        </p>
        {series.map((name) => (
          <section key={name} className="mb-6">
            <h2 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-ink-3">
              {SERIES_TITLES[name as AchievementSeries]}
            </h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
              {tiles.filter((tile) => tile.series === name).map((tile) => (
                <Tile key={tile.slot} tile={tile} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
