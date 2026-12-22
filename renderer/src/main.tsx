import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { HazmatShell } from '../../hazmat/ui/HazmatShell';
import { initializeAppearance } from './appearance';
import { initializeDesktopPreferences } from './desktopPreferences';
import './index.css';

initializeAppearance(window.electronAPI?.appearance);
initializeDesktopPreferences(window.electronAPI?.desktop);

/**
 * Which interface opens.
 *
 * Read once, here, because Hazmat is a whole shell rather than a page: two of them alive at once
 * would both subscribe to the same stores and both believe they owned the window. Switching either
 * way reloads, which is why neither settings screen offers a live toggle.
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
    return settled?.hazmat?.enabled === true;
  } catch (error) {
    console.warn('Could not read which interface to open; opening the current one.', error);
    return false;
  }
}

const root = ReactDOM.createRoot(document.getElementById('root')!);

void chosenShell().then((hazmat) => {
  root.render(
    <React.StrictMode>
      {hazmat ? <HazmatShell /> : <App />}
    </React.StrictMode>
  );
});
