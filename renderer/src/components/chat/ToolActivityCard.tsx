import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, CircleSlash, ShieldAlert, TriangleAlert, Wrench, X } from 'lucide-react';
import type { ToolActivity } from '../../types';
import { AtomIndicator } from '../status/AtomIndicator';

interface Props {
  activity: ToolActivity;
}

const TIER_LABEL: Record<ToolActivity['tier'], string> = {
  read: 'reads only',
  write: 'changes files',
  danger: 'runs commands',
};

export function ToolActivityCard({ activity }: Props) {
  const [open, setOpen] = useState(false);
  const [answered, setAnswered] = useState(false);
  const waiting = activity.awaitingApproval && !answered;

  const answer = (approved: boolean) => {
    setAnswered(true);
    window.electronAPI.tools.approve(activity.callId, approved).catch(console.error);
  };

  const statusIcon = () => {
    if (waiting) return <ShieldAlert size={13} className="shrink-0 text-primary" />;
    if (activity.status === 'running' || activity.status === 'pending') return <AtomIndicator phase="thinking" size={14} />;
    if (activity.status === 'done') return <Check size={13} className="shrink-0 text-accent" />;
    if (activity.status === 'denied') return <CircleSlash size={13} className="shrink-0 text-ink-3" />;
    return <TriangleAlert size={13} className="shrink-0 text-danger" />;
  };

  return (
    <div
      className={`mb-2 rounded-lg border px-2.5 py-2 ${
        waiting ? 'border-primary/60 bg-primary/5' : 'border-line-soft bg-surface-3/40'
      }`}
    >
      <div className="flex items-center gap-1.5">
        {statusIcon()}
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          className="flex min-w-0 items-center gap-1 text-left text-[11px] text-ink-2 transition hover:text-ink"
        >
          {open ? <ChevronDown size={11} className="shrink-0" /> : <ChevronRight size={11} className="shrink-0" />}
          <Wrench size={11} className="shrink-0 text-ink-3" />
          <span className="truncate font-mono text-ink">{activity.toolName}</span>
        </button>
        <span className="shrink-0 text-[10px] uppercase tracking-wide text-ink-3">{TIER_LABEL[activity.tier]}</span>
      </div>

      {waiting && (
        <div className="mt-2">
          <p className="text-[11px] text-ink-2">
            Let <span className="font-mono text-ink">{activity.toolName}</span> run on {activity.serverName}?
          </p>
          <div className="mt-1.5 flex gap-1.5">
            <button
              type="button"
              onClick={() => answer(true)}
              className="flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-[11px] font-medium text-surface-0 transition hover:bg-primary-strong"
            >
              <Check size={11} />
              Allow
            </button>
            <button
              type="button"
              onClick={() => answer(false)}
              className="flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] text-ink-2 transition hover:border-danger/60 hover:text-ink"
            >
              <X size={11} />
              Decline
            </button>
          </div>
        </div>
      )}

      {open && (
        <div className="mt-2 grid gap-1.5">
          <pre className="overflow-x-auto rounded-md bg-surface px-2 py-1.5 font-mono text-[11px] text-ink-2">
            {activity.args || '{}'}
          </pre>
          {activity.result && (
            <pre className="max-h-56 overflow-auto rounded-md bg-surface px-2 py-1.5 font-mono text-[11px] text-ink-2">
              {activity.result}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
