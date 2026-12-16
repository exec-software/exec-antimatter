import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import { Brush, Square, Undo2, X } from 'lucide-react';
import { MAX_CHAT_IMAGE_BYTES, MAX_CHAT_IMAGE_EDGE } from '../../../../src/api/chatAttachments';
import type { Attachment } from '../../types';
import { useConversationUi } from './conversationUi';

export type ChatImageEditMode = 'view' | 'markup' | 'comment' | 'resize';

interface Props {
  mode: ChatImageEditMode;
  title: string;
  loadImage: () => Promise<{ dataUrl: string; width: number; height: number }>;
  onAttach: (attachment: Attachment, comment?: string) => boolean;
  onClose: () => void;
}

type Point = { x: number; y: number };
type Mark =
  | { kind: 'pen'; color: string; points: Point[] }
  | { kind: 'rectangle'; color: string; start: Point; end: Point };
type Axis = 'width' | 'height';
type Dimensions = Record<Axis, number>;
type ResizeInput = { axis: Axis; value: string };

const headings: Record<ChatImageEditMode, string> = {
  view: 'View image', markup: 'Mark up image', comment: 'Comment on image', resize: 'Resize image',
};
const inkColors = [
  { label: 'Rose', color: '#fb5576' },
  { label: 'Amber', color: '#fbbf24' },
  { label: 'Cyan', color: '#22d3ee' },
  { label: 'White', color: '#ffffff' },
];
const button = 'inline-flex items-center justify-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-xs text-ink-2 transition hover:bg-surface-3 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 disabled:opacity-40';
const selectedButton = 'border-primary/50 bg-primary/10 text-ink';
const field = 'min-w-0 rounded-md border border-line bg-surface-0 px-3 py-2 text-sm text-ink focus:border-primary focus:outline-none';

function resizedDimensions(image: HTMLImageElement, { axis, value }: ResizeInput): Dimensions | null {
  const size = Number(value);
  if (!Number.isInteger(size) || size < 1 || size > MAX_CHAT_IMAGE_EDGE) return null;
  const scale = size / (axis === 'width' ? image.naturalWidth : image.naturalHeight);
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  return Math.max(width, height) <= MAX_CHAT_IMAGE_EDGE ? { width, height } : null;
}

function drawImage(canvas: HTMLCanvasElement, image: HTMLImageElement, marks: readonly Mark[]): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image editing is unavailable.');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  // A stroke is drawn in image pixels. Keeping the marks in image coordinates makes pointer
  // position independent of the size at which the dialog shows the image.
  ctx.lineWidth = Math.max(2, Math.max(canvas.width, canvas.height) / 240);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const mark of marks) {
    ctx.strokeStyle = mark.color;
    if (mark.kind === 'rectangle') {
      ctx.strokeRect(mark.start.x, mark.start.y, mark.end.x - mark.start.x, mark.end.y - mark.start.y);
      continue;
    }
    const [first, ...points] = mark.points;
    ctx.beginPath();
    if (points.length === 0) {
      ctx.fillStyle = mark.color;
      ctx.arc(first.x, first.y, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.moveTo(first.x, first.y);
    for (const point of points) ctx.lineTo(point.x, point.y);
    ctx.stroke();
  }
}

function pointAt(event: PointerEvent<HTMLCanvasElement>): Point {
  const canvas = event.currentTarget;
  const bounds = canvas.getBoundingClientRect();
  const x = (event.clientX - bounds.left) * canvas.width / bounds.width;
  const y = (event.clientY - bounds.top) * canvas.height / bounds.height;
  return { x: Math.max(0, Math.min(canvas.width, x)), y: Math.max(0, Math.min(canvas.height, y)) };
}

async function pngBytes(image: HTMLImageElement, dimensions: Dimensions, marks: readonly Mark[]): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = dimensions.width;
  canvas.height = dimensions.height;
  drawImage(canvas, image, marks);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not encode the image.');
  if (blob.size > MAX_CHAT_IMAGE_BYTES) throw new Error('The copy exceeds the 16 MiB attachment limit.');
  return new Uint8Array(await blob.arrayBuffer());
}

export function ChatImageEditDialog({ mode, title, loadImage, onAttach, onClose }: Props) {
  const { setImageEditorOpen } = useConversationUi();
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const heading = useId();
  const commentId = useId();
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const mounted = useRef(false);
  const attached = useRef(false);
  const [comment, setComment] = useState('');
  const [resizeInput, setResizeInput] = useState<ResizeInput>({ axis: 'width', value: '' });
  const [kind, setKind] = useState<Mark['kind']>('pen');
  const [color, setColor] = useState(inkColors[0].color);
  const [marks, setMarks] = useState<Mark[]>([]);
  const drawing = useRef<{ pointerId: number; mark: Mark } | null>(null);
  const frame = useRef<number | null>(null);
  const original = image ? { width: image.naturalWidth, height: image.naturalHeight } : null;
  const resized = image && mode === 'resize' ? resizedDimensions(image, resizeInput) : null;
  const canAttach = !!image && !busy && (
    mode === 'markup' ? marks.length > 0 :
      mode === 'resize' ? !!resized && (resized.width !== original?.width || resized.height !== original?.height) :
        mode === 'comment' && comment.trim().length > 0
  );

  useEffect(() => {
    mounted.current = true;
    const element = dialog.current;
    const previous = document.activeElement;
    element?.showModal();
    return () => {
      mounted.current = false;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
      element?.close();
      if (!attached.current && previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  useEffect(() => {
    setImageEditorOpen?.(true);
    return () => setImageEditorOpen?.(false);
  }, [setImageEditorOpen]);

  useEffect(() => {
    let current = true;
    setImage(null);
    setLoadError('');
    void (async () => {
      const loaded = await loadImage();
      const decoded = new Image();
      decoded.src = loaded.dataUrl;
      await decoded.decode();
      if (current) {
        setResizeInput({ axis: 'width', value: String(decoded.naturalWidth) });
        setImage(decoded);
      }
    })().catch(() => { if (current) setLoadError('This image is unavailable.'); });
    return () => { current = false; };
  }, [loadImage]);

  useEffect(() => {
    if (canvas.current && image) drawImage(canvas.current, image, marks);
  }, [image, marks]);

  const scheduleDraw = () => {
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      if (!canvas.current || !image) return;
      const next = drawing.current?.mark;
      drawImage(canvas.current, image, next ? [...marks, next] : marks);
    });
  };

  const pointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 || drawing.current || busy) return;
    const point = pointAt(event);
    const mark: Mark = kind === 'pen'
      ? { kind, color, points: [point] }
      : { kind, color, start: point, end: point };
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = { pointerId: event.pointerId, mark };
    scheduleDraw();
  };

  const pointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const current = drawing.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const point = pointAt(event);
    if (current.mark.kind === 'rectangle') current.mark.end = point;
    else {
      const previous = current.mark.points.at(-1);
      if (previous && (point.x !== previous.x || point.y !== previous.y)) current.mark.points.push(point);
    }
    scheduleDraw();
  };

  const pointerFinish = (event: PointerEvent<HTMLCanvasElement>, keep: boolean) => {
    const current = drawing.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (keep) pointerMove(event);
    drawing.current = null;
    // The pending frame contains the previous committed history. Paint the updated history
    // in the effect instead, so a newly committed stroke cannot blink out.
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    const { mark } = current;
    const placed = mark.kind === 'pen' || mark.start.x !== mark.end.x || mark.start.y !== mark.end.y;
    if (keep && placed) setMarks((previous) => [...previous, mark]);
    else scheduleDraw();
  };

  const attach = async () => {
    const dimensions = mode === 'resize' ? resized : original;
    if (!canAttach || !image || !dimensions || saving.current) return;
    const api = window.electronAPI.chatAttachments;
    if (!api) {
      setSaveError('Image attachments are unavailable.');
      return;
    }
    saving.current = true;
    setBusy(true);
    setSaveError('');
    try {
      const bytes = await pngBytes(image, dimensions, mode === 'markup' ? marks : []);
      if (!mounted.current) return;
      const stem = title.replace(/\.[a-z0-9]{2,5}$/i, '');
      const suffix = mode === 'markup' ? '-marked' : mode === 'resize' ? '-resized' : '';
      const attachment = await api.addImage({ name: `${stem}${suffix}.png`, bytes });
      if (!mounted.current) return;
      if (!onAttach(attachment, mode === 'comment' ? comment.trim() : undefined)) {
        setSaveError('Could not add the image to the chat draft.');
        return;
      }
      attached.current = true;
      onClose();
    } catch (error) {
      if (mounted.current) setSaveError(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')
        : 'Could not attach the image.');
    } finally {
      saving.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const dismiss = () => { if (!saving.current) onClose(); };

  return (
    <dialog ref={dialog} aria-labelledby={heading} onCancel={(event) => { event.preventDefault(); dismiss(); }}
      className="max-h-[calc(100dvh-2rem)] w-[min(54rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-line bg-surface-2 p-0 text-ink shadow-2xl backdrop:bg-black/70">
      <header className="flex items-center gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 id={heading} className="text-sm font-semibold">{headings[mode]}</h2>
          <p className="truncate text-xs text-ink-3" title={title}>{title}</p>
        </div>
        {original && <span className="shrink-0 font-mono text-[11px] text-ink-3">{original.width} × {original.height}</span>}
        <button type="button" aria-label="Close image dialog" className={button} onClick={dismiss} disabled={busy}>
          <X size={15} aria-hidden="true" />
        </button>
      </header>
      <div className="space-y-3 p-4">
        {mode === 'markup' && image && (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Markup tools">
            <button type="button" className={`${button} ${kind === 'pen' ? selectedButton : ''}`}
              aria-pressed={kind === 'pen'} onClick={() => setKind('pen')} disabled={busy}><Brush size={14} /> Pen</button>
            <button type="button" className={`${button} ${kind === 'rectangle' ? selectedButton : ''}`}
              aria-pressed={kind === 'rectangle'} onClick={() => setKind('rectangle')} disabled={busy}><Square size={14} /> Rectangle</button>
            <div className="flex items-center gap-1" role="group" aria-label="Ink color">
              {inkColors.map(({ label, color: ink }) => (
                <button key={ink} type="button" aria-label={label} aria-pressed={ink === color} title={label}
                  disabled={busy} onClick={() => setColor(ink)}
                  className={`grid size-7 place-items-center rounded-md border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 ${ink === color ? 'border-primary' : 'border-transparent hover:border-line'}`}>
                  <span className="size-3.5 rounded-full border border-black/20" style={{ backgroundColor: ink }} />
                </button>
              ))}
            </div>
            <button type="button" className={`${button} ml-auto`} onClick={() => setMarks((previous) => previous.slice(0, -1))}
              disabled={!marks.length || busy}><Undo2 size={14} /> Undo</button>
          </div>
        )}
        <div className="flex min-h-24 min-w-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-surface-0">
          {loadError ? <p role="alert" className="p-4 text-sm text-danger">{loadError}</p> :
            !image ? <p role="status" className="p-4 text-sm text-ink-3">Loading image…</p> :
              mode === 'markup' ? (
                <canvas ref={canvas} width={image.naturalWidth} height={image.naturalHeight}
                  aria-label="Image markup canvas" className="block h-auto max-h-[56dvh] w-auto max-w-full touch-none cursor-crosshair"
                  onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={(event) => pointerFinish(event, true)}
                  onPointerCancel={(event) => pointerFinish(event, false)} onLostPointerCapture={(event) => pointerFinish(event, false)} />
              ) : (
                <img src={image.src} alt={title} draggable={false}
                  className={`block h-auto w-auto max-w-full object-contain ${mode === 'view' ? 'max-h-[75dvh]' : 'max-h-[56dvh]'}`} />
              )}
        </div>
        {mode === 'resize' && image && (
          <div className="flex flex-wrap items-end gap-3">
            {(['width', 'height'] as const).map((axis) => (
              <label key={axis} className="grid gap-1 text-xs text-ink-2">
                {axis === 'width' ? 'Width (px)' : 'Height (px)'}
                <input type="number" min={1} max={MAX_CHAT_IMAGE_EDGE} step={1} inputMode="numeric" disabled={busy}
                  aria-invalid={resizeInput.axis === axis && !resized}
                  className={`${field} w-28`} value={resizeInput.axis === axis ? resizeInput.value : resized?.[axis] ?? ''}
                  onChange={(event) => setResizeInput({ axis, value: event.target.value })} />
              </label>
            ))}
            <p className="self-end pb-2 text-xs text-ink-3">Aspect ratio locked · {MAX_CHAT_IMAGE_EDGE}px maximum edge</p>
          </div>
        )}
        {mode === 'resize' && image && !resized && !!resizeInput.value && (
          <p className="text-xs text-danger" role="status">Enter a size that fits within a {MAX_CHAT_IMAGE_EDGE}px edge.</p>
        )}
        {mode === 'comment' && image && (
          <div className="grid gap-1">
            <label htmlFor={commentId} className="text-xs font-medium text-ink-2">Comment</label>
            <textarea id={commentId} rows={3} disabled={busy} value={comment} maxLength={4_000} className={field}
              placeholder="What should the agent notice?" onChange={(event) => setComment(event.target.value)} />
          </div>
        )}
        {saveError && <p role="alert" className="text-xs text-danger">{saveError}</p>}
      </div>
      {mode !== 'view' && (
        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3">
          <button type="button" className={button} onClick={dismiss} disabled={busy}>Cancel</button>
          <button type="button" onClick={() => void attach()} disabled={!canAttach}
            className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-on-primary transition hover:bg-primary-strong disabled:opacity-40">
            {busy ? 'Attaching…' : mode === 'comment' ? 'Add comment to draft' : 'Attach copy to draft'}
          </button>
        </footer>
      )}
    </dialog>
  );
}
