#!/usr/bin/env node
/** Exercise the actual Electron preload and Image IPC handlers with an isolated document library. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const filename = fileURLToPath(import.meta.url);
if (!process.versions.electron) {
  const { build } = await import('esbuild');
  const { default: electron } = await import('electron');
  const root = path.resolve(path.dirname(filename), '..');
  const parent = process.env.ANTIMATTER_SMOKE_OUTPUT ?? os.tmpdir();
  await fs.mkdir(parent, { recursive: true });
  const output = await fs.mkdtemp(path.join(parent, 'image-ipc-'));
  await build({ entryPoints: [path.join(root, 'src/preload/index.ts')], outfile: path.join(output, 'preload.cjs'),
    bundle: true, platform: 'node', format: 'cjs', external: ['electron'] });
  await build({ entryPoints: [path.join(root, 'test/fixtures/image-editor-ipc.ts')], outfile: path.join(output, 'fixture.cjs'),
    bundle: true, platform: 'node', format: 'cjs', external: ['electron'] });
  await fs.writeFile(path.join(output, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; script-src \'self\'"></head><body>Image IPC smoke</body></html>');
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
  const isolated = session.fromPartition(`image-ipc-${process.pid}`);
  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  isolated.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith('file:') }));
  const options = { show: false, webPreferences: { session: isolated, preload: path.join(output, 'preload.cjs'),
    sandbox: true, contextIsolation: true, nodeIntegration: false } };
  const window = new BrowserWindow(options);
  const fixture = createRequire(import.meta.url)(path.join(output, 'fixture.cjs'));
  fixture.registerFixture(window, path.join(output, 'documents'));
  const run = (source) => window.webContents.executeJavaScript(source);
  const call = (method, ...args) => run(`window.electronAPI.imageEditor.${method}(${args.map((value) => JSON.stringify(value)).join(',')})`);
  const report = { passed: false, checks: [], output };
  let other = null;
  try {
    await window.loadFile(path.join(output, 'index.html'));
    assert.equal(await run('typeof window.electronAPI.imageEditor.create'), 'function');
    await run('window.imageEvents = []; window.stopImageEvents = window.electronAPI.imageEditor.onChanged(event => window.imageEvents.push(event)); void 0');
    let view = await call('create', { title: 'Real IPC image', width: 64, height: 64 });
    const id = view.document.id;
    view = await call('edit', id, view.document.revision, [{ op: 'set-document', title: 'Through preload' }]);
    assert.equal((await call('read', id)).document.title, 'Through preload');
    view = await call('undo', id, view.document.revision);
    assert.equal(view.document.title, 'Real IPC image');
    view = await call('redo', id, view.document.revision);
    assert.equal(view.document.title, 'Through preload');
    report.checks.push('create/read/edit/undo/redo through actual preload and IPC');
    const png = await run(`(() => { const canvas = document.createElement('canvas'); canvas.width=32; canvas.height=24;
      const context=canvas.getContext('2d'); context.fillStyle='#e87b49'; context.fillRect(0,0,32,24); return canvas.toDataURL('image/png'); })()`);
    view = await call('importRaster', id, view.document.revision, { name: 'Canvas pixels', dataUrl: png });
    const layer = view.document.layers.at(-1);
    assert.equal(layer.sourceWidth, 32);
    assert.equal(await call('readAsset', id, layer.assetId), png);
    report.checks.push('real raster import/native decode/owned asset read');
    const broken = Buffer.from(png.split(',')[1], 'base64');
    let offset = 8;
    while (offset + 12 < broken.length) {
      if (broken.toString('ascii', offset + 4, offset + 8) === 'IDAT') { broken[offset + 8] = 0; break; }
      offset += broken.readUInt32BE(offset) + 12;
    }
    await assert.rejects(() => call('importRaster', id, view.document.revision, { name: 'Corrupt pixels',
      dataUrl: `data:image/png;base64,${broken.toString('base64')}` }), /decoded safely/);
    assert.equal((await call('read', id)).document.revision, view.document.revision);
    const portable = await call('exportDocument', id);
    const tampered = JSON.parse(portable);
    const crypto = await import('node:crypto');
    const badId = `asset-${crypto.createHash('sha256').update(broken).digest('hex')}.png`;
    tampered.document.layers.at(-1).assetId = badId;
    tampered.assets = { [badId]: `data:image/png;base64,${broken.toString('base64')}` };
    await assert.rejects(() => call('importDocument', JSON.stringify(tampered)), /decoded safely/);
    assert.equal((await call('list')).length, 1);
    report.checks.push('corrupt pixels refused atomically for direct and portable imports');
    const archivePath = path.join(output, 'export.antimage');
    fixture.selectSavePath(archivePath);
    assert.equal(await call('exportProject', id), true);
    assert.equal(JSON.parse(await fs.readFile(archivePath, 'utf8')).document.id, id);
    fixture.selectOpenPath(archivePath);
    const imported = await call('importProject');
    assert.notEqual(imported.document.id, id);
    assert.equal(imported.document.layers.length, 2);
    const pngPath = path.join(output, 'export.png');
    fixture.selectSavePath(pngPath);
    assert.equal(await call('exportPng', 'Export', png), true);
    assert.deepEqual(await fs.readFile(pngPath), Buffer.from(png.split(',')[1], 'base64'));
    fixture.selectOpenPath(pngPath);
    view = await call('chooseRaster', id, view.document.revision);
    assert.equal(view.document.layers.length, 3);
    fixture.selectOpenPath(null);
    assert.equal(await call('chooseRaster', id, view.document.revision), null);
    report.checks.push('native import/export dialog paths, portable round-trip and PNG byte equality');
    assert.ok((await run('window.imageEvents.length')) >= 7);
    await run('window.stopImageEvents()');
    other = new BrowserWindow(options);
    await other.loadFile(path.join(output, 'index.html'));
    await assert.rejects(() => other.webContents.executeJavaScript('window.electronAPI.imageEditor.list()'), /cannot access/);
    report.checks.push('change events and untrusted window refusal');
    await new Promise((resolve) => { window.webContents.once('did-finish-load', resolve); window.reload(); });
    assert.equal((await call('read', id)).document.layers.length, 3);
    await call('remove', imported.document.id);
    assert.equal((await call('list')).length, 1);
    for (const format of ['jpeg']) {
      const encoded = await run(`(() => { const canvas=document.createElement('canvas'); canvas.width=32; canvas.height=24;
        canvas.getContext('2d').fillRect(0,0,32,24); return canvas.toDataURL('image/${format}'); })()`);
      assert.ok(encoded.startsWith(`data:image/${format};`));
      const extra = await call('create', { title: `Import ${format}`, width: 64, height: 64 });
      const decoded = await call('importRaster', extra.document.id, 0, { name: format, dataUrl: encoded });
      assert.equal(decoded.document.layers.at(-1).sourceWidth, 32);
      await call('remove', extra.document.id);
    }
    await assert.rejects(() => call('importRaster', id, view.document.revision, {
      name: 'Unsupported WebP', dataUrl: 'data:image/webp;base64,UklGRg==' }), /WebP import is not supported/);
    report.checks.push('JPEG native pixel decode and explicit unsupported WebP refusal');
    report.checks.push('preload reload restores saved document and delete removes only selected image');
    report.passed = true;
  } catch (error) {
    report.error = error instanceof Error ? error.stack : String(error);
    console.error(report.error);
    process.exitCode = 1;
  } finally {
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
    console.log(`Image IPC smoke ${report.passed ? 'passed' : 'failed'}: ${output}`);
    other?.destroy(); window.destroy(); app.exit(report.passed ? 0 : 1);
  }
  });
}
