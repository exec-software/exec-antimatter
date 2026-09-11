import { FormEvent, KeyboardEvent, useState } from 'react';
import { ArrowUp } from 'lucide-react';

interface Props {
  onSubmit: (text: string) => void;
  disabled?: boolean;
  placeholder?: string;
}

export function ChatComposer({ onSubmit, disabled = false, placeholder = 'Send a message...' }: Props) {
  const [message, setMessage] = useState('');

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const text = message.trim();
    if (!text || disabled) return;
    onSubmit(text);
    setMessage('');
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <form className="border-t border-line bg-surface-2 p-4" onSubmit={submit}>
      <div className="mx-auto w-full max-w-4xl">
        <div className="flex items-end gap-2 rounded-lg border border-line bg-surface-3 p-2 focus-within:border-primary/60">
          <textarea
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            rows={1}
            disabled={disabled}
            className="min-h-[28px] flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-ink placeholder:text-ink-3 focus:outline-none disabled:opacity-60"
          />

          <button
            type="submit"
            disabled={disabled || !message.trim()}
            aria-label="Send message"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary text-surface-0 transition hover:bg-primary-strong disabled:cursor-not-allowed disabled:bg-surface disabled:text-ink-3"
          >
            <ArrowUp size={16} strokeWidth={2.5} />
          </button>
        </div>
        <p className="mt-2 px-1 text-[11px] text-ink-3">Enter to send · Shift+Enter for a new line</p>
      </div>
    </form>
  );
}
