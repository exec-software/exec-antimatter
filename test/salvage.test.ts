import assert from 'node:assert/strict';
import test from 'node:test';
import { keptReason, lastLines, notKeptReason, partLines, salvageWrite } from '../src/main/salvage';

/** The arguments as a model streams them, stopped after `keep` characters of the content. */
const cutAt = (fields: Record<string, unknown>, content: string, keep: number) => {
  const whole = JSON.stringify({ ...fields, content });
  const start = whole.indexOf('"content":"') + '"content":"'.length;
  return whole.slice(0, start + keep);
};

const editor = ['import tkinter as tk', 'from PIL import Image', '', 'class Editor:', '    def __init__(self):', '        self.title = "GIMP \\"clone\\""'].join('\n');

test('a write cut off inside its content keeps the lines that arrived whole', () => {
  const raw = cutAt({ path: 'gimp_clone.py' }, editor, 80);
  assert.throws(() => JSON.parse(raw));
  const salvaged = salvageWrite(raw);
  assert.deepEqual(salvaged, {
    path: 'gimp_clone.py',
    content: 'import tkinter as tk\nfrom PIL import Image\n\nclass Editor:\n',
    append: null,
    lines: 4,
    complete: false,
  });
});

test('a cut inside an escape does not lose what came before it', () => {
  // After the backslash of \n, and partway through a \u escape.
  const lone = '{"path":"a.py","content":"one\\ntwo\\ntw\\';
  assert.equal(salvageWrite(lone)?.content, 'one\ntwo\n');
  const unicode = '{"path":"a.py","content":"caf\\u00e9\\nna\\u00';
  assert.equal(salvageWrite(unicode)?.content, 'café\n');
  // An escaped backslash at the cut is a whole escape, not a broken one.
  const escaped = '{"path":"a.py","content":"C:\\\\\\\\\\nD:\\\\';
  assert.equal(salvageWrite(escaped)?.content, 'C:\\\\\n');
});

test('the append flag is read only where it was written, and only when it arrived', () => {
  assert.equal(salvageWrite('{"path":"a.py","append":true,"content":"x\\ny')?.append, true);
  assert.equal(salvageWrite('{"path":"a.py","append": false,"content":"x\\ny')?.append, false);
  // Written after the content, it never arrived.
  assert.equal(salvageWrite('{"path":"a.py","content":"x\\ny')?.append, null);
  // The words inside the content are not the flag.
  assert.equal(salvageWrite('{"path":"a.py","content":"opts = {\\"append\\": true}\\nx')?.append, null);
});

test('content that arrived whole is kept whole, though the call was cut after it', () => {
  const salvaged = salvageWrite('{"path":"notes.md","content":"# Notes\\nlast line","append":tr');
  assert.deepEqual(salvaged, { path: 'notes.md', content: '# Notes\nlast line', append: null, lines: 2, complete: true });
});

test('nothing is kept without a whole path and at least one whole line', () => {
  assert.equal(salvageWrite('{"content":"a\\nb\\nc'), null, 'the path would have come after the cut');
  // Written after the content and arrived whole, the path still counts: only the closing brace is missing.
  assert.equal(salvageWrite('{"content":"a\\nb\\nc","path":"x.py"')?.path, 'x.py');
  assert.equal(salvageWrite('{"path":"gimp_clo'), null);
  assert.equal(salvageWrite('{"path":"gimp_clone.py","content":"import tkinter as t'), null);
  assert.equal(salvageWrite('{"path":"  ","content":"a\\nb'), null);
  assert.equal(salvageWrite('not json at all'), null);
});

test('the model is told where the file stops and how big the next parts should be', () => {
  const salvaged = { path: 'gimp_clone.py', content: 'a\nb\nc\nd\n', append: null, lines: 612, complete: false };
  const told = keptReason(salvaged, 8192);
  assert.match(told, /^This write_file call reached the reply's output limit of 8192 tokens, and its content was cut off\./);
  assert.match(told, /the first 612 lines are now in gimp_clone\.py, and the unfinished line after them was dropped/);
  assert.match(told, /Do not write the file again from the start\. It now ends with:\n```\nb\nc\nd\n```\n/);
  assert.match(told, /call write_file with "path": "gimp_clone\.py", then "append": true, then "content"/);
  assert.match(told, /about 310 lines/);

  const appended = keptReason({ ...salvaged, append: true, lines: 1 });
  assert.match(appended, /reached the reply's output limit, and its content was cut off\./);
  assert.match(appended, /the first 1 line was added to the end of gimp_clone\.py, and the unfinished line/);

  const whole = keptReason({ ...salvaged, complete: true, lines: 4 }, 8192);
  assert.match(whole, /cut off just after its content, which had arrived whole, so Antimatter wrote it: all 4 lines are now in gimp_clone\.py\./);
  assert.match(whole, /If the file has more to come, carry on from the line after that/);

  assert.match(notKeptReason(salvaged, 8192), /its content was cut off after 612 lines, so nothing of it was written\. .* parts of about 310 lines/);
  assert.match(notKeptReason({ ...salvaged, complete: true, lines: 2 }), /the call was cut off just after its 2 lines of content, so nothing/);
});

test('part sizes and the tail shown are small enough to be useful', () => {
  assert.equal(partLines(612), 310);
  assert.equal(partLines(30), 20);
  assert.equal(lastLines('one\ntwo\nthree\nfour\n'), 'two\nthree\nfour');
  assert.equal(lastLines(`${'x'.repeat(250)}\n`), `${'x'.repeat(200)}…`);
});
