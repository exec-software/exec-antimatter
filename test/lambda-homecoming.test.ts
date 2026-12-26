import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { Stage } from '../lambda/core/lattice';
import { forgetHomecoming, hold, reclaim, release, setAside } from '../lambda/ui/homecoming';

const stage = (molecules: string[], mode: Stage['mode'] = 'single'): Stage => ({ molecules, mode });

test('what is set aside is what comes back', () => {
  forgetHomecoming();
  hold(stage(['m1', 'm2'], 'split'), 'person');
  const back = reclaim();
  assert.deepEqual(back?.stage, { molecules: ['m1', 'm2'], mode: 'split' });
  assert.equal(back?.by, 'person');
  assert.equal(setAside(), null, 'taking it back clears it, or the key stops being a toggle');
});

test('a hold copies, so the caller mutating its stage cannot change what is held', () => {
  forgetHomecoming();
  const live = stage(['m1']);
  hold(live, 'person');
  live.molecules.push('m2');
  assert.deepEqual(setAside()?.stage.molecules, ['m1']);
});

test('a second hold keeps the first', () => {
  /*
    The real case: an agent's notice pulls the surface back to the desktop, and while the person
    is reading it another arrives. Only the first hold knows what they were actually doing --
    by the time the second is taken the stage is already null, so letting it win would overwrite
    the way back with nothing and strand them.
  */
  forgetHomecoming();
  hold(stage(['m1']), 'notice', 'first');
  hold(stage(['m2']), 'notice', 'second');
  assert.deepEqual(setAside()?.stage.molecules, ['m1']);
  assert.equal(setAside()?.key, 'first');
});

test('reclaiming nothing is nothing, not a crash', () => {
  forgetHomecoming();
  assert.equal(reclaim(), null);
});

test('releasing drops the way back without taking it', () => {
  // For when the person stages something else themselves: there is no longer a "back" worth having.
  forgetHomecoming();
  hold(stage(['m1']), 'person');
  release();
  assert.equal(setAside(), null);
});

test('who set it aside is remembered, because it decides what puts it back', () => {
  /*
    A notice's interruption ends by itself; a person's glance waits for the person. The shell
    reads this to tell them apart, and getting it wrong would either return somebody mid-glance
    or leave an agent's interruption up for ever.
  */
  forgetHomecoming();
  hold(stage(['m1']), 'notice', 'scan');
  assert.equal(setAside()?.by, 'notice');
  assert.equal(setAside()?.key, 'scan');
});
