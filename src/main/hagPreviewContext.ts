import { assertHagPreview, hagPreviewPolicy, hagPreviewPromptBound } from '../api/hag';
import type { ChatRequest, Message } from '../api/types';
import type { FitResult } from './context';

/** Every fitting boundary preserves the complete preview or refuses; it never compacts. */
export function fitHagPreview(request: ChatRequest, messages: Message[]): FitResult {
  assertHagPreview({ ...request, messages });
  const policy = hagPreviewPolicy(request.providerId);
  return { messages, headCount: 1, compacted: 0, estimatedTokens: hagPreviewPromptBound(messages, request.providerId),
    budgetTokens: policy.positions - request.maxTokens! + 1,
    overflowTokens: 0, minimumRecentMet: true, dropped: [] };
}
