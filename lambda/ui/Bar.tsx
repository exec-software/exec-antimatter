/**
 * The bar.
 *
 * Components only -- see LAM-0006.
 *
 * ## One bar, two homes
 *
 * This is chrome across the top of the surface, and it is also an atom you can place on the
 * desktop like any other card. The same component either way: the same undo button, the same
 * layer selector, the same way into Settings.
 *
 * That is LAM-0003 held to. A bar rebuilt for its second home is two bars, and two bars drift --
 * one of them grows a control the other lacks, and the person who learned the first one is the
 * one who pays. So the component takes the one thing that genuinely differs between the homes,
 * which is whether it is chrome, and reads everything else from the shell.
 *
 * ## What `chrome` changes
 *
 * Only what the home requires: an edge against the surface below it, the window drag region, and
 * the window buttons. A bar on the desktop is inside a card that already has a frame and a
 * handle of its own, and a second set would be furniture about furniture. The window buttons
 * stay with the chrome because they close the *window*, not the card -- a close button sitting
 * on a card you could drag anywhere is a trap.
 */
import { useSyncExternalStore, type ReactNode } from 'react';
import { findCell, isSplit, isTile, type TileArrangement } from '../core/lattice';
import { SORTS, type Sort } from '../core/fences';
import { LAYERS, LAYER_SAYS, LAYER_TITLE } from './layers';
import { useLatticeStore } from './lattice-state';
import { shellControls, shellRevision, subscribeShell } from './shell';
import { attentionRevision, currentNotices, subscribeAttention } from './attention';
import { APP_MIME } from './apps';
import { carry } from './ghost';
import { WindowGrip, WindowKeys, noDragRegion, useWindowFrame } from './WindowFrame';
import {
  ArrangementsIcon, BellIcon, CloseRegionIcon, CommandsIcon, HomeIcon, InstrumentsIcon,
  ReactorIcon, RedoIcon, SettingsIcon, SnapIcon, SplitAcrossIcon, SplitDownIcon, UndoIcon,
} from './icons';

/**
 * One control in the bar. Square, quiet, and lit only when it is doing something.
 *
 * `app` makes it an entry rather than a button: it can be dragged, and what it carries is the
 * entry's id. A drag from here always lands as a floating card wherever you let go, which is
 * why it carries its own kind and not a plain atom -- a plain atom dropped on a region docks
 * into it, and a gesture that means "put this here" should not sometimes mean "rebuild this
 * region around it". See `apps.ts`.
 */
function Key({ onClick, title, active, disabled, app, children }: {
  onClick(): void; title: string; active?: boolean; disabled?: boolean; app?: string; children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={app ? `${title} — click to bring it in, drag it to place it` : title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      draggable={!!app}
      onDragStart={app ? (event) => {
        event.dataTransfer.setData(APP_MIME, app);
        event.dataTransfer.effectAllowed = 'copy';
        carry(event, title.replace(/ \(.*$/, ''));
      } : undefined}
      onClick={onClick}
      className="flex h-6 w-6 shrink-0 items-center justify-center disabled:opacity-25"
      style={{
        color: active ? 'rgb(var(--lam-accent))' : 'rgb(var(--lam-ink-dim))',
        background: active ? 'rgb(var(--lam-accent) / 0.1)' : 'transparent',
        ...noDragRegion,
      }}
    >
      {children}
    </button>
  );
}

const Rule = () => (
  <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 self-center" style={{ background: 'rgb(var(--lam-line) / 0.3)' }} />
);

/**
 * The window's drag handle and buttons, when no chrome bar is carrying them.
 *
 * Window controls belong to the window, not to any card. Putting them on a bar card would make
 * the card that closes the application something you could drag anywhere, roll up, or delete --
 * and deleting it would leave no way to close the window at all.
 *
 * So when the chrome steps aside they come back on their own, pinned to the corner. This was not
 * the plan; it was found by placing a bar card and discovering the window could no longer be
 * closed. The surface lets you move anything, which means it has to make the few things that
 * cannot move obvious rather than losing them.
 */
export function WindowCorner() {
  const frame = useWindowFrame();
  if (!frame.custom || !frame.state) return null;
  return (
    <div
      className="lam-window-corner lam-window-drag absolute right-0 top-0 z-[60] flex items-stretch gap-0.5 px-1 py-0.5"
    >
      <WindowGrip />
      <WindowKeys state={frame.state} action={(name) => void frame.action(name)} Key={Key} />
    </div>
  );
}

export function Bar({ chrome = false }: { chrome?: boolean }) {
  const frame = useWindowFrame();
  const { lattice, dispatch, undo, redo, canUndo, canRedo, refusal, clearRefusal } = useLatticeStore();
  useSyncExternalStore(subscribeShell, shellRevision, shellRevision);
  // And to the notices, for the bell's count: see `attentionRevision` for why it is a number.
  useSyncExternalStore(subscribeAttention, attentionRevision, () => 0);
  const shell = shellControls();
  /*
    A bar drawn with no shell behind it says so rather than drawing dead buttons. It happens for
    one frame at startup, and it would happen for good if somebody rendered this atom outside the
    surface -- in which case a row of controls that quietly do nothing is the worst answer.
  */
  if (!shell) {
    return <div className="px-2 py-1 text-[10px] lam-dim">The bar needs a surface to act on.</div>;
  }
  const {
    settingsOpen, selected, snapMode, setSnapMode: onSnapMode, layer, setLayer: onLayer,
    developer, instrumentsOpen, toggleInstruments: onInstruments, summon,
    goHome, homeHeld, staged,
  } = shell;

  const cell = selected ? findCell(lattice, selected) : null;
  const notices = currentNotices();
  const standing = notices.length;
  const loudest = notices.some((notice) => notice.level === 'alert') ? 'alert' : 'notice';
  const windowState = chrome && frame.custom ? frame.state : null;
  const title = (
    <span className="lam-dim mr-2 max-w-[14ch] shrink-0 truncate tracking-[0.16em]">
      {lattice.name.toUpperCase()}
    </span>
  );

  const controls = (
    <>
      {!windowState && title}

      {/*
        Home. Leftmost of the controls because it is the broadest of them: everything else in the
        bar acts on a card or a region, and this one acts on the whole surface.

        Lit while something is held, which is the state worth showing -- it means the key will
        take you back rather than away, and it is the only way to tell from the desktop that there
        is anywhere to go back to.
      */}
      <Key
        onClick={goHome}
        title={homeHeld
          ? 'Back to what you had full screen'
          : 'Show the desktop, keeping what you had full screen'}
        active={homeHeld}
        disabled={!homeHeld && !staged}
      >
        <HomeIcon />
      </Key>

      <Rule />

      <Key onClick={undo} title="Undo" disabled={!canUndo}><UndoIcon /></Key>
      <Key onClick={redo} title="Redo" disabled={!canRedo}><RedoIcon /></Key>

      <Rule />

      <Key
        onClick={() => onSnapMode(!snapMode)}
        title={snapMode ? 'Snap: cards join when dragged together' : 'Snap: off, cards stay where you drop them'}
        active={snapMode}
      >
        <SnapIcon />
      </Key>

      {cell && !isSplit(cell) && (
        <>
          <Rule />
          <Key
            onClick={() => dispatch({ kind: 'split-cell', cell: cell.id, direction: 'row' })}
            title="Split this region across"
          >
            <SplitAcrossIcon />
          </Key>
          <Key
            onClick={() => dispatch({ kind: 'split-cell', cell: cell.id, direction: 'column' })}
            title="Split this region down"
          >
            <SplitDownIcon />
          </Key>
          <Key
            onClick={() => dispatch({ kind: 'collapse-cell', cell: cell.id })}
            title="Close this region"
          >
            <CloseRegionIcon />
          </Key>
          <select
            value={cell.kind === 'tile' ? `tile:${cell.arrangement}` : cell.kind}
            title="How this region holds what is in it"
            style={noDragRegion}
            className="ml-1 bg-transparent text-[10px] lam-dim outline-none"
            onChange={(event) => {
              const [kind, arrangement] = event.target.value.split(':');
              if (kind === 'tile' && isTile(cell)) {
                dispatch({ kind: 'set-arrangement', cell: cell.id, arrangement: arrangement as TileArrangement });
              } else {
                dispatch({
                  kind: 'convert-cell', cell: cell.id, to: kind as 'field' | 'tile' | 'mount',
                  arrangement: arrangement as TileArrangement | undefined,
                });
              }
            }}
          >
            <option value="field">free</option>
            <option value="mount">single</option>
            <option value="tile:stack">stack</option>
            <option value="tile:columns">columns</option>
            <option value="tile:grid">grid</option>
            <option value="tile:hex">honeycomb</option>
          </select>
          {/*
            Only for a region that arranges its own contents. A rule on a free field would be a
            contradiction -- the whole of "free" is that things stay where you put them.
          */}
          {cell?.kind === 'tile' && (
            <select
              className="bg-transparent text-[11px] lam-dim outline-none"
              style={noDragRegion}
              title="An order this region keeps, rather than one you keep restoring"
              value={cell.rule?.heading ? `${cell.rule.sort}:headed` : cell.rule?.sort ?? 'placed'}
              onChange={(event) => {
                const [sort, headed] = event.target.value.split(':');
                dispatch({
                  kind: 'set-rule',
                  cell: cell.id,
                  rule: sort === 'placed' ? null : { sort: sort as Sort, heading: headed === 'headed' },
                });
              }}
            >
              {SORTS.map((sort) => (
                <option key={sort} value={sort}>{sort === 'placed' ? 'unsorted' : `by ${sort}`}</option>
              ))}
              <option value="kind:headed">by kind, headed</option>
            </select>
          )}
        </>
      )}

      <span aria-hidden="true" className={windowState ? 'lam-window-drag flex-1 self-stretch' : 'ml-auto'} />
      {/*
        The layer selector. Named rather than iconic, because switching into wiring is the one
        control here that changes what the surface *is for*, and an unlabelled glyph would make
        that a thing you discover by accident.
      */}
      <div className="mr-1 flex shrink-0 items-center gap-px" style={noDragRegion} role="group" aria-label="Layer">
        {LAYERS.map((option) => (
          <button
            key={option}
            type="button"
            title={LAYER_SAYS[option]}
            aria-pressed={layer === option}
            onClick={() => onLayer(option)}
            className="px-1.5 py-0.5 text-[10px] uppercase tracking-wider transition-colors"
            style={layer === option
              ? { color: 'rgb(var(--lam-accent))', boxShadow: 'inset 0 0 0 1px rgb(var(--lam-accent) / 0.5)' }
              : { color: 'rgb(var(--lam-ink) / 0.45)' }}
          >
            {LAYER_TITLE[option]}
          </button>
        ))}
      </div>
      {developer && (
        <Key onClick={onInstruments} title="Instruments (ctrl-shift-I)" active={instrumentsOpen}>
          <InstrumentsIcon />
        </Key>
      )}
      {/*
        The bell, carrying what is standing right now.

        A count rather than a dot, because the two facts a glance wants are "is there anything"
        and "is it one thing or a pile", and a dot answers only the first. Red when anything is at
        alert, amber otherwise: the same two colours the cards and the corner use, so the colour
        means the same thing everywhere it appears.
      */}
      <Key
        onClick={() => summon('notifications')}
        app="notifications"
        title={standing
          ? `${standing} asking for attention`
          : 'Notifications: what has asked for your attention'}
      >
        <span className="relative">
          <BellIcon />
          {standing > 0 && (
            <span
              aria-hidden="true"
              className="absolute -right-1.5 -top-1 min-w-[12px] px-[3px] text-center text-[8px] leading-[12px]"
              style={{
                background: loudest === 'alert' ? 'rgb(198 54 44)' : 'rgb(196 142 36)',
                color: 'rgb(var(--lam-field))',
              }}
            >
              {standing > 9 ? '9+' : standing}
            </span>
          )}
        </span>
      </Key>
      <Key onClick={() => summon('views')} app="views" title="Arrangements (ctrl-shift-K)">
        <ArrangementsIcon />
      </Key>
      <Key onClick={() => summon('palette')} app="palette" title="Commands (ctrl-K)">
        <CommandsIcon />
      </Key>
      <Key onClick={() => summon('launcher')} app="launcher" title="Installed: packages, their arrangements, and their pieces">
        <ReactorIcon />
      </Key>
      <Key onClick={() => summon('settings')} app="settings" title="Settings" active={settingsOpen}>
        <SettingsIcon />
      </Key>
    </>
  );

  return (
    <header
      className={`relative z-40 flex min-w-0 shrink-0 items-stretch gap-0.5 px-2 py-1 text-[11px]${windowState ? ' lam-window-drag' : ''}`}
      style={chrome ? { borderBottom: '1px solid rgb(var(--lam-line) / 0.2)' } : undefined}
    >
      {windowState && <WindowGrip>{title}</WindowGrip>}
      {/* Preserve the scroll area at narrow widths. The spacer supplies its own drag region. */}
      <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto" style={noDragRegion}>{controls}</div>
      {windowState && (
        <>
          <Rule />
          <WindowKeys state={windowState} action={(name) => void frame.action(name)} Key={Key} />
        </>
      )}

      {/*
        A refusal, said where the action was taken. Every operation here either succeeds or
        explains itself, and the explaining has to land somewhere a person is already looking.
      */}
      {refusal && (
        <div
          role="alert"
          className="absolute left-1/2 top-full z-50 mt-1 -translate-x-1/2 px-2 py-1 text-[10px] lam-accent"
          style={{ ...noDragRegion, background: 'rgb(var(--lam-field))', border: '1px solid rgb(var(--lam-accent) / 0.5)' }}
          onClick={clearRefusal}
        >
          {refusal}
        </div>
      )}
    </header>
  );
}
