#!/usr/bin/env node
/** Exercise Movie setup, generation and editing against a delayed, network-free fixture host. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const filename = fileURLToPath(import.meta.url);
if (!process.versions.electron) {
  const { build } = await import('esbuild');
  const { default: electron } = await import('electron');
  const { default: postcss } = await import('postcss');
  const { default: tailwindcss } = await import('tailwindcss');
  const { default: config } = await import('../tailwind.config.js');
  const root = path.resolve(path.dirname(filename), '..');
  const parent = process.env.ANTIMATTER_SMOKE_OUTPUT ?? os.tmpdir();
  await fs.mkdir(parent, { recursive: true });
  const output = await fs.mkdtemp(path.join(parent, 'movie-renderer-'));
  await build({ entryPoints: [path.join(root, 'test/fixtures/movie-renderer.tsx')], outfile: path.join(output, 'fixture.js'), bundle: true, platform: 'browser', format: 'esm' });
  const css = await postcss([tailwindcss(config)]).process(await fs.readFile(path.join(root, 'renderer/src/index.css'), 'utf8'), { from: path.join(root, 'renderer/src/index.css') });
  await fs.writeFile(path.join(output, 'fixture.css'), css.css);
  await fs.cp(path.join(root, 'renderer/src/assets/fonts'), path.join(output, 'assets/fonts'), { recursive: true });
  await fs.writeFile(path.join(output, 'index.html'), '<!doctype html><html><head><meta charset="UTF-8"><link rel="stylesheet" href="./fixture.css"></head><body style="margin:0"><div id="root"></div><script type="module" src="./fixture.js"></script></body></html>');
  console.log(`Movie renderer smoke output: ${output}`);
  const platform = process.env.ANTIMATTER_SMOKE_PLATFORM ?? 'headless';
  const child = spawn(electron, ['--no-sandbox', `--ozone-platform=${platform}`, '--ozone-override-screen-size=1440,1080', filename, '--fixture', output], {
    stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '' },
  });
  const deadline = setTimeout(() => { child.kill(); process.exitCode = 1; }, 60_000);
  child.on('error', (error) => { clearTimeout(deadline); console.error(error); process.exitCode = 1; });
  child.on('exit', (code) => { clearTimeout(deadline); process.exitCode = code ?? 1; });
} else {
  const { app, BrowserWindow, protocol, session } = await import('electron');
  const output = process.argv[process.argv.indexOf('--fixture') + 1];
  app.setPath('userData', path.join(output, 'user-data'));
  app.setPath('sessionData', path.join(output, 'session-data'));
  app.commandLine.appendSwitch('disable-gpu');
  protocol.registerSchemesAsPrivileged([{ scheme: 'antimatter-media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } }]);
  app.whenReady().then(async () => {
    const isolated = session.fromPartition(`movie-renderer-${process.pid}`);
    isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    isolated.setPermissionCheckHandler(() => false);
    const network = [];
    isolated.webRequest.onBeforeRequest((details, callback) => {
      const cancel = !['file:', 'data:', 'antimatter-media:'].some((prefix) => details.url.startsWith(prefix));
      if (cancel) network.push(details.url);
      callback({ cancel });
    });
    // No backend or real media is involved. The smoke verifies routing and controls; codec
    // decoding belongs to the packaged media/adapter qualification, not this renderer fixture.
    isolated.protocol.handle('antimatter-media', () => new Response(new Uint8Array(), { headers: { 'content-type': 'video/mp4' } }));
    const window = new BrowserWindow({ show: false, width: 1440, height: 1080, webPreferences: { session: isolated, nodeIntegration: false, contextIsolation: true, sandbox: true, offscreen: true } });
    const failures = [];
    window.webContents.on('console-message', (event) => { if (event.level === 'error') failures.push(event.message); });
    window.webContents.on('render-process-gone', (_event, details) => failures.push(`Renderer gone: ${details.reason}`));
    const run = (code) => window.webContents.executeJavaScript(code);
    const tick = (ms = 40) => run(`new Promise(resolve => setTimeout(resolve, ${ms}))`);
    const call = async (method, ...args) => { const result = await run(`movieSmoke.${method}(${args.map((arg) => JSON.stringify(arg)).join(',')})`); await tick(); return result; };
    const snapshot = () => run('movieSmoke.snapshot()');
    const click = (label) => call('click', label);
    const change = (label, value) => call('change', label, value);
    const screenshot = async (name) => fs.writeFile(path.join(output, name), (await window.webContents.capturePage()).toPNG());
    const reachable = async (...labels) => {
      for (const label of labels) {
        const result = await call('reachable', label);
        assert.equal(result.visible, true, `Control must be reachable: ${JSON.stringify(result)}`);
      }
    };
    const resize = async (width, height) => { window.setContentSize(width, height); await tick(100); };
    try {
      await window.loadFile(path.join(output, 'index.html')); await tick(100);
      await call('initialEvent'); await call('releaseInitial');
      assert.match((await snapshot()).text, /74%/, 'late initial snapshot must not overwrite a newer queue event');
      await call('resetQueue');
      assert.equal(Object.keys((await snapshot()).productions).length, 0);
      assert.match((await snapshot()).text, /quick generate/i);

      await click('Panels, generators and licences');
      const names = (await snapshot()).generatorNames;
      const comfy = names['wan-2-2-comfy'], wan = names['wan-2-2-beholdd'];
      assert.ok(wan, 'Wan is served through Beholdd');
      assert.equal(names['wan-2-2-local'], undefined, 'Antimatter does not own the inference worker');
      assert.equal(names['wan-2-2-unit'], undefined, 'the POC service is absent from the catalogue');
      await call('toggle', `Enable ${comfy}`);
      await change(`${comfy} endpoint`, 'http://127.0.0.1:8188');
      await change(`${comfy} workflow`, '/fixture/wan-api.json');
      assert.equal((await snapshot()).bindingWrites.length, 0, 'typing settings must not write individual keystrokes');
      await click('Panels, generators and licences');
      await click('Panels, generators and licences');
      assert.equal((await snapshot()).forms[`${comfy} workflow`].value, '/fixture/wan-api.json', 'unsaved generator draft survives closing settings');
      await call('failNextBindingSave');
      await click(`Save ${comfy}`); await tick(100);
      assert.match((await snapshot()).text, /Synthetic generator save failure/);
      assert.equal((await snapshot()).bindings['wan-2-2-comfy'], undefined);
      assert.equal((await snapshot()).forms[`${comfy} workflow`].value, '/fixture/wan-api.json');
      await click(`Save ${comfy}`); await tick(100);
      let current = await snapshot();
      assert.equal(current.bindings['wan-2-2-comfy'].workflow, '/fixture/wan-api.json');
      assert.equal(current.bindings['wan-2-2-comfy'].endpoint, 'http://127.0.0.1:8188');
      assert.equal(current.bindings['wan-2-2-comfy'].enabled, true);
      await call('toggle', `Enable ${wan}`);
      current = await snapshot();
      for (const field of ['endpoint', 'service', 'credential name', 'model', 'model folder', 'runtime directory']) {
        assert.equal(current.forms[`${wan} ${field}`], undefined, `Wan must not request ${field}`);
      }
      assert.equal(current.forms[`${wan} connection`].value, '', 'a connection is never silently selected');
      assert.deepEqual(current.forms[`${wan} connection`].options.map((option) => option.value), ['', 'beholdd-local', 'beholdd-studio'], 'only saved Beholdd connections are offered');
      await click(`Save ${wan}`); await tick(100);
      assert.match((await snapshot()).text, /connection/i, 'missing connection remains actionable');
      await change(`${wan} connection`, 'beholdd-local');
      await click(`${wan} advanced settings`);
      current = await snapshot();
      assert.equal(current.forms[`${wan} steps`].value, '50', 'native Wan uses its model sampler defaults');
      assert.equal(current.forms[`${wan} guidance`].value, '5');
      await change(`${wan} steps`, '6');
      await change(`${wan} guidance`, '1.5');
      await click('Panels, generators and licences');
      await click('Panels, generators and licences');
      assert.equal((await snapshot()).forms[`${wan} connection`].value, 'beholdd-local', 'connection draft survives closing setup');
      await click(`${wan} advanced settings`);
      await click(`Save ${wan}`); await tick(100);
      current = await snapshot();
      assert.equal(current.bindings['wan-2-2-beholdd'].sourceId, 'beholdd-local');
      assert.equal(current.bindings['wan-2-2-beholdd'].steps, 6);
      assert.equal(current.bindings['wan-2-2-beholdd'].guidance, 1.5);
      assert.equal(current.bindings['wan-2-2-beholdd'].endpoint, '');
      assert.equal(current.bindings['wan-2-2-beholdd'].unit, '');
      await call('renameSource', 'beholdd-local', 'Renamed Beholdd', 'http://127.0.0.1:9500/v1'); await tick(100);
      current = await snapshot();
      assert.match(current.text, /Renamed Beholdd/);
      assert.match(current.text, /127\.0\.0\.1:9500/);
      await call('delayNextSourceRead');
      await call('renameSource', 'beholdd-local', 'Updated Beholdd', 'http://127.0.0.1:9501/v1');
      await change(`${wan} steps`, '7');
      await click(`Save ${wan}`); await tick(100);
      await call('releaseSourceRead'); await tick(100);
      current = await snapshot();
      assert.equal(current.forms[`${wan} steps`].value, '7', 'late connection read must not replace a newer saved generator binding');
      assert.match(current.text, /Updated Beholdd/, 'source facts still refresh when a generator save overtakes the read');
      await call('removeSource', 'beholdd-local'); await tick(100);
      current = await snapshot();
      assert.equal(current.forms[`${wan} connection`].value, 'beholdd-local');
      assert.match(current.text, /selected Beholdd connection is unavailable/i);
      assert.equal(current.bindings['wan-2-2-beholdd'].sourceId, 'beholdd-local', 'deleting a source must not redirect work to another server');
      await call('restoreSources'); await tick(100);
      assert.equal((await snapshot()).forms[`${wan} connection`].value, 'beholdd-local');
      await click('Manage connections');
      assert.equal((await snapshot()).navigated, 'settings');
      await screenshot('generator-configuration.png');
      await resize(1024, 768);
      await reachable(`${comfy} workflow`, `Save ${comfy}`, `${wan} connection`, `${wan} steps`, 'Manage connections', `Save ${wan}`);
      await screenshot('generator-configuration-narrow.png');
      await click('Panels, generators and licences');

      await change('Generator', 'wan-2-2-beholdd');
      current = await snapshot();
      assert.equal(current.forms['Video resolution'].value, '1280x704');
      assert.deepEqual(current.forms['Video resolution'].options.map((option) => option.value), ['1280x704', '704x1280']);
      await change('Video resolution', '704x1280');
      await change('Video prompt', 'A lighthouse at dusk');
      await click('Panels, generators and licences');
      await click('Panels, generators and licences');
      assert.equal((await snapshot()).forms['Video prompt'].value, 'A lighthouse at dusk', 'quick prompt survives generator setup');
      assert.equal((await snapshot()).forms['Video resolution'].value, '704x1280', 'portrait selection survives generator setup');
      await reachable('Video prompt', 'Seconds', 'Video resolution', 'Generate');
      await click('Generate'); await tick(120);
      current = await snapshot();
      assert.equal(current.orders.length, 1);
      assert.equal(current.orders[0].generatorId, 'wan-2-2-beholdd');
      assert.deepEqual([current.orders[0].width, current.orders[0].height], [704, 1280], 'quick generation submits the supported portrait preset');
      assert.equal(current.orders[0].productionId, undefined, 'quick generation must not demand a production');
      assert.match(current.text, /67%/, 'late action response must not replace newer progress');
      await call('finish'); current = await snapshot();
      assert.equal(current.queue.oneOffs.length, 1);
      assert.ok(current.videoSources.some((src) => src.includes('/one-offs/')));
      await screenshot('one-off-render-narrow.png');
      await resize(1440, 1080);
      await screenshot('one-off-render.png');

      await click('New production'); await tick(140);
      await click('Make a shot'); await tick(140);
      current = await snapshot();
      const productionId = Object.keys(current.productions)[0];
      assert.equal(current.adoptions.length, 1);
      assert.equal(current.productions[productionId].shots.length, 1);
      assert.equal(current.productions[productionId].shots[0].takes.length, 1);
      assert.match(current.productions[productionId].shots[0].takes[0].path, /^copied-/);
      assert.equal(current.queue.oneOffs.length, 1, 'promoting a one-off preserves its original');
      await click('Shots'); await tick(100);
      await click('Premise'); await tick(100);
      await change('Which generator to render with', 'wan-2-2-beholdd');
      current = await snapshot();
      assert.equal(current.forms['Shot render resolution'].value, '1280x704');
      await change('Shot render resolution', '704x1280');
      await change('Shot render resolution', '1280x704');
      // Both fields are still inside their debounce windows when Render is pressed.
      await change('movie-look', 'Muted gold, overcast');
      await change('shot-prompt', 'A lighthouse from the sea, slow pan');
      await click('Render another take'); await tick(220);
      current = await snapshot();
      assert.equal(current.orders.length, 2);
      assert.match(current.orders[1].prompt, /Muted gold, overcast/);
      assert.match(current.orders[1].prompt, /A lighthouse from the sea, slow pan/);
      assert.equal(current.orders[1].productionId, productionId);
      assert.deepEqual([current.orders[1].width, current.orders[1].height], [1280, 704], 'shot generation submits its own landscape choice');
      assert.equal(current.orders[1].shotId, current.productions[productionId].shots[0].id);
      await screenshot('shot-render.png');
      await resize(1024, 768);
      await reachable('movie-look', 'shot-prompt', 'Shot render resolution', 'Render another take', 'Stop this render');
      await change('movie-title', 'A lighthouse at dusk: an extraordinarily long production title that must leave the workbench settings and navigation reachable');
      await tick(550);
      current = await snapshot();
      assert.ok(current.viewport.documentWidth <= current.viewport.width, 'a long production title must not overflow the narrow desktop');
      await reachable('Production', 'Panels, generators and licences', 'Done');
      await screenshot('shot-render-narrow.png');
      await resize(1440, 1080);
      await click('Stop this render'); await tick(80);
      current = await snapshot();
      assert.equal(current.queue.jobs[0].state, 'cancelled');
      await click('Clear 2');
      assert.equal((await snapshot()).queue.jobs.length, 0);

      await call('failNextProductionSave');
      await change('shot-prompt', 'Recovered prompt after failed save');
      await click('Render another take'); await tick(160);
      current = await snapshot();
      assert.equal(current.orders.length, 2, 'a failed prompt save must prevent generation');
      assert.equal(current.forms['shot-prompt'].value, 'Recovered prompt after failed save');
      assert.match(current.text, /drafts are preserved/i);
      assert.notEqual(current.productions[productionId].shots[0].prompt, 'Recovered prompt after failed save');
      await click('Render another take'); await tick(220);
      current = await snapshot();
      assert.equal(current.orders.length, 3);
      assert.match(current.orders[2].prompt, /Recovered prompt after failed save/);
      await click('Stop this render'); await click('Clear 1');

      await change('shot-prompt', 'Keep this when the workbench closes');
      await call('mount', false); await tick(140);
      current = await snapshot();
      assert.equal(current.productions[productionId].shots[0].prompt, 'Keep this when the workbench closes');
      await call('mount', true); await tick(120);
      await change('Production', ''); await tick(120);
      current = await snapshot();
      assert.equal(current.forms.Production.value, '', 'closing a production must not immediately reopen it');
      assert.match(current.text, /quick generate/i, 'standalone generation remains available with existing productions');
      assert.equal(Object.keys(current.productions).length, 1, 'closing a production must not create another');
      await call('seedOlderOneOffs', 25);
      assert.equal((await snapshot()).visibleOneOffs.length, 12, 'initial library page stays bounded');
      await resize(1024, 768);
      await reachable('Show more clips (14 remaining)');
      await click('Show more clips (14 remaining)');
      assert.equal((await snapshot()).visibleOneOffs.length, 24);
      await reachable('Show more clips (2 remaining)');
      await click('Show more clips (2 remaining)');
      current = await snapshot();
      assert.equal(current.visibleOneOffs.length, 26, 'every retained one-off is available across multiple pages');
      assert.ok(current.visibleOneOffs.includes('older-25'));
      assert.doesNotMatch(current.text, /Show more clips/);
      await reachable('Generated clip Older clip 25');
      await screenshot('older-clips-narrow.png');
      for (const region of ['left', 'bottom']) {
        await click('Panels, generators and licences');
        await reachable('Where Quick generate sits');
        await change('Where Quick generate sits', region);
        await click('Panels, generators and licences');
        await reachable('Show more clips (14 remaining)');
        await click('Show more clips (14 remaining)');
        await reachable('Show more clips (2 remaining)');
        await click('Show more clips (2 remaining)');
        await reachable('Generated clip Older clip 25');
        current = await snapshot();
        assert.ok(current.viewport.documentHeight <= current.viewport.height, `${region} clip library must scroll within its region`);
        await screenshot(`older-clips-${region}-narrow.png`);
      }
      await click('Movie'); await call('chooseUniverse', 'Code');
      assert.equal((await snapshot()).navigated, 'environment');
      assert.deepEqual(network, []);
      assert.deepEqual(failures, []);
      await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ passed: true, liveInference: false, liveUserProfile: false,
        checks: ['stale queue snapshots', 'explicit generator configuration', 'config draft close/reopen and failed-save retry', 'ComfyUI workflow', 'saved Beholdd connection without POC endpoint/service', 'connection refresh and preserved binding draft', 'native Wan 50/5 sampler defaults', 'supported landscape and portrait presets', 'standalone generation', 'one-off playback route', 'one-off promotion', 'latest shot/look prompt', 'failed prompt save blocks render and preserves retry', 'cancel and clear', 'pending text on close', 'explicit no production selection', 'all 26 retained clips accessible', '1024x768 configuration, generation, render and library controls reachable', 'left and bottom library scrolling', 'Code redirect'] }, null, 2));
      console.log('Movie renderer smoke passed: configuration, one-off generation, queue races, adoption, fresh prompts, cancellation, drafts and Code navigation.');
      window.destroy(); app.exit(0);
    } catch (error) {
      console.error(error, failures);
      await screenshot('failure.png');
      await fs.writeFile(path.join(output, 'failure.json'), JSON.stringify(await snapshot().catch(() => null), null, 2));
      window.destroy(); app.exit(1);
    }
  }).catch((error) => { console.error(error); app.exit(1); });
}
