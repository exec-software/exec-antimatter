import { useState } from 'react';
import { Bug, FlaskConical, Gauge, Monitor, Play, Server, Wrench } from 'lucide-react';
import type { EngineTarget, LaunchConfiguration, LaunchKind } from '../../../../src/api/engineWorkspace';

/**
 * The launch list — UnrealVS's command-line box, with the commands named rather than remembered.
 *
 * The argument field is per launch rather than global. `devel/run.sh -- --nib-play` and
 * `devel/smoke-test.sh --fresh` are both "arguments", and sharing one box between them means
 * passing the wrong ones to the wrong script the first time you switch.
 */

const KIND: Record<LaunchKind, { icon: typeof Play; label: string; tone: string }> = {
  editor: { icon: Monitor, label: 'Editor', tone: 'text-sky-300' },
  client: { icon: Play, label: 'Play', tone: 'text-emerald-300' },
  server: { icon: Server, label: 'Server', tone: 'text-violet-300' },
  check: { icon: FlaskConical, label: 'Check', tone: 'text-amber-300' },
  profile: { icon: Gauge, label: 'Profile', tone: 'text-orange-300' },
  tool: { icon: Wrench, label: 'Tool', tone: 'text-neutral-300' },
};

/**
 * Split an argument line the way a shell would for the simple cases, and no further.
 *
 * Quoted runs are honoured because a path with a space in it is ordinary; everything else is
 * whitespace-separated. There is no globbing, no variable expansion and no operators, because
 * these go straight into an argv — `rm -rf /` typed here is two arguments to a build script, not
 * a command, and keeping it that way is the point.
 */
export function splitArguments(line: string): string[] {
  const out: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let started = false;
  for (const character of line) {
    if (quote) {
      if (character === quote) quote = null;
      else current += character;
      continue;
    }
    if (character === '"' || character === "'") { quote = character; started = true; continue; }
    if (/\s/.test(character)) {
      if (started) { out.push(current); current = ''; started = false; }
      continue;
    }
    current += character;
    started = true;
  }
  if (started) out.push(current);
  return out;
}

function LaunchRow({ launch, disabled, onLaunch }: {
  launch: LaunchConfiguration;
  disabled: boolean;
  onLaunch: (launchId: string, args: string[]) => void;
}) {
  const [args, setArgs] = useState('');
  const { icon: Icon, tone } = KIND[launch.kind];

  return (
    <li className="rounded-lg border border-neutral-800 bg-neutral-900/40 p-2.5">
      <div className="flex items-center gap-2">
        <Icon size={14} className={`shrink-0 ${tone}`} />
        <span className="min-w-0 flex-1 truncate text-sm text-neutral-100">{launch.label}</span>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onLaunch(launch.id, splitArguments(args))}
          className="shrink-0 rounded-md border border-neutral-700 bg-neutral-800 px-2.5 py-1 text-xs text-neutral-100
                     hover:bg-neutral-700 disabled:opacity-40"
        >
          Start
        </button>
      </div>
      {launch.description && <p className="mt-1 pl-6 text-[11px] text-neutral-400">{launch.description}</p>}
      <p className="mt-1 pl-6 font-mono text-[10px] text-neutral-600">{launch.command.join(' ')}</p>
      {launch.acceptsArguments && (
        <input
          value={args}
          onChange={(event) => setArgs(event.target.value)}
          placeholder="extra arguments"
          spellCheck={false}
          className="mt-1.5 w-full rounded border border-neutral-800 bg-neutral-950 px-2 py-1 font-mono text-[11px]
                     text-neutral-200 placeholder:text-neutral-700 focus:border-neutral-600 focus:outline-none"
        />
      )}
    </li>
  );
}

export function Launches({ target, disabled, onLaunch }: {
  target: EngineTarget;
  disabled: boolean;
  onLaunch: (launchId: string, args: string[]) => void;
}) {
  if (target.launches.length === 0) {
    return (
      <p className="rounded-lg border border-neutral-800 bg-neutral-900/40 p-3 text-xs text-neutral-500">
        This target declares no launches. Build it and run it from a terminal, or add one to the manifest.
      </p>
    );
  }
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">Run</h3>
      <ul className="space-y-2">
        {target.launches.map((launch) => (
          <LaunchRow key={launch.id} launch={launch} disabled={disabled} onLaunch={onLaunch} />
        ))}
      </ul>
      <p className="mt-2 flex items-start gap-1.5 text-[11px] text-neutral-600">
        <Bug size={11} className="mt-0.5 shrink-0" />
        Launches do not rebuild unless the script does it. Check the pipeline above first.
      </p>
    </section>
  );
}
