#!/usr/bin/env node
/** Exercise the Electron preload and Audio IPC against an isolated private session library. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const filename = fileURLToPath(import.meta.url);
if (!process.versions.electron) {
  const { build } = await import('esbuild');
  const { default: electron } = await import('electron');
  const root = path.resolve(path.dirname(filename), '..');
  const parent = process.env.ANTIMATTER_SMOKE_OUTPUT ?? os.tmpdir();
  await fs.mkdir(parent, { recursive: true });
  const output = await fs.mkdtemp(path.join(parent, 'audio-ipc-'));
  await build({ entryPoints: [path.join(root, 'src/preload/index.ts')], outfile: path.join(output, 'preload.cjs'),
    bundle: true, platform: 'node', format: 'cjs', external: ['electron'] });
  await build({ entryPoints: [path.join(root, 'test/fixtures/audio-editor-ipc.ts')], outfile: path.join(output, 'fixture.cjs'),
    bundle: true, platform: 'node', format: 'cjs', external: ['electron'] });
  await fs.writeFile(path.join(output, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'"></head><body>Audio IPC smoke</body></html>');
  const home = path.join(output, 'home');
  await fs.mkdir(home);
  const child = spawn(electron, ['--no-sandbox', '--ozone-platform=headless', filename, '--fixture', output], {
    stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '', HOME: home, USERPROFILE: home,
      ANTIMATTER_TEST_HOME: home, XDG_CONFIG_HOME: path.join(home, '.config') },
  });
  const deadline = setTimeout(() => { child.kill('SIGKILL'); process.exitCode = 1; }, 60_000);
  child.on('error', (error) => { clearTimeout(deadline); console.error(error); process.exitCode = 1; });
  child.on('exit', (code) => { clearTimeout(deadline); process.exitCode = code ?? 1; });
} else {
  const { app, BrowserWindow, session } = await import('electron');
  const output = process.argv[process.argv.indexOf('--fixture') + 1];
  app.setPath('userData', path.join(output, 'user-data'));
  app.setPath('sessionData', path.join(output, 'session-data'));
  app.commandLine.appendSwitch('disable-gpu');
  app.whenReady().then(async () => {
  const isolated = session.fromPartition(`audio-ipc-${process.pid}`);
  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  isolated.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith('file:') }));
  const options = { show: false, webPreferences: { session: isolated, preload: path.join(output, 'preload.cjs'),
    sandbox: true, contextIsolation: true, nodeIntegration: false } };
  const window = new BrowserWindow(options);
  const fixture = createRequire(import.meta.url)(path.join(output, 'fixture.cjs'));
  fixture.registerFixture(window, path.join(output, 'documents'));
  const run = (source) => window.webContents.executeJavaScript(source);
  const call = (method, ...args) => run(`window.electronAPI.audioEditor.${method}(${args.map((value) => JSON.stringify(value)).join(',')})`);
  const report = { passed: false, checks: [], output };
  let other = null;
  try {
    await window.loadFile(path.join(output, 'index.html'));
    assert.equal(await run('typeof window.electronAPI.audioEditor.create'), 'function');
    assert.equal(await run('typeof window.electronAPI.audioGeneration.start'), 'function');
    await run('window.audioEvents = []; window.stopAudioEvents = window.electronAPI.audioEditor.onChanged(event => window.audioEvents.push(event)); void 0');
    let view = await call('create', { title: 'Real IPC audio', tempo: 110 });
    const id = view.document.id;
    view = await call('edit', id, view.document.revision, [{ op: 'set-document', title: 'Through preload', tempo: 90 }]);
    assert.equal((await call('read', id)).document.title, 'Through preload');
    view = await call('undo', id, view.document.revision); assert.equal(view.document.tempo, 110);
    view = await call('redo', id, view.document.revision); assert.equal(view.document.tempo, 90);
    report.checks.push('create/read/edit/undo/redo through actual sandboxed preload and IPC');
    const wav = Buffer.alloc(44 + 48000 * 2);
    wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(48000, 24);
    wav.writeUInt32LE(96000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
    wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
    for (let index = 0; index < 48000; index++) { wav.writeInt16LE(Math.round(Math.sin(index * 440 * Math.PI * 2 / 48000) * 12000), 44 + index * 2); }
    const dataUrl = `data:audio/wav;base64,${wav.toString('base64')}`;
    view = await call('importAudio', id, view.document.revision, { name: 'Tone', dataUrl, start: 1 });
    const clip = view.document.clips.at(-1);
    assert.equal(view.document.assets[0].sampleRate, 48000); assert.equal(clip.start, 1);
    assert.equal(await call('readAsset', id, clip.assetId), dataUrl);
    const metadata = await run(`(async () => { const context = new AudioContext(); try {
      const bytes = Uint8Array.from(atob(${JSON.stringify(wav.toString('base64'))}), character => character.charCodeAt(0));
      const buffer = await context.decodeAudioData(bytes.buffer);
      return { channels: buffer.numberOfChannels, duration: buffer.duration };
    } finally { await context.close(); } })()`);
    assert.equal(metadata.channels, 1); assert.equal(metadata.duration, 1);
    report.checks.push('owned WAV import/read through IPC and real browser audio decode');
    const beforeCorruption = view.document.revision;
    const broken = Buffer.from(wav); broken.writeUInt32LE(0xffffffff, 40);
    const badDataUrl = `data:audio/wav;base64,${broken.toString('base64')}`;
    await assert.rejects(() => call('importAudio', id, view.document.revision, { name: 'Corrupt audio', dataUrl: badDataUrl }), /truncated/);
    assert.equal((await call('read', id)).document.revision, beforeCorruption);
    const portable = await call('exportDocument', id);
    const tampered = JSON.parse(portable);
    const badId = `asset-${createHash('sha256').update(broken).digest('hex')}.wav`;
    tampered.document.clips[0].assetId = badId; tampered.document.assets[0].id = badId;
    tampered.assets = { [badId]: badDataUrl };
    await assert.rejects(() => call('importDocument', JSON.stringify(tampered)), /truncated/);
    assert.equal((await call('list')).length, 1);
    assert.equal((await fs.readdir(path.join(output, 'documents/assets', id))).length, 1);
    report.checks.push('corrupt audio refused atomically for direct and portable imports');
    const archivePath = path.join(output, 'export.antaudio'); fixture.selectSavePath(archivePath);
    assert.equal(await call('exportProject', id), true);
    assert.equal(JSON.parse(await fs.readFile(archivePath, 'utf8')).document.id, id);
    fixture.selectOpenPath(archivePath); const imported = await call('importProject');
    assert.notEqual(imported.document.id, id); assert.equal(imported.document.clips.length, 1);
    const wavPath = path.join(output, 'export.wav'); fixture.selectSavePath(wavPath);
    assert.equal(await call('exportWav', 'Export', dataUrl), true); assert.deepEqual(await fs.readFile(wavPath), wav);
    fixture.selectOpenPath(wavPath); view = await call('chooseAudio', id, view.document.revision, 'track-1', 3);
    assert.equal(view.document.clips.length, 2); assert.equal(view.document.clips[1].start, 3);
    await assert.rejects(() => call('chooseAudio', id, 0, 'track-1', 0), /changed in another/);
    fixture.selectOpenPath(null); assert.equal(await call('chooseAudio', id, view.document.revision), null);
    report.checks.push('native import/export dialogs, portable round-trip, stale-revision refusal, and WAV byte equality');
    const revokedPath = path.join(output, 'revoked.wav'); fixture.selectSavePath(revokedPath); fixture.revokeAtDialog(true);
    await assert.rejects(() => call('exportWav', 'Revoked', dataUrl), /cannot access/);
    await assert.rejects(() => fs.stat(revokedPath), { code: 'ENOENT' });
    fixture.setAuthorized(true); fixture.selectOpenPath(wavPath);
    await assert.rejects(() => call('chooseAudio', id, view.document.revision), /cannot access/);
    fixture.revokeAtDialog(false); fixture.setAuthorized(true);
    assert.equal((await call('read', id)).document.revision, view.document.revision);
    report.checks.push('authority rechecked after asynchronous native dialogs, before reading or writing');
    await call('activity', { playing: true, exporting: false });
    await assert.rejects(() => call('activity', { playing: 'yes', exporting: false }), /Invalid audio/);
    assert.deepEqual(fixture.recordedActivity(), [{ playing: true, exporting: false }]);
    assert.ok((await run('window.audioEvents.length')) >= 7); await run('window.stopAudioEvents()');
    other = new BrowserWindow(options); await other.loadFile(path.join(output, 'index.html'));
    await assert.rejects(() => other.webContents.executeJavaScript('window.electronAPI.audioEditor.list()'), /cannot access/);
    report.checks.push('activity validation, change events, and untrusted window refusal');
    await new Promise((resolve) => { window.webContents.once('did-finish-load', resolve); window.reload(); });
    assert.equal((await call('read', id)).document.clips.length, 2);
    await call('remove', imported.document.id); assert.equal((await call('list')).length, 1);
    assert.equal(await call('readAsset', id, clip.assetId), dataUrl);
    report.checks.push('preload reload restores the session; deletion keeps other sessions and assets intact');
    report.passed = true;
  } catch (error) {
    report.error = error instanceof Error ? error.stack : String(error); console.error(report.error); process.exitCode = 1;
  } finally {
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
    console.log(`Audio IPC smoke ${report.passed ? 'passed' : 'failed'}: ${output}`);
    other?.destroy(); window.destroy(); app.exit(report.passed ? 0 : 1);
  }
  });
}
