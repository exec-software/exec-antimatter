/**
 * Themes.
 *
 * Scope: universal. Specification only -- the surface implements a subset of this today, and the
 * shape is written down first so that what gets implemented is a subset rather than a different
 * thing.
 *
 * ## A theme is more than colour
 *
 * It was colour when the only thing that varied was colour. Now the surface animates: cards
 * settle when dropped, corners fade when idle, a swap sweeps across what was replaced, a value
 * travels along a wire. All of that is as much a theme's business as a palette, because all of
 * it is how the surface *feels* rather than what it does -- and a person who turns the theme
 * down to something quiet and still has not asked for a different set of features.
 *
 * So a theme carries four things: **colour**, **motion**, **density**, and **frame**. A theme
 * that only sets colour is a perfectly good theme; the others have sensible defaults.
 *
 * ## What a theme may not do
 *
 * It may not change geometry: no positions, no sizes, no what-goes-where. The moment a theme can
 * move things it is a program, and then installing one is a decision with consequences a person
 * cannot see from a swatch. Themes are safe to try precisely because the worst a bad one can do
 * is look wrong.
 *
 * Which is why this is tokens rather than stylesheets. A theme that shipped CSS could reach
 * anything -- layout, overflow, pointer events -- and every surface that ever allowed it spends
 * the rest of its life unable to change a class name. Tokens are a vocabulary the surface agreed
 * to in advance.
 *
 * ## Dark and light are one theme in two states
 *
 * Not two themes. A person who picked a theme and then moved to a dark room has not changed
 * their mind about the theme, and making them choose again -- from a different list, with
 * different names -- is how every system with "Solarized Light" and "Solarized Dark" as
 * unrelated entries ends up slightly inconsistent between them.
 */

/** `R G B`, space-separated, so a surface can apply opacity to it. */
export type Channel = string;

export interface Palette {
  /** The surface behind everything. */
  field: Channel;
  /** Text and marks. */
  ink: Channel;
  /** Hairlines, frames, dividers. */
  line: Channel;
  /** The one colour that means "this, here": selection, focus, a live wire. */
  accent: Channel;
  /** Something needs looking at, and it can wait. */
  notice?: Channel;
  /** Something needs looking at now. */
  alert?: Channel;
}

/**
 * How the surface moves.
 *
 * `still` is not an accessibility afterthought bolted to the side -- it is one of the modes, and
 * the surface is expected to be completely usable in it. Anything that only makes sense while
 * animating is a thing that was never carrying information.
 */
export interface Motion {
  mode: 'alive' | 'still';
  /** Multiplies every duration. Below about 0.5 the surface reads as abrupt rather than quick. */
  pace?: number;
  /** Cards settling into place when dropped or snapped. */
  settle?: boolean;
  /** The sweep across code that has just been replaced (LAM-0006). */
  swap?: boolean;
  /** Values travelling along wires (LAM-0008). */
  flow?: boolean;
  /** The slow fade of a card's corner marks when nothing is happening. */
  corners?: boolean;
}

/**
 * How much room things take.
 *
 * One number rather than a set of paddings, because a theme that can set each spacing
 * independently can make a layout that does not fit, and then the complaint is about the surface
 * rather than the theme.
 */
export interface Density {
  /** Multiplies padding and gaps. 1 is the shipped spacing. */
  room?: number;
  /** The inset between a card's frame and its contents, in pixels. Shipped value is 3. */
  inset?: number;
  /** Base text size in pixels. Everything else is relative to it. */
  text?: number;
}

/**
 * How a card is bounded.
 *
 * The frame is the one part of a card the surface always owns -- what is inside may be a game, a
 * video, or a foreign application that has never heard of this theme and cannot be tinted. It is
 * therefore where a theme can be relied upon to show, and where attention is carried.
 */
export interface Frame {
  /** How the boundary is drawn. `marks` is the shipped treatment: three corners, no full border. */
  style?: 'marks' | 'hairline' | 'none';
  /** Hairline width in pixels. Above about 2 a desktop of cards starts to read as a form. */
  weight?: number;
  /** Corner radius. 0 is the shipped look. */
  radius?: number;
  /** How opaque a floating card's own surface is, 0 to 1. Below ~0.8 text over content suffers. */
  veil?: number;
}

export interface Theme {
  id: string;
  title: string;
  by?: string;
  /** The two states of one theme. A theme may provide only one and be used only there. */
  dark?: Palette;
  light?: Palette;
  motion?: Motion;
  density?: Density;
  frame?: Frame;
  /**
   * Treatments for particular atoms, by id.
   *
   * The escape hatch, kept narrow on purpose. A terminal wants its own palette and nothing else
   * should have to know that. It is still only tokens -- an atom cannot be moved or resized from
   * here, it can only be coloured differently.
   */
  atoms?: Readonly<Record<string, Partial<Palette>>>;
}

/**
 * What a package may contribute.
 *
 * A package ships themes the way it ships blocks and arrangements (LAM-0004): declared, listed,
 * and removed with the package. There is no separate theme installer, because a theme is not a
 * separate kind of thing -- it is one more thing in the kit.
 */
export interface ThemeContribution {
  themes: readonly Theme[];
  /** Applied on install unless a person has already chosen. Never overrides a choice. */
  prefer?: string;
}

/**
 * The live theme, as the surface sees it.
 *
 * `resolved` is what is actually in force: the chosen theme, for the current state, with
 * defaults filled in. A plugin that wants to match the surface reads this rather than guessing
 * from the body background -- which is what everything does today, and why plugins look wrong
 * for one frame after a theme change.
 */
export interface ThemeHost {
  themes(): readonly Theme[];
  current(): string;
  state(): 'dark' | 'light';
  resolved(): Required<Pick<Theme, 'motion' | 'density' | 'frame'>> & { palette: Palette };
  choose(id: string): void;
  /** Fires on any change: a different theme, a different state, a motion setting. */
  watch(listener: () => void): () => void;
}
