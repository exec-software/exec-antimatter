/**
 * What the card you are looking at is, and what can be changed about it.
 *
 * Components only -- see LAM-0006.
 *
 * ## Why this had to exist
 *
 * An atom declares a schema -- `AtomSpec.accepts` -- and has since the beginning. Every atom
 * has one; several are the only way to say what the atom should show. The Clock's `zone`, the
 * Send card's `channel`, the Note's `text`: all declared, all documented, all with defaults and
 * ranges, and **nothing on the surface could set any of them**. The schema was read once, to
 * fill in defaults at render, and otherwise an atom's props could only be written by an agent
 * through the harness or by a control the atom drew for itself.
 *
 * So the Reactor placed every atom with `props: {}` and you took what you were given. Two clocks
 * showing the same time zone was not a missing feature, it was the only possible outcome.
 *
 * LAM-0005 already said what to do about it, and said the schema "is exactly what a properties
 * pane renders". This is that pane. The operation it needs -- `set-atom-props` -- has been in
 * the lattice, classified by policy and covered by tests, the whole time; only the thing a
 * person could touch was missing.
 *
 * ## Why it reads the declaration rather than being written per atom
 *
 * A pane written per atom is a pane that stops at the atoms this repository happens to contain.
 * The point of a schema is that an atom nobody here has seen -- from a plugin, from a package, 
 * from something generated at runtime -- arrives configurable. Rendering the declaration is
 * also the only version that cannot drift from what the atom actually accepts.
 */
import { useState } from 'react';
import type { PropertySpec } from '../core/atom';
import type { AtomInstance, Lattice, Molecule } from '../core/lattice';
import { readTyped } from './fields';
import { atomSpec } from './registry';
import { useLatticeStore } from './lattice-state';

/** The value in force: what was set, or what the schema says it is when nothing was. */
const valueOf = (instance: AtomInstance, property: string, spec: PropertySpec): unknown =>
  (instance.props?.[property] !== undefined ? instance.props[property] : spec.default);

const FIELD = 'w-full bg-transparent px-1 py-0.5 text-[11px] outline-none lam-ink';
const UNDERLINE = { borderBottom: '1px solid rgb(var(--lam-line) / 0.45)' };

function Field({ property, spec, instance, onSet }: {
  property: string;
  spec: PropertySpec;
  instance: AtomInstance;
  onSet(property: string, value: unknown): void;
}) {
  const value = valueOf(instance, property, spec);
  /*
    Typed text is held locally and committed on blur or Enter, rather than dispatched per
    keystroke. Every keystroke would be an operation, an undo step and a write to the saved
    arrangement -- and typing a time zone would cost you your undo history.
  */
  const [typed, setTyped] = useState<string | null>(null);
  const commit = (next: string) => {
    setTyped(null);
    // Unreadable is refused quietly and the old value stays in force: see `readTyped`.
    const value = readTyped(spec, next);
    if (value !== undefined) onSet(property, value);
  };

  return (
    <label className="flex items-baseline gap-2 py-0.5">
      <span className="w-[92px] shrink-0 truncate text-[11px] lam-dim" title={spec.description}>
        {property}
        {spec.required && <span className="lam-accent"> *</span>}
      </span>
      <span className="min-w-0 flex-1">
        {spec.type === 'boolean' && (
          <button
            type="button"
            className="text-[11px] lam-ink hover:text-[rgb(var(--lam-accent))]"
            onClick={() => onSet(property, !value)}
          >
            {value ? 'on' : 'off'}
          </button>
        )}
        {spec.type === 'enum' && (
          <select
            className={FIELD}
            style={UNDERLINE}
            value={String(value ?? '')}
            onChange={(event) => onSet(property, event.target.value)}
          >
            {/* A value the schema no longer offers is still shown, or the control would
                silently say the card is set to something it is not. */}
            {value !== undefined && !spec.values?.includes(String(value)) && (
              <option value={String(value)}>{String(value)} (no longer offered)</option>
            )}
            {spec.values?.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        )}
        {(spec.type === 'string' || spec.type === 'number') && (
          <input
            className={FIELD}
            style={UNDERLINE}
            type={spec.type === 'number' ? 'number' : 'text'}
            min={spec.min}
            max={spec.max}
            placeholder={spec.default !== undefined ? String(spec.default) : spec.description}
            value={typed ?? (value === undefined ? '' : String(value))}
            onChange={(event) => setTyped(event.target.value)}
            onBlur={(event) => commit(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') { commit(event.currentTarget.value); event.currentTarget.blur(); }
              if (event.key === 'Escape') { setTyped(null); event.currentTarget.blur(); }
            }}
          />
        )}
      </span>
    </label>
  );
}

/** One atom of the card: what it is, what it is wired to, and what it accepts. */
function Piece({ instance, lattice }: { instance: AtomInstance; lattice: Lattice }) {
  const { dispatch } = useLatticeStore();
  const spec = atomSpec(instance.atom);
  const schema = spec?.accepts ?? {};
  const properties = Object.entries(schema);
  const bonds = (lattice.bonds ?? []).filter(
    (bond) => bond.from.atom === instance.id || bond.to.atom === instance.id,
  );

  const set = (property: string, value: unknown) => {
    // The operation replaces the whole object, so the rest of the props come along explicitly.
    dispatch({
      kind: 'set-atom-props',
      atom: instance.id,
      props: { ...(instance.props ?? {}), [property]: value },
    });
  };

  return (
    <li className="py-1.5" style={{ borderTop: '1px solid rgb(var(--lam-line) / 0.15)' }}>
      <div className="flex items-baseline gap-2">
        <span className="text-[11px] lam-ink">{spec?.title ?? instance.atom}</span>
        <span className="min-w-0 flex-1 truncate text-[10px] lam-dim">{spec?.description ?? 'Not installed.'}</span>
      </div>
      {bonds.length > 0 && (
        <p className="mt-0.5 text-[10px] lam-dim">
          wired: {bonds.map((bond) => (bond.from.atom === instance.id
            ? `${bond.from.port} out`
            : `${bond.to.port} in`)).join(', ')}
        </p>
      )}
      {properties.length === 0
        ? <p className="mt-0.5 text-[10px] lam-dim">Nothing to set: this piece takes no settings.</p>
        : (
          <div className="mt-0.5">
            {properties.map(([property, spec_]) => (
              <Field key={property} property={property} spec={spec_} instance={instance} onSet={set} />
            ))}
          </div>
        )}
    </li>
  );
}

export function Properties({ molecule, lattice }: { molecule: Molecule; lattice: Lattice }) {
  const atoms = molecule.atoms ?? [];
  return (
    <section aria-label="Properties" className="px-3 py-2">
      <div className="flex items-baseline gap-2">
        <h2 className="text-[11px] uppercase tracking-wider lam-dim">This card</h2>
        <span className="min-w-0 flex-1 truncate text-[10px] lam-dim">
          {molecule.title ?? (atoms.length === 1 ? atomSpec(atoms[0].atom)?.title ?? atoms[0].atom : `${atoms.length} pieces`)}
        </span>
      </div>
      {atoms.length === 0
        ? <p className="mt-1 text-[10px] lam-dim">This card holds a region rather than pieces.</p>
        : (
          <ul className="mt-1">
            {atoms.map((instance) => <Piece key={instance.id} instance={instance} lattice={lattice} />)}
          </ul>
        )}
    </section>
  );
}
