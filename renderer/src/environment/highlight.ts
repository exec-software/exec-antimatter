import { HighlightStyle, LanguageSupport, syntaxHighlighting } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { cpp } from '@codemirror/lang-cpp';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { rust } from '@codemirror/lang-rust';

/**
 * The editor in Clay.
 *
 * Written against the same palette as the rest of the app rather than imported from a theme
 * package, because an editor that does not match the window it is in reads as an embedded
 * foreign thing — which is exactly what it must not feel like here.
 *
 * The colours are the literal values behind the CSS variables. CodeMirror builds real stylesheets
 * from these objects, so `rgb(var(--color-ink))` would arrive as an unresolvable string.
 */

const INK = '#ece9e5';
const INK_2 = '#9c9893';
const INK_3 = '#6e6a65';
const SURFACE = '#141414';
const SURFACE_2 = '#1a1a1a';
const SURFACE_3 = '#222222';
const LINE = '#2a2a2a';
const PRIMARY = '#f2661a';
const ACCENT = '#33b7a6';
const ACCENT_STRONG = '#4fd1bf';
const DANGER = '#e05252';
const AMBER = '#e0a23c';

const MONO =
  'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

export const clayEditorTheme = EditorView.theme(
  {
    '&': { color: INK, backgroundColor: SURFACE, height: '100%', fontSize: '13px' },
    '.cm-content': { fontFamily: MONO, padding: '8px 0', caretColor: PRIMARY },
    '.cm-scroller': { fontFamily: MONO, lineHeight: '1.55' },
    '&.cm-focused': { outline: 'none' },

    '.cm-cursor, .cm-dropCursor': { borderLeftColor: PRIMARY, borderLeftWidth: '2px' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
      backgroundColor: 'rgba(242, 102, 26, 0.22)',
    },
    '.cm-selectionMatch': { backgroundColor: 'rgba(51, 183, 166, 0.18)' },
    '.cm-activeLine': { backgroundColor: 'rgba(255, 255, 255, 0.03)' },

    '.cm-gutters': {
      backgroundColor: SURFACE_2,
      color: INK_3,
      border: 'none',
      borderRight: `1px solid ${LINE}`,
      fontFamily: MONO,
    },
    '.cm-activeLineGutter': { backgroundColor: SURFACE_3, color: INK_2 },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 6px 0 10px', minWidth: '32px' },

    // The breakpoint column: narrow, and clickable across its whole height.
    '.cm-breakpoint-gutter': { width: '16px', cursor: 'pointer' },
    '.cm-breakpoint-gutter .cm-gutterElement': { paddingLeft: '4px' },
    '.cm-breakpoint-dot': { color: DANGER, fontSize: '11px', lineHeight: '1.55' },
    '.cm-breakpoint-hover': { color: 'rgba(224, 82, 82, 0.35)', fontSize: '11px', lineHeight: '1.55' },

    // Where execution is stopped. Loud on purpose: it is the one line that matters.
    '.cm-paused-line': { backgroundColor: 'rgba(242, 102, 26, 0.16)', boxShadow: `inset 3px 0 0 ${PRIMARY}` },
    '.cm-revealed-line': { animation: 'cm-reveal-flash 1.2s ease-out' },

    '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
      backgroundColor: 'rgba(51, 183, 166, 0.22)',
      color: 'inherit',
      outline: 'none',
    },
    '.cm-nonmatchingBracket': { color: DANGER },

    '.cm-tooltip': {
      backgroundColor: SURFACE_3,
      border: `1px solid ${LINE}`,
      borderRadius: '6px',
      color: INK,
    },
    '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'rgba(242, 102, 26, 0.18)', color: INK },
    '.cm-panels': { backgroundColor: SURFACE_2, color: INK, borderTop: `1px solid ${LINE}` },
    '.cm-searchMatch': { backgroundColor: 'rgba(224, 162, 60, 0.28)' },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'rgba(242, 102, 26, 0.4)' },
    '.cm-foldPlaceholder': { backgroundColor: SURFACE_3, border: `1px solid ${LINE}`, color: INK_2 },
  },
  { dark: true }
);

/**
 * Two hues and their neutrals, the same contract the rest of Clay keeps: orange carries
 * structure (keywords, definitions), teal carries values, and everything else recedes.
 */
export const clayHighlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.moduleKeyword, tags.controlKeyword], color: PRIMARY },
  { tag: [tags.operatorKeyword, tags.modifier, tags.self, tags.null, tags.atom], color: '#ff8b4d' },
  { tag: [tags.definitionKeyword, tags.typeName, tags.namespace], color: ACCENT_STRONG },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: '#7ab8e8' },
  { tag: [tags.definition(tags.variableName), tags.definition(tags.propertyName)], color: INK },
  { tag: [tags.variableName, tags.propertyName, tags.attributeName], color: INK },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: ACCENT },
  { tag: [tags.number, tags.bool, tags.unit], color: AMBER },
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: INK_3, fontStyle: 'italic' },
  { tag: [tags.className], color: ACCENT_STRONG },
  { tag: [tags.tagName], color: PRIMARY },
  { tag: [tags.meta, tags.annotation], color: INK_2 },
  { tag: [tags.punctuation, tags.bracket, tags.separator], color: INK_2 },
  { tag: [tags.invalid], color: DANGER, textDecoration: 'underline wavy' },
  { tag: [tags.heading], color: PRIMARY, fontWeight: 'bold' },
  { tag: [tags.link, tags.url], color: ACCENT, textDecoration: 'underline' },
  { tag: [tags.emphasis], fontStyle: 'italic' },
  { tag: [tags.strong], fontWeight: 'bold' },
  { tag: [tags.strikethrough], textDecoration: 'line-through' },
]);

export const clayTheme = [clayEditorTheme, syntaxHighlighting(clayHighlight)];

/**
 * The parser for a file, by extension. A file we have no grammar for still opens — it is edited
 * as plain text, which is better than refusing it.
 */
export function languageFor(path: string): LanguageSupport | null {
  const extension = path.slice(path.lastIndexOf('.')).toLowerCase();
  switch (extension) {
    case '.js':
    case '.mjs':
    case '.cjs':
      return javascript();
    case '.jsx':
      return javascript({ jsx: true });
    case '.ts':
    case '.mts':
    case '.cts':
      return javascript({ typescript: true });
    case '.tsx':
      return javascript({ jsx: true, typescript: true });
    case '.py':
    case '.pyi':
      return python();
    case '.json':
    case '.jsonc':
      return json();
    case '.md':
    case '.markdown':
      return markdown();
    case '.html':
    case '.htm':
    case '.vue':
      return html();
    case '.css':
    case '.scss':
    case '.less':
      return css();
    case '.rs':
      return rust();
    case '.c':
    case '.h':
    case '.cc':
    case '.cpp':
    case '.hpp':
      return cpp();
    default:
      return null;
  }
}

/** A short label for the status bar, including for the files we have no grammar for. */
export function languageName(path: string): string {
  const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  const names: Record<string, string> = {
    js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JSX',
    ts: 'TypeScript', tsx: 'TSX', py: 'Python', json: 'JSON', md: 'Markdown',
    html: 'HTML', css: 'CSS', scss: 'SCSS', rs: 'Rust', c: 'C', h: 'C', cpp: 'C++',
    hpp: 'C++', sh: 'Shell', yaml: 'YAML', yml: 'YAML', toml: 'TOML', sql: 'SQL',
    go: 'Go', rb: 'Ruby', php: 'PHP', lua: 'Lua', txt: 'Text',
  };
  return names[extension] ?? (extension && !path.slice(1).includes('.') ? 'Text' : extension.toUpperCase() || 'Text');
}
