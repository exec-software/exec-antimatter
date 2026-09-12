import type { ComponentType, ReactNode } from 'react';
import type { AppPage, ProviderConfig } from '../types';

/**
 * What a plugin may contribute to the Antimatter shell.
 *
 * The unit is the tool window, borrowed from JetBrains because the behaviour is worth copying:
 * an icon on a stripe at the edge of the window, a panel that slides out over the side it is
 * anchored to, and the freedom to tear that panel off and leave it floating. A plugin declares
 * one and never has to know which of those states it is being rendered in.
 */

export type ToolWindowAnchor = 'left' | 'right' | 'bottom';

/**
 * What the shell hands a tool window about the app around it — the host API, and the only way a
 * plugin is supposed to reach the rest of Antimatter. It is deliberately small: what the user is
 * looking at, what model is answering, and the two things a panel needs to do to the shell.
 */
export interface ShellContextValue {
  /** The directory chat tools are pointed at, when the user has chosen one. */
  workspace: string | null;
  /** The conversation on screen, so a tool window can act on what the user is looking at. */
  conversation: { id: string; title: string; transcript(): string } | null;
  /** Inference sources, and the one the open conversation is using. */
  sources: { providers: ProviderConfig[]; activeProviderId: string; activeModelId: string };
  selectProvider(id: string): void;
  openPage(page: AppPage): void;
}

export interface ToolWindowProps {
  /** True while this instance is the one on screen; a hidden window is not rendered at all. */
  floating: boolean;
}

export interface ToolWindowDef {
  id: string;
  /** Shown in the tool window header and, rotated, on the stripe button. */
  title: string;
  icon: ComponentType<{ size?: number | string; className?: string }>;
  anchor: ToolWindowAnchor;
  /** One line, shown as the stripe button's tooltip. */
  description?: string;
  /** Docked width (left/right) or height (bottom), in pixels. */
  defaultSize?: number;
  /** Starting size of the floating window. */
  floatSize?: { width: number; height: number };
  /**
   * A count to show on the stripe button — how many items are in flight, how many problems
   * there are. Called as a hook from the button, so it may use state and effects.
   */
  useBadge?: () => number | null;
  render(props: ToolWindowProps): ReactNode;
}

export interface AntimatterPlugin {
  id: string;
  name: string;
  version: string;
  description: string;
  toolWindows: ToolWindowDef[];
}
