/**
 * Carrying a value between instances of the application.
 *
 * Scope: universal in intent. On Anomalous two desktops are two surfaces of one system and this
 * is simply how one tells the other something. Here they are two Antimatter processes -- the one
 * you work in and the sandbox, say -- and the point is the same: a dashboard on one desktop
 * reporting on a flow that is running on another.
 *
 * ## Why this is not the same as the in-page channel
 *
 * `BroadcastChannel` already carries a value between surfaces of *one* instance, and that is
 * most of what anybody needs. It stops at the process boundary, because it is a browser
 * primitive and the boundary is real. This carries the same value across that boundary and no
 * further.
 *
 * The distinction that matters is the one the channel doc already draws: this does **not leave
 * the machine**. A Unix socket in the user's own runtime directory is as local as shared memory
 * -- no port is opened, nothing is listening on a network interface, and nothing outside the
 * user's session can reach it. A block that posts to the network is a different block with a
 * different consequence (`outward` rather than `execute`), and conflating the two would mean
 * that wiring up a dashboard also, invisibly, agreed to the second.
 *
 * ## Why there is no server
 *
 * The first instance to start binds the socket and relays for the rest. If it quits, whichever
 * instance notices first takes over. No daemon to install, nothing to start, nothing left
 * running when the last window closes -- which matters because the alternative is a background
 * process that outlives the application and that nobody remembers agreeing to.
 */

/** What crosses between instances. Values must survive JSON, which is less than structured clone. */
export interface Relayed {
  channel: string;
  value: unknown;
  at: number;
  /** Which surface sent it. */
  from: string;
  /** Which instance sent it, so an instance can drop its own echo. */
  origin: string;
}

export type RelayRole =
  /** Bound the socket: this instance is relaying for the others. */
  | 'hub'
  /** Connected to another instance that is relaying. */
  | 'client'
  /** No socket yet -- the first moments of startup, or a platform without one. */
  | 'alone';

export interface RelayStatus {
  role: RelayRole;
  /** This instance's id, which is what `origin` carries. */
  instance: string;
  /** How many other instances the hub is holding open. Zero when a client: it cannot tell. */
  peers: number;
  /** What went wrong last, if anything. Shown rather than thrown: transport is best-effort. */
  trouble?: string;
}

export interface LambdaRelayAPI {
  send(relayed: Relayed): Promise<void>;
  status(): Promise<RelayStatus>;
  /** Returns the unsubscribe. */
  listen(handler: (relayed: Relayed) => void): () => void;
}

/** Where the socket lives. One per user, shared by every instance they are running. */
export const RELAY_SOCKET_NAME = 'antimatter-lambda.sock';
