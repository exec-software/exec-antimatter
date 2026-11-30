import { useEffect, useState } from 'react';
import { Brush, Circle, Crop, Download, Eraser, Eye, EyeOff, FilePlus2, FolderOpen, Hand, ImagePlus, Layers, Lock, Move, Plus, Redo2, Save, Scan, Settings2, Sparkles, Square, Trash2, Type, Undo2, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { newImageLayer, type ImageDocumentView, type ImageLayerPatch } from '../../../../../src/api/imageEditor';
import { ImageCanvasView, type ImageTool } from './ImageCanvasView';
import { ImageLayerInspector } from './ImageLayerInspector';
import { fieldClass, ImageButton, ImageField, ImageTextField } from './ImageControls';
import { exportImagePng, type ImageRectangle } from './imageCanvas';
import { useImageAssets } from './useImageAssets';
import { useImageDocument } from './useImageDocument';

export interface ImageWorkbenchProps {
  documentId: string | null;
  onDocumentChange: (id: string | null) => void;
  onContextChange?: (context: string) => void;
  renderGeneration?: (view: ImageDocumentView, onDocumentUpdated: (view: ImageDocumentView) => void) => React.ReactNode;
}

const TOOLS: { id: ImageTool; icon: LucideIcon; name: string; key: string }[] = [
  { id: 'move', icon: Move, name: 'Move', key: 'V' },
  { id: 'select', icon: Scan, name: 'Rectangle selection', key: 'M' },
  { id: 'brush', icon: Brush, name: 'Brush', key: 'B' },
  { id: 'eraser', icon: Eraser, name: 'Eraser', key: 'E' },
  { id: 'rectangle', icon: Square, name: 'Rectangle', key: 'R' },
  { id: 'ellipse', icon: Circle, name: 'Ellipse', key: 'O' },
  { id: 'text', icon: Type, name: 'Text', key: 'T' },
  { id: 'hand', icon: Hand, name: 'Hand', key: 'H' },
];

export function ImageWorkbench({ documentId, onDocumentChange, onContextChange, renderGeneration }: ImageWorkbenchProps) {
  const state = useImageDocument(documentId, onDocumentChange);
  const { view, busy, loading, documents, error, setError, perform, edit, openView, acceptView } = state;
  const image = view?.document ?? null;
  const { assets, ready: assetsReady, error: assetError } = useImageAssets(image);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tool, setTool] = useState<ImageTool>('move');
  const [color, setColor] = useState('#9a8dff');
  const [brushSize, setBrushSize] = useState(24);
  const [brushOpacity, setBrushOpacity] = useState(1);
  const [text, setText] = useState('Your text');
  const [selection, setSelection] = useState<ImageRectangle | null>(null);
  const [panel, setPanel] = useState<'layers' | 'canvas' | 'generate'>('layers');
  const [newOpen, setNewOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('Untitled image');
  const [width, setWidth] = useState(1024);
  const [height, setHeight] = useState(1024);
  const [newTransparent, setNewTransparent] = useState(true);
  const [resizeWidth, setResizeWidth] = useState(1024);
  const [resizeHeight, setResizeHeight] = useState(1024);
  const [scaleContents, setScaleContents] = useState(true);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const selected = image?.layers.find((layer) => layer.id === selectedId) ?? null;
  useEffect(() => { setSelectedId(null); setSelection(null); setDeleteOpen(false); }, [image?.id]);
  useEffect(() => { if (image) { setResizeWidth(image.width); setResizeHeight(image.height); } }, [image?.width, image?.height]);
  useEffect(() => {
    onContextChange?.(image
      ? `Image universe. Document "${image.title}" (${image.id}), revision ${image.revision}, ${image.width} by ${image.height} pixels, ${image.layers.length} layers.${selected ? ` Selected layer: ${selected.name} (${selected.id}, ${selected.kind}).` : ''} Use image document tools to inspect or edit the composition.`
      : 'Image universe. No image document is open.');
  }, [image, selected, onContextChange]);

  const create = () => perform(async () => {
    const next = await window.electronAPI.imageEditor.create({ title: newTitle, width, height, background: newTransparent ? null : '#ffffff' });
    openView(next); setNewOpen(false); return next;
  });
  const importImage = () => {
    if (!image) { return; }
    void perform(async () => {
      const next = await window.electronAPI.imageEditor.chooseRaster(image.id, image.revision);
      if (next) { setSelectedId(next.document.layers[next.document.layers.length - 1]?.id ?? null); setPanel('layers'); }
      return next;
    });
  };
  const importProject = () => perform(async () => {
    const next = await window.electronAPI.imageEditor.importProject();
    if (next) { openView(next); }
    return next;
  });
  const exportProject = () => {
    if (image) { void perform(async () => { await window.electronAPI.imageEditor.exportProject(image.id); }); }
  };
  const exportPng = () => {
    if (!image || !assetsReady) { return; }
    void perform(async () => { await window.electronAPI.imageEditor.exportPng(image.title, exportImagePng(image, assets)); });
  };
  const undo = () => { if (image && view?.canUndo) { void perform(() => window.electronAPI.imageEditor.undo(image.id, image.revision)); } };
  const redo = () => { if (image && view?.canRedo) { void perform(() => window.electronAPI.imageEditor.redo(image.id, image.revision)); } };
  const patch = (patch: ImageLayerPatch) => { if (selected) { void edit([{ op: 'update-layer', layerId: selected.id, patch }]); } };
  const removeLayer = () => { if (selected && !selected.locked) { void edit([{ op: 'remove-layer', layerId: selected.id }]); } };
  const reorder = (direction: -1 | 1) => {
    if (!image || !selected) { return; }
    const index = image.layers.findIndex((layer) => layer.id === selected.id);
    const beforeId = direction === 1 ? image.layers[index + 2]?.id ?? null : image.layers[index - 1]?.id ?? null;
    void edit([{ op: 'reorder-layer', layerId: selected.id, beforeId }]);
  };
  const duplicate = () => {
    if (!selected || !image) { return; }
    const copy = { ...structuredClone(selected), id: crypto.randomUUID(), name: `${selected.name} copy`, locked: false, x: selected.x + 16, y: selected.y + 16 };
    setSelectedId(copy.id); void edit([{ op: 'add-layer', layer: copy }]);
  };
  const addPaintLayer = () => {
    if (!image) { return; }
    const layer = newImageLayer('paint', crypto.randomUUID(), image.width, image.height);
    setSelectedId(layer.id); void edit([{ op: 'add-layer', layer }]);
  };
  const crop = () => {
    if (selection) { void edit([{ op: 'crop', ...selection }]).then((result) => { if (result) { setSelection(null); } }); }
  };
  const keyboard = (event: React.KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest('input,textarea,select,[contenteditable="true"]')) { return; }
    if (event.ctrlKey || event.metaKey) {
      if (event.key.toLowerCase() === 'z') { event.preventDefault(); if (event.shiftKey) { redo(); } else { undo(); } }
      if (event.key.toLowerCase() === 'y') { event.preventDefault(); redo(); }
      if (event.key.toLowerCase() === 's') { event.preventDefault(); exportProject(); }
      return;
    }
    const choice = TOOLS.find((entry) => entry.key.toLowerCase() === event.key.toLowerCase());
    if (choice) { event.preventDefault(); setTool(choice.id); }
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); removeLayer(); }
  };

  return <section className="relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-surface" aria-label="Image workbench" onKeyDown={keyboard}>
    <header className="flex min-h-11 shrink-0 flex-wrap items-center gap-1 border-b border-line px-2 py-1">
      <select aria-label="Image document" value={documentId ?? ''} disabled={busy} onChange={(event) => onDocumentChange(event.target.value || null)} className="mr-1 h-8 w-44 min-w-0 rounded border-0 bg-transparent px-2 text-xs text-ink outline-none hover:bg-surface-2">
        <option value="">Choose an image</option>{documents.map((entry) => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
      </select>
      <ImageButton icon={FilePlus2} label="New image" disabled={busy} onClick={() => setNewOpen(true)} />
      <ImageButton icon={FolderOpen} label="Open image project" disabled={busy} onClick={() => { void importProject(); }} />
      <span className="mx-1 h-4 w-px bg-line" />
      <ImageButton icon={Undo2} label="Undo" disabled={busy || !view?.canUndo} onClick={undo} />
      <ImageButton icon={Redo2} label="Redo" disabled={busy || !view?.canRedo} onClick={redo} />
      <span className="mx-1 h-4 w-px bg-line" />
      <ImageButton icon={ImagePlus} label="Import image layer" disabled={busy || !image} onClick={importImage}><span className="hidden xl:inline">Import</span></ImageButton>
      <ImageButton icon={Crop} label="Crop to selection" disabled={busy || !image || !selection} onClick={crop} />
      <div className="ml-auto flex items-center gap-1">
        <span role="status" className="mr-1 hidden text-[10px] text-ink-3 xl:inline">{busy ? 'Saving…' : image ? 'All changes saved' : ''}</span>
        <ImageButton icon={Save} label="Save image project" disabled={busy || !image} onClick={exportProject} />
        <ImageButton icon={Download} label="Export PNG" disabled={busy || !image || !assetsReady} onClick={exportPng}>PNG</ImageButton>
      </div>
    </header>
    {(error || assetError) && <div role="alert" className="flex shrink-0 items-start gap-2 border-b border-line bg-red-500/10 px-3 py-2 text-xs text-red-400"><span className="flex-1">{error || assetError}</span>{error && <ImageButton icon={X} label="Dismiss image error" onClick={() => setError('')} />}</div>}
    {!image ? <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <div className="max-w-md space-y-5 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-xl bg-surface-2 text-primary"><Layers size={27} strokeWidth={1.4} /></div>
        <div><h2 className="text-lg font-medium text-ink">Make room for an idea.</h2><p className="mt-2 text-sm leading-relaxed text-ink-3">Build an image in layers. Paint, compose, bring in your own images, and work with your agent on the same canvas.</p></div>
        <div className="flex justify-center gap-2"><ImageButton icon={Plus} label="Create image" className="bg-primary/15 text-primary" disabled={busy || loading} onClick={() => setNewOpen(true)}>New image</ImageButton><ImageButton icon={FolderOpen} label="Open existing image project" disabled={busy || loading} onClick={() => { void importProject(); }}>Open project</ImageButton></div>
        {loading && <p className="text-xs text-ink-3">Opening image…</p>}
      </div>
    </div> : <>
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-3 border-b border-line bg-surface px-3 py-1 text-xs text-ink-3">
        <span className="w-20 text-ink-2">{TOOLS.find((entry) => entry.id === tool)?.name}</span>
        <label className="flex items-center gap-2">Color<input aria-label="Tool color" type="color" value={color} onChange={(event) => setColor(event.target.value)} className="h-6 w-7 cursor-pointer rounded border border-line bg-transparent p-0.5" /></label>
        {(tool === 'brush' || tool === 'eraser') && <>
          <label className="flex items-center gap-2">Size<input aria-label="Brush size" type="number" min={1} max={2048} value={brushSize} onChange={(event) => { const value = event.target.valueAsNumber; if (value >= 1 && value <= 2048) { setBrushSize(value); } }} className={`${fieldClass} !w-16 !py-1`} /></label>
          <label className="flex items-center gap-2">Opacity<input aria-label="Brush opacity" type="range" min={1} max={100} value={brushOpacity * 100} onChange={(event) => setBrushOpacity(Number(event.target.value) / 100)} className="w-20 accent-primary" /><span className="w-7 tabular-nums">{Math.round(brushOpacity * 100)}%</span></label>
        </>}
        {tool === 'text' && <input aria-label="Text to add" className={`${fieldClass} !w-48 !py-1`} value={text} onChange={(event) => setText(event.target.value)} maxLength={16000} />}
        <span className="ml-auto hidden text-[10px] lg:inline">Space to pan · Ctrl + scroll to zoom</span>
      </div>
      <div className="flex min-h-0 min-w-0 flex-1">
        <nav aria-label="Image tools" className="flex w-11 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-line py-2">
          {TOOLS.map((entry) => <ImageButton key={entry.id} icon={entry.icon} label={`${entry.name} (${entry.key})`} active={tool === entry.id} onClick={() => setTool(entry.id)} className="h-8 w-8 !px-0" />)}
        </nav>
        <ImageCanvasView image={image} assets={assets} busy={busy} tool={tool} selectedId={selectedId} onSelect={setSelectedId} color={color} brushSize={brushSize} brushOpacity={brushOpacity} text={text} selection={selection} onSelection={setSelection} onEdit={edit} onError={setError} />
        <aside aria-label="Image panels" className="flex w-60 min-w-0 shrink-0 flex-col border-l border-line bg-surface xl:w-72">
          <div role="tablist" aria-label="Image panel" className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2">
            <ImageButton icon={Layers} label="Layers panel" active={panel === 'layers'} onClick={() => setPanel('layers')}>Layers</ImageButton>
            <ImageButton icon={Settings2} label="Canvas panel" active={panel === 'canvas'} onClick={() => setPanel('canvas')} />
            <ImageButton icon={Sparkles} label="Generate image panel" active={panel === 'generate'} onClick={() => setPanel('generate')} className="ml-auto" />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {panel === 'layers' && <>
              <div className="flex items-center justify-between px-3 py-2"><span className="text-[10px] text-ink-3">Top layers appear in front</span><ImageButton icon={Plus} label="Add paint layer" disabled={busy} onClick={addPaintLayer} /></div>
              <div role="list" aria-label="Image layers" className="space-y-0.5 px-1 pb-2">
                {[...image.layers].reverse().map((layer) => <div key={layer.id} role="listitem" data-layer-id={layer.id} className={`group flex items-center gap-1 rounded px-1 ${selectedId === layer.id ? 'bg-primary/10' : 'hover:bg-surface-2'}`}>
                  <ImageButton icon={layer.visible ? Eye : EyeOff} label={`${layer.visible ? 'Hide' : 'Show'} ${layer.name}`} disabled={busy} className="!h-8 !w-6 !px-0" onClick={() => { void edit([{ op: 'update-layer', layerId: layer.id, patch: { visible: !layer.visible } }]); }} />
                  <button type="button" aria-label={`Select layer ${layer.name}`} aria-pressed={selectedId === layer.id} onClick={() => setSelectedId(layer.id)} className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-line bg-surface-2 text-ink-3">{layer.kind === 'text' ? <Type size={13} /> : layer.kind === 'paint' ? <Brush size={13} /> : layer.kind === 'shape' ? <Square size={13} /> : <ImagePlus size={13} />}</span>
                    <span className="min-w-0 flex-1"><span className={`block truncate text-xs ${selectedId === layer.id ? 'text-primary' : 'text-ink'}`}>{layer.name}</span><span className="text-[9px] text-ink-3">{layer.kind} · {Math.round(layer.opacity * 100)}%</span></span>
                    {layer.locked && <Lock size={11} className="shrink-0 text-ink-3" />}
                  </button>
                </div>)}
                {!image.layers.length && <p className="px-3 py-5 text-center text-xs leading-relaxed text-ink-3">Your layers will appear here.<br />Drawing adds your first layer.</p>}
              </div>
              {selected ? <ImageLayerInspector key={selected.id} layer={selected} busy={busy} canRaise={image.layers[image.layers.length - 1].id !== selected.id} canLower={image.layers[0].id !== selected.id} onPatch={patch} onOrder={reorder} onDuplicate={duplicate} onRemove={removeLayer} />
                : image.layers.length > 0 && <p className="border-t border-line p-4 text-xs text-ink-3">Select a layer to adjust its position, appearance, and content.</p>}
            </>}
            {panel === 'canvas' && <div className="space-y-4 p-3">
              <ImageTextField key={image.id} label="Document title" value={image.title} disabled={busy} onCommit={(title) => { void edit([{ op: 'set-document', title }]); }} />
              <div className="grid grid-cols-2 gap-2"><ImageField label="Width"><input aria-label="Canvas width" type="number" min={1} max={8192} value={resizeWidth} className={fieldClass} onChange={(event) => setResizeWidth(event.target.valueAsNumber)} /></ImageField><ImageField label="Height"><input aria-label="Canvas height" type="number" min={1} max={8192} value={resizeHeight} className={fieldClass} onChange={(event) => setResizeHeight(event.target.valueAsNumber)} /></ImageField></div>
              <label className="flex items-center gap-2 text-xs text-ink-2"><input aria-label="Scale layers with canvas" type="checkbox" checked={scaleContents} onChange={(event) => setScaleContents(event.target.checked)} />Scale layers with canvas</label>
              <ImageButton label="Apply canvas size" disabled={busy || !Number.isInteger(resizeWidth) || !Number.isInteger(resizeHeight)} className="w-full border border-line" onClick={() => { void edit([{ op: scaleContents ? 'resize' : 'canvas-size', width: resizeWidth, height: resizeHeight }]); }}>Apply size</ImageButton>
              <div className="space-y-2 border-t border-line pt-3"><label className="flex items-center gap-2 text-xs text-ink-2"><input aria-label="Transparent background" type="checkbox" checked={!image.background} disabled={busy} onChange={(event) => { void edit([{ op: 'set-document', background: event.target.checked ? null : '#ffffff' }]); }} />Transparent background</label>
                {image.background && <ImageField label="Background color"><input aria-label="Background color" type="color" className={`${fieldClass} h-8 p-0.5`} value={image.background.slice(0, 7)} disabled={busy} onChange={(event) => { void edit([{ op: 'set-document', background: event.target.value }]); }} /></ImageField>}
              </div>
              <p className="text-[10px] leading-relaxed text-ink-3">Edits save automatically. Save an image project to keep editable layers and imported assets together. Export PNG for a flattened image.</p>
              <div className="border-t border-line pt-3">{deleteOpen ? <div className="space-y-2"><p className="text-xs text-ink-2">Delete this document and its stored layers?</p><div className="flex gap-2"><ImageButton label="Confirm delete image" icon={Trash2} disabled={busy} className="text-red-400" onClick={() => { void perform(async () => { await window.electronAPI.imageEditor.remove(image.id); onDocumentChange(null); setDeleteOpen(false); }); }}>Delete</ImageButton><ImageButton label="Cancel delete image" onClick={() => setDeleteOpen(false)}>Keep it</ImageButton></div></div>
                : <ImageButton icon={Trash2} label="Delete image document" className="text-ink-3" disabled={busy} onClick={() => setDeleteOpen(true)}>Delete document</ImageButton>}</div>
            </div>}
            {panel === 'generate' && (view && renderGeneration ? renderGeneration(view, acceptView) : <div className="space-y-2 p-4"><Sparkles size={20} className="text-primary" /><p className="text-sm text-ink">Generate into a layer</p><p className="text-xs leading-relaxed text-ink-3">Connect an image generator in Models to add generated artwork to this document.</p></div>)}
          </div>
        </aside>
      </div>
    </>}
    {newOpen && <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/50 p-4">
      <form role="dialog" aria-modal="true" aria-label="New image" className="w-full max-w-sm space-y-4 rounded-lg border border-line bg-surface p-5 shadow-xl" onSubmit={(event) => { event.preventDefault(); void create(); }}>
        <div className="flex items-center justify-between"><h3 className="text-sm font-medium text-ink">New image</h3><ImageButton icon={X} label="Close new image" disabled={busy} onClick={() => setNewOpen(false)} /></div>
        <ImageField label="Name"><input autoFocus aria-label="New image name" value={newTitle} className={fieldClass} onChange={(event) => setNewTitle(event.target.value)} maxLength={160} required /></ImageField>
        <div className="grid grid-cols-2 gap-3"><ImageField label="Width"><input aria-label="New image width" value={width} className={fieldClass} type="number" min={1} max={8192} required onChange={(event) => setWidth(event.target.valueAsNumber)} /></ImageField><ImageField label="Height"><input aria-label="New image height" value={height} className={fieldClass} type="number" min={1} max={8192} required onChange={(event) => setHeight(event.target.valueAsNumber)} /></ImageField></div>
        <div className="flex flex-wrap gap-1">{[{ name: 'Square', width: 1024, height: 1024 }, { name: 'Landscape', width: 1920, height: 1080 }, { name: 'Portrait', width: 1080, height: 1920 }].map((preset) => <ImageButton key={preset.name} label={`${preset.name} canvas preset`} onClick={() => { setWidth(preset.width); setHeight(preset.height); }} className="border border-line">{preset.name}</ImageButton>)}</div>
        <label className="flex items-center gap-2 text-xs text-ink-2"><input aria-label="New image transparent" type="checkbox" checked={newTransparent} onChange={(event) => setNewTransparent(event.target.checked)} />Transparent background</label>
        {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
        <button type="submit" aria-label="Create canvas" disabled={busy || !newTitle.trim()} className="h-9 w-full rounded bg-primary/15 text-xs font-medium text-primary hover:bg-primary/25 disabled:opacity-40">{busy ? 'Creating…' : 'Create canvas'}</button>
      </form>
    </div>}
  </section>;
}
