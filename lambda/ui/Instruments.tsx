/**
 * The instruments.
 *
 * Components only -- see LAM-0006.
 *
 * A formal place to look at what the surface is doing, inlaid into the desktop like everything
 * else rather than opening a window -- there is no concept of a window here, and a debugger that
 * needed one would be announcing that it is not really part of the system.
 *
 * ## Read by two kinds of user, on purpose
 *
 * Every panel here shows exactly what `window.lambda` returns: the journal, the permission
 * ledger, the reload history, the registry. Not a viewer over a log file, and not a debug
 * interface only a person can reach. One record, two readers (LAM-0003, LAM-0007). An agent and
 * the person sitting next to it can be looking at the same five lines and mean the same thing by
 * them, which is the only way a conversation about a fault goes anywhere.
 *
 * ## Why it looks like this
 *
 * Dense, monospaced, one line per fact, colour used only for level. Somebody is reading this
 * while something is wrong, and every decoration is a thing between them and the answer.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { Entry, Level, Source } from '../core/journal';
import { entries, forgetJournal, journalRevision, subscribeJournal, tally } from './journal';
import { reloadHealth, reloads, subscribeReloads } from './reloads';
import { atomGeneration, canRevertAtom, catalogue, revertAtom, subscribeCatalogue, registryRevision } from './registry';
import { useLatticeStore } from './lattice-state';
import { onTheWires } from './flow';
import { inspect } from '../core/control';
import { CloseIcon } from './icons';
import type { Harness } from './harness';

const SOURCES: readonly Source[] = ['lattice', 'permission', 'reload', 'attention', 'impulse', 'atom', 'host', 'agent'];
const LEVELS: readonly Level[] = ['debug', 'info', 'warn', 'error'];

const LEVEL_INK: Record<Level, string> = {
  debug: 'rgb(var(--lam-ink) / 0.4)',
  info: 'rgb(var(--lam-ink) / 0.75)',
  warn: 'rgb(196 142 36)',
  error: 'rgb(198 54 44)',
};

const clock = (at: number): string => {
  const date = new Date(at);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
};

function Row({ entry, onSubject }: { entry: Entry; onSubject(subject: string): void }) {
  const [open, setOpen] = useState(false);
  const hasFields = entry.fields && Object.keys(entry.fields).length > 0;
  return (
    <li className="border-b border-[rgb(var(--lam-line)/0.12)]">
      <button
        type="button"
        onClick={() => hasFields && setOpen(!open)}
        className="flex w-full items-baseline gap-2 px-2 py-[3px] text-left hover:bg-[rgb(var(--lam-ink)/0.04)]"
      >
        <span className="shrink-0 tabular-nums lam-dim">{clock(entry.at)}</span>
        <span className="w-[72px] shrink-0 truncate uppercase tracking-wide lam-dim">{entry.source}</span>
        <span className="min-w-0 flex-1 truncate" style={{ color: LEVEL_INK[entry.level] }}>{entry.message}</span>
        {entry.subject && (
          <span
            role="button"
            tabIndex={0}
            title="Show only this"
            onClick={(event) => { event.stopPropagation(); onSubject(entry.subject!); }}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.stopPropagation(); onSubject(entry.subject!); } }}
            className="shrink-0 truncate lam-dim hover:text-[rgb(var(--lam-accent))]"
          >
            {entry.subject}
          </span>
        )}
        {hasFields && <span className="shrink-0 lam-dim">{open ? '−' : '+'}</span>}
      </button>
      {open && hasFields && (
        <pre className="overflow-x-auto px-2 pb-1.5 pl-[86px] text-[10px] lam-dim">
          {JSON.stringify(entry.fields, null, 2)}
        </pre>
      )}
    </li>
  );
}

function JournalPanel() {
  useSyncExternalStore(subscribeJournal, journalRevision, () => 0);
  const [sources, setSources] = useState<Source[]>([]);
  const [floor, setFloor] = useState<Level>('debug');
  const [text, setText] = useState('');
  const [subject, setSubject] = useState<string | null>(null);

  const levels = LEVELS.slice(LEVELS.indexOf(floor));
  const shown = entries({
    sources: sources.length ? sources : undefined,
    levels,
    text: text || undefined,
    subject: subject ?? undefined,
  });
  const counts = tally();

  const toggle = (source: Source) =>
    setSources((current) => (current.includes(source)
      ? current.filter((s) => s !== source)
      : [...current, source]));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-1 px-2 py-1.5 text-[10px]"
        style={{ borderBottom: '1px solid rgb(var(--lam-line) / 0.2)' }}>
        {SOURCES.map((source) => (
          <button
            key={source}
            type="button"
            onClick={() => toggle(source)}
            aria-pressed={sources.includes(source)}
            className="px-1.5 py-0.5 uppercase tracking-wide transition-colors"
            style={sources.includes(source)
              ? { color: 'rgb(var(--lam-accent))', boxShadow: 'inset 0 0 0 1px rgb(var(--lam-accent) / 0.45)' }
              : { color: 'rgb(var(--lam-ink) / 0.4)' }}
          >
            {source}
          </button>
        ))}
        <span className="mx-1 lam-dim">|</span>
        <select
          value={floor}
          onChange={(event) => setFloor(event.target.value as Level)}
          className="bg-transparent text-[10px] uppercase tracking-wide lam-dim outline-none"
          title="Lowest level shown"
        >
          {LEVELS.map((level) => <option key={level} value={level}>{level}+</option>)}
        </select>
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="filter"
          className="ml-1 w-28 bg-transparent px-1 py-0.5 text-[10px] outline-none placeholder:lam-dim"
          style={{ boxShadow: 'inset 0 0 0 1px rgb(var(--lam-line) / 0.25)' }}
        />
        {subject && (
          <button type="button" onClick={() => setSubject(null)}
            className="px-1.5 py-0.5 text-[10px]"
            style={{ color: 'rgb(var(--lam-accent))', boxShadow: 'inset 0 0 0 1px rgb(var(--lam-accent) / 0.45)' }}>
            about {subject} ✕
          </button>
        )}
        <span className="ml-auto flex items-center gap-2 lam-dim">
          <span title="held in the journal">{shown.length}/{counts.debug + counts.info + counts.warn + counts.error}</span>
          {counts.error > 0 && <span style={{ color: LEVEL_INK.error }}>{counts.error} error</span>}
          {counts.warn > 0 && <span style={{ color: LEVEL_INK.warn }}>{counts.warn} warn</span>}
          <button type="button" onClick={forgetJournal} className="hover:text-[rgb(var(--lam-accent))]">clear</button>
        </span>
      </div>
      {shown.length === 0
        ? <p className="px-2 py-3 text-[11px] lam-dim">Nothing matching. The journal keeps the recent past, not all of it.</p>
        : (
          /* Newest last and scrolled to the bottom, like a terminal: the thing that just happened
             is the thing being looked for, and reversing that is a surprise every single time. */
          <ul className="min-h-0 flex-1 overflow-auto font-mono text-[10px]">
            {shown.map((entry) => <Row key={entry.seq} entry={entry} onSubject={setSubject} />)}
          </ul>
        )}
    </div>
  );
}

function CodePanel() {
  useSyncExternalStore(subscribeReloads, () => reloads().length, () => 0);
  useSyncExternalStore(subscribeCatalogue, registryRevision, registryRevision);
  const health = reloadHealth();
  const history = [...reloads()].reverse().slice(0, 40);

  return (
    <div className="min-h-0 flex-1 overflow-auto p-2 text-[11px]">
      <p className="mb-2 flex items-center gap-2">
        <span
          aria-hidden="true"
          className="h-2 w-2"
          style={{ background: health.healthy ? 'rgb(var(--lam-accent))' : 'rgb(198 54 44)' }}
        />
        <span>{health.healthy ? 'Code is healthy.' : 'The last change did not take.'}</span>
        <span className="lam-dim">{health.swaps} swapped · {health.failures} failed</span>
      </p>
      {!health.healthy && health.because && (
        <pre className="mb-2 overflow-x-auto px-2 py-1.5 text-[10px]"
          style={{ boxShadow: 'inset 0 0 0 1px rgb(198 54 44 / 0.5)' }}>{health.because}</pre>
      )}

      <h3 className="mb-1 mt-3 text-[10px] uppercase tracking-wider lam-dim">Atoms</h3>
      <ul className="font-mono text-[10px]">
        {catalogue().map((spec) => (
          <li key={spec.id} className="flex items-baseline gap-2 border-b border-[rgb(var(--lam-line)/0.12)] py-[3px]">
            <span className="w-[180px] shrink-0 truncate">{spec.id}</span>
            <span className="min-w-0 flex-1 truncate lam-dim">{spec.title}</span>
            <span className="shrink-0 lam-dim" title="how many times this has been replaced">
              gen {atomGeneration(spec.id)}
            </span>
            {canRevertAtom(spec.id) && (
              <button type="button" onClick={() => revertAtom(spec.id)}
                className="shrink-0 lam-dim hover:text-[rgb(var(--lam-accent))]"
                title="put the previous version back">revert</button>
            )}
          </li>
        ))}
      </ul>

      <h3 className="mb-1 mt-3 text-[10px] uppercase tracking-wider lam-dim">Recent changes</h3>
      {history.length === 0
        ? <p className="lam-dim">No code has been replaced this session.</p>
        : (
          <ul className="font-mono text-[10px]">
            {history.map((event, index) => (
              <li key={`${event.at}:${index}`} className="flex items-baseline gap-2 border-b border-[rgb(var(--lam-line)/0.12)] py-[3px]">
                <span className="shrink-0 tabular-nums lam-dim">{clock(event.at)}</span>
                <span className="w-[86px] shrink-0 uppercase tracking-wide"
                  style={{ color: event.outcome === 'swapped' ? 'rgb(var(--lam-ink) / 0.75)' : LEVEL_INK.error }}>
                  {event.outcome}
                </span>
                <span className="min-w-0 flex-1 truncate">{event.subject}</span>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}

function PermissionPanel({ harness }: { harness: Harness }) {
  const [, redraw] = useState(0);
  const ledger = harness.policy.ledger();
  const recent = [...ledger].reverse().slice(0, 60);

  return (
    <div className="min-h-0 flex-1 overflow-auto p-2 text-[11px]">
      <p className="mb-2 lam-dim">
        Every decision the surface made about who may do what. A refusal here is not a failure --
        it is the system declining, with a reason, which is the only kind of refusal worth having.
      </p>
      <h3 className="mb-1 mt-3 text-[10px] uppercase tracking-wider lam-dim">Standing grants</h3>
      {harness.policy.granted().length === 0
        ? <p className="lam-dim">None. Everything beyond rearranging needs somebody present.</p>
        : (
          <ul className="font-mono text-[10px]">
            {harness.policy.granted().map((operation) => (
              <li key={operation} className="flex items-baseline gap-2 py-[3px]">
                <span className="min-w-0 flex-1 truncate">{operation}</span>
                <span className="shrink-0 lam-dim">unattended agents</span>
                <button
                  type="button"
                  className="shrink-0 lam-dim hover:text-[rgb(198_54_44)]"
                  onClick={() => { harness.policy.revoke(operation); redraw((n) => n + 1); }}
                >revoke</button>
              </li>
            ))}
          </ul>
        )}

      <h3 className="mb-1 mt-3 text-[10px] uppercase tracking-wider lam-dim">Decisions</h3>
      {recent.length === 0
        ? <p className="lam-dim">Nothing has been asked yet.</p>
        : (
          <ul className="font-mono text-[10px]">
            {recent.map((decision, index) => (
              <li key={index} className="flex items-baseline gap-2 border-b border-[rgb(var(--lam-line)/0.12)] py-[3px]">
                <span className="shrink-0 tabular-nums lam-dim">{clock(decision.at)}</span>
                <span className="w-[56px] shrink-0 uppercase"
                  style={{ color: decision.verdict.allowed ? 'rgb(var(--lam-ink) / 0.7)' : LEVEL_INK.error }}>
                  {decision.verdict.allowed ? 'allow' : 'refuse'}
                </span>
                <span className="w-[150px] shrink-0 truncate">{decision.request.operation}</span>
                <span className="w-[110px] shrink-0 truncate lam-dim">
                  {decision.request.actor.kind}
                  {decision.request.actor.kind === 'agent'
                    ? ` · ${decision.request.actor.attended ? 'watched' : 'alone'}`
                    : ''}
                </span>
                <span className="min-w-0 flex-1 truncate lam-dim">{decision.verdict.because}</span>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}

function DocumentPanel() {
  const { lattice } = useLatticeStore();
  const state = useMemo(() => inspect(lattice), [lattice]);
  return (
    <div className="min-h-0 flex-1 overflow-auto p-2 text-[11px]">
      <p className="mb-2 lam-dim">
        The live document, exactly as <code>window.lambda.inspect()</code> returns it.
        Revision {state.revision}.
      </p>
      <pre className="overflow-x-auto font-mono text-[10px] leading-relaxed">
        {JSON.stringify({
          cells: state.cells,
          molecules: state.molecules,
          atoms: state.atoms,
          bonds: lattice.bonds ?? [],
          stage: state.stage,
        }, null, 2)}
      </pre>
    </div>
  );
}

function WiresPanel() {
  /*
    What is on each wire, right now.

    The journal deliberately does not record values crossing bonds -- a once-a-second clock would
    bury everything else within a minute, and the interesting fact about a wire is almost never
    its history but its present. So this reads the bus directly and redraws on a timer, which is
    the honest shape for a question about now.
  */
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 500);
    return () => window.clearInterval(timer);
  }, []);
  const { lattice } = useLatticeStore();
  const bonds = lattice.bonds ?? [];
  const wires = onTheWires();

  return (
    <div className="min-h-0 flex-1 overflow-auto p-2 text-[11px]">
      {bonds.length === 0
        ? (
          <p className="lam-dim">
            Nothing is connected. Switch the surface to the wiring layer to join one card to
            another.
          </p>
        )
        : (
          <ul className="font-mono text-[10px]">
            {bonds.map((bond) => {
              const carried = wires.find((wire) => wire.at === `${bond.to.atom}:${bond.to.port}`);
              return (
                <li key={bond.id} className="flex items-baseline gap-2 border-b border-[rgb(var(--lam-line)/0.12)] py-[3px]">
                  <span className="w-[200px] shrink-0 truncate">{bond.from.atom}:{bond.from.port}</span>
                  <span className="shrink-0 lam-dim">→</span>
                  <span className="w-[200px] shrink-0 truncate">{bond.to.atom}:{bond.to.port}</span>
                  <span className="min-w-0 flex-1 truncate" style={{ color: 'rgb(var(--lam-accent))' }}>
                    {carried === undefined ? '' : brief(carried.value)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
    </div>
  );
}

/** A value, short enough for one line. The panel is for scanning, not for reading a payload. */
function brief(value: unknown): string {
  if (typeof value === 'string') return value.length > 80 ? `${value.slice(0, 80)}…` : value;
  try {
    const text = JSON.stringify(value);
    return text.length > 80 ? `${text.slice(0, 80)}…` : text;
  } catch { return String(value); }
}

const TABS = ['Journal', 'Wires', 'Code', 'Permission', 'Document'] as const;
type Tab = (typeof TABS)[number];

export function Instruments({ harness, onClose }: { harness: Harness; onClose(): void }) {
  const [tab, setTab] = useState<Tab>('Journal');
  return (
    <section
      aria-label="Instruments"
      className="absolute inset-x-0 bottom-0 z-[115] flex h-[45%] min-h-0 flex-col"
      data-preview-occluder="true"
      style={{
        background: 'rgb(var(--lam-field) / 0.96)',
        backdropFilter: 'blur(3px)',
        borderTop: '1px solid rgb(var(--lam-line) / 0.35)',
      }}
    >
      <header className="flex shrink-0 items-center gap-1 px-2 py-1 text-[11px]"
        style={{ borderBottom: '1px solid rgb(var(--lam-line) / 0.2)' }}>
        {TABS.map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => setTab(name)}
            aria-pressed={tab === name}
            className="px-2 py-0.5 text-[10px] uppercase tracking-wider transition-colors"
            style={tab === name
              ? { color: 'rgb(var(--lam-accent))', boxShadow: 'inset 0 0 0 1px rgb(var(--lam-accent) / 0.45)' }
              : { color: 'rgb(var(--lam-ink) / 0.45)' }}
          >
            {name}
          </button>
        ))}
        <span className="ml-auto" />
        <button type="button" onClick={onClose} aria-label="Close instruments" title="Close"
          className="lam-dim hover:text-[rgb(var(--lam-accent))]"><CloseIcon /></button>
      </header>
      {tab === 'Journal' && <JournalPanel />}
      {tab === 'Wires' && <WiresPanel />}
      {tab === 'Code' && <CodePanel />}
      {tab === 'Permission' && <PermissionPanel harness={harness} />}
      {tab === 'Document' && <DocumentPanel />}
    </section>
  );
}
