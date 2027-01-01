#!/usr/bin/env node
/** Counts real Markdown renders while exercising real message bodies in isolated Electron. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const filename = fileURLToPath(import.meta.url);
if (!process.versions.electron) {
  const { build } = await import('esbuild');
  const { default: electron } = await import('electron');
  const root = path.resolve(path.dirname(filename), '..');
  const output = await fs.mkdtemp(path.join(os.tmpdir(), 'antimatter-message-rendering-'));
  const markdown = createRequire(import.meta.url).resolve('react-markdown');
  await build({ entryPoints: [path.join(root, 'test/fixtures/message-rendering.tsx')], outfile: path.join(output, 'fixture.js'),
    bundle: true, platform: 'browser', format: 'esm', plugins: [{ name: 'count-real-markdown', setup(build) {
      build.onResolve({ filter: /^react-markdown$/ }, () => ({ path: 'counted', namespace: 'markdown-count' }));
      build.onLoad({ filter: /.*/, namespace: 'markdown-count' }, () => ({ resolveDir: root, contents: `
        import { createElement } from 'react';
        import Markdown from ${JSON.stringify(markdown)};
        export default function CountedMarkdown(props) {
          const key = /^# (History \\d+|Live|Image)/.exec(props.children)?.[1] ?? 'fragment';
          const counts = window.markdownParses ??= {};
          counts[key] = (counts[key] ?? 0) + 1;
          return createElement(Markdown, props);
        }` }));
    } }] });
  await fs.writeFile(path.join(output, 'index.html'), '<!doctype html><html><body><div id="root"></div><script type="module" src="fixture.js"></script></body></html>');
  const child = spawn(electron, ['--no-sandbox', '--ozone-platform=headless', filename, '--fixture', output], {
    stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '' },
  });
  const timeout = setTimeout(() => { child.kill(); process.exitCode = 1; }, 30_000);
  child.once('error', (error) => { clearTimeout(timeout); console.error(error); process.exitCode = 1; });
  child.once('exit', (code) => { clearTimeout(timeout); process.exitCode = code ?? 1; });
} else {
  const { app, BrowserWindow, session } = await import('electron');
  const output = process.argv[process.argv.indexOf('--fixture') + 1];
  app.setPath('userData', path.join(output, 'user-data'));
  app.commandLine.appendSwitch('disable-gpu');
  app.whenReady().then(async () => {
  const isolated = session.fromPartition(`message-rendering-${process.pid}`);
  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith('file:') && !details.url.startsWith('data:') }));
  const window = new BrowserWindow({ show: false, webPreferences: { session: isolated, nodeIntegration: false, contextIsolation: true, sandbox: true, offscreen: true } });
  const errors = [];
  window.webContents.on('console-message', (event) => { if (event.level === 'error') errors.push(event.message); });
  const run = (code) => window.webContents.executeJavaScript(code);
  const snapshot = () => run('messageSmoke.snapshot()');
  const call = (name, ...args) => run(`messageSmoke.${name}(${args.map((arg) => JSON.stringify(arg)).join(',')})`);
  const historical = (state) => Object.fromEntries(Object.entries(state.parses).filter(([key]) => key.startsWith('History ')));
  try {
    await window.loadFile(path.join(output, 'index.html'));
    const first = await snapshot();
    assert.equal(Object.keys(historical(first)).length, 40);
    assert.ok(Object.values(historical(first)).every((count) => count === 1));
    assert.equal(first.imageCount, 0); assert.equal(first.importedImage, true);
    for (let index = 0; index < 20; index++) {
      await call('append', ` chunk${index}`);
      assert.match((await snapshot()).live, new RegExp(`chunk${index}`));
      await call('think', `Reasoning ${index}: inspect the code carefully.`);
      await call('parent');
    }
    await call('cloneHistory');
    let state = await snapshot();
    assert.deepEqual(historical(state), historical(first), 'unchanged history must not reparse for text, reasoning, context or checkpoint object changes');
    assert.equal(state.parses.Live, first.parses.Live + 20, 'current text must render every chunk immediately');
    await call('showThinking');
    await call('think', 'Newest reasoning is visible immediately.');
    assert.match((await snapshot()).live, /Newest reasoning is visible immediately/);
    await call('editHistory');
    state = await snapshot(); assert.match(state.edited, /Edited history/);
    assert.equal(state.parses['History 3'], 2);
    assert.equal(state.parses['History 4'], 1);
    await call('approval', 'pending'); assert.equal((await snapshot()).allow, 1);
    await call('append', ' Still streaming.'); assert.equal((await snapshot()).allow, 1);
    await call('click', 'Allow');
    assert.deepEqual((await snapshot()).effects, [['approve-once', true]]);
    await call('approval', 'done'); assert.equal((await snapshot()).allow, 0);
    await call('active', false);
    assert.doesNotMatch((await snapshot()).live, /Waiting for model output|Thinking/);
    await call('imported', false); assert.equal((await snapshot()).imageCount, 1);
    await call('imported', true); assert.equal((await snapshot()).imageCount, 0);
    assert.equal((await snapshot()).importedImage, true);

    await call('active', true);
    await call('toolHeavyReply');
    const before = await snapshot();
    const sample = await run(`(() => {
      const start = performance.now();
      for (let step = 0; step < 12; step++) messageSmoke.append(' Next sentence.');
      return { ms: Math.round(performance.now() - start), parses: messageSmoke.snapshot().parses };
    })()`);
    console.log(`Tool-heavy turn: 12 updates in ${sample.ms}ms, ${sample.parses.fragment - before.parses.fragment} previous fragments reparsed.`);
    assert.equal(sample.parses.fragment, before.parses.fragment, 'a new text chunk must not reparse prose preceding earlier tools');
    assert.equal(sample.parses.Live, before.parses.Live + 12);
    await call('largeReply');
    const longSample = await run(`(() => {
      const start = performance.now();
      for (let step = 0; step < 12; step++) messageSmoke.append(' Next sentence.');
      return { ms: Math.round(performance.now() - start), snapshot: messageSmoke.snapshot() };
    })()`);
    console.log(`14KB live reply: 12 updates in ${longSample.ms}ms, ${longSample.snapshot.parses.Live - sample.parses.Live} Markdown parses.`);
    state = await snapshot();
    assert.equal(state.parses.Live, sample.parses.Live, 'a long live tail must not synchronously reparse its full Markdown');
    assert.match(state.live, /End of long reply\./);
    await call('active', false);
    state = await snapshot();
    assert.equal(state.liveHeading, 'Live');
    assert.equal(state.liveTables, 250);
    assert.equal(state.parses.Live, sample.parses.Live + 1, 'the complete answer renders as Markdown when the turn settles');

    const report = {
      version: 1, title: 'Build results', summary: 'Measured locally',
      sections: [
        { type: 'metrics', title: 'Summary', items: [{ label: 'Runs', value: 3 }] },
        { type: 'table', title: 'Run times', columns: [{ key: 'name', label: 'Run' }, { key: 'time', label: 'Seconds' }], rows: [['cold', 35], ['warm', 10], ['other', 20]] },
        { type: 'chart', title: 'Trend', chart: 'line', series: [{ label: 'After', points: [{ x: 1, y: 10 }, { x: 2, y: 20 }] }] },
        { type: 'text', title: 'Method', body: 'Literal <img src="https://example.invalid/run.png">' },
      ],
    };
    const opening = '# Live\n\nBefore the report.\n\n```antimatter-report\n';
    const closing = '\n```\n\nAfter the report.';
    const payload = JSON.stringify(report);
    await call('active', true);
    await call('replaceLive', opening + payload);
    state = await snapshot();
    assert.equal(state.reports, 0);
    assert.match(state.live, /Preparing inline report/);
    assert.doesNotMatch(state.live, /"version"/);
    await call('append', closing);
    state = await snapshot();
    assert.equal(state.reports, 1);
    assert.match(state.live, /Before the report.*Build results.*Measured locally.*Run times.*Trend.*After the report/s);
    assert.match(state.live, /Literal <img src="https:\/\/example\.invalid\/run\.png">/);
    assert.equal(await run('document.querySelectorAll("[data-inline-report] img").length'), 0);

    await call('click', 'Seconds');
    const sorted = [['warm', '10'], ['other', '20'], ['cold', '35']];
    assert.deepEqual((await snapshot()).reportRows, sorted);
    await call('append', ' A later sentence.');
    assert.deepEqual((await snapshot()).reportRows, sorted, 'streaming prose must preserve the current report sort');
    await call('filterReport', 'Run times', 'WARM');
    assert.deepEqual((await snapshot()).reportRows, [['warm', '10']]);
    await call('click', 'Next chart point');
    assert.match(await run('document.querySelector("[data-inline-report] figure output")?.textContent'), /X 2.*Y 20/);
    await call('click', 'After');
    assert.match((await snapshot()).live, /Select a series to show its values/);

    await call('replaceLive', opening + payload + closing, opening.length + 15);
    state = await snapshot();
    assert.equal(state.reports, 1);
    assert.match(state.live, /npm test.*Build results.*After the report/s);

    await call('replaceLive', 'x'.repeat(8500) + '\n\n' + opening + payload);
    state = await snapshot();
    assert.match(state.live, /Preparing inline report/);
    assert.doesNotMatch(state.live, /"version"/);
    await call('append', closing);
    state = await snapshot();
    assert.equal(state.reports, 1);
    assert.doesNotMatch(state.live, /"version"/);
    await call('active', false);
    assert.equal((await snapshot()).reports, 1);

    await call('replaceLive', opening + JSON.stringify({ ...report, version: 9000 }) + closing);
    state = await snapshot();
    assert.equal(state.reports, 0);
    assert.match(state.live, /Before the report.*Inline report could not be rendered.*After the report/s);
    await call('replaceLive', opening + payload);
    assert.match((await snapshot()).live, /ended before its closing fence/);
    assert.deepEqual(errors, []);
    console.log('Message rendering smoke passed for streamed Markdown, history, tool and approval updates, and interactive reports.');
    window.destroy(); app.exit(0);
  } catch (error) {
    console.error(error, errors); console.error(await snapshot()); window.destroy(); app.exit(1);
  }
  }).catch((error) => { console.error(error); app.exit(1); });
}
