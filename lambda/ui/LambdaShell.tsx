/**
 * Lambda's root.
 *
 * An alternative shell, not a page inside the current one: it owns the window, because menus and
 * panels are becoming atoms and there is nothing left for a surrounding chrome to be. The legacy
 * shell is chosen or not at mount, in `renderer/src/main.tsx`, and switching either way reloads.
 * Two full shells must never be alive at once — both would subscribe to the same stores and both
 * would think they owned the window.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { storedUnderEitherName } from './renamed';
// Importing the plugin barrel is what puts the builtin plugins in the registry; the legacy shell
// does the same. Without it Lambda adopts an empty list and the Reactor holds only native atoms.
import '../../renderer/src/plugins';
import { PluginHostProvider, usePluginHost, usePluginRegistry } from '../../renderer/src/plugins/host';
import type { AppPage } from '../../renderer/src/types';
import type { PluginActionContext } from '../../renderer/src/plugins/types';
import { Album } from './Album';
import { ContextMenu, type ContextTarget } from './Context';
import { APP_MIME, type BarApp, appFor } from './apps';
import { markEmplaced } from './arrivals';
import { recalling, staging } from '../core/attention';
import { attentionRevision, currentNotices, subscribeAttention } from './attention';
import { homecomingRevision, hold, reclaim, release, setAside, subscribeHomecoming } from './homecoming';
import { storePanes, storedPanes } from './panes';
import { SidePane } from './SidePane';
import { type CommandContext, commands } from '../core/commands';
import { CellView, SelectionProvider } from './Cells';
import { Palette } from './Palette';
import { LatticeProvider, forgetStoredLattice, useLatticeStore } from './lattice-state';
import { Background } from './Background';
import { Settings } from './Settings';
import { createHarness, installHarness } from './harness';
import { inspect } from '../core/control';
import { watchRuntimeFailures, watchTransport } from './reloads';
import { useSurfaceSwapped } from './swapped';
import { type Layer, layerThisSession, rememberLayer } from './layers';
import { storedDeveloper, storeDeveloper } from './developer';
import { Instruments } from './Instruments';
import { mirrorConsole } from './journal';
import { useWires } from './flow';
import { Launcher } from './Launcher';
import { type Lattice, anyCleared, findCell, findMolecule, firstFieldOf, isField, visibleAtom } from '../core/lattice';

/**
 * The cards sharing a page with this one.
 *
 * What "put these together" means, given there is no way to select several cards. A page here
 * is a region that places things freely -- in a region that arranges its own contents the
 * cards are already together, which is what that region is.
 */
function pageOf(lattice: Lattice, card: string | null): readonly string[] {
  if (!card) return [];
  const found = findMolecule(lattice, card);
  if (!found || !isField(found.cell)) return [];
  return found.cell.placements.map((placement) => placement.molecule.id);
}
import { atomSpec } from './registry';
import { actionFor } from '../core/keys';
import { Bar, WindowCorner } from './Bar';
import { publishShell } from './shell';
import { shouldHandle, storedKeymap, storeKeymap } from './keymap';
import { installShipped } from './installed';
import { Wiring } from './Wiring';
import { Notices } from './Notices';
import { reportReloadsToImpulse } from './impulse-reload';
import { storeMotion, storedMotion, type MotionMode } from './motion';
import { Stage } from './Stage';
import { Screensaver, idleSeconds, useIdle } from './Screensaver';
import { Views } from './Views';
import { registerNativeAtoms } from './atoms';
import { adoptPluginToolWindows } from './registry';
import { adoptHostPages } from './host-pages';
import { adoptPluginActions } from './plugin-commands';
import { useChatSurface } from '../../renderer/src/chatSurface';
import { installPluginPackages } from './plugin-packages';
import './theme.css';

const THEME_KEY = 'antimatter.lambda.theme';
const SNAP_KEY = 'antimatter.lambda.snap';

function useTheme() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try { return storedUnderEitherName(THEME_KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
  });
  const choose = useCallback((next: 'light' | 'dark') => {
    setTheme(next);
    try { window.localStorage.setItem(THEME_KEY, next); } catch { /* the choice simply will not persist */ }
  }, []);
  return [theme, choose] as const;
}

/** Snapping is off until asked for: placing a card should put it where you let go. */
function useSnapMode() {
  const [snapMode, setSnapMode] = useState<boolean>(() => {
    try { return storedUnderEitherName(SNAP_KEY) === 'on'; } catch { return false; }
  });
  const choose = useCallback((next: boolean) => {
    setSnapMode(next);
    try { window.localStorage.setItem(SNAP_KEY, next ? 'on' : 'off'); } catch { /* not persisted */ }
  }, []);
  return [snapMode, choose] as const;
}

/** Hands the window back to the current interface. The mirror of the switch in legacy Settings. */
async function returnToLegacy(): Promise<void> {
  const developer = window.electronAPI?.developer;
  if (!developer) return;
  const current = await developer.get();
  await developer.set({ ...current, lambda: { ...current.lambda, enabled: false } });
  window.location.reload();
}


function Surface({ theme, onTheme, motion, onMotion, snapMode, onSnapMode }: {
  theme: string; onTheme(): void;
  motion: MotionMode; onMotion(next: MotionMode): void;
  snapMode: boolean; onSnapMode(next: boolean): void;
}) {
  const surfaceSwapped = useSurfaceSwapped();
  /* Which lens. Session-scoped: where your attention is, not what your desktop is. */
  const [layer, setLayer] = useState<Layer>(layerThisSession);
  /*
    Developer mode decides whether the surface offers a way to look, not whether the facts
    exist. Everything the instruments show is recorded all the time -- see `developer.ts`.
  */
  const [developer, setDeveloper] = useState(storedDeveloper);
  const [keymap, setKeymap] = useState(storedKeymap);
  /** Only to stagger pinned cards, so three pins give three cards rather than a stack of one. */
  const pinsPlaced = useRef(0);
  useEffect(mirrorConsole, []);
  /* What ships with the surface. Declared the same way a third-party package would be. */
  useEffect(installShipped, []);
  const [instruments, setInstruments] = useState(false);

  const [settings, setSettings] = useState(false);

  /*
    One inlay at a time.
    Settings and Arrangements both lay themselves into the desktop at the same depth, so two open
    at once read as one page ghosting through another -- which is not a stacking bug to be fixed
    with a z-index, it is two things claiming the same surface. The desktop shows one set of its
    own controls at a time.
  */
  const showSettings = (open: boolean) => { setSettings(open); if (open) setViews(false); };
  const showViews = (open: boolean) => { setViews(open); if (open) setSettings(false); };
  const store = useLatticeStore();
  const { lattice, dispatch, dispatchQuietly, undo, redo, canUndo, canRedo, replace, flick, views: shelf } = store;

  /*
    How many presses of the album chord there have been.

    The switcher is told a count rather than a destination, and reads where it actually landed
    from the store. See `Album.tsx`: a press and the render that follows it are not one to one
    when the chord is held, and a switcher that reported intentions would be wrong exactly when
    it is being leant on.
  */
  const [flicked, setFlicked] = useState(0);
  const flickTo = useCallback((step: number) => {
    flick(step);
    setFlicked((count) => count + 1);
  }, [flick]);

  /*
    The surface, reachable by something that is not a pointer.
    Installed for the whole life of the shell, and removed with it, so an agent never holds a
    handle onto a store that nothing renders any more. Every call through it goes to the same
    dispatch the pointer uses, and is answered by the same policy -- see `harness.ts` for why
    permission belongs here rather than in the model being asked to behave.
  */
  /* What is on the page right now, so a notice can tell whether it has a card to live on. */
  /* Values flow outside React, so the bus is told the connections rather than reading them. */
  useWires(lattice.bonds);

  const present = useMemo(
    () => new Set(inspect(lattice).molecules.map((molecule) => molecule.id)),
    [lattice],
  );

  const harness = useMemo(
    () => createHarness(() => latestLattice.current, dispatch),
    [dispatch],
  );
  const latestLattice = useRef(lattice);
  latestLattice.current = lattice;
  useEffect(() => installHarness(harness), [harness]);

  /*
    Watch what happens to the code, and tell the application when it goes wrong.

    Three listeners, because the three failures are reported by three different parties: the
    transport knows what would not build, the window knows what threw after it loaded, and
    neither knows that anybody should care. The impulse loop is the one thing here that runs
    when nobody is asking it anything, so it is what responds when the person has stepped away
    and no agent is connected -- see `impulse-reload.ts`.
  */
  useEffect(() => {
    watchTransport(import.meta.hot);
    const stopWatching = watchRuntimeFailures();
    const stopReporting = reportReloadsToImpulse(
      window.electronAPI?.impulse?.publish
        ? (input) => window.electronAPI.impulse.publish(input)
        : undefined,
    );
    return () => { stopWatching(); stopReporting(); };
  }, []);

  const [selected, setSelected] = useState<string | null>(null);
  /** The card the properties pane is about: the last one touched. See LAM-0005. */
  const [card, setCard] = useState<string | null>(null);
  const [reactor, setReactor] = useState(false);
  const [palette, setPalette] = useState(false);
  /** Where a right-click landed, and on what. Null when no menu is open. */
  const [menu, setMenu] = useState<ContextTarget | null>(null);
  /** The entry showing in the side pane, when that is how this person wants them. */
  const [pane, setPane] = useState<BarApp | null>(null);
  // Read once: changing how long the window waits should not depend on a live settings channel
  // that does not exist yet, and a reload is already how Lambda picks up its other choices.
  const [views, setViews] = useState(false);
  const [idleAfter] = useState(idleSeconds);
  const idle = useIdle(idleAfter);

  const place = useCallback((atom: string) => {
    if (!selected) return;
    const stamp = `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
    dispatch({
      kind: 'place-molecule', cell: selected,
      molecule: { id: `m-${stamp}`, atoms: [{ id: `a-${stamp}`, atom, props: {} }] },
    });
  }, [selected, dispatch]);

  /*
    Pinning: the summoned screen becomes a card, and stops being summoned.

    It lands on the desktop rather than in the selected region, because what somebody is pinning
    is a tool they want beside their work -- putting it inside the region they were looking at
    would displace the work itself. Size comes from the atom's own declaration, so a pinned
    palette opens at a sensible shape rather than whatever the last card happened to be.

    Each one is nudged down and left of the last, the way a window manager offsets a new window:
    pinning three in a row should give three cards, not one card with two underneath it.
  */
  /**
   * An entry from the bar, arriving.
   *
   * Three outcomes, and which one you get is a fact about where your work is rather than a
   * setting you have to know about:
   *
   * - A pane, if this person asked for panes. The exception, and the only answer that does not
   *   disturb the page at all.
   * - Over the top, when an application has the surface. `above` is what keeps it there: a card
   *   placed on the page while something is full screen is behind it, which would mean clicking
   *   for a terminal and appearing to get nothing.
   * - Emplaced in the page, otherwise. In free mode the page *is* the work, so a tool belongs
   *   on it rather than over it.
   *
   * Several atoms become one molecule. An entry is one thing with parts, and handing somebody
   * three loose cards would be the kit argument misapplied.
   */
  const summon = useCallback((app: BarApp, at?: { x: number; y: number }) => {
    if (storedPanes() && !at) { setPane(app); return; }
    const field = firstFieldOf(lattice);
    if (!field) return;
    const first = atomSpec(app.atoms[0]);
    const width = first?.size.width ?? 0.28;
    const height = first?.size.height ?? 0.5;
    const taken = pinsPlaced.current;
    pinsPlaced.current += 1;
    const stamp = `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
    const id = `m-${stamp}`;
    const staged = (lattice.stage?.molecules ?? []).length > 0;
    dispatch({
      kind: 'place-molecule',
      cell: field,
      molecule: {
        id,
        title: app.title,
        atoms: app.atoms.map((atom, index) => ({ id: `a-${stamp}-${index}`, atom, props: {} })),
      },
      at: at
        ? { x: Math.min(Math.max(at.x - width / 2, 0.01), 0.99 - width),
            y: Math.min(Math.max(at.y - 0.02, 0.01), 0.99 - height), width, height }
        : { x: Math.min(0.97 - width, 0.06 + (taken % 4) * 0.04),
            y: Math.min(0.95 - height, 0.07 + (taken % 4) * 0.04), width, height },
    });
    if (staged) dispatch({ kind: 'raise-card', molecule: id, above: true });
    // In free mode the page is the work, so the card lands into it rather than fading up.
    if (!staged && !at) markEmplaced(id);
    setPane(null);
  }, [lattice, dispatch]);

  const pinToDesktop = useCallback((atom: string) => {
    const field = firstFieldOf(lattice);
    if (!field) return;
    const spec = atomSpec(atom);
    const width = spec?.size.width ?? 0.28;
    const height = spec?.size.height ?? 0.5;
    const taken = pinsPlaced.current;
    pinsPlaced.current += 1;
    const stamp = `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
    dispatch({
      kind: 'place-molecule',
      cell: field,
      molecule: { id: `m-${stamp}`, title: spec?.title, atoms: [{ id: `a-${stamp}`, atom, props: {} }] },
      at: {
        x: Math.min(0.97 - width, 0.06 + (taken % 4) * 0.04),
        y: Math.min(0.95 - height, 0.07 + (taken % 4) * 0.04),
        width,
        height,
      },
    });
    setPalette(false);
    showViews(false);
    showSettings(false);
    setReactor(false);
  }, [lattice, dispatch]);

  /**
   * A selection cannot outlive its cell.
   *
   * Collapsing a region, loading a preset or an undo can all remove the cell that was selected,
   * and a stale id is worse than none: the strip goes on offering controls for something that is
   * gone, and every one of them refuses with "no cell <id>". Observed, not theorised.
   */
  useEffect(() => {
    if (selected && !findCell(lattice, selected)) setSelected(null);
  }, [lattice, selected]);

  /*
    The same for the focused card: a card can be closed, detached or undone away, and a pane
    still offering settings for one that is gone is worse than a pane offering none -- every
    control in it would refuse with "no atom <id>".
  */
  useEffect(() => {
    if (card && !findMolecule(lattice, card)) setCard(null);
  }, [lattice, card]);

  const context = useMemo<CommandContext>(
    () => ({
      lattice, selected, canUndo, canRedo, staged: lattice.stage?.molecules ?? [],
      arrangements: shelf.length,
      card,
      cardIsLayout: !!(card && findMolecule(lattice, card)?.molecule.layout),
      siblings: pageOf(lattice, card),
    }),
    [lattice, selected, canUndo, canRedo, shelf.length, card],
  );

  /**
   * Running a command.
   *
   * Everything structural goes through `dispatch`, so a command and a dragged divider are the
   * same act. Only the things no operation can express -- undo, the theme, handing the window
   * back -- are handled here, and each is named rather than hidden behind a callback, so the list
   * of what the palette can do that the document cannot is short and visible.
   */
  /*
    A right-click names its own subject.

    The surface's other actions act on whatever you last touched, which is fine when you touched
    it on purpose and useless when the thing you want is a division you made twenty minutes ago
    and never clicked since. Reading the subject out of the DOM is the one way to be sure it is
    what is under the pointer and not what the surface happened to remember.

    Not taken inside a card's contents, or in anything you can type into. A guest application
    has its own menus -- a terminal's, a text field's, the browser's own on a selection -- and
    taking the gesture away from it would be Lambda helping itself to something it does not own.
    The strip, the edges and the page are Lambda's; the inside of a card is not.
  */
  const openMenu = useCallback((event: React.MouseEvent) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('.lam-hosted, input, textarea, [contenteditable="true"]')) return;

    const host = event.currentTarget.getBoundingClientRect();
    const cell = target.closest('[data-lam-cell]')?.getAttribute('data-lam-cell') ?? null;
    const held = target.closest('[data-lam-card]')?.getAttribute('data-lam-card') ?? null;
    event.preventDefault();
    if (cell) setSelected(cell);
    if (held) setCard(held);
    setMenu({ x: event.clientX - host.left, y: event.clientY - host.top, cell, card: held });
  }, [setSelected, setCard]);

  const runCommand = useCallback((id: string) => {
    const command = commands().find((entry) => entry.id === id);
    if (!command || !command.available(context)) return;
    const effect = command.run(context);
    for (const operation of effect.operations ?? []) dispatch(operation);
    if (effect.lattice) replace(effect.lattice);
    switch (effect.shell) {
      case 'undo': undo(); break;
      case 'redo': redo(); break;
      case 'reactor': setReactor(true); break;
      /* Toggled against what is actually on the surface, not against a remembered flag: a flag
         and the page disagree the moment anything else places a card. */
      case 'clear-surface': dispatch({ kind: 'clear-surface', cleared: !anyCleared(lattice) }); break;
      case 'views': showViews(true); break;
      case 'next-arrangement': flickTo(1); break;
      case 'previous-arrangement': flickTo(-1); break;
      case 'theme': onTheme(); break;
      case 'snap': onSnapMode(!snapMode); break;
      case 'forget': forgetStoredLattice(); window.location.reload(); break;
      case 'legacy': void returnToLegacy(); break;
      default: break;
    }
  }, [context, dispatch, replace, undo, redo, onTheme, onSnapMode, snapMode, flickTo]);

  /*
    Going home, and coming back.

    One function for both directions, because from where the person is sitting it is one key.
    What decides the direction is whether anything is being held: something full screen means the
    press sets it aside and shows the desktop, nothing held and nothing staged means the press is
    asking for what was set aside back.

    `dispatchQuietly` rather than `dispatch` on both legs. The stage is a view of the page and
    glancing at your desktop is not an edit -- undo has to mean "undo what I changed", not "undo
    what I looked at", which is the reason that variant exists at all. It would otherwise take
    two undos to get back past a glance, and the person would have no idea why.
  */
  const goHome = useCallback(() => {
    const held = setAside();
    const stage = lattice.stage;
    if (stage && stage.molecules.length) {
      hold(stage, 'person');
      dispatchQuietly({ kind: 'unstage-molecule', molecule: null });
      return;
    }
    if (!held) return;
    reclaim();
    /*
      Put back only what is still there. A card can be closed while the desktop is showing, and
      insisting on a stale id would refuse the whole return over one card that no longer matters.
    */
    const alive = held.stage.molecules.filter((id) => !!findMolecule(lattice, id));
    if (!alive.length) return;
    dispatchQuietly({ kind: 'restore-stage', stage: { molecules: alive, mode: held.stage.mode } });
  }, [lattice, dispatchQuietly]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!shouldHandle(event)) return;
      const action = actionFor(event, keymap);
      if (!action) return;
      /*
        One press, one action, decided by a map rather than by a run of `if`s.

        What this replaces had a bug the old shape almost guaranteed: the palette's branch
        checked ctrl and the key without excluding shift, so ctrl-shift-K opened the palette and
        the overview at once. Nobody wrote that -- it fell out of matching loosely.
      */
      event.preventDefault();
      switch (action) {
        case 'palette': setPalette((open) => !open); break;
        case 'arrangements': showViews(!views); break;
        /*
          One step along the shelf, with the switcher to say where that was. The overview is for
          choosing; this is for going back to the one you were in a minute ago, which is most of
          what switching actually is.
        */
        case 'forward': flickTo(1); break;
        case 'back': flickTo(-1); break;
        case 'launcher': setReactor((open) => !open); break;
        case 'settings': showSettings(!settings); break;
        case 'instruments': if (developer) setInstruments((open) => !open); break;
        case 'wiring': {
          const next = layer === 'wiring' ? 'desktop' : 'wiring';
          setLayer(next);
          rememberLayer(next);
          break;
        }
        // Escape is what everyone already presses to leave something that filled the screen.
        /*
          Escape closes what is on top, and only then leaves full screen.

          The keymap already says leaving "is the one thing that must work from inside a text
          box -- it is what people press when they feel stuck". That was half true: Escape got
          through, and then unstaged a card while the palette stayed open on top of it, which is
          exactly the trapped feeling the rule was written against. Innermost first, one press at
          a time, because a key that dismisses four things at once is a key you learn to fear.
        */
        case 'leave':
          /* The menu sits over everything, so it is the first thing leaving should leave. */
          if (menu) setMenu(null);
          else if (palette) setPalette(false);
          else if (reactor) setReactor(false);
          else if (views) showViews(false);
          else if (instruments) setInstruments(false);
          else if (settings) setSettings(false);
          else dispatch({ kind: 'unstage-molecule', molecule: null });
          break;
        case 'stage': if (selected) dispatch({ kind: 'stage-molecule', molecule: selected }); break;
        case 'home': goHome(); break;
        case 'clear': dispatch({ kind: 'clear-surface', cleared: !anyCleared(lattice) }); break;
        case 'undo': undo(); break;
        case 'redo': redo(); break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dispatch, keymap, views, settings, developer, layer, selected, lattice, undo, redo, flickTo,
      palette, reactor, instruments, menu, goHome]);


  /*
    A notice asking for the desktop.

    The agent case: reports are on the desktop, the person is full screen in something else,
    something flags. The surface pulls back so they can see it in the context it was built in,
    and then returns -- when they acknowledge the notice, or when it expires.

    In an effect rather than at the raise, because raising a notice is not allowed to know what
    the surface is currently showing: `ui/attention` is outside React and deliberately ignorant
    of the lattice, and a store that reaches into the document to move it is a store that cannot
    be tested or reasoned about. So the notice says what it wants and the surface decides.

    The return is driven by the notice going away, which covers acknowledgement and timeout with
    one rule instead of two. `raiseNotice` already schedules the sweep that drops an expired one,
    so a notice with `until` ends its own interruption and nothing here needs a second timer.
  */
  /*
    Both stores, subscribed before either is read.

    The homecoming one matters as much as the notices: `homeHeld` is published from it on every
    render, and without a subscription the bar would light up only when something else happened to
    re-render the shell. That works by accident today -- a hold is always followed by a dispatch --
    and an accident is exactly what stops working the first time somebody holds without dispatching.
  */
  useSyncExternalStore(subscribeAttention, attentionRevision, () => 0);
  useSyncExternalStore(subscribeHomecoming, homecomingRevision, () => 0);
  const asking = recalling(currentNotices(), Date.now());
  useEffect(() => {
    const held = setAside();
    if (asking) {
      const stage = lattice.stage;
      if (stage && stage.molecules.length) {
        hold(stage, 'notice', asking.key);
        dispatchQuietly({ kind: 'unstage-molecule', molecule: null });
      }
      return;
    }
    /* Only a notice's own interruption ends this way. A person's glance waits for the person. */
    if (!held || held.by !== 'notice') return;
    reclaim();
    const alive = held.stage.molecules.filter((id) => !!findMolecule(lattice, id));
    if (!alive.length) return;
    dispatchQuietly({ kind: 'restore-stage', stage: { molecules: alive, mode: held.stage.mode } });
  }, [asking, lattice, dispatchQuietly]);

  /*
    A notice asking to be put full screen.

    `recall`'s sibling, and dead on arrival until now: `Escalation` has offered `stage` since the
    attention model was written, the type documents it, the journal records it, and nothing
    anywhere acted on it. A capability that is declared, enabled and unreachable reads exactly
    like a working one from the source, which is why it survived this long.

    Separate from the recall effect rather than folded into it, because they are opposite acts and
    the conditions that end them differ. Nothing is held: the person's own stage is replaced, and
    putting it back is what `recall` is for. A notice that wants the desktop back afterwards
    should ask for the desktop.
  */
  const demanding = staging(currentNotices(), Date.now());
  useEffect(() => {
    if (!demanding?.subject) return;
    if (!findMolecule(lattice, demanding.subject)) return;
    if (lattice.stage?.molecules.includes(demanding.subject)) return;
    dispatchQuietly({ kind: 'stage-molecule', molecule: demanding.subject });
  }, [demanding, lattice, dispatchQuietly]);

  /*
    Staging something else while the desktop is showing makes the way back moot: they chose a new
    full screen, so there is nothing to return to and the held one should not ambush them later.
  */
  useEffect(() => {
    if (lattice.stage?.molecules.length && setAside()) release();
  }, [lattice.stage]);

  const selection = useMemo(
    () => ({ selected, onSelect: setSelected, card, onCard: setCard, snapMode }),
    [selected, card, snapMode],
  );

  /*
    What the bar can do, published for whichever bar is drawing -- the chrome one, or a card on
    the desktop. During render rather than in an effect: a bar card mounting in the same commit
    would otherwise draw one frame with no controls behind it.
  */
  publishShell({
    openPalette: () => setPalette(true),
    openViews: () => showViews(true),
    openLauncher: () => setReactor((open) => !open),
    openSettings: () => showSettings(!settings),
    settingsOpen: settings,
    toggleInstruments: () => setInstruments((open) => !open),
    instrumentsOpen: instruments,
    developer,
    layer,
    setLayer: (next) => { setLayer(next); rememberLayer(next); },
    snapMode,
    setSnapMode: onSnapMode,
    selected,
    card,
    runCommand,
    placeAtom: place,
    goHome,
    homeHeld: !!setAside(),
    staged: !!lattice.stage?.molecules.length,
    theme,
    toggleTheme: onTheme,
    motion,
    setMotion: onMotion,
    setDeveloper: (next) => { setDeveloper(next); storeDeveloper(next); if (!next) setInstruments(false); },
    keymap,
    setKeymap: (next) => { setKeymap(next); storeKeymap(next); },
    toLegacy: () => { void returnToLegacy(); },
    pin: pinToDesktop,
    pinned: (atom) => visibleAtom(lattice, atom),
    summon: (id, at) => { const app = appFor(id); if (app) summon(app, at); },
    panes: storedPanes(),
    /* Stored rather than held in state: it is a habit, not part of any arrangement. The
       re-render that makes the toggle show its new value comes from the pane closing or from
       the next shell render, which is every render. */
    setPanes: (next) => { storePanes(next); if (!next) setPane(null); setPane((open) => open); },
  });

  /*
    Is there a bar I can *see*? If so the chrome one stands down.

    Visible, not merely present. Clearing the surface hides a bar card, and asking only whether
    one exists left the chrome standing down over a hidden bar -- no bar at all, recoverable only
    by a chord you would have to already know. Same rule as the clear gesture itself: ask the
    page.
  */
  const barOnSurface = useMemo(() => visibleAtom(lattice, 'lambda.bar'), [lattice]);


  return (
    <SelectionProvider value={selection}>
      {/*
        The bar as chrome, unless you have put one on the desktop yourself.

        Toggled against what is on the surface rather than a setting, for the same reason the
        clear gesture is: a setting and the page disagree the moment anything else places a card,
        and then you have two bars or none. This way the chrome steps aside when a bar card
        exists and comes straight back if you remove it -- so there is no arrangement that leaves
        you with no way to reach Settings.
      */}
      {!barOnSurface && <Bar chrome />}
      {/* The window's buttons do not belong to a card, so they come back on their own. */}
      {barOnSurface && <WindowCorner />}
      {/*
        `isolation` makes the frame a stacking context of its own, which is what lets the
        background sit at a negative depth -- behind the page's static contents as well as its
        cards -- without slipping behind the window and disappearing.
      */}
      <main
        className={`relative min-h-0 flex-1 ${surfaceSwapped ? 'lam-swapped' : ''} ${layer === 'wiring' ? 'lam-layer-wiring' : ''}`}
        style={{ isolation: 'isolate' }}
        onContextMenu={openMenu}
        /*
          A drag from the bar, landing. The cells ignore it -- it is not an atom drag -- so it
          arrives here, which is also the only place that knows the surface's own box and can
          turn where you let go into a fraction of it.
        */
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes(APP_MIME)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
        }}
        onDrop={(event) => {
          const id = event.dataTransfer.getData(APP_MIME);
          if (!id) return;
          event.preventDefault();
          const box = event.currentTarget.getBoundingClientRect();
          const app = appFor(id);
          if (app) {
            summon(app, {
              x: (event.clientX - box.left) / Math.max(box.width, 1),
              y: (event.clientY - box.top) / Math.max(box.height, 1),
            });
          }
        }}
      >
        <Background />
        <CellView cell={lattice.root} />
        {layer === 'wiring' && <Wiring lattice={lattice} />}
        <Launcher open={reactor} onClose={() => setReactor(false)} target={selected} focused={card} />
        {developer && instruments && harness && (
          <Instruments harness={harness} onClose={() => setInstruments(false)} />
        )}
        <Stage />
        {/*
          Only what has nowhere better to go. Everything about a card on the page is shown on
          that card instead -- see `attention.ts`.
        */}
        <Notices present={present} />
        <Settings
          open={settings}
          onClose={() => showSettings(false)}
          theme={theme}
          onTheme={onTheme}
          motion={motion}
          onMotion={onMotion}
          snapMode={snapMode}
          onSnapMode={onSnapMode}
          developer={developer}
          onDeveloper={(next) => { setDeveloper(next); storeDeveloper(next); if (!next) setInstruments(false); }}
          keymap={keymap}
          onKeymap={(next) => { setKeymap(next); storeKeymap(next); }}
          onLegacy={() => { void returnToLegacy(); }}
        />
        <Views open={views} onClose={() => showViews(false)} />
        {/* A report on the flick, not a control: it takes no clicks and fades on its own. */}
        <Album at={flicked} />
        {idle && (
          <Screensaver>
            <CellView cell={lattice.root} />
            <Stage />
          </Screensaver>
        )}
        <Palette
          open={palette}
          onClose={() => setPalette(false)}
          context={context}
          onCommand={runCommand}
          onPlaceAtom={place}
        />
        {pane && <SidePane app={pane} onClose={() => setPane(null)} />}
        {menu && (
          <ContextMenu
            at={menu}
            context={context}
            onCommand={runCommand}
            onClose={() => setMenu(null)}
            onMore={() => setPalette(true)}
          />
        )}
      </main>
    </SelectionProvider>
  );
}

export function LambdaShell() {
  const [theme, chooseTheme] = useTheme();
  const [motion, setMotion] = useState<MotionMode>(() => storedMotion());
  const chooseMotion = (next: MotionMode) => { setMotion(next); storeMotion(next); };
  const [snapMode, chooseSnapMode] = useSnapMode();
  const { plugins } = usePluginRegistry();

  /*
    Native atoms first, then the panels, then a package for each plugin that brought any. A
    plugin switched on while Lambda is open re-runs all three, and registration is last-wins
    precisely so that is harmless.

    The packages come last because they name the atoms: deriving a package from a plugin whose
    panels had not been adopted yet would describe blocks that point at nothing.
  */
  useEffect(() => {
    registerNativeAtoms();
    adoptPluginToolWindows();
    installPluginPackages();
  }, [plugins]);

  /*
    The application's own screens, adopted the same way its panels are.

    Keyed on what the list says rather than on the list itself: the host rebuilds it every render
    -- it holds rendered content, so it must -- and re-registering every atom on every keystroke
    in the composer would churn the catalogue for nothing. The signature changes when a screen is
    added, renamed or described differently, which is exactly when the atoms should change.
  */
  const hostPages = useChatSurface()?.pages;
  const pageSignature = (hostPages ?? []).map((page) => `${page.id}:${page.title}:${page.says}`).join('|');
  useEffect(() => {
    adoptHostPages(hostPages ?? []);
    // `hostPages` is deliberately absent: the signature is what decides, see above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageSignature]);

  /*
    A plugin's actions, into the palette.

    The legacy shell gives them a menu bar and a toolbar; Lambda draws neither, so without this
    a plugin that contributes only actions is installed, running and unreachable. Re-adopted
    whenever the plugin registry changes, which is when plugins are installed, enabled or
    switched off -- the commands go with them.
  */
  const pluginRegistry = usePluginRegistry();
  const pluginHost = usePluginHost();
  useEffect(() => {
    adoptPluginActions(pluginRegistry, pluginHost);
  }, [pluginRegistry, pluginHost]);

  /**
   * A partial shell context, honestly partial.
   *
   * The legacy shell builds this from state Lambda does not have yet — the open conversation, the
   * chosen workspace, the configured sources. Adapted panels therefore mount against empty values
   * and most will show their own empty state, which is the correct thing for them to do. Wiring
   * this up properly is what turns chat into atoms, and that is the next piece of work, not
   * something to fake here.
   */
  const context = useMemo<PluginActionContext>(() => ({
    shell: {
      workspace: null,
      conversation: null,
      sources: { providers: [], activeProviderId: '', activeModelId: '' },
      selectProvider: () => {},
      openPage: () => {},
      openModelLibrary: () => {},
    },
    page: 'chat' as AppPage,
    openToolWindow: () => {},
    openPluginSettings: () => {},
  }), []);

  return (
    <div
      className="lambda flex h-screen w-screen flex-col overflow-hidden"
      data-lambda-theme={theme}
      data-lambda-motion={motion}
    >
      <PluginHostProvider context={context}>
        <LatticeProvider>
          <Surface
            theme={theme}
            onTheme={() => chooseTheme(theme === 'dark' ? 'light' : 'dark')}
            motion={motion}
            onMotion={chooseMotion}
            snapMode={snapMode}
            onSnapMode={chooseSnapMode}
          />
        </LatticeProvider>
      </PluginHostProvider>
    </div>
  );
}
