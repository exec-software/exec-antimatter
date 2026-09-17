import assert from 'node:assert/strict';
import test from 'node:test';
import { machineWide, machineWideAdvice, tierOf } from '../src/main/toolPolicy';
import { mediaTypeOf, previewableUrl } from '../src/main/preview/targets';
import { answerOf, lookBody, VISION_BRIEF } from '../src/main/preview/vision';

test('a look is a content array with the picture in it, which is the whole integration', () => {
  const body = lookBody({
    baseUrl: 'http://192.0.2.220:18081/v1',
    apiKey: '',
    model: 'qwen3.6-35b-a3b',
    image: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    mediaType: 'image/png',
    question: 'Is the toolbar overlapping the canvas?',
  });

  assert.equal(body.model, 'qwen3.6-35b-a3b');
  assert.equal(body.stream, false);
  const messages = body.messages as { role: string; content: unknown }[];
  assert.equal(messages[0].content, VISION_BRIEF);

  const parts = messages[1].content as { type: string; text?: string; image_url?: { url: string } }[];
  assert.equal(parts[0].text, 'Is the toolbar overlapping the canvas?');
  assert.equal(parts[1].image_url?.url, `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64')}`);
});

test('no question still asks something, because an empty user turn asks nothing', () => {
  const body = lookBody({
    baseUrl: 'http://localhost/v1',
    apiKey: '',
    model: 'sees',
    image: Buffer.alloc(1),
    mediaType: 'image/png',
    question: '   ',
  });
  const parts = (body.messages as { content: { text?: string }[] }[])[1].content;
  assert.equal(parts[0].text, 'Describe this image.');
});

test('an answer is read from either place a compatible server puts it', () => {
  assert.equal(answerOf({ choices: [{ message: { content: '  A toolbar, clipped.  ' } }] }), 'A toolbar, clipped.');
  // A server answering a content-array request with a content array.
  assert.equal(
    answerOf({ choices: [{ message: { content: [{ type: 'text', text: 'Two ' }, { type: 'text', text: 'windows.' }] } }] }),
    'Two windows.'
  );
  assert.equal(answerOf({ choices: [{ text: 'legacy completion' }] }), 'legacy completion');
  assert.equal(answerOf({ choices: [] }), '');
  assert.equal(answerOf(null), '');
});

test('what an image is comes from its bytes, not from what it was named', () => {
  assert.equal(mediaTypeOf(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d])), 'image/png');
  assert.equal(mediaTypeOf(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(mediaTypeOf(Buffer.from('GIF89a')), 'image/gif');
  assert.equal(mediaTypeOf(Buffer.from('BM' + 'x'.repeat(10))), 'image/bmp');

  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]);
  assert.equal(mediaTypeOf(webp), 'image/webp');
  // A RIFF container that is not WebP — a WAV — must not pass as one.
  const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE')]);
  assert.equal(mediaTypeOf(wav), null);

  assert.equal(mediaTypeOf(Buffer.from('import tkinter\n')), null);
});

test('the preview pane loads web pages and nothing else', () => {
  assert.equal(previewableUrl('http://localhost:5173'), 'http://localhost:5173/');
  assert.equal(previewableUrl('https://example.com/a?b=c'), 'https://example.com/a?b=c');

  // The pane is a real browser engine inside the app; these would read the disk or run a script
  // from outside every boundary the tools enforce.
  assert.throws(() => previewableUrl('file:///etc/passwd'), /only opens http and https/);
  assert.throws(() => previewableUrl('data:text/html,<script>alert(1)</script>'), /only opens http and https/);
  assert.throws(() => previewableUrl('javascript:alert(1)'), /only opens http and https/);
  assert.throws(() => previewableUrl('localhost:5173'), /not a URL|only opens/);
  assert.throws(() => previewableUrl(''), /is not a URL/);
});

test('photographing the whole screen is the user’s call; one named window is not', () => {
  // Full access is for the project. A screenshot with no window named catches the mail client
  // and the password manager too, and writes all of it into the project as a file.
  assert.match(machineWide('screenshot', {}) ?? '', /whole screen/);
  assert.match(machineWide('screenshot', { window: '   ' }) ?? '', /whole screen/);
  assert.equal(machineWide('screenshot', { window: 'GIMP Clone' }), null);

  // And the advice for a declined one must be about windows, not about virtual environments:
  // a model told to make a venv after a refused screenshot will go and make one.
  assert.match(machineWideAdvice('it photographs the whole screen', 'screenshot'), /window argument/);
  assert.doesNotMatch(machineWideAdvice('it photographs the whole screen', 'screenshot'), /venv/);
  assert.match(machineWideAdvice("pip's --break-system-packages installs outside any virtual environment"), /venv/);
});

test('showing and seeing are reads; taking a picture writes a file', () => {
  assert.equal(tierOf('preview_image'), 'read');
  assert.equal(tierOf('preview_url'), 'read');
  assert.equal(tierOf('look_at_image'), 'read');
  assert.equal(tierOf('screenshot'), 'write');
});
