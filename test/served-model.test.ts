import assert from 'node:assert/strict';
import test from 'node:test';
import { modelsAgree, substitutionWarning } from '../src/main/servedModel';

test('an engine alias for the requested model is not a substitution', () => {
  // Both observed on the same beholdd: a configuration id goes in, an engine alias comes back.
  assert.equal(modelsAgree('mimo-v26-flash', 'MiMo-V2.6-Flash-RL-MXFP4'), true);
  assert.equal(modelsAgree('nemotron-nano-4b', 'nemotron-nano-4b-q8'), true);
  assert.equal(modelsAgree('qwen3-coder-30b', 'qwen3-coder-30b-instruct'), true);
});

test('the default model answering for an unrecognised id is caught', () => {
  // The reported bug: MiMo selected, Nemotron served, every other signal still saying MiMo.
  assert.equal(modelsAgree('mimo-v26-flash', 'NVIDIA-Nemotron-3-Super-120B-A12B-Q8_0'), false);
});

test('two models of the same family but a different size disagree', () => {
  assert.equal(modelsAgree('qwen3-coder-30b', 'qwen3-coder-480b'), false);
  assert.equal(modelsAgree('openmythos-q4', 'openmythos-27b'), false);
});

test('a path id is compared on its checkpoint name, not the directories above it', () => {
  assert.equal(
    modelsAgree(
      '/mnt/weights/unsloth/NVIDIA-Nemotron-3-Super-120B-A12B-GGUF/Q8_0/NVIDIA-Nemotron-3-Super-120B-A12B-Q8_0-00001-of-00004.gguf',
      'NVIDIA-Nemotron-3-Super-120B-A12B-Q8_0'
    ),
    true
  );
  assert.equal(
    modelsAgree('/mnt/weights/mimo/MiMo-V2.6-Flash-RL-MXFP4-00001-of-00002.gguf', 'NVIDIA-Nemotron-3-Super-120B-A12B-Q8_0'),
    false
  );
});

test('silence is not evidence of substitution', () => {
  // A server that sends no model field, or an unusable one, must not raise a warning.
  assert.equal(modelsAgree('mimo-v26-flash', undefined), true);
  assert.equal(modelsAgree('mimo-v26-flash', ''), true);
  assert.equal(modelsAgree('mimo-v26-flash', '   '), true);
  assert.equal(modelsAgree('', 'NVIDIA-Nemotron-3-Super-120B-A12B-Q8_0'), true);
});

test('an id too short to compare is left alone rather than guessed at', () => {
  assert.equal(modelsAgree('m', 'MiMo-V2.6-Flash-RL-MXFP4'), true);
  assert.equal(modelsAgree('gpt-oss-120b-fable5', 'v2'), true);
});

test('the warning names both models and says nothing else will report it', () => {
  const warning = substitutionWarning('mimo-v26-flash', 'NVIDIA-Nemotron-3-Super-120B-A12B-Q8_0');
  assert.match(warning, /mimo-v26-flash/);
  assert.match(warning, /NVIDIA-Nemotron-3-Super-120B-A12B-Q8_0/);
  assert.match(warning, /nothing else will report this/);
});
