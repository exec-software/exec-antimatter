import { useEffect, useState } from 'react';
import {
  Bug,
  MessageSquareCode,
  CircleStop,
  CornerDownRight,
  CornerUpLeft,
  Octagon,
  Play,
  Pause,
  RedoDot,
  Save,
  SkipForward,
} from 'lucide-react';
import { actions, active, isDirty, useEnvironment } from './store';
import { languageName } from './highlight';
import { cursor } from './editorBridge';
import { openCodeReviewSelection } from '../plugins/codeReview/selection';

/**
 * The run and debug toolbar.
 *
 * The command is a text field rather than a hidden configuration, because the guess behind it is
 * a guess: extension to interpreter, with a look at whether the project has a venv or a tsx. When
 * it guesses wrong the fix is visible and one edit away, instead of a settings page nobody finds.
 */

const button =
  'flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] text-ink-2 transition hover:border-primary/60 hover:text-ink disabled:cursor-not-allowed disabled:opacity-35';
const primaryButton =
  'flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-[11px] font-semibold text-on-primary transition hover:bg-primary-strong disabled:opacity-40';

export function Toolbar() {
  const state = useEnvironment();
  const file = active();
  const [canDebug, setCanDebug] = useState(false);

  useEffect(() => {
    let current = true;
    if (!file) {
      setCanDebug(false);
      return;
    }
    window.electronAPI.environment.debuggable(file.path).then(value => { if (current) setCanDebug(value); }).catch(() => { if (current) setCanDebug(false); });
    return () => { current = false; };
  }, [state.root, file?.path]);

  const running = state.nyBuilding || (!!state.run && !state.run.exit);
  const debugging = state.debug.phase !== 'stopped';
  const paused = state.debug.phase === 'paused';
  const dirty = file ? isDirty(file) : false;
  const nyFile = !!file && /\.(ny|nil)$/i.test(file.path);
  const nilFile = !!file && /\.nil$/i.test(file.path);
  const nyCommand = nyFile ? `ny run ${JSON.stringify(file.path)}` : '';
  const nyRunner = nyFile && state.command === nyCommand;

  const status = (() => {
    if (paused) {
      const top = state.debug.frames[0];
      return top ? `paused — ${top.file}:${top.line} in ${top.name}` : 'paused';
    }
    if (debugging) return state.debug.phase === 'starting' ? 'attaching…' : 'debugging';
    if (state.nyBuilding) return 'Compiling Ny…';
    if (running) return `running · pid ${state.run?.pid ?? '—'}`;
    if (state.run?.exit) {
      const { code, signal } = state.run.exit;
      return signal ? `stopped (signal ${signal})` : code === 0 ? 'exited 0' : `exited ${code}`;
    }
    return file ? languageName(file.path) : 'nothing open';
  })();

  const statusTone = paused
    ? 'text-primary'
    : state.run?.exit && state.run.exit.code !== 0
      ? 'text-danger'
      : running || debugging
        ? 'text-accent'
        : 'text-ink-3';

  return (
    <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-1.5 border-b border-line bg-surface-2 px-2 py-1.5">
      {running || debugging ? (
        <button
          type="button"
          onClick={() => void (debugging ? actions.debugStop() : actions.stop())}
          className={`${primaryButton.replace('text-on-primary', 'text-on-danger')} bg-danger hover:bg-danger`}
          title="Stop"
        >
          <CircleStop size={12} />
          Stop
        </button>
      ) : (
        <button type="button" onClick={() => void actions.run()} className={primaryButton} title="Run (saves first)">
          <Play size={12} />
          Run
        </button>
      )}

      <button
        type="button"
        onClick={() => void actions.debug()}
        disabled={!file || !canDebug || debugging || running || state.busy}
        title={
          !file
            ? 'Open a file first'
            : canDebug
              ? 'Run under the debugger, stopping at breakpoints'
              : 'Debugging supports Ny source, source-mapped NIL and JavaScript'
        }
        className={button}
      >
        <Bug size={12} />
        Debug
      </button>

      <span className="mx-0.5 h-4 w-px shrink-0 bg-line" />

      <button type="button" className={button} disabled={!file || dirty || file.binary}
        title={dirty ? 'Save this file before reviewing its code' : 'Review selected lines, or the whole saved file'}
        onClick={() => {
          if (!file || dirty) return;
          const selection = cursor();
          openCodeReviewSelection({ workspace: state.root, path: file.path, ...(selection?.selection ? {
            startLine: selection.from, endLine: Math.max(selection.from, selection.to - (selection.selection.endsWith('\n') ? 1 : 0)),
          } : {}) });
        }}><MessageSquareCode size={12} />Review code</button>

      {/* Stepping. Present but plainly dead until something is actually stopped. */}
      <button type="button" onClick={() => void actions.debugPause()} disabled={state.debug.phase !== 'running'} title="Pause execution" className={button}>
        <Pause size={12} />
      </button>
      <button type="button" onClick={() => void actions.step('resume')} disabled={!paused} title="Continue" className={button}>
        <RedoDot size={12} />
      </button>
      <button type="button" onClick={() => void actions.step('stepOver')} disabled={!paused} title="Step over" className={button}>
        <SkipForward size={12} />
      </button>
      <button type="button" onClick={() => void actions.step('stepInto')} disabled={!paused} title="Step into" className={button}>
        <CornerDownRight size={12} />
      </button>
      <button type="button" onClick={() => void actions.step('stepOut')} disabled={!paused} title="Step out" className={button}>
        <CornerUpLeft size={12} />
      </button>

      <span className="mx-0.5 h-4 w-px shrink-0 bg-line" />

      {nyRunner ? <div className="flex min-w-[140px] flex-1 items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[11px] text-ink-2" title={nilFile ? 'Run this compiled artifact with the selected Ny SDK' : 'Compile fresh NIL with the selected Ny SDK, then run it'}>{nilFile ? 'Ny: run compiled NIL' : 'Ny: compile and run current file'}</span>
        <button type="button" className={button} onClick={() => actions.setCommand('')} disabled={running || debugging}>Custom command</button>
      </div> : <>
      <input
        value={state.command}
        onChange={(event) => actions.setCommand(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !running) void actions.run();
        }}
        placeholder="command to run"
        spellCheck={false}
        title="What Run executes, in the environment directory"
        className="min-w-[140px] flex-1 rounded-md border border-line bg-surface-3 px-2 py-1 font-mono text-[11px] text-ink placeholder:text-ink-3 focus:border-primary/60 focus:outline-none"
      />
      {nyFile && <button type="button" className={button} onClick={() => actions.setCommand(nyCommand)} disabled={running || debugging}>Use Ny runner</button>}
      </>}

      <button
        type="button"
        onClick={() => void actions.save()}
        disabled={!file || !dirty}
        title="Save (⌘S)"
        className={button}
      >
        <Save size={12} />
        {dirty ? 'Save' : 'Saved'}
      </button>

      {state.breakpoints.length > 0 && (
        <button
          type="button"
          onClick={() => actions.clearBreakpoints()}
          title="Clear every breakpoint"
          className={button}
        >
          <Octagon size={11} className="text-danger" />
          {state.breakpoints.length}
        </button>
      )}

      <span className={`ml-auto shrink-0 truncate font-mono text-[10px] ${statusTone}`} title={status}>
        {status}
      </span>
    </div>
  );
}
