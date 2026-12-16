import { AlertTriangle, Maximize2, MessageSquarePlus, PenLine, Scaling, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { PreviewImage } from '../../types';
import { ChatImageEditDialog } from './ChatImageEditDialog';
import { useConversationUi } from './conversationUi';

type ImageAction = 'view' | 'markup' | 'comment' | 'resize';

interface Props {
  title: string;
  location?: string;
  loadImage(inline: boolean): Promise<PreviewImage>;
  onOpenPreview?(): void;
  compact?: boolean;
}

const actions = [
  { mode: 'view', label: 'View', icon: Maximize2 },
  { mode: 'markup', label: 'Markup', icon: PenLine },
  { mode: 'comment', label: 'Comment', icon: MessageSquarePlus },
  { mode: 'resize', label: 'Resize', icon: Scaling },
] as const;

const actionClass = 'flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-2 text-[11px] font-medium text-ink-2 transition enabled:hover:bg-surface-3 enabled:hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40';

export function ChatImagePreview({ title, location, loadImage, onOpenPreview, compact = false }: Props) {
  const { addImageDraft } = useConversationUi();
  const [image, setImage] = useState<PreviewImage | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const [mode, setMode] = useState<ImageAction | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pill = useRef<HTMLDivElement>(null);
  const pillId = useId();
  const loadFullImage = useCallback(() => loadImage(false), [loadImage]);

  useEffect(() => {
    let active = true;
    void loadImage(true).then((preview) => {
      if (active) setImage(preview);
    }).catch((failure: unknown) => {
      if (!active) return;
      const message = failure instanceof Error ? failure.message : String(failure);
      setError(message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, ''));
    });
    return () => { active = false; };
  }, [loadImage]);

  const dismiss = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    const anchor = trigger.current;
    const toolbar = pill.current;
    if (!open || !anchor || !toolbar) return;
    const reposition = () => {
      const bounds = anchor.getBoundingClientRect();
      const { width, height } = toolbar.getBoundingClientRect();
      const margin = 8;
      const above = bounds.top - height - margin;
      const below = bounds.bottom + margin;
      const center = bounds.left + (bounds.width - width) / 2;
      const left = Math.max(margin, Math.min(center, window.innerWidth - width - margin));
      const top = Math.max(margin, Math.min(above >= margin ? above : below, window.innerHeight - height - margin));
      setPosition((current) => current?.left === left && current.top === top ? current : { left, top });
    };
    reposition();
    // Follow the selected image during transcript scroll and content reflow. A pill for a row
    // that has scrolled out of view should not cover an unrelated part of the chat.
    const visibility = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) dismiss();
      else reposition();
    });
    visibility.observe(anchor);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      visibility.disconnect();
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [dismiss, open]);

  const placed = position !== null;
  useLayoutEffect(() => {
    if (open && placed) pill.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
  }, [open, placed]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const node = event.target;
      if (node instanceof Node && !pill.current?.contains(node) && !trigger.current?.contains(node)) dismiss();
    };
    const close = () => dismiss();
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      dismiss(true);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', close);
    };
  }, [dismiss, open]);

  const moveFocus = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const last = buttons.length - 1;
    const next = event.key === 'ArrowRight' ? (current + 1) % buttons.length
      : event.key === 'ArrowLeft' ? (current <= 0 ? last : current - 1)
        : event.key === 'Home' ? 0 : event.key === 'End' ? last : null;
    if (next === null) return;
    event.preventDefault();
    buttons[next]?.focus({ preventScroll: true });
  };

  const chooseAction = (action: ImageAction) => {
    dismiss(true);
    if (action === 'view' && onOpenPreview) onOpenPreview();
    else setMode(action);
  };

  if (error) {
    return <p className="flex max-w-md items-center gap-1.5 text-[11px] text-ink-3" title={error}>
      <AlertTriangle size={13} className="shrink-0 text-danger" aria-hidden="true" />
      <span className="truncate">{compact ? `${title} · preview unavailable` : 'Preview unavailable'}</span>
    </p>;
  }

  return (
    <div className={`min-w-0 ${compact ? 'max-w-72' : 'max-w-md'}`}>
      <button
        ref={trigger}
        type="button"
        disabled={!image}
        onClick={() => { setPosition(null); setOpen((visible) => !visible); }}
        aria-label={`Image actions for ${title}`}
        aria-expanded={open}
        aria-controls={open ? pillId : undefined}
        title={`${location ?? title}${image ? ` · ${image.width}×${image.height}` : ''}`}
        className={`inline-grid min-h-8 min-w-8 max-w-full place-items-center overflow-hidden rounded-lg border bg-surface-0 align-top transition enabled:cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 ${open ? 'border-accent' : 'border-line enabled:hover:border-accent/50'}`}
      >
        {image ? (
          <img src={image.dataUrl} alt={title} draggable={false} decoding="async"
            className={`block w-auto max-w-full object-contain ${compact ? 'max-h-48' : 'max-h-72'}`} />
        ) : (
          <span className="flex h-32 w-64 max-w-full items-center justify-center text-xs text-ink-3">Loading…</span>
        )}
      </button>
      {compact && image && <p className="mt-1 truncate px-0.5 text-[11px] leading-4 text-ink-3" title={title}>{title}</p>}
      {open && createPortal(
        <div ref={pill} id={pillId} role="toolbar" aria-label={`Actions for ${title}`} onKeyDown={moveFocus}
          className="fixed z-[1000] flex items-center gap-0.5 rounded-full border border-line bg-surface-2/95 p-1 shadow-xl backdrop-blur"
          style={{ left: position?.left ?? 0, top: position?.top ?? 0, visibility: placed ? 'visible' : 'hidden' }}>
          {actions.map(({ mode: action, label, icon: Icon }) => (
            <button key={action} type="button" className={actionClass}
              disabled={action !== 'view' && !addImageDraft} onClick={() => chooseAction(action)}>
              <Icon size={14} aria-hidden="true" /> {label}
            </button>
          ))}
          <button type="button" className={actionClass} aria-label="Dismiss image actions" title="Dismiss"
            onClick={() => dismiss(true)}><X size={14} aria-hidden="true" /></button>
        </div>,
        document.body,
      )}
      {mode && <ChatImageEditDialog mode={mode} title={title} loadImage={loadFullImage}
        onAttach={(attachment, comment) => addImageDraft?.(attachment, comment) ?? false}
        onClose={() => setMode(null)} />}
    </div>
  );
}
