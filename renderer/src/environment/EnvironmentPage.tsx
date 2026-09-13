import { useState } from 'react';
import { ArrowLeft, FileCode2, X } from 'lucide-react';
import { beginDrag } from '../plugins/drag';
import { CodeEditor } from './CodeEditor';
import { ConsolePane } from './ConsolePane';
import { Toolbar } from './Toolbar';
import { actions, isDirty, useEnvironment } from './store';

/**
 * The coding environment: tabs, the editor, and the console under it.
 *
 * The sidebar is the file tree and the assistant floats over the whole thing; both are mounted by
 * the shell rather than here, because they are not inside this pane — that is the point of them.
 */

const MIN_CONSOLE = 80;
const MIN_EDITOR = 120;

interface Props {
  onLeave(): void;
}

export function EnvironmentPage({ onLeave }: Props) {
  const state = useEnvironment();
  const [consoleHeight, setConsoleHeight] = useState(200);

  const file = state.files.find((entry) => entry.path === state.activePath) ?? null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-w-0 shrink-0 items-center border-b border-line bg-surface-2">
        <button
          type="button"
          onClick={onLeave}
          title="Back to the agent view"
          className="flex shrink-0 items-center gap-1 border-r border-line px-2.5 py-1.5 text-[11px] text-ink-2 transition hover:bg-surface-3 hover:text-ink"
        >
          <ArrowLeft size={12} />
          Chat
        </button>

        <div className="flex min-w-0 flex-1 overflow-x-auto">
          {state.files.length === 0 ? (
            <span className="px-3 py-1.5 text-[11px] text-ink-3">No file open</span>
          ) : (
            state.files.map((entry) => {
              const isActive = entry.path === state.activePath;
              const dirty = isDirty(entry);
              return (
                <div
                  key={entry.path}
                  className={`group flex min-w-0 shrink-0 items-center gap-1 border-r border-line px-2 py-1.5 text-[11px] transition ${
                    isActive ? 'bg-surface text-ink' : 'text-ink-3 hover:bg-surface-3/60 hover:text-ink-2'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => actions.select(entry.path)}
                    className="flex min-w-0 items-center gap-1"
                    title={entry.path}
                  >
                    <FileCode2 size={11} className={isActive ? 'text-primary' : ''} />
                    <span className="max-w-[160px] truncate">{entry.path.split('/').pop()}</span>
                  </button>
                  <button
                    type="button"
                    title={dirty ? 'Unsaved changes — close anyway' : 'Close'}
                    onClick={() => actions.close(entry.path)}
                    className="rounded p-0.5 text-ink-3 transition hover:text-ink"
                  >
                    {dirty ? (
                      <span className="block size-1.5 rounded-full bg-primary group-hover:hidden" />
                    ) : null}
                    <X size={10} className={dirty ? 'hidden group-hover:block' : ''} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>

      <Toolbar />

      {state.error && (
        <button
          type="button"
          onClick={() => actions.clearError()}
          className="shrink-0 border-b border-danger/40 bg-danger/10 px-3 py-1 text-left text-[11px] text-danger"
        >
          {state.error}
        </button>
      )}

      <div className="min-h-0 flex-1 overflow-hidden bg-surface">
        {file ? (
          <CodeEditor key={file.path} file={file} />
        ) : (
          <div className="flex h-full items-center justify-center px-6 text-center">
            <div className="max-w-sm">
              <p className="wordmark text-lg text-ink">Environment</p>
              <p className="mt-2 text-xs leading-relaxed text-ink-3">
                Pick a file from the tree to start. Run it from the toolbar, click the gutter to set a
                breakpoint, and ask the core — the floating one — about whatever is on screen.
              </p>
            </div>
          </div>
        )}
      </div>

      <div
        onPointerDown={(event) =>
          beginDrag(event, ({ dy }) => {
            const next = consoleHeight - dy;
            const ceiling = window.innerHeight - MIN_EDITOR;
            setConsoleHeight(Math.min(Math.max(MIN_CONSOLE, next), ceiling));
          })
        }
        className="h-1 shrink-0 cursor-row-resize bg-line transition-colors hover:bg-primary/60"
        title="Drag to resize"
      />

      <div className="flex shrink-0 flex-col overflow-hidden" style={{ height: consoleHeight }}>
        <ConsolePane />
      </div>
    </div>
  );
}
