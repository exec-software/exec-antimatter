#!/usr/bin/env node
import { mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

// node-gyp 12.4.0 pipes downloaded headers into the Writable returned by tar 7. Tar 8
// instead accepts a readable input. Preserve node-gyp's checksum stage, filtering, and
// errors by adapting just the archive sink. The path for local tarballs is already valid.
const require = createRequire(import.meta.url);
const electronBuilder = createRequire(require.resolve('electron-builder/package.json'));
const appBuilder = createRequire(electronBuilder.resolve('app-builder-lib/package.json'));
const electronRebuild = createRequire(appBuilder.resolve('@electron/rebuild'));
const nodeGypManifest = electronRebuild.resolve('node-gyp/package.json');
const nodeGyp = createRequire(nodeGypManifest);
const nodeGypVersion = nodeGyp('./package.json').version;
const tarVersion = nodeGyp('tar/package.json').version;

if (nodeGypVersion !== '12.4.0' || !tarVersion.startsWith('8.')) {
  throw new Error(`[patch:node-gyp-tar] Recheck the native header adapter for node-gyp ${nodeGypVersion} and tar ${tarVersion}.`);
}

const archiveSink = `              tar.extract({
                strip: 1,
                cwd: tarExtractDir,
                filter: isValid,
                onwarn
              })`;
const patchedSink = `              async (source) => {
                await tar.extract({
                  input: source,
                  strip: 1,
                  cwd: tarExtractDir,
                  filter: isValid,
                  onwarn
                })
              }`;

const file = join(dirname(nodeGypManifest), 'lib/install.js');
const source = readFileSync(file, 'utf8');
if (source.includes(patchedSink)) {
  console.log('[patch:node-gyp-tar] already adapted.');
} else {
  if (source.split(archiveSink).length !== 2) {
    throw new Error('[patch:node-gyp-tar] The expected native header download source has changed.');
  }
  const patched = source.replace(archiveSink, patchedSink);
  const temporary = mkdtempSync(join(dirname(file), '.antimatter-tar-'));
  try {
    const replacement = join(temporary, 'install.js');
    writeFileSync(replacement, patched, { mode: statSync(file).mode });
    renameSync(replacement, file);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
  console.log('[patch:node-gyp-tar] adapted native header downloads for tar 8.');
}
