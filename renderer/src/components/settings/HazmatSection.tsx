import { useEffect, useState } from 'react';
import { FlaskConical } from 'lucide-react';
import { announceDeveloperSettings } from '../../lib/developerSettingsChanged';
import type { HazmatSettings } from '../../types';

const FALLBACK: HazmatSettings = { enabled: false };

const STALE_BUILD =
  'This copy of Antimatter is running an older main process, which has no such setting — so there is nothing ' +
  'here to turn on yet. Restart Antimatter and it will appear.';

/**
 * Hazmat, the next interface.
 *
 * The switch is here rather than on the Developer page because it is not about how a turn is run;
 * it is about which interface this copy of Antimatter opens in. Hazmat replaces the whole shell,
 * so turning it on reloads the window rather than swapping a panel.
 *
 * The matching switch lives in Hazmat's own settings, and sets the same field back. Neither
 * interface is a dead end -- that reciprocity is the point, and it is why this is a stored setting
 * rather than a build flag.
 */
export function HazmatSection() {
  const [value, setValue] = useState<HazmatSettings | null>(null);
  const [error, setError] = useState('');

  /** A main process that predates the setting answers without the field; say so, do not grey out. */
  const settled = (stored: { hazmat?: HazmatSettings }): boolean => {
    if (stored.hazmat) {
      setValue(stored.hazmat);
      return true;
    }
    setValue(null);
    setError(STALE_BUILD);
    return false;
  };

  useEffect(() => {
    let cancelled = false;
    window.electronAPI.developer
      .get()
      .then((stored) => {
        if (!cancelled) settled(stored);
      })
      .catch((cause) => {
        if (cancelled) return;
        console.error('Could not read the Hazmat setting:', cause);
        setError('Could not read this setting. It is unchanged.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const apply = (next: HazmatSettings) => {
    setValue(next);
    setError('');
    void window.electronAPI.developer
      .get()
      .then((stored) => window.electronAPI.developer.set({ ...stored, hazmat: next }))
      .then((stored) => {
        const ok = settled(stored);
        announceDeveloperSettings();
        return ok;
      })
      .catch((cause) => {
        console.error('Could not save the Hazmat setting:', cause);
        setError('Could not save that. It is unchanged.');
      });
  };

  const current = value ?? FALLBACK;

  return (
    <section className="mb-6">
      <h3 className="text-sm font-medium text-ink">Hazmat</h3>
      <p className="mb-3 mt-1 text-xs leading-5 text-ink-3">
        The interface being built to replace this one, and the prototype of the desktop layer for Anomalous.
      </p>
      <div className="rounded-lg border border-line bg-surface-2 p-3">
        <label className="flex cursor-pointer items-start gap-2">
          <input
            type="checkbox"
            checked={current.enabled}
            disabled={!value}
            onChange={(event) => apply({ ...current, enabled: event.target.checked })}
            className="mt-1 accent-[rgb(var(--color-primary))]"
          />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-sm font-medium text-ink">
              <FlaskConical size={14} className="text-primary" aria-hidden="true" />
              Open Antimatter in the Hazmat interface
              <span className="rounded-full bg-warning-bg px-1.5 py-0.5 text-[10px] font-normal text-warning">
                in development
              </span>
            </span>
            <span className="mt-1 block text-xs leading-relaxed text-ink-2">
              Hazmat is one surface instead of a set of windows. Everything that is a panel here &mdash; the
              vitals, the terminal, the agent roster &mdash; becomes an <em>atom</em> you search for in the
              Reactor and place where you want it, in regions you can split, tile or scatter freely. The
              arrangement is a document, so the model can read it and rearrange it the same way you do.
            </span>
            <span className="mt-1.5 block text-xs leading-relaxed text-ink-3">
              It is <strong className="font-medium text-ink-2">not finished, and not a replacement yet</strong>.
              Chat is still only in this interface, so Hazmat marks those seats as pending; the panels that do
              appear there mount without a workspace or a conversation and will mostly show their empty state.
              Turning this on reloads the window. The way back is in Hazmat&rsquo;s own settings, under{' '}
              <em>return to the current interface</em>, which sets this same switch.
            </span>
          </span>
        </label>
      </div>
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
    </section>
  );
}
