import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { ArrowUp, Mic, Plus, Square } from 'lucide-react';
import { useOrchestrationProfiles } from '../../lib/useOrchestrationProfiles';
import type { AccessSettings, Attachment, Draft, ProviderConfig } from '../../types';
import { AccessMenu } from './AccessMenu';
import { AttachmentChip } from './AttachmentChip';
import { ModelPicker } from './ModelPicker';

interface Props {
  onSubmit: (text: string, attachments: Attachment[]) => void;
  disabled?: boolean;
  /** A turn is in flight; the send control becomes a stop control. */
  streaming?: boolean;
  onStop?: () => void;
  placeholder?: string;
  providers: ProviderConfig[];
  providerId: string;
  modelId: string;
  onSelectModel: (providerId: string, modelId: string) => void;
  access: AccessSettings;
  onChangeAccess: (settings: AccessSettings) => void;
  /** The directory the tool servers are actually pointed at, chosen here or inherited. */
  workspace: string | null;
  /** False while that directory was inherited rather than chosen; writes are refused. */
  workspaceConfirmed: boolean;
  onConfirmWorkspace: () => void;
  /**
   * Called instead of onSubmit while a turn is running. Typing during a turn is steering, not a
   * new message — the composer stays open so the thought does not have to wait for the model.
   */
  onSteer?: (text: string) => void;
  /** The conversation this composer belongs to. Reported back with the draft, never inferred. */
  threadId: string;
  /** What this conversation was left holding, unsent. */
  draft?: Draft;
  /** Reports it back as it changes, so switching away does not throw it out. */
  onDraftChange?: (threadId: string, draft: Draft) => void;
}

const MAX_ATTACHMENT_BYTES = 256 * 1024;
const MAX_TEXTAREA_HEIGHT = 200;

/** What the shell can do to the composer from outside: put the cursor in it. */
export interface ChatComposerHandle {
  focus(): void;
  /** Puts text back in the box — used when a queued steer is taken back for editing. */
  setText(text: string): void;
  /** Opens the file picker, as the + beside the box does. */
  openFiles(): void;
}

const iconButtonClass =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-3 transition hover:bg-surface-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-3';

export const ChatComposer = forwardRef<ChatComposerHandle, Props>(function ChatComposer(
  {
    onSubmit,
    disabled = false,
    streaming = false,
    onStop,
    placeholder = 'Send a message...',
    providers,
    providerId,
    modelId,
    onSelectModel,
    access,
    onChangeAccess,
    workspace,
    workspaceConfirmed,
    onConfirmWorkspace,
    onSteer,
    threadId,
    draft,
    onDraftChange,
  },
  ref
) {
  // Seeded from the draft this conversation was left with. The composer is keyed by thread, so
  // this runs again on every switch and there is no window where the two can be confused.
  const [message, setMessage] = useState(() => draft?.text ?? '');
  const { profiles, profileId, selectProfile } = useOrchestrationProfiles();
  const [attachments, setAttachments] = useState<Attachment[]>(() => draft?.attachments ?? []);
  const [skippedNote, setSkippedNote] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  /**
   * Hands the unsent text back up so it survives a switch away, a reload, and a restart.
   *
   * Debounced, and flushed on the way out: leaving the conversation is exactly the moment the
   * draft matters, and it is also the moment the debounce would otherwise still be waiting.
   */
  const latest = useRef({ text: message, attachments });
  latest.current = { text: message, attachments };

  // Both paths below close over the thread this instance was rendered for, which is what makes
  // the flush safe: the outgoing composer is never re-rendered with the incoming thread's id.
  const report = useRef(onDraftChange);
  report.current = onDraftChange;

  useEffect(() => {
    if (!onDraftChange) return;
    const timer = window.setTimeout(() => onDraftChange(threadId, latest.current), 250);
    return () => window.clearTimeout(timer);
  }, [message, attachments, onDraftChange, threadId]);

  useEffect(
    () => () => {
      report.current?.(threadId, latest.current);
    },
    [threadId]
  );

  useImperativeHandle(
    ref,
    () => ({
      focus: () => textareaRef.current?.focus(),
      setText: (text: string) => {
        setMessage(text);
        textareaRef.current?.focus();
      },
      openFiles: () => fileInputRef.current?.click(),
    }),
    []
  );

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;
  }, [message]);

  // While a turn is running the composer stays usable, and what you type becomes a steer.
  const steering = streaming && !!onSteer;
  const canSend = steering ? message.trim().length > 0 : !disabled && (message.trim().length > 0 || attachments.length > 0);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!canSend) return;

    if (steering) {
      onSteer(message.trim());
      setMessage('');
      return;
    }

    onSubmit(message.trim(), attachments);
    setMessage('');
    setAttachments([]);
    setSkippedNote('');
    // Sent is not unsent: the conversation should not still be offering it back.
    onDraftChange?.(threadId, { text: '', attachments: [] });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  };

  const handleFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';

    const added: Attachment[] = [];
    const skipped: string[] = [];
    for (const file of files) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        skipped.push(`${file.name} (over 256 KB)`);
        continue;
      }
      const content = await file.text();
      // Text files never contain NUL characters; binary files almost always do.
      if (content.includes(String.fromCharCode(0))) {
        skipped.push(`${file.name} (not a text file)`);
        continue;
      }
      added.push({ id: crypto.randomUUID(), name: file.name, size: file.size, content });
    }

    setAttachments((prev) => [...prev, ...added]);
    setSkippedNote(skipped.length ? `Skipped ${skipped.join(', ')}` : '');
  };

  return (
    <form className="border-t border-line bg-surface-2 px-4 pb-3 pt-3" onSubmit={submit}>
      <div className="mx-auto w-full max-w-3xl">
        <div className="rounded-xl border border-line bg-surface-3 transition focus-within:border-primary/60">
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5 px-3 pt-3">
              {attachments.map((attachment) => (
                <AttachmentChip
                  key={attachment.id}
                  attachment={attachment}
                  onRemove={() => setAttachments((prev) => prev.filter((item) => item.id !== attachment.id))}
                />
              ))}
            </div>
          )}

          <textarea
            ref={textareaRef}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={steering ? 'Steer the model — sent when it next comes up for air' : placeholder}
            rows={1}
            disabled={disabled && !steering}
            className="block w-full resize-none bg-transparent px-3.5 pb-1 pt-3 text-sm text-ink placeholder:text-ink-3 focus:outline-none disabled:opacity-60"
          />

          <div className="flex min-w-0 items-center gap-1 px-2 pb-2">
            <input ref={fileInputRef} type="file" multiple hidden onChange={handleFiles} />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={disabled}
              aria-label="Add files"
              title="Add files"
              className={iconButtonClass}
            >
              <Plus size={17} />
            </button>
            <AccessMenu
                settings={access}
                onChange={onChangeAccess}
                workspace={workspace}
                confirmed={workspaceConfirmed}
                onConfirm={onConfirmWorkspace}
              />

            <div className="ml-auto flex min-w-0 items-center gap-1">
              <ModelPicker
                providers={providers}
                providerId={providerId}
                modelId={modelId}
                profiles={profiles}
                profileId={profileId}
                disabled={streaming}
                onSelect={(nextProvider, nextModel) => {
                  // Choosing a single model ends an orchestrated run: the two are alternatives,
                  // and leaving a profile selected underneath would make the label lie.
                  if (profileId) void selectProfile(null);
                  onSelectModel(nextProvider, nextModel);
                }}
                onSelectProfile={(id) => void selectProfile(id)}
              />
              <button
                type="button"
                disabled
                aria-label="Voice chat (coming soon)"
                title="Voice chat — coming soon"
                className={iconButtonClass}
              >
                <Mic size={16} />
              </button>
              <button
                type={steering && canSend ? 'submit' : streaming ? 'button' : 'submit'}
                onClick={streaming && !(steering && canSend) ? onStop : undefined}
                disabled={steering && canSend ? false : streaming ? !onStop : !canSend}
                aria-label={steering && canSend ? 'Queue steer' : streaming ? 'Stop generating' : 'Send message'}
                title={
                  steering && canSend
                    ? 'Queue this for the model to pick up'
                    : streaming
                      ? 'Stop this turn'
                      : 'Send'
                }
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-surface-0 transition disabled:cursor-not-allowed disabled:bg-surface disabled:text-ink-3 ${
                  steering && canSend
                    ? 'bg-primary hover:bg-primary-strong'
                    : streaming
                      ? 'bg-danger hover:brightness-110'
                      : 'bg-primary hover:bg-primary-strong'
                }`}
              >
                {streaming && !(steering && canSend) ? (
                  <Square size={13} strokeWidth={3} fill="currentColor" />
                ) : (
                  <ArrowUp size={16} strokeWidth={2.5} />
                )}
              </button>
            </div>
          </div>
        </div>

        {skippedNote ? (
          <p className="mt-2 px-1 text-[11px] text-danger">{skippedNote}</p>
        ) : (
          <p className="mt-2 px-1 text-[11px] text-ink-3">Enter to send · Shift+Enter for a new line</p>
        )}
      </div>
    </form>
  );
});
