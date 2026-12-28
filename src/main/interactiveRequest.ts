import { thinkingSupport } from '../api/thinking';
import type { ChatRequest, Message, ProviderConfig } from '../api/types';
import { fitToBudget } from './context';
import type { ModelProfile } from './modelProfiles';

/** Ground and fit resumed or visible history using the host's resolved model profile. */
export function prepareInteractiveRequest(
  request: ChatRequest,
  conversation: Message[],
  systemPrompt: string,
  profile: ModelProfile,
  budget: number,
  source?: Pick<ProviderConfig, 'kind' | 'protocol' | 'nativeBeholdd'>,
) {
  const grounded: Message[] = [
    { id: 'system', role: 'system', content: systemPrompt },
    ...conversation.filter((message) => message.role !== 'system'),
  ];
  const fit = fitToBudget(grounded, budget);
  const override = request.thinkingLevel;
  const thinkingLevel = source && override && override !== 'default' &&
    thinkingSupport(source, request.model).levels.includes(override) ? override : profile.thinkingLevel;
  return {
    grounded,
    fit,
    request: {
      ...request,
      messages: fit.messages,
      maxTokens: profile.maxOutputTokens,
      maxToolCalls: profile.maxToolCallsPerMessage,
      thinkingLevel,
    },
  };
}
