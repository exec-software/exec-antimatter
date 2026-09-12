import { useCallback, useEffect, useMemo, useState } from 'react';
import { findToolWindow, toolWindowsAt } from './registry';
import type { ToolWindowAnchor, ToolWindowDef } from './types';

/**
 * Where every tool window is, and how big.
 *
 * One docked window is visible per anchor at a time, exactly like a JetBrains stripe: clicking
 * the icon that is already showing puts it away. A window that is floating has left its anchor
 * entirely and lives in the floating layer until it is docked again.
 *
 * The whole thing is one serialisable object so the layout survives a reload; it is a per-machine
 * preference, so a storage failure costs the arrangement and nothing else.
 */

export interface FloatRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutState {
  /** The docked window on screen for each anchor, or null when that side is collapsed. */
  active: Record<ToolWindowAnchor, string | null>;
  /** Docked extent per anchor: width for left and right, height for bottom. */
  size: Record<ToolWindowAnchor, number>;
  /** Floating window ids, bottom of the stack first. */
  floating: string[];
  geometry: Record<string, FloatRect>;
}

const STORAGE_KEY = 'antimatter.toolWindows';

export const DOCK_LIMITS: Record<ToolWindowAnchor, { min: number; max: number }> = {
  left: { min: 220, max: 560 },
  right: { min: 260, max: 720 },
  bottom: { min: 140, max: 640 },
  top: { min: 140, max: 720 },
};

const DEFAULT_LAYOUT: LayoutState = {
  active: { left: null, right: null, bottom: null, top: null },
  size: { left: 280, right: 340, bottom: 240, top: 300 },
  floating: [],
  geometry: {},
};

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function load(): LayoutState {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return DEFAULT_LAYOUT;
    const parsed = JSON.parse(stored) as Partial<LayoutState>;
    return {
      active: { ...DEFAULT_LAYOUT.active, ...(parsed.active ?? {}) },
      size: { ...DEFAULT_LAYOUT.size, ...(parsed.size ?? {}) },
      floating: Array.isArray(parsed.floating) ? parsed.floating : [],
      geometry: parsed.geometry ?? {},
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

/** A new floating window lands near the middle, stepped so a second one does not hide the first. */
function defaultRect(definition: ToolWindowDef, taken: number): FloatRect {
  const width = definition.floatSize?.width ?? 460;
  const height = definition.floatSize?.height ?? 420;
  const step = (taken % 6) * 28;
  return {
    x: Math.max(24, Math.round((window.innerWidth - width) / 2) + step),
    y: Math.max(24, Math.round((window.innerHeight - height) / 3) + step),
    width,
    height,
  };
}

export interface ToolWindowLayout {
  layout: LayoutState;
  /** The docked window for an anchor, when there is one and it is not floating. */
  dockedAt(anchor: ToolWindowAnchor): ToolWindowDef | null;
  isOpen(id: string): boolean;
  isFloating(id: string): boolean;
  toggle(id: string): void;
  close(id: string): void;
  float(id: string): void;
  dock(id: string): void;
  focus(id: string): void;
  setDockSize(anchor: ToolWindowAnchor, size: number): void;
  setRect(id: string, rect: FloatRect): void;
  rect(id: string): FloatRect;
}

export function useToolWindowLayout(): ToolWindowLayout {
  const [layout, setLayout] = useState<LayoutState>(load);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
    } catch {
      // Storage unavailable: the arrangement lasts for this session only.
    }
  }, [layout]);

  const isFloating = useCallback((id: string) => layout.floating.includes(id), [layout.floating]);

  const isOpen = useCallback(
    (id: string) => layout.floating.includes(id) || Object.values(layout.active).includes(id),
    [layout]
  );

  const close = useCallback((id: string) => {
    setLayout((prev) => {
      const anchor = (Object.keys(prev.active) as ToolWindowAnchor[]).find((key) => prev.active[key] === id);
      return {
        ...prev,
        active: anchor ? { ...prev.active, [anchor]: null } : prev.active,
        floating: prev.floating.filter((entry) => entry !== id),
      };
    });
  }, []);

  const focus = useCallback((id: string) => {
    setLayout((prev) =>
      prev.floating.includes(id) && prev.floating[prev.floating.length - 1] !== id
        ? { ...prev, floating: [...prev.floating.filter((entry) => entry !== id), id] }
        : prev
    );
  }, []);

  const toggle = useCallback((id: string) => {
    const definition = findToolWindow(id);
    if (!definition) return;

    setLayout((prev) => {
      if (prev.floating.includes(id)) {
        return { ...prev, floating: prev.floating.filter((entry) => entry !== id) };
      }
      const showing = prev.active[definition.anchor] === id;
      return {
        ...prev,
        active: { ...prev.active, [definition.anchor]: showing ? null : id },
        size: {
          ...prev.size,
          [definition.anchor]: definition.defaultSize
            ? Math.max(prev.size[definition.anchor], definition.defaultSize)
            : prev.size[definition.anchor],
        },
      };
    });
  }, []);

  const float = useCallback((id: string) => {
    const definition = findToolWindow(id);
    if (!definition) return;

    setLayout((prev) => ({
      ...prev,
      active: { ...prev.active, [definition.anchor]: prev.active[definition.anchor] === id ? null : prev.active[definition.anchor] },
      floating: prev.floating.includes(id) ? prev.floating : [...prev.floating, id],
      geometry: prev.geometry[id] ? prev.geometry : { ...prev.geometry, [id]: defaultRect(definition, prev.floating.length) },
    }));
  }, []);

  const dock = useCallback((id: string) => {
    const definition = findToolWindow(id);
    if (!definition) return;

    setLayout((prev) => ({
      ...prev,
      floating: prev.floating.filter((entry) => entry !== id),
      active: { ...prev.active, [definition.anchor]: id },
    }));
  }, []);

  const setDockSize = useCallback((anchor: ToolWindowAnchor, size: number) => {
    const { min, max } = DOCK_LIMITS[anchor];
    setLayout((prev) => ({ ...prev, size: { ...prev.size, [anchor]: clamp(Math.round(size), min, max) } }));
  }, []);

  const setRect = useCallback((id: string, rect: FloatRect) => {
    setLayout((prev) => ({ ...prev, geometry: { ...prev.geometry, [id]: rect } }));
  }, []);

  /**
   * Ctrl+` drops the console — the key Quake gave everyone the reflex for, and the one most
   * editors kept for the same job. Bound in the capture phase so it still works while the
   * terminal has focus and would otherwise swallow it.
   */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.code !== 'Backquote' && event.key !== '`') return;

      const console_ = toolWindowsAt('top')[0];
      if (!console_) return;

      event.preventDefault();
      event.stopPropagation();
      toggle(console_.id);
    };

    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [toggle]);

  const dockedAt = useCallback(
    (anchor: ToolWindowAnchor) => {
      const id = layout.active[anchor];
      if (!id || layout.floating.includes(id)) return null;
      return findToolWindow(id) ?? null;
    },
    [layout]
  );

  const rect = useCallback(
    (id: string) => layout.geometry[id] ?? defaultRect(findToolWindow(id) ?? ({} as ToolWindowDef), 0),
    [layout.geometry]
  );

  return useMemo(
    () => ({ layout, dockedAt, isOpen, isFloating, toggle, close, float, dock, focus, setDockSize, setRect, rect }),
    [layout, dockedAt, isOpen, isFloating, toggle, close, float, dock, focus, setDockSize, setRect, rect]
  );
}
