export type TextSegment = { kind: 'text'; text: string };
export type CodeSegment = { kind: 'code'; language: string; code: string };
export type Segment = TextSegment | CodeSegment;

const FENCE = '`'.repeat(3);

/** Splits a message on code fences; an unterminated trailing fence (mid-stream) still counts as code. */
export function parseSegments(content: string): Segment[] {
  return content.split(FENCE).map((part, index): Segment => {
    if (index % 2 === 0) return { kind: 'text', text: part };
    const [language, ...codeLines] = part.split('\n');
    return { kind: 'code', language: language.trim(), code: codeLines.join('\n').trim() };
  });
}

export const codeSegments = (content: string) =>
  parseSegments(content).filter((segment): segment is CodeSegment => segment.kind === 'code');

interface FenceState {
  marker: string;
  info: string;
}

const openingFence = (line: string): FenceState | null => {
  const match = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/.exec(line);
  if (!match) return null;
  return { marker: match[1], info: match[2].trim() };
};

const closesFence = (line: string, state: FenceState): boolean => {
  const character = state.marker[0];
  const match = /^ {0,3}(`+|~+)[ \t]*$/.exec(line);
  return !!match && match[1][0] === character && match[1].length >= state.marker.length;
};

function advanceFence(line: string, state: FenceState | null): FenceState | null {
  if (!state) return openingFence(line);
  return closesFence(line, state) ? null : state;
}

/**
 * Wrap transcript slices in any fence that crosses a tool or guidance boundary. Scan completed
 * lines once as the spans advance, including when a tool boundary splits a line in two.
 */
export function prepareMarkdownFragments(content: string, spans: readonly { start: number; end: number }[]): string[] {
  let lineStart = 0;
  let lineBreak = content.indexOf('\n');
  let fence: FenceState | null = null;
  const fenceAt = (boundary: number): FenceState | null => {
    if (boundary < lineStart) {
      lineStart = 0;
      lineBreak = content.indexOf('\n');
      fence = null;
    }
    while (lineBreak !== -1 && lineBreak < boundary) {
      const lineEnd = content[lineBreak - 1] === '\r' ? lineBreak - 1 : lineBreak;
      fence = advanceFence(content.slice(lineStart, lineEnd), fence);
      lineStart = lineBreak + 1;
      lineBreak = content.indexOf('\n', lineStart);
    }
    return advanceFence(content.slice(lineStart, boundary), fence);
  };

  return spans.map(({ start, end }) => {
    const safeStart = Math.max(0, Math.min(content.length, Math.trunc(start)));
    const safeEnd = Math.max(safeStart, Math.min(content.length, Math.trunc(end)));
    const startsInside = fenceAt(safeStart);
    const endsInside = fenceAt(safeEnd);
    let fragment = content.slice(safeStart, safeEnd);
    if (startsInside) fragment = `${startsInside.marker}${startsInside.info}\n${fragment}`;
    if (endsInside) fragment = `${fragment}${fragment.endsWith('\n') ? '' : '\n'}${endsInside.marker}`;
    return fragment;
  });
}

export const prepareMarkdownFragment = (content: string, start: number, end: number): string =>
  prepareMarkdownFragments(content, [{ start, end }])[0];
