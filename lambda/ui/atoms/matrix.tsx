/**
 * A Matrix program, in a card.
 *
 * Components only -- registration is in `../atoms.tsx`. See LAM-0006.
 *
 * Scope: application now, desktop later. On Anomalous everything past the kernel is Matrix and
 * Ny, so this is the shape of the ordinary case rather than a novelty: a program arrives as
 * source, the system compiles and runs it, and the surface shows what came back. What makes it
 * worth building here is that it is the one gap LAM-0006 could not close -- hot swapping code the
 * bundler already knew about is the easy half, and code that did not exist a minute ago is the
 * half that matters when a model is writing it.
 *
 * The two failures are kept apart on screen because they are kept apart in the contract
 * (`lambda/sdk/reload.ts`): a program that will not compile needs writing again, and one that
 * compiled and then failed is plausible code that did the wrong thing. A reader choosing what to
 * do next -- person or model -- needs to know which happened, and the compiler's diagnostics are
 * good enough to act on directly, so they are shown as diagnostics rather than as a wall of text.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MatrixRun, MatrixToolchain } from '../../../src/api/matrix';

const EXAMPLE = `book lambda.demo

main returns number begin paragraph
    variable total as number is 0
    variable index as number is 1
    repeat while index is less than 11
        set total to total plus index
        set index to index plus 1
    end repeat
    give total
end paragraph
`;

function api(): typeof window.electronAPI.matrix | undefined {
  return window.electronAPI?.matrix;
}

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <span className="shrink-0 lam-dim" style={{ letterSpacing: '0.1em' }}>{label}</span>
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}

function Outcome({ run }: { run: MatrixRun }) {
  if (run.outcome === 'unavailable') {
    return <Line label="NO TOOLCHAIN">{run.because}</Line>;
  }
  if (run.outcome === 'invalid') {
    return (
      <div className="space-y-1">
        {run.diagnostics.length === 0 && <Line label="REFUSED">{run.raw.slice(0, 400)}</Line>}
        {run.diagnostics.map((one, index) => (
          <div key={`${one.code}-${index}`}>
            <Line label={one.code}>
              {one.message}
              {one.line !== undefined && <span className="lam-dim"> · line {one.line}</span>}
            </Line>
            {one.help && <div className="pl-2 text-[10px] lam-dim">{one.help}</div>}
          </div>
        ))}
      </div>
    );
  }
  if (run.outcome === 'threw') {
    return (
      <div className="space-y-1">
        <Line label="FAILED">{run.because}</Line>
        {run.errors && <pre className="whitespace-pre-wrap text-[10px] lam-dim">{run.errors.slice(0, 600)}</pre>}
      </div>
    );
  }
  return (
    <div className="space-y-1">
      {/*
        The exit status is the program's own `give` from main, so it is a result and not only a
        verdict. Worth showing plainly rather than translating into success or failure.
      */}
      <Line label="GAVE">{run.status}</Line>
      <Line label="TOOK">{run.milliseconds} ms</Line>
      {run.output && <pre className="whitespace-pre-wrap text-[10px]">{run.output.slice(0, 2000)}</pre>}
    </div>
  );
}

export function MatrixCard({ instance, props }: {
  instance: { id: string };
  props: Record<string, unknown>;
}) {
  const stored = typeof props.source === 'string' && props.source ? props.source : EXAMPLE;
  const [source, setSource] = useState(stored);
  const [run, setRun] = useState<MatrixRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [toolchain, setToolchain] = useState<MatrixToolchain | null>(null);
  const latest = useRef(0);

  useEffect(() => {
    void api()?.toolchain().then(setToolchain).catch(() => setToolchain({
      available: false, because: 'The main process did not answer.',
    }));
  }, []);

  const execute = useCallback(async (program: string) => {
    const bridge = api();
    if (!bridge) {
      setRun({ outcome: 'unavailable', because: 'This build has no Matrix bridge. Restart the app.' });
      return;
    }
    const ticket = latest.current + 1;
    latest.current = ticket;
    setBusy(true);
    try {
      const result = await bridge.run(program);
      // A slower earlier run must not overwrite a newer answer: while somebody is editing, runs
      // overlap, and the one that finishes last is not the one that was asked for last.
      if (latest.current === ticket) setRun(result);
    } finally {
      if (latest.current === ticket) setBusy(false);
    }
  }, []);

  useEffect(() => { void execute(source); }, [execute, source, instance.id]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-1 p-1 text-[11px]">
      <div className="flex shrink-0 items-center gap-2 text-[10px] lam-dim" style={{ letterSpacing: '0.12em' }}>
        <span>MATRIX</span>
        {toolchain && <span className="truncate">{toolchain.available ? toolchain.version : 'not installed'}</span>}
        <button
          type="button"
          className="ml-auto hover:text-[rgb(var(--lam-accent))]"
          onClick={() => { void execute(source); }}
          disabled={busy}
        >
          {busy ? 'running' : 'run'}
        </button>
      </div>
      <textarea
        value={source}
        onChange={(event) => setSource(event.target.value)}
        spellCheck={false}
        className="min-h-0 flex-1 resize-none bg-transparent font-mono text-[11px] outline-none"
        style={{ border: '1px solid rgb(var(--lam-line))', padding: 4 }}
        aria-label="Matrix program"
      />
      <div className="max-h-[40%] shrink-0 overflow-auto font-mono text-[10px]">
        {run ? <Outcome run={run} /> : <span className="lam-dim">…</span>}
      </div>
    </div>
  );
}
