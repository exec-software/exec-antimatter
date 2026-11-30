import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';
import { newImageLayer, type ImageDocument, type ImageEdit, type ImageLayer, type ImagePaintLayer, type ImagePoint, type ImageStroke } from '../../../../../src/api/imageEditor';
import { clipRectangle, dragRectangle, layerPoint, paintDocument, pickLayer, type ImageAssetMap, type ImageRectangle } from './imageCanvas';
import { ImageButton } from './ImageControls';

export type ImageTool = 'move' | 'brush' | 'eraser' | 'rectangle' | 'ellipse' | 'text' | 'select' | 'hand';
interface Gesture {
  kind: 'pan' | 'move' | 'stroke' | 'shape' | 'select';
  start: ImagePoint; end: ImagePoint; revision: number; pointerId: number;
  layer?: ImageLayer; stroke?: ImageStroke; fresh?: boolean; pan?: ImagePoint;
}

interface Props {
  image: ImageDocument; assets: ImageAssetMap; busy: boolean; tool: ImageTool;
  selectedId: string | null; onSelect: (id: string | null) => void;
  color: string; brushSize: number; brushOpacity: number; text: string;
  selection: ImageRectangle | null; onSelection: (selection: ImageRectangle | null) => void;
  onEdit: (edits: ImageEdit[], revision?: number) => Promise<unknown>;
  onError: (message: string) => void;
}

const id = () => crypto.randomUUID();

export function ImageCanvasView({ image, assets, busy, tool, selectedId, onSelect, color, brushSize, brushOpacity, text, selection, onSelection, onEdit, onError }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 1, height: 1 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const origin = { x: (size.width - image.width * zoom) / 2 + pan.x, y: (size.height - image.height * zoom) / 2 + pan.y };
  const viewport = useRef({ origin, zoom, pan });
  viewport.current = { origin, zoom, pan };
  const fit = () => {
    setZoom(Math.max(0.02, Math.min(1, (size.width - 64) / image.width, (size.height - 64) / image.height)));
    setPan({ x: 0, y: 0 });
  };
  useLayoutEffect(() => {
    if (!stage.current) { return; }
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { fit(); }, [image.id, image.width, image.height, size.width, size.height]);
  useEffect(() => {
    gestureRef.current = null; setGesture(null); onSelection(null);
  }, [image.id]);
  useEffect(() => {
    const element = stage.current;
    if (!element) { return; }
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const current = viewport.current;
      if (event.ctrlKey || event.metaKey) {
        const bounds = element.getBoundingClientRect();
        const pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
        const next = Math.min(8, Math.max(0.02, current.zoom * Math.exp(-event.deltaY * 0.005)));
        const world = { x: (pointer.x - current.origin.x) / current.zoom, y: (pointer.y - current.origin.y) / current.zoom };
        setZoom(next);
        setPan({ x: pointer.x - world.x * next - (bounds.width - image.width * next) / 2,
          y: pointer.y - world.y * next - (bounds.height - image.height * next) / 2 });
      } else { setPan({ x: current.pan.x - event.deltaX, y: current.pan.y - event.deltaY }); }
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [image.width, image.height]);
  const point = (event: React.PointerEvent): ImagePoint => {
    const bounds = stage.current!.getBoundingClientRect();
    return { x: (event.clientX - bounds.left - origin.x) / zoom, y: (event.clientY - bounds.top - origin.y) / zoom };
  };
  const strokePoint = (layer: ImagePaintLayer, position: ImagePoint): ImagePoint => {
    const local = layerPoint(layer, position);
    return { x: local.x * layer.sourceWidth / layer.width, y: local.y * layer.sourceHeight / layer.height };
  };
  const setActiveGesture = (next: Gesture | null) => { gestureRef.current = next; setGesture(next); };
  let preview = image;
  if (gesture?.kind === 'move' && gesture.layer) {
    preview = { ...image, layers: image.layers.map((layer) => layer.id === gesture.layer!.id
      ? { ...layer, x: gesture.layer!.x + gesture.end.x - gesture.start.x, y: gesture.layer!.y + gesture.end.y - gesture.start.y } : layer) };
  } else if (gesture?.kind === 'stroke' && gesture.layer?.kind === 'paint' && gesture.stroke) {
    const painted = { ...gesture.layer, strokes: [...gesture.layer.strokes, gesture.stroke] };
    preview = { ...image, layers: gesture.fresh ? [...image.layers, painted] : image.layers.map((layer) => layer.id === painted.id ? painted : layer) };
  } else if (gesture?.kind === 'shape' && gesture.layer) {
    const rect = dragRectangle(gesture.start, gesture.end);
    preview = { ...image, layers: [...image.layers, { ...gesture.layer, ...rect, width: Math.max(0.1, rect.width), height: Math.max(0.1, rect.height) }] };
  }
  useEffect(() => {
    if (canvas.current) { paintDocument(canvas.current, preview, assets); }
  }, [preview, assets]);
  const selected = preview.layers.find((layer) => layer.id === selectedId);
  const marquee = gesture?.kind === 'select' ? clipRectangle(dragRectangle(gesture.start, gesture.end), image.width, image.height) : selection;

  const startGesture = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.button !== 1) { return; }
    if (gestureRef.current || busy) { return; }
    event.preventDefault(); event.currentTarget.focus();
    const position = point(event);
    const next: Gesture = { kind: 'select', start: position, end: position, revision: image.revision, pointerId: event.pointerId };
    if (tool === 'hand' || spaceDown || event.button === 1) {
      next.kind = 'pan'; next.start = { x: event.clientX, y: event.clientY }; next.pan = pan;
    } else if (tool === 'move') {
      const layer = pickLayer(image.layers, position);
      onSelect(layer?.id ?? null);
      if (!layer) { return; }
      next.kind = 'move'; next.layer = layer;
    } else if (tool === 'brush' || tool === 'eraser') {
      const current = image.layers.find((layer) => layer.id === selectedId);
      if (current?.locked) { onError('Unlock the selected layer before painting.'); return; }
      if (tool === 'eraser' && current?.kind !== 'paint') { onError('Select a paint layer to erase brush strokes. Imported images remain intact.'); return; }
      const paint = current?.kind === 'paint' ? current : newImageLayer('paint', id(), image.width, image.height) as ImagePaintLayer;
      if (!paint.visible) { onError('Show this layer before painting.'); return; }
      next.kind = 'stroke'; next.layer = paint; next.fresh = current?.id !== paint.id;
      next.stroke = { id: id(), tool, color, size: brushSize, opacity: brushOpacity, points: [strokePoint(paint, position)] };
      onSelect(paint.id);
    } else if (tool === 'rectangle' || tool === 'ellipse') {
      next.kind = 'shape';
      const layer = newImageLayer('shape', id(), 1, 1);
      if (layer.kind !== 'shape') { return; }
      next.layer = { ...layer, shape: tool, fill: color, stroke: null, strokeWidth: 0, name: tool === 'ellipse' ? 'Ellipse' : 'Rectangle' };
      onSelect(layer.id);
    } else if (tool === 'text') {
      const layer = newImageLayer('text', id(), Math.min(image.width, 600), 80);
      if (layer.kind !== 'text') { return; }
      onSelect(layer.id);
      void onEdit([{ op: 'add-layer', layer: { ...layer, x: position.x, y: position.y, text: text || 'Your text', color, fontSize: 48, name: (text || 'Your text').slice(0, 40) } }], image.revision);
      return;
    } else { onSelection(null); }
    event.currentTarget.setPointerCapture(event.pointerId);
    setActiveGesture(next);
  };
  const moveGesture = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = gestureRef.current;
    if (!current || current.pointerId !== event.pointerId) { return; }
    if (current.kind === 'pan') {
      setPan({ x: current.pan!.x + event.clientX - current.start.x, y: current.pan!.y + event.clientY - current.start.y }); return;
    }
    const position = point(event);
    if (current.kind === 'stroke' && current.layer?.kind === 'paint' && current.stroke) {
      const local = strokePoint(current.layer, position);
      const last = current.stroke.points[current.stroke.points.length - 1];
      if (Math.hypot(local.x - last.x, local.y - last.y) < 0.5 || current.stroke.points.length >= 20_000) { return; }
      setActiveGesture({ ...current, end: position, stroke: { ...current.stroke, points: [...current.stroke.points, local] } });
    } else { setActiveGesture({ ...current, end: position }); }
  };
  const finishGesture = (event: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const current = gestureRef.current;
    if (!current || current.pointerId !== event.pointerId) { return; }
    setActiveGesture(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) { event.currentTarget.releasePointerCapture(event.pointerId); }
    if (cancelled) { return; }
    if (current.kind === 'select') { onSelection(clipRectangle(dragRectangle(current.start, current.end), image.width, image.height)); }
    else if (current.kind === 'move' && current.layer && (current.end.x !== current.start.x || current.end.y !== current.start.y)) {
      void onEdit([{ op: 'update-layer', layerId: current.layer.id, patch: { x: current.layer.x + current.end.x - current.start.x, y: current.layer.y + current.end.y - current.start.y } }], current.revision);
    } else if (current.kind === 'stroke' && current.layer?.kind === 'paint' && current.stroke) {
      void onEdit(current.fresh ? [{ op: 'add-layer', layer: { ...current.layer, strokes: [current.stroke] } }]
        : [{ op: 'add-stroke', layerId: current.layer.id, stroke: current.stroke }], current.revision);
    } else if (current.kind === 'shape' && current.layer) {
      const rect = dragRectangle(current.start, current.end);
      if (rect.width >= 1 && rect.height >= 1) { void onEdit([{ op: 'add-layer', layer: { ...current.layer, ...rect } }], current.revision); }
    }
  };

  return <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-0">
    <div ref={stage} role="application" aria-label="Image canvas" tabIndex={0}
      className="relative min-h-0 flex-1 overflow-hidden outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary/30"
      style={{ touchAction: 'none', cursor: busy ? 'progress' : tool === 'hand' || spaceDown ? 'grab' : tool === 'move' ? 'default' : 'crosshair' }}
      onPointerDown={startGesture} onPointerMove={moveGesture} onPointerUp={(event) => finishGesture(event)} onPointerCancel={(event) => finishGesture(event, true)}
      onKeyDown={(event) => { if (event.code === 'Space') { event.preventDefault(); setSpaceDown(true); } if (event.key === 'Escape') { setActiveGesture(null); onSelection(null); } }}
      onKeyUp={(event) => { if (event.code === 'Space') { setSpaceDown(false); } }} onBlur={() => setSpaceDown(false)}>
      <div aria-hidden="true" className="pointer-events-none absolute shadow-xl" style={{ left: origin.x, top: origin.y, width: image.width, height: image.height, transform: `scale(${zoom})`, transformOrigin: '0 0', backgroundColor: '#eee', backgroundImage: 'conic-gradient(#d5d5d5 25%, transparent 0 50%, #d5d5d5 0 75%, transparent 0)', backgroundSize: '16px 16px' }}>
        <canvas ref={canvas} data-image-canvas="true" style={{ display: 'block' }} />
        {selected?.visible && tool === 'move' && <div data-image-selection="true" style={{ position: 'absolute', left: selected.x, top: selected.y, width: selected.width, height: selected.height, transform: `rotate(${selected.rotation}deg)`, outline: `${1 / zoom}px solid var(--ds-primary-color, #a3a3ff)`, outlineOffset: 0 }} />}
        {marquee && <div style={{ position: 'absolute', ...{ left: marquee.x, top: marquee.y, width: marquee.width, height: marquee.height }, border: `${1 / zoom}px dashed #fff`, outline: `${1 / zoom}px dashed #111`, boxSizing: 'border-box' }} />}
      </div>
      {!image.layers.length && <div className="pointer-events-none absolute bottom-5 left-0 right-0 text-center text-xs text-ink-3">Choose a tool, import an image, or generate a starting point.</div>}
    </div>
    <div className="flex h-9 shrink-0 items-center gap-2 border-t border-line bg-surface px-3 text-[10px] text-ink-3">
      <span>{image.width} × {image.height} px</span><span className="hidden sm:inline">· {image.layers.length} layers</span>
      {selection && <span className="truncate">· Selection {selection.width} × {selection.height}</span>}
      <div className="ml-auto flex items-center gap-0.5">
        <ImageButton icon={Minus} label="Zoom out" onClick={() => setZoom((value) => Math.max(0.02, value / 1.25))} />
        <button type="button" aria-label="Actual size" title="Actual size" className="w-12 text-center tabular-nums hover:text-ink" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>{Math.round(zoom * 100)}%</button>
        <ImageButton icon={Plus} label="Zoom in" onClick={() => setZoom((value) => Math.min(8, value * 1.25))} />
        <ImageButton icon={Maximize} label="Fit canvas" onClick={fit} />
      </div>
    </div>
  </div>;
}
