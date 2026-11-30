import type { ImageDocumentView, ImageEdit } from '../api/imageEditor';
import type { ImageGenerationRequest, ImageGenerationState } from '../api/imageGeneration';
export { IMAGE_EDITOR_TOOL_NAMES } from '../../mcp/tools/imageEditor';

interface ImageToolDependencies {
  assertOpen(): void;
  openDocumentId(): string | null;
  read(id: string): ImageDocumentView;
  edit(id: string, revision: number, edits: ImageEdit[]): ImageDocumentView;
  undo(id: string, revision: number): ImageDocumentView;
  redo(id: string, revision: number): ImageDocumentView;
  generation?: {
    state(): ImageGenerationState;
    start(request: ImageGenerationRequest): ImageGenerationState;
    cancel(id: string): ImageGenerationState;
  };
}

export function describeImage(view: ImageDocumentView, offset = 0, limit = 16): string {
  if (!Number.isInteger(offset) || offset < 0 || offset > 128 || !Number.isInteger(limit) || limit < 1 || limit > 32) {
    throw new Error('Image layer pagination needs an offset from 0 to 128 and a limit from 1 to 32.');
  }
  const document = view.document;
  const layers: Record<string, unknown>[] = [];
  let bytes = 0;
  for (const layer of document.layers.slice(offset, offset + limit)) {
    const described = layer.kind === 'paint' ? { ...layer, strokes: undefined, strokeCount: layer.strokes.length }
      : layer.kind === 'text' ? { ...layer, text: layer.text.slice(0, 320), textLength: layer.text.length, textTruncated: layer.text.length > 320 }
        : { ...layer };
    const size = Buffer.byteLength(JSON.stringify(described));
    if (bytes + size > 20_000) { break; }
    layers.push(described);
    bytes += size;
  }
  const nextOffset = offset + layers.length < document.layers.length ? offset + layers.length : null;
  return JSON.stringify({ ...view, document: { ...document, layers }, totalLayerCount: document.layers.length, offset, nextOffset });
}

export function imageEditorToolHandler(deps: ImageToolDependencies) {
  return async (name: string, args: Record<string, unknown>): Promise<string> => {
    deps.assertOpen();
    const id = deps.openDocumentId();
    if (!id) { throw new Error('Open or create an image in the Image universe first.'); }
    if (['image_editor_edit', 'image_editor_history', 'image_editor_generate'].includes(name)
      && args.expectedDocumentId !== id) {
      throw new Error('The open image changed or its identity was not supplied. Read the image again and use its id as expectedDocumentId.');
    }
    if (name === 'image_editor_read') {
      return describeImage(deps.read(id), args.offset === undefined ? 0 : args.offset as number,
        args.limit === undefined ? 16 : args.limit as number);
    }
    if (name === 'image_editor_generation_status' || name === 'image_editor_generate' || name === 'image_editor_cancel_generation') {
      if (!deps.generation) { throw new Error('Image generation is not available in this build.'); }
      if (name === 'image_editor_generate') {
        deps.generation.start({ documentId: id, prompt: args.prompt as string, seed: args.seed as number | undefined });
      } else if (name === 'image_editor_cancel_generation') {
        const job = deps.generation.state().jobs.find((entry) => entry.id === args.id && entry.documentId === id);
        if (!job) { throw new Error('No such generation job belongs to the open image.'); }
        deps.generation.cancel(job.id);
      }
      const state = deps.generation.state();
      return JSON.stringify({ profile: state.profile, jobs: state.jobs.filter((job) => job.documentId === id) });
    }
    if (!Number.isSafeInteger(args.revision) || (args.revision as number) < 0) {
      throw new Error('Read the image first and supply its current revision.');
    }
    const revision = args.revision as number;
    if (name === 'image_editor_edit') {
      if (!Array.isArray(args.edits) || !args.edits.length || args.edits.length > 100) {
        throw new Error('Supply between 1 and 100 edits.');
      }
      return describeImage(deps.edit(id, revision, args.edits as ImageEdit[]));
    }
    if (name === 'image_editor_history') {
      if (args.direction !== 'undo' && args.direction !== 'redo') { throw new Error('Direction must be undo or redo.'); }
      return describeImage(deps[args.direction](id, revision));
    }
    throw new Error(`Unknown Image editor tool: ${name}.`);
  };
}
