/** Only answer-channel assistant prose belongs in playback. Never pass reasoning or tool output. */
export interface VoiceNarrationInput {
  messageId: string;
  role: string;
  content: string;
  streaming: boolean;
  failed?: boolean;
  channel?: 'commentary' | 'final' | 'analysis' | 'reasoning';
  tools?: readonly { contentOffset?: number; status?: string; awaitingApproval?: boolean }[];
}

export interface VoiceNarrationUtterance {
  id: string;
  messageId: string;
  kind: 'commentary' | 'final';
  text: string;
}

export interface VoiceNarrationState {
  messageId: string;
  /** Bounded, assistant-answer-only prefix used to detect transcript rewrites. */
  source: string;
  consumedOffset: number;
  commentaryCount: number;
  spoken: readonly string[];
  finalEmitted: boolean;
  suppressed: boolean;
}

export interface VoiceNarrationUpdate {
  state: VoiceNarrationState;
  utterances: VoiceNarrationUtterance[];
}

const MAX_SOURCE = 128 * 1024;
const COMMENTARY_LIMIT = 240;
const FINAL_LIMIT = 480;
const MAX_COMMENTARY = 4;
const blank = (text: string): string => text.replace(/[^\r\n]/g, ' ');

/** Mask rather than delete so offsets remain the original UTF-16 stream coordinates. */
function proseMask(content: string): string {
  let masked = content;
  let fence: { mark: string; size: number } | null = null;
  masked = masked.split(/(?<=\n)/).map((line) => {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence.mark && marker[1].length >= fence.size) fence = null;
      return blank(line);
    }
    if (marker) {
      fence = { mark: marker[1][0], size: marker[1].length };
      return blank(line);
    }
    // Indented code, shell transcripts, diffs, markdown tables and obvious source lines.
    if (/^(?: {4}|\t|\s*(?:\$ |>>> |diff --git |@@ |[+-]{3} |[+-](?=\S)|\|))/.test(line) ||
        /^\s*(?:import |export |const |let |var |function |class |def |return |sudo |[{}\[\]]\s*$)/.test(line)) return blank(line);
    return line;
  }).join('');
  // An unterminated reasoning or executable markup block hides everything after its opener.
  for (const tag of ['think', 'analysis', 'reasoning', 'script', 'style', 'pre', 'code']) {
    masked = masked.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?(?:<\\/${tag}\\s*>|$)`, 'gi'), blank);
    // Some providers omit the opening reasoning tag. A remaining closer makes that prefix
    // ambiguous, so discard it rather than speaking deliberation as an answer.
    masked = masked.replace(new RegExp(`^[\\s\\S]*?<\\/${tag}\\s*>`, 'gi'), blank);
  }
  masked = masked.replace(/<!--[\s\S]*?(?:-->|$)/g, blank);
  // Inline code is excluded too; an unmatched opener hides the remainder of its line.
  masked = masked.replace(/(`+)[^\n]*?(?:\1|(?=\n|$))/g, blank);
  return masked;
}

/** Deterministic local extraction, not an inference summary. Bounds include the ellipsis. */
export function speakableAssistantText(content: string, maximum = FINAL_LIMIT): string {
  if (typeof content !== 'string' || content.length > MAX_SOURCE) return '';
  return compactProse(proseMask(content), maximum);
}

function compactProse(masked: string, maximum: number): string {
  const limit = Number.isFinite(maximum) ? Math.max(0, Math.min(FINAL_LIMIT, Math.floor(maximum))) : FINAL_LIMIT;
  if (limit < 8) return '';
  let text = masked
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]*>/g, '')
    .replace(/(?:https?:\/\/|www\.)\S+/gi, '')
    .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)/gm, '')
    .replace(/\[\d+\]/g, '')
    .replace(/[*_~]+/g, '')
    .replace(/&(?:lt|gt|quot|apos|amp);/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  if (!/[\p{L}\p{N}]/u.test(text)) return '';
  // Speak at most two sentences from a span, not a long final answer or checklist.
  const boundaries = /[.!?]+(?:["”’']+)?(?=\s|$)/g;
  let sentenceCount = 0;
  let boundary: RegExpExecArray | null;
  while ((boundary = boundaries.exec(text))) {
    sentenceCount += 1;
    if (sentenceCount === 2) { text = text.slice(0, boundary.index + boundary[0].length); break; }
  }
  if (text.length <= limit) return text;
  const prefix = text.slice(0, limit - 1);
  const lastSpace = prefix.lastIndexOf(' ');
  return `${(lastSpace > limit / 2 ? prefix.slice(0, lastSpace) : prefix).trimEnd()}…`;
}

function fresh(messageId: string): VoiceNarrationState {
  return { messageId, source: '', consumedOffset: 0, commentaryCount: 0, spoken: [], finalEmitted: false, suppressed: false };
}

/**
 * Feed only the current voice-session response, never the loaded conversation history. Keep the
 * returned state even when playback is interrupted: cancelling speech must not replay old text.
 * While streaming, a tool anchor seals preceding commentary. Final prose waits for completion.
 */
export function nextVoiceNarration(previous: VoiceNarrationState | undefined, input: VoiceNarrationInput): VoiceNarrationUpdate {
  let state = previous?.messageId === input.messageId ? { ...previous } : fresh(input.messageId);
  const utterances: VoiceNarrationUtterance[] = [];
  if (input.role !== 'assistant' || input.channel === 'analysis' || input.channel === 'reasoning') return { state, utterances };
  if (state.suppressed || state.finalEmitted) return { state, utterances };
  if (input.failed || input.content.length > MAX_SOURCE) return { state: { ...state, suppressed: true }, utterances };
  if (!input.content.startsWith(state.source)) {
    // Once spoken, revised text cannot safely be reconciled with what the person already heard.
    if (state.spoken.length) return { state: { ...state, suppressed: true }, utterances };
    state = fresh(input.messageId);
  }
  state.source = input.content;
  const masked = proseMask(input.content);
  const offsets = [...new Set((input.tools ?? []).map((tool) => tool.contentOffset).filter((offset): offset is number =>
    typeof offset === 'number' && Number.isSafeInteger(offset) && offset >= 0 && offset <= input.content.length,
  ))].sort((a, b) => a - b);

  const emit = (kind: VoiceNarrationUtterance['kind'], start: number, end: number, raw: string) => {
    // Mask once over the full source: code/reasoning spans may cross an event boundary.
    const text = compactProse(raw, kind === 'commentary' ? COMMENTARY_LIMIT : FINAL_LIMIT);
    const key = text.toLowerCase().replace(/\s+/g, ' ').trim();
    if (!text || state.spoken.includes(key)) return;
    utterances.push({ id: `${input.messageId}:voice:${kind}:${start}:${end}`, messageId: input.messageId, kind, text });
    state.spoken = [...state.spoken, key];
    if (kind === 'commentary') state.commentaryCount += 1;
  };

  if (input.streaming) {
    for (const offset of offsets) {
      if (offset <= state.consumedOffset) continue;
      if (state.commentaryCount < MAX_COMMENTARY) emit('commentary', state.consumedOffset, offset, masked.slice(state.consumedOffset, offset));
      state.consumedOffset = offset;
    }
  } else {
    // A separately delivered pending tool/approval means completion has not been confirmed.
    if ((input.tools ?? []).some((tool) => tool.awaitingApproval || tool.status === 'pending' || tool.status === 'running')) return { state, utterances };
    const start = Math.max(state.consumedOffset, offsets[offsets.length - 1] ?? 0);
    let tail = masked.slice(start);
    if ((input.tools?.length ?? 0) > 0 && !offsets.length) {
      // Legacy tool rows have no trustworthy boundary. Prefer the last prose paragraph.
      const paragraphs = tail.split(/\n\s*\n/).filter((part) => part.trim());
      tail = paragraphs[paragraphs.length - 1] ?? '';
    }
    emit('final', start, input.content.length, tail);
    state.finalEmitted = true;
    state.consumedOffset = input.content.length;
  }
  return { state, utterances };
}
