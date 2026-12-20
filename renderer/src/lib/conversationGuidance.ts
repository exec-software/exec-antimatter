import { normalizeTypedGuidance, type TypedGuidance } from '../../../src/api/typedGuidance';
import type { ToolActivity, VoiceGuidance } from '../types';
import { buildVoiceTranscriptParts, type VoiceTranscriptPart } from './conversationVoice';

export type GuidanceTranscriptPart = VoiceTranscriptPart | { kind: 'typed'; key: string; guidance: TypedGuidance; offset: number };

/** Both input transports share source offsets, but keep their own labels and receipt states. */
export function buildGuidanceTranscriptParts(content: string, tools: readonly ToolActivity[] = [],
  voice: readonly VoiceGuidance[] = [], typed: readonly TypedGuidance[] = []): GuidanceTranscriptPart[] {
  const base = buildVoiceTranscriptParts(content, tools, voice);
  const notes = normalizeTypedGuidance(typed);
  if (!notes.length) return base;
  const events: Array<{ anchor: number; at: number; part: Exclude<GuidanceTranscriptPart, { kind: 'text' }> }> = [];
  const legacy: GuidanceTranscriptPart[] = [];
  for (const part of base) {
    if (part.kind === 'text') continue;
    if (part.kind === 'tools' && part.legacy) { legacy.push(part); continue; }
    events.push({ anchor: part.kind === 'voice' ? part.guidance.contentOffset : part.tools[0].contentOffset!,
      at: part.kind === 'voice' ? part.guidance.at : -1, part });
  }
  for (const guidance of notes) events.push({ anchor: guidance.contentOffset, at: guidance.at,
    part: { kind: 'typed', key: `typed:${guidance.id}`, guidance, offset: Math.min(content.length, guidance.contentOffset) } });
  events.sort((left, right) => left.anchor - right.anchor || left.at - right.at);
  const parts: GuidanceTranscriptPart[] = [];
  let cursor = 0;
  for (const event of events) {
    const offset = Math.min(content.length, event.anchor);
    if (offset > cursor) parts.push({ kind: 'text', key: `text:${cursor}`, text: content.slice(cursor, offset), start: cursor, end: offset });
    parts.push(event.part); cursor = offset;
  }
  if (cursor < content.length) parts.push({ kind: 'text', key: `text:${cursor}`, text: content.slice(cursor), start: cursor, end: content.length });
  return [...parts, ...legacy];
}
