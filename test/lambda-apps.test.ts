/**
 * The bar's keys, and what each gesture means.
 *
 * Source checks, because none of this can be rendered here -- but every one of these is a rule
 * that would go quiet rather than fail if it broke, which is the kind this project keeps losing.
 * See `lambda/ui/apps.ts` and LAM-0003.
 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BAR_APPS, APP_MIME, appFor } from '../lambda/ui/apps';
import { catalogue, atomSpec } from '../lambda/ui/registry';
import { shippedLattice } from '../lambda/core/presets';
import { compatible, type Port } from '../lambda/core/wiring';
import { registerNativeAtoms } from '../lambda/ui/atoms';

registerNativeAtoms();

// cwd, not import.meta.url: the suite bundles these, so a path relative to the module resolves
// against the bundle rather than the source. Same as the other source checks here.
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

test('every entry in the bar names atoms that exist', () => {
  const known = new Set(catalogue().map((spec) => spec.id));
  for (const app of Object.values(BAR_APPS)) {
    assert.ok(app.atoms.length > 0, `${app.id} names no atom, so clicking it would do nothing`);
    for (const atom of app.atoms) {
      assert.ok(known.has(atom), `${app.id} names ${atom}, which is not registered`);
    }
  }
});

test('an entry is found by the id the bar passes', () => {
  for (const id of Object.keys(BAR_APPS)) assert.equal(appFor(id)?.id, id);
  assert.equal(appFor('nothing-of-the-sort'), undefined);
});

test('a drag from the bar carries its own kind, not a plain atom', () => {
  const bar = read('lambda/ui/Bar.tsx');
  assert.ok(bar.includes('setData(APP_MIME'), 'the bar must say what it is handing over');
  assert.ok(!bar.includes('setData(ATOM_MIME'),
    'a plain atom dropped on a region docks into it, and a drag from the bar must always float');
  assert.notEqual(APP_MIME, 'application/x-lambda-atom');
});

test('the surface, not a cell, catches a drag from the bar', () => {
  const shell = read('lambda/ui/LambdaShell.tsx');
  assert.ok(/onDrop=\{\(event\) => \{[\s\S]{0,200}getData\(APP_MIME\)/.test(shell),
    'only the surface knows its own box, and the drop position is a fraction of it');
  assert.ok(shell.includes('types.includes(APP_MIME)'),
    'without a dragover that accepts it, no drop event is ever delivered');
});

test('a drag places where you let go; a click lets the surface decide', () => {
  const shell = read('lambda/ui/LambdaShell.tsx');
  const summon = shell.slice(shell.indexOf('const summon = useCallback'));
  assert.ok(/storedPanes\(\) && !at/.test(summon),
    'a drag is a statement about placement, so it is never answered with a pane');
  assert.ok(/if \(staged\) dispatch\(\{ kind: 'raise-card'[^}]*above: true/.test(summon),
    'a card placed while something is full screen is behind it, which looks like nothing happened');
  assert.ok(/!staged && !at.*markEmplaced/.test(summon),
    'only the free-mode click is an emplacement; a drag is a drag and a pane is a pane');
});

test('an entry of several atoms arrives as one molecule', () => {
  const shell = read('lambda/ui/LambdaShell.tsx');
  const summon = shell.slice(shell.indexOf('const summon = useCallback'), shell.indexOf('const pinToDesktop'));
  assert.ok(/atoms: app\.atoms\.map\(/.test(summon),
    'an entry is one thing with parts; handing over three loose cards is the kit argument misapplied');
  assert.equal((summon.match(/kind: 'place-molecule'/g) ?? []).length, 1);
});

test('what ships is the pieces, loose, and wired', () => {
  const shipped = shippedLattice();
  assert.equal(shipped.root.kind, 'field', 'a divided root is an application, not a desk');
  const placements = (shipped.root as { placements: readonly { molecule: { atoms: readonly unknown[] } }[] }).placements;
  assert.ok(placements.length >= 4, 'a desk of one card is the flower again');
  for (const placed of placements) {
    assert.equal(placed.molecule.atoms.length, 1,
      'every card is one piece: assembling them is the arrangement you choose, not the one you get');
  }
  assert.ok(!shipped.stage || shipped.stage.molecules.length === 0,
    'nothing is staged on open -- a full-screen card hides every other control operating on the page '
    + 'beneath it, which is how wiring and the split controls came to look broken');
});

test('the shipped desk comes with its bonds already made', () => {
  const shipped = shippedLattice();
  assert.ok(shipped.bonds && shipped.bonds.length >= 2,
    'loose cards with no bonds are three cards near each other, and the wiring layer looks empty');
  const atoms = new Set(
    (shipped.root as { placements: readonly { molecule: { atoms: readonly { id: string }[] } }[] })
      .placements.flatMap((placed) => placed.molecule.atoms.map((atom) => atom.id)));
  for (const bond of shipped.bonds!) {
    for (const end of [bond.from, bond.to]) {
      assert.ok(atoms.has(end.atom), `${bond.id} names ${end.atom}, which is not on this page`);
    }
  }
});

test('every shipped bond is one the wiring rules would allow', () => {
  const shipped = shippedLattice();
  const portsOf = new Map<string, readonly Port[]>();
  for (const placed of (shipped.root as { placements: readonly { molecule: { atoms: readonly { id: string; atom: string }[] } }[] }).placements) {
    for (const atom of placed.molecule.atoms) portsOf.set(atom.id, atomSpec(atom.atom)?.ports ?? []);
  }
  const find = (end: { atom: string; port: string }) =>
    portsOf.get(end.atom)?.find((port) => port.id === end.port);
  for (const bond of shipped.bonds ?? []) {
    const from = find(bond.from);
    const to = find(bond.to);
    assert.ok(from, `${bond.id} leaves a port that does not exist`);
    assert.ok(to, `${bond.id} arrives at a port that does not exist`);
    const verdict = compatible(from, to);
    assert.ok(verdict.compatible,
      `${bond.id} would be refused if a person drew it: ${verdict.compatible ? '' : verdict.because}`);
  }
});
