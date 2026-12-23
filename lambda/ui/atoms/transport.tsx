/**
 * Send and Receive.
 *
 * Components only -- see LAM-0006.
 *
 * The two pieces that let one desktop report on something happening in another. Wire Send to
 * whatever produces a value; wire Receive to whatever should show it; agree on a name. The
 * window boundary between them is not something either end has to know about.
 *
 * Both are deliberately plain. A transport block that showed a graph, or a history, or a
 * connection indicator with five states would be a monitoring application wearing a card, and
 * the thing a person needs to know here is only ever: is it named right, and has anything come
 * through.
 */
import { useEffect, useState } from 'react';
import { lastOn, listen, send } from '../channels';
import { publish, useInput } from '../flow';

const ago = (at: number): string => {
  const seconds = Math.round((Date.now() - at) / 1000);
  if (seconds < 2) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  return `${Math.round(seconds / 3600)}h ago`;
};

function Name({ value }: { value: string }) {
  return (
    <code className="truncate text-[11px]" style={{ color: 'rgb(var(--lam-accent))' }}>
      {value || 'unnamed'}
    </code>
  );
}

export function Send({ instance, props }: { instance: { id: string }; props: Record<string, unknown> }) {
  const channel = typeof props.channel === 'string' ? props.channel : '';
  const value = useInput(instance.id, 'value');
  const [sent, setSent] = useState<number | null>(null);

  useEffect(() => {
    if (!channel || value === undefined) return;
    send(channel, value);
    setSent(Date.now());
  }, [channel, value]);

  return (
    <div className="flex h-full flex-col justify-center gap-1 px-3 py-2">
      <span className="text-[10px] uppercase tracking-wider lam-dim">Sending to</span>
      <Name value={channel} />
      <span className="text-[10px] lam-dim">
        {!channel
          ? 'Give it a channel name, and the same name to a Receive somewhere else.'
          : value === undefined
            ? 'Nothing wired in yet.'
            : sent ? `Last sent ${ago(sent)}.` : 'Waiting.'}
      </span>
    </div>
  );
}

export function Receive({ instance, props }: { instance: { id: string }; props: Record<string, unknown> }) {
  const channel = typeof props.channel === 'string' ? props.channel : '';
  const [carried, setCarried] = useState(() => (channel ? lastOn(channel) : undefined));

  useEffect(() => {
    if (!channel) return undefined;
    setCarried(lastOn(channel));
    return listen(channel, (next) => setCarried(next));
  }, [channel]);

  /* Whatever arrives is republished locally, so the rest of the desktop cannot tell the
     difference between a value from next door and a value from across a window. */
  useEffect(() => {
    if (carried !== undefined) publish(instance.id, 'value', carried.value);
  }, [carried, instance.id]);

  return (
    <div className="flex h-full flex-col justify-center gap-1 px-3 py-2">
      <span className="text-[10px] uppercase tracking-wider lam-dim">Listening on</span>
      <Name value={channel} />
      {carried
        ? (
          <span className="truncate text-[11px]" title={String(carried.value)}>
            {String(carried.value)}
            <span className="ml-2 text-[10px] lam-dim">{ago(carried.at)}</span>
          </span>
        )
        : (
          <span className="text-[10px] lam-dim">
            {channel
              ? 'Nothing yet. A name that nobody is sending to looks exactly like this.'
              : 'Give it the same name as a Send somewhere else.'}
          </span>
        )}
    </div>
  );
}
