import { ArrowDown, ArrowUp, Copy, Eye, EyeOff, Lock, Trash2, Unlock } from 'lucide-react';
import type { ImageLayer, ImageLayerPatch } from '../../../../../src/api/imageEditor';
import { fieldClass, ImageButton, ImageField, ImageTextField, NumericField } from './ImageControls';

export function ImageLayerInspector({ layer, busy, canRaise, canLower, onPatch, onOrder, onDuplicate, onRemove }: {
  layer: ImageLayer; busy: boolean; canRaise: boolean; canLower: boolean;
  onPatch: (patch: ImageLayerPatch) => void;
  onOrder: (direction: -1 | 1) => void; onDuplicate: () => void; onRemove: () => void;
}) {
  const locked = busy || layer.locked;
  return <div className="space-y-3 border-t border-line p-3" aria-label="Layer properties">
    <div className="flex items-center gap-1">
      <span className="mr-auto text-[10px] font-medium uppercase tracking-wider text-ink-3">{layer.kind} layer</span>
      <ImageButton icon={layer.visible ? Eye : EyeOff} label={layer.visible ? 'Hide selected layer' : 'Show selected layer'} disabled={busy} onClick={() => onPatch({ visible: !layer.visible })} />
      <ImageButton icon={layer.locked ? Lock : Unlock} label={layer.locked ? 'Unlock selected layer' : 'Lock selected layer'} disabled={busy} onClick={() => onPatch({ locked: !layer.locked })} />
    </div>
    <ImageTextField label="Layer name" value={layer.name} disabled={locked} onCommit={(name) => onPatch({ name })} />
    <div className="grid grid-cols-2 gap-2">
      <NumericField label="Layer X" value={layer.x} disabled={locked} onCommit={(x) => onPatch({ x })} />
      <NumericField label="Layer Y" value={layer.y} disabled={locked} onCommit={(y) => onPatch({ y })} />
      <NumericField label="Layer width" value={layer.width} min={1} max={32768} disabled={locked} onCommit={(width) => onPatch({ width })} />
      <NumericField label="Layer height" value={layer.height} min={1} max={32768} disabled={locked} onCommit={(height) => onPatch({ height })} />
      <NumericField label="Rotation" value={layer.rotation} min={-360} max={360} disabled={locked} onCommit={(rotation) => onPatch({ rotation })} />
      <NumericField label="Opacity %" value={layer.opacity * 100} min={0} max={100} disabled={locked} onCommit={(opacity) => onPatch({ opacity: opacity / 100 })} />
    </div>
    <ImageField label="Blend mode"><select aria-label="Blend mode" value={layer.blendMode} disabled={locked} className={fieldClass}
      onChange={(event) => onPatch({ blendMode: event.target.value as ImageLayer['blendMode'] })}>
      {['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten'].map((mode) => <option key={mode} value={mode}>{mode[0].toUpperCase() + mode.slice(1)}</option>)}
    </select></ImageField>
    {layer.kind === 'text' && <>
      <ImageTextField label="Layer text" value={layer.text} disabled={locked} multiline allowEmpty maxLength={16000} onCommit={(text) => onPatch({ text })} />
      <div className="grid grid-cols-2 gap-2">
        <NumericField label="Font size" value={layer.fontSize} min={1} max={1024} disabled={locked} onCommit={(fontSize) => onPatch({ fontSize })} />
        <ImageField label="Text color"><input aria-label="Text color" type="color" className={`${fieldClass} h-8 p-0.5`} value={layer.color} disabled={locked} onChange={(event) => onPatch({ color: event.target.value })} /></ImageField>
      </div>
      <ImageField label="Font"><select aria-label="Font" value={layer.fontFamily} className={fieldClass} disabled={locked} onChange={(event) => onPatch({ fontFamily: event.target.value })}>
        <option value="sans-serif">Sans serif</option><option value="serif">Serif</option><option value="monospace">Monospace</option>
      </select></ImageField>
      <div className="grid grid-cols-2 gap-2">
        <ImageField label="Weight"><select aria-label="Font weight" value={layer.fontWeight} className={fieldClass} disabled={locked} onChange={(event) => onPatch({ fontWeight: event.target.value as 'normal' | 'bold' })}>
          <option value="normal">Regular</option><option value="bold">Bold</option>
        </select></ImageField>
        <ImageField label="Alignment"><select aria-label="Text alignment" value={layer.align} className={fieldClass} disabled={locked} onChange={(event) => onPatch({ align: event.target.value as 'left' | 'center' | 'right' })}>
          <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
        </select></ImageField>
      </div>
    </>}
    {layer.kind === 'shape' && <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <ImageField label="Fill color"><input aria-label="Fill color" type="color" className={`${fieldClass} h-8 p-0.5`} value={layer.fill ?? '#ffffff'} disabled={locked} onChange={(event) => onPatch({ fill: event.target.value })} /></ImageField>
        <ImageField label="Outline color"><input aria-label="Outline color" type="color" className={`${fieldClass} h-8 p-0.5`} value={layer.stroke ?? '#000000'} disabled={locked} onChange={(event) => onPatch({ stroke: event.target.value })} /></ImageField>
      </div>
      <label className="flex items-center gap-2 text-xs text-ink-2"><input type="checkbox" aria-label="Shape fill" checked={!!layer.fill} disabled={locked} onChange={(event) => onPatch({ fill: event.target.checked ? '#ffffff' : null })} />Fill</label>
      <NumericField label="Outline width" value={layer.strokeWidth} min={0} max={512} disabled={locked} onCommit={(strokeWidth) => onPatch({ strokeWidth })} />
    </div>}
    <div className="flex gap-1 border-t border-line pt-2">
      <ImageButton icon={ArrowUp} label="Raise layer" disabled={locked || !canRaise} onClick={() => onOrder(1)} />
      <ImageButton icon={ArrowDown} label="Lower layer" disabled={locked || !canLower} onClick={() => onOrder(-1)} />
      <ImageButton icon={Copy} label="Duplicate layer" disabled={busy} onClick={onDuplicate} />
      <ImageButton icon={Trash2} label="Delete layer" disabled={locked} onClick={onRemove} className="ml-auto hover:text-red-400" />
    </div>
  </div>;
}
