import { Suspense, lazy } from 'react';
import { Boxes } from 'lucide-react';
import { registerPlugin } from '../registry';
import type { ToolWindowProps } from '../types';

/** Loaded on first open, like 3D Studio, so the shell does not carry a panel most sessions skip. */
const NibEnginePanel = lazy(async () => ({ default: (await import('./NibEnginePanel')).NibEnginePanel }));

function LazyPanel(props: ToolWindowProps) {
  return (
    <Suspense fallback={<div className="p-4 text-xs text-neutral-500">Loading the engine panel…</div>}>
      <NibEnginePanel {...props} />
    </Suspense>
  );
}

const panelId = 'nibEngine.panel';
const openPanel = 'nibEngine.open';

/**
 * Nib Engine — build targets, stages and launches beside the conversation.
 *
 * A docked panel rather than a page, for the same reason Visual Studio puts UnrealVS on a toolbar
 * instead of in a dialog: the point is to start a build without leaving what you were reading.
 * Here what you were reading is usually the compiler error Atoma just explained.
 */
registerPlugin({
  id: 'antimatter.nibEngine',
  name: 'Nib Engine',
  version: '1.0.0',
  description: 'Build, run and diagnose the engine targets declared by the open workspace',
  actions: [{
    id: openPanel,
    title: 'Nib Engine',
    description: 'Show the engine build pipeline for this workspace',
    icon: Boxes,
    run: ({ openToolWindow }) => openToolWindow(panelId),
  }],
  menus: [{ id: 'tools', title: 'Tools', order: 10, actions: [openPanel] }],
  toolWindows: [{
    id: panelId,
    title: 'Nib Engine',
    icon: Boxes,
    anchor: 'right',
    description: 'Engine targets, build stages and launches for the open workspace',
    defaultSize: 520,
    floatSize: { width: 920, height: 760 },
    render: (props) => <LazyPanel {...props} />,
  }],
});
