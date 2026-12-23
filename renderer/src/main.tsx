import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { initializeAppearance } from './appearance';
import { initializeDesktopPreferences } from './desktopPreferences';
import { Splash, type Surface, surfaceFromUrl } from './Splash';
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

/**
 * In development, ask before opening.
 *
 * Antimatter is the application an agent runs inside, so being unable to get back to the
 * interface that works is not an inconvenience -- it is the agent losing its hands. Asking at
 * startup means reverting never depends on the new surface being well enough to show its own
 * settings screen.
 *
 * Bypassed by `?surface=legacy` or `?surface=lambda`, so a script still launches without
 * anybody present: a prompt that blocks an unattended start would be the same failure arriving
 * from the other side.
 */
const asking = import.meta.env?.DEV === true && surfaceFromUrl() === null;

function mount(surface: Surface): void {
  root.render(
    <React.StrictMode>
      <App surface={surface} />
    </React.StrictMode>
  );
}

if (asking) {
  root.render(<Splash onChoose={(surface) => { void remember(surface).then(() => mount(surface)); }} />);
} else {
  const asked = surfaceFromUrl();
  if (asked) mount(asked);
  else {
    /* The same screen without the choice: there is real work between launch and a usable
       window, and a blank frame for a second and a half reads as a failed start. */
    root.render(<Splash />);
    void chosenShell().then((lambda) => mount(lambda ? 'lambda' : 'legacy'));
  }
}

/**
 * Keep the stored setting in step with the splash.
 *
 * Otherwise the two disagree the moment anything else reads the setting -- a packaged build, a
 * reload that skips the splash, the settings screen itself -- and a choice that does not stick
 * is worse than no choice at all.
 */
async function remember(surface: Surface): Promise<void> {
  const developer = window.electronAPI?.developer;
  if (!developer) return;
  try {
    /*
      Read then write the whole settings object, because `set` replaces it. Writing only the
      field would discard every other developer setting, which is a quiet way to undo somebody's
      configuration at the one moment they are not looking at it.
    */
    const current = await developer.get();
    await developer.set({ ...current, lambda: { ...current.lambda, enabled: surface === 'lambda' } });
  } catch (error) {
    console.warn('Could not record which interface was chosen.', error);
  }
}
