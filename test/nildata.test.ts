import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NilDataError, nilBoolean, nilInteger, nilItems, nilMember, nilText, nilTextArray, parseNilData,
  type NilValue,
} from '../src/api/nildata';

/**
 * The reader is checked against the format specification rather than against one happy document,
 * because the documents it will read are hand-maintained and the failure mode of a lax reader is
 * a manifest that silently means something other than what it says.
 */

const doc = (...lines: string[]) => ['nildata 1', ...lines].join('\n');
const member = (value: NilValue, name: string) => nilMember(value, name);

// ------------------------------------------------------------------------------- the format

test('the specification’s own example parses to its stated shape', () => {
  const value = parseNilData(doc(
    'object',
    '  name is "Anomalous"',
    '  enabled is true',
    '  scale is -1.6',
    '  modules is an array',
    '    item is "shell"',
    '    item is "desktop"',
    '  end array',
    '  metadata is an object',
    '    "display name" is "NIL framework"',
    '  end object',
    'end object',
  ));
  assert.equal(nilText(member(value, 'name'), 'name'), 'Anomalous');
  assert.equal(nilBoolean(member(value, 'enabled'), 'enabled'), true);
  assert.deepEqual(member(value, 'scale'), { kind: 'decimal', token: '-1.6' });
  assert.deepEqual(nilTextArray(member(value, 'modules'), 'modules'), ['shell', 'desktop']);
  const metadata = member(value, 'metadata')!;
  assert.equal(nilText(member(metadata, 'display name'), 'name'), 'NIL framework');
});

test('a document must announce itself, and may hold only one root value', () => {
  assert.throws(() => parseNilData('object\nend object\n'), /begins with .nildata 1./);
  assert.throws(() => parseNilData(''), /empty/);
  assert.throws(() => parseNilData('nildata 2\nobject\nend object\n'), /begins with .nildata 1./);
  assert.throws(() => parseNilData(doc('"a"', '"b"')), /exactly one root value/);
});

test('both root container spellings are accepted, since writers use the short one', () => {
  for (const opening of ['object', 'an object']) {
    assert.equal(parseNilData(doc(opening, '  a is 1', 'end object')).kind, 'object');
  }
  for (const opening of ['array', 'an array']) {
    assert.equal(parseNilData(doc(opening, '  item is 1', 'end array')).kind, 'array');
  }
});

test('comments and blank lines are ignored, but a # inside text is text', () => {
  const value = parseNilData(doc(
    '# a leading comment',
    'object',
    '',
    '  pattern is "ERROR: #42 at line #7"   # a trailing comment',
    '  plain is "no hash"',
    'end object',
  ));
  assert.equal(nilText(member(value, 'pattern'), 'pattern'), 'ERROR: #42 at line #7');
  assert.equal(nilText(member(value, 'plain'), 'plain'), 'no hash');
});

test('CRLF and a byte-order mark are accepted, as readers are required to accept them', () => {
  const value = parseNilData('\uFEFFnildata 1\r\nobject\r\n  a is "b"\r\nend object\r\n');
  assert.equal(nilText(member(value, 'a'), 'a'), 'b');
});

test('number tokens are kept exactly, and the invalid spellings are refused', () => {
  const value = parseNilData(doc('object',
    '  big is 9007199254740993', '  negativeZero is -0.0', '  exponent is 1e400', '  plain is 42',
    'end object'));
  // Retained as written: pushing these through a double is exactly what the format forbids.
  assert.deepEqual(member(value, 'big'), { kind: 'integer', token: '9007199254740993' });
  assert.deepEqual(member(value, 'negativeZero'), { kind: 'decimal', token: '-0.0' });
  assert.deepEqual(member(value, 'exponent'), { kind: 'decimal', token: '1e400' });
  for (const bad of ['NaN', 'Infinity', '0x1f', '+1', '.5', '1.', '01']) {
    assert.throws(() => parseNilData(doc('object', `  n is ${bad}`, 'end object')), /Unrecognised value/, bad);
  }
});

test('an integer read refuses a decimal and refuses what a double would round', () => {
  const value = parseNilData(doc('object', '  big is 9007199254740993', '  frac is 1.5', '  ok is 7', 'end object'));
  assert.equal(nilInteger(member(value, 'ok'), 'ok'), 7);
  assert.throws(() => nilInteger(member(value, 'frac'), 'frac'), /whole number/);
  assert.throws(() => nilInteger(member(value, 'big'), 'big'), /outside the range/);
  assert.equal(nilInteger(member(value, 'missing'), 'missing', 4), 4, 'an absent field may have a default');
});

test('escapes decode, and the ones the format rejects are rejected', () => {
  const value = parseNilData(doc('object',
    String.raw`  escaped is "quote \" slash \\ solidus \/ tab \t newline \n unicode \u00e9"`,
    '  keepsText is "true"',
    'end object'));
  assert.equal(nilText(member(value, 'escaped'), 'e'), 'quote " slash \\ solidus / tab \t newline \n unicode é');
  // "true" stays text; it is not reinterpreted as a boolean.
  assert.deepEqual(member(value, 'keepsText'), { kind: 'text', value: 'true' });
  assert.throws(() => parseNilData(doc('object', String.raw`  a is "\q"`, 'end object')), /Unsupported escape/);
  assert.throws(() => parseNilData(doc('object', String.raw`  a is "\u00zz"`, 'end object')), /four hexadecimal digits/);
  assert.throws(() => parseNilData(doc('object', '  a is "unterminated', 'end object')), /missing its closing quote/);
});

test('duplicate names are refused even when spelled with different escapes', () => {
  assert.throws(() => parseNilData(doc('object', '  a is 1', '  a is 2', 'end object')), /Duplicate member name/);
  assert.throws(
    () => parseNilData(doc('object', '  ab is 1', String.raw`  "a\u0062" is 2`, 'end object')),
    /Duplicate member name/,
    'the format compares decoded names, so these are the same member',
  );
});

test('containers must be closed by their own keyword, and closed at all', () => {
  assert.throws(() => parseNilData(doc('object', '  a is an array', '  end object', 'end object')), /closes an array/);
  assert.throws(() => parseNilData(doc('object', '  a is an array', 'end array')), /unterminated container/);
  assert.throws(() => parseNilData(doc('object', 'end object', 'end object')), /closes nothing/);
});

test('an array entry must be `item`, but an object member may be named item', () => {
  assert.throws(() => parseNilData(doc('array', '  name is 1', 'end array')), /must read .item is value./);
  // `item` is an ASCII identifier, so it is a perfectly ordinary member name inside an object.
  const value = parseNilData(doc('object', '  item is 1', 'end object'));
  assert.equal(nilInteger(nilMember(value, 'item'), 'item'), 1);
});

test('a scalar may be the whole document, and a named value at the root may not', () => {
  assert.deepEqual(parseNilData(doc('"just text"')), { kind: 'text', value: 'just text' });
  assert.deepEqual(parseNilData(doc('null')), { kind: 'null' });
  assert.throws(() => parseNilData(doc('name is 1')), /needs a container/);
});

test('`list` is named in the refusal, because it is the mistake someone coming from YAML makes', () => {
  assert.throws(() => parseNilData(doc('object', '  a is list', 'end object')), /`list` is not a NILData type/);
});

test('an unquoted name must be an identifier', () => {
  assert.throws(() => parseNilData(doc('object', '  not-an-identifier is 1', 'end object')), /not an identifier; quote it/);
  const value = parseNilData(doc('object', '  "not-an-identifier" is 1', 'end object'));
  assert.equal(nilMember(value, 'not-an-identifier')!.kind, 'integer');
});

test('a quoted name containing " is " is still one name', () => {
  const value = parseNilData(doc('object', '  "what is this" is "that"', 'end object'));
  assert.equal(nilText(nilMember(value, 'what is this'), 'name'), 'that');
});

test('errors carry the line they are on, because a manifest is edited by hand', () => {
  try {
    parseNilData(doc('object', '  good is 1', '  bad is wrong', 'end object'));
    assert.fail('expected a refusal');
  } catch (error) {
    assert.ok(error instanceof NilDataError);
    assert.equal(error.line, 4);
    assert.match(error.message, /line 4/);
  }
});

test('empty containers are valid, and nesting is bounded', () => {
  const value = parseNilData(doc('object', '  a is an array', '  end array', '  b is an object', '  end object', 'end object'));
  assert.deepEqual(nilItems(member(value, 'a')!, 'a'), []);
  assert.equal(member(value, 'b')!.kind, 'object');

  const deep = ['nildata 1', 'object'];
  for (let level = 0; level < 40; level += 1) deep.push(`${'  '.repeat(level + 1)}a is an object`);
  assert.throws(() => parseNilData(deep.join('\n')), /more than 32 levels/);
});

test('a missing member reads as null rather than throwing, so optional fields stay optional', () => {
  const value = parseNilData(doc('object', '  a is 1', 'end object'));
  assert.equal(nilMember(value, 'absent'), null);
  assert.throws(() => nilMember({ kind: 'text', value: 'x' }, 'a'), /Expected an object/);
  assert.throws(() => nilItems({ kind: 'text', value: 'x' }, 'targets'), /targets must be an array/);
});

// ------------------------------------------------------------------- the real documents

test('the engine’s own project manifests parse', async () => {
  // Read from the engine checkout when it is beside this one; skipped when it is not, so the
  // suite still passes on a machine that only has Antimatter.
  const { existsSync, readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const engine = join(process.cwd(), '..', 'exec-nibz');
  if (!existsSync(engine)) return;
  let checked = 0;
  for (const game of ['nibz', 'nabs', 'nubz', 'heroos', 'unc', 'gehenna', 'unseen']) {
    const manifest = join(engine, game, 'nil.project.nildata');
    if (!existsSync(manifest)) continue;
    const value = parseNilData(readFileSync(manifest, 'utf8'));
    assert.equal(nilText(nilMember(value, 'schema'), 'schema'), 'nil.project.v1');
    assert.equal(nilText(nilMember(value, 'name'), 'name'), game);
    assert.ok(nilTextArray(nilMember(value, 'includePaths'), 'includePaths').length > 0);
    checked += 1;
  }
  assert.ok(checked > 0, 'the engine checkout was present but held no readable project manifests');
});
