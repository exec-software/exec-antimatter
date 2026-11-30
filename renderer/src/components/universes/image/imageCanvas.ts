import type { ImageDocument, ImageLayer, ImagePoint } from '../../../../../src/api/imageEditor';

export interface ImageRectangle { x: number; y: number; width: number; height: number }
export type ImageAssetMap = ReadonlyMap<string, HTMLImageElement>;

/** The same inverse transform is used for picking and painting, including rotated layers. */
export function layerPoint(layer: ImageLayer, point: ImagePoint): ImagePoint {
  const angle = -layer.rotation * Math.PI / 180;
  const dx = point.x - layer.x - layer.width / 2;
  const dy = point.y - layer.y - layer.height / 2;
  return {
    x: dx * Math.cos(angle) - dy * Math.sin(angle) + layer.width / 2,
    y: dx * Math.sin(angle) + dy * Math.cos(angle) + layer.height / 2,
  };
}

export function pickLayer(layers: readonly ImageLayer[], point: ImagePoint): ImageLayer | null {
  for (let index = layers.length - 1; index >= 0; index--) {
    const layer = layers[index];
    if (!layer.visible || layer.locked || layer.opacity <= 0) { continue; }
    const local = layerPoint(layer, point);
    if (local.x >= 0 && local.y >= 0 && local.x <= layer.width && local.y <= layer.height) { return layer; }
  }
  return null;
}

export function dragRectangle(start: ImagePoint, end: ImagePoint): ImageRectangle {
  return { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) };
}

export function clipRectangle(rect: ImageRectangle, width: number, height: number): ImageRectangle | null {
  const x = Math.max(0, Math.round(rect.x));
  const y = Math.max(0, Math.round(rect.y));
  const right = Math.min(width, Math.round(rect.x + rect.width));
  const bottom = Math.min(height, Math.round(rect.y + rect.height));
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

// Reuse a surface per current layer. A WeakMap alone retains retired 64 MB surfaces until GC,
// which is too late during a long stroke; each preview replaces its previous layer object.
const paintCache = new Map<string, { layer: ImageLayer; surface: HTMLCanvasElement }>();

function drawPaint(layer: Extract<ImageLayer, { kind: 'paint' }>): HTMLCanvasElement {
  const cached = paintCache.get(layer.id);
  if (cached?.layer === layer) { return cached.surface; }
  const surface = cached?.surface ?? document.createElement('canvas');
  if (surface.width !== layer.sourceWidth) { surface.width = layer.sourceWidth; }
  if (surface.height !== layer.sourceHeight) { surface.height = layer.sourceHeight; }
  const context = surface.getContext('2d')!;
  context.clearRect(0, 0, surface.width, surface.height);
  for (const stroke of layer.strokes) {
    context.globalCompositeOperation = stroke.tool === 'eraser' ? 'destination-out' : 'source-over';
    context.globalAlpha = stroke.opacity;
    context.strokeStyle = stroke.color;
    context.fillStyle = stroke.color;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.lineWidth = stroke.size;
    const first = stroke.points[0];
    if (!first) { continue; }
    if (stroke.points.length === 1) {
      context.beginPath(); context.arc(first.x, first.y, stroke.size / 2, 0, Math.PI * 2); context.fill();
    } else {
      context.beginPath(); context.moveTo(first.x, first.y);
      for (const point of stroke.points.slice(1)) { context.lineTo(point.x, point.y); }
      context.stroke();
    }
  }
  paintCache.set(layer.id, { layer, surface });
  return surface;
}

export function paintDocument(canvas: HTMLCanvasElement, image: ImageDocument, assets: ImageAssetMap): void {
  const retained = new Set(image.layers.filter((layer) => layer.kind === 'paint').map((layer) => layer.id));
  for (const [id, cached] of paintCache) {
    if (!retained.has(id)) { cached.surface.width = 0; cached.surface.height = 0; paintCache.delete(id); }
  }
  if (canvas.width !== image.width) { canvas.width = image.width; }
  if (canvas.height !== image.height) { canvas.height = image.height; }
  const context = canvas.getContext('2d');
  if (!context) { throw new Error('This device cannot create an image canvas.'); }
  context.clearRect(0, 0, image.width, image.height);
  if (image.background) { context.fillStyle = image.background; context.fillRect(0, 0, image.width, image.height); }
  for (const layer of image.layers) {
    if (!layer.visible || layer.opacity === 0) { continue; }
    context.save();
    context.globalAlpha = layer.opacity;
    context.globalCompositeOperation = layer.blendMode === 'normal' ? 'source-over' : layer.blendMode;
    context.translate(layer.x + layer.width / 2, layer.y + layer.height / 2);
    context.rotate(layer.rotation * Math.PI / 180);
    context.translate(-layer.width / 2, -layer.height / 2);
    if (layer.kind === 'raster') {
      const source = assets.get(layer.assetId);
      if (source) { context.drawImage(source, 0, 0, layer.width, layer.height); }
    } else if (layer.kind === 'paint') {
      context.drawImage(drawPaint(layer), 0, 0, layer.width, layer.height);
    } else if (layer.kind === 'shape') {
      context.beginPath();
      if (layer.shape === 'ellipse') { context.ellipse(layer.width / 2, layer.height / 2, layer.width / 2, layer.height / 2, 0, 0, Math.PI * 2); }
      else { context.rect(0, 0, layer.width, layer.height); }
      if (layer.fill) { context.fillStyle = layer.fill; context.fill(); }
      if (layer.stroke && layer.strokeWidth > 0) { context.strokeStyle = layer.stroke; context.lineWidth = layer.strokeWidth; context.stroke(); }
    } else {
      context.fillStyle = layer.color;
      context.font = `${layer.fontWeight} ${layer.fontSize}px ${layer.fontFamily}`;
      context.textBaseline = 'top'; context.textAlign = layer.align;
      const x = layer.align === 'center' ? layer.width / 2 : layer.align === 'right' ? layer.width : 0;
      const lines = layer.text.split('\n');
      lines.forEach((line, index) => context.fillText(line, x, index * layer.fontSize * 1.2));
    }
    context.restore();
  }
}

export function exportImagePng(image: ImageDocument, assets: ImageAssetMap): string {
  const canvas = document.createElement('canvas');
  paintDocument(canvas, image, assets);
  const dataUrl = canvas.toDataURL('image/png');
  canvas.width = 0; canvas.height = 0;
  return dataUrl;
}
