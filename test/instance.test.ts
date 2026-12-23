import assert from 'node:assert/strict';
import test from 'node:test';
import { instanceName, useInstanceProfile } from '../src/main/instance';
import type { App } from 'electron';

/** Just enough of Electron's app to see where the paths were pointed. */
function fakeApp(userData = '/home/someone/.config/antimatter') {
  const paths = new Map<string, string>([['userData', userData]]);
  return {
    app: {
      getPath: (name: string) => paths.get(name) ?? '',
      setPath: (name: string, value: string) => { paths.set(name, value); },
    } as unknown as App,
    paths,
  };
}

test('no instance named means the ordinary profile, untouched', () => {
  const { app, paths } = fakeApp();
  assert.equal(useInstanceProfile(app, {}), null);
  assert.equal(paths.get('userData'), '/home/someone/.config/antimatter');
});

test('a named instance gets its own profile beside the real one', () => {
  const { app, paths } = fakeApp();
  assert.equal(useInstanceProfile(app, { ANTIMATTER_INSTANCE: 'sandbox' }), 'sandbox');
  assert.equal(paths.get('userData'), '/home/someone/.config/antimatter-sandbox');
});

test('the session follows the profile', () => {
  // Or the sandbox warms the real instance's caches, which is a subtle way to be affected by a
  // process you believed was isolated.
  const { app, paths } = fakeApp();
  useInstanceProfile(app, { ANTIMATTER_INSTANCE: 'sandbox' });
  assert.equal(paths.get('sessionData'), '/home/someone/.config/antimatter-sandbox/session');
});

test('a name with a path separator is refused, not sanitised', () => {
  // It becomes a directory name and comes from the environment, so it is checked rather than
  // trusted. Escaping the directory would look, to the person, like their settings vanishing.
  for (const bad of ['../elsewhere', 'a/b', '/absolute', 'has space', '', '  ']) {
    const { app, paths } = fakeApp();
    assert.equal(useInstanceProfile(app, { ANTIMATTER_INSTANCE: bad }), null, `should refuse ${JSON.stringify(bad)}`);
    assert.equal(paths.get('userData'), '/home/someone/.config/antimatter',
      `should leave the real profile alone for ${JSON.stringify(bad)}`);
  }
});

test('a refused name falls back to the ordinary instance rather than guessing', () => {
  assert.equal(instanceName({ ANTIMATTER_INSTANCE: 'bad/name' }), null);
});

test('ordinary names are accepted, including hyphens and digits', () => {
  assert.equal(instanceName({ ANTIMATTER_INSTANCE: 'sandbox' }), 'sandbox');
  assert.equal(instanceName({ ANTIMATTER_INSTANCE: 'ui-2' }), 'ui-2');
  assert.equal(instanceName({ ANTIMATTER_INSTANCE: ' trimmed ' }), 'trimmed');
});

test('a name too long to be a tidy directory is refused', () => {
  assert.equal(instanceName({ ANTIMATTER_INSTANCE: 'x'.repeat(40) }), null);
});
