import { num, str, type ToolDef } from '../types';

const unavailable = async (): Promise<string> => {
  throw new Error('Image editing tools must run through the Antimatter application.');
};

/** These declarations are transported by MCP; the application owns the document transactions. */
export const imageEditorTools: ToolDef[] = [
  {
    name: 'image_editor_generate',
    // Attaching a layer can clear the redo stack and prune unreferenced assets.
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    description: 'Generate an image with the Image workbench’s saved model profile and add it as a new layer to the open document. ' +
      'This is text-to-image: it does not condition on existing layers. Returns a job immediately; use image_editor_generation_status for progress. ' +
      'Requires a configured image model. Existing layers remain editable. Read the image first and supply its id as expectedDocumentId; ' +
      'this is a precondition on the open image, not a selector for another document.',
    inputSchema: { type: 'object', properties: {
      expectedDocumentId: str('The document.id from image_editor_read; must still be the open image.'),
      prompt: str('Complete image description, up to 4,000 characters for Beholdd or 16,000 for hosted models.'),
      seed: num('Optional uint32 seed for Beholdd.'),
    }, required: ['expectedDocumentId', 'prompt'] },
    run: unavailable,
  },
  {
    name: 'image_editor_generation_status',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description: 'Read the configured image model profile and recent generation jobs for the image open in the workbench.',
    inputSchema: { type: 'object', properties: {} },
    run: unavailable,
  },
  {
    name: 'image_editor_cancel_generation',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    description: 'Cancel an active image generation job for the image open in the workbench.',
    inputSchema: { type: 'object', properties: { id: str('Job id from image_editor_generate or image_editor_generation_status.') }, required: ['id'] },
    run: unavailable,
  },
  {
    name: 'image_editor_read',
    // Opening the private document store can create directories or tighten their permissions.
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    description: 'Read the image open in the Image universe: canvas, revision, layers, and undo state. ' +
      'Read before editing. Coordinates are canvas pixels; layers are ordered from bottom to top. ' +
      'These tools share the person’s editable document and undo history. Results include totalLayerCount and nextOffset; ' +
      'pass nextOffset as offset to read more layers. Long text is a 320-character preview with textLength and textTruncated.',
    inputSchema: { type: 'object', properties: { offset: num('Starting layer offset, default 0.'), limit: num('Layers to read, default 16, maximum 32.') } },
    run: unavailable,
  },
  {
    name: 'image_editor_edit',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    description: 'Apply an atomic batch of edits to the open Image document at the revision returned by image_editor_read. ' +
      'Supply its document.id as expectedDocumentId, a precondition rather than a selector; switching images invalidates the call. ' +
      'A stale revision is refused; read again and reconsider the change. Locked layers cannot be painted or transformed. ' +
      'Operations: set-document {title?,background?}, add-layer {layer}, update-layer {layerId,patch}, ' +
      'remove-layer {layerId}, reorder-layer {layerId,beforeId} (null moves to top), add-stroke {layerId,stroke}, clear-layer {layerId}, ' +
      'crop {x,y,width,height}, resize {width,height}, canvas-size {width,height}. Each operation uses an "op" property. ' +
      'New layers need a unique id, name, kind, visible, locked, opacity (0..1), blendMode (normal, multiply, screen, overlay, darken, lighten), ' +
      'x,y,width,height,rotation (degrees). Shape layers add shape (rectangle or ellipse), fill, stroke, strokeWidth. ' +
      'Text layers add text,fontFamily,fontSize,color,fontWeight (normal or bold),align (left, center, right). Paint layers add sourceWidth,sourceHeight,strokes:[]. ' +
      'Each stroke has a unique id, tool (brush or eraser), color, size (0.1..2048), opacity (0..1), ' +
      'and points:[{x,y,pressure?}] in the paint layer’s intrinsic sourceWidth/sourceHeight coordinates; pressure is optional from 0 to 1. ' +
      'Colors use #rrggbb. Use a separate layer for an independent object. No filesystem paths or encoded image bytes are accepted here.',
    inputSchema: {
      type: 'object',
      properties: {
        expectedDocumentId: str('The document.id from image_editor_read; must still be the open image.'),
        revision: num('Current document revision from image_editor_read.'),
        edits: {
          type: 'array',
          description: 'One to 100 edit operations.',
          maxItems: 100,
          items: { type: 'object', properties: { op: str('Edit operation.') }, required: ['op'] },
        },
      },
      required: ['expectedDocumentId', 'revision', 'edits'],
    },
    run: unavailable,
  },
  {
    name: 'image_editor_history',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    description: 'Undo or redo one transaction in the open Image document, including edits made by the person. ' +
      'Use only when undo/redo is intended. Requires its current revision and document.id as expectedDocumentId. ' +
      'The expected id is an open-image precondition, not a document selector.',
    inputSchema: {
      type: 'object',
      properties: { expectedDocumentId: str('The document.id from image_editor_read; must still be the open image.'),
        revision: num('Current revision.'), direction: { type: 'string', enum: ['undo', 'redo'] } },
      required: ['expectedDocumentId', 'revision', 'direction'],
    },
    run: unavailable,
  },
];

export const IMAGE_EDITOR_TOOL_NAMES = imageEditorTools.map((tool) => tool.name);
