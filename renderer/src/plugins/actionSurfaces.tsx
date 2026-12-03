import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { ChevronDown } from 'lucide-react';
import { showToast } from '../toasts';
import { PluginContributionBoundary } from './PluginContributionBoundary';
import { usePluginHost, usePluginRegistry } from './host';
import type { PluginActionContext, PluginActionDef, PluginToolbarLocation } from './types';

type Action = { definition: PluginActionDef; enabled: boolean };

const buttonStyle = 'inline-flex min-w-0 items-center gap-1.5 rounded px-2 py-1 text-left text-xs text-ink-2 enabled:hover:bg-surface-3 enabled:hover:text-ink focus-visible:outline focus-visible:outline-1 focus-visible:outline-primary disabled:opacity-45';

function matches(condition: PluginActionDef['visible'], host: PluginActionContext): boolean {
  try {
    return condition?.(host) ?? true;
  } catch {
    return false;
  }
}

function useActions() {
  const registry = usePluginRegistry();
  const host = usePluginHost();
  const definitions = new Map(registry.actions.map((action) => [action.id, action]));

  function resolve(ids: readonly string[] = []): Action[] {
    return ids.flatMap((id) => {
      const definition = definitions.get(id);
      if (!definition || !matches(definition.visible, host)) return [];
      return [{ definition, enabled: matches(definition.enabled, host) }];
    });
  }

  async function invoke(action: PluginActionDef) {
    try {
      if (!await host.runAction(action.id)) {
        showToast({ tone: 'warning', title: `${action.title} is unavailable`, key: `plugin-action:${action.id}` });
      }
    } catch (error) {
      showToast({
        tone: 'danger',
        title: `${action.title} failed`,
        body: error instanceof Error ? error.message : String(error),
        key: `plugin-action:${action.id}`,
      });
    }
  }

  return { registry, resolve, invoke };
}

function ActionButton({ action: { definition, enabled }, onClick, inMenu = false }: {
  action: Action;
  onClick(): void;
  inMenu?: boolean;
}) {
  const Icon = definition.icon;
  return (
    <button type="button" onClick={onClick} disabled={!enabled} title={definition.description ?? definition.title}
      className={`${buttonStyle} ${inMenu ? 'w-full' : ''}`}>
      {Icon && <span aria-hidden="true" className="flex shrink-0"><Icon size={13} /></span>}
      <span className="truncate">{definition.title}</span>
    </button>
  );
}

function focusMenuItem(event: KeyboardEvent<HTMLDivElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')];
  if (!buttons.length) return;
  event.preventDefault();
  const current = buttons.findIndex((button) => button === event.target);
  const direction = event.key === 'ArrowUp' ? -1 : 1;
  const next = (current + direction + buttons.length) % buttons.length;
  if (event.key === 'Home') buttons[0]?.focus();
  else if (event.key === 'End') buttons.at(-1)?.focus();
  else buttons[next]?.focus();
}

function PluginMenu({ title, actions, expanded, onToggle, onSelect }: {
  title: string;
  actions: Action[];
  expanded: boolean;
  onToggle(): void;
  onSelect(action: PluginActionDef): void;
}) {
  const triggerId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const entryEdge = useRef<'first' | 'last' | null>(null);

  function focusEdge(edge: 'first' | 'last') {
    const buttons = popup.current?.querySelectorAll<HTMLButtonElement>('button:enabled');
    if (buttons?.length) buttons[edge === 'first' ? 0 : buttons.length - 1]?.focus();
  }

  useEffect(() => {
    if (expanded && entryEdge.current) focusEdge(entryEdge.current);
    entryEdge.current = null;
  }, [expanded]);

  useLayoutEffect(() => {
    const panel = popup.current;
    const anchor = trigger.current;
    if (!panel || !anchor) return;
    const fit = () => {
      const right = anchor.getBoundingClientRect().left + panel.offsetWidth;
      panel.style.left = `${Math.min(0, window.innerWidth - 8 - right)}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [expanded, actions]);

  return (
    <div className="relative" onKeyDown={(event) => {
      if (event.key !== 'Escape' || !expanded) return;
      event.preventDefault();
      event.stopPropagation();
      trigger.current?.focus();
      onToggle();
    }}>
      <button type="button" ref={trigger} id={triggerId} aria-expanded={expanded}
        aria-controls={expanded ? `${triggerId}-actions` : undefined} onClick={onToggle}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          const edge = event.key === 'ArrowDown' ? 'first' : 'last';
          if (expanded) focusEdge(edge);
          else {
            entryEdge.current = edge;
            onToggle();
          }
        }}
        className={`${buttonStyle} whitespace-nowrap ${expanded ? 'bg-surface-3 text-ink' : ''}`}>
        {title}<ChevronDown size={11} aria-hidden="true" />
      </button>
      {expanded && (
        <div ref={popup} id={`${triggerId}-actions`} role="group" aria-labelledby={triggerId} onKeyDown={focusMenuItem}
          className="absolute left-0 top-full z-50 mt-1 flex max-h-[min(70vh,24rem)] w-max min-w-40 max-w-[20rem] flex-col overflow-y-auto rounded-md border border-line bg-surface-2 p-1 shadow-lg">
          {actions.map((action) => (
            <ActionButton key={action.definition.id} action={action} inMenu onClick={() => {
              trigger.current?.focus();
              onSelect(action.definition);
            }} />
          ))}
        </div>
      )}
    </div>
  );
}

export function PluginMenuBar() {
  const { registry, resolve, invoke } = useActions();
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const menuBar = useRef<HTMLElement>(null);
  const menus = registry.menus.map((menu) => ({ menu, actions: resolve(menu.actions) }))
    .filter(({ actions }) => actions.length > 0);
  const openMenuExists = menus.some(({ menu }) => menu.id === openMenuId);

  useEffect(() => {
    if (openMenuId === null) return;
    if (!openMenuExists) {
      setOpenMenuId(null);
      return;
    }
    function dismissOutside(event: PointerEvent) {
      if (!menuBar.current?.contains(event.target as Node)) setOpenMenuId(null);
    }
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, [openMenuExists, openMenuId]);

  if (!menus.length) return null;
  return (
    <nav ref={menuBar} aria-label="Plugin menus" className="flex min-w-0 flex-wrap items-center gap-0.5"
      style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpenMenuId(null);
      }}>
      {menus.map(({ menu, actions }) => (
        <PluginMenu key={menu.id} title={menu.title} actions={actions} expanded={openMenuId === menu.id}
          onToggle={() => setOpenMenuId((current) => current === menu.id ? null : menu.id)}
          onSelect={(action) => {
            setOpenMenuId(null);
            void invoke(action);
          }} />
      ))}
    </nav>
  );
}

export function PluginToolbar({ location }: { location: PluginToolbarLocation }) {
  const { registry, resolve, invoke } = useActions();
  const toolbars = registry.toolbars.filter((toolbar) => toolbar.location === location)
    .map((toolbar) => ({ toolbar, actions: resolve(toolbar.actions) }))
    .filter(({ toolbar, actions }) => toolbar.render || actions.length);

  if (!toolbars.length) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      {toolbars.map(({ toolbar, actions }) => {
        const CustomToolbar = toolbar.render;
        return (
          <div key={toolbar.id} role="group" aria-label={toolbar.title} className="flex min-w-0 flex-wrap items-center gap-1">
            {actions.map((action) => (
              <ActionButton key={action.definition.id} action={action} onClick={() => void invoke(action.definition)} />
            ))}
            {CustomToolbar && (
              <PluginContributionBoundary label={toolbar.title} resetKey={CustomToolbar}>
                <CustomToolbar />
              </PluginContributionBoundary>
            )}
          </div>
        );
      })}
    </div>
  );
}
