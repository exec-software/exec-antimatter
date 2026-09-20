#!/usr/bin/env node

/**
 * Move every pinned copy of the release version to the next alpha, in one reviewable change.
 *
 *   npm run release:version                 0.1.0-alpha.1 → 0.1.0-alpha.2
 *   npm run release:version -- 0.1.0-alpha.7
 *
 * The version is written down in several places on purpose — the installer must not trust the
 * archive it installs to say what it is — and verify-release-inputs.mjs fails a release whose
 * copies disagree. buildd refuses to publish a version twice, so every build that should reach
 * testers through the updater needs its own. This changes the mechanical pins; what the release
 * actually contains still has to be written into releases/RELEASE_NOTES.md by a person.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALPHA = /^0\.(\d+)\.(\d+)-alpha\.(\d+)$/;

const fail = (message) => {
  console.error(`release:version: ${message}`);
  process.exit(1);
};

const args = process.argv.slice(2);
const unknown = args.filter((arg) => arg.startsWith('--') && arg !== '--no-verify');
if (unknown.length) fail(`unknown option ${unknown[0]}; usage: npm run release:version [-- VERSION] [--no-verify]`);
const verify = !args.includes('--no-verify');
const requested = args.find((arg) => !arg.startsWith('--'));

const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const current = JSON.parse(read('package.json')).version;
const currentParts = ALPHA.exec(current);
if (!currentParts) fail(`package.json version ${current} is not an alpha version`);
const next = requested ?? `0.${currentParts[1]}.${currentParts[2]}-alpha.${Number(currentParts[3]) + 1}`;
const nextParts = ALPHA.exec(next);
if (!nextParts) fail(`${next} is not an alpha version like 0.1.0-alpha.2`);

const order = (parts) => [Number(parts[1]), Number(parts[2]), Number(parts[3])];
const [a, b] = [order(nextParts), order(currentParts)];
const newer = a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2];
if (!newer) fail(`${next} is not newer than the current ${current}`);

/** Each edit must change exactly what it says, or the whole bump is refused before anything is written. */
const edits = [];
const edit = (relative, transform, expected) => {
  const before = read(relative);
  const { text, count } = transform(before);
  if (count !== expected && !(expected === 'some' && count > 0)) {
    fail(`${relative}: expected ${expected} occurrence(s) of ${current} to update, found ${count}; nothing was changed`);
  }
  edits.push({ relative, text });
};

const replaceAll = (pattern, replacement) => (source) => {
  let count = 0;
  const text = source.replace(pattern, (...match) => {
    count += 1;
    return replacement(...match);
  });
  return { text, count };
};

/** The version as a whole word: 0.1.0-alpha.1 is not the start of 0.1.0-alpha.12. */
const mention = `(?<![\\d.])${escape(current)}(?!\\d)`;

edit('package.json', replaceAll(new RegExp(`^(  "version": )"${escape(current)}"`, 'm'), (_, key) => `${key}"${next}"`), 1);
// The lockfile repeats the root package's version at the top and under packages[""].
edit(
  'package-lock.json',
  replaceAll(new RegExp(`("name": "antimatter",\\n\\s+"version": )"${escape(current)}"`, 'g'), (_, key) => `${key}"${next}"`),
  2
);
edit('releases/linux-x86_64/install.sh', replaceAll(new RegExp(`^readonly VERSION='${escape(current)}'$`, 'm'), () => `readonly VERSION='${next}'`), 1);
edit('README.md', replaceAll(new RegExp(mention, 'g'), () => next), 'some');
edit('releases/README.md', replaceAll(new RegExp(mention, 'g'), () => next), 'some');
edit('releases/RELEASE_NOTES.md', replaceAll(new RegExp(`^# Antimatter ${escape(current)}$`, 'm'), () => `# Antimatter ${next}`), 1);
edit(
  'android/app/build.gradle.kts',
  (source) => {
    let count = 0;
    let text = source.replace(/^(\s*versionCode = )(\d+)$/m, (_, key, code) => {
      count += 1;
      return `${key}${Number(code) + 1}`;
    });
    text = text.replace(new RegExp(`^(\\s*versionName = )"${escape(current)}"$`, 'm'), (_, key) => {
      count += 1;
      return `${key}"${next}"`;
    });
    return { text, count };
  },
  2
);
edit('android/README.md', replaceAll(new RegExp(mention, 'g'), () => next), 'some');

for (const { relative, text } of edits) {
  if (!relative.endsWith('.json')) continue;
  try {
    JSON.parse(text);
  } catch (error) {
    fail(`${relative} would not be valid JSON afterwards (${error.message}); nothing was changed`);
  }
}
for (const { relative, text } of edits) {
  const file = path.join(ROOT, relative);
  const temporary = `${file}.release-version-${process.pid}`;
  fs.writeFileSync(temporary, text, { mode: fs.statSync(file).mode & 0o777 });
  fs.renameSync(temporary, file);
}

console.log(`Antimatter ${current} → ${next}`);
for (const { relative } of edits) console.log(`  updated ${relative}`);

if (verify) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'verify-release-inputs.mjs')], { cwd: ROOT, stdio: 'inherit' });

console.log(`
Next:
  1. Write what changed into releases/RELEASE_NOTES.md (its heading already says ${next}).
  2. Commit, then tag the commit: git tag v${next}
  3. npm run release:linux
  4. npm run release:lich, and run the buildd import it prints on exec-lich.`);
