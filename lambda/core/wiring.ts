/**
 * Connecting one piece to another.
 *
 * Scope: universal. The idea LAM-0004 is built on, made real at the smallest scale that works: a
 * package ships pieces, and the pieces connect. Follow the instructions and you get the flower;
 * take a section out and wire it into another kit and that is the expected path, not a hack.
 *
 * ## Why this is a layer and not a screen
 *
 * The wiring is **the same desktop under a different lens**. Not a separate editor you navigate
 * to, not a document you open -- the identical cards in the identical places, with their
 * connections made visible and editable. That matters because the alternative teaches people
 * that there are two things, the "real" desktop and the "programming" one, and almost nobody
 * crosses from the first to the second.
 *
 * Here you cross by looking harder at what you already have.
 *
 * ## Why ports are types and not shapes
 *
 * A port carries a named type, and compatibility is decided by that name rather than by a
 * structural match. Structural matching is more clever and worse: it connects things that happen
 * to have the same fields, which is how an interface silently wires a temperature to a volume.
 * A name is a claim somebody made on purpose.
 *
 * Pure: no React, no DOM. Antimatter Next reads this, and so does anything deciding whether two
 * things may be joined -- which is a permission question before it is a visual one.
 */

/** What flows. A name, agreed between the two ends; see above for why not a shape. */
export type PortType = string;

export interface Port {
  id: string;
  /** Shown on the card in the wiring layer, and read by a model choosing a connection. */
  title: string;
  direction: 'in' | 'out';
  /** Several means it accepts or produces any of them. */
  carries: readonly PortType[];
  /**
   * False for a port that handles one connection at a time.
   *
   * Outputs are many by default -- a value can be read by anything -- and inputs are one, because
   * two things writing to the same input is a question with no good general answer. A port that
   * genuinely merges says so.
   */
  multiple?: boolean;
}

export interface Endpoint {
  /** The atom instance, not the atom type: two clocks on a page are two sources. */
  atom: string;
  port: string;
}

export interface Bond {
  id: string;
  from: Endpoint;
  to: Endpoint;
}

export type Compatibility =
  | { compatible: true; carries: PortType }
  | { compatible: false; because: string };

/**
 * May these two be joined?
 *
 * Asked continuously while a connection is being dragged, so it must be cheap, and asked for
 * every candidate so the surface can show what is possible rather than letting somebody discover
 * it by failing. Showing only the valid targets is most of what makes a node editor usable by
 * someone who has never seen one.
 */
export function compatible(
  from: Port | undefined,
  to: Port | undefined,
  existing: readonly Bond[] = [],
  target?: Endpoint,
): Compatibility {
  if (!from || !to) return { compatible: false, because: 'One of those connection points is gone.' };
  if (from.direction !== 'out') return { compatible: false, because: `${from.title} is an input; a connection starts at an output.` };
  if (to.direction !== 'in') return { compatible: false, because: `${to.title} is an output; a connection ends at an input.` };

  const shared = from.carries.find((type) => to.carries.includes(type));
  if (!shared) {
    return {
      compatible: false,
      because: `${from.title} carries ${from.carries.join(' or ')}, and ${to.title} takes ${to.carries.join(' or ')}.`,
    };
  }
  if (to.multiple !== true && target && existing.some((bond) => bond.to.atom === target.atom && bond.to.port === target.port)) {
    return { compatible: false, because: `${to.title} already has a connection, and takes one at a time.` };
  }
  return { compatible: true, carries: shared };
}

/** Whether this exact connection is already there. Joining twice is a no-op, not an error. */
export const alreadyBonded = (bonds: readonly Bond[], from: Endpoint, to: Endpoint): boolean =>
  bonds.some((bond) => bond.from.atom === from.atom && bond.from.port === from.port
    && bond.to.atom === to.atom && bond.to.port === to.port);

/** Every bond touching this atom, for when it is removed and its connections must go with it. */
export const bondsTouching = (bonds: readonly Bond[], atom: string): Bond[] =>
  bonds.filter((bond) => bond.from.atom === atom || bond.to.atom === atom);

/** What is wired into this input, in order. */
export const feeding = (bonds: readonly Bond[], to: Endpoint): Bond[] =>
  bonds.filter((bond) => bond.to.atom === to.atom && bond.to.port === to.port);

/** What this output feeds. */
export const fedBy = (bonds: readonly Bond[], from: Endpoint): Bond[] =>
  bonds.filter((bond) => bond.from.atom === from.atom && bond.from.port === from.port);

/**
 * Would adding this bond make a cycle?
 *
 * Refused for now, and the refusal is the conservative choice rather than the correct one: a
 * feedback loop is meaningful in a dataflow system and audio graphs are full of them. But a cycle
 * in a surface that pushes values eagerly is an infinite loop in the interface, and that is worse
 * than a missing feature. When values are pulled rather than pushed, this can be relaxed.
 */
export function wouldCycle(bonds: readonly Bond[], from: Endpoint, to: Endpoint): boolean {
  if (from.atom === to.atom) return true;
  const seen = new Set<string>([to.atom]);
  const queue = [to.atom];
  while (queue.length) {
    const atom = queue.shift()!;
    for (const bond of bonds) {
      if (bond.from.atom !== atom) continue;
      if (bond.to.atom === from.atom) return true;
      if (seen.has(bond.to.atom)) continue;
      seen.add(bond.to.atom);
      queue.push(bond.to.atom);
    }
  }
  return false;
}
