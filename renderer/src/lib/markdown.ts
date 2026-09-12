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
