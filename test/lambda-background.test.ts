import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BackgroundStore } from '../src/main/lambdaBackground';
import { normalizeBackground, validateBackgroundPage } from '../src/api/lambdaBackground';

const workspace = () => {
  const root = mkdtempSync(join(tmpdir(), 'lambda-bg-'));
  return { root, store: new BackgroundStore(join(root, 'background')) };
};

const png = (path: string) => { writeFileSync(path, Buffer.from('89504e470d0a1a0a', 'hex')); return path; };

test('a chosen image is copied in, served by url, and survives the original being deleted', (t) => {
  const { root, store } = workspace();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const original = png(join(root, 'holiday.png'));

  const choice = store.adopt(original, 'image');
  assert.equal(choice.source, 'image');
  assert.equal(choice.name, 'holiday.png');
  assert.match(choice.url, /^antimatter-wallpaper:\/\/media\/image\.png\?v=/);

  rmSync(original);
  // Copied, not referenced: moving or deleting the original must not break the background.
  assert.ok(store.resolve(choice.url).endsWith('/image.png'));
  assert.deepEqual(store.get(), choice, 'and the choice is what comes back after a restart');
});

test('one file per kind: adopting again replaces rather than accumulates', (t) => {
  const { root, store } = workspace();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  store.adopt(png(join(root, 'first.png')), 'image');
  const second = store.adopt(png(join(root, 'second.jpg')), 'image');

  const kept = readdirSync(join(root, 'background', 'media'));
  assert.deepEqual(kept, ['image.jpg'], 'the old one is gone, not orphaned');
  assert.equal(second.name, 'second.jpg');
  assert.notEqual(new URL(second.url).search, '', 'and the url changes, so the renderer reloads it');
});

test('the scheme serves only what is inside its own directory', (t) => {
  const { root, store } = workspace();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const secret = join(root, 'secret.png');
  png(secret);
  store.adopt(png(join(root, 'wallpaper.png')), 'image');

  for (const url of [
    'antimatter-wallpaper://media/../../../etc/passwd',
    'antimatter-wallpaper://media/%2e%2e%2f%2e%2e%2fsecret.png',
    'antimatter-wallpaper://elsewhere/image.png',
    'antimatter-wallpaper://media/missing.png',
  ]) {
    assert.throws(() => store.resolve(url), new RegExp('.'), `served ${url}`);
  }

  // A symbolic link planted inside the directory must not reach out of it either.
  symlinkSync(secret, join(root, 'background', 'media', 'link.png'));
  assert.throws(() => store.resolve('antimatter-wallpaper://media/link.png'));
});

test('a background only takes files it can actually show', (t) => {
  const { root, store } = workspace();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.throws(() => store.adopt(png(join(root, 'notes.txt')), 'image'), /Choose an image/);
  assert.throws(() => store.adopt(png(join(root, 'photo.png')), 'video'), /Choose a video/);
});

test('clearing forgets the file as well as the choice', (t) => {
  const { root, store } = workspace();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  store.adopt(png(join(root, 'wallpaper.png')), 'image');
  store.set({ treatment: 'crt' });
  const cleared = store.clear();
  assert.equal(cleared.source, 'none');
  assert.equal(cleared.url, '');
  assert.equal(cleared.treatment, 'crt', 'clearing the backdrop preserves the display effect');
  assert.deepEqual(readdirSync(join(root, 'background', 'media')), [],
    'a background you turned off should not still be on disk');
});

test('a live background must be an https page, and nothing else', () => {
  assert.equal(validateBackgroundPage('https://executesoftware.com'), 'https://executesoftware.com/');
  for (const bad of ['file:///etc/passwd', 'http://example.com', 'javascript:alert(1)', '', 'not a url']) {
    assert.throws(() => validateBackgroundPage(bad), new RegExp('.'), `allowed ${bad}`);
  }
});

test('an unreadable preference is no background, never a crash', () => {
  assert.equal(normalizeBackground(undefined).source, 'none');
  assert.equal(normalizeBackground('nonsense').source, 'none');
  assert.equal(normalizeBackground({ source: 'image' }).source, 'none', 'a source with no url is no source');
  assert.equal(normalizeBackground({ source: 'spinning cube', url: 'x' }).source, 'none');
  assert.equal(normalizeBackground({ source: 'image', url: 'x', dim: 44 }).dim, 0.45, 'a mad value falls back');
  assert.equal(normalizeBackground({ source: 'image', url: 'x', treatment: 'plasma' }).treatment, 'none');
});

test('a stored background that names a missing file is still a legal choice', (t) => {
  const { root, store } = workspace();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'background'), { recursive: true });
  writeFileSync(join(root, 'background', 'background.json'), JSON.stringify({
    source: 'image', url: 'antimatter-wallpaper://media/gone.png', dim: 0.5,
  }));
  // The preference survives; the scheme is what refuses. A missing file must not wedge settings.
  assert.equal(store.get().source, 'image');
  assert.throws(() => store.resolve('antimatter-wallpaper://media/gone.png'));
});
