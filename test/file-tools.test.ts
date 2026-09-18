import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { activeWriteCount, fileTools } from '../mcp/tools/files';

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

test('a write is atomic: no partial or leftover file is ever visible beside the target', async (t) => {
  const workspace = mkdtempSync(join(tmpdir(), 'antimatter-files-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));

  await writeFile.run({ path: 'src/app.py', content: 'print(1)\n' }, { workspace });
  await writeFile.run({ path: 'src/app.py', content: 'print(2)\n', append: true }, { workspace });

  // The target directory holds the file and nothing else — a dev watcher never sees a temp file.
  assert.deepEqual(readdirSync(join(workspace, 'src')), ['app.py']);
  assert.equal(readFileSync(join(workspace, 'src/app.py'), 'utf8'), 'print(1)\nprint(2)\n');

  // The staging directory is empty once the write answers: the temp file was renamed, not left.
  assert.deepEqual(readdirSync(join(workspace, '.antimatter-tmp')), []);
  assert.equal(activeWriteCount(), 0);
});

test('concurrent appends are serialized so none of them is dropped', async (t) => {
  const workspace = mkdtempSync(join(tmpdir(), 'antimatter-files-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));

  // Fired without awaiting: each one is a read-modify-write, and unsynchronized they would
  // interleave their reads and lose parts. The mutex makes the parts join in call order.
  const parts = ['a\n', 'b\n', 'c\n', 'd\n', 'e\n'];
  await Promise.all(parts.map((part) => writeFile.run({ path: 'log.txt', content: part, append: true }, { workspace })));

  assert.equal(readFileSync(join(workspace, 'log.txt'), 'utf8'), parts.join(''));
  assert.equal(activeWriteCount(), 0);
});
