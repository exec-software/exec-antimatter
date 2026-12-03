import { Bug, Zap } from 'lucide-react';
import { registerPlugin } from '../registry';
import { SnitchPanel } from './SnitchPanel';
import { PipelinePanel } from './PipelinePanel';
import { usePipelineCount } from './store';

const itemsId = 'snitch.items';
const pipelineId = 'snitch.pipeline';
const openItems = 'snitch.open-items';
const openPipeline = 'snitch.open-pipeline';

/**
 * Snitch — Antimatter's first plugin.
 *
 * It is the exec-snitch concept brought inside: multi-project issue and request tracking, kept
 * in the same YAML-and-Markdown files, with the piece a standalone tracker cannot have — the
 * agent that fixes the bug is already here, so filing one and dispatching it are the same panel.
 */
export const snitchPlugin = registerPlugin({
  id: 'antimatter.snitch',
  name: 'Snitch',
  version: '1.0.0',
  description: 'Multi-project issues and requests, with one-click fixes through the orchestrator.',
  actions: [
    {
      id: openItems,
      title: 'Snitch',
      description: 'Open issues and requests across your projects',
      icon: Bug,
      run: ({ openToolWindow }) => openToolWindow(itemsId),
    },
    {
      id: openPipeline,
      title: 'Fix pipeline',
      description: 'Show fixes currently in the pipeline',
      icon: Zap,
      run: ({ openToolWindow }) => openToolWindow(pipelineId),
    },
  ],
  menus: [{ id: 'tools', title: 'Tools', order: 10, actions: [openItems, openPipeline] }],
  toolWindows: [
    {
      id: itemsId,
      title: 'Snitch',
      icon: Bug,
      anchor: 'right',
      launcher: 'menu',
      description: 'Issues and requests across your projects',
      defaultSize: 340,
      floatSize: { width: 480, height: 620 },
      useBadge: usePipelineCount,
      render: () => <SnitchPanel />,
    },
    {
      id: pipelineId,
      title: 'Fixes',
      icon: Zap,
      anchor: 'bottom',
      launcher: 'menu',
      description: 'What the fix pipeline is working on',
      defaultSize: 260,
      floatSize: { width: 720, height: 380 },
      useBadge: usePipelineCount,
      render: () => <PipelinePanel />,
    },
  ],
});
