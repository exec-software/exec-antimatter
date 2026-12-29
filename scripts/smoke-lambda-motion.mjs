/** Drive the actual Lambda cells, computed browser layout, and StrictMode history in isolation. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const filename = fileURLToPath(import.meta.url);

if (!process.versions.electron) {
  const { build } = await import('esbuild');
  const { default: electron } = await import('electron');
  const { default: postcss } = await import('postcss');
  const { default: tailwindcss } = await import('tailwindcss');
  const { default: tailwindConfig } = await import('../tailwind.config.js');
  const root = path.resolve(path.dirname(filename), '..');
  const output = await fs.mkdtemp(path.join(os.tmpdir(), 'antimatter-lambda-motion-'));
  try {
    const cssPath = path.join(root, 'renderer/src/index.css');
    const css = await postcss([tailwindcss(tailwindConfig)]).process(await fs.readFile(cssPath, 'utf8'), { from: cssPath });
    await Promise.all([
      build({
        entryPoints: [path.join(root, 'test/fixtures/lambda-motion.tsx')],
        outfile: path.join(output, 'fixture.js'), bundle: true, platform: 'browser', format: 'esm',
      }),
      fs.writeFile(path.join(output, 'fixture.css'), css.css),
      fs.copyFile(path.join(root, 'lambda/ui/theme.css'), path.join(output, 'theme.css')),
      fs.writeFile(path.join(output, 'index.html'), `<!doctype html>
        <link rel="stylesheet" href="fixture.css"><link rel="stylesheet" href="theme.css">
        <div id="root" class="lambda" style="width:800px;height:600px"></div>
        <script type="module" src="fixture.js"></script>`),
    ]);
    const child = spawn(electron, ['--no-sandbox', '--ozone-platform=headless', '--ozone-override-screen-size=1280,960', filename, '--fixture', output], {
      stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '' },
    });
    const deadline = setTimeout(() => child.kill(), 30_000);
    try {
      process.exitCode = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code, signal) => {
          if (signal) console.error(`Lambda motion smoke stopped with ${signal}.`);
          resolve(code ?? 1);
        });
      });
    } finally {
      clearTimeout(deadline);
    }
  } finally {
    await fs.rm(output, { force: true, recursive: true });
  }
} else {
  const { app, BrowserWindow, session } = await import('electron');
  const output = process.argv[process.argv.indexOf('--fixture') + 1];
  app.setPath('userData', path.join(output, 'user-data'));
  app.disableHardwareAcceleration();
  app.whenReady().then(async () => {
    const isolated = session.fromPartition('lambda-motion-fixture');
    isolated.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !/^(file|data):/.test(details.url) }));
    const window = new BrowserWindow({
      show: false, width: 900, height: 700,
      webPreferences: { session: isolated, sandbox: true, offscreen: true },
    });
    const run = (code) => window.webContents.executeJavaScript(code);
    const frame = () => run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))');
    const settled = () => run('new Promise(resolve => setTimeout(resolve, 300))');
    const load = async (mode) => {
      await window.loadFile(path.join(output, 'index.html'), { query: { mode } });
      await settled();
    };
    const rect = (id = 'moving') => run(`(() => {
      const card = document.querySelector('[data-lam-card=' + ${JSON.stringify(id)} + ']').closest('[data-floating]');
      const { x, y, width, height } = card.getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    })()`);
    const pointer = (type, x, y, selector = null, pointerId = 1) => run(`(() => {
      const target = ${JSON.stringify(selector)} ? document.querySelector(${JSON.stringify(selector)}) : window;
      target.dispatchEvent(new PointerEvent(${JSON.stringify(type)}, {
        bubbles: true, cancelable: true, isPrimary: true, pointerId: ${pointerId}, button: 0,
        clientX: ${x}, clientY: ${y},
      }));
    })()`);
    const moving = '[data-floating]:has([data-lam-card=moving])';
    const handle = `${moving} .cursor-move`;
    const resizeHandle = `${moving} .lam-resize-card`;
    const undo = async () => {
      await run('pointerStore.undo()');
      await settled();
      assert.equal(await run('pointerStore.canUndo'), false, 'one gesture adds one undo');
    };

    await load('free');
    const original = await rect();
    assert.deepEqual(original, [240, 90, 360, 330]);
    assert.equal(await run(`getComputedStyle(document.querySelector(${JSON.stringify(moving)})).backgroundColor`), 'rgba(0, 0, 0, 0)');
    assert.equal(await run('document.querySelector(".lam-corners") === null'), true);
    const gripStyle = (property) => run(`getComputedStyle(document.querySelector(${JSON.stringify(resizeHandle)}), "::after").${property}`);
    assert.equal(await gripStyle('content'), 'none', 'the grip stays hidden at rest');
    window.webContents.sendInputEvent({ type: 'mouseMove', x: 410, y: 170 });
    await frame();
    assert.equal(await gripStyle('content'), '""', 'hovering the card reveals its resize grip');
    window.webContents.sendInputEvent({ type: 'mouseMove', x: 20, y: 20 });
    await frame();
    assert.equal(await gripStyle('content'), 'none');

    await run(`document.querySelector(${JSON.stringify(resizeHandle)}).focus()`);
    assert.equal(await gripStyle('content'), '""', 'keyboard focus reveals the grip');
    const resizeKey = (key) => run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
      key: ${JSON.stringify(key)}, bubbles: true, cancelable: true,
    }))`);
    assert.equal(await resizeKey('ArrowLeft'), false, 'resize handles its own arrow keys');
    await settled();
    assert.deepEqual(await rect(), [224, 90, 376, 330], 'the left edge follows the arrow');
    assert.equal(await run(`document.activeElement.matches(${JSON.stringify(resizeHandle)})`), true);
    await undo();
    await resizeKey('ArrowDown');
    await settled();
    assert.deepEqual(await rect(), [240, 90, 360, 346], 'the bottom edge follows the arrow');
    await undo();
    await run('document.activeElement.blur()');
    assert.equal(await gripStyle('content'), 'none');

    await pointer('pointerdown', 250, 95, handle);
    await pointer('pointermove', 310, 155);
    await frame();
    const drag = await rect();
    assert.deepEqual(drag, [300, 150, 360, 330]);
    await pointer('pointerup', 310, 155);
    assert.deepEqual(await rect(), drag, 'release preserves position and dimensions');
    await frame();
    assert.deepEqual(await rect(), drag, 'an arrival animation must not replay on release');
    await undo();
    assert.deepEqual(await rect(), original);

    await pointer('pointerdown', 250, 95, handle);
    await pointer('pointerup', 320, 165);
    assert.deepEqual(await rect(), [310, 160, 360, 330], 'release uses its own pointer coordinates');
    await undo();
    await pointer('pointerdown', 250, 95, handle);
    await pointer('pointermove', 1000, 1000);
    await frame();
    const edge = await rect();
    assert.deepEqual(edge, [440, 270, 360, 330]);
    await pointer('pointerup', 1000, 1000);
    assert.deepEqual(await rect(), edge, 'preview and the saved rectangle share the same bounds');
    await undo();

    await pointer('pointerdown', 245, 415, resizeHandle);
    await pointer('pointermove', 225, 435);
    await frame();
    assert.equal(await gripStyle('animationName'), 'lam-resize-in');
    const resize = await rect();
    assert.deepEqual(resize, [220, 90, 380, 350], 'bottom-left resize preserves the opposite corner');
    await pointer('pointerup', 225, 435, null, 2);
    assert.equal(await run('document.querySelector("[data-lam-resizing]") !== null'), true);
    await pointer('pointercancel', 225, 435);
    await frame();
    assert.deepEqual(await rect(), original);
    assert.equal(await run('pointerStore.canUndo'), false);
    await pointer('pointerdown', 245, 415, resizeHandle);
    await pointer('pointerup', 225, 435);
    assert.deepEqual(await rect(), resize);
    await undo();

    await load('snap');
    await pointer('pointerdown', 250, 95, handle);
    await pointer('pointermove', 130, 95);
    await frame();
    await pointer('pointerup', 130, 95);
    await settled();
    assert.deepEqual(await rect('target'), [40, 90, 440, 330], 'snap occupies the previewed union');
    assert.equal(await run('getComputedStyle(document.querySelector("[data-lam-card=target]")).flexDirection'), 'row');
    await undo();
    assert.deepEqual(await rect(), original);
    // The hidden Electron surface reports a one-pixel viewport under headless Ozone.
    // Supply the bottom card's actual DOM region so the edge geometry still runs normally.
    await run('void (document.elementsFromPoint = () => [document.querySelector("[data-lam-cell=root]")])');
    await pointer('pointerdown', 250, 95, handle);
    await pointer('pointerup', 780, 500);
    assert.equal(await run('pointerStore.lattice.root.kind'), 'split', 'edge drop docks the card');
    await undo();
    assert.equal(await run('pointerStore.lattice.root.kind'), 'field');

    await load('split');
    const panes = () => run('Array.from(document.querySelectorAll("[data-lam-split-pane]"), pane => Math.round(pane.getBoundingClientRect().width))');
    const before = await panes();
    await pointer('pointerdown', 239, 10, '[role=separator]');
    await pointer('pointermove', 800, 10);
    await frame();
    const preview = await panes();
    assert.ok(preview[0] > before[0]);
    assert.equal(preview[2], before[2], 'clamping a divider does not move the third pane');
    assert.equal(await run('pointerStore.canUndo'), false, 'divider preview is local');
    await pointer('pointerup', 800, 10);
    assert.deepEqual(await panes(), preview);
    await undo();
    assert.deepEqual(await panes(), before);

    console.log('Lambda motion smoke passed: release geometry, bounds, visible resize grip on hover and focus, pointer and keyboard resize, cancellation, snapping, docking, dividers, and one-step undo.');
    app.exit(0);
  }).catch((error) => { console.error(error); app.exit(1); });
}
