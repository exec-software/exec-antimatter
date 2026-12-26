/**
 * A plugin's actions, as commands.
 *
 * Lambda draws no menu bar and no toolbar, so the palette is where a plugin's actions go. That
 * makes this module the only path between an installed plugin and a person who wants to use it,
 * and the failure it is written against is silence: an action that is adopted once and then
 * never asked again, or one that throws on the way in and takes the palette with it.
 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { adoptPluginActions } from '../lambda/ui/plugin-commands';
import { adoptCommands, commands } from '../lambda/core/commands';
import { emptyLattice } from '../lambda/core/lattice';
import { getToasts } from '../renderer/src/toasts';
import type { PluginActionContext, PluginActionDef } from '../renderer/src/plugins/types';

const context = { lattice: emptyLattice(), selected: null, canUndo: false, canRedo: false };

const action = (id: string, extra: Partial<PluginActionDef> = {}): PluginActionDef =>
  ({ id, title: id, ...extra } as PluginActionDef);

/** Only the parts this module reads; the real snapshot carries settings and panels as well. */
const snapshot = (parts: {
  actions?: PluginActionDef[];
  menus?: { id: string; title: string; actions: string[] }[];
  toolbars?: { id: string; title: string; actions?: string[] }[];
}) => ({
  plugins: [], settings: [], toolWindows: [],
  actions: parts.actions ?? [],
  menus: parts.menus ?? [],
  toolbars: parts.toolbars ?? [],
}) as unknown as Parameters<typeof adoptPluginActions>[0];

const host = (over: Partial<{ runAction(id: string): Promise<boolean> }> = {}) => ({
  runAction: async () => true,
  ...over,
}) as PluginActionContext & { runAction(id: string): Promise<boolean> };

const mine = () => commands().filter((entry) => entry.id.startsWith('plugin.'));

/* Each test says what is installed; none of them inherits the last one's plugins. */
const clear = () => adoptCommands('plugins', []);

test('an action becomes a command in the palette', () => {
  clear();
  adoptPluginActions(snapshot({
    actions: [action('snitch.open', { title: 'Snitch', description: 'Open issues and requests' })],
  }), host());

  const [command] = mine();
  assert.ok(command, 'the action should be in the palette');
  assert.equal(command.id, 'plugin.snitch.open');
  assert.equal(command.title, 'Snitch');
  assert.equal(command.description, 'Open issues and requests');
  clear();
});

test('the menu it came from survives as the category', () => {
  clear();
  adoptPluginActions(snapshot({
    actions: [action('goetic.board'), action('playground.open')],
    menus: [{ id: 'tools', title: 'Tools', actions: ['goetic.board'] }],
    toolbars: [{ id: 'dev', title: 'Developer', actions: ['playground.open'] }],
  }), host());

  const by = new Map(mine().map((entry) => [entry.id, entry.category]));
  assert.equal(by.get('plugin.goetic.board'), 'Tools', 'a menu names the group');
  assert.equal(by.get('plugin.playground.open'), 'Developer', 'a toolbar does too, when no menu claims it');
  clear();
});

test('an action in no menu and no toolbar still says where it came from', () => {
  clear();
  adoptPluginActions(snapshot({ actions: [action('loose.thing')] }), host());
  assert.equal(mine()[0].category, 'Plugins');
  assert.match(mine()[0].description, /under Plugins/, 'with no description of its own, it borrows the group');
  clear();
});

test('availability is asked of the live host, not of a snapshot taken at adoption', () => {
  clear();
  let ready = false;
  adoptPluginActions(
    snapshot({ actions: [action('build.run', { enabled: () => ready })] }),
    host(),
  );

  const [command] = mine();
  assert.equal(command.available(context), false, 'nothing to build yet');
  ready = true;
  assert.equal(command.available(context), true, 'the same command, asked again, after the world moved');
  clear();
});

test('a plugin predicate that throws hides its command rather than taking the palette down', () => {
  clear();
  adoptPluginActions(snapshot({
    actions: [
      action('broken.one', { visible: () => { throw new Error('plugin is confused'); } }),
      action('fine.one'),
    ],
  }), host());

  const all = mine();
  assert.equal(all.length, 2, 'both are listed; one of them will decline');
  assert.equal(all.find((entry) => entry.id === 'plugin.broken.one')!.available(context), false);
  assert.equal(all.find((entry) => entry.id === 'plugin.fine.one')!.available(context), true);
  clear();
});

test('running a command runs the plugin action, and applies nothing to the lattice', () => {
  clear();
  const asked: string[] = [];
  adoptPluginActions(
    snapshot({ actions: [action('terminal.open')] }),
    host({ runAction: async (id) => { asked.push(id); return true; } }),
  );

  const effect = mine()[0].run(context);
  assert.deepEqual(effect, {}, 'a plugin action is not a change to the arrangement');
  assert.deepEqual(asked, ['terminal.open']);
  clear();
});

test('an action that reports itself unavailable says so where a person will see it', async () => {
  clear();
  adoptPluginActions(
    snapshot({ actions: [action('absent.one', { title: 'Absent' })] }),
    host({ runAction: async () => false }),
  );

  const before = getToasts().length;
  mine()[0].run(context);
  await new Promise((settle) => setTimeout(settle, 10));
  const raised = getToasts().slice(before);
  assert.equal(raised.length, 1, 'silence would read as the palette being broken');
  assert.equal(raised[0].tone, 'warning');
  assert.match(raised[0].title, /Absent/);
  clear();
});

test('an action that throws reports what went wrong, not that something did', async () => {
  clear();
  adoptPluginActions(
    snapshot({ actions: [action('angry.one', { title: 'Angry' })] }),
    host({ runAction: async () => { throw new Error('no workspace is open'); } }),
  );

  const before = getToasts().length;
  mine()[0].run(context);
  await new Promise((settle) => setTimeout(settle, 10));
  const raised = getToasts().slice(before);
  assert.equal(raised.length, 1);
  assert.equal(raised[0].tone, 'danger');
  assert.equal(raised[0].body, 'no workspace is open');
  clear();
});

test('re-adopting replaces, so a plugin switched off takes its commands with it', () => {
  clear();
  adoptPluginActions(snapshot({ actions: [action('one'), action('two')] }), host());
  assert.equal(mine().length, 2);

  adoptPluginActions(snapshot({ actions: [action('one')] }), host());
  assert.deepEqual(mine().map((entry) => entry.id), ['plugin.one'], 'not three, and not two');

  adoptPluginActions(snapshot({ actions: [] }), host());
  assert.deepEqual(mine(), [], 'no plugins, no plugin commands');
});

test("adopted commands do not displace Lambda's own", () => {
  clear();
  const own = commands().length;
  adoptPluginActions(snapshot({ actions: [action('extra')] }), host());
  assert.equal(commands().length, own + 1, 'added to the list, not substituted for it');
  clear();
  assert.equal(commands().length, own);
});
