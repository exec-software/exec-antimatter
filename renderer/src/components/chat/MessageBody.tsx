import { useState } from 'react';
import { AGENT_REPORT, splitWork, startsAgent, unfinishedSubagents } from '../../lib/conversation';
import { buildTranscriptParts, type TranscriptPart } from '../../lib/transcript';
import type { Message } from '../../types';
import { AttachmentChip } from './AttachmentChip';
import { useConversationUi } from './conversationUi';
import { MarkdownContent } from './MarkdownContent';
import { SubagentReportRow, SubagentRow, WaitingForAgents } from './SubagentRow';
import { ThinkingTrace } from './ThinkingTrace';
import { ToolActivityCard } from './ToolActivityCard';
import { WorkedFor } from './WorkedFor';

interface Props {
  message: Message;
  isActive?: boolean;
}

/**
 * A message's prose and actions in the order they occurred during the turn.
 *
 * An assistant turn that did anything reads as two things: how it worked, folded to one line
 * once the turn is over, and the answer it wrote afterwards. The fold stays open while the turn
 * runs, when an action is waiting for approval, and when there is no answer to read instead.
 */
export function MessageBody({ message, isActive = false }: Props) {
  const [chosenOpen, setChosenOpen] = useState<boolean | null>(null);
  const attachments = message.attachments ?? [];
  const tools = message.meta?.tools ?? [];
  const parts = message.role === 'assistant' ? buildTranscriptParts(message.content, tools) : [];
  const { work, answer } = splitWork(parts);
  const hasActiveTool = tools.some(
    (activity) => activity.awaitingApproval || activity.status === 'pending' || activity.status === 'running'
  );
  // Holding for agents it started: say who, rather than that it is thinking.
  const { waitingOnAgents, reasoning } = useConversationUi();
  const thinking = message.role === 'assistant' ? reasoning(message.id) : '';
  const thoughtTokens = message.meta?.reasoningTokens;
  const waitingFor = isActive && waitingOnAgents ? unfinishedSubagents(tools) : [];
  const waitingOnPerson = isActive && tools.some((activity) => activity.awaitingApproval);
  const hasAnswer = answer.some((part) => part.kind === 'text' && part.text.trim());
  const open = waitingOnPerson || (chosenOpen ?? (isActive || !hasAnswer));
  const hasVisibleTurn = Boolean(message.content || tools.length);

  const renderPart = (part: TranscriptPart, tone: 'default' | 'muted') => {
    if (part.kind === 'text') {
      return (
        <MarkdownContent
          key={part.key}
          content={part.text}
          fullContent={message.content}
          start={part.start}
          end={part.end}
          tone={tone}
        />
      );
    }

    const rows = part.tools.map((activity, index) => {
      const key = `${activity.activityId ?? activity.callId}:${index}`;
      if (startsAgent(activity)) return <SubagentRow key={key} activity={activity} isActive={isActive} />;
      if (activity.toolName === AGENT_REPORT) return <SubagentReportRow key={key} activity={activity} />;
      return <ToolActivityCard key={key} activity={activity} isActive={isActive} />;
    });

    if (part.legacy) {
      const count = part.tools.length;
      return (
        <details key={part.key} className="mt-3 border-l border-line-soft pl-3 text-ink-2">
          <summary className="cursor-pointer select-none py-1 text-xs text-ink-2 transition hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70">
            {count} action{count === 1 ? '' : 's'} from this earlier turn
          </summary>
          <p className="pb-1 text-[11px] leading-relaxed text-ink-2">
            This turn predates chronological activity, so the original positions were not recorded.
          </p>
          <div className="space-y-0.5">{rows}</div>
        </details>
      );
    }

    return (
      <div key={part.key} className="my-2 space-y-0.5 border-l border-line-soft pl-3">
        {rows}
      </div>
    );
  };

  return (
    <>
      {message.role === 'user' ? (
        message.content && <div className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{message.content}</div>
      ) : work.length ? (
        <>
          <WorkedFor
            startedAt={message.meta?.createdAt}
            finishedAt={message.meta?.finishedAt}
            failed={message.meta?.failed}
            actions={tools.length}
            isActive={isActive}
            open={open}
            onToggle={() => setChosenOpen(!open)}
          >
            {work.map((part) => renderPart(part, 'muted'))}
          </WorkedFor>
          {answer.map((part) => renderPart(part, 'default'))}
        </>
      ) : (
        parts.map((part) => renderPart(part, 'default'))
      )}

      {waitingFor.length > 0 ? (
        <div className={hasVisibleTurn ? 'mt-2' : ''}>
          <WaitingForAgents agents={waitingFor} />
        </div>
      ) : (isActive && !hasActiveTool) || thinking || thoughtTokens ? (
        // The deliberation belongs with the turn it explains, after its work and its answer,
        // and it is the whole of what a reasoning model does between tool calls.
        <div className={hasVisibleTurn ? 'mt-2' : ''}>
          <ThinkingTrace
            reasoning={thinking}
            recordedTokens={thoughtTokens}
            isActive={isActive && !hasActiveTool}
            idleLabel={hasVisibleTurn ? 'Thinking…' : 'Waiting for model output'}
          />
        </div>
      ) : null}

      {attachments.length > 0 && (
        <div className={`flex flex-wrap gap-1.5 ${message.content || tools.length ? 'mt-2' : ''}`}>
          {attachments.map((attachment) => (
            <AttachmentChip key={attachment.id} attachment={attachment} />
          ))}
        </div>
      )}
    </>
  );
}
