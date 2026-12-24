import assert from 'node:assert/strict';
import test from 'node:test';
import {
  type Cell, type Lattice, type Molecule,
  LATTICE_VERSION, allAtoms, emptyLattice, findAtom, findCell, findMolecule, isField, isSplit,
  isTile, parentOf, replaceCell, validateLattice,
} from '../lambda/core/lattice';
import { applyOperation, applyOperations } from '../lambda/core/operations';
import { type AtomSchema, type AtomSpec, defaultProps, resolveProps, searchAtoms } from '../lambda/core/atom';
import { commands } from '../lambda/core/commands';
import type { Port } from '../lambda/core/wiring';
import { rank } from '../lambda/core/search';
import { PRESETS } from '../lambda/core/presets';
import { previewRect, splitFor, zoneFor } from '../lambda/core/docking';
import {
  activeView, addView, libraryOf, readLibrary, recordActive, removeView, searchViews,
} from '../lambda/core/library';
import { defaultLattice } from '../lambda/core/presets';
import { snapFor } from '../lambda/core/snapping';
import { stageRects } from '../lambda/core/stage';

const molecule = (id: string, atom = 'vitals.gauge'): Molecule => ({
  id, atoms: [{ id: `${id}-a`, atom, props: {} }],
});

/** A lattice with one split, a tile on the left and a field on the right. */
function fixture(): Lattice {
  const root: Cell = {
    kind: 'split', id: 'root', direction: 'row',
    children: [
      { fraction: 0.6, cell: { kind: 'tile', id: 'left', arrangement: 'grid', contents: [molecule('m1'), molecule('m2')] } },
      { fraction: 0.4, cell: { kind: 'field', id: 'right', placements: [
        { molecule: molecule('m3'), x: 0.1, y: 0.1, width: 0.5, height: 0.5, z: 1 },
      ] } },
    ],
  };
  return { version: LATTICE_VERSION, id: 'lat', name: 'Fixture', revision: 0, root };
}

const ids = () => {
  let n = 0;
  return () => `new-${++n}`;
};

test('an empty lattice is valid, and so is the fixture', () => {
  assert.deepEqual(validateLattice(emptyLattice('a', 'Empty')), []);
  assert.deepEqual(validateLattice(fixture()), []);
});

test('validation reports every problem it finds, not the first', () => {
  const broken = {
    version: 2, id: '', name: 'x', revision: -1,
    root: {
      kind: 'split', id: 'r', direction: 'sideways',
      children: [
        { fraction: 0.3, cell: { kind: 'tile', id: 'dup', arrangement: 'spiral', contents: [{ id: 'm', atoms: [] }] } },
        { fraction: 0.3, cell: { kind: 'field', id: 'dup', placements: [
          { molecule: { id: 'm2', atoms: [{ id: 'a', atom: 'x', props: {} }] }, x: 4, y: 0, width: 0.5, height: 0.5, z: 1 },
        ] } },
      ],
    },
  };
  const problems = validateLattice(broken);
  const at = (path: string) => problems.find((problem) => problem.path === path)?.problem;
  assert.equal(at('version'), `expected ${LATTICE_VERSION}`);
  assert.equal(at('id'), 'missing');
  assert.equal(at('revision'), 'not a non-negative integer');
  assert.equal(at('root.direction'), 'row or column');
  assert.match(at('root.children') ?? '', /sum to 0\.600/);
  assert.match(at('root.children[0].cell.arrangement') ?? '', /stack, columns, grid, hex/);
  assert.match(at('root.children[0].cell.contents[0].atoms') ?? '', /at least one atom/);
  assert.match(at('root.children[1].cell.id') ?? '', /duplicate id dup/);
  assert.match(at('root.children[1].cell.placements[0].x') ?? '', /fraction of the cell/);
});

test('a molecule is placed, moved between cells, and removed', () => {
  const start = fixture();
  const placed = applyOperation(start, { kind: 'place-molecule', cell: 'left', molecule: molecule('m4') });
  assert.ok(placed.ok);
  assert.equal((findCell(placed.lattice, 'left') as { contents: Molecule[] }).contents.length, 3);
  assert.equal(placed.lattice.revision, 1, 'every applied operation bumps the revision');

  const moved = applyOperation(placed.lattice, { kind: 'move-molecule', molecule: 'm4', cell: 'right' });
  assert.ok(moved.ok);
  assert.equal((findCell(moved.lattice, 'left') as { contents: Molecule[] }).contents.length, 2);
  const right = findCell(moved.lattice, 'right');
  assert.ok(right && isField(right));
  assert.equal(right.placements.length, 2, 'moving lifts before placing, so nothing is duplicated');

  const removed = applyOperation(moved.lattice, { kind: 'remove-molecule', molecule: 'm4' });
  assert.ok(removed.ok);
  assert.equal(findMolecule(removed.lattice, 'm4'), null);
});

test('placing refuses an id already on the lattice, atom ids included', () => {
  const start = fixture();
  const clash = applyOperation(start, { kind: 'place-molecule', cell: 'left', molecule: molecule('m1') });
  assert.equal(clash.ok, false);
  assert.match((clash as { reason: string }).reason, /already on this lattice/);

  const atomClash = applyOperation(start, {
    kind: 'place-molecule', cell: 'left',
    molecule: { id: 'fresh', atoms: [{ id: 'm1-a', atom: 'x', props: {} }] },
  });
  assert.equal(atomClash.ok, false);
  assert.match((atomClash as { reason: string }).reason, /m1-a is already/);
});

test('a split holds cells, not molecules, and says so', () => {
  const refused = applyOperation(fixture(), { kind: 'place-molecule', cell: 'root', molecule: molecule('m9') });
  assert.equal(refused.ok, false);
  assert.match((refused as { reason: string }).reason, /split holds cells/);
});

test('a placement is clamped inside its field', () => {
  const start = fixture();
  const moved = applyOperation(start, { kind: 'move-placement', molecule: 'm3', at: { x: 0.9, y: -4, width: 0.5 } });
  assert.ok(moved.ok);
  const field = findCell(moved.lattice, 'right');
  assert.ok(field && isField(field));
  const placement = field.placements[0];
  assert.equal(placement.y, 0, 'a negative coordinate is pulled back to the edge');
  assert.equal(placement.x, 0.5, 'and x is pulled in so the whole molecule stays inside');
  assert.equal(placement.width, 0.5);
});

test('splitting a cell keeps it as one side, and splitting the root replaces the root', () => {
  const split = applyOperation(fixture(), {
    kind: 'split-cell', cell: 'left', direction: 'column', fraction: 0.25, as: 'tile', arrangement: 'hex',
  }, { nextId: ids() });
  assert.ok(split.ok);
  const parent = parentOf(split.lattice, 'left');
  assert.ok(parent);
  assert.equal(parent.direction, 'column');
  assert.equal(parent.children.length, 2);
  assert.equal(parent.children[0].cell.id, 'left');
  assert.ok(Math.abs(parent.children[0].fraction - 0.75) < 1e-9);
  const added = parent.children[1].cell;
  assert.ok(isTile(added) && added.arrangement === 'hex');
  assert.deepEqual(validateLattice(split.lattice), []);

  const rootSplit = applyOperation(fixture(), { kind: 'split-cell', cell: 'root', direction: 'column' }, { nextId: ids() });
  assert.ok(rootSplit.ok);
  assert.equal(rootSplit.lattice.root.id, 'new-2');
  assert.ok(findCell(rootSplit.lattice, 'root'), 'the old root is now a child');
});

test('collapsing the second-to-last pane turns the split back into the pane that is left', () => {
  const collapsed = applyOperation(fixture(), { kind: 'collapse-cell', cell: 'right' });
  assert.ok(collapsed.ok);
  assert.equal(collapsed.lattice.root.id, 'left', 'a split with one child is not a split');
  assert.ok(isTile(collapsed.lattice.root));
  assert.deepEqual(validateLattice(collapsed.lattice), []);

  const noParent = applyOperation(emptyLattice('a', 'A'), { kind: 'collapse-cell', cell: 'a-root' });
  assert.equal(noParent.ok, false);
  assert.match((noParent as { reason: string }).reason, /root cell has nothing/);
});

test('resizing normalizes whatever it is handed, and refuses the wrong count', () => {
  const resized = applyOperation(fixture(), { kind: 'resize-split', cell: 'root', fractions: [3, 1] });
  assert.ok(resized.ok);
  const root = resized.lattice.root;
  assert.ok(isSplit(root));
  assert.ok(Math.abs(root.children[0].fraction - 0.75) < 1e-9);
  assert.deepEqual(validateLattice(resized.lattice), []);

  const wrong = applyOperation(fixture(), { kind: 'resize-split', cell: 'root', fractions: [1, 1, 1] });
  assert.equal(wrong.ok, false);
  assert.match((wrong as { reason: string }).reason, /2 fractions expected/);
});

test('only a tile arranges its contents', () => {
  const ok = applyOperation(fixture(), { kind: 'set-arrangement', cell: 'left', arrangement: 'hex' });
  assert.ok(ok.ok);
  assert.equal((findCell(ok.lattice, 'left') as { arrangement: string }).arrangement, 'hex');

  const refused = applyOperation(fixture(), { kind: 'set-arrangement', cell: 'right', arrangement: 'hex' });
  assert.equal(refused.ok, false);
  assert.match((refused as { reason: string }).reason, /only a tile arranges/);
});

test('converting a region carries its molecules across and gives them positions', () => {
  const toField = applyOperation(fixture(), { kind: 'convert-cell', cell: 'left', to: 'field' });
  assert.ok(toField.ok);
  const field = findCell(toField.lattice, 'left');
  assert.ok(field && isField(field));
  assert.equal(field.placements.length, 2);
  assert.notDeepEqual(
    { x: field.placements[0].x, y: field.placements[0].y },
    { x: field.placements[1].x, y: field.placements[1].y },
    'two molecules must not land on the same spot, where they would look like one',
  );
  assert.deepEqual(validateLattice(toField.lattice), []);

  const tooMany = applyOperation(fixture(), { kind: 'convert-cell', cell: 'left', to: 'mount' });
  assert.equal(tooMany.ok, false);
  assert.match((tooMany as { reason: string }).reason, /holds one molecule and this region holds 2/);
});

test('removing the last atom of a molecule removes the molecule', () => {
  const start = fixture();
  const added = applyOperation(start, {
    kind: 'add-atom', molecule: 'm1', atom: { id: 'extra', atom: 'vitals.gauge', props: {} },
  });
  assert.ok(added.ok);
  assert.equal(findMolecule(added.lattice, 'm1')?.molecule.atoms.length, 2);

  const one = applyOperation(added.lattice, { kind: 'remove-atom', atom: 'extra' });
  assert.ok(one.ok);
  assert.equal(findMolecule(one.lattice, 'm1')?.molecule.atoms.length, 1);

  const gone = applyOperation(one.lattice, { kind: 'remove-atom', atom: 'm1-a' });
  assert.ok(gone.ok);
  assert.equal(findMolecule(gone.lattice, 'm1'), null, 'an empty molecule is not a legal lattice');
});

test('atom props are replaced wholesale and the lattice stays valid', () => {
  const set = applyOperation(fixture(), { kind: 'set-atom-props', atom: 'm3-a', props: { metric: 'gpu.temp' } });
  assert.ok(set.ok);
  assert.deepEqual(allAtoms(set.lattice).find((atom) => atom.id === 'm3-a')?.props, { metric: 'gpu.temp' });
  assert.deepEqual(validateLattice(set.lattice), []);
});

test('an unchanged cell keeps its identity, so React does not repaint the whole surface', () => {
  const start = fixture();
  const left = findCell(start, 'left');
  const changed = applyOperation(start, { kind: 'move-placement', molecule: 'm3', at: { x: 0.2 } });
  assert.ok(changed.ok);
  assert.equal(findCell(changed.lattice, 'left'), left, 'the untouched tile is the same object');
  assert.notEqual(findCell(changed.lattice, 'right'), findCell(start, 'right'));
});

test('replaceCell leaves the tree alone when the id is not in it', () => {
  const start = fixture();
  assert.equal(replaceCell(start.root, 'nope', { kind: 'mount', id: 'x', molecule: null }), start.root);
});

test('a batch stops at the first refusal and says which one', () => {
  const result = applyOperations(fixture(), [
    { kind: 'place-molecule', cell: 'left', molecule: molecule('m5') },
    { kind: 'set-arrangement', cell: 'right', arrangement: 'hex' },
    { kind: 'place-molecule', cell: 'left', molecule: molecule('m6') },
  ]);
  assert.equal(result.ok, false);
  assert.equal((result as { at: number }).at, 1);
});

test('a refusal names the operation it did not understand rather than throwing', () => {
  const result = applyOperation(fixture(), { kind: 'warp-cell' } as never);
  assert.equal(result.ok, false);
  assert.match((result as { reason: string }).reason, /unknown operation warp-cell/);
});

// --- the atom contract ---------------------------------------------------

const schema: AtomSchema = {
  metric: { type: 'enum', description: 'What to show', values: ['gpu.temp', 'gpu.load'], default: 'gpu.load' },
  label: { type: 'string', description: 'Caption' },
  ceiling: { type: 'number', description: 'Top of the scale', default: 100, min: 1, max: 1000 },
  compact: { type: 'boolean', description: 'Smaller', default: false },
  needed: { type: 'string', description: 'No default', required: true },
};

test('props resolve to defaults, and every problem is reported with the atom still usable', () => {
  const { props, problems } = resolveProps(schema, { metric: 'nonsense', ceiling: 5000, stray: 1 });
  assert.equal(props.metric, 'gpu.load', 'a bad enum falls back to the default rather than vanishing');
  assert.equal(props.ceiling, 1000, 'and a number out of range is clamped');
  assert.equal(props.compact, false);
  const problem = (property: string) => problems.find((entry) => entry.property === property)?.problem;
  assert.match(problem('metric') ?? '', /one of gpu\.temp, gpu\.load/);
  assert.match(problem('ceiling') ?? '', /at most 1000/);
  assert.equal(problem('stray'), 'not a property of this atom');
  assert.equal(problem('needed'), 'required');
});

test('defaultProps is what the Reactor places an atom with', () => {
  assert.deepEqual(defaultProps(schema), { metric: 'gpu.load', ceiling: 100, compact: false });
});

test('search ranks the catalogue rather than filtering it to nothing', () => {
  const spec = (id: string, title: string, keywords: string[], category: string): AtomSpec => ({
    id, title, description: 'An atom.', keywords, category, origin: 'native',
    accepts: {}, size: { width: 0.3, height: 0.3 }, repeatable: true,
  });
  const catalogue = [
    spec('vitals.gauge', 'GPU gauge', ['gpu', 'temperature', 'vram'], 'vitals'),
    spec('chat.composer', 'Composer', ['prompt', 'message'], 'chat'),
    spec('vitals.queue', 'Queue depth', ['queue', 'jobs'], 'vitals'),
  ];
  assert.deepEqual(searchAtoms(catalogue, 'gpu temperature').map((entry) => entry.id), ['vitals.gauge']);
  // Two terms, only one of which matches anything: still an ordered answer, not an empty one.
  assert.deepEqual(searchAtoms(catalogue, 'vitals nothingmatches').map((entry) => entry.id),
    ['vitals.gauge', 'vitals.queue']);
  assert.equal(searchAtoms(catalogue, '').length, 3);
  assert.deepEqual(searchAtoms(catalogue, 'zzz'), []);
});

// --- commands and ranking ------------------------------------------------

test('a command resolves to operations, so the palette needs no path of its own', () => {
  const lattice = fixture();
  const context = { lattice, selected: 'left', canUndo: false, canRedo: true };
  const list = commands().filter((command) => command.available(context));

  const split = list.find((command) => command.id === 'lattice.split-down');
  assert.ok(split);
  const effect = split.run(context);
  assert.deepEqual(effect.operations, [{ kind: 'split-cell', cell: 'left', direction: 'column' }]);
  // And the operation it names is one the document actually accepts.
  assert.equal(applyOperation(lattice, effect.operations![0], { nextId: ids() }).ok, true);
});

test('a tile command rearranges a tile and converts anything else', () => {
  const lattice = fixture();
  const tile = commands().find((command) => command.id === 'lattice.tile-hex')!;
  assert.deepEqual(
    tile.run({ lattice, selected: 'left', canUndo: false, canRedo: false }).operations,
    [{ kind: 'set-arrangement', cell: 'left', arrangement: 'hex' }],
    'left is already a tile, so it is rearranged rather than rebuilt',
  );
  assert.deepEqual(
    tile.run({ lattice, selected: 'right', canUndo: false, canRedo: false }).operations,
    [{ kind: 'convert-cell', cell: 'right', to: 'tile', arrangement: 'hex' }],
  );
});

test('a command that cannot run now is hidden rather than shown broken', () => {
  const context = { lattice: fixture(), selected: null, canUndo: false, canRedo: false };
  const ids = commands().filter((command) => command.available(context)).map((command) => command.id);
  assert.ok(!ids.includes('lattice.split-down'), 'splitting needs a selected region');
  assert.ok(!ids.includes('edit.undo'), 'with nothing to undo, undo is not offered');
  assert.ok(ids.includes('shell.legacy'), 'but the way back is always available');
});

test('every preset builds a valid lattice', () => {
  for (const preset of PRESETS) {
    assert.deepEqual(validateLattice(preset.build()), [], `${preset.id} is not valid`);
  }
});

test('the Reactor and the palette rank by one function', () => {
  const entries = [
    { id: 'a', title: 'Terminal', description: 'A shell.', category: 'Panels', keywords: ['shell'] },
    { id: 'b', title: 'Vitals', description: 'Readings from the terminal machine.', category: 'Panels', keywords: [] },
  ];
  assert.deepEqual(rank(entries, 'terminal').map((entry) => entry.id), ['a', 'b'],
    'a title match outranks the same word in prose');
  assert.equal(rank(entries, '').length, 2);
});

// --- docking --------------------------------------------------------------

const BOX = { left: 0, top: 0, width: 1000, height: 800 };

test('a pointer near an edge docks to it, and the middle is the region itself', () => {
  assert.equal(zoneFor(BOX, 50, 400, null), 'left');
  assert.equal(zoneFor(BOX, 950, 400, null), 'right');
  assert.equal(zoneFor(BOX, 500, 40, null), 'top');
  assert.equal(zoneFor(BOX, 500, 760, null), 'bottom');
  assert.equal(zoneFor(BOX, 500, 400, null), 'center');
});

test('a chosen zone is harder to leave than it was to enter', () => {
  // Just inside the band: entering from nowhere picks the edge.
  const entering = zoneFor(BOX, 270, 400, null);
  assert.equal(entering, 'left');

  // The same pointer, a little further in, would not have been enough to enter from the middle...
  assert.equal(zoneFor(BOX, 300, 400, 'center'), 'center');
  // ...but having already chosen left, it holds. This dead band is what stops the strobing.
  assert.equal(zoneFor(BOX, 300, 400, 'left'), 'left');
});

test('a region too small to divide only accepts the whole of itself', () => {
  const small = { left: 0, top: 0, width: 90, height: 600 };
  assert.equal(zoneFor(small, 2, 300, null), 'center',
    'splitting a 90-pixel pane gives two 45-pixel panes, and neither can show anything');
});

test('the preview and the split agree about which side the new card lands on', () => {
  assert.deepEqual(previewRect('left'), { x: 0, y: 0, width: 0.5, height: 1 });
  assert.deepEqual(splitFor('left'), { direction: 'row', insert: 'before' });
  assert.deepEqual(splitFor('bottom'), { direction: 'column', insert: 'after' });
  assert.deepEqual(previewRect('center'), { x: 0, y: 0, width: 1, height: 1 });
});

test('a docked drop is a split and a move, and the page stays valid', () => {
  const start = fixture();
  const { direction, insert } = splitFor('right');
  const batch = applyOperations(start, [
    { kind: 'split-cell', cell: 'right', direction, insert, id: 'docked', as: 'mount' },
    { kind: 'move-molecule', molecule: 'm1', cell: 'docked' },
  ], { nextId: ids() });
  assert.ok(batch.ok, batch.ok ? '' : batch.reason);
  assert.equal(findMolecule(batch.lattice, 'm1')?.cell.id, 'docked');
  assert.deepEqual(validateLattice(batch.lattice), []);
});

// --- layout cards and full screen -----------------------------------------

test('a card can hold a region, and operations reach inside it', () => {
  const start = fixture();
  const card = {
    id: 'layout', title: 'Layout', atoms: [],
    layout: {
      kind: 'split' as const, id: 'inner', direction: 'row' as const,
      children: [
        { fraction: 0.5, cell: { kind: 'mount' as const, id: 'inner-a', molecule: null } },
        { fraction: 0.5, cell: { kind: 'mount' as const, id: 'inner-b', molecule: null } },
      ],
    },
  };
  const placed = applyOperation(start, { kind: 'place-molecule', cell: 'left', molecule: card });
  assert.ok(placed.ok);
  assert.deepEqual(validateLattice(placed.lattice), [], 'a card with a layout and no atoms is valid');

  // The cell inside the card is an ordinary cell: it is found, placed into, and split.
  assert.ok(findCell(placed.lattice, 'inner-b'));
  const inside = applyOperation(placed.lattice, {
    kind: 'place-molecule', cell: 'inner-b', molecule: molecule('deep'),
  });
  assert.ok(inside.ok);
  assert.equal(findMolecule(inside.lattice, 'deep')?.cell.id, 'inner-b');

  const split = applyOperation(inside.lattice, {
    kind: 'split-cell', cell: 'inner-b', direction: 'column',
  }, { nextId: ids() });
  assert.ok(split.ok, 'a dashboard inside a dashboard splits like any other region');
  assert.deepEqual(validateLattice(split.lattice), []);
});

test('full screen is a view of the page, and never outlives the card', () => {
  const start = fixture();
  const full = applyOperation(start, { kind: 'stage-molecule', molecule: 'm3' });
  assert.ok(full.ok);
  assert.deepEqual(full.lattice.stage, { molecules: ['m3'], mode: 'single' });
  assert.deepEqual(validateLattice(full.lattice), []);
  // The card keeps its place and size, so leaving full screen needs nothing remembered.
  assert.deepEqual(findMolecule(full.lattice, 'm3')?.molecule, findMolecule(start, 'm3')?.molecule);

  const removed = applyOperation(full.lattice, { kind: 'remove-molecule', molecule: 'm3' });
  assert.ok(removed.ok);
  assert.equal(removed.lattice.stage, null,
    'otherwise the surface is filled with nothing and there is no way back');

  assert.equal(applyOperation(start, { kind: 'stage-molecule', molecule: 'nope' }).ok, false);
});

// --- the shelf of saved arrangements ---------------------------------------

test('a library always has something open, and every edit lands in it', () => {
  const library = libraryOf(fixture(), 'First');
  assert.equal(library.views.length, 1);
  assert.equal(activeView(library)?.name, 'First');

  const edited = applyOperation(fixture(), { kind: 'rename', name: 'Changed' });
  assert.ok(edited.ok);
  const recorded = recordActive(library, edited.lattice);
  assert.equal(activeView(recorded)?.lattice.name, 'Changed');
  assert.equal(recorded.views.length, 1, 'recording an edit does not add an arrangement');
});

test('an active id naming nothing adopts the lattice rather than discarding the edit', () => {
  const library = { ...libraryOf(fixture()), activeId: 'gone' };
  const rescued = recordActive(library, fixture());
  assert.equal(rescued.views.length, 2);
  assert.ok(activeView(rescued), 'and something is open again');
});

test('the last arrangement cannot be removed, because the page cannot show nothing', () => {
  const one = libraryOf(fixture());
  assert.equal(removeView(one, one.views[0].id).views.length, 1);

  const two = addView(one, 'Second', fixture());
  const left = removeView(two, two.activeId);
  assert.equal(left.views.length, 1);
  assert.ok(activeView(left), 'removing what was open opens what is left');
});

test('arrangements are ranked by name, and the shelf stays findable', () => {
  let library = libraryOf(fixture(), 'Writing');
  library = addView(library, 'Debugging', fixture());
  library = addView(library, 'Debug notes', fixture());
  assert.deepEqual(searchViews(library, 'debug').map((view) => view.name), ['Debug notes', 'Debugging']);
  assert.equal(searchViews(library, '').length, 3);
});

test('the single arrangement stored before the shelf existed is kept, not discarded', () => {
  const before = JSON.stringify(fixture());
  const library = readLibrary(before, defaultLattice);
  assert.equal(library.views.length, 1);
  assert.equal(activeView(library)?.lattice.id, 'lat', 'the old page is what is open');

  // And anything unreadable falls back rather than throwing.
  assert.equal(readLibrary('{{{', defaultLattice).views.length, 1);
  assert.equal(readLibrary(null, defaultLattice).views.length, 1);
});

// --- snapping cards into clusters -----------------------------------------

const card = (id: string, x: number, y: number, width = 0.2, height = 0.2) =>
  ({ id, rect: { x, y, width, height } });

test('a card snaps to the neighbour whose edge it is nearest', () => {
  const box = { width: 1000, height: 800 };
  // Sitting just to the right of a card at 0.2..0.4, and lined up with it.
  const dragged = { x: 0.405, y: 0.3, width: 0.2, height: 0.2 };
  const snap = snapFor(dragged, [card('a', 0.2, 0.3), card('b', 0.8, 0.8)], box);
  assert.ok(snap);
  assert.equal(snap.target, 'a');
  assert.equal(snap.side, 'right');
  assert.equal(snap.arrangement, 'columns', 'side by side makes a row');
  const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9,
    `${actual} is not ${expected}`);
  close(snap.union.x, 0.2);
  close(snap.union.y, 0.3);
  close(snap.union.width, 0.405);
  close(snap.union.height, 0.2);
});

test('stacking makes a column, and nothing near enough makes no snap', () => {
  const box = { width: 1000, height: 800 };
  const below = snapFor({ x: 0.2, y: 0.505, width: 0.2, height: 0.2 }, [card('a', 0.2, 0.3)], box);
  assert.equal(below?.side, 'below');
  assert.equal(below?.arrangement, 'stack');

  assert.equal(snapFor({ x: 0.7, y: 0.7, width: 0.2, height: 0.2 }, [card('a', 0.2, 0.3)], box), null);
});

test('cards that do not line up do not snap, however close their edges are', () => {
  const box = { width: 1000, height: 800 };
  // Touching on the x axis, but barely overlapping vertically: not what anyone meant.
  const grazing = snapFor({ x: 0.405, y: 0.49, width: 0.2, height: 0.2 }, [card('a', 0.2, 0.3)], box);
  assert.equal(grazing, null);
});

test('snapping merges two cards into one cluster, and the cluster can be taken apart', () => {
  const start = fixture();
  const merged = applyOperation(start, {
    kind: 'merge-molecules', source: 'm2', target: 'm1', arrangement: 'columns',
  });
  assert.ok(merged.ok);
  assert.equal(findMolecule(merged.lattice, 'm2'), null, 'the card that moved is gone');
  const cluster = findMolecule(merged.lattice, 'm1')?.molecule;
  assert.equal(cluster?.atoms.length, 2, 'and its atoms are now in the one it joined');
  assert.equal(cluster?.arrangement, 'columns');
  assert.deepEqual(validateLattice(merged.lattice), []);

  const detached = applyOperation(merged.lattice, { kind: 'detach-atom', atom: 'm2-a' });
  assert.ok(detached.ok);
  assert.equal(findMolecule(detached.lattice, 'm1')?.molecule.atoms.length, 1);
  assert.equal(findAtom(detached.lattice, 'm2-a')?.cell.id, 'left', 'back on its own, where it was');
  assert.deepEqual(validateLattice(detached.lattice), []);
});

test('snapping to the left puts the arriving atoms first, as the eye expects', () => {
  const merged = applyOperation(fixture(), {
    kind: 'merge-molecules', source: 'm2', target: 'm1', arrangement: 'columns', before: true,
  });
  assert.ok(merged.ok);
  assert.deepEqual(
    findMolecule(merged.lattice, 'm1')?.molecule.atoms.map((atom) => atom.id),
    ['m2-a', 'm1-a'],
  );
});

test('the refusals that keep a cluster sane', () => {
  const start = fixture();
  assert.match(
    (applyOperation(start, { kind: 'merge-molecules', source: 'm1', target: 'm1' }) as { reason: string }).reason,
    /cannot snap to itself/,
  );
  assert.match(
    (applyOperation(start, { kind: 'detach-atom', atom: 'm1-a' }) as { reason: string }).reason,
    /already on its own/,
  );

  // A layout card holds a region, not atoms; merging one would throw a whole region away.
  const withLayout = applyOperation(start, {
    kind: 'place-molecule', cell: 'left',
    molecule: { id: 'lay', atoms: [], layout: { kind: 'mount', id: 'lay-in', molecule: null } },
  });
  assert.ok(withLayout.ok);
  assert.match(
    (applyOperation(withLayout.lattice, {
      kind: 'merge-molecules', source: 'm1', target: 'lay',
    }) as { reason: string }).reason,
    /layout card holds a region/,
  );
});

// --- the stage: what is full screen ---------------------------------------

test('a card goes full screen and comes back to exactly where it was', () => {
  const start = fixture();
  const before = findMolecule(start, 'm1');
  const staged = applyOperation(start, { kind: 'stage-molecule', molecule: 'm1' });
  assert.ok(staged.ok);
  assert.deepEqual(staged.lattice.stage, { molecules: ['m1'], mode: 'single' });
  assert.deepEqual(validateLattice(staged.lattice), []);

  const back = applyOperation(staged.lattice, { kind: 'unstage-molecule', molecule: null });
  assert.ok(back.ok);
  assert.equal(back.lattice.stage, null);
  assert.deepEqual(findMolecule(back.lattice, 'm1'), before, 'the page was never changed');
});

test('a second card arriving on a single stage splits it', () => {
  const one = applyOperation(fixture(), { kind: 'stage-molecule', molecule: 'm1' });
  assert.ok(one.ok);
  const two = applyOperation(one.lattice, { kind: 'stage-molecule', molecule: 'm2' });
  assert.ok(two.ok);
  assert.deepEqual(two.lattice.stage, { molecules: ['m1', 'm2'], mode: 'split' });

  const pip = applyOperation(two.lattice, { kind: 'set-stage-mode', mode: 'pip' });
  assert.ok(pip.ok);
  assert.equal(pip.lattice.stage?.mode, 'pip');
});

test('taking the last card off the stage clears it, and removing a staged card does too', () => {
  const two = applyOperations(fixture(), [
    { kind: 'stage-molecule', molecule: 'm1' },
    { kind: 'stage-molecule', molecule: 'm2' },
  ]);
  assert.ok(two.ok);
  const one = applyOperation(two.lattice, { kind: 'unstage-molecule', molecule: 'm1' });
  assert.ok(one.ok);
  assert.deepEqual(one.lattice.stage, { molecules: ['m2'], mode: 'split' });
  const none = applyOperation(one.lattice, { kind: 'unstage-molecule', molecule: 'm2' });
  assert.ok(none.ok);
  assert.equal(none.lattice.stage, null);

  // The invariant that only `settle` can keep: a card that leaves the page leaves the stage.
  const removed = applyOperation(two.lattice, { kind: 'remove-molecule', molecule: 'm1' });
  assert.ok(removed.ok);
  assert.deepEqual(removed.lattice.stage, { molecules: ['m2'], mode: 'split' });
});

test('the stage refuses what it cannot do', () => {
  const start = fixture();
  assert.match(
    (applyOperation(start, { kind: 'stage-molecule', molecule: 'nope' }) as { reason: string }).reason,
    /no card nope/,
  );
  assert.match(
    (applyOperation(start, { kind: 'unstage-molecule', molecule: null }) as { reason: string }).reason,
    /nothing is full screen/,
  );
  assert.match(
    (applyOperation(start, { kind: 'set-stage-mode', mode: 'split' }) as { reason: string }).reason,
    /nothing is full screen/,
  );
  const one = applyOperation(start, { kind: 'stage-molecule', molecule: 'm1' });
  assert.ok(one.ok);
  assert.match(
    (applyOperation(one.lattice, { kind: 'stage-molecule', molecule: 'm1' }) as { reason: string }).reason,
    /already full screen/,
  );
});

test('a card can be raised above the stage, which is what keeps full screen from being exclusive', () => {
  const raised = applyOperation(fixture(), { kind: 'raise-card', molecule: 'm3', above: true });
  assert.ok(raised.ok);
  const field = findCell(raised.lattice, 'right');
  assert.ok(field && isField(field));
  assert.equal(field.placements.find((p) => p.molecule.id === 'm3')?.above, true);
  assert.deepEqual(validateLattice(raised.lattice), []);

  // Raising is a free-page idea. In a tiled region the cards do not overlap, so there is no
  // "above" to be in, and saying so is better than quietly doing nothing.
  assert.match(
    (applyOperation(fixture(), { kind: 'raise-card', molecule: 'm2', above: true }) as { reason: string }).reason,
    /only a card on a free page/,
  );
});

test('the stage lays its cards out', () => {
  assert.deepEqual(stageRects(0, 'single'), []);
  assert.deepEqual(stageRects(1, 'split'), [{ x: 0, y: 0, width: 1, height: 1 }], 'one card is one card');

  const split = stageRects(2, 'split');
  assert.deepEqual(split, [
    { x: 0, y: 0, width: 0.5, height: 1 },
    { x: 0.5, y: 0, width: 0.5, height: 1 },
  ]);

  const pip = stageRects(2, 'pip');
  assert.deepEqual(pip[0], { x: 0, y: 0, width: 1, height: 1 }, 'the first one has the surface');
  assert.ok(pip[1].width < 0.3 && pip[1].x + pip[1].width < 1, 'the rest are inset');
});

test('a stage naming a card that is not there is a reported problem, not a crash', () => {
  const start = fixture();
  const broken = { ...start, stage: { molecules: ['ghost', 'm1', 'm1'], mode: 'nope' } } as unknown as Lattice;
  const problems = validateLattice(broken).map((p) => p.problem);
  assert.ok(problems.some((p) => /no card ghost/.test(p)));
  assert.ok(problems.some((p) => /m1 twice/.test(p)));
  assert.ok(problems.some((p) => /unknown mode nope/.test(p)));
});

test('two atoms are connected, and the connection is part of the document', () => {
  const start = fixture();
  const time: Port = { id: 'time', title: 'Time', direction: 'out', carries: ['instant'] };
  const at: Port = { id: 'at', title: 'At', direction: 'in', carries: ['instant'] };

  const joined = applyOperation(start, {
    kind: 'connect',
    from: { atom: 'm1-a', port: 'time' },
    to: { atom: 'm3-a', port: 'at' },
    ports: { from: time, to: at },
  });
  assert.ok(joined.ok);
  assert.equal(joined.lattice.bonds?.length, 1);
  assert.equal(joined.lattice.revision, 1, 'a connection is a change to the arrangement');

  // Asking for the same connection again is the thing that is already true, not an error.
  const again = applyOperation(joined.lattice, {
    kind: 'connect',
    from: { atom: 'm1-a', port: 'time' },
    to: { atom: 'm3-a', port: 'at' },
    ports: { from: time, to: at },
  });
  assert.ok(again.ok);
  assert.equal(again.lattice.bonds?.length, 1);

  const cut = applyOperation(joined.lattice, { kind: 'disconnect', bond: joined.lattice.bonds![0].id });
  assert.ok(cut.ok);
  assert.equal(cut.lattice.bonds?.length, 0);
});

test('a connection to an atom that is gone goes with it', () => {
  const start = fixture();
  const joined = applyOperation(start, {
    kind: 'connect',
    from: { atom: 'm1-a', port: 'time' },
    to: { atom: 'm3-a', port: 'at' },
    ports: {
      from: { id: 'time', title: 'Time', direction: 'out', carries: ['instant'] },
      to: { id: 'at', title: 'At', direction: 'in', carries: ['instant'] },
    },
  });
  assert.ok(joined.ok);
  assert.equal(joined.lattice.bonds?.length, 1);

  // Removing the molecule takes the atom with it, and a bond to nothing would be drawn as a
  // line to nowhere. Pruned centrally, so no removal path has to remember to do it.
  const removed = applyOperation(joined.lattice, { kind: 'remove-molecule', molecule: 'm3' });
  assert.ok(removed.ok);
  assert.equal(removed.lattice.bonds?.length, 0);
});

test('connecting refuses an atom that is not there, and says which', () => {
  const refused = applyOperation(fixture(), {
    kind: 'connect',
    from: { atom: 'ghost', port: 'time' },
    to: { atom: 'm3-a', port: 'at' },
  });
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.match(refused.reason, /ghost/);
});

test('a held stage comes back whole, in the mode it had', () => {
  /*
    The round trip the home key and an agent's recall both use. Done as a run of `stage-molecule`
    calls this would arrive in `split` -- a second card landing on a `single` stage is taken to
    mean somebody wants them side by side, which is right when a person is adding one and wrong
    for a restore that already knows the answer.
  */
  const start = fixture();
  const held = { molecules: ['m3', 'm1'], mode: 'single' as const };
  const back = applyOperation(start, { kind: 'restore-stage', stage: held });
  assert.ok(back.ok, back.ok ? '' : back.reason);
  assert.deepEqual(back.lattice.stage, { molecules: ['m3', 'm1'], mode: 'single' });
  assert.deepEqual(validateLattice(back.lattice), []);
});

test('a restore holds no reference to the stage it was handed', () => {
  // The caller's held copy outlives the operation; sharing the array would let one mutate the other.
  const start = fixture();
  const held = { molecules: ['m3'], mode: 'single' as const };
  const back = applyOperation(start, { kind: 'restore-stage', stage: held });
  assert.ok(back.ok);
  assert.notEqual(back.lattice.stage?.molecules, held.molecules);
});

test('a restore refuses a card that is gone rather than quietly dropping it', () => {
  /*
    Refusing is what lets the caller tell "the view came back" from "most of it came back". The
    shell filters to what still exists before asking, so reaching this means a real disagreement
    about what is on the page.
  */
  const start = fixture();
  const gone = applyOperation(start, { kind: 'restore-stage', stage: { molecules: ['m3', 'nope'], mode: 'single' } });
  assert.equal(gone.ok, false);

  const twice = applyOperation(start, { kind: 'restore-stage', stage: { molecules: ['m3', 'm3'], mode: 'single' } });
  assert.equal(twice.ok, false, 'a card cannot be full screen twice over');

  const empty = applyOperation(start, { kind: 'restore-stage', stage: { molecules: [], mode: 'single' } });
  assert.equal(empty.ok, false, 'an empty stage is not a stage; null is how nothing is said');
});
