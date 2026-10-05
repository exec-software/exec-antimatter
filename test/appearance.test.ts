import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { DEFAULT_APPEARANCE, normalizeAppearance, validateAppearancePatch } from '../src/api/appearance';
import { AppearanceSettingsStore, appearanceBackground, isAppearancePage, mayReadAppearance, mayUpdateAppearance } from '../src/main/appearance';

function fixture(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-appearance-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, file: join(root, 'private', 'appearance.json') };
}

test('appearance defaults and normalization never admit a CSS expression', () => {
  assert.deepEqual(normalizeAppearance(null), DEFAULT_APPEARANCE);
  assert.deepEqual(normalizeAppearance({ theme: 'light', secondaryAccent: '#ABcdEF' }), { theme: 'light', secondaryAccent: '#abcdef' });
  for (const invalid of ['red', '#abc', '#12345678', 'var(--something)', 'url(https://example.test)', '#123456; color:red', 123456, null]) {
    assert.equal(normalizeAppearance({ secondaryAccent: invalid }).secondaryAccent, '#33b7a6');
  }
  assert.equal(appearanceBackground(normalizeAppearance(null)), '#141414');
  assert.equal(appearanceBackground(normalizeAppearance({ theme: 'light' })), '#f6f5f2');
});

test('appearance updates strictly validate patches without accepting unsupported fields', () => {
  assert.deepEqual(validateAppearancePatch({ theme: 'light' }), { theme: 'light' });
  assert.deepEqual(validateAppearancePatch({ secondaryAccent: '#AABbCC' }), { secondaryAccent: '#aabbcc' });
  for (const invalid of [null, [], 'light', new Date(), { theme: 'system' }, { theme: undefined }, { secondaryAccent: 'transparent' }, { secondaryAccent: '#abc' }, { background: '#000000' }, JSON.parse('{"__proto__":{"theme":"light"}}')]) {
    assert.throws(() => validateAppearancePatch(invalid));
  }
});

test('appearance persists private atomic state and returns copies of its startup cache', (t) => {
  const { root, file } = fixture(t);
  const store = new AppearanceSettingsStore(file);
  assert.deepEqual(store.get(), DEFAULT_APPEARANCE);
  assert.deepEqual(store.update({ theme: 'light', secondaryAccent: '#FFAA99' }), { theme: 'light', secondaryAccent: '#ffaa99' });
  assert.equal(statSync(join(root, 'private')).mode & 0o777, 0o700);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { version: 1, theme: 'light', secondaryAccent: '#ffaa99' });
  assert.deepEqual(new AppearanceSettingsStore(file).get(), store.get());
  const external = store.get();
  external.theme = 'dark';
  writeFileSync(file, 'broken after startup');
  assert.equal(store.get().theme, 'light', 'first-paint reads must return the cache without re-reading disk');
  assert.equal(store.get().secondaryAccent, '#ffaa99');
});

test('appearance tolerates malformed, oversize, unknown-version and symlinked disk state', (t) => {
  const { root, file } = fixture(t);
  mkdirSync(join(root, 'private'));
  for (const content of ['not json', 'x'.repeat(5000), '{}', '[]', '{"version":2,"theme":"light"}', 'null']) {
    writeFileSync(file, content);
    assert.deepEqual(new AppearanceSettingsStore(file).get(), DEFAULT_APPEARANCE);
  }
  rmSync(file);
  const target = join(root, 'outside.json');
  writeFileSync(target, '{"version":1,"theme":"light","secondaryAccent":"#aabbcc"}');
  symlinkSync(target, file);
  assert.deepEqual(new AppearanceSettingsStore(file).get(), DEFAULT_APPEARANCE);
});

test('a failed appearance write leaves the cached selection unchanged and does not report success', (t) => {
  const { file } = fixture(t);
  const initial = new AppearanceSettingsStore(file);
  initial.update({ theme: 'light' });
  let writes = 0;
  const store = new AppearanceSettingsStore(file, () => { writes += 1; throw new Error('disk is full'); });
  assert.deepEqual(store.update({}), initial.get(), 'a no-op does not need a filesystem write');
  assert.equal(writes, 0);
  assert.throws(() => store.update({ secondaryAccent: '#ff0000' }), /disk is full/);
  assert.equal(writes, 1);
  assert.deepEqual(store.get(), initial.get());
  assert.deepEqual(new AppearanceSettingsStore(file).get(), initial.get());
});

test('appearance page matching accepts only the exact packaged or development entries', () => {
  const directory = '/application/renderer';
  assert.equal(isAppearancePage(pathToFileURL(join(directory, 'index.html')).href, 'index.html', directory), true);
  assert.equal(isAppearancePage(pathToFileURL(join(directory, 'about.html')).href, 'index.html', directory), false);
  assert.equal(isAppearancePage('file:///elsewhere/index.html', 'index.html', directory), false);
  assert.equal(isAppearancePage('https://example.test/index.html', 'index.html', directory), false);
  assert.equal(isAppearancePage('http://127.0.0.1:4175/', 'index.html', directory, 'http://127.0.0.1:4175/'), true);
  assert.equal(isAppearancePage('http://127.0.0.1:4175/index.html?dev=1', 'index.html', directory, 'http://127.0.0.1:4175/'), true);
  assert.equal(isAppearancePage('http://127.0.0.1:4175/about.html', 'about.html', directory, 'http://127.0.0.1:4175/'), true);
  assert.equal(isAppearancePage('http://127.0.0.1:4175/avatar.html', 'avatar.html', directory, 'http://127.0.0.1:4175/'), true);
  assert.equal(isAppearancePage('http://127.0.0.1:4175/recovery.html', 'recovery.html', directory, 'http://127.0.0.1:4175/'), true);
  assert.equal(isAppearancePage(pathToFileURL(join(directory, 'recovery.html')).href, 'recovery.html', directory), true);
  assert.equal(isAppearancePage(pathToFileURL(join(directory, 'recovery.html')).href, 'index.html', directory), false);
  assert.equal(isAppearancePage('http://127.0.0.1:4176/', 'index.html', directory, 'http://127.0.0.1:4175/'), false);
  assert.equal(isAppearancePage('http://127.0.0.1:4175/preview.html', 'index.html', directory, 'http://127.0.0.1:4175/'), false);
  assert.equal(isAppearancePage('http://user@127.0.0.1:4175/', 'index.html', directory, 'http://127.0.0.1:4175/'), false);
});

test('appearance read authority never grants preview or iframe access; only main can mutate', () => {
  for (const surface of ['main', 'about', 'avatar', 'recovery'] as const) {
    assert.equal(mayReadAppearance(surface, true, true), true);
    assert.equal(mayUpdateAppearance(surface, true, true), surface === 'main');
    assert.equal(mayReadAppearance(surface, false, true), false);
    assert.equal(mayUpdateAppearance(surface, false, true), false);
    assert.equal(mayReadAppearance(surface, true, false), false);
    assert.equal(mayUpdateAppearance(surface, true, false), false);
  }
  assert.equal(mayReadAppearance(null, true, true), false, 'an exact app URL in a preview is still not an app-owned window');
  assert.equal(mayUpdateAppearance(null, true, true), false);
});

test('preloads expose cached first-paint appearance but the avatar bridge has no appearance mutation', () => {
  const main = readFileSync(join(process.cwd(), 'src', 'preload', 'index.ts'), 'utf8');
  const avatar = readFileSync(join(process.cwd(), 'src', 'preload', 'avatar.ts'), 'utf8');
  assert.match(main, /sendSync\('appearance:initial'\)/);
  assert.match(main, /invoke\('appearance:update', patch\)/);
  assert.match(avatar, /sendSync\('appearance:initial'\)/);
  assert.match(avatar, /invoke\('appearance:get'\)/);
  assert.doesNotMatch(avatar, /appearance:update/);
  assert.match(avatar, /removeListener\('appearance:changed', listener\)/);
});
