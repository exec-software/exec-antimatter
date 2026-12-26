/**
 * The two places motion can lie.
 *
 * A card under the pointer must track it exactly, and a drag must cost the document one
 * operation rather than one per frame. Both were broken, and both broke quietly: the first
 * looked like a slow machine, the second like an undo stack that had stopped working.
 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// cwd, not import.meta.url: the suite bundles these, so a path relative to the module resolves
// against the bundle rather than the source. Same as the other source checks here.
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const cells = read('lambda/ui/Cells.tsx');
const css = read('lambda/ui/theme.css');

test('a drag commits one operation, not one per pointer move', () => {
  const begin = cells.slice(cells.indexOf('const begin = ('), cells.indexOf('const done = ()'));
  assert.ok(!/const move = \(motion: PointerEvent\) => \{[\s\S]{0,300}dispatch\(/.test(begin),
    'dispatching per move rebuilds the tree and writes storage at pointer rate, and fills undo');
  assert.ok(begin.includes('requestAnimationFrame(paint)'),
    'the card is moved on the element, coalesced to frames');
});

test('the arrival animation does not hold a transform the drag needs', () => {
  const rule = css.slice(css.indexOf('.lam-arriving {'));
  assert.ok(/animation: lam-arrive [^;]*backwards;/.test(rule),
    'with `both`, the animation goes on applying transform: none -- which beats an inline style, '
    + 'so a card dragged by setting its own transform does not move at all');
  assert.ok(!/animation: lam-arrive [^;]*\bboth\b/.test(css));
});

test('nothing animates a card while the pointer is holding it', () => {
  assert.ok(/\.lam-dragging \{ animation: none !important; \}/.test(css));
  assert.ok(cells.includes("dragging ? 'lam-dragging' : 'lam-settling'"));
});

test('every motion this adds can be turned off', () => {
  for (const name of ['lam-emplacing', 'lam-preview']) {
    const still = css.indexOf(`[data-lambda-motion='still'] .${name}`);
    assert.ok(still > 0, `${name} ignores the motion setting`);
    assert.ok(css.indexOf(`.${name} { animation: none; }`, css.indexOf('prefers-reduced-motion')) > 0
      || new RegExp(`\\.${name} \\{ animation: none; \\}`).test(css.slice(css.indexOf('prefers-reduced-motion'))),
      `${name} ignores the system's own reduced-motion preference`);
  }
});

test('a drag is carried as something, not as a photograph of a button', () => {
  const ghost = read('lambda/ui/ghost.ts');
  assert.ok(ghost.includes('setDragImage'));
  for (const source of ['lambda/ui/Bar.tsx', 'lambda/ui/Reactor.tsx']) {
    assert.ok(read(source).includes('carry(event'), `${source} still uses the browser's own ghost`);
  }
});
