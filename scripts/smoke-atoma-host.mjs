#!/usr/bin/env node
/** Run a fresh Electron bundle with a disposable profile and a loopback-only Remote client. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import https from 'node:https';
import { createRequire } from 'node:module';
import net from 'node:net';
import { homedir, hostname, tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const filename = fileURLToPath(import.meta.url);
const repository = path.resolve(path.dirname(filename), '..');
const require = createRequire(import.meta.url);
const loopback = '127.0.0.1';
const conversationId = 'atoma-smoke-chat';
const conversationText = 'An existing synthetic conversation.';
const assistantName = 'Atoma Smoke';
const personality = 'Private test instructions.';
const modelInstructions = 'Use the synthetic Atoma test model instructions.';
const providerId = 'atoma-smoke-source';
const modelId = 'atoma-smoke-model';
const providerUrl = 'https://atoma-smoke.invalid/v1';
const userMessage = { id: 'phone-question', role: 'user', content: 'Please give the synthetic reply.' };
const reply = { id: 'phone-reply', role: 'assistant', content: 'Headless and listening.' };
const keyring = {
  // Only disposable fixtures use this adapter. No production keyring state is read.
  encryptString: (value) => Buffer.from(value, 'utf8'),
  decryptString: (value) => value.toString('utf8'),
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => 'gnome_libsecret',
};

async function writeJson(file, value) {
  await fs.writeFile(file, `${JSON.stringify(value)}\n`, { mode: 0o600 });
}

async function freePort() {
  const socket = net.createServer();
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, loopback, resolve));
  const { port } = socket.address();
  await new Promise((resolve, reject) => socket.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function seedProfile(directory, enabled, port) {
  const profile = path.join(directory, 'profile');
  const home = path.join(directory, 'home');
  const workspace = path.join(directory, 'workspace');
  const remote = path.join(profile, 'remote');
  const history = path.join(home, '.antimatter', 'conversations.json');
  const settings = path.join(remote, 'settings.json');
  const setup = path.join(profile, 'setup.json');
  for (const folder of [remote, path.dirname(history), workspace, 'config', 'cache', 'data', 'state', 'runtime', 'tmp']) {
    await fs.mkdir(path.resolve(directory, folder), { recursive: true, mode: 0o700 });
  }
  await writeJson(settings, { version: 1, enabled, address: enabled ? loopback : null, port, keepAwake: false });
  await writeJson(setup, { version: 1, assistant: { name: assistantName, personality }, completedAt: 1 });
  await writeJson(path.join(profile, 'mcp-servers.json'), {
    version: 1, adoptedBuiltin: true, enabledMedia: true, confirmedWorkspace: workspace,
    servers: [{ id: 'antimatter', name: 'Antimatter tools', command: 'must-not-run', args: [], enabled: false,
      builtin: true, createdAt: 1, env: { ANTIMATTER_WORKSPACE: workspace } }],
  });
  await writeJson(history, { version: 2, revision: 1, activeThreadId: conversationId, pinned: [], drafts: {}, remoteEffects: {},
    threads: [{ id: conversationId, title: 'Atoma smoke', projectId: 'inbox', createdAt: 1, updatedAt: 1, revision: 1,
      directory: workspace, workspaceBinding: { path: workspace, confirmed: true }, accessMode: 'read',
      messages: [{ id: 'known-message', role: 'user', content: conversationText, meta: { createdAt: 1 } }] }],
  });
  await writeJson(path.join(profile, 'sources.json'), { version: 1, sources: [{
    id: providerId, name: 'Synthetic provider', kind: 'openai-compatible', protocol: 'openai-chat', baseUrl: providerUrl,
    models: [{ id: modelId, name: 'Synthetic model', contextWindow: 32_768 }], supportsStreaming: true, createdAt: 1,
  }] });
  await writeJson(path.join(profile, 'model-profiles.json'), { version: 2, models: { [`${providerId}::${modelId}`]: {
    defaultId: 'smoke', workloads: { smoke: { name: 'Synthetic workload', settings: { instructions: modelInstructions } } },
  } } });
  return { profile, home, workspace, remote, history, settings, setup };
}

async function remoteJson(port, cert, expectedPin, token, route = `/v1/bootstrap?threadId=${conversationId}`, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const url = `https://${loopback}:${port}${route}`;
    const request = https.request(url, {
      ca: cert,
      method: data === null ? 'GET' : 'POST',
      checkServerIdentity: (_host, peer) => {
        const actual = `sha256/${createHash('sha256').update(peer.raw).digest('base64')}`;
        return actual === expectedPin ? undefined : new Error('Unexpected TLS identity');
      },
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(data === null ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) }),
      },
      timeout: 1_000,
    }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; });
      response.on('error', reject);
      response.on('end', () => {
        try { resolve({ status: response.statusCode, body: JSON.parse(body) }); }
        catch (error) { reject(error); }
      });
    });
    request.on('timeout', () => request.destroy(new Error('Remote bootstrap timed out')));
    request.on('error', reject);
    request.end(data);
  });
}

async function checkPhoneTurn(port, fixture, initial, history) {
  const { cert, pin, credential } = fixture;
  const chat = initial.selectedThread;
  const command = await remoteJson(port, cert, pin, credential, '/v1/commands', {
    protocolVersion: 1, workspaceId: initial.workspace.id, projectId: chat.projectId, expectedThreadRevision: chat.revision,
    commandId: 'phone-command', kind: 'turn.start', payload: {
      threadId: chat.id, requestId: 'phone-request', userMessageId: userMessage.id, responseMessageId: reply.id,
      model: { providerId, modelId }, content: userMessage.content, attachmentIds: [], accessMode: 'read',
    },
  });
  assert.equal(command.status, 202, JSON.stringify(command.body));
  assert.equal(command.body.receipt?.requestId, 'phone-request');
  const expected = [{ id: 'known-message', role: 'user', content: conversationText }, userMessage, reply];
  const visible = (messages) => messages.map(({ id, role, content }) => ({ id, role, content }));
  for (let attempt = 0; attempt < 100; attempt++) {
    const boot = await remoteJson(port, cert, pin, credential);
    assert.equal(boot.status, 200);
    assert.equal(boot.body.selectedThread?.id, conversationId);
    const latest = boot.body.selectedThread.messages.find((message) => message.id === reply.id);
    assert.ok(!latest?.failed, 'the headless phone turn must succeed');
    if (latest?.content === reply.content && boot.body.activeTurns.length === 0) {
      assert.deepEqual(visible(boot.body.selectedThread.messages), expected);
      const store = JSON.parse(await fs.readFile(history, 'utf8'));
      const stored = store.threads.find((thread) => thread.id === conversationId);
      assert.deepEqual(visible(stored.messages), expected);
      assert.ok(stored.messages.at(-1).meta.finishedAt, 'the reply must have a durable terminal checkpoint');
      return;
    }
    await delay(50);
  }
  assert.fail('The headless phone turn did not reach its persisted reply.');
}

async function runFixture(electron, bundle, directory, mode, port, check) {
  const seed = await seedProfile(directory, mode !== 'disabled', port);
  const historyBefore = await fs.readFile(seed.history);
  const saved = await Promise.all([seed.settings, seed.setup].map(async (file) => [file, await fs.readFile(file)]));
  const env = {
    PATH: process.env.PATH, LANG: 'C.UTF-8', HOME: seed.home, USERPROFILE: seed.home, ANTIMATTER_TEST_HOME: seed.home,
    XDG_CONFIG_HOME: path.join(directory, 'config'), XDG_CACHE_HOME: path.join(directory, 'cache'),
    XDG_DATA_HOME: path.join(directory, 'data'), XDG_STATE_HOME: path.join(directory, 'state'),
    XDG_RUNTIME_DIR: path.join(directory, 'runtime'), TMPDIR: path.join(directory, 'tmp'),
  };
  const fixture = await check?.(seed);
  if (fixture) for (const name of ['pairing.json', 'tls.json']) {
    const file = path.join(seed.remote, name);
    saved.push([file, await fs.readFile(file)]);
  }
  const child = spawn(electron, ['--no-sandbox', '--ozone-platform=headless', '--disable-gpu',
    '--disable-background-networking', filename, '--atoma-host', '--fixture', directory, '--mode', mode, '--port', String(port), '--bundle', bundle],
  { cwd: seed.workspace, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(child, 'close');
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => { output = (output + chunk).slice(-16_384); });
  }
  const deadline = setTimeout(() => child.kill('SIGKILL'), 20_000);
  try {
    if (fixture) {
      let denied;
      for (let attempt = 0; attempt < 100 && child.exitCode === null && !denied; attempt++) {
        denied = await remoteJson(port, fixture.cert, fixture.pin).catch((error) => {
          if (error.code !== 'ECONNREFUSED') throw error;
        });
        if (!denied) await delay(100);
      }
      assert.equal(denied?.status, 401, 'configured Remote listener should require a device credential');
      const result = await remoteJson(port, fixture.cert, fixture.pin, fixture.credential);
      assert.equal(result.status, 200);
      assert.equal(result.body.workspace.id, fixture.host.id);
      assert.deepEqual(result.body.assistant, { name: assistantName });
      assert.deepEqual(result.body.capabilities, ['chat']);
      assert.equal(result.body.selectedThread?.id, conversationId);
      assert.equal(result.body.selectedThread?.messages[0]?.content, conversationText);
      for (let attempt = 0; attempt < 100 && child.exitCode === null && !output.includes('[atoma-host] Ready'); attempt++) await delay(50);
      assert.match(output, /\[atoma-host\] Ready/);
      assert.deepEqual(await fs.readFile(seed.history), historyBefore);
      await checkPhoneTurn(port, fixture, result.body, seed.history);
      child.kill('SIGTERM');
    }
    const [code, signal] = await closed;
    assert.equal(signal, null);
    assert.equal(code, mode === 'enabled' ? 0 : 2);
    if (mode === 'disabled') assert.match(output, /\[atoma-host\] Enable Remote Workspaces/);
    if (mode === 'missing-keyring') assert.match(output, /\[atoma-host\].*secure operating-system keyring/);
    const result = JSON.parse(await fs.readFile(path.join(directory, 'report.json'), 'utf8'));
    assert.deepEqual(result.attempts, [], 'host must stay within the fixture boundaries');
    assert.deepEqual(result.listen.filter((listener) => listener.port !== 0), mode === 'enabled' ? [{ address: loopback, port }] : []);
    assert.ok(result.listen.filter((listener) => listener.port === 0).length <= (mode === 'enabled' ? 1 : 0),
      'only the local Particle history bridge may take an ephemeral port');
    if (fixture) assert.deepEqual(result.completions, [{ model: modelId, stream: true, assistant: true, profile: true }]);
    else {
      assert.equal(result.modelProbes, 0);
      assert.deepEqual(result.completions, []);
      assert.deepEqual(await fs.readFile(seed.history), historyBefore);
    }
    for (const [file, bytes] of saved) assert.deepEqual(await fs.readFile(file), bytes);
    if (fixture) await assert.rejects(remoteJson(port, fixture.cert, fixture.pin), { code: 'ECONNREFUSED' });
  } catch (error) {
    const report = await fs.readFile(path.join(directory, 'report.json'), 'utf8').catch(() => 'No process report.');
    throw new Error(`Atoma ${mode} smoke failed.\n${report}\n${output}`, { cause: error });
  } finally {
    clearTimeout(deadline);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await closed.catch(() => {});
  }
}

if (process.versions.electron) {
  const directory = process.argv[process.argv.indexOf('--fixture') + 1];
  const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
  const bundle = process.argv[process.argv.indexOf('--bundle') + 1];
  const mode = process.argv[process.argv.indexOf('--mode') + 1];
  assert.ok(directory && path.isAbsolute(directory) && process.env.ANTIMATTER_TEST_HOME);
  assert.equal(homedir(), path.join(directory, 'home'));
  const electron = require('electron');
  const { app } = electron;
  app.setPath('userData', path.join(directory, 'profile'));
  app.setAppPath(bundle);
  const report = { attempts: [], listen: [], modelProbes: 0, completions: [], lifecycle: [] };
  const record = () => writeFileSync(path.join(directory, 'report.json'), JSON.stringify(report));
  const lifecycle = (event) => () => { report.lifecycle.push(event); record(); };
  const reject = (name) => () => {
    report.attempts.push(name);
    record();
    throw new Error(`Atoma smoke blocks ${name}`);
  };
  for (const event of ['before-quit', 'will-quit', 'quit']) app.on(event, lifecycle(event));
  process.on('exit', lifecycle('exit'));
  process.on('SIGTERM', lifecycle('SIGTERM'));
  app.on('browser-window-created', reject('BrowserWindow event'));
  const guardedElectron = Object.create(electron);
  Object.defineProperties(guardedElectron, {
    safeStorage: { value: mode === 'missing-keyring' ? { ...keyring, getSelectedStorageBackend: () => 'basic_text' } : keyring },
    BrowserWindow: { value: new Proxy(electron.BrowserWindow, { construct: reject('BrowserWindow') }) },
    Tray: { value: new Proxy(electron.Tray, { construct: reject('Tray') }) },
    net: { value: { fetch: reject('electron.net.fetch'), request: reject('electron.net.request') } },
  });
  const Module = require('node:module');
  const load = Module._load;
  Module._load = function (id, ...args) {
    return id === 'electron' ? guardedElectron : load.call(this, id, ...args);
  };
  const processTools = require('node:child_process');
  for (const method of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
    processTools[method] = reject(`child_process.${method}`);
  }
  net.Socket.prototype.connect = reject('outbound socket');
  // Simulate an externally managed Beholdd's model discovery in the enabled case. The
  // actual Remote listener is untouched and no real inference endpoint is contacted.
  const emptyCatalog = '{"object":"list","data":[]}';
  const modelProbe = () => { report.modelProbes++; return emptyCatalog; };
  require('node:http').request = (options, onResponse) => {
    if (mode !== 'enabled' || options.hostname !== loopback || options.port !== 6768 ||
        options.path !== '/v1/models' || options.method !== 'GET') return reject('node:http request')();
    const request = new EventEmitter();
    request.end = () => onResponse(Object.assign(Readable.from([modelProbe()]), { statusCode: 200 }));
    return request;
  };
  globalThis.fetch = async (url, options) => {
    if (mode === 'enabled' && String(url) === `http://${loopback}:6768/v1/models`) return new Response(modelProbe());
    if (mode === 'enabled' && String(url) === `${providerUrl}/chat/completions` && options?.method === 'POST') {
      if (report.completions.length) return reject('extra synthetic completion')();
      const request = JSON.parse(options.body);
      const system = request.messages.find((message) => message.role === 'system')?.content ?? '';
      report.completions.push({ model: request.model, stream: request.stream,
        assistant: system.includes(assistantName) && system.includes(personality), profile: system.includes(modelInstructions) });
      record();
      const chunk = (delta, finishReason = null) => `data: ${JSON.stringify({
        id: 'atoma-smoke-sse', object: 'chat.completion.chunk', model: modelId,
        choices: [{ index: 0, delta, finish_reason: finishReason }],
      })}\n\n`;
      return new Response(chunk({ role: 'assistant', content: 'Headless and ' }) + chunk({ content: 'listening.' }) +
        chunk({}, 'stop') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    }
    return reject('fetch')();
  };
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (requestedPort, address, ...args) {
    if ((requestedPort !== 0 && requestedPort !== port) || address !== loopback) return reject('unexpected listener')();
    report.listen.push({ port: requestedPort, address });
    return listen.call(this, requestedPort, address, ...args);
  };
  const quit = app.quit;
  app.quit = function (...args) { lifecycle('app.quit')(); return quit.apply(this, args); };
  const exit = app.exit;
  app.exit = function (...args) { record(); return exit.apply(this, args); };
  const { main } = require(path.join(bundle, 'package.json'));
  require(path.join(bundle, main));
} else {
  const [flag, bundle = repository, extra] = process.argv.slice(2);
  assert.ok((!flag || (flag === '--bundle' && process.argv[3] && path.isAbsolute(bundle))) && !extra,
    'Usage: node scripts/smoke-atoma-host.mjs [--bundle /absolute/build/checkout]');
  const { main } = require(path.join(bundle, 'package.json'));
  await fs.access(path.join(bundle, main));
  const { default: electron } = await import('electron');
  const { build } = await import('esbuild');
  const root = await fs.mkdtemp(path.join(tmpdir(), 'am-atoma-'));
  try {
    await runFixture(electron, bundle, path.join(root, 'off'), 'disabled', await freePort());
    await runFixture(electron, bundle, path.join(root, 'no-keyring'), 'missing-keyring', await freePort());
    const helper = path.join(root, 'remote-fixture.cjs');
    await build({ absWorkingDir: repository, stdin: { resolveDir: repository, contents: `
      export { PairingStore } from './src/main/remote/pairingStore';
      export { RemoteTlsIdentityStore } from './src/main/remote/tlsIdentity';
    ` }, outfile: helper, platform: 'node', format: 'cjs', bundle: true });
    const { PairingStore, RemoteTlsIdentityStore } = require(helper);
    await runFixture(electron, bundle, path.join(root, 'on'), 'enabled', await freePort(), async (seed) => {
      const protector = {
        available: () => true,
        seal: (value) => keyring.encryptString(value).toString('base64'),
        open: (value) => keyring.decryptString(Buffer.from(value, 'base64')),
      };
      const identity = await new RemoteTlsIdentityStore(path.join(seed.remote, 'tls.json'), protector).loadOrCreate();
      const pairing = new PairingStore({ path: path.join(seed.remote, 'pairing.json'), hostName: hostname(), protector });
      const offer = pairing.createOffer({ capabilities: ['chat'], maxAccess: 'read' });
      return { ...pairing.exchangeOffer({ offerId: offer.id, secret: offer.secret, deviceName: 'Smoke phone',
        clientVersion: '1.0.0', requestedCapabilities: ['chat'] }), cert: identity.cert, pin: identity.certificatePin };
    });
    console.log('Atoma host smoke passed. Invalid configuration exits 2. The paired host persists a streamed phone reply with the configured instructions, opens no window or tray, and exits cleanly on SIGTERM.');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}
