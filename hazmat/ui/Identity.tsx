/**
 * Who this is.
 *
 * On Anomalous this is the desktop user -- the session the surface belongs to. Antimatter has no
 * notion of a user at all (its "profiles" are generation and runtime profiles, nothing to do with
 * people), so there is nothing real to read yet and this is honestly a placeholder: a monogram and
 * a name, with the name coming from the atom's own props so it is at least yours.
 *
 * Drawn as concentric rings, which is the house motif from HAZ-0002 and already how this codebase
 * draws an atom elsewhere. The outer ring is dashed and turns slowly: the one moving thing on an
 * otherwise still screen, so an idle display reads as awake rather than frozen.
 */
export function Identity({ name, scale = 1, spin = false }: {
  name: string;
  scale?: number;
  spin?: boolean;
}) {
  const monogram = (name.trim()[0] ?? '?').toUpperCase();
  const size = 56 * scale;

  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative" style={{ width: size, height: size }}>
        <svg viewBox="0 0 100 100" className="absolute inset-0" aria-hidden="true">
          <circle
            cx="50" cy="50" r="47" fill="none"
            stroke="rgb(var(--haz-line))" strokeOpacity="0.45"
            strokeWidth="1" strokeDasharray="3 6"
            style={spin ? { transformOrigin: '50% 50%', animation: 'haz-orbit 90s linear infinite' } : undefined}
          />
          <circle cx="50" cy="50" r="36" fill="none" stroke="rgb(var(--haz-line))" strokeOpacity="0.3" strokeWidth="1" />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="haz-display haz-ink" style={{ fontSize: size * 0.34, opacity: 0.85 }}>
            {monogram}
          </span>
        </div>
      </div>
      <span className="haz-dim" style={{ fontSize: 11 * Math.min(scale, 1.4), letterSpacing: '0.18em' }}>
        {name.toUpperCase()}
      </span>
    </div>
  );
}

/** What to call the person when nothing has told us. */
export const DEFAULT_IDENTITY = 'Antimatter';
