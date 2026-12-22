import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  CODE_GRAPH_SCOPE, EXTRACTOR_REVISION, codeGraphDir, codeGraphEnabled, decodeFileRecord,
  disableCodeGraph, enableCodeGraph, encodeFileRecord, recordKey, type FileRecord,
} from '../src/api/codeGraph';
import { scanSource } from '../mcp/codeGraph/scan';
import { FileRecordStore, LITE_LIMITS, repoId } from '../mcp/codeGraph/records';

/**
 * `node:sqlite` arrived in Node 24. The MCP server always runs under the Node that Electron
 * bundles, so production is never without it, but `npm test` spawns the system Node. The index
 * tests are therefore conditional — and say so out loud, because a test that quietly skips for a
 * year is indistinguishable from one that passes.
 */
const sqliteAvailable = (): boolean => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require('node:sqlite');
    return true;
  } catch {
    return false;
  }
};
const INDEX_SKIP = 'needs node:sqlite (Node 24+): '
  + 'ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron scripts/test.mjs';

const workspace = (t: { after(fn: () => void): void }): string => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-codegraph-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};

test('extraction finds definitions, their spans, and the edges between them', () => {
  const source = [
    "import { helper, other as aliased } from './helpers';",
    '',
    'export interface Shape {',
    '  size: number;',
    '}',
    '',
    'export class Widget extends Base implements Shape {',
    '  size = 1;',
    '  render(): string {',
    '    return helper(this.size);',
    '  }',
    '}',
    '',
    'export const build = (count: number): Widget => {',
    '  const made = new Widget();',
    '  aliased(made);',
    '  return made;',
    '};',
    '',
  ].join('\n');
  const record = scanSource('src/widget.ts', source);

  const named = (name: string) => record.symbols.find((symbol) => symbol.name === name);
  assert.equal(named('Shape')?.kind, 'interface');
  assert.equal(named('Widget')?.kind, 'class');
  assert.equal(named('Widget')?.exported, true);
  assert.equal(named('render')?.kind, 'method');
  assert.equal(named('render')?.container, 'Widget');
  assert.equal(named('build')?.kind, 'const');

  // The span starts at the declaration, not the name, so a reader can see `export class`.
  const widget = named('Widget')!;
  assert.ok(source.slice(widget.startOffset, widget.endOffset).startsWith('export class Widget'));
  assert.ok(source.slice(widget.startOffset, widget.endOffset).trimEnd().endsWith('}'));

  const edge = (name: string, kind: string) =>
    record.references.find((reference) => reference.name === name && reference.kind === kind);
  assert.ok(edge('Base', 'extends'), 'extends edge');
  assert.ok(edge('Shape', 'implements'), 'implements edge');
  assert.equal(edge('helper', 'call')?.from, 'render');
  assert.equal(edge('Widget', 'new')?.from, 'build');

  assert.deepEqual(
    record.imports.map((entry) => `${entry.imported}->${entry.local}`).sort(),
    ['helper->helper', 'other->aliased'],
  );
  assert.equal(record.extractor, EXTRACTOR_REVISION);
});

test('a local binding inside a function is not a definition, but a multi-line one is', () => {
  const record = scanSource('src/local.ts', [
    'export function outer(): void {',
    '  const scratch = 1;',
    '  const shaped = (value: number): number => {',
    '    return value + scratch;',
    '  };',
    '  shaped(scratch);',
    '}',
  ].join('\n'));
  const names = record.symbols.map((symbol) => symbol.name);
  assert.ok(names.includes('outer'));
  assert.ok(names.includes('shaped'), 'a multi-line binding reads as a definition');
  assert.ok(!names.includes('scratch'), 'a one-line local binding does not');
});

test('an apostrophe in TSX prose does not swallow the rest of the file', () => {
  // A quote that reaches a newline was never a string: JavaScript forbids a raw newline inside
  // one. Without that rule, `don't` turned every following line into string content and the file
  // extracted to nothing.
  const record = scanSource('src/copy.tsx', [
    'export function Copy() {',
    '  return <p>It doesn\'t matter what this says.</p>;',
    '}',
    '',
    'export const after = (): number => 1;',
  ].join('\n'));
  assert.ok(record.symbols.some((symbol) => symbol.name === 'after'),
    'a definition after the apostrophe is still found');
});

test('a function returning an object type ends at its body, not at its return type', () => {
  const record = scanSource('src/shape.ts', [
    'export function describe(input: string): { name: string; size: number } {',
    '  const size = input.length;',
    '  return { name: input, size };',
    '}',
  ].join('\n'));
  const describe = record.symbols.find((symbol) => symbol.name === 'describe')!;
  assert.equal(describe.startLine, 1);
  assert.equal(describe.endLine, 4, 'the body brace, not the return-type brace, closes the span');
});

test('a record round-trips through the stored bytes, deterministically', () => {
  const record = scanSource('src/a.ts', 'export const value = 1;\n');
  const body = encodeFileRecord(record);
  assert.equal(body, encodeFileRecord(record), 'the same extraction encodes to the same bytes');
  assert.ok(!body.includes('\u0000'), 'Enigma Lite refuses a body containing NUL');
  const back = decodeFileRecord(body);
  assert.deepEqual(back, record);
  assert.equal(recordKey('src/a.ts'), 'cg/src/a.ts');
});

test('the record store refuses a foreign scope and holds Enigma compare-and-set semantics', (t) => {
  const root = workspace(t);
  const directory = join(root, 'records');
  const store = new FileRecordStore(directory, CODE_GRAPH_SCOPE);

  assert.deepEqual(store.get('cg/missing'), { found: false, body: '', version: 0 });

  const created = store.put('cg/one', '{"a":1}', 0);
  assert.deepEqual(created, { confirmed: true, code: 'ok', version: 1 });

  // A stale expected version is a confirmed refusal, and leaves the stored body alone.
  const stale = store.put('cg/one', '{"a":2}', 0);
  assert.equal(stale.code, 'conflict');
  assert.equal(stale.confirmed, true);
  assert.equal(store.get('cg/one').body, '{"a":1}');

  const replaced = store.put('cg/one', '{"a":2}', 1);
  assert.deepEqual(replaced, { confirmed: true, code: 'ok', version: 2 });
  assert.deepEqual(store.get('cg/one'), { found: true, body: '{"a":2}', version: 2 });

  // list_keys is the full ordered batch ENI-0009 describes: no prefix, no cursor.
  store.put('cg/two', '{}', 0);
  assert.deepEqual(store.listKeys().map((entry) => entry.key), ['cg/one', 'cg/two']);

  store.close();
  assert.throws(() => new FileRecordStore(directory, 'some.other.scope.v1'), /scope/);
});

test('the Lite profile enforces ENI-0012 ceilings', (t) => {
  const root = workspace(t);
  const store = new FileRecordStore(join(root, 'settings'), CODE_GRAPH_SCOPE, LITE_LIMITS);
  assert.deepEqual(store.limits(), { maxKeys: 16, maxBodyBytes: 65536, maxLiveBytes: 262144 });

  for (let index = 0; index < 16; index += 1) {
    assert.equal(store.put(`k${index}`, 'x', 0).code, 'ok');
  }
  assert.equal(store.put('k16', 'x', 0).code, 'limit', 'the seventeenth key is refused');
  assert.equal(store.put('big', 'x'.repeat(65537), 0).code, 'limit');
  assert.equal(store.put('k0', 'has\u0000nul', 1).code, 'invalid_text');
  store.close();
});

test('the graph is off until its directory exists, and deleting it turns it off again', (t) => {
  const root = workspace(t);
  assert.equal(codeGraphEnabled(root), false);

  enableCodeGraph(root);
  assert.equal(codeGraphEnabled(root), true);
  assert.ok(statSync(codeGraphDir(root)).isDirectory());
  // The shared `.antimatter` scaffolding ignores itself, so an index never reaches a remote.
  assert.ok(existsSync(join(root, '.antimatter', '.gitignore')));
  // Enabling the graph must not also switch local file history on; they are separate settings.
  assert.equal(existsSync(join(root, '.antimatter', 'history')), false);

  disableCodeGraph(root);
  assert.equal(codeGraphEnabled(root), false);
  assert.ok(existsSync(join(root, '.antimatter')), 'only the graph directory is removed');
});

test('repoId is stable for a path and differs between paths', () => {
  assert.equal(repoId('/one'), repoId('/one'));
  assert.notEqual(repoId('/one'), repoId('/two'));
  assert.match(repoId('/one'), /^[0-9a-f]{16}$/);
});

test('indexing, incremental refresh, and query', { skip: sqliteAvailable() ? false : INDEX_SKIP }, async (t) => {
  const { CodeGraphService } = await import('../mcp/codeGraph/service');
  const root = workspace(t);
  const source = join(root, 'src');
  mkdirSync(source, { recursive: true });
  writeFileSync(join(source, 'helpers.ts'), 'export function helper(value: number): number {\n  return value;\n}\n');
  writeFileSync(join(source, 'main.ts'), [
    "import { helper } from './helpers';",
    '',
    'export function run(): number {',
    '  return helper(1);',
    '}',
    '',
  ].join('\n'));

  const home = join(root, 'home');
  const service = new CodeGraphService({ workspace: root, home });
  t.after(() => service.close());

  const first = service.refresh();
  assert.equal(first.counts.files, 2);
  assert.equal(first.scanned, 2);
  assert.equal(first.unstored, 0);

  // Nothing changed, so nothing is re-read.
  assert.equal(service.refresh().scanned, 0);

  const found = service.explore('helper');
  assert.equal(found.definitions.length, 1);
  assert.equal(found.definitions[0].path, 'src/helpers.ts');
  assert.equal(found.totals.callers, 1);
  assert.equal(found.callers[0].path, 'src/main.ts');
  assert.equal(found.callers[0].from, 'run');
  assert.equal(found.dependents[0].path, 'src/main.ts');

  // A call resolves through the importing file's own import, not by a global name count.
  const caller = service.explore('run');
  const edge = caller.callees.find((callee) => callee.name === 'helper');
  assert.equal(edge?.via, 'import');
  assert.equal(edge?.definedAt, 'src/helpers.ts:1');

  // An edit the index has never seen is picked up when it is asked, not when it is committed.
  writeFileSync(join(source, 'main.ts'), [
    "import { helper } from './helpers';",
    '',
    'export function run(): number {',
    '  return helper(2);',
    '}',
    '',
    'export function added(): number {',
    '  return run();',
    '}',
    '',
  ].join('\n'));
  const after = service.refresh();
  assert.equal(after.scanned, 1, 'only the changed file is re-read');
  assert.equal(service.explore('added').definitions.length, 1);
  assert.equal(service.explore('run').totals.callers, 1);

  // A deleted file leaves the index.
  rmSync(join(source, 'helpers.ts'));
  const pruned = service.refresh();
  assert.equal(pruned.counts.files, 1);
  assert.equal(service.explore('helper').definitions.length, 0);
});

test('the index rebuilds from the records alone', { skip: sqliteAvailable() ? false : INDEX_SKIP }, async (t) => {
  const { CodeGraphService } = await import('../mcp/codeGraph/service');
  const root = workspace(t);
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'only.ts'), 'export function only(): void {}\nexport const uses = () => only();\n');

  const home = join(root, 'home');
  const first = new CodeGraphService({ workspace: root, home });
  const indexed = first.refresh();
  assert.equal(indexed.counts.files, 1);
  const before = first.explore('only');
  first.close();

  // This is the claim the three layers rest on: Enigma holds the truth, the index is derived.
  const second = new CodeGraphService({ workspace: root, home });
  const rebuilt = second.rebuildFromRecords();
  assert.equal(rebuilt.files, 1);
  second.close();

  const third = new CodeGraphService({ workspace: root, home });
  t.after(() => third.close());
  const after = third.explore('only');
  assert.deepEqual(after.definitions, before.definitions);
  assert.equal(after.totals.callers, before.totals.callers);
});

test('a store refusal is reported, not thrown, and never takes the index down', { skip: sqliteAvailable() ? false : INDEX_SKIP }, async (t) => {
  const { CodeGraphService } = await import('../mcp/codeGraph/service');
  const root = workspace(t);
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'one.ts'), 'export const one = 1;\n');

  // A durable store that is full, locked, or unreachable must not stop the model answering.
  const refusing = {
    backend: 'refusing',
    limits: () => LITE_LIMITS,
    get: () => ({ found: false, body: '', version: 0 }),
    put: () => ({ confirmed: true, code: 'capacity', version: 0 }),
    listKeys: () => [] as { key: string; version: number; length: number }[],
    close: () => {},
  };
  const service = new CodeGraphService({
    workspace: root, home: join(root, 'home'),
    records: refusing, settings: new FileRecordStore(join(root, 'settings'), CODE_GRAPH_SCOPE, LITE_LIMITS),
  });
  t.after(() => service.close());

  const summary = service.refresh();
  assert.equal(summary.unstored, 1, 'the refusal is counted');
  assert.equal(summary.counts.files, 1, 'and the query index is built anyway');
  assert.equal(service.explore('one').definitions.length, 1);
});
