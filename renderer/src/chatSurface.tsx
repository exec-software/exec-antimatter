/**
 * What the host hands the surface.
 *
 * Antimatter is a host (LAM-0004): it owns the conversations, the streaming, the persistence and
 * the models, and it keeps owning them when the interface changes. Lambda is a *surface* -- it
 * decides what is on the page and where, and it does not want to know how a turn is sent.
 *
 * So the host passes rendered content, not forty props. The alternative was to re-derive the
 * composer's whole prop surface inside an atom, which would mean two call sites to keep correct
 * for every future change to how a message is sent, and the second one would be wrong within a
 * month. This way the chat in a Lambda card is the same chat, running the same code, and a fix
 * lands in both interfaces at once.
 *
 * It is also the shape the system kit describes for Anomalous (`lambda/sdk/module.ts`): a module
 * declares what it offers, the surface composes it, and neither has an opinion about the other's
 * job. Here the module happens to be the application the surface is running inside, which is the
 * one case the kit has to get right before any of the others matter.
 */
import { createContext, useContext, type ReactNode } from 'react';

export interface ChatEntry {
  id: string;
  title: string;
  /** When it last changed, for a list that wants to sort or say so. */
  updatedAt?: number;
  pinned?: boolean;
  /** How many turns are in it, for a list with room to say. */
  messages?: number;
}

export interface ChatSurface {
  /** The transcript for the active conversation, in whichever view mode is selected. */
  transcript: ReactNode;
  /** The composer, already wired to the active conversation's draft and send path. */
  composer: ReactNode;
  /**
   * The conversations, as data rather than as a rendered list.
   *
   * The transcript and composer come over rendered because re-deriving how a turn is sent would
   * be two call sites to keep correct. A list of conversations is the opposite case: it is four
   * fields and a click, and drawing it in the surface's own language is most of what makes the
   * surface worth having. Hand over rendered content where the logic is the hard part, and data
   * where the presentation is.
   */
  conversations: readonly ChatEntry[];
  active: string;
  select(id: string): void;
  create(): void;
  /** Whether a turn is streaming right now, for an atom that wants to say so. */
  streaming: boolean;
  /** The active conversation's title, for a card that wants to name itself. */
  title: string;
}

const ChatSurfaceContext = createContext<ChatSurface | null>(null);

export const ChatSurfaceProvider = ChatSurfaceContext.Provider;

/**
 * Null when Lambda is mounted without a host -- in a test fixture, in a detached window, or if
 * the shell is ever run standalone. Atoms must handle that rather than assume: an atom that
 * throws because its host is missing takes the whole page down with it.
 */
export function useChatSurface(): ChatSurface | null {
  return useContext(ChatSurfaceContext);
}
