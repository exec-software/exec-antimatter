import { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import { Braces, Layers, TerminalSquare } from 'lucide-react';
import '@xterm/xterm/css/xterm.css';
import { FONT_STACK } from '../plugins/terminal/session';
import { followTerminalAppearance, terminalThemeFor } from '../plugins/terminal/theme';
import { getAppearance } from '../appearance';
import { actions, useEnvironment } from './store';

/**
 * The bottom pane: what the program printed, and what the debugger can see.
 *
 * The output half is a real terminal rather than a scrolling <pre>, because the processes it
 * shows are run under a pty and print terminal bytes — colour, carriage returns, progress bars.
 * Rendering those as text produces a mess of escape codes, and stripping them throws away most
 * of what a test runner is trying to tell you.
 */

type Tab = 'output' | 'variables' | 'stack';

function Output() {
  const state = useEnvironment();
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);

  useEffect(() => {
    if (!host.current || term.current) return;

    const terminal = new Terminal({
      fontFamily: FONT_STACK,
      fontSize: 12,
      theme: terminalThemeFor(getAppearance()),
      cursorBlink: false,
      // Nothing types into this except a program asking for input; a block cursor implies more.
      cursorStyle: 'underline',
      scrollback: 10_000,
      convertEol: true,
    });
    const addon = new FitAddon();
    terminal.loadAddon(addon);
    terminal.open(host.current);
    addon.fit();

    term.current = terminal;
    fit.current = addon;
    const stopAppearance = followTerminalAppearance(terminal);

    // A program that prompts should be answerable without switching to the terminal panel.
    const typed = terminal.onData((data) => void window.electronAPI.environment.input(data));
    const stop = window.electronAPI.onEnvironmentOutput(({ data }) => terminal.write(data));
    const exited = window.electronAPI.onEnvironmentExit(({ code, signal }) => {
      const how = signal ? `signal ${signal}` : `exit ${code}`;
      terminal.write(`\r\n\x1b[2m— ${how} —\x1b[0m\r\n`);
    });

    const observer = new ResizeObserver(() => {
      try {
        addon.fit();
        void window.electronAPI.environment.resize(terminal.cols, terminal.rows);
      } catch {
        // Fitting a pane with no size yet throws; the next resize will land.
      }
    });
    observer.observe(host.current);

    return () => {
      observer.disconnect();
      typed.dispose();
      stop();
      exited();
      stopAppearance();
      terminal.dispose();
      term.current = null;
    };
  }, []);

  // A new run starts on a clean screen; the scrollback of the last one is not context for this one.
  useEffect(() => {
    if (state.outputEpoch > 0) term.current?.clear();
  }, [state.outputEpoch]);

  return <div ref={host} className="h-full min-h-0 w-full" />;
}

function Variables() {
  const state = useEnvironment();
  const [expression, setExpression] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const paused = state.debug.phase === 'paused';
  const selectedFrame = state.debug.frames.find((frame) => frame.id === state.debug.selectedFrameId) ?? state.debug.frames[0];
  const nyFrame = /\.ny$/i.test(selectedFrame?.file ?? '');

  useEffect(() => { setAnswer(null); }, [state.debug.selectedFrameId, paused]);

  const evaluate = async () => {
    if (!expression.trim()) return;
    try {
      setAnswer(await window.electronAPI.environment.evaluate(expression, selectedFrame?.id));
    } catch (error) {
      setAnswer((error as Error).message);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-auto">
        {state.debug.variables.length === 0 ? (
          <p className="px-3 py-3 text-[11px] text-ink-3">
            {paused ? 'This frame has no locals.' : 'Nothing is paused. Set a breakpoint and press Debug.'}
          </p>
        ) : (
          <table className="w-full font-mono text-[11px]">
            <tbody>
              {state.debug.variables.map((variable) => (
                <tr key={variable.name} className="border-b border-line-soft">
                  <td className="w-1/3 truncate px-2 py-1 text-accent" title={variable.name}>
                    {variable.name}
                  </td>
                  <td className="truncate px-2 py-1 text-ink" title={variable.value}>
                    {variable.value}
                  </td>
                  <td className="w-16 truncate px-2 py-1 text-ink-3">{variable.type}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="shrink-0 border-t border-line p-1.5">
        <div className="flex items-center gap-1.5">
          <span className="shrink-0 font-mono text-[11px] text-primary">›</span>
          <input
            value={expression}
            onChange={(event) => setExpression(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void evaluate();
            }}
            disabled={!paused}
            placeholder={paused ? nyFrame ? 'inspect a name or member in this frame' : 'evaluate in this frame' : 'paused only'}
            title={nyFrame ? 'Ny supports read-only name and member inspection' : 'Evaluate in the selected stack frame'}
            spellCheck={false}
            className="min-w-0 flex-1 rounded border border-line bg-surface-3 px-2 py-0.5 font-mono text-[11px] text-ink placeholder:text-ink-3 focus:border-primary/60 focus:outline-none disabled:opacity-50"
          />
        </div>
        {answer !== null && (
          <p className="mt-1 truncate px-3 font-mono text-[11px] text-ink-2" title={answer}>
            {answer}
          </p>
        )}
      </div>
    </div>
  );
}

function CallStack() {
  const state = useEnvironment();

  if (state.debug.frames.length === 0) {
    return <p className="px-3 py-3 text-[11px] text-ink-3">No stack — nothing is paused.</p>;
  }

  return (
    <div className="h-full overflow-auto">
      {state.debug.frames.map((frame, index) => (
        <button
          key={frame.id}
          type="button"
          onClick={() => void actions.selectDebugFrame(frame.id)}
          className={`flex w-full min-w-0 items-baseline gap-2 border-b border-line-soft px-2 py-1 text-left font-mono text-[11px] transition hover:bg-surface-3/60 ${
            (state.debug.selectedFrameId ?? state.debug.frames[0]?.id) === frame.id ? 'bg-surface-3 text-ink' : 'text-ink-2'
          }`}
          title={frame.file ? `${frame.file}:${frame.line}` : 'This library frame has no source map'}
        >
          <span className="w-4 shrink-0 text-ink-3">{index}</span>
          <span className="min-w-0 flex-1 truncate">{frame.name}</span>
          <span className="shrink-0 truncate text-ink-3">
            {frame.file ? `${frame.file.split('/').pop()}:${frame.line}` : 'source unavailable'}
          </span>
        </button>
      ))}
    </div>
  );
}

export function ConsolePane() {
  const state = useEnvironment();
  const [tab, setTab] = useState<Tab>('output');

  // Stopping somewhere is the moment the variables matter; don't make it a click away.
  useEffect(() => {
    if (state.debug.phase === 'paused') setTab('variables');
    if (state.debug.phase === 'stopped') setTab('output');
  }, [state.debug.phase]);

  const tabs: { id: Tab; label: string; icon: typeof TerminalSquare; badge?: number }[] = [
    { id: 'output', label: 'Output', icon: TerminalSquare },
    { id: 'variables', label: 'Variables', icon: Braces, badge: state.debug.variables.length },
    { id: 'stack', label: 'Call stack', icon: Layers, badge: state.debug.frames.length },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-surface-0">
      <div className="flex shrink-0 items-center gap-0.5 border-b border-line bg-surface-2 px-1.5">
        {tabs.map(({ id, label, icon: Icon, badge }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex items-center gap-1 border-b-2 px-2 py-1 text-[11px] transition ${
              tab === id ? 'border-primary text-ink' : 'border-transparent text-ink-3 hover:text-ink-2'
            }`}
          >
            <Icon size={11} />
            {label}
            {!!badge && <span className="text-[9px] text-ink-3">{badge}</span>}
          </button>
        ))}

        {state.debug.error && (
          <span className="ml-2 truncate text-[10px] text-danger" title={state.debug.error}>
            {state.debug.error}
          </span>
        )}
      </div>

      {/* Every tab stays mounted: rebuilding the terminal would throw away the scrollback. */}
      <div className="relative min-h-0 flex-1">
        <div className={`absolute inset-0 p-1 ${tab === 'output' ? '' : 'invisible'}`}>
          <Output />
        </div>
        {tab === 'variables' && (
          <div className="absolute inset-0">
            <Variables />
          </div>
        )}
        {tab === 'stack' && (
          <div className="absolute inset-0">
            <CallStack />
          </div>
        )}
      </div>
    </div>
  );
}
