import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as profiles from '../src/main/agents/profiles';

const scratch = (t: { after(fn: () => unknown): void }) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-profiles-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  profiles.useRoot(root);
  return root;
};

const agent = (tags: string[]) => ({ tags });

test('a role is matched from the agent tags it already has, in the order they are written', (t) => {
  scratch(t);
  const saved = profiles.save({
    id: 'studio',
    name: 'Studio',
    description: 'test',
    roles: {
      default: { provider: null, model: 'big' },
      code: { provider: null, model: 'coder' },
      audio: { provider: null, model: 'voice' },
    },
  });

  assert.equal(profiles.bindingFor(agent(['code', 'review']), saved).model, 'coder');
  assert.equal(profiles.bindingFor(agent(['audio', 'media']), saved).model, 'voice');
  // First tag that names a role wins: 'code' is written first and is what was meant.
  assert.equal(profiles.bindingFor(agent(['code', 'audio']), saved).model, 'coder');
  // Nothing matches, so the fallback.
  assert.equal(profiles.bindingFor(agent(['docs']), saved).model, 'big');
  assert.equal(profiles.bindingFor(agent([]), saved).model, 'big');
});

test('a profile with no default role is refused rather than failing at dispatch', (t) => {
  const root = scratch(t);
  writeFileSync(join(root, 'holey.yaml'), 'id: holey\nname: Holey\nroles:\n  code: coder\n');
  assert.equal(profiles.find('holey'), null, 'a role table with a hole in it must not load');
});

test('the short form binds a model and the long form pins its source', (t) => {
  const root = scratch(t);
  writeFileSync(
    join(root, 'mixed.yaml'),
    'id: mixed\nname: Mixed\nroles:\n  default: plain-model\n  code:\n    provider: gpu\n    model: pinned-model\n'
  );
  const loaded = profiles.find('mixed')!;
  assert.deepEqual(loaded.roles.default, { provider: null, model: 'plain-model' });
  assert.deepEqual(loaded.roles.code, { provider: 'gpu', model: 'pinned-model' });
});

test('the selection survives a restart, and a deleted profile reads as a straight run', (t) => {
  scratch(t);
  profiles.ensureSeeded();
  const first = profiles.list()[0]!;

  profiles.select(first.id);
  assert.equal(profiles.selected()?.id, first.id, 'the choice is on disk, not in a component');

  profiles.remove(first.id);
  assert.equal(profiles.selected(), null, 'a profile deleted while selected must not break dispatch');

  profiles.select(null);
  assert.equal(profiles.selected(), null);
});
