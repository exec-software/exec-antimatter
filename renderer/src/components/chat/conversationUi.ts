import { createContext, useContext } from 'react';

/**
 * What a transcript row can ask of the conversation around it.
 *
 * A subagent row lives several components below the view that owns the side panel; this is how
 * a click on it opens that agent's run there without threading a callback through every layer.
 */
export interface ConversationUi {
  openSubagent(taskId: string): void;
  /** The turn in flight has nothing to do until an agent it started reports. */
  waitingOnAgents: boolean;
}

const ConversationUiContext = createContext<ConversationUi>({ openSubagent: () => undefined, waitingOnAgents: false });

export const ConversationUiProvider = ConversationUiContext.Provider;

export const useConversationUi = (): ConversationUi => useContext(ConversationUiContext);
