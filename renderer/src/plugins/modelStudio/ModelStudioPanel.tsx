import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Compass, FileDown, FileUp, Grid3x3, Maximize2, Plus, Redo2, RotateCw, Settings2, Trash2, Undo2, X,
} from 'lucide-react';
import { FRAME_MODES, type FrameMode, type ModelEdit, type Vec3 } from '../../../../src/api/modelStudio';
import { Generate, MeshList, Notes, StatisticsStrip } from './Inspector';
import { SetupGate } from './SetupGate';
import { SurfaceManager } from './SurfaceManager';
import { Viewport, type ViewportHandle } from './Viewport';
import { useModelStudio } from './useModelStudio';
import type { ToolWindowProps } from '../types';

/**
 * 3D Studio.
 *
 * The layout answers one question: what is the person doing here? They are judging an asset
 * against something they decided elsewhere — concept art in the conversation, a brief two messages
 * up — and then saying what is wrong with it. So the viewport is the top half and never moves, the
 * statistics sit directly under it because they are the half of "is this usable" that is invisible,
 * and the lists share the bottom half through tabs. Nothing floats over the model.
 *
 * The frame-mode control is in the viewport's own toolbar rather than in a tab, because switching
 * between shaded and wireframe is something you do *while* looking, several times a minute, and a
 * control you have to navigate to is a control that goes unused.
 */

const FRAME_LABEL: Record<FrameMode, string> = {
  shaded: 'Shaded',
  wireframe: 'Wireframe',
  'shaded-wireframe': 'Shaded + wire',
  normals: 'Normals',
  uv: 'UV checker',
  depth: 'Depth',
  matcap: 'Matcap',
  unlit: 'Unlit',
};

const TABS = ['Meshes', 'Surface', 'Notes', 'Generate'] as const;
type Tab = (typeof TABS)[number];

export function ModelStudioPanel({ visible }: ToolWindowProps) {
  const studio = useModelStudio(visible);
  const viewport = useRef<ViewportHandle>(null);
  const [tab, setTab] = useState<Tab>('Meshes');
  const [selectedMeshId, setSelectedMeshId] = useState<string | null>(null);
  const [pendingAnchor, setPendingAnchor] = useState<{ meshId: string | null; point: Vec3 | null } | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [showSetup, setShowSetup] = useState(false);
  const [skippedSetup, setSkippedSetup] = useState(false);

  const { view, stack, plan, install, generation, documents, busy, error } = studio;
  const model = view?.document ?? null;

  /**
   * The first-run gate.
   *
   * Shown when the stack has never been set up and the person has not said to skip it — not
   * whenever the stack is merely incomplete, which would mean anyone who declined the optional
   * texture weights gets the setup screen every time they open the panel.
   */
  const firstRun = Boolean(stack?.fresh) && !skippedSetup;
  const setupVisible = showSetup || firstRun;

  // Open the most recent model when there is one and nothing is open yet, so the panel does not
  // greet a returning person with an empty viewport and a Create button.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !visible || view || !documents.length) return;
    opened.current = true;
    void studio.open(documents[0].id);
  }, [visible, view, documents, studio]);

  const edit = useCallback((edits: ModelEdit[]) => { void studio.edit(edits); }, [studio]);

  const setView = useCallback((patch: Record<string, unknown>) => {
    edit([{ op: 'set-view', patch } as ModelEdit]);
  }, [edit]);

  const onPick = useCallback((meshId: string, point: Vec3) => {
    setPendingAnchor({ meshId, point });
    // Clicking the model to place a note anchor and then having to find the Notes tab is a step
    // too many, so the pick takes you there.
    setTab('Notes');
  }, []);

  const textureReady = useMemo(
    () => stack?.components.find((entry) => entry.component === 'texture-weights')?.state === 'ready'
      && !generation?.blocked,
    [stack, generation?.blocked],
  );

  if (setupVisible && stack && plan) {
    return (
      <SetupGate
        report={stack}
        plan={plan}
        progress={install}
        dismissible={!firstRun || Boolean(view)}
        onInstall={studio.stackActions.install}
        onCancel={studio.stackActions.cancel}
        onRefresh={studio.stackActions.refresh}
        onRemove={studio.stackActions.remove}
        onSkip={() => { setShowSetup(false); setSkippedSetup(true); }}
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-neutral-950 text-neutral-200">
      {/* Document bar */}
      <header className="flex shrink-0 items-center gap-1 border-b border-neutral-800 px-1.5 py-1 text-xs">
        <Box size={13} className="shrink-0 text-sky-400" />
        <select
          value={model?.id ?? ''}
          onChange={(event) => { void studio.open(event.target.value || null); setSelectedMeshId(null); }}
          className="min-w-0 flex-1 rounded bg-transparent px-1 py-0.5 text-[11px] text-neutral-100 outline-none hover:bg-neutral-900 focus:bg-neutral-900"
        >
          <option value="">— no model open —</option>
          {documents.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.title} · {entry.meshCount} mesh{entry.meshCount === 1 ? '' : 'es'}
              {entry.openNotes ? ` · ${entry.openNotes} note${entry.openNotes === 1 ? '' : 's'}` : ''}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => void studio.create()} disabled={busy} className="shrink-0 rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100 disabled:opacity-40" title="New model">
          <Plus size={13} />
        </button>
        <button type="button" onClick={() => void studio.importProject()} disabled={busy} className="shrink-0 rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100 disabled:opacity-40" title="Open a model project">
          <FileUp size={13} />
        </button>
        {model && (
          <button type="button" onClick={() => void studio.exportProject(model.id)} className="shrink-0 rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100" title="Export this project">
            <FileDown size={13} />
          </button>
        )}
        <button type="button" onClick={() => setShowSetup(true)} className="shrink-0 rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100" title="3D stack setup">
          <Settings2 size={13} />
        </button>
        {model && (
          <button
            type="button"
            onClick={() => { if (window.confirm(`Delete “${model.title}” and its geometry?`)) void studio.remove(model.id); }}
            className="shrink-0 rounded p-1 text-neutral-500 hover:bg-red-950/40 hover:text-red-300"
            title="Delete this model"
          >
            <Trash2 size={13} />
          </button>
        )}
      </header>

      {error && (
        <div className="flex shrink-0 items-start gap-1.5 border-b border-red-900/60 bg-red-950/30 px-2 py-1 text-[11px] leading-snug text-red-200">
          <span className="min-w-0 flex-1">{error}</span>
          <button type="button" onClick={studio.clearError} className="shrink-0 rounded p-0.5 hover:bg-red-900/40"><X size={11} /></button>
        </div>
      )}

      {!model ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center text-xs text-neutral-400">
          <Box size={28} className="text-neutral-700" />
          <p className="max-w-[18rem] leading-relaxed">
            No model open. Create one, then import geometry or generate it from concept art.
          </p>
          <button type="button" onClick={() => void studio.create()} className="rounded bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500">
            New model
          </button>
        </div>
      ) : (
        <>
          {/* Viewport */}
          <div className="relative min-h-[11rem] flex-1 shrink-0 basis-[45%]">
            <Viewport
              ref={viewport}
              document={model}
              resolveAsset={studio.resolveAsset}
              selectedMeshId={selectedMeshId}
              onSelect={setSelectedMeshId}
              onPick={onPick}
              onWarnings={setWarnings}
              className="h-full w-full"
            />
            <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-1 p-1">
              <select
                value={model.view.frameMode}
                onChange={(event) => setView({ frameMode: event.target.value as FrameMode })}
                className="pointer-events-auto rounded bg-black/65 px-1.5 py-0.5 text-[11px] text-neutral-100 outline-none backdrop-blur hover:bg-black/80"
                title="Frame mode"
              >
                {FRAME_MODES.map((mode) => <option key={mode} value={mode}>{FRAME_LABEL[mode]}</option>)}
              </select>
              <div className="pointer-events-auto flex items-center gap-0.5 rounded bg-black/65 p-0.5 backdrop-blur">
                <button type="button" onClick={() => setView({ grid: !model.view.grid })} className={`rounded p-1 hover:bg-white/10 ${model.view.grid ? 'text-sky-300' : 'text-neutral-400'}`} title="Grid">
                  <Grid3x3 size={12} />
                </button>
                <button type="button" onClick={() => setView({ axes: !model.view.axes })} className={`rounded p-1 hover:bg-white/10 ${model.view.axes ? 'text-sky-300' : 'text-neutral-400'}`} title="Axes">
                  <Compass size={12} />
                </button>
                <button type="button" onClick={() => setView({ autoRotate: !model.view.autoRotate })} className={`rounded p-1 hover:bg-white/10 ${model.view.autoRotate ? 'text-sky-300' : 'text-neutral-400'}`} title="Turntable">
                  <RotateCw size={12} />
                </button>
                <button type="button" onClick={() => viewport.current?.frameAll()} className="rounded p-1 text-neutral-400 hover:bg-white/10" title="Frame everything">
                  <Maximize2 size={12} />
                </button>
              </div>
            </div>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 p-1">
              <select
                value={model.view.environment}
                onChange={(event) => setView({ environment: event.target.value })}
                className="pointer-events-auto rounded bg-black/65 px-1.5 py-0.5 text-[11px] text-neutral-300 outline-none backdrop-blur"
                title="Lighting"
              >
                {['studio', 'sunset', 'neutral', 'none'].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
              <div className="pointer-events-auto flex items-center gap-0.5 rounded bg-black/65 p-0.5 backdrop-blur">
                <button type="button" disabled={!view?.canUndo || busy} onClick={() => void studio.history('undo')} className="rounded p-1 text-neutral-400 hover:bg-white/10 disabled:opacity-30" title="Undo">
                  <Undo2 size={12} />
                </button>
                <button type="button" disabled={!view?.canRedo || busy} onClick={() => void studio.history('redo')} className="rounded p-1 text-neutral-400 hover:bg-white/10 disabled:opacity-30" title="Redo">
                  <Redo2 size={12} />
                </button>
              </div>
            </div>
          </div>

          <StatisticsStrip document={model} warnings={warnings} />

          {/* Tabs */}
          <nav className="flex shrink-0 border-b border-neutral-800 text-[11px]">
            {TABS.map((entry) => (
              <button
                key={entry}
                type="button"
                onClick={() => setTab(entry)}
                className={`flex-1 border-b-2 px-2 py-1 ${
                  tab === entry ? 'border-sky-500 text-neutral-100' : 'border-transparent text-neutral-500 hover:text-neutral-300'
                }`}
              >
                {entry}
                {entry === 'Notes' && model.notes.some((note) => !note.resolved) && (
                  <span className="ml-1 rounded bg-sky-900 px-1 text-[9px] text-sky-200">
                    {model.notes.filter((note) => !note.resolved).length}
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {tab === 'Meshes' && (
              <MeshList
                document={model}
                selectedMeshId={selectedMeshId}
                onSelect={setSelectedMeshId}
                onFrame={(meshId) => viewport.current?.frameMesh(meshId)}
                onEdit={edit}
                onImportMesh={() => { void studio.importMesh(undefined); }}
                onExportMesh={(meshId) => { void studio.exportMesh(model.id, meshId); }}
                onTexture={(meshId) => {
                  void studio.generate({ kind: 'texture', meshId, prompt: model.title });
                  setTab('Generate');
                }}
                textureReady={Boolean(textureReady)}
                busy={busy}
              />
            )}
            {tab === 'Surface' && (
              <SurfaceManager
                document={model}
                resolveAsset={studio.resolveAsset}
                onEdit={edit}
                onImportTexture={(slot, size) => { void studio.importTexture(slot, size); }}
                busy={busy}
              />
            )}
            {tab === 'Notes' && (
              <Notes
                document={model}
                pendingAnchor={pendingAnchor}
                onClearAnchor={() => setPendingAnchor(null)}
                onEdit={edit}
                busy={busy}
              />
            )}
            {tab === 'Generate' && (
              <Generate
                state={generation}
                documentId={model.id}
                onGenerate={(request) => { void studio.generate(request); }}
                onCancel={studio.cancelGeneration}
                onConfigure={studio.configureGeneration}
                onOpenSetup={() => setShowSetup(true)}
                busy={busy}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}
