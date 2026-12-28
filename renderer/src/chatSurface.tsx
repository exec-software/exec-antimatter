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
  /**
   * What it is filed under, if the host files conversations.
   *
   * A name rather than an id, because a list is going to show it and nothing here manages
   * folders -- grouping what exists is most of what a folder is worth, and the half that can be
   * had without a second model of the host's filing.
   */
  group?: string;
}

/**
 * How a surface shows one of the host's pages.
 *
 * Both halves are the surface's business, not the page's. A page that knew it was closing by
 * going back to the chat would be a page that cannot be a card, and a page that opened another
 * page by setting a route would be a page that only works in a shell with routes.
 */
export interface PageControls {
  /** This surface is finished with the page: go back, or close the card it is in. */
  leave(): void;
  /** Open another of the host's pages, however this surface shows pages. */
  open(id: string): void;
}

/**
 * One of the application's own screens.
 *
 * The same argument as the transcript and the composer, applied to the rest of the application:
 * the host renders it, the surface places it. Settings, the model library, the whiteboard and
 * the rest are the host's pages in both interfaces -- declared once, here, so that the legacy
 * shell's route and a Lambda card are two ways of showing one thing rather than two copies of
 * it drifting apart.
 */
export interface HostPage {
  id: string;
  /** What it is called, wherever it is listed. */
  title: string;
  /** One sentence, for a catalogue that has to say what a thing is for. */
  says: string;
  render(controls: PageControls): ReactNode;
}

/** A host control requested a screen or tool on the current surface. */
export type HostNavigationRequest =
  | { kind: 'page'; id: string }
  | { kind: 'tool'; id: string; toggle?: boolean };

export interface ChatSurface {
  /**
   * The conversation area for the active conversation, in whichever view mode is selected.
   *
   * The area rather than the messages: an empty conversation is a state the application has
   * something to say about, and a surface that was handed only the messages would show a blank
   * card to the person who needs that most.
   */
  transcript: ReactNode;
  /**
   * The application's own conversation tree, with its projects.
   *
   * `conversations` is a list to draw however a surface likes; this is the filing system --
   * projects, drag between them, the import sections -- and rebuilding it would be a second
   * implementation free to disagree with the first about where a conversation actually is.
   */
  tree?: ReactNode;
  /**
   * What the application is saying about the current turn: speed, context, what failed.
   *
   * Rendered by the host because it is dense, numeric and changes several times a second, and
   * re-deriving it in the surface would be a second telemetry display free to disagree with the
   * first.
   */
  status?: ReactNode;
  /**
   * The current turn's failure, as a sentence, for a surface that wants to raise it rather than
   * only display it. Empty when nothing has failed.
   */
  error?: string;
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
  /** The host has restored saved conversations and can accept a selection from a wire. */
  ready?: boolean;
  select(id: string): void;
  create(): void;
  /**
   * The rest of what a conversation list does.
   *
   * Optional, so a host that only lists conversations is still a host, and so an atom asks
   * rather than assumes -- the controls it draws are the ones the host actually offers.
   *
   * `remove` is the host's own delete, confirmation and all: the surface asks for it and the
   * host decides what that means. A surface that deleted a conversation itself would be a
   * second answer to a question the application already answers, and the dangerous one to get
   * wrong.
   */
  rename?(id: string, title: string): void;
  remove?(id: string): void;
  pin?(id: string, pinned: boolean): void;
  /** Whether a turn is streaming right now, for an atom that wants to say so. */
  streaming: boolean;
  /** The active conversation's title, for a card that wants to name itself. */
  title: string;
  /** Show or hide the transcript's outputs, subagents and sources. */
  activityPanel?: { open: boolean; toggle(): void };
  /** Open the active conversation's connections and show its queued agent notes. */
  coordination?: { open: boolean; pending: number; onToggle(): void };
  /**
   * How the transcript is being read, and the other ways it could be.
   *
   * The transcript handed over is already drawn in the chosen mode, so a surface that cannot
   * change the mode shows one of five readings and hides the rest. The legacy shell has had this
   * control in its chat header since the modes existed; Lambda had the modes and no way to ask
   * for one.
   *
   * One setting for the host, not one per card: two transcript cards claiming different modes
   * would be two answers to a question the host answers once, and the one that lost would be
   * silently wrong.
   */
  view?: {
    mode: string;
    modes: readonly { id: string; label: string; description: string }[];
    set(mode: string): void;
  };
  /**
   * The application's own pages, for a surface that can place them.
   *
   * Optional, so that a host which has none -- or a fixture -- is still a host. A surface reads
   * this and offers what it finds; it does not carry a list of the pages it expects, because a
   * list like that is wrong the first time the application grows a screen.
   */
  pages?: readonly HostPage[];
  navigation?: HostNavigationRequest;
  /** Enter a host route through its normal settings and navigation handling. */
  openPage?(id: string): void;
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
