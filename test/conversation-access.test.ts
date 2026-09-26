import assert from 'node:assert/strict';
import test from 'node:test';
import { accessRunForConversation } from '../renderer/src/lib/conversationAccess';

test('permission changes reach the viewed live conversation only', () => {
  assert.equal(accessRunForConversation('a', 'a', 'run-a'), 'run-a');
  assert.equal(accessRunForConversation('b', 'a', 'run-a'), null);
  assert.equal(accessRunForConversation(null, 'a', 'run-a'), null);
  assert.equal(accessRunForConversation('a', null, 'run-a'), null);
  assert.equal(accessRunForConversation('a', 'a', null), null);
});
