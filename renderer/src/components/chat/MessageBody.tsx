import { memo, useMemo, useState } from 'react';
import { AGENT_REPORT, splitWork, startsAgent, unfinishedSubagents } from '../../lib/conversation';
import { voiceGuidanceStatusLabel } from '../../lib/conversationVoice';
import { buildGuidanceTranscriptParts, keepInlineReportsTogether, type GuidanceTranscriptPart } from '../../lib/conversationGuidance';
import { typedGuidanceStatusLabel } from '../../../../src/api/typedGuidance';
import { CHAT_IMPORT_LABELS, CHAT_IMPORT_SOURCES } from '../../../../src/api/chatImports';
import { prepareMarkdownFragments } from '../../lib/markdown';
import { buildTranscriptParts, type TranscriptTextPart } from '../../lib/transcript';
import type { Message, ToolActivity } from '../../types';
import { AttachmentChip } from './AttachmentChip';
import { InlineImageAttachment } from './InlineImage';
import { useConversationUi } from './conversationUi';
import { MarkdownContent } from './MarkdownContent';
import { SubagentReportRow, SubagentRow, WaitingForAgents } from './SubagentRow';
import { ThinkingTrace } from './ThinkingTrace';
import { ToolActivityCard } from './ToolActivityCard';
import { isVaultActivity, VaultActivityCard } from './VaultActivityCard';
import { isAskActivity, AskActivityCard } from './AskActivityCard';
import { WorkedFor } from './WorkedFor';

interface Props {
  message: Message;
  isActive?: boolean;
  /** Views that already display the actions can reuse prose without duplicating approvals. */
  showActions?: boolean;
}

const NO_TOOLS: readonly ToolActivity[] = [];
// Parsing a large growing Markdown tree on each update can preempt typing on the same thread.
const LIVE_MARKDOWN_LIMIT = 8 * 1024;

/**
 * A message's prose and actions in the order they occurred during the turn.
 *
 * An assistant turn that did anything reads as two things: how it worked, folded to one line
 * once the turn is over, and the answer it wrote afterwards. The fold stays open while the turn
 * runs, when an action is waiting for approval, and when there is no answer to read instead.
 */
export function MessageBody(props: Props) {
  const { waitingOnAgents, reasoning, importedHistory } = useConversationUi();
  return <MessageBodyContent {...props}
    waitingOnAgents={Boolean(props.isActive && waitingOnAgents)}
    thinking={props.message.role === 'assistant' ? reasoning(props.message.id) : ''}
    importedHistory={Boolean(importedHistory)} />;
}

// Select this message's context values before memoizing: another run's thinking is unrelated.
const MessageBodyContent = memo(function MessageBodyContent({ message, isActive = false, showActions = true,
  waitingOnAgents, thinking, importedHistory,
}: Props & { waitingOnAgents: boolean; thinking: string; importedHistory: boolean }) {
  const [chosenOpen, setChosenOpen] = useState<boolean | null>(null);
  const attachments = message.attachments ?? [];
  const tools = message.meta?.tools ?? NO_TOOLS;
  const visibleTools = showActions ? tools : NO_TOOLS;
  const { content, role } = message;
  const voiceGuidance = message.meta?.voiceGuidance;
  const typedGuidance = message.meta?.typedGuidance;
  const guidanceParts = useMemo(() => role === 'assistant' && (voiceGuidance?.length || typedGuidance?.length)
    ? keepInlineReportsTogether(content, buildGuidanceTranscriptParts(content, visibleTools, voiceGuidance, typedGuidance))
    : [], [role, content, visibleTools, voiceGuidance, typedGuidance]);
  const hasGuidance = guidanceParts.some((part) => part.kind === 'voice' || part.kind === 'typed');
  const parts = useMemo(() => role === 'assistant' && !hasGuidance ? keepInlineReportsTogether(content, buildTranscriptParts(content, visibleTools)) : [],
    [role, content, visibleTools, hasGuidance]);
  const { work, answer } = useMemo(() => splitWork(parts), [parts]);
  const markdownByPart = useMemo(() => {
    const sequence = hasGuidance ? guidanceParts : parts;
    const text = sequence.filter((part): part is TranscriptTextPart =>
      part.kind === 'text' && (!isActive || part !== sequence.at(-1) || part.text.length <= LIVE_MARKDOWN_LIMIT));
    const markdown = prepareMarkdownFragments(content, text);
    return new Map(text.map((part, index) => [part.key, markdown[index]]));
  }, [content, hasGuidance, guidanceParts, parts, isActive]);
  const hasActiveTool = tools.some(
    (activity) => activity.awaitingApproval || activity.status === 'pending' || activity.status === 'running'
  );
  const historical = importedHistory && CHAT_IMPORT_SOURCES.some((source) =>
    message.meta?.sourceName === `Imported ${CHAT_IMPORT_LABELS[source]} history`);
  const thoughtTokens = message.meta?.reasoningTokens;
  const waitingFor = isActive && waitingOnAgents ? unfinishedSubagents(tools) : [];
  const waitingOnPerson = isActive && tools.some((activity) => activity.awaitingApproval);
  const hasAnswer = answer.some((part) => part.kind === 'text' && part.text.trim());
  const open = waitingOnPerson || (chosenOpen ?? (isActive || !hasAnswer));
  const hasVisibleTurn = Boolean(message.content || tools.length || hasGuidance);

  const renderPart = (part: GuidanceTranscriptPart, tone: 'default' | 'muted') => {
    if (part.kind === 'voice' || part.kind === 'typed') {
      return (
        <aside key={part.key} aria-label={part.kind === 'voice' ? 'Your spoken guidance' : 'Your steering note'} className="my-3 border-l-2 border-primary/40 pl-3">
          <div className="flex flex-wrap items-baseline gap-x-2 text-[11px] text-ink-2">
            <span className="font-medium text-ink">{part.kind === 'voice' ? 'You · voice' : 'You · steering'}</span>
            <span>{part.kind === 'voice' ? voiceGuidanceStatusLabel(part.guidance.status, isActive) : typedGuidanceStatusLabel(part.guidance.status, isActive)}</span>
          </div>
          <div className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{part.guidance.text}</div>
        </aside>
      );
    }
    if (part.kind === 'text') {
      const markdown = markdownByPart.get(part.key);
      return (
        <MarkdownContent
          key={part.key}
          content={markdown ?? part.text}
          plain={markdown === undefined}
          tone={tone}
          inlineReports
          reportStreaming={isActive}
        />
      );
    }

    const rows = part.tools.map((activity, index) => {
      const key = `${activity.activityId ?? activity.callId}:${index}`;
      if (startsAgent(activity)) return <SubagentRow key={key} activity={activity} isActive={isActive} />;
      if (activity.toolName === AGENT_REPORT) return <SubagentReportRow key={key} activity={activity} />;
      // A credential is not a tool call like the others; it gets its own card. See VaultActivityCard.
      if (isVaultActivity(activity)) return <VaultActivityCard key={key} activity={activity} isActive={isActive} />;
      // A question is the one card the person is expected to act on. See AskActivityCard.
      if (isAskActivity(activity)) return <AskActivityCard key={key} activity={activity} isActive={isActive} />;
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
      ) : hasGuidance ? (
        // Human interjections should never disappear inside the collapsed work summary. Keep
        // their exact place alongside prose/actions; ordinary turns retain the compact fold.
        guidanceParts.map((part) => renderPart(part, 'default'))
      ) : work.length ? (
        <>
          <WorkedFor
            historical={historical}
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
        <div className={`flex flex-wrap items-start gap-1.5 ${message.content || tools.length ? 'mt-2' : ''}`}>
          {attachments.map((attachment) => attachment.imageAssetId
            ? <InlineImageAttachment key={attachment.id} attachment={attachment} />
            : <AttachmentChip key={attachment.id} attachment={attachment} />)}
        </div>
      )}
    </>
  );
});
