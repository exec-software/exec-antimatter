import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileTools } from '../mcp/tools/files';

const writeFile = fileTools.find((tool) => tool.name === 'write_file')!;

test('write_file can build a file in parts, which is how a large one fits under the output limit', async (t) => {
  const workspace = mkdtempSync(join(tmpdir(), 'antimatter-files-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));

  // Appending to a file that does not exist yet creates it, so the first part can use append too.
  assert.equal(
    await writeFile.run({ path: 'src/editor.py', content: 'import tkinter\n', append: true }, { workspace }),
    'Wrote 15 characters to src/editor.py.'
  );
  assert.equal(
    await writeFile.run({ path: 'src/editor.py', content: 'root = tkinter.Tk()\n', append: true }, { workspace }),
    'Appended 20 characters to src/editor.py, which now holds 35.'
  );
  assert.equal(readFileSync(join(workspace, 'src/editor.py'), 'utf8'), 'import tkinter\nroot = tkinter.Tk()\n');

  // Without append it is still a replacement, whatever the model meant by a string "true".
  await writeFile.run({ path: 'src/editor.py', content: 'print(1)\n', append: 'true' }, { workspace });
  assert.equal(readFileSync(join(workspace, 'src/editor.py'), 'utf8'), 'print(1)\n');
});

test('append stays inside the workspace like every other write', async (t) => {
  const workspace = mkdtempSync(join(tmpdir(), 'antimatter-files-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  await assert.rejects(writeFile.run({ path: '../escape.txt', content: 'x', append: true }, { workspace }));
});
