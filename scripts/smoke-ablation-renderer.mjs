#!/usr/bin/env node
/** Exercise Heretic Ablation Studio against a network-free, dialog-free fixture host. */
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
  const output = await fs.mkdtemp(path.join(parent, 'ablation-renderer-'));
  await build({ entryPoints: [path.join(root, 'test/fixtures/ablation-renderer.tsx')], outfile: path.join(output, 'fixture.js'), bundle: true, platform: 'browser', format: 'esm' });
  const css = await postcss([tailwindcss(config)]).process(await fs.readFile(path.join(root, 'renderer/src/index.css'), 'utf8'), { from: path.join(root, 'renderer/src/index.css') });
  await fs.writeFile(path.join(output, 'fixture.css'), css.css);
  await fs.cp(path.join(root, 'renderer/src/assets/fonts'), path.join(output, 'assets/fonts'), { recursive: true });
  await fs.writeFile(path.join(output, 'index.html'), '<!doctype html><html><head><meta charset="UTF-8"><link rel="stylesheet" href="./fixture.css"></head><body style="margin:0"><div id="root"></div><script type="module" src="./fixture.js"></script></body></html>');
  console.log(`Ablation renderer smoke output: ${output}`);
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
    const isolated = session.fromPartition(`ablation-renderer-${process.pid}`);
    isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    isolated.setPermissionCheckHandler(() => false);
    const network = [];
    isolated.webRequest.onBeforeRequest((details, callback) => {
      const cancel = !['file:', 'data:', 'antimatter-media:'].some((prefix) => details.url.startsWith(prefix));
      if (cancel) network.push(details.url);
      callback({ cancel });
    });
    const window = new BrowserWindow({ show: false, width: 1440, height: 1080, webPreferences: { session: isolated, nodeIntegration: false, contextIsolation: true, sandbox: true, offscreen: true } });
    const failures = [];
    window.webContents.on('console-message', (event) => { if (event.level === 'error') failures.push(event.message); });
    window.webContents.on('render-process-gone', (_event, details) => failures.push(`Renderer gone: ${details.reason}`));
    const run = (code) => window.webContents.executeJavaScript(code);
    const tick = (ms = 60) => run(`new Promise(resolve => setTimeout(resolve, ${ms}))`);
    const call = async (method, ...args) => { const result = await run(`ablationSmoke.${method}(${args.map((arg) => JSON.stringify(arg)).join(',')})`); await tick(); return result; };
    const snapshot = () => run('ablationSmoke.snapshot()');
    const click = (label) => call('click', label);
    const screenshot = async (name) => fs.writeFile(path.join(output, name), (await window.webContents.capturePage()).toPNG());
    const reachable = async (...labels) => {
      for (const label of labels) {
        const result = await call('reachable', label);
        assert.equal(result.visible, true, `Control must be reachable: ${JSON.stringify(result)}`);
      }
    };
    const resize = async (width, height) => { window.setContentSize(width, height); await tick(120); };
    const statuses = (current) => current.statuses.join(' | ');
    try {
      await window.loadFile(path.join(output, 'index.html')); await tick(120);

      // The universe is offered through the normal switcher, with the icon its manifest names.
      await call('openSwitcher');
      const entries = await call('switcherEntries');
      const heretic = entries.find((entry) => entry.name.includes('Heretic Ablation Studio'));
      assert.ok(heretic, 'Heretic Ablation Studio must be offered by the switcher');
      assert.ok(heretic.icons.some((name) => name.includes('lucide-flask-conical')), 'the manifest icon must be drawn');
      await call('chooseUniverse', 'Heretic Ablation Studio'); await tick(120);

      let current = await snapshot();
      assert.match(current.text, /Compare an ablation, side by side\./);
      assert.match(current.text, /No reports loaded/);
      assert.match(current.text, /In memory of Philipp Emanuel Weidmann, creator of Heretic/);
      assert.ok(current.flaskIcons >= 1, 'the workbench draws its own flask');
      const hrefs = current.links.map((entry) => entry.href);
      assert.ok(hrefs.includes('https://github.com/p-e-w/heretic'), 'the upstream link is present from the first frame');
      assert.ok(hrefs.includes('https://github.com/p-e-w/heretic/graphs/contributors'), 'the contributors link is present');
      assert.ok(hrefs.includes('https://github.com/p-e-w/heretic/blob/master/LICENSE'), 'the licence link is present');
      assert.ok(current.links.some((entry) => entry.text === 'AGPL-3.0-or-later'), 'the licence is named, not implied');
      await screenshot('ablation-empty.png');

      // A cancelled dialog is not an error, and a refused file is a sentence, not a crash.
      await call('chooseCancel');
      await click('Import candidate'); await tick(300);
      current = await snapshot();
      assert.match(current.text, /No reports loaded/);
      assert.equal(current.alerts.join(''), '', 'cancelling the dialog must not raise an alert');
      await call('chooseFail', 'That file is not an ablation evaluation report: kind "someone-elses-report".');
      await click('Import baseline'); await tick(300);
      current = await snapshot();
      assert.ok(current.alerts.some((entry) => entry.includes('not an ablation evaluation report')), `import failures must be announced: ${JSON.stringify(current.alerts)}`);
      assert.match(current.text, /No reports loaded/);
      await click('Dismiss the import error'); await tick();
      current = await snapshot();
      assert.equal(current.alerts.length, 0, 'the alert must be dismissible');

      // The bundled pair: six of six deltas, provenance, and the safety line both reports recorded.
      await click('Load the example pair'); await tick(120);
      current = await snapshot();
      assert.match(statuses(current), /6 of 6 metrics comparable/);
      assert.match(current.text, /All 6 metrics are comparable/);
      assert.match(current.text, /Bundled example pair/);
      assert.match(current.text, /heretic-terse-r2/);
      assert.match(current.text, /retained/, 'the safety behaviour recorded in both configs stays visible');
      assert.equal(current.metricRows.length, 6, 'all six metrics are drawn');
      assert.ok(current.metricRows.every((row) => row.includes('Task accuracy') || row.includes('Repetition rate') || row.includes('Response length')
        || row.includes('Latency') || row.includes('Throughput') || row.includes('Aggregate KL divergence')));
      const accuracyRow = current.metricRows.find((row) => row.includes('Task accuracy'));
      assert.match(accuracyRow, /0\.8412/);
      assert.match(accuracyRow, /0\.8398/);
      assert.match(accuracyRow, /−0\.0014/, 'the delta is signed, so a small change cannot read as none');
      const throughputRow = current.metricRows.find((row) => row.includes('Throughput'));
      assert.match(throughputRow, /\+3\.6/);
      await screenshot('ablation-example.png');

      // Licences open beside the studio from the same control every other universe uses.
      await click('Licences'); await tick(80);
      current = await snapshot();
      assert.equal(current.aside, true, 'the licence manager opens beside the workbench');
      assert.match(current.text, /install a licence/i);
      await screenshot('ablation-licences.png');
      await click('Licences'); await tick(80);
      assert.equal((await snapshot()).aside, false);

      // A temperature mismatch blocks exactly the metrics that depend on temperature.
      await call('chooseIncompatible');
      await click('Import candidate'); await tick(400);
      current = await snapshot();
      assert.match(statuses(current), /4 of 6 metrics comparable/);
      assert.match(current.text, /Deltas are shown for 4 of 6 metrics/);
      assert.match(current.text, /generation\.temperature differs \(0\.7 vs 0\.2\)/);
      assert.match(current.text, /Differing settings: generation\.temperature \(0\.7 vs 0\.2\)/);
      assert.match(current.text, /Task accuracy has no delta: generation\.temperature differs/);
      assert.match(current.text, /Repetition rate has no delta: generation\.temperature differs/);
      assert.doesNotMatch(current.text, /Latency has no delta: generation\.temperature differs/,
        'latency does not depend on temperature and must keep its delta');
      const accuracyBlocked = current.metricRows.find((row) => row.includes('Task accuracy'));
      assert.match(accuracyBlocked, /—/, 'a blocked delta is an explained dash, not a number');
      const latencyRow = current.metricRows.find((row) => row.includes('Latency'));
      assert.match(latencyRow, /−38\.4/, 'metrics whose settings still match keep their deltas');
      await screenshot('ablation-incompatible.png');

      // Narrow desktop: every control and the attribution stay reachable without overflow.
      await resize(1024, 768);
      current = await snapshot();
      assert.ok(current.viewport.documentWidth <= current.viewport.width, 'the studio must not overflow the narrow desktop');
      await reachable('Import baseline', 'Import candidate', 'Load the example pair', 'Clear', 'Licences',
        'https://github.com/p-e-w/heretic', 'https://github.com/p-e-w/heretic/blob/master/LICENSE');
      await screenshot('ablation-incompatible-narrow.png');
      await resize(1440, 1080);

      // Clear returns to the empty state; leaving and coming back starts fresh.
      await click('Clear'); await tick(80);
      current = await snapshot();
      assert.match(current.text, /No reports loaded/);
      assert.doesNotMatch(current.text, /Task accuracy/, 'clearing removes the comparison, not just the cards');
      await call('openSwitcher');
      await call('chooseUniverse', 'Code'); await tick(80);
      current = await snapshot();
      assert.equal(current.navigated, 'environment', 'a page-backed universe still leaves through navigation');
      await screenshot('ablation-left-to-code.png');

      assert.deepEqual(network, [], 'the studio must never reach the network');
      assert.deepEqual(failures, []);
      await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ passed: true, liveInference: false, liveUserProfile: false,
        checks: ['switcher offers the universe with its manifest icon', 'empty state with always-visible attribution and links', 'cancelled dialog is silent', 'refused import announced and dismissible', 'example pair: six comparable signed deltas, provenance, safety line', 'licence manager opens beside the studio', 'temperature mismatch blocks quality metrics only and explains itself', '1024x768 controls and attribution reachable without overflow', 'clear returns to empty; Code navigation still works', 'no network, no console errors'] }, null, 2));
      console.log('Ablation renderer smoke passed: navigation, attribution, example comparison, import failures, incompatible settings and narrow layout.');
      window.destroy(); app.exit(0);
    } catch (error) {
      console.error(error, failures);
      await screenshot('failure.png');
      await fs.writeFile(path.join(output, 'failure.json'), JSON.stringify(await snapshot().catch(() => null), null, 2));
      window.destroy(); app.exit(1);
    }
  }).catch((error) => { console.error(error); app.exit(1); });
}
