/**
 * Loading the plugins. Importing this module is what puts them in the registry, so the shell
 * imports it once and then only ever talks to the registry.
 */
import './agents/plugin';
import './builtin/sources';
import './snitch/plugin';
import './terminal/plugin';
import './preview/plugin';
import './vitals/plugin';

export { listPlugins, toolWindows, toolWindowsAt, findToolWindow, registerPlugin } from './registry';
export { revealToolWindow, useToolWindowLayout, type ToolWindowLayout } from './layout';
export { Dock, DropConsole, FloatingLayer, ToolStripe } from './ToolWindowHost';
export { ShellProvider, useShell } from './shell';
export type {
  AntimatterPlugin,
  ModelSelectionRequest,
  ShellContextValue,
  ToolWindowAnchor,
  ToolWindowDef,
} from './types';
