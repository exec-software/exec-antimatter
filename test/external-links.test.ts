import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { isAllowedExternalUrl, protectAppNavigation } from '../src/main/externalLinks';

test('external links permit only web and email protocols', () => {
  for (const url of [
    'https://example.test/docs',
    'http://127.0.0.1:6768/v1/models',
    'mailto:hello@example.test',
    'HTTPS://EXAMPLE.TEST',
  ]) {
    assert.equal(isAllowedExternalUrl(url), true, url);
  }

  for (const url of [
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,hello',
    'ssh://example.test',
    'vscode://file/tmp/project',
    '/relative/path',
    'not a URL',
  ]) {
    assert.equal(isAllowedExternalUrl(url), false, url);
  }
});

test('app navigation keeps the main frame on the app page and opens only safe popups externally', () => {
  const appPage = 'file:///fixture/antimatter/index.html';
  const externalPage = 'https://example.test/docs';
  const opened: string[] = [];
  type PopupHandler = (details: { url: string }) => { action: string };
  let popup: PopupHandler | undefined;
  const contents = Object.assign(new EventEmitter(), {
    setWindowOpenHandler(handler: PopupHandler) { popup = handler; },
  });
  // Electron types `on()` as returning a full WebContents for chaining. The guard only registers listeners.
  const navigationTarget = contents as unknown as Parameters<typeof protectAppNavigation>[0];
  protectAppNavigation(navigationTarget, (url) => url === appPage, async (url) => {
    opened.push(url);
  });

  function blocked(event: string, url: string, isMainFrame: boolean): boolean {
    let prevented = false;
    contents.emit(event, { url, isMainFrame, preventDefault() { prevented = true; } });
    return prevented;
  }
  assert.equal(blocked('will-navigate', appPage, true), false);
  assert.equal(blocked('will-navigate', externalPage, true), true);
  assert.equal(blocked('will-redirect', appPage, true), false);
  assert.equal(blocked('will-redirect', externalPage, true), true);
  assert.equal(blocked('will-redirect', externalPage, false), false);

  assert.ok(popup);
  assert.deepEqual(popup({ url: externalPage }), { action: 'deny' });
  assert.deepEqual(popup({ url: 'custom-preview://fixture/item' }), { action: 'deny' });
  assert.deepEqual(opened, [externalPage]);
});
