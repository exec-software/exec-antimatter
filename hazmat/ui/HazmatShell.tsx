/**
 * Hazmat's root.
 *
 * An alternative shell, not a page inside the current one: it owns the window, because menus and
 * panels are becoming atoms and there is nothing left for a surrounding chrome to be. The legacy
 * shell is chosen or not at mount, in `renderer/src/main.tsx`, and switching either way reloads.
 * Two full shells must never be alive at once — both would subscribe to the same stores and both
 * would think they owned the window.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
// Importing the plugin barrel is what puts the builtin plugins in the registry; the legacy shell
// does the same. Without it Hazmat adopts an empty list and the Reactor holds only native atoms.
import '../../renderer/src/plugins';
import { PluginHostProvider, usePluginRegistry } from '../../renderer/src/plugins/host';
import type { AppPage } from '../../renderer/src/types';
import type { PluginActionContext } from '../../renderer/src/plugins/types';
import { type TileArrangement, findMolecule, isSplit, isTile } from '../core/lattice';
import { findCell } from '../core/lattice';
import { PRESETS } from '../core/presets';
import { type CommandContext, commands } from '../core/commands';
import { CellView, MoleculeView, SelectionProvider } from './Cells';
import { Palette } from './Palette';
import { LatticeProvider, forgetStoredLattice, useLatticeStore } from './lattice-state';
import { Reactor } from './Reactor';
import { Screensaver, idleSeconds, useIdle } from './Screensaver';
import { Views } from './Views';
import { registerNativeAtoms } from './atoms';
import { adoptPluginToolWindows } from './registry';
import './theme.css';

const THEME_KEY = 'antimatter.hazmat.theme';

function useTheme() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try { return window.localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
  });
  const choose = useCallback((next: 'light' | 'dark') => {
    setTheme(next);
    try { window.localStorage.setItem(THEME_KEY, next); } catch { /* the choice simply will not persist */ }
  }, []);
  return [theme, choose] as const;
}

/** Hands the window back to the current interface. The mirror of the switch in legacy Settings. */
async function returnToLegacy(): Promise<void> {
  const developer = window.electronAPI?.developer;
  if (!developer) return;
  const current = await developer.get();
  await developer.set({ ...current, hazmat: { ...current.hazmat, enabled: false } });
  window.location.reload();
}

function Strip({ onReactor, onPalette, onViews, selected }: {
  onReactor(): void; onPalette(): void; onViews(): void; selected: string | null;
}) {
  const { lattice, dispatch, undo, redo, canUndo, canRedo, replace, refusal, clearRefusal } = useLatticeStore();
  const [menu, setMenu] = useState(false);
  const cell = selected ? findCell(lattice, selected) : null;

  return (
    <header className="relative z-40 flex shrink-0 items-center gap-3 px-3 py-1.5 text-[11px]">
      <span className="haz-dim" style={{ letterSpacing: '0.16em' }}>{lattice.name.toUpperCase()}</span>

      <button type="button" disabled={!canUndo} onClick={undo} className="haz-dim disabled:opacity-30">undo</button>
      <button type="button" disabled={!canRedo} onClick={redo} className="haz-dim disabled:opacity-30">redo</button>

      {cell && !isSplit(cell) && (
        <>
          <span className="haz-dim opacity-40">|</span>
          <button
            type="button" className="haz-dim hover:text-[rgb(var(--haz-accent))]"
            onClick={() => dispatch({ kind: 'split-cell', cell: cell.id, direction: 'row' })}
          >
            split across
          </button>
          <button
            type="button" className="haz-dim hover:text-[rgb(var(--haz-accent))]"
            onClick={() => dispatch({ kind: 'split-cell', cell: cell.id, direction: 'column' })}
          >
            split down
          </button>
          <button
            type="button" className="haz-dim hover:text-[rgb(var(--haz-accent))]"
            onClick={() => dispatch({ kind: 'collapse-cell', cell: cell.id })}
          >
            close
          </button>
          <select
            value={cell.kind === 'tile' ? `tile:${cell.arrangement}` : cell.kind}
            className="bg-transparent haz-dim outline-none"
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
            <option value="field">field</option>
            <option value="mount">single</option>
            <option value="tile:stack">tiled — stack</option>
            <option value="tile:columns">tiled — columns</option>
            <option value="tile:grid">tiled — grid</option>
            <option value="tile:hex">tiled — honeycomb</option>
          </select>
        </>
      )}

      <button
        type="button" className="ml-auto haz-dim hover:text-[rgb(var(--haz-accent))]"
        onClick={onViews} title="ctrl-shift-K"
      >
        arrangements
      </button>
      <button
        type="button" className="haz-dim hover:text-[rgb(var(--haz-accent))]"
        onClick={onPalette} title="ctrl-K"
      >
        commands
      </button>
      <button type="button" className="haz-accent" onClick={onReactor}>reactor</button>
      <button type="button" className="haz-dim hover:text-[rgb(var(--haz-accent))]" onClick={() => setMenu((open) => !open)}>
        settings
      </button>

      {menu && (
        <div
          className="absolute right-2 top-full mt-1 w-[260px] p-3 text-[11px]"
          style={{ background: 'rgb(var(--haz-field))', border: '1px solid rgb(var(--haz-line) / 0.4)' }}
        >
          <p className="mb-1 text-[9px] uppercase haz-dim" style={{ letterSpacing: '0.16em' }}>Arrangements</p>
          {PRESETS.map((preset) => (
            <button
              key={preset.id} type="button"
              className="block w-full py-1 text-left haz-ink hover:text-[rgb(var(--haz-accent))]"
              onClick={() => { replace(preset.build()); setMenu(false); }}
            >
              {preset.name}
              <span className="block text-[10px] haz-dim">{preset.description}</span>
            </button>
          ))}
          <button
            type="button"
            className="mt-2 block w-full py-1 text-left haz-dim hover:text-[rgb(var(--haz-accent))]"
            onClick={() => { forgetStoredLattice(); window.location.reload(); }}
          >
            forget this arrangement and start again
          </button>
          <p className="mb-1 mt-3 text-[9px] uppercase haz-dim" style={{ letterSpacing: '0.16em' }}>Interface</p>
          <button
            type="button"
            className="block w-full py-1 text-left haz-ink hover:text-[rgb(var(--haz-accent))]"
            onClick={() => { void returnToLegacy(); }}
          >
            return to the current interface
            <span className="block text-[10px] haz-dim">Reloads. Hazmat stays available in Settings.</span>
          </button>
        </div>
      )}

      {refusal && (
        <div
          role="alert"
          className="absolute left-1/2 top-full z-50 mt-1 -translate-x-1/2 px-2 py-1 text-[10px] haz-accent"
          style={{ background: 'rgb(var(--haz-field))', border: '1px solid rgb(var(--haz-accent) / 0.5)' }}
          onClick={clearRefusal}
        >
          {refusal}
        </div>
      )}
    </header>
  );
}

function Surface({ onTheme }: { onTheme(): void }) {
  const store = useLatticeStore();
  const { lattice, dispatch, undo, redo, canUndo, canRedo, replace } = store;
  const [selected, setSelected] = useState<string | null>(null);
  const [reactor, setReactor] = useState(false);
  const [palette, setPalette] = useState(false);
  // Read once: changing how long the window waits should not depend on a live settings channel
  // that does not exist yet, and a reload is already how Hazmat picks up its other choices.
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
    () => ({ lattice, selected, canUndo, canRedo, focused: lattice.focused ?? null }),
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
      case 'views': setViews(true); break;
      case 'theme': onTheme(); break;
      case 'forget': forgetStoredLattice(); window.location.reload(); break;
      case 'legacy': void returnToLegacy(); break;
      default: break;
    }
  }, [context, dispatch, replace, undo, redo, onTheme]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPalette((open) => !open);
      }
      // Escape is what everyone already presses to leave something that filled the screen.
      if (event.key === 'Escape') dispatch({ kind: 'focus-molecule', molecule: null });
      // The overview, in the place the desktops put it: one chord away, over everything.
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setViews((shown) => !shown);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dispatch]);

  const selection = useMemo(() => ({ selected, onSelect: setSelected }), [selected]);
  const focused = lattice.focused ? findMolecule(lattice, lattice.focused) : null;

  return (
    <SelectionProvider value={selection}>
      <Strip
        onReactor={() => setReactor((open) => !open)}
        onPalette={() => setPalette(true)}
        onViews={() => setViews(true)}
        selected={selected}
      />
      <main className="relative min-h-0 flex-1">
        {focused
          ? (
            <div className="relative h-full w-full">
              <MoleculeView molecule={focused.molecule} />
              <button
                type="button"
                className="absolute right-2 top-2 z-10 px-2 py-1 text-[10px] haz-dim hover:text-[rgb(var(--haz-accent))]"
                style={{ background: 'rgb(var(--haz-field))', border: '1px solid rgb(var(--haz-line) / 0.4)' }}
                onClick={() => dispatch({ kind: 'focus-molecule', molecule: null })}
              >
                leave full screen &middot; esc
              </button>
            </div>
          )
          : <CellView cell={lattice.root} />}
        <Reactor open={reactor} onClose={() => setReactor(false)} target={selected} onPlace={place} />
        <Views open={views} onClose={() => setViews(false)} />
        {idle && (
          <Screensaver>
            {focused ? <MoleculeView molecule={focused.molecule} /> : <CellView cell={lattice.root} />}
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

export function HazmatShell() {
  const [theme, chooseTheme] = useTheme();
  const { plugins } = usePluginRegistry();

  // Native atoms first, then the panels. A plugin switched on while Hazmat is open re-runs this,
  // and registration is last-wins precisely so that is harmless.
  useEffect(() => {
    registerNativeAtoms();
    adoptPluginToolWindows();
  }, [plugins]);

  /**
   * A partial shell context, honestly partial.
   *
   * The legacy shell builds this from state Hazmat does not have yet — the open conversation, the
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
    <div className="hazmat flex h-screen w-screen flex-col overflow-hidden" data-hazmat-theme={theme}>
      <PluginHostProvider context={context}>
        <LatticeProvider>
          <Surface onTheme={() => chooseTheme(theme === 'dark' ? 'light' : 'dark')} />
        </LatticeProvider>
      </PluginHostProvider>
    </div>
  );
}
