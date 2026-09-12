import { SquareTerminal } from 'lucide-react';
import { registerPlugin } from '../registry';
import { TerminalPanel } from './TerminalPanel';

/**
 * Terminal — a real shell under the conversation.
 *
 * Anchored at the bottom, so it slides in under the chat and takes width rather than stealing
 * it. One session, no tabs: the shell is the interface, and a second layer of its own would be
 * two things to learn instead of one.
 */
export const terminalPlugin = registerPlugin({
  id: 'antimatter.terminal',
  name: 'Terminal',
  version: '1.0.0',
  description: 'A shell in the workspace the tools are pointed at',
  toolWindows: [
    {
      id: 'terminal.shell',
      title: 'Terminal',
      icon: SquareTerminal,
      anchor: 'bottom',
      description: 'A shell in your workspace',
      defaultSize: 280,
      floatSize: { width: 760, height: 400 },
      render: () => <TerminalPanel />,
    },
  ],
});
