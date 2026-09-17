import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ExternalLink, RotateCw, X } from 'lucide-react';
import type { ConversationPreview } from '../../lib/conversation';
import type { PreviewImage, PreviewPageState } from '../../types';

interface Props {
  preview: ConversationPreview;
  onClose(): void;
}

/**
 * One preview, full size over the transcript.
 *
 * Images and pages are drawn by two different things and only one of them is React. An image is
 * fetched by path and drawn here; a page is a `WebContentsView` the main process owns, because a
 * renderer cannot host a browser engine, and all this does for one is measure the hole it should
 * be laid over and say where that is. That is why the page branch renders an empty box: the
 * pixels in it belong to another process.
 */
export function PreviewPane({ preview, onClose }: Props) {
  return preview.kind === 'page' ? (
    <PagePreview url={preview.target} title={preview.title} onClose={onClose} />
  ) : (
    <ImagePreview path={preview.target} title={preview.title} onClose={onClose} />
  );
}

function Frame({
  title,
  subtitle,
  controls,
  children,
  onClose,
}: {
  title: string;
  subtitle: string;
  controls?: React.ReactNode;
  children: React.ReactNode;
  onClose(): void;
}) {
  return (
    <section
      aria-label={`Preview: ${title}`}
      className="pointer-events-auto flex h-full w-full min-w-0 flex-col overflow-hidden rounded-2xl border border-line bg-surface-2/95 shadow-xl shadow-black/40 backdrop-blur"
    >
      <header className="flex min-w-0 shrink-0 items-center gap-2 border-b border-line-soft px-3 py-2">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-ink">{title}</span>
          <span className="block truncate text-[11px] text-ink-3">{subtitle}</span>
        </span>
        {controls}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close preview"
          title="Close preview"
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-ink-3 transition hover:bg-surface-3 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
        >
          <X size={15} />
        </button>
      </header>
      {children}
    </section>
  );
}

const IconButton = ({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick(): void;
  disabled?: boolean;
  children: React.ReactNode;
}) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    aria-label={label}
    title={label}
    className="flex size-7 shrink-0 items-center justify-center rounded-md text-ink-3 transition hover:bg-surface-3 hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
  >
    {children}
  </button>
);

const kilobytes = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`);

function ImagePreview({ path, title, onClose }: { path: string; title: string; onClose(): void }) {
  const [image, setImage] = useState<PreviewImage | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setImage(null);
    setError('');
    window.electronAPI.preview
      .image(path)
      .then((loaded) => {
        if (!cancelled) setImage(loaded);
      })
      .catch((failure: Error) => {
        if (!cancelled) setError(failure.message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, ''));
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  const subtitle = image ? `${path} · ${image.width}×${image.height} · ${kilobytes(image.bytes)}` : path;

  return (
    <Frame
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      controls={
        <IconButton label="Open in the desktop application" onClick={() => void window.electronAPI.outputs.open(path)}>
          <ExternalLink size={14} />
        </IconButton>
      }
    >
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-surface-0 p-3">
        {error ? (
          <p className="max-w-md text-center text-[13px] leading-6 text-danger">{error}</p>
        ) : image ? (
          <img
            src={image.dataUrl}
            alt={title}
            className="max-h-full max-w-full object-contain"
            style={{ imageRendering: 'auto' }}
          />
        ) : (
          <p className="text-[13px] text-ink-3">Loading…</p>
        )}
      </div>
    </Frame>
  );
}

function PagePreview({ url, title, onClose }: { url: string; title: string; onClose(): void }) {
  const hole = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<PreviewPageState | null>(null);
  const [error, setError] = useState('');

  useEffect(() => window.electronAPI.onPreviewPage(setState), []);

  useEffect(() => {
    setError('');
    window.electronAPI.preview.openPage(url).catch((failure: Error) => setError(failure.message));
  }, [url]);

  /**
   * Where the page should be drawn, in window coordinates.
   *
   * Sent on every layout change and on unmount, because the view is a sibling of the whole
   * window rather than a child of this element: nothing moves it when the pane moves, and a
   * page left at the last rectangle it was told about would hang over the transcript after the
   * pane had closed. `null` is what puts it away.
   */
  useLayoutEffect(() => {
    const element = hole.current;
    if (!element) return;

    const report = () => {
      const box = element.getBoundingClientRect();
      window.electronAPI.preview.bounds(
        box.width < 1 || box.height < 1 ? null : { x: box.x, y: box.y, width: box.width, height: box.height }
      );
    };

    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    window.addEventListener('resize', report);
    // The pane can move without changing size — the panel opening beside it does exactly that —
    // and nothing fires for that, so the position is re-read each frame the layout might settle.
    const settle = window.setInterval(report, 250);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', report);
      window.clearInterval(settle);
      window.electronAPI.preview.bounds(null);
    };
  }, []);

  // Closing the pane for good tears the page down; hiding it only takes it off screen, so a
  // preview reopened from the section comes back where it was rather than reloading.
  useEffect(() => () => void window.electronAPI.preview.closePage(), []);

  const failure = error || state?.error || '';

  return (
    <Frame
      title={state?.title || title}
      subtitle={state?.url || url}
      onClose={onClose}
      controls={
        <>
          <IconButton label="Back" onClick={() => void window.electronAPI.preview.back()} disabled={!state?.canGoBack}>
            <ArrowLeft size={14} />
          </IconButton>
          <IconButton label="Reload" onClick={() => void window.electronAPI.preview.reload()}>
            <RotateCw size={14} className={state?.loading ? 'animate-spin' : undefined} />
          </IconButton>
          {/*
            An anchor rather than a button: the window's open handler is what sends a link to the
            real browser, and it only sees links. There is no openExternal on the preload API and
            adding one would be a second, wider way to do what this already does safely.
          */}
          <a
            href={state?.url || url}
            target="_blank"
            rel="noreferrer noopener"
            aria-label="Open in the browser"
            title="Open in the browser"
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-ink-3 transition hover:bg-surface-3 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
          >
            <ExternalLink size={14} />
          </a>
        </>
      }
    >
      <div className="relative min-h-0 flex-1 bg-surface-0">
        <div ref={hole} className="absolute inset-0" />
        {failure && (
          <div className="absolute inset-0 flex items-center justify-center p-6">
            <p className="max-w-md text-center text-[13px] leading-6 text-danger">{failure}</p>
          </div>
        )}
      </div>
    </Frame>
  );
}
