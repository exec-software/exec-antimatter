/**
 * The seam between the host and the surface.
 *
 * Antimatter and Lambda are one application with two shells, and `renderer/src/chatSurface.tsx`
 * is the whole of what passes between them. It is where drift would appear first and most
 * quietly: a field declared and never filled shows as a card that is simply blank, and a piece
 * of the conversation written into one shell's tree alone shows as a feature that exists in one
 * interface and not the other. Both have happened, more than once, and neither failed anything.
 *
 * These read the source rather than render it, because the seam is a shape rather than a
 * behaviour -- and because a renderer is not available here. A source check is cruder than a
 * render, and it is the difference between catching this class of mistake and not.
 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const contract = read('renderer/src/chatSurface.tsx');
const host = read('renderer/src/App.tsx');

/** The body of `export interface ChatSurface { ... }`, braces balanced. */
function surfaceBody(source: string): string {
  const start = source.indexOf('export interface ChatSurface {');
  assert.notEqual(start, -1, 'the contract should still be called ChatSurface');
  let depth = 0;
  for (let at = source.indexOf('{', start); at < source.length; at += 1) {
    if (source[at] === '{') depth += 1;
    if (source[at] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(source.indexOf('{', start) + 1, at);
    }
  }
  throw new Error('ChatSurface is not closed');
}

/** Field names declared at the top level of the interface, optional or not. */
function declared(body: string): string[] {
  const names: string[] = [];
  let depth = 0;
  for (const line of body.split('\n')) {
    const text = line.trim();
    if (depth === 0) {
      const match = /^([a-zA-Z][\w]*)\??[:(]/.exec(text);
      if (match) names.push(match[1]);
    }
    depth += (line.match(/[{(]/g) ?? []).length - (line.match(/[})]/g) ?? []).length;
  }
  return names;
}

/** The object literal the host builds, from `const chatSurface` to its closing brace. */
function hostLiteral(source: string): string {
  const start = source.indexOf('const chatSurface');
  assert.notEqual(start, -1, 'the host should still build one of these');
  let depth = 0;
  for (let at = source.indexOf('{', start); at < source.length; at += 1) {
    if (source[at] === '{') depth += 1;
    if (source[at] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, at + 1);
    }
  }
  throw new Error('the chatSurface literal is not closed');
}

test('the host fills every field the contract declares', () => {
  const fields = declared(surfaceBody(contract));
  assert.ok(fields.length > 10, `expected a contract of some size, read ${fields.length} fields`);

  const literal = hostLiteral(host);
  const missing = fields.filter((name) => !new RegExp(`(^|[\\s{,])${name}\\s*:`, 'm').test(literal));
  assert.deepEqual(missing, [], 'declared and never filled is a blank card with nothing to explain it');
});

test('the host invents nothing the contract has not declared', () => {
  const fields = new Set(declared(surfaceBody(contract)));
  const literal = hostLiteral(host);
  /* Keys at the top level of the literal; nested objects are the fields' own business. */
  const given: string[] = [];
  let depth = 0;
  for (const line of literal.split('\n')) {
    const text = line.trim();
    if (depth === 1) {
      const match = /^([a-zA-Z][\w]*)\s*:/.exec(text);
      if (match) given.push(match[1]);
    }
    depth += (line.match(/[{([]/g) ?? []).length - (line.match(/[})\]]/g) ?? []).length;
  }
  assert.ok(given.length > 5, `expected the host to fill a few fields, read ${given.length}`);
  const stray = given.filter((name) => !fields.has(name));
  assert.deepEqual(stray, [], 'a field the surface cannot see is work nobody receives');
});

/**
 * Written once, rendered by both.
 *
 * Each of these belongs to the conversation rather than to a shell, and each of them was at
 * some point written into the legacy tree alone -- where it kept working, in one interface, for
 * as long as nobody opened the other. Two mentions means two copies, and two copies drift.
 */
const shared = [
  'EmptyState',
  'ConversationOverlay',
  'ChatCoordinationPanel',
  'ChatDiagnostics',
  'InferenceDebugOverlay',
  'PendingSteer',
  'VoicePanel',
  'Avatar',
  'ChatComposer',
];

test('nothing that belongs to the conversation is written twice', () => {
  const twice = shared.filter((name) => (host.match(new RegExp(`<${name}[\\s/>]`, 'g')) ?? []).length > 1);
  assert.deepEqual(twice, [], 'rendered in two places is maintained in two places, and only one gets fixed');
});

test('each of those is actually still there', () => {
  const absent = shared.filter((name) => !new RegExp(`<${name}[\\s/>]`).test(host));
  assert.deepEqual(absent, [], 'a name in this list that the host no longer renders makes the check above vacuous');
});

test('both shells render the host dialogs, and neither renders its own', () => {
  const overlays = (host.match(/\{hostOverlays\}/g) ?? []).length;
  assert.equal(overlays, 2, 'first-run setup, the delete confirmation and recovery belong to both');

  const toasts = (host.match(/<ToastHost\s*\/>/g) ?? []).length;
  assert.equal(toasts, 2, 'a notice nobody can see is the failure these exist to prevent');
});

test('the conversation area is handed over, not rebuilt', () => {
  assert.ok(
    (host.match(/\{chatSurface\.transcript\}/g) ?? []).length === 1,
    'the legacy shell should render the same node it hands Lambda, exactly once',
  );
});

test('every screen the host offers can be left and can open another', () => {
  /* `render: ({ leave }) =>` or `({ leave, open })`: a page with neither is a card with no way out. */
  const pages = host.match(/render:\s*\(\{([^}]*)\}\)/g) ?? [];
  assert.ok(pages.length >= 16, `expected the sixteen screens, found ${pages.length}`);
  const stuck = pages.filter((page) => !page.includes('leave'));
  assert.deepEqual(stuck, [], 'a screen that cannot be left is a card that has to be deleted to escape');
});

test('the surface is given the pages, and Lambda is the only thing that reads them', () => {
  assert.match(hostLiteral(host), /pages:\s*hostPages/);
  assert.match(read('lambda/ui/LambdaShell.tsx'), /adoptHostPages/);
});

/**
 * A card's handle is part of the card.
 *
 * This is a source check for the same reason the others are, and it exists because the gap it
 * guards was invisible and cost two commands. `touch` -- which tells the surface which card you
 * mean -- sits on the card's *contents*. The strip of controls along the top is not its
 * contents, so for as long as the strip was an overlay nobody could reach it anyway and it did
 * not matter. The moment the strip became space you are meant to grab, grabbing a card by it
 * stopped telling anything which card you had grabbed, and every command about "this card"
 * silently went missing from the palette.
 */
test('taking hold of a card by its handle says which card you mean', () => {
  const cells = read('lambda/ui/Cells.tsx');
  const strip = cells.slice(cells.indexOf('lam-chrome relative'));
  assert.ok(strip, 'the chrome strip should still be in Cells.tsx');

  /* The handler on the strip itself, not inherited from a parent that may stop seeing it. */
  const opening = strip.slice(0, strip.indexOf('>'));
  const before = cells.slice(0, cells.indexOf('lam-chrome relative'));
  const declaration = before.lastIndexOf('<div');
  const element = cells.slice(declaration, cells.indexOf('>', cells.indexOf('lam-chrome relative')));
  assert.match(element + opening, /onPointerDownCapture=\{\(\) => onCard\(molecule\.id\)\}/,
    'the strip has to report the touch itself; its contents cannot do it for it');
});

test('the strip reserves its space rather than covering what the card holds', () => {
  const cells = read('lambda/ui/Cells.tsx');
  /* The grip in the bottom corner is absolute on purpose -- it is a corner, not a strip. */
  const overlaid = (cells.match(/lam-chrome absolute[^"]*/g) ?? []).filter((found) => /top-0/.test(found));
  assert.deepEqual(overlaid, [],
    'an overlaid strip is a drag handle sitting on top of whatever the card is showing');
  assert.match(cells, /style=\{\{ height: CARD_CHROME \}\}/, 'and the same height on every card');
  assert.match(read('lambda/ui/frame.tsx'), /export const CARD_CHROME = \d+;/);
});

/**
 * Nothing in the theme points at a class that is not there.
 *
 * A CSS rule that matches nothing fails silently and for ever: the page looks exactly as it did
 * before the rule was written, which is also exactly how it looks if the rule is working and the
 * state never happens. Three of these were written and one of them was dead on arrival.
 */
test('every lam- class the stylesheet styles is a class something renders', () => {
  const css = read('lambda/ui/theme.css');
  /* The whole tree, not a list: the first version of this test used a list and the list was
     the thing that was wrong, which is the same mistake the test is about. */
  const sources = execFileSync(
    'grep',
    ['-rho', '--include=*.tsx', '--include=*.ts', 'lam-[a-z-]*', 'lambda'],
    { encoding: 'utf8' },
  );
  const rendered = new Set(sources.split('\n'));

  const styled = new Set((css.match(/\.lam-[a-z-]+/g) ?? []).map((found) => found.slice(1)));
  const missing = [...styled].filter((name) => !rendered.has(name));
  assert.deepEqual(missing.sort(), [],
    'a rule for a class nobody renders is a rule that will never run and never complain');
});
