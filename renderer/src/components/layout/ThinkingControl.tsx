import { Brain, ChevronDown } from 'lucide-react';
import { THINKING_LEVEL_LABELS } from '../../lib/thinkingLevelLabels';
import type { ThinkingLevel } from '../../types';

export interface ThinkingControlProps {
  levels: readonly ThinkingLevel[];
  value?: ThinkingLevel;
  onChange(level?: ThinkingLevel): void;
  description?: string;
  disabled?: boolean;
}

/** Native options stay usable inside Lambda cards, which clip floating menus. */
export function ThinkingControl({ levels, value, onChange, description, disabled }: ThinkingControlProps) {
  if (!levels.some((level) => level !== 'default')) return null;
  const current = value && levels.includes(value) ? value : 'default';
  const choices = levels.includes('default') ? levels : ['default' as const, ...levels];
  const label = THINKING_LEVEL_LABELS[current];
  const shortLabel = current === 'default' ? 'Auto' : current === 'medium' ? 'Med' : label;

  return (
    <label className={`relative flex h-8 shrink-0 items-center gap-1 rounded-lg px-1.5 text-xs transition
      focus-within:outline focus-within:outline-1 focus-within:outline-primary
      ${disabled ? 'opacity-50' : 'hover:bg-surface-2 hover:text-ink'}
      ${current === 'default' ? 'text-ink-3' : 'text-primary'}`}>
      <Brain size={13} aria-hidden="true" />
      <span aria-hidden="true">{shortLabel}</span>
      <ChevronDown size={11} aria-hidden="true" className="[@container_composer-thinking-tools_(max-width:400px)]:hidden" />
      <select
        aria-label="Thinking level"
        title={description ? `Thinking level: ${label}. ${description}` : `Thinking level: ${label}`}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        value={current}
        disabled={disabled}
        onChange={(event) => {
          const next = choices.find((level) => level === event.target.value);
          if (next) onChange(next === 'default' ? undefined : next);
        }}
      >
        {choices.map((level) => <option key={level} value={level}>{THINKING_LEVEL_LABELS[level]}</option>)}
      </select>
    </label>
  );
}
