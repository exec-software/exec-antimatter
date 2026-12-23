import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { initializeAppearance } from './appearance';
import { initializeDesktopPreferences } from './desktopPreferences';
import './index.css';

initializeAppearance(window.electronAPI?.appearance);
initializeDesktopPreferences(window.electronAPI?.desktop);

/**
 * Which interface opens.
 *
 * Read once, here, because Lambda is a whole shell rather than a page: two of them alive at once
 * would both subscribe to the same stores and both believe they owned the window. Switching either
 * way reloads, which is why neither settings screen offers a live toggle.
 *
 * Either way it is App that mounts. Lambda replaced it once, and the cost of that was the whole
 * application: the conversations, the streaming, the models and the persistence all live in App's
 * state, so a shell mounted beside it had an interface and nothing to show in it. Antimatter is
 * the host and Lambda is the surface -- App keeps the state and hands over what the surface needs
 * (`chatSurface.tsx`), which is also the arrangement Anomalous needs to work for every
 * application rather than just this one.
 *
 * Every failure path lands on the current interface. A setting that cannot be read, a main process
 * too old to have the field, an IPC that never answers -- none of those are reasons to withhold
 * the interface that works, so the unknown case is not "wait and see" but "open the legacy shell".
 */
async function chosenShell(): Promise<boolean> {
  const developer = window.electronAPI?.developer;
  if (!developer) return false;
  try {
    const settled = await Promise.race([
      developer.get(),
      new Promise<null>((resolve) => { window.setTimeout(() => resolve(null), 2000); }),
    ]);
    return settled?.lambda?.enabled === true;
  } catch (error) {
    console.warn('Could not read which interface to open; opening the current one.', error);
    return false;
  }
}

const root = ReactDOM.createRoot(document.getElementById('root')!);

void chosenShell().then((lambda) => {
  root.render(
    <React.StrictMode>
      <App surface={lambda ? 'lambda' : 'legacy'} />
    </React.StrictMode>
  );
});
