import { normalizeTypedGuidance, type TypedGuidance } from '../../../src/api/typedGuidance';
import type { ToolActivity, VoiceGuidance } from '../types';
import { buildVoiceTranscriptParts, type VoiceTranscriptPart } from './conversationVoice';
import { inlineReportFences } from './markdown';
import type { TranscriptPart } from './transcript';

export type GuidanceTranscriptPart = VoiceTranscriptPart | { kind: 'typed'; key: string; guidance: TypedGuidance; offset: number };

/** A report appears once it is complete. Show events received during its assembly before it, in their existing order. */
export function keepInlineReportsTogether(content: string, parts: TranscriptPart[]): TranscriptPart[];
export function keepInlineReportsTogether(content: string, parts: GuidanceTranscriptPart[]): GuidanceTranscriptPart[];
export function keepInlineReportsTogether(content: string, parts: GuidanceTranscriptPart[]): GuidanceTranscriptPart[] {
  if (parts.length < 2) return parts;
  const reports = inlineReportFences(content);
  if (!reports.length) return parts;

  const next: GuidanceTranscriptPart[] = [];
  let cursor = 0;
  let reportIndex = 0;
  let moved = false;
  const textThrough = (end: number) => {
    if (end > cursor) next.push({ kind: 'text', key: `text:${cursor}`, text: content.slice(cursor, end), start: cursor, end });
    cursor = end;
  };

  for (const part of parts) {
    if (part.kind === 'text') continue;
    if (part.offset === undefined) {
      textThrough(content.length);
    } else {
      while (reportIndex < reports.length && reports[reportIndex].end <= part.offset) reportIndex++;
      const report = reports[reportIndex];
      const offset = report && report.start < part.offset ? report.start : part.offset;
      moved ||= offset !== part.offset;
      textThrough(offset);
    }
    next.push(part);
  }
  textThrough(content.length);
  return moved ? next : parts;
}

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
