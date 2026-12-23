import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { installPluginPackages, packageOfPlugin, pluginLattice } from '../lambda/ui/plugin-packages';
import { packages } from '../lambda/core/packages';
import { registerPlugin } from '../renderer/src/plugins/registry';
import { validateLattice } from '../lambda/core/lattice';
import type { AntimatterPlugin, ToolWindowDef } from '../renderer/src/plugins/types';

const panel = (id: string, title: string): ToolWindowDef =>
  ({ id, title, anchor: 'right', render: () => null } as unknown as ToolWindowDef);

const plugin = (panels: ToolWindowDef[]): AntimatterPlugin => ({
  id: 'snitch',
  name: 'Snitch',
  version: '1.2.0',
  description: 'Watches what the model is doing.',
  toolWindows: panels,
});

test('a plugin becomes a package without being asked to describe itself twice', () => {
  const pack = packageOfPlugin(plugin([panel('snitch.pipeline', 'Pipeline'), panel('snitch.items', 'Items')]));
  assert.ok(pack);
  if (!pack) return;
  assert.equal(pack.id, 'plugin.snitch');
  assert.equal(pack.title, 'Snitch');
  assert.equal(pack.version, '1.2.0');
  assert.equal(pack.says, 'Watches what the model is doing.');
  assert.deepEqual(pack.blocks.map((block) => block.atom), ['panel.snitch.pipeline', 'panel.snitch.items']);
});

test('a plugin that places nothing is not a shelf with nothing on it', () => {
  // Real -- it may contribute actions or a settings section -- and nothing to put on a surface.
  assert.equal(packageOfPlugin(plugin([])), null);
});

test('the shipped view is a valid lattice, however many panels there are', () => {
  for (const count of [1, 2, 3, 5, 7, 9]) {
    const panels = Array.from({ length: count }, (_, index) => panel(`p${index}`, `Panel ${index}`));
    const lattice = pluginLattice(plugin(panels));
    assert.deepEqual(validateLattice(lattice), [], `${count} panels`);
    assert.equal(lattice.root.kind, 'field');
    if (lattice.root.kind !== 'field') return;
    assert.equal(lattice.root.placements.length, count);
    for (const placed of lattice.root.placements) {
      assert.ok(placed.x >= 0 && placed.y >= 0, 'on the surface');
      assert.ok(placed.x + placed.width <= 1.0001, `${count}: right edge`);
      assert.ok(placed.y + placed.height <= 1.0001, `${count}: bottom edge`);
      assert.ok(placed.width > 0.2, `${count}: wide enough to read`);
    }
  }
});

test('cards do not overlap, because a tiling that covers itself is not a tiling', () => {
  const panels = Array.from({ length: 6 }, (_, index) => panel(`p${index}`, `Panel ${index}`));
  const root = pluginLattice(plugin(panels)).root;
  if (root.kind !== 'field') { assert.fail('expected a field'); return; }
  for (const [index, one] of root.placements.entries()) {
    for (const other of root.placements.slice(index + 1)) {
      const apart = one.x + one.width <= other.x + 0.0001 || other.x + other.width <= one.x + 0.0001
        || one.y + one.height <= other.y + 0.0001 || other.y + other.height <= one.y + 0.0001;
      assert.ok(apart, `${one.molecule?.id} overlaps ${other.molecule?.id}`);
    }
  }
});

test('the single-panel case does not say "all of" anything', () => {
  const one = packageOfPlugin(plugin([panel('terminal.shell', 'Terminal')]));
  assert.equal(one?.views[0].title, 'Snitch');
  assert.match(one?.views[0].says ?? '', /^Terminal, on its own\.$/);
});

test('a name that is taken gets qualified, and a name that is not keeps itself', () => {
  /*
    Two rows reading "Antimatter" look like a bug, and one of them really is called that: the
    plugin contributing the Inference panel, and the hand-written package for chat. Both names
    are correct, so the collision is resolved rather than either being renamed.
  */
  const plain = packageOfPlugin(plugin([panel('p', 'P')]), () => false);
  assert.equal(plain?.title, 'Snitch');

  const clash = packageOfPlugin(plugin([panel('p', 'P')]), (title) => title === 'Snitch');
  assert.equal(clash?.title, 'Snitch (snitch)');
});

test('running twice does not qualify every title, which is what nearly shipped', () => {
  /*
    The seeding of "names already taken" first read every installed package, including the ones
    this function itself installed last time. So on the second pass every plugin collided with
    its own previous package, gained a suffix, and kept it -- and the function runs again every
    time a plugin is switched on.
  */
  registerPlugin({
    id: 'probe.one', name: 'Probe', version: '0.1.0', description: 'A probe.',
    toolWindows: [panel('probe.panel', 'Probe panel')],
  });

  installPluginPackages();
  const first = packages().find((pack) => pack.id === 'plugin.probe.one');
  assert.equal(first?.title, 'Probe');

  installPluginPackages();
  const second = packages().find((pack) => pack.id === 'plugin.probe.one');
  assert.equal(second?.title, 'Probe', 'the second pass gave it the same name as the first');

  installPluginPackages();
  assert.equal(packages().find((pack) => pack.id === 'plugin.probe.one')?.title, 'Probe');
});
