/**
 * The shell inside a detached OS window.
 *
 * Renders a single tool window in a frame with dock/detach/close controls wired back to the
 * main process. Appearance is initialized by the entry point; shell context is read from the
 * same preload bridge as the main renderer.
 */
import { useCallback, useEffect, useState } from 'react';
import { findToolWindow } from '../registry';
import { ToolWindowFrame } from '../chrome';
import { ShellContext, useShell } from '../shell';

export function DetachedToolWindow({ toolWindowId }: { toolWindowId: string }) {
  const definition = findToolWindow(toolWindowId);
  const [bounds, setBounds] = useState<{ x: number; y: number; width: number; height: number } | null>(null);

  // Wire up bounds-change events from main (sent on resize/move).
  useEffect(() => {
    window.electronAPI.onDetachedBounds((payload) => {
      setBounds(payload.bounds);
    });

    // Request initial bounds.
    window.electronAPI.detachedBounds(toolWindowId).then(setBounds).catch(() => {});

    // Report the close intent back to main.
    window.electronAPI.onDetachedClose((payload) => {
      if (payload.toolWindowId === toolWindowId) {
        window.electronAPI.detachedClose(toolWindowId);
      }
    });
  }, [toolWindowId]);

  const handleClose = useCallback(() => {
    window.electronAPI.detachedClose(toolWindowId);
  }, [toolWindowId]);

  const handleDock = useCallback(() => {
    // Close the detached window and tell the main renderer to dock it.
    window.electronAPI.detachedDock(toolWindowId).catch(() => {});
  }, [toolWindowId]);

  // The shell context for detached windows is the same as the main renderer — same providers,
  // same workspace, same conversation. We use the same provider.
  const shellContext = useShell();

  if (!definition) {
    return (
      <div className="flex h-screen items-center justify-center text-sm text-ink-3">
        Tool window not found: {toolWindowId}
      </div>
    );
  }

  return (
    <ShellContext.Provider value={shellContext}>
      <div className="flex h-screen w-screen flex-col overflow-hidden">
        <ToolWindowFrame
          definition={definition}
          floating
          onFloat={handleClose}
          onDock={handleDock}
          onClose={handleClose}
          placement={definition.anchor}
          onPlace={() => {}}
        >
          {definition.render({ floating: true, visible: true })}
        </ToolWindowFrame>
      </div>
    </ShellContext.Provider>
  );
}
