/** Layered Image documents shared by the canvas, persistence, and agent tools. */
export const IMAGE_MAX_EDGE = 8192;
export const IMAGE_MAX_PIXELS = 16_777_216;
/** Bounds simultaneous decoded raster images and paint surfaces, not only the final canvas. */
export const IMAGE_DOCUMENT_PIXEL_LIMIT = 67_108_864;
export const IMAGE_LAYER_LIMIT = 128;
export const IMAGE_STROKE_LIMIT = 2048;
export const IMAGE_POINT_LIMIT = 250_000;
export const IMAGE_ASSET_BYTES = 16 * 1024 * 1024;
export const IMAGE_DOCUMENT_BYTES = 8 * 1024 * 1024;
export const IMAGE_BLEND_MODES = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten'] as const;
export type ImageBlendMode = typeof IMAGE_BLEND_MODES[number];
export type ImageLayerKind = 'raster' | 'paint' | 'text' | 'shape';

export interface ImagePoint { x: number; y: number; pressure?: number }
export interface ImageStroke {
  id: string;
  tool: 'brush' | 'eraser';
  color: string;
  size: number;
  opacity: number;
  points: ImagePoint[];
}
export interface ImageLayerBase {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blendMode: ImageBlendMode;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Degrees clockwise, around the layer center. */
  rotation: number;
}
export interface ImageRasterLayer extends ImageLayerBase {
  kind: 'raster';
  assetId: string;
  sourceWidth: number;
  sourceHeight: number;
}
export interface ImagePaintLayer extends ImageLayerBase {
  kind: 'paint';
  /** Stroke coordinates stay in this intrinsic space when a layer is resized. */
  sourceWidth: number;
  sourceHeight: number;
  strokes: ImageStroke[];
}
export interface ImageTextLayer extends ImageLayerBase {
  kind: 'text';
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: 'normal' | 'bold';
  color: string;
  align: 'left' | 'center' | 'right';
}
export interface ImageShapeLayer extends ImageLayerBase {
  kind: 'shape';
  shape: 'rectangle' | 'ellipse';
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
}
export type ImageLayer = ImageRasterLayer | ImagePaintLayer | ImageTextLayer | ImageShapeLayer;
export type ImageLayerPatch = Partial<Omit<ImageLayerBase, 'id'> & {
  text: string; fontFamily: string; fontSize: number; fontWeight: 'normal' | 'bold';
  color: string; align: 'left' | 'center' | 'right';
  shape: 'rectangle' | 'ellipse'; fill: string | null; stroke: string | null; strokeWidth: number;
}>;
export interface ImageDocument {
  version: 1;
  id: string;
  revision: number;
  title: string;
  width: number;
  height: number;
  background: string | null;
  /** Paint order: the first layer is at the bottom. */
  layers: ImageLayer[];
  createdAt: string;
  updatedAt: string;
}
export interface ImageDocumentSummary {
  id: string; title: string; width: number; height: number; layerCount: number; updatedAt: string;
}
export interface ImageDocumentView { document: ImageDocument; canUndo: boolean; canRedo: boolean }
export interface ImageCreateOptions { title?: string; width?: number; height?: number; background?: string | null }
export interface ImageRasterImport { name: string; dataUrl: string }
export type ImageEdit =
  | { op: 'set-document'; title?: string; background?: string | null }
  | { op: 'add-layer'; layer: ImageLayer; beforeId?: string | null }
  | { op: 'update-layer'; layerId: string; patch: ImageLayerPatch }
  | { op: 'remove-layer'; layerId: string }
  | { op: 'reorder-layer'; layerId: string; beforeId: string | null }
  | { op: 'add-stroke'; layerId: string; stroke: ImageStroke }
  | { op: 'clear-layer'; layerId: string }
  | { op: 'crop'; x: number; y: number; width: number; height: number }
  /** Resize scales every layer; canvas-size changes only the canvas boundary. */
  | { op: 'resize'; width: number; height: number }
  | { op: 'canvas-size'; width: number; height: number };

export interface ImageEditorAPI {
  list(): Promise<ImageDocumentSummary[]>;
  create(options: ImageCreateOptions): Promise<ImageDocumentView>;
  read(documentId: string): Promise<ImageDocumentView>;
  edit(documentId: string, revision: number, edits: ImageEdit[]): Promise<ImageDocumentView>;
  undo(documentId: string, revision: number): Promise<ImageDocumentView>;
  redo(documentId: string, revision: number): Promise<ImageDocumentView>;
  remove(documentId: string): Promise<ImageDocumentSummary[]>;
  importRaster(documentId: string, revision: number, image: ImageRasterImport): Promise<ImageDocumentView>;
  readAsset(documentId: string, assetId: string): Promise<string>;
  importDocument(json: string): Promise<ImageDocumentView>;
  exportDocument(documentId: string): Promise<string>;
  chooseRaster(documentId: string, revision: number): Promise<ImageDocumentView | null>;
  importProject(): Promise<ImageDocumentView | null>;
  exportProject(documentId: string): Promise<boolean>;
  exportPng(name: string, dataUrl: string): Promise<boolean>;
  onChanged(callback: (event: { documentId: string | null }) => void): () => void;
}

function record(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) { throw new Error(`${name} must be an object.`); }
  return value as Record<string, unknown>;
}
function text(value: unknown, name: string, limit: number, empty = false): string {
  if (typeof value !== 'string' || value.length > limit || (!empty && !value.trim())) {
    throw new Error(`${name} must be ${empty ? 'text' : 'nonempty text'} of at most ${limit} characters.`);
  }
  return value;
}
function number(value: unknown, name: string, minimum: number, maximum: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum
    || (integer && !Number.isInteger(value))) {
    throw new Error(`${name} must be ${integer ? 'a whole number' : 'a number'} from ${minimum} to ${maximum}.`);
  }
  return value;
}
function member<T extends string>(value: unknown, name: string, values: readonly T[]): T {
  if (!values.includes(value as T)) { throw new Error(`${name} must be one of ${values.join(', ')}.`); }
  return value as T;
}
function flag(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') { throw new Error(`${name} must be true or false.`); }
  return value;
}
export function imageId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(value)) {
    throw new Error('Invalid image document, layer, or stroke id.');
  }
  return value;
}
export function imageAssetId(value: unknown): string {
  if (typeof value !== 'string' || !/^asset-[a-f0-9]{64}\.(png|jpg)$/.test(value)) {
    throw new Error('Invalid image asset id. Use an owned PNG or JPEG asset.');
  }
  return value;
}
export function imageColor(value: unknown, nullable = false): string | null {
  if (nullable && value === null) { return null; }
  if (typeof value !== 'string' || !/^#[a-fA-F0-9]{6}([a-fA-F0-9]{2})?$/.test(value)) {
    throw new Error('Colors must use #rrggbb or #rrggbbaa.');
  }
  return value.toLowerCase();
}
export function imageSize(width: unknown, height: unknown): { width: number; height: number } {
  const w = number(width, 'Width', 1, IMAGE_MAX_EDGE, true);
  const h = number(height, 'Height', 1, IMAGE_MAX_EDGE, true);
  if (w * h > IMAGE_MAX_PIXELS) { throw new Error('The image exceeds the 16 megapixel canvas limit.'); }
  return { width: w, height: h };
}
export function validateImageStroke(value: unknown): ImageStroke {
  const source = record(value, 'Stroke');
  if (!Array.isArray(source.points) || source.points.length < 1 || source.points.length > 20_000) {
    throw new Error('A stroke needs between 1 and 20,000 points.');
  }
  return {
    id: imageId(source.id), tool: member(source.tool, 'Stroke tool', ['brush', 'eraser']),
    color: imageColor(source.color)!, size: number(source.size, 'Brush size', 0.1, 2048),
    opacity: number(source.opacity, 'Brush opacity', 0, 1),
    points: source.points.map((value) => {
      const point = record(value, 'Stroke point');
      return { x: number(point.x, 'Point x', -100_000, 100_000), y: number(point.y, 'Point y', -100_000, 100_000),
        ...(point.pressure === undefined ? {} : { pressure: number(point.pressure, 'Pressure', 0, 1) }) };
    }),
  };
}
export function validateImageLayer(value: unknown): ImageLayer {
  const source = record(value, 'Layer');
  const base: ImageLayerBase = {
    id: imageId(source.id), name: text(source.name, 'Layer name', 160),
    visible: flag(source.visible, 'Layer visibility'), locked: flag(source.locked, 'Layer lock'),
    opacity: number(source.opacity, 'Layer opacity', 0, 1),
    blendMode: member(source.blendMode, 'Blend mode', IMAGE_BLEND_MODES),
    x: number(source.x, 'Layer x', -100_000, 100_000), y: number(source.y, 'Layer y', -100_000, 100_000),
    width: number(source.width, 'Layer width', 0.1, 100_000),
    height: number(source.height, 'Layer height', 0.1, 100_000),
    rotation: number(source.rotation, 'Layer rotation', -360_000, 360_000),
  };
  switch (source.kind) {
    case 'raster': {
      const dimensions = imageSize(source.sourceWidth, source.sourceHeight);
      return { ...base, kind: 'raster', assetId: imageAssetId(source.assetId),
        sourceWidth: dimensions.width, sourceHeight: dimensions.height };
    }
    case 'paint': {
      const dimensions = imageSize(source.sourceWidth, source.sourceHeight);
      if (!Array.isArray(source.strokes) || source.strokes.length > IMAGE_STROKE_LIMIT) {
        throw new Error(`A paint layer can contain at most ${IMAGE_STROKE_LIMIT} strokes.`);
      }
      const strokes = source.strokes.map(validateImageStroke);
      if (new Set(strokes.map((stroke) => stroke.id)).size !== strokes.length) { throw new Error('Stroke ids must be unique.'); }
      return { ...base, kind: 'paint', sourceWidth: dimensions.width, sourceHeight: dimensions.height, strokes };
    }
    case 'text':
      return { ...base, kind: 'text', text: text(source.text, 'Text', 16_000, true),
        fontFamily: text(source.fontFamily, 'Font family', 120), fontSize: number(source.fontSize, 'Font size', 1, 2048),
        fontWeight: member(source.fontWeight, 'Font weight', ['normal', 'bold']), color: imageColor(source.color)!,
        align: member(source.align, 'Text alignment', ['left', 'center', 'right']) };
    case 'shape':
      return { ...base, kind: 'shape', shape: member(source.shape, 'Shape', ['rectangle', 'ellipse']),
        fill: imageColor(source.fill, true), stroke: imageColor(source.stroke, true),
        strokeWidth: number(source.strokeWidth, 'Stroke width', 0, 2048) };
    default: throw new Error('Unsupported image layer kind.');
  }
}
export function validateImageDocument(value: unknown): ImageDocument {
  const source = record(value, 'Image document');
  if (source.version !== 1) { throw new Error('Unsupported image document version.'); }
  if (!Array.isArray(source.layers) || source.layers.length > IMAGE_LAYER_LIMIT) {
    throw new Error(`An image can contain at most ${IMAGE_LAYER_LIMIT} layers.`);
  }
  const layers = source.layers.map(validateImageLayer);
  if (new Set(layers.map((layer) => layer.id)).size !== layers.length) { throw new Error('Layer ids must be unique.'); }
  const pointCount = layers.reduce((sum, layer) => sum + (layer.kind === 'paint'
    ? layer.strokes.reduce((count, stroke) => count + stroke.points.length, 0) : 0), 0);
  if (pointCount > IMAGE_POINT_LIMIT) { throw new Error('This document has reached its brush point limit.'); }
  const pixels = layers.reduce((sum, layer) => sum + (layer.kind === 'paint' || layer.kind === 'raster'
    ? layer.sourceWidth * layer.sourceHeight : 0), 0);
  if (pixels > IMAGE_DOCUMENT_PIXEL_LIMIT) { throw new Error('The image layers exceed the combined 64 megapixel memory limit.'); }
  return {
    version: 1, id: imageId(source.id), revision: number(source.revision, 'Revision', 0, Number.MAX_SAFE_INTEGER, true),
    title: text(source.title, 'Document title', 160), ...imageSize(source.width, source.height),
    background: imageColor(source.background, true), layers,
    createdAt: text(source.createdAt, 'Creation date', 64), updatedAt: text(source.updatedAt, 'Update date', 64),
  };
}

export function newImageLayer(kind: Exclude<ImageLayerKind, 'raster'>, id: string, width: number, height: number): ImageLayer {
  const dimensions = imageSize(width, height);
  const base: ImageLayerBase = { id: imageId(id), name: kind === 'paint' ? 'Paint layer' : kind === 'text' ? 'Text' : 'Shape',
    visible: true, locked: false, opacity: 1, blendMode: 'normal', x: 0, y: 0, ...dimensions, rotation: 0 };
  if (kind === 'paint') { return { ...base, kind, sourceWidth: width, sourceHeight: height, strokes: [] }; }
  if (kind === 'text') {
    return { ...base, kind, text: 'Your text', fontFamily: 'sans-serif', fontSize: 48, fontWeight: 'normal',
      color: '#ffffff', align: 'left' };
  }
  return { ...base, kind, shape: 'rectangle', fill: '#7c6ef6', stroke: null, strokeWidth: 0 };
}
export function emptyImageDocument(id: string, options: ImageCreateOptions = {}): ImageDocument {
  const dimensions = imageSize(options.width ?? 1024, options.height ?? 1024);
  const now = new Date().toISOString();
  return validateImageDocument({ version: 1, id, revision: 0, title: options.title?.trim() || 'Untitled image',
    ...dimensions, background: options.background === undefined ? null : options.background,
    layers: [newImageLayer('paint', 'layer-1', dimensions.width, dimensions.height)], createdAt: now, updatedAt: now });
}
export function summarizeImageDocument(document: ImageDocument): ImageDocumentSummary {
  return { id: document.id, title: document.title, width: document.width, height: document.height,
    layerCount: document.layers.length, updatedAt: document.updatedAt };
}

/** Atomic edit batches are fully validated before the store writes anything. */
export function applyImageEdits(document: ImageDocument, edits: readonly ImageEdit[]): ImageDocument {
  if (!Array.isArray(edits) || edits.length < 1 || edits.length > 256) {
    throw new Error('An image edit batch must contain between 1 and 256 operations.');
  }
  const next = validateImageDocument(document);
  const layerFor = (id: string, allowLocked = false): ImageLayer => {
    const layer = next.layers.find((entry) => entry.id === imageId(id));
    if (!layer) { throw new Error('That layer no longer exists.'); }
    if (layer.locked && !allowLocked) { throw new Error('Unlock this layer before editing it.'); }
    return layer;
  };
  for (const raw of edits) {
    const edit = record(raw, 'Edit') as unknown as ImageEdit;
    switch (edit.op) {
      case 'set-document':
        if (edit.title !== undefined) { next.title = text(edit.title, 'Document title', 160); }
        if (edit.background !== undefined) { next.background = imageColor(edit.background, true); }
        break;
      case 'add-layer': {
        const layer = validateImageLayer(edit.layer);
        if (next.layers.some((entry) => entry.id === layer.id)) { throw new Error('That layer id already exists.'); }
        if (next.layers.length >= IMAGE_LAYER_LIMIT) { throw new Error('This document has reached its layer limit.'); }
        const before = edit.beforeId == null ? next.layers.length : next.layers.indexOf(layerFor(edit.beforeId, true));
        next.layers.splice(before, 0, layer);
        break;
      }
      case 'update-layer': {
        const previous = layerFor(edit.layerId, true);
        const patch = record(edit.patch, 'Layer patch');
        const common = ['name', 'visible', 'locked', 'opacity', 'blendMode', 'x', 'y', 'width', 'height', 'rotation'];
        const fields = previous.kind === 'text' ? [...common, 'text', 'fontFamily', 'fontSize', 'fontWeight', 'color', 'align']
          : previous.kind === 'shape' ? [...common, 'shape', 'fill', 'stroke', 'strokeWidth'] : common;
        if (Object.keys(patch).some((key) => !fields.includes(key))) { throw new Error('The layer patch contains unsupported fields.'); }
        if (previous.locked && Object.keys(patch).some((key) => key !== 'locked' && key !== 'visible')) {
          throw new Error('Unlock this layer before editing it.');
        }
        next.layers[next.layers.indexOf(previous)] = validateImageLayer({ ...previous, ...patch });
        break;
      }
      case 'remove-layer': {
        const layer = layerFor(edit.layerId);
        next.layers.splice(next.layers.indexOf(layer), 1);
        break;
      }
      case 'reorder-layer': {
        const layer = layerFor(edit.layerId);
        if (edit.beforeId === layer.id) { break; }
        const before = edit.beforeId === null ? null : layerFor(edit.beforeId, true);
        next.layers.splice(next.layers.indexOf(layer), 1);
        next.layers.splice(before ? next.layers.indexOf(before) : next.layers.length, 0, layer);
        break;
      }
      case 'add-stroke': {
        const layer = layerFor(edit.layerId);
        if (layer.kind !== 'paint') { throw new Error('Brush and eraser strokes require a paint layer.'); }
        const stroke = validateImageStroke(edit.stroke);
        if (layer.strokes.some((entry) => entry.id === stroke.id)) { throw new Error('That stroke id already exists.'); }
        layer.strokes.push(stroke);
        break;
      }
      case 'clear-layer': {
        const layer = layerFor(edit.layerId);
        if (layer.kind !== 'paint') { throw new Error('Only paint layers can be cleared.'); }
        layer.strokes = [];
        break;
      }
      case 'crop': {
        const dimensions = imageSize(edit.width, edit.height);
        const x = number(edit.x, 'Crop x', 0, next.width - dimensions.width, true);
        const y = number(edit.y, 'Crop y', 0, next.height - dimensions.height, true);
        for (const layer of next.layers) { layer.x -= x; layer.y -= y; }
        Object.assign(next, dimensions);
        break;
      }
      case 'resize': {
        const dimensions = imageSize(edit.width, edit.height);
        const scaleX = dimensions.width / next.width;
        const scaleY = dimensions.height / next.height;
        if (Math.abs(scaleX - scaleY) > 0.000001 && next.layers.some((layer) => layer.rotation % 180 !== 0)) {
          throw new Error('Keep the aspect ratio when resizing rotated layers.');
        }
        for (const layer of next.layers) {
          layer.x *= scaleX; layer.y *= scaleY; layer.width *= scaleX; layer.height *= scaleY;
          if (layer.kind === 'text') { layer.fontSize *= scaleY; }
          if (layer.kind === 'shape') { layer.strokeWidth *= Math.sqrt(scaleX * scaleY); }
        }
        Object.assign(next, dimensions);
        break;
      }
      case 'canvas-size': Object.assign(next, imageSize(edit.width, edit.height)); break;
      default: throw new Error('Unsupported image edit operation.');
    }
  }
  next.revision += 1;
  next.updatedAt = new Date().toISOString();
  return validateImageDocument(next);
}
