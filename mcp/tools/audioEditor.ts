import { num, str, type ToolDef } from '../types';

const unavailable = async (): Promise<string> => {
  throw new Error('Audio editing tools must run through the Antimatter application.');
};
const expectedDocumentId = str('The document.id from audio_editor_read; a precondition on the open session, not a document selector.');

export const audioEditorTools: ToolDef[] = [
  {
    name: 'audio_editor_read',
    // Opening the private document store can create directories or tighten their permissions.
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    description: 'Read the session open in the Audio universe: tempo, time signature, tracks, clips, source assets, and revision. ' +
      'Clip start, source offset, duration, and fades use seconds. Gains are linear, pan is -1 left to 1 right. ' +
      'The timeline is non-destructive: trims do not rewrite source audio. Follow nextOffset to read more clips.',
    inputSchema: { type: 'object', properties: { offset: num('Clip offset, default 0.'), limit: num('Clips to read, default 16, maximum 32.') } },
    run: unavailable,
  },
  {
    name: 'audio_editor_edit',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    description: 'Apply an atomic batch of edits to the open Audio session. Read first and supply expectedDocumentId and revision. ' +
      'If either is stale, read again before making changes. Each edit has an op property. ' +
      'Operations: set-document {title?,tempo?,timeSignature?:{numerator,denominator},masterGain?}, add-track {track,beforeId?}, ' +
      'update-track {trackId,patch}, remove-track {trackId}, reorder-track {trackId,beforeId} (null means last), ' +
      'add-clip {clip}, update-clip {clipId,patch}, remove-clip {clipId}, split-clip {clipId,at,newClipId}, ' +
      'duplicate-clip {clipId,newClipId,start?,trackId?}. Track fields: id,name,color (#rrggbb),gain (0..2),pan (-1..1),mute,solo. ' +
      'Clip fields: id,name,trackId,assetId,start,offset,duration,gain (0..2),fadeIn,fadeOut. ' +
      'Split at timeline seconds, outside an active fade. Removing a track also removes its clips. ' +
      'Clips reference existing owned assets; no filesystem paths or encoded audio. ' +
      'Edits share the person’s undo history. Never change source offsets or durations beyond the asset’s duration.',
    inputSchema: { type: 'object', properties: { expectedDocumentId, revision: num('Current document revision.'),
      edits: {
        type: 'array',
        description: 'One to 100 edit operations.',
        maxItems: 100,
        items: { type: 'object', properties: { op: str('Edit operation.') }, required: ['op'] },
      },
    }, required: ['expectedDocumentId', 'revision', 'edits'] },
    run: unavailable,
  },
  {
    name: 'audio_editor_history',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    description: 'Undo or redo one transaction in the open Audio session. Requires its current identity and revision. ' +
      'This includes changes made by the person; use only when undo or redo is intended.',
    inputSchema: { type: 'object', properties: { expectedDocumentId, revision: num('Current revision.'),
      direction: { type: 'string', enum: ['undo', 'redo'] } }, required: ['expectedDocumentId', 'revision', 'direction'] },
    run: unavailable,
  },
  {
    name: 'audio_editor_generate',
    // Attaching a clip can clear the redo stack and prune unreferenced assets.
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    description: 'Generate music, sound effects, or narration with the saved audio model profile, then insert an editable clip ' +
      'into the open session at start seconds on trackId. Existing clips are preserved. For speech, prompt is the exact script; ' +
      'for music/effects, prompt describes the audio. Returns a job immediately; poll audio_editor_generation_status. ' +
      'Requires expectedDocumentId from audio_editor_read so a switched session cannot receive the wrong generation.',
    inputSchema: { type: 'object', properties: { expectedDocumentId,
      kind: { type: 'string', enum: ['music', 'effects', 'speech'] },
      trackId: str('Destination track id from audio_editor_read.'), start: num('Insertion time in seconds, at least zero.'),
      prompt: str('Audio description, or the exact narration script.'), seed: num('Optional uint32 seed.'),
      bpm: num('Optional music tempo, 30–300 BPM.'), lyrics: str('Optional music lyrics; omit for instrumental generation.'),
    }, required: ['expectedDocumentId', 'kind', 'trackId', 'start', 'prompt'] },
    run: unavailable,
  },
  {
    name: 'audio_editor_generation_status',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description: 'Read the saved music, effects, and speech profiles and recent generation jobs for the open Audio session.',
    inputSchema: { type: 'object', properties: {} }, run: unavailable,
  },
  {
    name: 'audio_editor_cancel_generation',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    description: 'Cancel an active generation job belonging to the open Audio session. Does not stop the inference server or other jobs.',
    inputSchema: { type: 'object', properties: { id: str('Audio generation job id.') }, required: ['id'] }, run: unavailable,
  },
];
export const AUDIO_EDITOR_TOOL_NAMES = audioEditorTools.map((tool) => tool.name);
