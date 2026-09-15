import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Cpu, Layers, Zap } from 'lucide-react';
import { isBundledCpuSource, sourcePickerLabel } from '../../lib/inferenceUx';
import type { ProviderConfig } from '../../types';

/**
 * Choosing what answers the next message.
 *
 * This was a native `<select>` held invisible over a styled label, which meant the list itself was
 * drawn by the platform: a flat run of every model on every source, in a menu that matched nothing
 * else in the window. It also had one failure mode nobody could read — when the current selection
 * was not among the options, the label said "No model" while the control underneath had nothing
 * selected, which looks like a broken picker rather than a stale list.
 *
 * So the menu is ours now, and it is sorted before it is styled. A run is one of two things and
 * they are not interchangeable:
 *
 *   straight run   one model answers, which is what a chat usually wants
 *   orchestrated   a profile binds a model to each role, so the coder, the image and the voice
 *                  can differ inside a single run
 *
 * Orchestration otherwise uses one model for everything, and should: a profile is the deliberate
 * exception, which is why it is a category rather than a checkbox somewhere else.
 */

export interface OrchestrationProfile {
  id: string;
  name: string;
  /** One line: what this profile is for, shown under its name. */
  description: string;
  /** Role → model, exactly as the profile file declares it. */
  roles: Record<string, { provider: string | null; model: string }>;
}

/** `default` first, then the rest alphabetically: the fallback is the one worth reading first. */
const roleEntries = (roles: OrchestrationProfile['roles']): { role: string; model: string }[] =>
  Object.entries(roles)
    .sort(([a], [b]) => (a === 'default' ? -1 : b === 'default' ? 1 : a.localeCompare(b)))
    .map(([role, binding]) => ({ role, model: binding.model }));

interface Props {
  providers: ProviderConfig[];
  providerId: string;
  modelId: string;
  profiles?: OrchestrationProfile[];
  /** The selected profile, when the run is orchestrated rather than straight. */
  profileId?: string | null;
  disabled?: boolean;
  onSelect: (providerId: string, modelId: string) => void;
  onSelectProfile?: (profileId: string) => void;
}

const contextLabel = (tokens?: number) => (tokens ? `${Math.round(tokens / 1000)}k` : null);

export function ModelPicker({
  providers,
  providerId,
  modelId,
  profiles = [],
  profileId = null,
  disabled = false,
  onSelect,
  onSelectProfile,
}: Props) {
  const sources = useMemo(() => providers.filter((provider) => provider.models.length > 0), [providers]);
  const source = sources.find((candidate) => candidate.id === providerId);
  const model = source?.models.find((candidate) => candidate.id === modelId);
  const profile = profiles.find((candidate) => candidate.id === profileId) ?? null;
  const bundledCpu = source ? isBundledCpuSource(source) : false;

  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ left: number; top: number; width: number } | null>(null);

  // Measured against the trigger rather than the pointer: this opens from a control, so it should
  // hang off that control, and flip above it near the bottom of the window.
  useLayoutEffect(() => {
    if (!open) return;
    const anchor = trigger.current?.getBoundingClientRect();
    const size = panel.current?.getBoundingClientRect();
    if (!anchor || !size) return;
    const margin = 8;
    const width = Math.max(size.width, 360);
    const left = Math.max(margin, Math.min(anchor.left, window.innerWidth - margin - width));
    const below = anchor.bottom + 6;
    const top = below + size.height > window.innerHeight - margin ? Math.max(margin, anchor.top - size.height - 6) : below;
    setBox({ left, top, width });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);

    // This list scrolls, which the app's other menu does not, and that difference is the whole
    // bug: a capture-phase scroll listener sees the panel's OWN scrolling and closes the menu the
    // moment you reach for something below the fold. Only movement behind the menu should dismiss
    // it — that is the case the listener exists for, a menu left pointing at content that moved.
    const onScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (target && panel.current?.contains(target)) return;
      close();
    };

    // Opening can itself produce a blur or a resize — a portal being inserted, a window manager
    // settling, devtools taking focus in a dev build — and a menu that closes in the same frame it
    // opened reads as a broken control rather than as a dismissal. Ignore both briefly.
    const openedAt = Date.now();
    const settled = () => Date.now() - openedAt > 250;
    const closeIfSettled = () => {
      if (settled()) close();
    };

    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panel.current?.contains(target) || trigger.current?.contains(target)) return;
      close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      close();
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', closeIfSettled);
    window.addEventListener('resize', closeIfSettled);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', closeIfSettled);
      window.removeEventListener('resize', closeIfSettled);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  // Focus the panel once it is placed, so Escape and the arrow keys reach it without the pointer
  // having to land on an option first.
  useEffect(() => {
    if (open && box) panel.current?.focus();
  }, [open, box]);

  const label = profile ? profile.name : (model?.name ?? 'No model');
  const title = profile
    ? `${profile.name} — orchestrated: ${roleEntries(profile.roles)
        .map((entry) => `${entry.role} ${entry.model}`)
        .join(', ')}`
    : source && model
      ? bundledCpu
        ? `${source.name} · ${model.name} · bundled CPU inference can take minutes to produce output`
        : `${source.name} · ${model.name}`
      : 'No model available';

  return (
    <>
      <button
        ref={trigger}
        type="button"
        title={title}
        disabled={disabled || (sources.length === 0 && profiles.length === 0)}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
        className="flex h-8 min-w-0 max-w-[260px] items-center gap-1.5 rounded-lg px-2.5 text-xs text-ink-2 transition hover:bg-surface-2 hover:text-ink focus:bg-surface-2 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
      >
        {profile ? (
          <Layers size={14} className="shrink-0 text-accent" />
        ) : (
          <Cpu size={14} className="shrink-0 text-ink-3" />
        )}
        <span className="truncate">{label}</span>
        {bundledCpu && !profile && (
          <span aria-hidden="true" className="shrink-0 text-[10px] font-medium text-primary">
            CPU · slow
          </span>
        )}
        <ChevronDown size={13} className="shrink-0 text-ink-3" />
      </button>

      {open &&
        createPortal(
          <div
            ref={panel}
            role="menu"
            aria-label="Model"
            tabIndex={-1}
            className="scrollbar-slim fixed z-50 max-h-[70vh] w-[380px] overflow-y-auto rounded-xl border border-line bg-surface-2 p-2 shadow-xl shadow-black/40 focus:outline-none"
            style={box ?? { left: -9999, top: 0, visibility: 'hidden' }}
          >
            <Section icon={Zap} title="Straight run" hint="One model answers." />
            {sources.length === 0 && <Empty>No source is listed. Add one in Settings.</Empty>}
            {sources.map((candidate) => (
              <div key={candidate.id} className="mb-2">
                <div className="px-1 pb-1 text-[10px] uppercase tracking-wide text-ink-3">
                  {sourcePickerLabel(candidate)}
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {candidate.models.map((option) => {
                    const selected = !profile && candidate.id === providerId && option.id === modelId;
                    const ctx = contextLabel(option.contextWindow);
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        onClick={() => {
                          setOpen(false);
                          onSelect(candidate.id, option.id);
                        }}
                        className={`flex min-w-0 flex-col items-start gap-0.5 rounded-lg border px-2 py-1.5 text-left transition focus:outline-none ${
                          selected
                            ? 'border-primary/60 bg-primary/10 text-ink'
                            : 'border-transparent text-ink-2 hover:border-line hover:bg-surface-3 hover:text-ink focus:border-line focus:bg-surface-3'
                        }`}
                      >
                        <span className="flex w-full items-center gap-1">
                          <span className="truncate text-[11px]">{option.name}</span>
                          {selected && <Check size={11} className="ml-auto shrink-0 text-primary" />}
                        </span>
                        {ctx && <span className="text-[10px] text-ink-3">{ctx} ctx</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}

            <div className="my-2 border-t border-line-soft" />
            <Section icon={Layers} title="Orchestrated" hint="A profile gives each role its own model." />
            {profiles.length === 0 && (
              <Empty>
                No profiles yet. Orchestration runs every role on the model above, which is usually what you want.
              </Empty>
            )}
            <div className="grid grid-cols-1 gap-1">
              {profiles.map((candidate) => {
                const selected = candidate.id === profileId;
                return (
                  <button
                    key={candidate.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    onClick={() => {
                      setOpen(false);
                      onSelectProfile?.(candidate.id);
                    }}
                    className={`flex min-w-0 flex-col items-start gap-0.5 rounded-lg border px-2 py-1.5 text-left transition focus:outline-none ${
                      selected
                        ? 'border-accent/60 bg-accent/10 text-ink'
                        : 'border-transparent text-ink-2 hover:border-line hover:bg-surface-3 hover:text-ink focus:border-line focus:bg-surface-3'
                    }`}
                  >
                    <span className="flex w-full items-center gap-1">
                      <span className="truncate text-[11px]">{candidate.name}</span>
                      {selected && <Check size={11} className="ml-auto shrink-0 text-accent" />}
                    </span>
                    <span className="truncate text-[10px] text-ink-3">{candidate.description}</span>
                    {Object.keys(candidate.roles).length > 0 && (
                      <span className="mt-0.5 flex flex-wrap gap-1">
                        {roleEntries(candidate.roles).map((entry) => (
                          <span
                            key={entry.role}
                            className="rounded bg-surface-3 px-1 py-px text-[9px] text-ink-3"
                            title={`${entry.role}: ${entry.model}`}
                          >
                            {entry.role} · {entry.model}
                          </span>
                        ))}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

function Section({ icon: Icon, title, hint }: { icon: typeof Zap; title: string; hint: string }) {
  return (
    <div className="mb-1.5 flex items-baseline gap-1.5 px-1">
      <Icon size={12} className="shrink-0 translate-y-0.5 text-ink-3" />
      <span className="text-[11px] font-medium text-ink">{title}</span>
      <span className="truncate text-[10px] text-ink-3">{hint}</span>
    </div>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => (
  <p className="px-1 pb-2 text-[10px] leading-relaxed text-ink-3">{children}</p>
);
