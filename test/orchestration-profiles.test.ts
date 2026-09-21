import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

const legacyTwoBox = `id: two-box
name: Two boxes
description: Generalist on Beholder, coder and media on mimic — both GPUs working at once.
roles:
  default: gpt-oss-120b-fable5
  security: gpt-oss-120b-fable5
  code:
    provider: mimic-coder
    model: qwen3-coder-30b
  audio:
    provider: mimic-coder
    model: qwen3-coder-30b
  image:
    provider: mimic-coder
    model: qwen3-coder-30b
`;

const nemotronSuperQ8 = 'nvidia-nemotron-3-super-120b-a12b-q8_0';
const qwen3Omni = 'qwen3-omni-30b';

/** The shipped Q8 starter from before the media roles had a model with senses. */
const q8CoderMediaTwoBox = `id: two-box
name: Two boxes
description: Nemotron Super on Beholder, coder and media on mimic — both GPUs working at once.
roles:
  default: nvidia-nemotron-3-super-120b-a12b-q8_0
  security: nvidia-nemotron-3-super-120b-a12b-q8_0
  code:
    provider: mimic-coder
    model: qwen3-coder-30b
  audio:
    provider: mimic-coder
    model: qwen3-coder-30b
  image:
    provider: mimic-coder
    model: qwen3-coder-30b
`;

const q4TwoBox = `id: two-box
name: Two boxes
description: Nemotron Super on Beholder, coder and media on mimic — both GPUs working at once.
roles:
  default: lmstudio.NVIDIA-Nemotron-3-Super-120B-A12B-Q4_K_M
  security: lmstudio.NVIDIA-Nemotron-3-Super-120B-A12B-Q4_K_M
  code:
    provider: mimic-coder
    model: qwen3-coder-30b
  audio:
    provider: mimic-coder
    model: qwen3-coder-30b
  image:
    provider: mimic-coder
    model: qwen3-coder-30b
`;

test('a fresh Two boxes profile uses the pinned Nemotron Super Q8 checkpoint', (t) => {
  scratch(t);
  profiles.ensureSeeded();

  const twoBox = profiles.find('two-box')!;
  assert.equal(twoBox.roles.default.model, nemotronSuperQ8);
  assert.equal(twoBox.roles.security.model, nemotronSuperQ8);
  assert.equal(twoBox.roles.code.model, 'qwen3-coder-30b');
});

test('the previous byte-for-byte builtin Two boxes profile migrates from Fable once', (t) => {
  const root = scratch(t);
  writeFileSync(join(root, 'two-box.yaml'), legacyTwoBox);
  writeFileSync(join(root, '.seeded'), 'two-box\n');

  profiles.ensureSeeded();

  assert.equal(profiles.find('two-box')!.roles.default.model, nemotronSuperQ8);
  assert.equal(profiles.find('two-box')!.roles.security.model, nemotronSuperQ8);
});

test('a fresh Two boxes profile gives the media roles a model that can perceive media', (t) => {
  scratch(t);
  profiles.ensureSeeded();

  const twoBox = profiles.find('two-box')!;
  for (const role of ['audio', 'image'] as const) {
    // These used to name the coder, which is text-only: an agent tagged `image` was bound to
    // a model that cannot look at one.
    assert.equal(twoBox.roles[role].model, qwen3Omni);
    // Local on purpose — a screenshot of this desktop is never sent to the other box to be read.
    assert.equal(twoBox.roles[role].provider, null);
  }
  // Omni is not the better coder, it is the one with senses, so the code role does not move.
  assert.equal(twoBox.roles.code.model, 'qwen3-coder-30b');
  assert.equal(twoBox.roles.code.provider, 'mimic-coder');
});

test('the previous byte-for-byte media-on-the-coder builtin migrates once', (t) => {
  const root = scratch(t);
  writeFileSync(join(root, 'two-box.yaml'), q8CoderMediaTwoBox);
  writeFileSync(join(root, '.seeded'), 'two-box\n');

  profiles.ensureSeeded();

  const twoBox = profiles.find('two-box')!;
  assert.equal(twoBox.roles.audio.model, qwen3Omni);
  assert.equal(twoBox.roles.image.model, qwen3Omni);
  // A media migration leaves the generalist and the coder exactly where they were.
  assert.equal(twoBox.roles.default.model, nemotronSuperQ8);
  assert.equal(twoBox.roles.code.model, 'qwen3-coder-30b');
});

test('the previous byte-for-byte Q4 builtin migrates to the Q8 checkpoint once', (t) => {
  const root = scratch(t);
  writeFileSync(join(root, 'two-box.yaml'), q4TwoBox);
  writeFileSync(join(root, '.seeded'), 'two-box\n');

  profiles.ensureSeeded();

  assert.equal(profiles.find('two-box')!.roles.default.model, nemotronSuperQ8);
  assert.equal(profiles.find('two-box')!.roles.security.model, nemotronSuperQ8);
});

test('a user-edited Two boxes profile is never rewritten by the builtin migration', (t) => {
  const root = scratch(t);
  writeFileSync(join(root, 'two-box.yaml'), `# keep my profile\n${legacyTwoBox}`);
  writeFileSync(join(root, '.seeded'), 'two-box\n');

  profiles.ensureSeeded();

  assert.equal(profiles.find('two-box')!.roles.default.model, 'gpt-oss-120b-fable5');
  assert.equal(readFileSync(join(root, 'two-box.yaml'), 'utf8'), `# keep my profile\n${legacyTwoBox}`);
});

test('an identical hand-written profile without the seed marker is not claimed as builtin', (t) => {
  const root = scratch(t);
  writeFileSync(join(root, 'two-box.yaml'), legacyTwoBox);

  profiles.ensureSeeded();

  assert.equal(profiles.find('two-box')!.roles.default.model, 'gpt-oss-120b-fable5');
  assert.equal(readFileSync(join(root, 'two-box.yaml'), 'utf8'), legacyTwoBox);
});
