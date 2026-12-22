/**
 * TypeScript and TSX extraction for the code graph.
 *
 * Hand-written rather than built on the TypeScript compiler API: `mcp/server.ts` is bundled by
 * rollup with only `electron` external, so importing `typescript` would inline the whole compiler
 * into the MCP bundle and pay for it at every spawn. What a graph needs — where names are
 * defined, which names each definition mentions, and how files import each other — does not need
 * a type checker, and resolution happens at query time by name (the same best-effort matching
 * SpannerCG falls back to without SCIP, stated plainly rather than implied).
 *
 * The tokenizer carries one deliberate robustness rule for TSX: a quote that reaches a newline
 * before closing is not a string. JavaScript forbids a raw newline inside a single- or
 * double-quoted string, so this is always true, and it keeps an apostrophe in JSX prose — `don't`
 * — from swallowing the rest of a file as string content.
 */
import { createHash } from 'node:crypto';
import type {
  FileRecord, ImportRecord, ReferenceKind, ReferenceRecord, SymbolKind, SymbolRecord,
} from '../../src/api/codeGraph';
import { EXTRACTOR_REVISION } from '../../src/api/codeGraph';

type TokenKind = 'ident' | 'keyword' | 'punct' | 'number' | 'string' | 'template';

interface Token {
  kind: TokenKind;
  value: string;
  start: number;
  line: number;
  /** Brace nesting at this token, counted before an opening brace and after a closing one. */
  depth: number;
  /**
   * Paren and bracket nesting, counted the same way.
   *
   * Tracked separately from `depth` because a parameter list changes neither the brace depth nor
   * the statement: without this, every comma between parameters read as a second declarator and
   * every `function f(a, b) {` ended its span at the first parameter comma.
   */
  group: number;
}

const KEYWORDS = new Set([
  'abstract', 'any', 'as', 'async', 'await', 'boolean', 'break', 'case', 'catch', 'class', 'const',
  'constructor', 'continue', 'declare', 'default', 'delete', 'do', 'else', 'enum', 'export',
  'extends', 'false', 'finally', 'for', 'from', 'function', 'get', 'if', 'implements', 'import',
  'in', 'infer', 'instanceof', 'interface', 'is', 'keyof', 'let', 'module', 'namespace', 'never',
  'new', 'null', 'number', 'object', 'of', 'override', 'private', 'protected', 'public',
  'readonly', 'return', 'satisfies', 'set', 'static', 'string', 'super', 'switch', 'symbol',
  'this', 'throw', 'true', 'try', 'type', 'typeof', 'undefined', 'unique', 'unknown', 'var',
  'void', 'while', 'yield',
]);

/** Modifiers that may sit between a class body's brace and the member's own name. */
const MEMBER_MODIFIERS = new Set([
  'public', 'private', 'protected', 'static', 'readonly', 'async', 'abstract', 'override',
  'declare', 'get', 'set',
]);

/** After these, a `/` opens a regular expression rather than dividing. */
const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do',
  'else', 'yield', 'await',
]);

const isIdentStart = (code: number): boolean =>
  (code >= 97 && code <= 122) || (code >= 65 && code <= 90) || code === 95 || code === 36 || code > 127;
const isIdentPart = (code: number): boolean => isIdentStart(code) || (code >= 48 && code <= 57);
const isDigit = (code: number): boolean => code >= 48 && code <= 57;

/** Whether a `/` at this point starts a regex, judged from the previous significant token. */
function regexAllowed(previous: Token | undefined): boolean {
  if (!previous) return true;
  if (previous.kind === 'number' || previous.kind === 'string' || previous.kind === 'template') return false;
  if (previous.kind === 'ident') return false;
  if (previous.kind === 'keyword') return REGEX_PRECEDING_KEYWORDS.has(previous.value);
  return !(previous.value === ')' || previous.value === ']' || previous.value === '++' || previous.value === '--');
}

const PUNCTUATORS = [
  '>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=',
  '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=',
  '&=', '|=', '^=', '**', '<<', '>>',
];

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const length = source.length;
  let index = 0;
  let line = 1;
  let depth = 0;
  let group = 0;
  // Each entry is a `${` substitution we are inside; its value is the brace depth to return at.
  const templateStack: number[] = [];

  const push = (kind: TokenKind, value: string, start: number, tokenDepth = depth, tokenGroup = group): void => {
    tokens.push({ kind, value, start, line, depth: tokenDepth, group: tokenGroup });
  };

  /** Consumes a template from its opening backtick or from a resumed `}`; returns at its end. */
  const scanTemplate = (from: number): number => {
    let position = from;
    while (position < length) {
      const char = source[position];
      if (char === '\\') { position += 2; continue; }
      if (char === '\n') { line += 1; position += 1; continue; }
      if (char === '`') return position + 1;
      if (char === '$' && source[position + 1] === '{') {
        templateStack.push(depth);
        return position + 2;
      }
      position += 1;
    }
    return position;
  };

  while (index < length) {
    const char = source[index];
    const code = source.charCodeAt(index);

    if (char === '\n') { line += 1; index += 1; continue; }
    if (char === ' ' || char === '\t' || char === '\r') { index += 1; continue; }

    // Comments.
    if (char === '/' && source[index + 1] === '/') {
      while (index < length && source[index] !== '\n') index += 1;
      continue;
    }
    if (char === '/' && source[index + 1] === '*') {
      index += 2;
      while (index < length && !(source[index] === '*' && source[index + 1] === '/')) {
        if (source[index] === '\n') line += 1;
        index += 1;
      }
      index += 2;
      continue;
    }

    // Regular expression literals, where a `/` cannot be division.
    if (char === '/' && regexAllowed(tokens[tokens.length - 1])) {
      const start = index;
      let position = index + 1;
      let inClass = false;
      let closed = false;
      while (position < length) {
        const current = source[position];
        if (current === '\\') { position += 2; continue; }
        if (current === '\n') break;
        if (current === '[') inClass = true;
        else if (current === ']') inClass = false;
        else if (current === '/' && !inClass) { closed = true; position += 1; break; }
        position += 1;
      }
      if (closed) {
        while (position < length && isIdentPart(source.charCodeAt(position))) position += 1;
        push('string', source.slice(start, position), start);
        index = position;
        continue;
      }
      // Not a regex after all: fall through and treat `/` as punctuation.
    }

    // Strings. A raw newline means this quote was never a string opener.
    if (char === '"' || char === "'") {
      const start = index;
      let position = index + 1;
      let closed = false;
      while (position < length) {
        const current = source[position];
        if (current === '\\') { position += 2; continue; }
        if (current === '\n') break;
        if (current === char) { closed = true; position += 1; break; }
        position += 1;
      }
      if (closed) {
        push('string', source.slice(start, position), start);
        index = position;
        continue;
      }
      push('punct', char, start);
      index += 1;
      continue;
    }

    if (char === '`') {
      const start = index;
      index = scanTemplate(index + 1);
      push('template', '`', start);
      continue;
    }

    // Closing a `${` substitution returns to template scanning rather than emitting a brace.
    if (char === '}' && templateStack.length && templateStack[templateStack.length - 1] === depth) {
      templateStack.pop();
      index = scanTemplate(index + 1);
      continue;
    }

    if (isDigit(code) || (char === '.' && isDigit(source.charCodeAt(index + 1)))) {
      const start = index;
      while (index < length && (isIdentPart(source.charCodeAt(index)) || source[index] === '.'
        || ((source[index] === '+' || source[index] === '-')
            && (source[index - 1] === 'e' || source[index - 1] === 'E')))) index += 1;
      push('number', source.slice(start, index), start);
      continue;
    }

    if (isIdentStart(code)) {
      const start = index;
      while (index < length && isIdentPart(source.charCodeAt(index))) index += 1;
      const value = source.slice(start, index);
      push(KEYWORDS.has(value) ? 'keyword' : 'ident', value, start);
      continue;
    }

    if (char === '{') { push('punct', '{', index, depth); depth += 1; index += 1; continue; }
    if (char === '}') { depth = Math.max(0, depth - 1); push('punct', '}', index, depth); index += 1; continue; }
    if (char === '(' || char === '[') { push('punct', char, index, depth, group); group += 1; index += 1; continue; }
    if (char === ')' || char === ']') { group = Math.max(0, group - 1); push('punct', char, index, depth, group); index += 1; continue; }

    const operator = PUNCTUATORS.find((candidate) => source.startsWith(candidate, index));
    if (operator) { push('punct', operator, index); index += operator.length; continue; }

    push('punct', char, index);
    index += 1;
  }

  return tokens;
}

interface Container { name: string; kind: SymbolKind; bodyDepth: number }

/**
 * Where a declaration ends.
 *
 * `body` is for anything with a brace-delimited body: skip the signature, then match the braces.
 * `statement` is for a binding, which ends at its own terminator — but must still swallow a whole
 * `=> { … }` or object literal, because a reference inside an arrow assigned to a `const` belongs
 * to that `const` and nothing else would attribute it.
 */
function declarationEnd(
  tokens: Token[], start: number, source: string, mode: 'body' | 'statement',
): { endOffset: number; endLine: number } {
  const origin = tokens[start];
  const fallback = (): { endOffset: number; endLine: number } => {
    const last = tokens[Math.min(start, tokens.length - 1)];
    return {
      endOffset: last ? last.start + last.value.length : source.length,
      endLine: last?.line ?? 1,
    };
  };
  if (!origin) return fallback();

  if (mode === 'body') {
    let open = -1;
    for (let index = start; index < tokens.length; index += 1) {
      const token = tokens[index];
      if (token.kind !== 'punct') continue;
      if (token.value === '{' && token.group === origin.group) {
        // A brace can also open a type: `function f(x): { a: string } {` has two at this group,
        // and the body is the second. A type brace follows the punctuation that introduces a
        // type, so skip it and keep looking.
        const previous = tokens[index - 1];
        const introducesType = previous && ((previous.kind === 'punct'
            && [':', '|', '&', '=>', '<', ',', '('].includes(previous.value))
          || (previous.kind === 'keyword' && previous.value === 'extends'));
        if (introducesType) {
          const target = token.depth;
          let scan = index + 1;
          while (scan < tokens.length
                 && !(tokens[scan].kind === 'punct' && tokens[scan].value === '}' && tokens[scan].depth === target)) {
            scan += 1;
          }
          index = scan;
          continue;
        }
        open = index;
        break;
      }
      // An overload signature or an interface field has no body of its own.
      if ((token.value === ';' || token.value === ',') && token.group === origin.group
          && token.depth === origin.depth) {
        return { endOffset: token.start + 1, endLine: token.line };
      }
    }
    if (open === -1) return fallback();
    const target = tokens[open].depth;
    for (let index = open + 1; index < tokens.length; index += 1) {
      const token = tokens[index];
      if (token.kind === 'punct' && token.value === '}' && token.depth === target) {
        return { endOffset: token.start + 1, endLine: token.line };
      }
    }
    return fallback();
  }

  for (let index = start + 1; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.kind !== 'punct') continue;
    // A brace opened by this statement is part of it; follow it to its match.
    if (token.value === '{' && token.group === origin.group && token.depth === origin.depth) {
      const target = token.depth;
      let scan = index + 1;
      while (scan < tokens.length
             && !(tokens[scan].kind === 'punct' && tokens[scan].value === '}' && tokens[scan].depth === target)) {
        scan += 1;
      }
      index = Math.min(scan, tokens.length - 1);
      continue;
    }
    if (token.depth < origin.depth || token.group < origin.group) {
      return { endOffset: token.start, endLine: token.line };
    }
    if ((token.value === ';' || token.value === ',')
        && token.depth === origin.depth && token.group === origin.group) {
      return { endOffset: token.start + 1, endLine: token.line };
    }
  }
  return fallback();
}

const isPunct = (token: Token | undefined, value: string): boolean =>
  !!token && token.kind === 'punct' && token.value === value;
const isKeyword = (token: Token | undefined, value: string): boolean =>
  !!token && token.kind === 'keyword' && token.value === value;
/**
 * Contextual keywords that are also legal declaration names. `type`, `get` and `set` are in the
 * keyword set because their keyword meaning has to be recognized, but `const get = …` is ordinary
 * code and its name must still become a symbol.
 */
const NAMEABLE_KEYWORDS = new Set([
  'any', 'as', 'async', 'boolean', 'declare', 'from', 'get', 'infer', 'is', 'keyof', 'module',
  'namespace', 'never', 'number', 'object', 'of', 'override', 'readonly', 'satisfies', 'set',
  'string', 'symbol', 'type', 'undefined', 'unique', 'unknown',
]);
const isName = (token: Token | undefined): boolean =>
  !!token && (token.kind === 'ident' || (token.kind === 'keyword' && NAMEABLE_KEYWORDS.has(token.value)));

export function scanSource(path: string, source: string): FileRecord {
  const tokens = tokenize(source);
  const symbols: SymbolRecord[] = [];
  const references: ReferenceRecord[] = [];
  const imports: ImportRecord[] = [];
  const containers: Container[] = [];
  /** Class and interface bodies, so a member can be told apart from a call inside a member. */
  const bodies: { name: string; bodyDepth: number; startOffset: number; endOffset: number }[] = [];
  /** Token indexes consumed as a definition's own name, so they are not also references. */
  const declared = new Set<number>();

  const containerName = (): string | null => containers.length ? containers[containers.length - 1].name : null;

  const BODY_KINDS = new Set<SymbolKind>(['function', 'class', 'interface', 'enum', 'namespace', 'method']);
  const define = (
    nameIndex: number, kind: SymbolKind, exported: boolean, bodyFrom = nameIndex,
    declaredAt = nameIndex,
  ): SymbolRecord | null => {
    const token = tokens[nameIndex];
    // The span starts at the declaration, not at the name, so the stored offsets select
    // `export function f(…) {…}` rather than `f(…) {…}`. A reader handed the latter cannot see
    // whether it is exported, async, or a method.
    const opening = tokens[declaredAt] ?? token;
    // A declaration is never also a reference to itself, whether or not it is kept below.
    declared.add(nameIndex);
    const { endOffset, endLine } = declarationEnd(
      tokens, bodyFrom, source, BODY_KINDS.has(kind) ? 'body' : 'statement');
    const record: SymbolRecord = {
      name: token.value,
      kind,
      container: containerName(),
      exported,
      startLine: opening.line,
      endLine: Math.max(endLine, opening.line),
      startOffset: opening.start,
      endOffset: Math.max(endOffset, token.start + token.value.length),
    };
    // A local binding inside a function body is not something anyone asks the graph about, and
    // there are more of them than there are real definitions. `const f = () => {…}` is a
    // definition in this codebase's style, so a multi-line binding is kept whatever its depth.
    const local = (kind === 'const' || kind === 'variable')
      && !exported && token.depth > 0 && record.endLine === record.startLine;
    if (local) return null;
    symbols.push(record);
    return record;
  };

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];

    // Leave a container once its body closes.
    while (containers.length && token.kind === 'punct' && token.value === '}'
           && token.depth < containers[containers.length - 1].bodyDepth) {
      containers.pop();
    }

    if (token.kind !== 'keyword') continue;

    // `export` only colours the declaration that follows it.
    let cursor = index;
    let exported = false;
    if (isKeyword(tokens[cursor], 'export')) {
      exported = true;
      cursor += 1;
      if (isKeyword(tokens[cursor], 'default')) cursor += 1;
    }
    let declaration = tokens[cursor];
    if (isKeyword(declaration, 'declare') || isKeyword(declaration, 'abstract')) {
      cursor += 1;
      declaration = tokens[cursor];
    }
    if (isKeyword(declaration, 'async')) {
      cursor += 1;
      declaration = tokens[cursor];
    }
    if (!declaration || declaration.kind !== 'keyword') continue;

    switch (declaration.value) {
      case 'import': {
        index = collectImport(tokens, cursor, imports) ?? index;
        continue;
      }
      case 'function': {
        let nameAt = cursor + 1;
        if (isPunct(tokens[nameAt], '*')) nameAt += 1;
        if (isName(tokens[nameAt])) define(nameAt, 'function', exported, nameAt, index);
        index = nameAt;
        continue;
      }
      case 'class':
      case 'interface': {
        const nameAt = cursor + 1;
        if (!isName(tokens[nameAt])) continue;
        const kind: SymbolKind = declaration.value === 'class' ? 'class' : 'interface';
        const declared_record = define(nameAt, kind, exported, nameAt, index);
        // The body's own depth is one deeper than the brace that opens it.
        let scan = nameAt + 1;
        while (scan < tokens.length && !isPunct(tokens[scan], '{')) {
          if (isKeyword(tokens[scan], 'extends') || isKeyword(tokens[scan], 'implements')) {
            const relation: ReferenceKind = tokens[scan].value === 'extends' ? 'extends' : 'implements';
            let target = scan + 1;
            while (isName(tokens[target])) {
              declared.add(target);
              references.push({
                name: tokens[target].value, kind: relation, line: tokens[target].line,
                offset: tokens[target].start, from: tokens[nameAt].value, member: false,
              });
              target += 1;
              if (!isPunct(tokens[target], ',')) break;
              target += 1;
            }
            scan = target;
            continue;
          }
          scan += 1;
        }
        if (isPunct(tokens[scan], '{')) {
          const bodyDepth = tokens[scan].depth + 1;
          containers.push({ name: tokens[nameAt].value, kind, bodyDepth });
          if (declared_record) {
            bodies.push({
              name: declared_record.name, bodyDepth,
              startOffset: declared_record.startOffset, endOffset: declared_record.endOffset,
            });
          }
        }
        index = nameAt;
        continue;
      }
      case 'enum':
      case 'namespace':
      case 'module': {
        const nameAt = cursor + 1;
        if (isName(tokens[nameAt])) {
          define(nameAt, declaration.value === 'enum' ? 'enum' : 'namespace', exported, nameAt, index);
        }
        index = nameAt;
        continue;
      }
      case 'type': {
        const nameAt = cursor + 1;
        // `type` is a contextual keyword: only a following name and `=`/`<` make it a declaration.
        if (isName(tokens[nameAt]) && (isPunct(tokens[nameAt + 1], '=') || isPunct(tokens[nameAt + 1], '<'))) {
          define(nameAt, 'type', exported, nameAt, index);
          index = nameAt;
        }
        continue;
      }
      case 'const':
      case 'let':
      case 'var': {
        const kind: SymbolKind = declaration.value === 'const' ? 'const' : 'variable';
        let nameAt = cursor + 1;
        // Destructuring binds many names at once and none of them is a useful graph node yet.
        if (isPunct(tokens[nameAt], '{') || isPunct(tokens[nameAt], '[')) continue;
        const origin = tokens[nameAt];
        while (isName(tokens[nameAt])) {
          // Only the first declarator of a statement owns the `const` keyword and any `export`.
          define(nameAt, kind, exported, nameAt, nameAt === cursor + 1 ? index : nameAt);
          let next = nameAt + 1;
          // A sibling declarator is separated by a comma belonging to this statement, not by one
          // inside a parameter list, a call, an array, or an object literal.
          while (next < tokens.length) {
            const token = tokens[next];
            if (token.depth < origin.depth || token.group < origin.group) { next = tokens.length; break; }
            if (token.kind === 'punct' && token.depth === origin.depth && token.group === origin.group) {
              if (token.value === ';') { next = tokens.length; break; }
              if (token.value === ',') break;
              if (token.value === '{') {
                const target = token.depth;
                let scan = next + 1;
                while (scan < tokens.length
                       && !(tokens[scan].kind === 'punct' && tokens[scan].value === '}' && tokens[scan].depth === target)) {
                  scan += 1;
                }
                next = scan;
              }
            }
            next += 1;
          }
          if (!isPunct(tokens[next], ',')) break;
          nameAt = next + 1;
        }
        index = cursor + 1;
        continue;
      }
      default:
        continue;
    }
  }

  // Class members, read from inside a class body rather than from a declaration keyword.
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    const nameLike = token.kind === 'ident'
      || (token.kind === 'keyword' && (token.value === 'constructor' || NAMEABLE_KEYWORDS.has(token.value)));
    if (!nameLike || declared.has(index)) continue;
    // A member sits at the class body's own brace depth. Without that check, the first call in a
    // one-line method body -- `private save(): void { writePrivateFileAtomic(…); }` -- reads as a
    // declaration of `writePrivateFileAtomic`.
    const owner = enclosingBody(bodies, token);
    if (!owner) continue;
    let before = index - 1;
    while (before >= 0 && tokens[before].kind === 'keyword' && MEMBER_MODIFIERS.has(tokens[before].value)) {
      before -= 1;
    }
    const opensMember = isPunct(tokens[before], '{') || isPunct(tokens[before], ';')
      || isPunct(tokens[before], '}') || before < 0;
    if (!opensMember) continue;
    const after = tokens[index + 1];
    if (isPunct(after, '(') || isPunct(after, '<')) {
      declared.add(index);
      const { endOffset, endLine } = declarationEnd(tokens, index + 1, source, 'body');
      const opening = tokens[before + 1] ?? token;
      symbols.push({
        name: token.value, kind: 'method', container: owner, exported: false,
        startLine: opening.line, endLine: Math.max(endLine, opening.line),
        startOffset: opening.start, endOffset,
      });
    } else if (isPunct(after, ':') || isPunct(after, '=')) {
      declared.add(index);
      symbols.push({
        name: token.value, kind: 'property', container: owner, exported: false,
        startLine: token.line, endLine: token.line,
        startOffset: token.start, endOffset: token.start + token.value.length,
      });
    }
  }

  // References: every remaining name, attributed to the innermost definition that contains it.
  const SCOPE_KINDS = new Set<SymbolKind>(['function', 'method', 'class', 'namespace']);
  const spans = symbols
    .filter((symbol) => symbol.endOffset > symbol.startOffset
      && (SCOPE_KINDS.has(symbol.kind) || symbol.endLine > symbol.startLine))
    .sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.kind !== 'ident' || declared.has(index)) continue;
    const previous = tokens[index - 1];
    const next = tokens[index + 1];
    const member = isPunct(previous, '.') || isPunct(previous, '?.');
    // `new` is tested before `(`: a construction is also followed by an argument list, so the
    // other order classified every `new Widget()` as an ordinary call and lost the edge.
    const kind: ReferenceKind = isKeyword(previous, 'new') ? 'new'
      : isPunct(next, '(') ? 'call'
      : 'ref';
    if (member && kind === 'ref') continue;
    references.push({
      name: token.value, kind, line: token.line, offset: token.start,
      from: innermost(spans, token.start), member,
    });
  }

  /**
   * A plain mention only earns its place in the record if it could be an edge.
   *
   * In TypeScript a name reaching across files must be imported, so a bare `ref` whose name is
   * neither imported here nor defined here is a read of a local binding or of an ambient global:
   * no graph question has an answer that depends on it. Calls, constructions and the inheritance
   * edges are always kept, resolvable or not, because an unresolved call is still evidence.
   */
  const reachable = new Set<string>([
    ...symbols.map((symbol) => symbol.name),
    ...imports.map((entry) => entry.local),
  ]);
  const kept = references.filter((reference) =>
    reference.kind !== 'ref' || reachable.has(reference.name));

  return {
    path,
    language: path.endsWith('.tsx') ? 'tsx' : 'ts',
    hash: createHash('sha256').update(source).digest('hex'),
    bytes: Buffer.byteLength(source),
    lines: source.length ? source.split('\n').length : 0,
    symbols,
    references: kept,
    imports,
    extractor: EXTRACTOR_REVISION,
  };
}

/** The class or interface whose body holds this token directly, rather than by way of a member. */
function enclosingBody(
  bodies: { name: string; bodyDepth: number; startOffset: number; endOffset: number }[],
  token: Token,
): string | null {
  for (let index = bodies.length - 1; index >= 0; index -= 1) {
    const body = bodies[index];
    if (token.depth !== body.bodyDepth) continue;
    if (token.start > body.startOffset && token.start < body.endOffset) return body.name;
  }
  return null;
}

function innermost(spans: SymbolRecord[], offset: number): string | null {
  let found: string | null = null;
  for (const span of spans) {
    if (span.startOffset > offset) break;
    if (offset < span.endOffset) found = span.name;
  }
  return found;
}

/** Reads one `import` statement into `imports`; returns the index of its final token. */
function collectImport(tokens: Token[], start: number, imports: ImportRecord[]): number | null {
  let index = start + 1;
  const pending: { imported: string; local: string }[] = [];
  if (isKeyword(tokens[index], 'type')) index += 1;

  if (tokens[index]?.kind === 'string') {
    // A bare side-effect import names nothing.
    return index;
  }
  while (index < tokens.length && !isKeyword(tokens[index], 'from')) {
    const token = tokens[index];
    if (token.kind === 'string') return index;
    if (isPunct(token, '*') && isKeyword(tokens[index + 1], 'as') && isName(tokens[index + 2])) {
      pending.push({ imported: '*', local: tokens[index + 2].value });
      index += 3;
      continue;
    }
    if (token.kind === 'ident') {
      if (isKeyword(tokens[index + 1], 'as') && isName(tokens[index + 2])) {
        pending.push({ imported: token.value, local: tokens[index + 2].value });
        index += 3;
        continue;
      }
      pending.push({ imported: token.value, local: token.value });
    }
    index += 1;
  }
  const source = tokens[index + 1];
  if (!source || source.kind !== 'string') return index;
  const specifier = source.value.slice(1, -1);
  for (const entry of pending) {
    imports.push({ imported: entry.imported, local: entry.local, source: specifier, line: source.line });
  }
  return index + 1;
}
