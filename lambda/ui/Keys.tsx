/**
 * Rebinding.
 *
 * Components only -- see LAM-0006.
 *
 * "Press the chord you want" rather than a text box, because a text box makes somebody describe
 * a key press in words and then get the words wrong. The one thing a rebinding control has to do
 * is be sure it heard what was pressed, and the only way to be sure is to listen.
 */
import { useEffect, useRef, useState } from 'react';
import {
  ACTIONS, ACTION_TITLE, type Action, type Keymap, conflicts, formatChord,
} from '../core/keys';
import { chordFromEvent } from './keymap';

const MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform ?? '');

function Binding({ action, keymap, onBind }: {
  action: Action;
  keymap: Keymap;
  onBind(action: Action, chord: ReturnType<typeof chordFromEvent>): void;
}) {
  const [listening, setListening] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!listening) return undefined;
    const onKey = (event: KeyboardEvent) => {
      // Captured before anything else can act on it: a chord being *bound* must not also fire.
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') { setListening(false); return; }
      const chord = chordFromEvent(event);
      if (!chord) return; // Still only modifiers held: wait for the key they are on the way to.
      onBind(action, chord);
      setListening(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [listening, action, onBind]);

  return (
    <button
      ref={button}
      type="button"
      onClick={() => setListening((on) => !on)}
      onBlur={() => setListening(false)}
      className="min-w-[96px] px-2 py-0.5 text-right text-[11px] transition-colors"
      style={listening
        ? { color: 'rgb(var(--lam-accent))', boxShadow: 'inset 0 0 0 1px rgb(var(--lam-accent) / 0.5)' }
        : { color: 'rgb(var(--lam-ink) / 0.6)' }}
      title={listening ? 'Press the chord you want, or Escape to stop' : 'Click, then press the chord you want'}
    >
      {listening ? 'press a chord' : formatChord(keymap[action], MAC)}
    </button>
  );
}

export function Keys({ keymap, onChange, onReset }: {
  keymap: Keymap;
  onChange(next: Keymap): void;
  onReset(): void;
}) {
  const clashes = conflicts(keymap);
  const clashing = new Set(clashes.flat());

  return (
    <div className="flex flex-col gap-0.5">
      {ACTIONS.map((action) => (
        <div key={action} className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-[11px]" style={{
            color: clashing.has(action) ? 'rgb(198 54 44)' : undefined,
          }}>
            {ACTION_TITLE[action]}
          </span>
          <Binding
            action={action}
            keymap={keymap}
            onBind={(bound, chord) => { if (chord) onChange({ ...keymap, [bound]: chord }); }}
          />
        </div>
      ))}
      {clashes.length > 0 && (
        /*
          Said, not prevented. Somebody rebinding is mid-thought, and refusing the first half of a
          swap makes swapping two chords impossible without inventing a scratch binding.
        */
        <p className="pt-1 text-[10px]" style={{ color: 'rgb(198 54 44)' }}>
          {clashes.map((group) => group.map((action) => ACTION_TITLE[action]).join(' and ')).join('; ')}
          {' '}share a chord. The first one listed wins until you change it.
        </p>
      )}
      <button
        type="button"
        onClick={onReset}
        className="mt-1 self-start text-[10px] lam-dim hover:text-[rgb(var(--lam-accent))]"
      >
        Put the shipped chords back
      </button>
    </div>
  );
}
