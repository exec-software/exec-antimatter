/**
 * A reader for NILData, the NIL framework's structured data format.
 *
 * Antimatter already finds `nil.project.nildata` and hands it to the driver without reading it,
 * which is right: the driver owns that schema. This reader exists for the documents Antimatter
 * itself has to understand — the Nib workspace manifest, where the engine declares its own
 * targets and pipeline. Those could have been JSON, but a JSON manifest sitting beside seven
 * NILData project files is a foreign object in that repository, and the format is small enough
 * to read properly.
 *
 * Parse only. Serialization sorts keys and normalizes quoting, and getting that subtly wrong
 * would corrupt a file someone hand-maintains, so writing is not offered here.
 *
 * Faithful to `nil-framework/docs/standard-library/nildata.md`, including the parts that are
 * easy to get wrong: `#` begins a comment only outside quoted text, duplicate keys are an error
 * even when spelled with different escapes, number tokens are kept exactly rather than being
 * pushed through a double, and `list` is not a keyword.
 */

export type NilValue =
  | { kind: 'null' }
  | { kind: 'boolean'; value: boolean }
  /** The exact token, per the format's promise to retain large integers and negative zero. */
  | { kind: 'integer'; token: string }
  | { kind: 'decimal'; token: string }
  | { kind: 'text'; value: string }
  | { kind: 'object'; members: Map<string, NilValue> }
  | { kind: 'array'; items: NilValue[] };

export class NilDataError extends Error {
  constructor(message: string, readonly line: number) {
    super(line > 0 ? `${message} (line ${line})` : message);
    this.name = 'NilDataError';
  }
}

/** Bounds. A manifest is hand-written; anything past these is a generated file or a mistake. */
const MAX_BYTES = 1024 * 1024;
const MAX_LINES = 20000;
const MAX_DEPTH = 32;

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** JSON's decimal grammar: no leading zeros, no bare `+`, no `.5`, no `1.`, no hex, no NaN. */
const NUMBER = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/;

/**
 * Strip a trailing comment, honouring quotes.
 *
 * Splitting on the first `#` would truncate `pattern is "ERROR: #\\d+"` into an unterminated
 * string, so this walks the line and only treats `#` as a comment when it is not inside quoted
 * text. A backslash inside quotes escapes the next character, so `"\\\""` does not end the string.
 */
function stripComment(line: string, number: number): string {
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (quoted) {
      if (character === '\\') {
        if (index + 1 >= line.length) throw new NilDataError('A text value ends with an incomplete escape.', number);
        index += 1;
      } else if (character === '"') quoted = false;
    } else if (character === '"') quoted = true;
    else if (character === '#') return line.slice(0, index);
  }
  if (quoted) throw new NilDataError('A text value is missing its closing quote.', number);
  return line;
}

/** Decode one quoted token starting at `start`, returning the text and the index after it. */
function readText(source: string, start: number, number: number): { value: string; next: number } {
  let out = '';
  let index = start + 1;
  for (; index < source.length; index += 1) {
    const character = source[index];
    if (character === '"') return { value: out, next: index + 1 };
    if (character === '\\') {
      const escape = source[index + 1];
      index += 1;
      if (escape === 'u') {
        const hex = source.slice(index + 1, index + 5);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new NilDataError('A \\u escape needs four hexadecimal digits.', number);
        out += String.fromCharCode(parseInt(hex, 16));
        index += 4;
        continue;
      }
      const simple: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
      if (!(escape in simple)) throw new NilDataError(`Unsupported escape \\${escape ?? ''} in a text value.`, number);
      out += simple[escape];
      continue;
    }
    // Raw control characters are rejected; a literal newline cannot reach here, being line-based.
    if (character < ' ') throw new NilDataError('A text value contains a raw control character.', number);
    out += character;
  }
  throw new NilDataError('A text value is missing its closing quote.', number);
}

/** A whole line that must be exactly one scalar, `an object` or `an array`. */
function readValue(token: string, number: number): NilValue | 'object' | 'array' {
  if (token === 'an object' || token === 'object') return 'object';
  if (token === 'an array' || token === 'array') return 'array';
  if (token === 'null') return { kind: 'null' };
  if (token === 'true') return { kind: 'boolean', value: true };
  if (token === 'false') return { kind: 'boolean', value: false };
  if (token.startsWith('"')) {
    const { value, next } = readText(token, 0, number);
    if (next !== token.length) throw new NilDataError('A value has trailing characters after its text.', number);
    return { kind: 'text', value };
  }
  if (NUMBER.test(token)) {
    const decimal = token.includes('.') || token.includes('e') || token.includes('E');
    return decimal ? { kind: 'decimal', token } : { kind: 'integer', token };
  }
  if (token === 'list') throw new NilDataError('`list` is not a NILData type; use `an array`.', number);
  throw new NilDataError(`Unrecognised value: ${JSON.stringify(token)}.`, number);
}

/** Split `key is value` / `item is value`, with the key possibly quoted and containing ` is `. */
function splitStatement(line: string, number: number): { key: string; value: string } {
  if (line.startsWith('"')) {
    const { value: key, next } = readText(line, 0, number);
    const rest = line.slice(next);
    if (!rest.startsWith(' is ')) throw new NilDataError('A quoted name must be followed by `is`.', number);
    return { key, value: rest.slice(4).trim() };
  }
  const separator = line.indexOf(' is ');
  if (separator < 0) throw new NilDataError('A statement must read `name is value`.', number);
  return { key: line.slice(0, separator).trim(), value: line.slice(separator + 4).trim() };
}

/**
 * Parse a NILData document into one value.
 *
 * `source` is the file's text. Errors carry the line number, because a manifest is edited by
 * hand and "something is wrong with the manifest" is not a usable report.
 */
export function parseNilData(source: string): NilValue {
  if (source.length > MAX_BYTES) throw new NilDataError('The document is larger than 1 MiB.', 0);
  // A BOM is not part of the document; CRLF is accepted, as the format says readers must.
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines.length > MAX_LINES) throw new NilDataError('The document has more than 20000 lines.', 0);

  interface Frame { value: NilValue & { kind: 'object' | 'array' } }
  const stack: Frame[] = [];
  let root: NilValue | null = null;
  let header = false;
  let index = 0;

  const place = (value: NilValue, key: string | null, number: number): void => {
    const frame = stack[stack.length - 1];
    if (!frame) {
      if (root !== null) throw new NilDataError('A document contains exactly one root value.', number);
      root = value;
      return;
    }
    if (frame.value.kind === 'object') {
      if (key === null) throw new NilDataError('An object member must be named; `item is` belongs in an array.', number);
      // Compared after decoding, so "a\u0062" and "ab" collide as the format requires.
      if (frame.value.members.has(key)) throw new NilDataError(`Duplicate member name ${JSON.stringify(key)}.`, number);
      frame.value.members.set(key, value);
      return;
    }
    if (key !== 'item') throw new NilDataError('An array entry must read `item is value`.', number);
    frame.value.items.push(value);
  };

  for (; index < lines.length; index += 1) {
    const number = index + 1;
    const line = stripComment(lines[index], number).trim();
    if (!line) continue;

    if (!header) {
      if (line !== 'nildata 1') throw new NilDataError('A NILData document begins with `nildata 1`.', number);
      header = true;
      continue;
    }

    if (line === 'end object' || line === 'end array') {
      const frame = stack.pop();
      const expected = line === 'end object' ? 'object' : 'array';
      if (!frame) throw new NilDataError(`\`${line}\` closes nothing.`, number);
      if (frame.value.kind !== expected) {
        throw new NilDataError(`\`${line}\` closes ${frame.value.kind === 'array' ? 'an array' : 'an object'}.`, number);
      }
      continue;
    }

    /*
     * At the root there is no `name is` — the line is the document's single value, container or
     * scalar. `nildata 1` followed by `"just text"` is a valid document, and reading it as a
     * statement reported a missing `is` instead of accepting it.
     */
    const atRoot = stack.length === 0;
    if (atRoot && root !== null) throw new NilDataError('A document contains exactly one root value.', number);
    if (atRoot && line.includes(' is ') && !line.startsWith('"')) {
      throw new NilDataError('A named value needs a container; open `object` first.', number);
    }
    const { key, value } = atRoot ? { key: null as string | null, value: line } : splitStatement(line, number);
    if (key !== null && key !== 'item' && !IDENTIFIER.test(key) && !lines[index].trimStart().startsWith('"')) {
      throw new NilDataError(`Member name ${JSON.stringify(key)} is not an identifier; quote it.`, number);
    }

    const parsed = readValue(value, number);
    if (parsed === 'object' || parsed === 'array') {
      if (stack.length >= MAX_DEPTH) throw new NilDataError('The document nests more than 32 levels deep.', number);
      const container: NilValue & { kind: 'object' | 'array' } = parsed === 'object'
        ? { kind: 'object', members: new Map() }
        : { kind: 'array', items: [] };
      place(container, key, number);
      stack.push({ value: container });
      continue;
    }
    place(parsed, key, number);
  }

  if (!header) throw new NilDataError('The document is empty.', 0);
  if (stack.length > 0) throw new NilDataError(`${stack.length} unterminated container(s) at end of document.`, lines.length);
  if (root === null) throw new NilDataError('The document declares no root value.', lines.length);
  return root;
}

/* ------------------------------------------------------------------ checked accessors
 * Mirrors the library's own API: every read is checked and names what it wanted, so a
 * malformed manifest produces "targets must be an array" rather than a TypeError later on.
 */

export const nilKind = (value: NilValue): NilValue['kind'] => value.kind;

export function nilMember(value: NilValue, name: string): NilValue | null {
  if (value.kind !== 'object') throw new NilDataError(`Expected an object to read "${name}" from, found ${value.kind}.`, 0);
  return value.members.get(name) ?? null;
}

export function nilItems(value: NilValue | null, label: string): NilValue[] {
  if (!value) throw new NilDataError(`${label} must be an array.`, 0);
  if (value.kind !== 'array') throw new NilDataError(`${label} must be an array, found ${value.kind}.`, 0);
  return value.items;
}

export function nilText(value: NilValue | null, label: string): string {
  if (!value || value.kind !== 'text') throw new NilDataError(`${label} must be text.`, 0);
  return value.value;
}

export function nilBoolean(value: NilValue | null, label: string, fallback?: boolean): boolean {
  if (!value) {
    if (fallback !== undefined) return fallback;
    throw new NilDataError(`${label} must be true or false.`, 0);
  }
  if (value.kind !== 'boolean') throw new NilDataError(`${label} must be true or false.`, 0);
  return value.value;
}

/** Integers only, and only those a double represents exactly — a count or a timeout. */
export function nilInteger(value: NilValue | null, label: string, fallback?: number): number {
  if (!value) {
    if (fallback !== undefined) return fallback;
    throw new NilDataError(`${label} must be a whole number.`, 0);
  }
  if (value.kind !== 'integer') throw new NilDataError(`${label} must be a whole number.`, 0);
  const parsed = Number(value.token);
  if (!Number.isSafeInteger(parsed)) throw new NilDataError(`${label} is outside the range this field supports.`, 0);
  return parsed;
}

/** Optional text, for fields a manifest may leave out entirely. */
export function nilOptionalText(value: NilValue | null, label: string): string | null {
  if (!value || value.kind === 'null') return null;
  return nilText(value, label);
}

/** An array of text, which several manifest fields are. */
export function nilTextArray(value: NilValue | null, label: string): string[] {
  if (!value) return [];
  return nilItems(value, label).map((item, index) => nilText(item, `${label}[${index}]`));
}
