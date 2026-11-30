import type { AudioDocumentView, AudioEdit } from '../api/audioEditor';
import type { AudioGenerationRequest, AudioGenerationState } from '../api/audioGeneration';
export { AUDIO_EDITOR_TOOL_NAMES } from '../../mcp/tools/audioEditor';

interface Dependencies {
  assertOpen(): void;
  openDocumentId(): string | null;
  read(id: string): AudioDocumentView;
  edit(id: string, revision: number, edits: AudioEdit[]): AudioDocumentView;
  undo(id: string, revision: number): AudioDocumentView;
  redo(id: string, revision: number): AudioDocumentView;
  generation: {
    state(): AudioGenerationState;
    start(request: AudioGenerationRequest): AudioGenerationState;
    cancel(id: string): AudioGenerationState;
  };
}
export function describeAudio(view: AudioDocumentView, offset = 0, limit = 16): string {
  if (!Number.isInteger(offset) || offset < 0 || offset > 1024 || !Number.isInteger(limit) || limit < 1 || limit > 32) {
    throw new Error('Clip pagination requires an offset from 0 to 1024 and a limit from 1 to 32.');
  }
  const clips = view.document.clips.slice(offset, offset + limit);
  const assets = view.document.assets.filter((asset) => clips.some((clip) => clip.assetId === asset.id));
  return JSON.stringify({ ...view, document: { ...view.document, clips, assets }, totalClipCount: view.document.clips.length,
    offset, nextOffset: offset + clips.length < view.document.clips.length ? offset + clips.length : null });
}
export function audioEditorToolHandler(deps: Dependencies) {
  return async (name: string, args: Record<string, unknown>): Promise<string> => {
    deps.assertOpen();
    const id = deps.openDocumentId();
    if (!id) { throw new Error('Open or create a session in the Audio universe first.'); }
    if (['audio_editor_edit', 'audio_editor_history', 'audio_editor_generate'].includes(name) && args.expectedDocumentId !== id) {
      throw new Error('The open session changed or its identity was not supplied. Read the session again and use its id as expectedDocumentId.');
    }
    if (name === 'audio_editor_read') { return describeAudio(deps.read(id), args.offset as number | undefined, args.limit as number | undefined); }
    if (['audio_editor_generate', 'audio_editor_generation_status', 'audio_editor_cancel_generation'].includes(name)) {
      if (name === 'audio_editor_generate') {
        deps.generation.start({ documentId: id, kind: args.kind as AudioGenerationRequest['kind'], trackId: args.trackId as string,
          start: args.start as number, prompt: args.prompt as string, seed: args.seed as number | undefined,
          bpm: args.bpm as number | undefined, lyrics: args.lyrics as string | undefined });
      } else if (name === 'audio_editor_cancel_generation') {
        const job = deps.generation.state().jobs.find((entry) => entry.id === args.id && entry.request.documentId === id);
        if (!job) { throw new Error('No such generation job belongs to the open session.'); }
        deps.generation.cancel(job.id);
      }
      const state = deps.generation.state();
      return JSON.stringify({ profiles: state.profiles, jobs: state.jobs.filter((job) => job.request.documentId === id).slice(0, 10)
        .map((job) => ({ ...job, request: { ...job.request, prompt: job.request.prompt.slice(0, 320), lyrics: undefined } })) });
    }
    if (!Number.isSafeInteger(args.revision) || (args.revision as number) < 0) { throw new Error('Read the session and supply its current revision.'); }
    const revision = args.revision as number;
    if (name === 'audio_editor_edit') {
      if (!Array.isArray(args.edits) || !args.edits.length || args.edits.length > 100) { throw new Error('Supply between 1 and 100 edits.'); }
      return describeAudio(deps.edit(id, revision, args.edits as AudioEdit[]));
    }
    if (name === 'audio_editor_history') {
      if (args.direction !== 'undo' && args.direction !== 'redo') { throw new Error('Direction must be undo or redo.'); }
      return describeAudio(deps[args.direction](id, revision));
    }
    throw new Error(`Unknown Audio editor tool: ${name}.`);
  };
}
