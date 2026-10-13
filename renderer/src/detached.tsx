/**
 * Detached tool window renderer.
 *
 * Loads a single tool window into its own OS window. Appearance, shell context, and tool window
 * content are shared with the main renderer through the plugin registry and the preload bridge.
 */
import { createRoot } from 'react-dom/client';
import { initializeAppearance } from './appearance';
import { DetachedToolWindow } from './plugins/detached/DetachedToolWindow';
import './index.css';

// The detached window reads its identity from IPC on first paint.
let toolWindowId: string | null = null;

// Initialize appearance from the preload's snapshot.
initializeAppearance(window.electronAPI.appearance);

// Listen for the main process to tell us which tool window to render.
window.electronAPI.onDetachedReady(({ toolWindowId: id }) => {
  toolWindowId = id;
  mount();
});

function mount() {
  if (!toolWindowId) return;
  const container = document.getElementById('root');
  if (!container) return;
  const root = createRoot(container);
  root.render(<DetachedToolWindow toolWindowId={toolWindowId} />);
}
