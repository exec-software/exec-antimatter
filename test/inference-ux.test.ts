import assert from 'node:assert/strict';
import test from 'node:test';
import { isBundledCpuSource, sourcePickerLabel } from '../renderer/src/lib/inferenceUx';

test('recognizes only the bundled loopback beholdd endpoint as the CPU source', () => {
  assert.equal(isBundledCpuSource({ kind: 'beholdd', baseUrl: 'http://127.0.0.1:6768/v1' }), true);
  assert.equal(isBundledCpuSource({ kind: 'beholdd', baseUrl: 'http://localhost:6768/v1/' }), true);
  assert.equal(isBundledCpuSource({ baseUrl: 'http://[::1]:6768/v1' }), true);

  assert.equal(isBundledCpuSource({ kind: 'beholdd', baseUrl: 'http://127.0.0.1:6767/v1' }), false);
  assert.equal(isBundledCpuSource({ kind: 'beholdd', baseUrl: 'http://inference.local:6768/v1' }), false);
  assert.equal(isBundledCpuSource({ kind: 'openai', baseUrl: 'http://127.0.0.1:6768/v1' }), false);
  assert.equal(
    isBundledCpuSource({ id: 'local-beholdd-external', kind: 'beholdd', baseUrl: 'http://127.0.0.1:6768/v1' }),
    false
  );
  assert.equal(isBundledCpuSource({ kind: 'beholdd', baseUrl: 'not a URL' }), false);
});

test('labels the bundled source without changing other source names', () => {
  assert.equal(
    sourcePickerLabel({ name: 'beholdd', kind: 'beholdd', baseUrl: 'http://127.0.0.1:6768/v1' }),
    'beholdd — bundled CPU (slow)'
  );
  assert.equal(
    sourcePickerLabel({ name: 'beholdd GPU', kind: 'beholdd', baseUrl: 'http://127.0.0.1:6767/v1' }),
    'beholdd GPU'
  );
});
