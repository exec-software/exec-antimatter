import { Suspense, lazy } from 'react';
import { Box } from 'lucide-react';
import { registerPlugin } from '../registry';
import type { ToolWindowProps } from '../types';

/**
 * Loaded on first open, not with the shell.
 *
 * three.js and its loaders are about 700 KiB of the bundle, and most sessions never open this
 * panel. Importing it eagerly made every cold start pay for a 3D renderer that nobody asked for,
 * so the panel is split into a chunk of its own and fetched when someone actually reveals it.
 */
const ModelStudioPanel = lazy(async () => ({ default: (await import('./ModelStudioPanel')).ModelStudioPanel }));

function LazyPanel(props: ToolWindowProps) {
  return (
    <Suspense fallback={(
      <div className="flex h-full items-center justify-center text-xs text-neutral-500">Loading the 3D renderer…</div>
    )}
    >
      <ModelStudioPanel {...props} />
    </Suspense>
  );
}

const panelId = 'modelStudio.panel';
const openPanel = 'modelStudio.open';

/**
 * 3D Studio — models, materials and shaders beside the conversation.
 *
 * A docked right-hand panel rather than a page, because of what reviewing a generated asset
 * actually involves: you are comparing it against concept art that is in the chat and a brief you
 * wrote a few messages up, and then saying what is wrong with it. A full-screen workbench hides
 * both of those at the moment they matter most.
 *
 * Wider than Preview's default, and the reason is the statistics strip. A triangle count, a UV-set
 * count and a missing-map count are the figures that decide whether a bake is usable, and at 480
 * pixels they wrap into something nobody reads.
 */
export const modelStudioPlugin = registerPlugin({
  id: 'antimatter.modelStudio',
  name: '3D Studio',
  version: '1.0.0',
  description: 'Generate, inspect, texture and shade 3D assets alongside the conversation.',
  actions: [{
    id: openPanel,
    title: '3D Studio',
    description: 'Open the 3D workbench: viewport, statistics, materials, shaders and notes',
    icon: Box,
    run: ({ openToolWindow }) => openToolWindow(panelId),
  }],
  menus: [{ id: 'tools', title: 'Tools', order: 10, actions: [openPanel] }],
  toolWindows: [{
    id: panelId,
    title: '3D Studio',
    icon: Box,
    anchor: 'right',
    description: 'Review and shade 3D assets beside your conversation',
    defaultSize: 560,
    floatSize: { width: 1080, height: 780 },
    render: (props) => <LazyPanel {...props} />,
  }],
});
