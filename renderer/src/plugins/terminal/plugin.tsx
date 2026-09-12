import { SquareTerminal } from 'lucide-react';
import { registerPlugin } from '../registry';
import { TerminalPanel } from './TerminalPanel';

/**
 * Terminal — a console over the conversation.
 *
 * Anchored at the top, where it drops down over the chat and pulls back up out of it: Ctrl+`,
 * run the thing, Ctrl+` again, and the conversation is exactly where you left it. One session,
 * no tabs — the shell is already an interface, and a second one around it is two things to
 * learn instead of one.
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
      anchor: 'top',
      description: 'A shell in your workspace (Ctrl+`)',
      defaultSize: 300,
      floatSize: { width: 760, height: 400 },
      render: ({ visible }) => <TerminalPanel visible={visible} />,
    },
  ],
});
