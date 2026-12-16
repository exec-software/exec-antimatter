import { useEffect, useState } from 'react';
import { announceDeveloperSettings } from '../../lib/developerSettingsChanged';
import type { ImpulseSettings, ProviderConfig } from '../../types';
import { ImpulsePanel } from '../developer/ImpulsePanel';

const FALLBACK: ImpulseSettings = {
  enabled: false,
  tickSeconds: 60,
  gateProvider: null,
  gateModel: null,
  budget: { deliberationsPerHour: 20, actsPerHour: 4, speechPerHour: 2 },
  mayAct: false,
  maySpeak: false,
  actAgentId: null,
};

/**
 * The impulse loop, in Settings beside the other switches about what this machine lets Antimatter
 * do on its own.
 *
 * Not on the Developer page, for the same reason the whiteboard is not: it is a question about
 * what Antimatter is allowed to do while nobody is watching, which is the person's to answer, not
 * a knob about how a turn is run.
 */
const STALE_BUILD =
  'This copy of Antimatter is running an older main process, which has no such setting — so there is nothing ' +
  'here to turn on yet. Restart Antimatter and it will appear.';

export function ImpulseSection({ sources }: { sources: ProviderConfig[] }) {
  const [value, setValue] = useState<ImpulseSettings | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const settled = (stored: { impulse?: ImpulseSettings }): boolean => {
    if (stored.impulse) {
      setValue(stored.impulse);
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
        console.error('Could not read the impulse setting:', cause);
        setError('Could not read this setting. It is unchanged.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Show the change at once and let the write follow, keeping what main stored rather than what
  // was clicked: the tick period and the budgets are clamped there, and a value it refused must
  // not stay on screen as though it had been accepted.
  const apply = (next: ImpulseSettings) => {
    const previous = value;
    setValue(next);
    setError('');
    setSaving(true);
    void window.electronAPI.developer
      .get()
      .then((stored) => window.electronAPI.developer.set({ ...stored, impulse: next }))
      .then((stored) => {
        const ok = settled(stored);
        announceDeveloperSettings();
        return ok;
      })
      .catch((cause) => {
        console.error('Could not save the impulse setting:', cause);
        setValue(previous);
        setError('Could not save that. It is unchanged.');
      })
      .finally(() => setSaving(false));
  };

  return (
    <section className="mb-6">
      <h3 className="text-sm font-medium text-ink">Impulse loop</h3>
      <p className="mb-3 mt-1 text-xs leading-5 text-ink-3">
        Experimental. A heartbeat that reads this machine — temperature, memory, the task queue, how
        long since you last said anything — and decides for itself whether any of it is worth acting
        on. Most beats cost nothing: it only consults a model when something has actually changed.
      </p>
      <ImpulsePanel value={value ?? FALLBACK} sources={sources} onChange={apply} disabled={!value || saving} />
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
    </section>
  );
}
