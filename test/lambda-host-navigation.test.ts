import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { AtomSpec } from '../lambda/core/atom';
import { allAtoms, emptyLattice, findMolecule, type Lattice } from '../lambda/core/lattice';
import { applyOperations, type Operation } from '../lambda/core/operations';
import { antimatterLattice } from '../lambda/core/presets';
import { atomForHostNavigation, planHostNavigation } from '../lambda/ui/host-navigation';

const spec = (id: string, repeatable = false): AtomSpec => ({
  id, title: id, description: '', keywords: [], category: 'Test', origin: 'adapted', accepts: {}, repeatable,
  size: { width: 0.56, height: 0.68, minPixels: { width: 320, height: 240 } },
});
const settings = spec('antimatter.page.settings');
const terminal = spec('panel.terminal.shell');

function apply(lattice: Lattice, operations: Operation[]): Lattice {
  const result = applyOperations(lattice, operations);
  assert.equal(result.ok, true, result.ok ? '' : result.reason);
  return result.lattice;
}

test('host pages map to their registered atoms and native replacements win over adapters', () => {
  const native = { ...spec('lambda.doom'), supersedes: ['doom'] };
  const catalogue = [settings, terminal, spec('panel.doom'), native];
  assert.equal(atomForHostNavigation({ kind: 'page', id: 'settings' }, catalogue), settings);
  assert.equal(atomForHostNavigation({ kind: 'tool', id: 'terminal.shell' }, catalogue), terminal);
  assert.equal(atomForHostNavigation({ kind: 'tool', id: 'doom' }, catalogue), native);
  assert.equal(atomForHostNavigation({ kind: 'page', id: 'unavailable' }, catalogue), undefined);
});

test('opening settings from the full-screen chat raises one card without leaving the chat', () => {
  const chat = antimatterLattice();
  const request = { kind: 'page', id: 'settings' } as const;
  const open = planHostNavigation(chat, request, settings, 'settings');
  const first = apply(chat, open.operations);
  assert.deepEqual(first.stage, chat.stage);
  assert.equal(first.root.kind, 'field');
  assert.equal(first.root.placements.find(({ molecule }) => molecule.id === open.card)?.above, true);

  const again = planHostNavigation(first, request, settings, 'second');
  const second = apply(first, again.operations);
  assert.equal(again.card, open.card);
  assert.equal(allAtoms(second).filter(({ atom }) => atom === settings.id).length, 1);
});

test('reopening a nested settings page reveals its own layout without restoring other cleared cards', () => {
  const empty = emptyLattice('core', 'Core');
  const start: Lattice = { ...empty, root: { kind: 'field', id: empty.root.id, placements: [] } };
  const layout: Operation = {
    kind: 'place-molecule', cell: start.root.id,
    at: { x: 0.1, y: 0.2, width: 0.7, height: 0.5 },
    molecule: { id: 'layout', layout: { kind: 'mount', id: 'inside', molecule: {
      id: 'settings', atoms: [{ id: 'settings-atom', atom: settings.id, props: {} }],
    } } },
  };
  const other = planHostNavigation(start, { kind: 'tool', id: 'terminal.shell' }, terminal, 'other');
  const cleared = apply(start, [layout, ...other.operations, { kind: 'clear-surface', cleared: true }]);
  const reopen = planHostNavigation(cleared, { kind: 'page', id: 'settings' }, settings, 'again');
  const result = apply(cleared, reopen.operations);
  assert.equal(reopen.card, 'layout');
  assert.equal(findMolecule(result, 'settings')?.cell.id, 'inside');
  assert.equal(result.root.kind, 'field');
  assert.equal(result.root.placements.find(({ molecule }) => molecule.id === 'layout')?.cleared, false);
  assert.equal(result.root.placements.find(({ molecule }) => molecule.id === other.card)?.cleared, true);
});

test('the terminal shortcut puts away the same card and restores its previous position', () => {
  const start = antimatterLattice();
  const request = { kind: 'tool', id: 'terminal.shell', toggle: true } as const;
  const open = planHostNavigation(start, request, terminal, 'terminal');
  const landed = apply(start, open.operations);
  const close = planHostNavigation(landed, request, terminal, 'close');
  const rolled = apply(landed, close.operations);
  const expand = planHostNavigation(rolled, request, terminal, 'expand');
  const result = apply(rolled, expand.operations);

  assert.equal(close.card, null);
  assert.equal(expand.card, open.card);
  assert.equal(result.root.kind, 'field');
  const placement = result.root.placements.find(({ molecule }) => molecule.id === expand.card);
  assert.equal(placement?.rolled, false);
  assert.equal(placement?.x, 0.22);
  assert.deepEqual(result.stage, start.stage);
});

test('opening a page in an arrangement with no field keeps its original occupant', () => {
  const empty = emptyLattice('core', 'Core');
  const start: Lattice = { ...empty, root: { kind: 'mount', id: 'old-region', molecule: {
    id: 'existing-terminal', atoms: [{ id: 'terminal-atom', atom: terminal.id, props: {} }],
  } } };
  const open = planHostNavigation(start, { kind: 'page', id: 'settings' }, settings, 'new');
  const result = apply(start, open.operations);
  assert.equal(findMolecule(result, 'existing-terminal')?.cell.id, 'old-region');
  assert.equal(findMolecule(result, open.card ?? '')?.cell.id, 'host-field-new');
});

test('opening a page on an empty Core places it without adding a blank region', () => {
  const empty = emptyLattice('core', 'Core');
  const open = planHostNavigation(empty, { kind: 'page', id: 'settings' }, settings, 'first');
  const result = apply(empty, open.operations);
  assert.equal(result.root.kind, 'field');
  assert.equal(result.root.id, empty.root.id);
  assert.equal(result.root.placements[0].molecule.id, open.card);
});
