import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DEFAULT_ASSISTANT, LEGACY_ASSISTANT, renderAssistantIdentity, validateAssistantPatch } from '../src/api/setup';
import { SetupStore } from '../src/main/setup';

function fixture(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-setup-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, file: join(root, 'private', 'setup.json') };
}

test('fresh setup resumes after a restart even when startup created configuration files', (t) => {
  const { file } = fixture(t);
  const first = new SetupStore(file, () => false);
  assert.equal(first.get().showOnStartup, true);
  assert.equal(new SetupStore(file, () => true).get().showOnStartup, true);
  assert.deepEqual(first.get().assistant, DEFAULT_ASSISTANT);
  assert.equal(first.get().assistant.name, 'Atoma');
  assert.match(first.get().assistant.personality, /engineering colleague.*verify the result.*required approvals/);
  first.complete(1234);
  assert.deepEqual(new SetupStore(file, () => true).get(), { assistant: DEFAULT_ASSISTANT, completedAt: 1234, showOnStartup: false });
});

test('existing users can revisit setup without an automatic wizard or overwritten choices', (t) => {
  const { file } = fixture(t);
  const store = new SetupStore(file, () => true);
  assert.deepEqual(store.get().assistant, { name: 'Antimatter', personality: '' });
  assert.equal(store.get().showOnStartup, false);
  assert.equal(existsSync(file), false);
  store.updateAssistant({ name: 'Ada', personality: 'Ask good questions.\nBe direct.' });
  store.updateAssistant({ name: 'Nova' });
  const restarted = new SetupStore(file, () => true);
  assert.equal(restarted.get().showOnStartup, false);
  assert.equal(restarted.get().assistant.personality, 'Ask good questions.\nBe direct.');
  restarted.complete(1234);
  restarted.complete(5678);
  assert.equal(restarted.get().completedAt, 1234);
  assert.equal(restarted.get().assistant.name, 'Nova');
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('loading existing version 1 profiles preserves custom choices and the fallback for missing fields', (t) => {
  const { root, file } = fixture(t);
  mkdirSync(join(root, 'private'));
  const fixtures = [
    { saved: { name: 'Nova', personality: 'Be direct.\nKeep focus.' }, expected: { name: 'Nova', personality: 'Be direct.\nKeep focus.' } },
    { saved: { name: 'Atoma', personality: '' }, expected: { name: 'Atoma', personality: '' } },
    { saved: { name: 'Ada' }, expected: { name: 'Ada', personality: '' } },
    { saved: { personality: 'Ask good questions.' }, expected: { name: 'Antimatter', personality: 'Ask good questions.' } },
    { saved: {}, expected: { name: 'Antimatter', personality: '' } },
  ];
  const rejectWrite = (): never => { throw new Error('loading a saved profile must not rewrite it'); };
  for (const { saved, expected } of fixtures) {
    const original = `${JSON.stringify({ version: 1, assistant: saved, completedAt: 1234 }, null, 2)}\n\n`;
    writeFileSync(file, original);
    const state = new SetupStore(file, () => false, rejectWrite).get();
    assert.deepEqual(state, { assistant: expected, completedAt: 1234, showOnStartup: false });
    assert.equal(readFileSync(file, 'utf8'), original);
  }
});

test('failed writes cannot publish a changed assistant or completed setup', (t) => {
  const { file } = fixture(t);
  new SetupStore(file, () => false).updateAssistant({ name: 'Ada' });
  const before = readFileSync(file, 'utf8');
  const store = new SetupStore(file, () => true, () => { throw new Error('disk full'); });
  assert.throws(() => store.updateAssistant({ personality: 'changed' }), /disk full/);
  assert.throws(() => store.complete(), /disk full/);
  assert.deepEqual(store.get(), { assistant: { name: 'Ada', personality: DEFAULT_ASSISTANT.personality }, completedAt: null, showOnStartup: true });
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.throws(() => store.complete(0), /completion time/);
});

test('invalid, symlinked and oversize settings never interrupt an established installation', (t) => {
  const { root, file } = fixture(t);
  mkdirSync(join(root, 'private'));
  for (const content of ['not json', 'x'.repeat(40000), '[]', '{"version":99}', '{"version":1}', '{"version":1,"assistant":{"name":""},"completedAt":null}']) {
    writeFileSync(file, content);
    const state = new SetupStore(file, () => false).get();
    assert.equal(state.showOnStartup, false);
    assert.deepEqual(state.assistant, LEGACY_ASSISTANT);
    assert.equal(readFileSync(file, 'utf8'), content);
  }
  rmSync(file);
  const outside = join(root, 'outside');
  writeFileSync(outside, '{}');
  symlinkSync(outside, file);
  assert.equal(new SetupStore(file, () => false).get().showOnStartup, false);
  assert.equal(readFileSync(outside, 'utf8'), '{}');
});

test('assistant patches reject malformed fields and returned snapshots cannot mutate state', (t) => {
  const { file } = fixture(t);
  for (const value of [null, [], new Date(), { enabled: true }, { name: '' }, { name: 'a\nb' }, { name: 'a'.repeat(61) }, { personality: false }, { personality: 'a'.repeat(4001) }]) {
    assert.throws(() => validateAssistantPatch(value));
  }
  assert.deepEqual(validateAssistantPatch({ name: ' Ada ', personality: ' hi\r\nthere ' }), { name: 'Ada', personality: 'hi\nthere' });
  const store = new SetupStore(file, () => false);
  store.get().assistant.name = 'changed outside';
  assert.equal(store.get().assistant.name, 'Atoma');
});

test('assistant identity keeps the established generic and custom prompts alongside the Atoma default', () => {
  assert.equal(renderAssistantIdentity({ name: 'Antimatter', personality: '' }), '');
  assert.match(renderAssistantIdentity({ name: 'Atoma', personality: '' }), /Your name is "Atoma"/);
  const official = renderAssistantIdentity(DEFAULT_ASSISTANT);
  assert.match(official, /^Your name is "Atoma"[\s\S]*Use this default working style/);
  assert.ok(official.includes(DEFAULT_ASSISTANT.personality));
  assert.equal(renderAssistantIdentity({ name: 'Ada', personality: 'Be concise.' }),
    'Your name is "Ada". You are the user\'s main assistant in Antimatter.\n' +
    'The user has chosen this personality and working style for you:\nBe concise.\n' +
    'This identity does not change your available tools, permissions, or the role assigned to a specialist agent.');
});
