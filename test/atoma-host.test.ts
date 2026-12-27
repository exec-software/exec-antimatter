import assert from 'node:assert/strict';
import test from 'node:test';
import { atomaHostRequested, atomaHostStartupProblem } from '../src/main/atomaHost';

test('Atoma Host requires an explicit launch flag', () => {
  assert.equal(atomaHostRequested(['.']), false);
  assert.equal(atomaHostRequested(['--atoma-host=false']), false);
  assert.equal(atomaHostRequested(['--', '--atoma-host']), false);
  assert.equal(atomaHostRequested(['.', '--atoma-host']), true);
});

test('Atoma Host requires an ordinary profile with enabled Remote Workspaces and a secure keyring', () => {
  const ready = { namedInstance: false, remoteEnabled: true, secureKeyring: true };
  assert.equal(atomaHostStartupProblem(ready), null);
  assert.match(atomaHostStartupProblem({ ...ready, namedInstance: true }) ?? '', /ordinary Antimatter profile/);
  assert.match(atomaHostStartupProblem({ ...ready, remoteEnabled: false }) ?? '', /Enable Remote Workspaces/);
  assert.match(atomaHostStartupProblem({ ...ready, secureKeyring: false }) ?? '', /secure operating-system keyring/);
});
