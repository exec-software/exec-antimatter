import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

export const fieldClass = 'w-full min-w-0 rounded border border-line bg-surface-2 px-2 py-1.5 text-xs text-ink outline-none focus:border-primary disabled:opacity-40';

export function AudioButton({ icon: Icon, label, active, children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: LucideIcon; label: string; active?: boolean; children?: ReactNode;
}) {
  return <button type="button" aria-label={label} aria-pressed={active} title={label} {...props}
    className={`inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded px-2 text-xs transition focus-visible:outline focus-visible:outline-1 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-35 ${active ? 'bg-primary/15 text-primary' : 'text-ink-2 hover:bg-surface-3 hover:text-ink'} ${className}`}>
    {Icon && <Icon size={15} strokeWidth={1.7} />}{children}
  </button>;
}

export function AudioField({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block min-w-0 space-y-1 text-[10px] text-ink-3"><span>{label}</span>{children}</label>;
}

export function NumericField({ label, value, min, max, step = 1, disabled, onCommit }: {
  label: string; value: number; min?: number; max?: number; step?: number; disabled?: boolean; onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(Number(value.toFixed(3))));
  const dirty = useRef(false);
  useEffect(() => { if (!dirty.current && !disabled) { setDraft(String(Number(value.toFixed(3)))); } }, [value, disabled]);
  return <AudioField label={label}><input aria-label={label} className={fieldClass} type="number"
    value={draft} min={min} max={max} step={step} disabled={disabled}
    onChange={(event) => { dirty.current = true; setDraft(event.target.value); }}
    onKeyDown={(event) => { if (event.key === 'Enter') { event.currentTarget.blur(); } }}
    onBlur={(event) => {
      const next = event.currentTarget.valueAsNumber;
      const valid = Number.isFinite(next) && (min === undefined || next >= min) && (max === undefined || next <= max);
      dirty.current = false;
      if (valid && next !== value) { onCommit(next); }
      else { setDraft(String(Number(value.toFixed(3)))); }
    }} /></AudioField>;
}

/** An incoming agent edit updates pristine fields, never the draft the person is typing. */
export function AudioTextField({ label, value, onCommit, disabled, multiline, maxLength = 160, allowEmpty = false }: {
  label: string; value: string; onCommit: (value: string) => void; disabled?: boolean; multiline?: boolean; maxLength?: number; allowEmpty?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  const dirty = useRef(false);
  useEffect(() => { if (!dirty.current && !disabled) { setDraft(value); } }, [value, disabled]);
  const blur = () => {
    dirty.current = false;
    if ((allowEmpty || draft.trim()) && draft !== value) { onCommit(draft); }
    else { setDraft(value); }
  };
  return <AudioField label={label}>{multiline
    ? <textarea aria-label={label} value={draft} className={`${fieldClass} min-h-20 resize-y`} disabled={disabled} maxLength={maxLength} onBlur={blur} onChange={(event) => { dirty.current = true; setDraft(event.target.value); }} />
    : <input aria-label={label} value={draft} className={fieldClass} disabled={disabled} maxLength={maxLength} onBlur={blur} onChange={(event) => { dirty.current = true; setDraft(event.target.value); }} onKeyDown={(event) => { if (event.key === 'Enter') { event.currentTarget.blur(); } }} />}</AudioField>;
}
