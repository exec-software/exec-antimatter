import { useState } from 'react';
import { AlertCircle, Boxes, CornerLeftUp, FileCode2, FolderOpen, X } from 'lucide-react';
import type { ToolWindowProps } from '../types';
import { WORKSPACE_MANIFEST } from '../../../../src/api/engineWorkspace';
import { useNibEngine } from './useNibEngine';
import { Pipeline, VersionStrip } from './Pipeline';
import { Launches } from './Launches';
import { Output } from './Output';

/**
 * The Nib Engine panel.
 *
 * Laid out as pipeline above, output below, the way a build actually goes: you decide what needs
 * rebuilding, you start it, and then you read what it said. The output pane keeps its height
 * rather than appearing on demand, because a panel that reflows the moment a build starts moves
 * the button you were about to press next.
 */

function NoWorkspace({ error, searched }: { error: string | null; searched: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      {error ? <AlertCircle size={24} className="text-amber-400" /> : <FolderOpen size={24} className="text-neutral-600" />}
      <div className="max-w-sm space-y-2">
        <p className="text-sm text-neutral-200">
          {error ? 'A Nib manifest was found, but it could not be read.' : 'No Nib workspace is open.'}
        </p>
        {error ? (
          <p className="rounded border border-amber-900/50 bg-amber-950/20 px-2 py-1.5 text-left font-mono text-[11px] text-amber-200">
            {error}
          </p>
        ) : (
          <p className="text-xs text-neutral-500">
            Open a checkout holding <code className="font-mono text-neutral-400">{WORKSPACE_MANIFEST}</code>, or any
            folder inside one — the panel climbs to find it. That file declares the engine's targets, their build
            stages and how to run them, so the panel needs to know nothing about the engine itself.
          </p>
        )}
        {searched && <p className="font-mono text-[10px] text-neutral-600">Looked for {searched} and above it</p>}
      </div>
    </div>
  );
}

/**
 * Where the manifest came from, when it was not the folder you opened.
 *
 * Inheriting a build pipeline from a directory above the one you opened is the normal case in a
 * monorepo, and it is fine as long as it is said out loud: every path in this panel is relative to
 * the manifest's directory, not to where you are.
 */
function Provenance({ levelsUp, root, openedAt }: { levelsUp: number; root: string; openedAt: string }) {
  if (levelsUp === 0) return null;
  const within = openedAt.startsWith(root) ? openedAt.slice(root.length).replace(/^\//, '') : openedAt;
  return (
    <p
      className="flex items-start gap-1.5 text-[11px] text-neutral-500"
      title={`Manifest: ${root}/${WORKSPACE_MANIFEST}`}
    >
      <CornerLeftUp size={11} className="mt-0.5 shrink-0" />
      <span className="min-w-0">
        Using the manifest {levelsUp} {levelsUp === 1 ? 'directory' : 'directories'} up, in{' '}
        <span className="font-mono text-neutral-400">{root.split('/').pop()}</span>
        {within && <> — you opened <span className="font-mono text-neutral-400">{within}</span></>}
      </span>
    </p>
  );
}

export function NibEnginePanel(_props: ToolWindowProps) {
  const engine = useNibEngine();
  const [tab, setTab] = useState<'pipeline' | 'run'>('pipeline');
  const running = engine.pipeline.active !== null;
  const disabled = running || engine.busy;

  if (!engine.available) {
    return <div className="p-4 text-xs text-neutral-500">The Nib Engine bridge is unavailable in this window.</div>;
  }
  if (!engine.workspace) {
    return <NoWorkspace error={engine.manifestError} searched={engine.searched} />;
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-neutral-950 text-neutral-200">
      <header className="flex shrink-0 items-center gap-2 border-b border-neutral-800 px-3 py-2">
        <Boxes size={15} className="shrink-0 text-neutral-400" />
        <select
          value={engine.targetId ?? ''}
          onChange={(event) => engine.setTargetId(event.target.value)}
          title="The target this panel acts on. UnrealVS calls this the startup project."
          className="min-w-0 flex-1 rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm text-neutral-100
                     focus:border-neutral-500 focus:outline-none"
        >
          {engine.targets.map((target) => (
            <option key={target.id} value={target.id}>{target.name}</option>
          ))}
        </select>
        {running && (
          <span className="shrink-0 animate-pulse text-[11px] text-sky-300" title={engine.pipeline.active?.label}>
            building
          </span>
        )}
      </header>

      {engine.error && (
        <div className="flex shrink-0 items-start gap-2 border-b border-neutral-800 bg-rose-950/20 px-3 py-1.5">
          <AlertCircle size={12} className="mt-0.5 shrink-0 text-rose-300" />
          <p className="min-w-0 flex-1 text-[11px] text-rose-200">{engine.error}</p>
          <button type="button" onClick={engine.dismissError} className="shrink-0 text-rose-300 hover:text-rose-100">
            <X size={12} />
          </button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto px-3 py-2">
        {engine.target && (
          <div className="space-y-3">
            <Provenance levelsUp={engine.levelsUp} root={engine.workspace.root} openedAt={engine.openedAt} />
            {engine.target.description && (
              <p className="text-xs text-neutral-400">{engine.target.description}</p>
            )}
            <VersionStrip
              state={engine.state}
              target={engine.target}
              disabled={disabled}
              onCheck={engine.checkVersion}
            />
            {engine.state?.nilProject && (
              <p
                className="flex items-center gap-1.5 truncate text-[11px] text-neutral-500"
                title="Antimatter's NIL layer resolves this project for completion, go-to-definition and checks."
              >
                <FileCode2 size={11} className="shrink-0" />
                <span className="truncate font-mono">{engine.state.nilProject.replace(engine.workspace.root, '').replace(/^\//, '')}</span>
              </p>
            )}

            <nav className="flex gap-1 border-b border-neutral-800">
              {(['pipeline', 'run'] as const).map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => setTab(name)}
                  className={`-mb-px border-b-2 px-2.5 py-1 text-xs capitalize ${
                    tab === name
                      ? 'border-neutral-300 text-neutral-100'
                      : 'border-transparent text-neutral-500 hover:text-neutral-300'
                  }`}
                >
                  {name}
                </button>
              ))}
            </nav>

            {tab === 'pipeline' ? (
              <Pipeline
                workspace={engine.workspace}
                target={engine.target}
                state={engine.state}
                disabled={disabled}
                onBuild={engine.build}
                onRefresh={engine.refresh}
              />
            ) : (
              <Launches target={engine.target} disabled={disabled} onLaunch={engine.launch} />
            )}
          </div>
        )}
      </div>

      {engine.pipeline.blocked && !running && (
        <p className="shrink-0 border-t border-neutral-800 px-3 py-1 text-[11px] text-neutral-500">
          {engine.pipeline.blocked}
        </p>
      )}

      <div className="h-[44%] min-h-[160px] shrink-0 border-t border-neutral-800">
        <Output pipeline={engine.pipeline} onCancel={engine.cancel} onOpen={engine.openDiagnostic} />
      </div>
    </div>
  );
}
