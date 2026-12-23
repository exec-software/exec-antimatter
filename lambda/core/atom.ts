/**
 * What an atom declares about itself.
 *
 * Metadata only: no component, no React. An atom's description and schema are the part an agent
 * reads to decide the atom can show what it has been asked to show, and the part Antimatter Next
 * has to parse from Matrix. The binding from an id to something that draws lives in
 * `lambda/ui/registry.tsx`, on the renderer's side of the line.
 *
 * The shape deliberately mirrors a tool definition, because the job is the same: let a caller
 * that has never seen this atom decide whether to use it, and know what to pass. See LAM-0001.
 */

import { rank } from './search';
import type { Port } from './wiring';
/** A deliberately small schema dialect: enough to describe an atom's props, and no more. */
export interface PropertySpec {
  type: 'string' | 'number' | 'boolean' | 'enum';
  description: string;
  /** For `enum`. */
  values?: readonly string[];
  /** Used when the prop is absent, which is also what the Reactor places an atom with. */
  default?: string | number | boolean;
  required?: boolean;
  min?: number;
  max?: number;
}

export interface AtomSchema {
  [property: string]: PropertySpec;
}

/** Hints the lattice uses when it places an atom without being told a size. */
export interface SizeHint {
  /** Fractions of the cell, for a field. */
  width: number;
  height: number;
  /** Below this, the atom should not be asked to draw; the cell shows its title instead. */
  minPixels?: { width: number; height: number };
}

/**
 * Where an atom comes from.
 *
 * `adapted` marks an atom that is an existing plugin tool window seen through the adapter, which
 * matters because those arrive with whatever the plugin declared and not with a schema written
 * for this interface. Keeping the distinction visible stops the catalogue from implying a
 * uniformity it does not have yet.
 */
export type AtomOrigin = 'native' | 'adapted';

export interface AtomSpec {
  id: string;
  title: string;
  /** One or two sentences. Shown in the Reactor; read by an agent choosing an atom. */
  description: string;
  /** Free-text terms the Reactor searches, beyond the title and description. */
  keywords: readonly string[];
  /** Groups the Reactor lists under, e.g. `vitals`, `chat`, `workspace`. */
  category: string;
  origin: AtomOrigin;
  accepts: AtomSchema;
  /**
   * Tool windows this atom replaces.
   *
   * Scope: application. An adapted panel is a legacy panel wearing a card; a native atom is the
   * thing drawn properly. While both exist the Reactor would offer two of everything that has
   * been done twice, so a native atom says which panel it supersedes and the adapter skips it.
   * On Anomalous there are no panels to supersede and this does nothing.
   */
  supersedes?: readonly string[];
  /**
   * What this can be wired to.
   *
   * Valence (LAM-0001), and the thing that makes an atom a piece of a kit rather than a widget.
   * An atom with no ports still works perfectly well on a page -- most do today -- but it cannot
   * be taken out and joined to something else, which is the advanced path the whole package
   * model exists to allow.
   */
  ports?: readonly Port[];
  size: SizeHint;
  /** True when several instances showing different things make sense — a gauge, not a composer. */
  repeatable: boolean;
}

export const DEFAULT_SIZE: SizeHint = { width: 0.3, height: 0.3, minPixels: { width: 180, height: 120 } };

export interface PropProblem {
  property: string;
  problem: string;
}

/**
 * Checks props against an atom's schema and fills in defaults.
 *
 * Returns the completed props as well as the problems, because the common caller is placing an
 * atom and wants whatever is usable: an agent that got one prop wrong should see the atom appear
 * with that prop defaulted and be told what it got wrong, rather than see nothing.
 */
export function resolveProps(
  schema: AtomSchema, props: Record<string, unknown>,
): { props: Record<string, unknown>; problems: PropProblem[] } {
  const problems: PropProblem[] = [];
  const resolved: Record<string, unknown> = {};

  for (const [property, spec] of Object.entries(schema)) {
    const value = props[property];
    if (value === undefined) {
      if (spec.default !== undefined) resolved[property] = spec.default;
      else if (spec.required) problems.push({ property, problem: 'required' });
      continue;
    }
    if (spec.type === 'enum') {
      if (typeof value !== 'string' || !spec.values?.includes(value)) {
        problems.push({ property, problem: `one of ${(spec.values ?? []).join(', ')}` });
        if (spec.default !== undefined) resolved[property] = spec.default;
        continue;
      }
      resolved[property] = value;
      continue;
    }
    if (typeof value !== spec.type) {
      problems.push({ property, problem: `expected ${spec.type}` });
      if (spec.default !== undefined) resolved[property] = spec.default;
      continue;
    }
    if (spec.type === 'number') {
      const number = value as number;
      if (!Number.isFinite(number)) {
        problems.push({ property, problem: 'not a finite number' });
        continue;
      }
      if (spec.min !== undefined && number < spec.min) problems.push({ property, problem: `at least ${spec.min}` });
      if (spec.max !== undefined && number > spec.max) problems.push({ property, problem: `at most ${spec.max}` });
      resolved[property] = Math.min(Math.max(number, spec.min ?? number), spec.max ?? number);
      continue;
    }
    resolved[property] = value;
  }

  for (const property of Object.keys(props)) {
    if (!(property in schema)) problems.push({ property, problem: 'not a property of this atom' });
  }

  return { props: resolved, problems };
}

/** Props an atom is placed with when nobody said: every default the schema declares. */
export const defaultProps = (schema: AtomSchema): Record<string, unknown> =>
  resolveProps(schema, {}).props;

/**
 * Ranks the catalogue against a query, for the Reactor's search and for an agent asking what
 * could show a given thing.
 *
 * Scored rather than filtered: an agent asking for "gpu temperature" should be offered the
 * closest atoms in order, not an empty list because nothing matched all three words.
 */
export function searchAtoms(catalogue: readonly AtomSpec[], query: string): AtomSpec[] {
  return rank(catalogue, query);
}
