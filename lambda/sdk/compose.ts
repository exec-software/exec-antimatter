/**
 * How modules connect.
 *
 * Scope: desktop. Specification only.
 *
 * Snaplogic. An author exposes an export port on a card and somebody connects it to an import
 * somewhere else -- Unreal's output into a material, Photoshop's layers into a scene. This
 * replaces the File menu, which was always an author predicting, years in advance, every way
 * anybody might want data out of their program. The prediction was usually wrong, which is why
 * people have scripts.
 *
 * It is a node editor and it must not look like one (LAM-0004). Node graphs are developer tools:
 * hairballs of bezier curves, a hundred sockets, a minimap. Excellent for people who already
 * understand the graph, intolerable for everyone else. The work is simplification -- fewer
 * visible connections, defaults already correct, and the ability to never look at the graph and
 * still have things work.
 */
import type { ModuleId, PortType } from './module';
import type { Actor, Label } from './permission';

export interface Endpoint {
  module: ModuleId;
  /** The instance on the surface, since a module can be placed more than once. */
  instance: string;
  port: string;
}

export interface Bond {
  id: string;
  from: Endpoint;
  to: Endpoint;
  /**
   * The conversion applied in between, if any.
   *
   * Named rather than hidden. The kernel can convert between representations and often must, but
   * a conversion that happens silently is a conversion nobody can debug, and one that loses
   * information silently is worse. If it is lossy it says so here.
   */
  via?: { converter: string; lossy: boolean };
}

/**
 * Whether two ports can be joined, before anybody tries.
 *
 * Valence. Asked continuously while a connection is being dragged, so it must be cheap, and asked
 * for every candidate so the surface can show what is possible rather than letting somebody
 * discover it by failing. Showing only the valid targets is most of what makes this usable by
 * someone who does not know what a node is.
 */
export interface Compatibility {
  compatible: boolean;
  /** How direct it is. A straight match outranks a conversion; the surface may offer both. */
  quality: 'exact' | 'converted' | 'lossy';
  via?: string;
  /** Why not, when it is not. Shown on the attempt, not buried. */
  because?: string;
}

export interface Composer {
  /** What this port could be joined to, right now, on this surface. */
  candidates(from: Endpoint): readonly { to: Endpoint; compatibility: Compatibility }[];

  /**
   * Make the connection.
   *
   * Goes through the policy's `connect` link, with the actor, every time -- including when an
   * agent does it, and especially then. The return is a verdict or a bond, never an exception:
   * refusal is an ordinary outcome of asking for something.
   */
  connect(
    from: Endpoint, to: Endpoint, actor: Actor,
  ): { ok: true; bond: Bond } | { ok: false; because: string; grantable: boolean };

  disconnect(bond: string, actor: Actor): void;

  /** What is currently flowing, for a person who wants to know what their machine is doing. */
  bonds(): readonly Bond[];
}

/**
 * A value in flight.
 *
 * Carries its label with it (`permission.ts`), so the fourth link can be asked anywhere along the
 * chain rather than only at the start. A value that forgets where it came from cannot be governed
 * two hops later, and two hops later is exactly where composition goes wrong.
 */
export interface Payload {
  type: PortType;
  label: Label;
  /** The host decides representation. An SDK that fixes it here would be an SDK about files. */
  value: unknown;
}
