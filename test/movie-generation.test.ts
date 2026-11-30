import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as movie from '../src/main/movie';
import * as universes from '../src/main/universes';
import { PRODUCTION_TAKE_LIMIT } from '../src/api/movie';
import type { OneOffTake } from '../src/api/generators';

function fixture(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-movie-generation-'));
  universes.useRoot(root);
  t.after(() => { universes.useRoot(join(root, 'unused')); rmSync(root, { recursive: true, force: true }); });
  const production = movie.create('A short film');
  const take: OneOffTake = { id: 'job-fixture', path: 'job-fixture.mp4', label: 'Opening shot',
    prompt: 'A coast at sunrise', seconds: 4, width: 1280, height: 720, seed: 42,
    generatorId: 'wan-2-2-comfy', at: '2026-11-26T12:00:00.000Z', audio: false, notes: ['Rendered at 720p.'] };
  mkdirSync(movie.oneOffDir(), { recursive: true });
  writeFileSync(join(movie.oneOffDir(), take.path), 'movie fixture bytes');
  return { root, production, take };
}

test('adopting a one-off copies media, provenance and selected take into the cut', (t) => {
  const { production, take } = fixture(t);
  const next = movie.adoptOneOff(production.id, take);
  assert.equal(next.shots.length, 1);
  const shot = next.shots[0];
  assert.equal(next.cut[0].shotId, shot.id);
  assert.equal(shot.selectedTakeId, shot.takes[0].id);
  assert.equal(shot.takes[0].prompt, take.prompt);
  assert.equal(shot.takes[0].seed, 42);
  assert.deepEqual(shot.takes[0].notes, take.notes);
  assert.equal(shot.takes[0].generatorId, take.generatorId);
  assert.equal(shot.takes[0].at, take.at);
  const copied = join(movie.assetsDir(production.id), shot.takes[0].path);
  assert.equal(readFileSync(copied, 'utf8'), 'movie fixture bytes');
  rmSync(join(movie.oneOffDir(), take.path));
  assert.equal(readFileSync(copied, 'utf8'), 'movie fixture bytes', 'library deletion cannot break a production');
  assert.deepEqual(movie.read(production.id), next);
});

test('generation and adoption cannot recreate a deleted production or missing shot', (t) => {
  const { production, take } = fixture(t);
  assert.throws(() => movie.validateRenderDestination(production.id, 'missing'), /shot no longer exists/);
  movie.remove(production.id);
  assert.throws(() => movie.adoptOneOff(production.id, take), /missing or unreadable/);
  assert.throws(() => movie.attachGeneratedTake(production.id, 'missing', {}), /missing or unreadable/);
  assert.throws(() => movie.edit(production.id, [{ op: 'set', patch: { title: 'recreated' } }]), /missing or unreadable/);
  assert.equal(movie.list().length, 0);
  assert.equal(existsSync(movie.assetsDir(production.id)), false);
});

test('an unreadable production is preserved when a render arrives', (t) => {
  const { root, production, take } = fixture(t);
  const document = join(root, 'movie', 'productions', `${production.id}.json`);
  writeFileSync(document, '{ unfinished');
  assert.throws(() => movie.adoptOneOff(production.id, take), /preserved/);
  assert.throws(() => movie.attachGeneratedTake(production.id, 'shot', {}), /preserved/);
  assert.equal(readFileSync(document, 'utf8'), '{ unfinished');
  assert.deepEqual(readdirSync(movie.assetsDir(production.id)), []);
});

test('library adoption rejects traversal, symlink media and symlink asset directories', (t) => {
  const { root, production, take } = fixture(t);
  assert.throws(() => movie.adoptOneOff(production.id, { ...take, path: '../outside.mp4' }), /invalid media path/);
  const outside = join(root, 'outside.mp4');
  writeFileSync(outside, 'keep');
  rmSync(join(movie.oneOffDir(), take.path));
  symlinkSync(outside, join(movie.oneOffDir(), take.path));
  assert.throws(() => movie.adoptOneOff(production.id, take), /missing or unreadable/);
  rmSync(join(movie.oneOffDir(), take.path));
  writeFileSync(join(movie.oneOffDir(), take.path), 'owned media');
  const destination = movie.assetsDir(production.id);
  rmSync(destination, { recursive: true });
  symlinkSync(root, destination, 'dir');
  assert.throws(() => movie.adoptOneOff(production.id, take), /inside its library/);
  assert.equal(readFileSync(outside, 'utf8'), 'keep');
});

test('generated take attachment enforces the take limit and confirms document change', (t) => {
  const { production, take } = fixture(t);
  const next = movie.adoptOneOff(production.id, take);
  const shot = next.shots[0];
  const appended = movie.attachGeneratedTake(next.id, shot.id, { ...shot.takes[0], id: 'another', path: 'another.mp4' });
  assert.equal(appended.shots[0].takes.length, 2);
  assert.throws(() => movie.attachGeneratedTake(next.id, shot.id, { ...shot.takes[0] }), /could not be attached/);
  movie.save(next.id, { ...appended, shots: [{ ...shot,
    takes: Array.from({ length: PRODUCTION_TAKE_LIMIT }, (_, i) => ({ ...shot.takes[0], id: `take-${i}` })) }] });
  assert.throws(() => movie.validateRenderDestination(next.id, shot.id), /take limit/);
});
