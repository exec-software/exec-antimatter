import { createContext, useContext } from 'react';

/**
 * What a transcript row can ask of the conversation around it.
 *
 * A subagent row lives several components below the view that owns the side panel; this is how
 * a click on it opens that agent's run there without threading a callback through every layer.
 */
export interface ConversationUi {
  openSubagent(taskId: string): void;
  /** Opens an image or page the conversation showed, full size over the transcript. */
  openPreview(preview: { kind: 'image' | 'page'; target: string; title: string; workspace?: string }): void;
  /** Main process workspace, used only to retry a bound image after a conversation switch. */
  activeWorkspace: string | null;
  /** The turn in flight has nothing to do until an agent it started reports. */
  waitingOnAgents: boolean;
}

const ConversationUiContext = createContext<ConversationUi>({
  openSubagent: () => undefined,
  openPreview: () => undefined,
  activeWorkspace: null,
  waitingOnAgents: false,
});

export const ConversationUiProvider = ConversationUiContext.Provider;

export const useConversationUi = (): ConversationUi => useContext(ConversationUiContext);
