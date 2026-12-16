import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Message } from '../../types';

export interface RecoverChatOptions {
  title: string;
  throughMessageId: string | null;
  pin: boolean;
  stopOriginal: boolean;
}

const field = 'mt-1.5 w-full min-w-0 rounded-md border border-line bg-surface-0 px-3 py-2 text-xs text-ink focus:border-primary focus:outline-none';

export function RecoverChatDialog({ sourceTitle, messages, running, onCreate, onClose }: {
  sourceTitle: string;
  messages: readonly Message[];
  running: boolean;
  onCreate(options: RecoverChatOptions): void;
  onClose(): void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const description = useId();
  const defaultTitle = `Recovery · ${sourceTitle}`.slice(0, 240);
  const checkpoints = useMemo(() => messages.filter((message) => (message.role === 'user' || message.role === 'assistant') &&
    !message.meta?.failed && message.content.trim()), [messages]);
  const lastUser = checkpoints.filter((message) => message.role === 'user').at(-1);
  const [throughMessageId, setThroughMessageId] = useState(lastUser?.id ?? '');
  const [title, setTitle] = useState(defaultTitle);
  const [pin, setPin] = useState(false);
  const [stopOriginal, setStopOriginal] = useState(running);
  const recent = checkpoints.slice(-12);
  if (lastUser && !recent.includes(lastUser)) recent.unshift(lastUser);

  useEffect(() => {
    const dialog = modal.current;
    const previous = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  return (
    <dialog ref={modal} aria-labelledby={heading} aria-describedby={description}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="w-[min(30rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface-2 p-5 text-ink shadow-2xl backdrop:bg-black/60">
      <h2 id={heading} className="text-sm font-semibold">Recover into a new chat</h2>
      <p id={description} className="mt-1.5 text-xs leading-relaxed text-ink-2">
        Copy recent messages through the point you choose. Tool activity, reasoning, and attachments stay with the original chat.
      </p>
      <form className="mt-4 space-y-4" onSubmit={(event) => {
        event.preventDefault();
        onCreate({ title: title.trim() || defaultTitle, throughMessageId: throughMessageId || null, pin, stopOriginal });
      }}>
        <label className="block text-xs text-ink-2">
          Chat name
          <input autoFocus className={field} value={title} maxLength={240} onChange={(event) => setTitle(event.target.value)} />
        </label>
        <label className="block text-xs text-ink-2">
          Keep context through
          <select className={field} value={throughMessageId} onChange={(event) => setThroughMessageId(event.target.value)}>
            <option value="">Start with an empty chat</option>
            {[...recent].reverse().map((message) => (
              <option key={message.id} value={message.id}>
                {message.role === 'user' ? 'You' : 'Agent'} · {message.content.trimStart().slice(0, 160).replace(/\s+/g, ' ').slice(0, 86)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-xs text-ink-2">
          <input type="checkbox" checked={pin} onChange={(event) => setPin(event.target.checked)} /> Pin the new chat
        </label>
        {running && <label className="flex items-center gap-2 text-xs text-ink-2">
          <input type="checkbox" checked={stopOriginal} onChange={(event) => setStopOriginal(event.target.checked)} /> Stop the run in the original chat
        </label>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-md border border-line px-3 py-2 text-xs text-ink-2 hover:bg-surface-3">Cancel</button>
          <button type="submit" className="rounded-md bg-primary px-3 py-2 text-xs font-semibold text-on-primary hover:bg-primary-strong">Create chat</button>
        </div>
      </form>
    </dialog>
  );
}
