/**
 * Carrying a value off this desktop.
 *
 * Scope: desktop. One dashboard reporting on a flow that is running somewhere else is the case
 * this exists for, and it arrives as **two pieces rather than a feature**: a block that sends
 * and a block that receives. Wire the send block to whatever produces the value, wire the
 * receive block to whatever should show it, and the fact that a window boundary sits between
 * them is not something either end has to know.
 *
 * That is the package model keeping its promise. Transport could have been a property of a bond
 * -- a checkbox saying "and also send this elsewhere" -- and then every atom, every bond and
 * every inspector would have had to grow a notion of remoteness. As pieces, the surface stays
 * exactly as it was and the pieces compose like all the others.
 *
 * ## What a channel is
 *
 * A name, and nothing else. Two desktops agree on `build-status` and that is the whole protocol.
 * No registry, no discovery, no ownership -- which is the right amount of ceremony for something
 * whose entire job is to let a person connect two things they already know about. The cost is
 * that a typo silently never connects, which is why the receive block says whether anything has
 * ever arrived.
 *
 * ## What it is not
 *
 * It does not leave the machine. `BroadcastChannel` reaches other surfaces of the same
 * application and stops there. A block that posts to the network is a different block, with a
 * different consequence in the permission chain (`outward` rather than `execute`), and
 * conflating the two would mean the first time somebody wires up a dashboard they have also,
 * invisibly, agreed to the second.
 */

import type { LambdaRelayAPI, RelayStatus } from '../../src/api/lambdaRelay';

/** What crosses. Values must survive structured cloning, which is most things and not functions. */
export interface Carried {
  channel: string;
  value: unknown;
  at: number;
  /** Which surface sent it, so a surface can ignore its own echo. */
  from: string;
}

/**
 * This surface's identity, for the length of its life.
 *
 * Random rather than stable: two windows of the same application are two surfaces, and a stable
 * id would make them indistinguishable at exactly the moment the distinction matters.
 */
export const SURFACE = `s-${Math.random().toString(36).slice(2, 9)}`;

/**
 * The other instances, if this surface is somewhere that has any.
 *
 * Read through a cast rather than a declared type, and optional at every use: see the note
 * above about preloads older than the code running against them.
 */
const relay = (): LambdaRelayAPI | undefined =>
  (globalThis as { electronAPI?: { lambdaRelay?: LambdaRelayAPI } }).electronAPI?.lambdaRelay;

/**
 * Anything arriving from another instance is delivered exactly as a broadcast would be.
 *
 * Subscribed once, for the life of the surface, rather than per channel: the relay carries every
 * channel and the main process has no idea which window wants which. Filtering here is cheaper
 * than teaching the boundary about subscriptions, and a good deal harder to get wrong.
 */
let relayJoined = false;
function joinRelay(): void {
  if (relayJoined) return;
  const api = relay();
  if (!api) return;
  relayJoined = true;
  api.listen((arrived) => {
    const carried: Carried = {
      channel: arrived.channel, value: arrived.value, at: arrived.at, from: arrived.from,
    };
    latest.set(carried.channel, carried);
    const heard = listeners.get(carried.channel);
    if (heard) for (const listener of heard) listener(carried);
  });
}

const channels = new Map<string, BroadcastChannel>();
const listeners = new Map<string, Set<(carried: Carried) => void>>();
const latest = new Map<string, Carried>();

function open(name: string): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  let channel = channels.get(name);
  if (!channel) {
    channel = new BroadcastChannel(`lambda:${name}`);
    channel.onmessage = (event: MessageEvent<Carried>) => {
      const carried = event.data;
      // A surface hears everything on the channel including, on some platforms, itself.
      if (!carried || carried.from === SURFACE) return;
      latest.set(name, carried);
      const heard = listeners.get(name);
      if (heard) for (const listener of heard) listener(carried);
    };
    channels.set(name, channel);
  }
  return channel;
}

/**
 * Channels currently delivering, so a loop through a channel cannot run away.
 *
 * A cycle inside one desktop is caught when the bond is drawn (`wouldCycle`), but a channel is
 * outside the graph -- Send and Receive on the same name are a connection no traversal can see.
 * Re-entrancy is the one guard that works without understanding the shape of the loop.
 */
const delivering = new Set<string>();

export function send(channel: string, value: unknown): void {
  const carried: Carried = { channel, value, at: Date.now(), from: SURFACE };
  /*
    Delivered here as well as broadcast.

    A broadcast does not reach the context that sent it, which is correct for a broadcast and
    wrong as a product: the first thing anybody does is put a Send and a Receive on one page to
    see whether it works, and they would see nothing and conclude it does not. A channel is a
    name. Who is listening should not depend on which window they happen to be in.
  */
  if (!delivering.has(channel)) {
    delivering.add(channel);
    try {
      latest.set(channel, carried);
      const heard = listeners.get(channel);
      if (heard) for (const listener of heard) listener(carried);
    } finally {
      delivering.delete(channel);
    }
  }
  try {
    void relay()?.send({ ...carried, origin: '' });
  } catch {
    /* Same reasoning as below: a transport that cannot carry a value is not the sender's fault. */
  }
  try {
    open(channel)?.postMessage(carried);
  } catch {
    /*
      A value that cannot be cloned -- a function, a DOM node, something holding a socket.
      Dropped rather than thrown: the sending atom did nothing wrong by having a value of its own
      shape, and taking down a card because a listener in another window could not have been
      given the value would be punishing the wrong end.
    */
  }
}

export function listen(channel: string, listener: (carried: Carried) => void): () => void {
  open(channel);
  joinRelay();
  let set = listeners.get(channel);
  if (!set) { set = new Set(); listeners.set(channel, set); }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) {
      listeners.delete(channel);
      channels.get(channel)?.close();
      channels.delete(channel);
    }
  };
}

/** The last thing heard on a channel, so a card opened afterwards is not blank. */
export const lastOn = (channel: string): Carried | undefined => latest.get(channel);

/** Every channel this surface is listening to, for the instruments. */
export const listening = (): readonly string[] => [...listeners.keys()];

/**
 * Whether this surface can reach other instances, and how.
 *
 * For the instruments and for the Receive block, which is the only honest place to answer "is
 * this wired to anything". A channel is just a name, so a typo cannot be detected -- but "there
 * is nobody else running" and "there are two others and neither has sent anything" are different
 * problems with different fixes, and a person deserves to know which one they have.
 */
export async function reach(): Promise<RelayStatus | null> {
  const api = relay();
  if (!api) return null;
  try {
    return await api.status();
  } catch {
    return null;
  }
}
