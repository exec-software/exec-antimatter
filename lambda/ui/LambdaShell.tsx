/**
 * Lambda's root.
 *
 * An alternative shell, not a page inside the current one: it owns the window, because menus and
 * panels are becoming atoms and there is nothing left for a surrounding chrome to be. The legacy
 * shell is chosen or not at mount, in `renderer/src/main.tsx`, and switching either way reloads.
 * Two full shells must never be alive at once — both would subscribe to the same stores and both
 * would think they owned the window.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { storedUnderEitherName } from './renamed';
// Importing the plugin barrel is what puts the builtin plugins in the registry; the legacy shell
// does the same. Without it Lambda adopts an empty list and the Reactor holds only native atoms.
import '../../renderer/src/plugins';
import { PluginHostProvider, usePluginRegistry } from '../../renderer/src/plugins/host';
import type { AppPage } from '../../renderer/src/types';
import type { PluginActionContext } from '../../renderer/src/plugins/types';
import { type TileArrangement, isSplit, isTile } from '../core/lattice';
import { findCell } from '../core/lattice';
import { type CommandContext, commands } from '../core/commands';
import { CellView, SelectionProvider } from './Cells';
import { Palette } from './Palette';
import { LatticeProvider, forgetStoredLattice, useLatticeStore } from './lattice-state';
import {
  ArrangementsIcon, CloseRegionIcon, CommandsIcon, InstrumentsIcon, ReactorIcon, RedoIcon, SettingsIcon,
  SnapIcon, SplitAcrossIcon, SplitDownIcon, UndoIcon,
} from './icons';
import { Background } from './Background';
import { Settings } from './Settings';
import { createHarness, installHarness } from './harness';
import { inspect } from '../core/control';
import { watchRuntimeFailures, watchTransport } from './reloads';
import { useSurfaceSwapped } from './swapped';
import { LAYERS, LAYER_SAYS, LAYER_TITLE, type Layer, layerThisSession, rememberLayer } from './layers';
import { storedDeveloper, storeDeveloper } from './developer';
import { Instruments } from './Instruments';
import { mirrorConsole } from './journal';
import { useWires } from './flow';
import { Launcher } from './Launcher';
import { SORTS, type Sort } from '../core/fences';
import { anyCleared } from '../core/lattice';
import { actionFor } from '../core/keys';
import { shouldHandle, storedKeymap, storeKeymap } from './keymap';
import { installShipped } from './installed';
import { Wiring } from './Wiring';
import { Notices } from './Notices';
import { reportReloadsToImpulse } from './impulse-reload';
import { storeMotion, storedMotion, type MotionMode } from './motion';
import { Stage } from './Stage';
import { WindowKeys, dragRegion, noDragRegion, useWindowFrame } from './WindowFrame';
import { Screensaver, idleSeconds, useIdle } from './Screensaver';
import { Views } from './Views';
import { registerNativeAtoms } from './atoms';
import { adoptPluginToolWindows } from './registry';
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

/** One control in the bar. Square, quiet, and lit only when it is doing something. */
function Key({ onClick, title, active, disabled, children }: {
  onClick(): void; title: string; active?: boolean; disabled?: boolean; children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className="flex h-6 w-6 items-center justify-center disabled:opacity-25"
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
  <span className="mx-1 h-4 w-px shrink-0" style={{ background: 'rgb(var(--lam-line) / 0.3)' }} />
);

function Strip({
  onReactor, onPalette, onViews, onSettings, settingsOpen, selected, snapMode, onSnapMode,
  layer, onLayer, developer, instrumentsOpen, onInstruments,
}: {
  onReactor(): void; onPalette(): void; onViews(): void; onSettings(): void;
  settingsOpen: boolean; selected: string | null;
  snapMode: boolean; onSnapMode(next: boolean): void;
  layer: Layer; onLayer(next: Layer): void;
  developer: boolean; instrumentsOpen: boolean; onInstruments(): void;
}) {
  const frame = useWindowFrame();
  const { lattice, dispatch, undo, redo, canUndo, canRedo, refusal, clearRefusal } = useLatticeStore();

  const cell = selected ? findCell(lattice, selected) : null;

  return (
    <header
      className="relative z-40 flex shrink-0 items-center gap-0.5 px-2 py-1 text-[11px]"
      style={{ borderBottom: '1px solid rgb(var(--lam-line) / 0.2)', ...dragRegion }}
      onDoubleClick={(event) => {
        if (frame.custom && !(event.target as HTMLElement).closest('button,select')) {
          void frame.action('toggle-maximize');
        }
      }}
    >
      <span className="lam-dim mr-2 max-w-[14ch] truncate" style={{ letterSpacing: '0.16em' }}>
        {lattice.name.toUpperCase()}
      </span>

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

      <span className="ml-auto" />
      {/*
        The layer selector. Named rather than iconic, because switching into wiring is the one
        control here that changes what the surface *is for*, and an unlabelled glyph would make
        that a thing you discover by accident.
      */}
      <div className="mr-1 flex items-center gap-px" role="group" aria-label="Layer">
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
      <Key onClick={onViews} title="Arrangements (ctrl-shift-K)"><ArrangementsIcon /></Key>
      <Key onClick={onPalette} title="Commands (ctrl-K)"><CommandsIcon /></Key>
      <Key onClick={onReactor} title="Installed: packages, their arrangements, and their pieces">
        <ReactorIcon />
      </Key>
      <Key onClick={onSettings} title="Settings" active={settingsOpen}><SettingsIcon /></Key>
      {frame.custom && frame.state && (
        <>
          <Rule />
          <WindowKeys state={frame.state} action={(name) => void frame.action(name)} Key={Key} />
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
          style={{ background: 'rgb(var(--lam-field))', border: '1px solid rgb(var(--lam-accent) / 0.5)' }}
          onClick={clearRefusal}
        >
          {refusal}
        </div>
      )}
    </header>
  );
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
  const { lattice, dispatch, undo, redo, canUndo, canRedo, replace } = store;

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
  const [reactor, setReactor] = useState(false);
  const [palette, setPalette] = useState(false);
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

  const context = useMemo<CommandContext>(
    () => ({ lattice, selected, canUndo, canRedo, staged: lattice.stage?.molecules ?? [] }),
    [lattice, selected, canUndo, canRedo],
  );

  /**
   * Running a command.
   *
   * Everything structural goes through `dispatch`, so a command and a dragged divider are the
   * same act. Only the things no operation can express -- undo, the theme, handing the window
   * back -- are handled here, and each is named rather than hidden behind a callback, so the list
   * of what the palette can do that the document cannot is short and visible.
   */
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
      case 'theme': onTheme(); break;
      case 'snap': onSnapMode(!snapMode); break;
      case 'forget': forgetStoredLattice(); window.location.reload(); break;
      case 'legacy': void returnToLegacy(); break;
      default: break;
    }
  }, [context, dispatch, replace, undo, redo, onTheme, onSnapMode, snapMode]);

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
        case 'leave': dispatch({ kind: 'unstage-molecule', molecule: null }); break;
        case 'stage': if (selected) dispatch({ kind: 'stage-molecule', molecule: selected }); break;
        case 'clear': dispatch({ kind: 'clear-surface', cleared: !anyCleared(lattice) }); break;
        case 'undo': undo(); break;
        case 'redo': redo(); break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dispatch, keymap, views, settings, developer, layer, selected, lattice, undo, redo]);

  const selection = useMemo(() => ({ selected, onSelect: setSelected, snapMode }), [selected, snapMode]);


  return (
    <SelectionProvider value={selection}>
      <Strip
        onReactor={() => setReactor((open) => !open)}
        onPalette={() => setPalette(true)}
        onViews={() => showViews(true)}
        onSettings={() => showSettings(!settings)}
        settingsOpen={settings}
        selected={selected}
        snapMode={snapMode}
        onSnapMode={onSnapMode}
        layer={layer}
        onLayer={(next) => { setLayer(next); rememberLayer(next); }}
        developer={developer}
        instrumentsOpen={instruments}
        onInstruments={() => setInstruments((open) => !open)}
      />
      {/*
        `isolation` makes the frame a stacking context of its own, which is what lets the
        background sit at a negative depth -- behind the page's static contents as well as its
        cards -- without slipping behind the window and disappearing.
      */}
      <main
        className={`relative min-h-0 flex-1 ${surfaceSwapped ? 'lam-swapped' : ''} ${layer === 'wiring' ? 'lam-layer-wiring' : ''}`}
        style={{ isolation: 'isolate' }}
      >
        <Background />
        <CellView cell={lattice.root} />
        {layer === 'wiring' && <Wiring lattice={lattice} />}
        <Launcher open={reactor} onClose={() => setReactor(false)} target={selected} />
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

  // Native atoms first, then the panels. A plugin switched on while Lambda is open re-runs this,
  // and registration is last-wins precisely so that is harmless.
  useEffect(() => {
    registerNativeAtoms();
    adoptPluginToolWindows();
  }, [plugins]);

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
