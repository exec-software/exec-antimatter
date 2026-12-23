/**
 * What a package declares.
 *
 * Scope: desktop. Specification only.
 *
 * The central claim of LAM-0004: a program is not an executable that opens a window, it is a
 * package of modules that each expose something. So the thing an author writes is a *declaration*
 * -- what this is, what it offers, what it needs -- and the surface decides how it appears, where,
 * and alongside what.
 *
 * The reason that is not merely tidier: an author cannot know what else will be on the page. The
 * person has one arrangement and the agent is building another, neither of which existed when the
 * module was written. An author who lays out an application is guessing; an author who declares
 * one is not.
 */

/** Reverse-domain, stable for the life of the package. The id is a promise, not a label. */
export type ModuleId = string;

/**
 * What kind of thing this module is, which decides where the surface may put it.
 *
 * Most modules are cards. The others exist because the surface has places a card cannot reach,
 * and each is deliberately narrow -- this list should grow slowly and under protest.
 */
export type ModuleKind =
  /** A card on the page. The default and the overwhelming majority. */
  | 'card'
  /** An action contributed to the always-available bar. Costly: the bar is finite. */
  | 'bar'
  /**
   * Something ambient on the backdrop, when the surface is not showing its idle display: live
   * reports, agent output, a running view of work. No space is wasted.
   */
  | 'backdrop'
  /**
   * A full-screen thing with a buffer it owns -- a game, a renderer, a video surface. The host
   * gives it a rectangle and stops arguing with it.
   */
  | 'buffer';

export interface SizeHint {
  /** Preferred size as a fraction of the surface. A hint; the person's arrangement wins. */
  width: number;
  height: number;
  /** Below this, in device-independent pixels, the module should show a reduced form. */
  minimum?: { width: number; height: number };
  /** For a buffer that will not be stretched: width over height. */
  aspect?: number;
}

/**
 * How a module is found.
 *
 * Not a menu position, because there are no menus to be positioned in. A module is found by
 * searching for what it does, which is the same way a model finds a tool -- see the note on
 * compression in LAM-0001. One description, both readers.
 */
export interface Discovery {
  title: string;
  /** One sentence. Shown to a person; read by a model deciding whether this is the thing. */
  description: string;
  /** Words somebody might search for, including the ones the title does not contain. */
  keywords: readonly string[];
  /** Where it sits in the Reactor. The package supplies its own name as the top level. */
  category?: string;
}

/**
 * The shape of what a module can be configured with.
 *
 * This is also exactly what a properties pane renders (LAM-0005), which is not a coincidence: a
 * module that can describe its settings has described its settings panel. The author does not
 * draw one, and could not draw one that matched the rest of the system anyway.
 */
export interface PropertySpec {
  type: 'string' | 'number' | 'boolean' | 'choice' | 'reference';
  description: string;
  default?: unknown;
  /** For `choice`. */
  options?: readonly { value: string; title: string }[];
  /** For `reference`: the kind of thing this points at, as a port type. */
  of?: PortType;
}

/**
 * A connection point: what this module will give, and what it will take.
 *
 * Valence (LAM-0001). An export port is a bond site, a connection is a bond, and what may bond
 * with what is a permission question before it is a visual one. This replaces the File menu --
 * an author stops guessing, years in advance, every way somebody might want data out.
 */
export type PortType = string;

export interface Port {
  id: string;
  title: string;
  direction: 'in' | 'out';
  /**
   * What flows. Several types means the module accepts or produces any of them; the host
   * converts where it can and refuses where it cannot, and says which.
   */
  accepts: readonly PortType[];
  /** False for a port that handles one connection at a time. */
  multiple?: boolean;
}

/** What the module needs from the host, declared up front so it can be granted or refused. */
export interface Requirements {
  /** Capability names. Absent means the module runs with nothing beyond its own rectangle. */
  capabilities?: readonly string[];
  /** True if this module is useless without a connection; the surface can then prompt for one. */
  requiresPort?: boolean;
}

export interface ModuleManifest {
  id: ModuleId;
  kind: ModuleKind;
  discovery: Discovery;
  size?: SizeHint;
  properties?: Readonly<Record<string, PropertySpec>>;
  ports?: readonly Port[];
  requires?: Requirements;
  /**
   * False for a module that cannot sensibly exist twice at once -- a settings surface, a device
   * that is singular. Default true: most things can be opened twice and often should be.
   */
  repeatable?: boolean;
}

/**
 * An arrangement the package ships.
 *
 * The courtesy in LAM-0004: the authors know what their work looks like on day one better than
 * the person does, so they may ship arrangements. They may not *impose* one, and choosing one
 * restores a layout rather than launching anything -- there is nothing to launch.
 */
export interface ShippedView {
  id: string;
  title: string;
  description: string;
  /** The lattice document, in the surface's own format. */
  lattice: unknown;
}

export interface PackageManifest {
  id: string;
  title: string;
  version: string;
  modules: readonly ModuleManifest[];
  views?: readonly ShippedView[];
}
