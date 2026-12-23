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
 * How a block appears, **if it appears at all**.
 *
 * Optional, and that is the important part. A functionality block -- *export model with texture*
 * -- is useful with no interface whatsoever, because the thing most likely to call it is not a
 * person (LAM-0004). A kit of blocks with no views is a perfectly good package.
 *
 * The list is deliberately narrow and should grow slowly and under protest: each entry is a
 * place the surface has that a card cannot reach.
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

/**
 * What a block can do, named as verbs.
 *
 * The half of a module that has nothing to do with how it looks, and on Anomalous the half that
 * matters most: most interaction is through the agent, so the thing being read is this. A verb
 * is a thing the block can be asked to do -- `export-model-with-texture`, `scan`, `render` --
 * and it is callable whether or not the block has a view, by a person through a card, by another
 * block through a port, or by a model that read the description.
 *
 * One declaration, every caller. The alternative is a block with a user interface, a scripting
 * API and an agent tool surface, all describing the same capability in three vocabularies that
 * drift apart -- which is the normal state of software today and the thing this is built against.
 */
export interface Verb {
  id: string;
  /** One sentence. Read by a person choosing it and by a model deciding whether this is the thing. */
  description: string;
  /** What it needs, in the same shape a properties pane renders. */
  takes?: Readonly<Record<string, PropertySpec>>;
  /** What comes back, as a port type. Absent means it is done for its effect rather than its answer. */
  gives?: PortType;
  /** What the host must have granted for this to run at all. */
  requires?: readonly string[];
}

/**
 * What a package teaches the system about itself.
 *
 * Nobody expects a model to have trained on this package -- it did not exist at the cutoff, which
 * is the ordinary case rather than an edge case, since the point of installing something is that
 * it is new. So the package carries its own definitions: what its shapes are, what its verbs
 * mean, what its ports carry, what its words mean in its own domain.
 *
 * Installing a package **expands** the agent that will be driving it, post-cutoff, with nobody
 * retraining anything. See LAM-0004: a program is a shape expansion, and this is the part of it
 * that reaches the thing doing the work.
 */
export interface Knowledge {
  /** A Pensieve bundle, in whatever form that project settles on. */
  pensieve?: string;
  /** Plain definitions, for a package too small to need a database. */
  defines?: readonly { term: string; means: string }[];
}

export interface ModuleManifest {
  id: ModuleId;
  /**
   * How it appears. Absent means it does not: a headless block, callable and wirable, with no
   * card and no place on the page.
   */
  kind?: ModuleKind;
  /** What it can do. A block with no verbs and no ports does nothing and should not exist. */
  verbs?: readonly Verb[];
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
  /** The pieces. */
  modules: readonly ModuleManifest[];
  /**
   * The instructions: prewired arrangements that work on arrival.
   *
   * Following them gives the desktop the authors intended, which is what most people want most
   * of the time and is nothing to apologise for. Taking a section out and wiring it into another
   * kit is the expected advanced path rather than a hack -- see the Lego kit in LAM-0004.
   */
  views?: readonly ShippedView[];
  /** What this package teaches the agent that will be driving it. */
  knowledge?: Knowledge;
}
