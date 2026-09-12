import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { RefreshCw, TriangleAlert } from 'lucide-react';
import '@xterm/xterm/css/xterm.css';
import { useShell } from '../shell';
import { current, reset, start, subscribe } from './session';

/**
 * A shell, under the conversation.
 *
 * It opens in whatever directory the chat's tools are pointed at, because the whole reason to
 * put a terminal in here rather than alongside is that it is already in the right place. Beyond
 * that it stays out of the way: no tabs, no toolbar, one session, and the panel's own header for
 * chrome. Hiding it detaches — the shell keeps running and the screen is exactly as it was.
 */

export function TerminalPanel({ visible }: { visible: boolean }) {
  const { workspace } = useShell();
  const [cwd, setCwd] = useState('');
  const mount = useRef<HTMLDivElement>(null);
  const session = useSyncExternalStore(subscribe, current);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);

  const open = useCallback(async () => {
    setStarting(true);
    setError('');
    try {
      await start(workspace);
    } catch (failure) {
      setError((failure as Error).message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, ''));
    } finally {
      setStarting(false);
    }
  }, [workspace]);

  useEffect(() => {
    if (!current()) void open();
  }, [open]);

  // Adopt the session's element. It is created once and moved between panels, so the screen and
  // scrollback survive hiding the window, floating it, or docking it somewhere else.
  useEffect(() => {
    const container = mount.current;
    if (!container || !session) return;

    container.appendChild(session.host);
    const resize = () => {
      try {
        session.fit.fit();
      } catch {
        // Fitting a terminal with no layout yet throws; the observer fires again once it has one.
      }
    };

    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();
    session.term.focus();

    return () => {
      observer.disconnect();
      if (session.host.parentElement === container) container.removeChild(session.host);
    };
  }, [session]);

  // The shell wanders as soon as anyone types cd, so the header follows it — but only while
  // somebody can see the header. The drop console keeps this panel mounted while retracted.
  useEffect(() => {
    if (!visible || !session) return;

    let alive = true;
    const read = async () => {
      const entry = (await window.electronAPI.terminal.list()).find((candidate) => candidate.id === session.id);
      if (alive && entry) setCwd(entry.cwd);
    };
    void read();
    const timer = window.setInterval(read, 2000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [visible, session]);

  const exited = session?.exited ?? null;
  const where = cwd || session?.cwd || '';

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-surface-0">
      <div className="flex shrink-0 items-center gap-2 border-b border-line-soft px-2.5 py-1">
        <span className="truncate font-mono text-[10px] text-ink-3" title={where}>
          {session ? `${session.shell} · ${where}` : 'starting…'}
        </span>
        {exited && <span className="shrink-0 text-[10px] text-danger">exited {exited.code}</span>}
        <button
          type="button"
          onClick={() => void reset().then(open)}
          disabled={starting}
          title="Restart the shell"
          className="ml-auto shrink-0 rounded p-1 text-ink-3 transition hover:bg-surface-3 hover:text-ink disabled:opacity-40"
        >
          <RefreshCw size={11} />
        </button>
      </div>

      {error ? (
        <div className="flex flex-1 items-center justify-center p-4">
          <p className="flex max-w-md items-start gap-1.5 text-[11px] text-danger">
            <TriangleAlert size={12} className="mt-0.5 shrink-0" />
            {error}
          </p>
        </div>
      ) : (
        <div ref={mount} className="min-h-0 flex-1 overflow-hidden px-1.5 py-1" onClick={() => session?.term.focus()} />
      )}
    </div>
  );
}
