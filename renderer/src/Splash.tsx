/**
 * The splash.
 *
 * Shown in every build, because there is real work between launch and a usable window --
 * settings, stores, sources, the model list -- and a blank frame for a second and a half reads
 * as a failed start. This is the surface admitting it is doing something.
 *
 * Only one part of it is development scaffolding: the two buttons that choose which interface
 * opens.
 *
 * Antimatter is the application an agent runs inside, so "the new interface did not start" is not
 * a development inconvenience -- it is the agent losing its hands. This asks, at the one moment
 * when answering is cheap, so that reverting to the interface that works never depends on
 * remembering where a setting lives or on the new surface being well enough to show it.
 *
 * The choice is scaffolding for the period when one of these two interfaces is being rebuilt
 * underneath the other. The artwork is not.
 *
 * ## It can always be bypassed
 *
 * A prompt that blocks startup would stop an unattended agent dead, which is the failure it
 * exists to prevent, arriving from the other side. `?surface=legacy` or `?surface=lambda` in the
 * URL skips it entirely, which is how a script launches without anyone present. The keyboard
 * answers it too: 1, 2, or Enter for whatever was chosen last.
 */
import { useEffect, useState } from 'react';

export type Surface = 'legacy' | 'lambda';

const LAST = 'antimatter.splash.last';

/** An explicit choice in the URL, for scripts and for a launcher that already knows. */
export function surfaceFromUrl(): Surface | null {
  try {
    const asked = new URLSearchParams(window.location.search).get('surface');
    return asked === 'legacy' || asked === 'lambda' ? asked : null;
  } catch { return null; }
}

export const lastChoice = (): Surface =>
  (localStorage.getItem(LAST) === 'lambda' ? 'lambda' : 'legacy');

function Choice({ title, says, keys, chosen, onPick }: {
  title: string; says: string; keys: string; chosen: boolean; onPick(): void;
}) {
  return (
    <button
      type="button"
      onClick={onPick}
      className="flex w-[290px] flex-col gap-1.5 p-4 text-left transition-colors"
      style={{
        boxShadow: chosen
          ? 'inset 0 0 0 1px rgb(var(--lam-accent, 198 110 60) / 0.9)'
          : 'inset 0 0 0 1px rgb(255 255 255 / 0.14)',
        background: 'rgb(255 255 255 / 0.03)',
      }}
    >
      <span className="flex items-baseline gap-2">
        <span className="text-[13px]">{title}</span>
        {chosen && <span className="text-[9px] uppercase tracking-wider opacity-60">last used</span>}
        <span className="ml-auto text-[10px] opacity-45">{keys}</span>
      </span>
      <span className="text-[11px] leading-snug opacity-60">{says}</span>
    </button>
  );
}

/**
 * The mark.
 *
 * Drawn here rather than loaded, so the first frame never waits on a file. Three rings on the
 * motif from LAM-0002, turning at different rates -- the slowest is the one the eye follows, and
 * the other two keep it from reading as a spinner, which would promise a progress this cannot
 * honestly report.
 */
function Mark() {
  return (
    <svg width="104" height="104" viewBox="0 0 104 104" aria-hidden="true" className="am-mark">
      <circle cx="52" cy="52" r="47" fill="none" stroke="currentColor" strokeWidth="0.75" opacity="0.18" />
      <g className="am-ring am-ring-slow">
        <circle cx="52" cy="52" r="38" fill="none" stroke="currentColor" strokeWidth="1"
          opacity="0.55" strokeDasharray="60 180" strokeLinecap="round" />
      </g>
      <g className="am-ring am-ring-mid">
        <circle cx="52" cy="52" r="27" fill="none" stroke="currentColor" strokeWidth="1"
          opacity="0.4" strokeDasharray="28 142" strokeLinecap="round" />
      </g>
      <g className="am-ring am-ring-fast">
        <circle cx="52" cy="52" r="16" fill="none" stroke="currentColor" strokeWidth="1"
          opacity="0.3" strokeDasharray="14 86" strokeLinecap="round" />
      </g>
      <circle cx="52" cy="52" r="2.5" fill="currentColor" opacity="0.8" className="am-core" />
    </svg>
  );
}

export function Splash({ onChoose, note }: {
  /** Absent in a packaged build: then this is a loading screen and nothing else. */
  onChoose?: (surface: Surface) => void;
  /** What is happening, when there is something worth saying. */
  note?: string;
}) {
  const [last] = useState(lastChoice);

  const pick = (surface: Surface) => {
    if (!onChoose) return;
    try { localStorage.setItem(LAST, surface); } catch { /* private mode */ }
    onChoose(surface);
  };

  useEffect(() => {
    if (!onChoose) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === '1') pick('legacy');
      else if (event.key === '2') pick('lambda');
      else if (event.key === 'Enter') pick(last);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div
      className="fixed inset-0 z-[999] flex flex-col items-center justify-center gap-5"
      style={{ background: '#15120f', color: '#e8e2da', fontFamily: 'ui-sans-serif, system-ui' }}
    >
      <div className="flex flex-col items-center gap-3">
        <Mark />
        <h1 className="am-fade text-[12px] uppercase" style={{ letterSpacing: '0.34em' }}>Antimatter</h1>
        <p className="am-fade am-fade-late text-[11px] opacity-45">
          {onChoose ? 'Which interface should open?' : note ?? 'Starting'}
        </p>
      </div>
      {onChoose && <div className="flex gap-3">
        <Choice
          title="Current interface" keys="1"
          says="The one that works. Everything an agent needs is here."
          chosen={last === 'legacy'} onPick={() => pick('legacy')}
        />
        <Choice
          title="Lambda" keys="2"
          says="The new surface: cards, arrangements, wiring. Under construction."
          chosen={last === 'lambda'} onPick={() => pick('lambda')}
        />
      </div>}
      {onChoose && (
        <p className="text-[10px] opacity-35">
          Enter for last used · development only · add ?surface=legacy to skip this
        </p>
      )}
    </div>
  );
}
