/** Run the real Antimatter tool loop against an already loaded loopback Beholdd model. */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { parseNativeBeholddInfo } from '../src/main/beholddProtocol';
import { modelsAgree } from '../src/main/servedModel';
import { OpenAICompatibleProvider } from '../src/api/providers/openai';
import type { InferenceMetrics, Message } from '../src/api/types';
import { runToolLoop, type StreamingProvider, type ToolRuntime } from '../src/main/toolLoop';

async function main() {
  const [endpoint, model, output, ...options] = process.argv.slice(2);
  const architectureOptions = options.filter((option) => /^--require-hag=[a-z][a-z0-9_-]*$/.test(option));
  const tokenOptions = options.filter((option) => /^--max-tokens=[1-9][0-9]*$/.test(option));
  const timeoutOptions = options.filter((option) => /^--timeout-seconds=[1-9][0-9]*$/.test(option));
  assert.ok(endpoint && model && output && new Set(options).size === options.length && architectureOptions.length <= 1
    && tokenOptions.length <= 1 && timeoutOptions.length <= 1
    && options.every((option) => option === '--extended' || architectureOptions.includes(option)
      || tokenOptions.includes(option) || timeoutOptions.includes(option)),
  'usage: smoke-local-agent <loopback-v1-url> <model-id> <new-report.json> [--extended] [--require-hag=<architecture>] [--max-tokens=<count>] [--timeout-seconds=<seconds>]');
  const extended = options.includes('--extended');
  const maxTokens = tokenOptions.length ? Number(tokenOptions[0].slice('--max-tokens='.length)) : 192;
  const timeoutMs = timeoutOptions.length
    ? Number(timeoutOptions[0].slice('--timeout-seconds='.length)) * 1_000
    : extended ? 120_000 : 60_000;
  assert.ok(Number.isSafeInteger(maxTokens) && maxTokens > 0, 'Output token limit must be a positive safe integer.');
  assert.ok(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 2 ** 31 - 1,
    'Timeout must fit the Node timer range.');
  const requiredArchitecture = architectureOptions[0]?.slice('--require-hag='.length);
  const url = new URL(endpoint);
  assert.ok(url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.pathname === '/v1'
    && !url.search && !url.hash && !url.username && !url.password, 'Use a local Beholdd /v1 endpoint.');
  const get = async (path: string, failure: string): Promise<unknown> => {
    const response = await fetch(`${url.href}${path}`, { signal: AbortSignal.timeout(3_000), redirect: 'error' });
    assert.ok(response.ok, failure);
    return response.json();
  };
  const nativeInfo = requiredArchitecture ? parseNativeBeholddInfo(await get('/beholdd/info',
    'Could not read native Beholdd runtime information.')) : null;
  if (requiredArchitecture) {
    assert.ok(nativeInfo?.execution_backends.includes('hag') && nativeInfo.architectures.includes(requiredArchitecture),
      `Native Beholdd must advertise HAG and ${requiredArchitecture}.`);
  }
  const catalog = await get('/models', 'Could not read the local model catalog.') as {
    data: { id: string; loaded: boolean; execution_backend?: string;
      execution_limits?: { max_evaluated_tokens?: number } }[];
  };
  assert.ok(Array.isArray(catalog.data), 'Model catalog is missing its data array.');
  const entry = catalog.data.find((item) => item.id === model && item.loaded === true);
  assert.ok(entry, 'The requested model must already be resident.');
  if (nativeInfo) {
    assert.equal(entry.execution_backend, 'hag', 'The requested model must select HAG in the native catalog.');
  }
  const advertisedCap = entry.execution_limits?.max_evaluated_tokens;
  const maxEvaluatedTokens = typeof advertisedCap === 'number' && Number.isSafeInteger(advertisedCap)
    && advertisedCap > 0 ? advertisedCap : undefined;

  const providerId = 'local-agent-smoke';
  const adapter = new OpenAICompatibleProvider({ id: providerId, name: 'Local agent smoke', kind: 'beholdd',
    baseUrl: endpoint, protocol: 'openai-chat', apiKey: '', models: [{ id: model, name: model, maxEvaluatedTokens }],
    ...(nativeInfo ? { nativeBeholdd: { architectures: nativeInfo.architectures } } : {}),
    supportsStreaming: true });
  const calls: { name: string; path: unknown; accepted: boolean }[] = [];
  const rounds: { servedModel?: string; finishReason?: string; metrics?: InferenceMetrics }[] = [];
  const provider: StreamingProvider = {
    async stream(request, callback, alive, signal) {
      const result = await adapter.stream(request, callback, alive, signal);
      rounds.push({ servedModel: result.servedModel, finishReason: result.finishReason, metrics: result.metrics });
      return result;
    },
  };
  const file = 'release-card.txt';
  const releaseCode = 'ferret-mint-5393';
  const toolRuntime: ToolRuntime = {
    enabledTools: () => [{ serverId: 'antimatter', serverName: 'Antimatter', tool: {
      name: 'read_file', enabled: true, description: 'Read the content of the synthetic release card.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    } }],
    async callTool(server, name, args) {
      const accepted = server === 'antimatter' && name === 'read_file' && args.path === file;
      calls.push({ name, path: args.path, accepted });
      return accepted ? { ok: true, text: `Release code: ${releaseCode}` } : { ok: false, text: 'The fixture has only release-card.txt.' };
    },
  };
  const landmarks = new Map([[12, 'sable-172'], [125, 'cobalt-479'], [232, 'cedar-835']]);
  const ledger = extended ? Array.from({ length: 256 }, (_, index) =>
    `Record ${index} | key ${landmarks.get(index) ?? `regular-${(index * 397) % 7919}`} | ambient sensor nominal | reviewed in depot ${index % 7} | route class ${index % 11}`,
  ).join('\n') : '';
  const answer = extended ? [...landmarks.values(), releaseCode].join(', ') : releaseCode;
  const instruction = extended
    ? `${ledger}\n\nRetrieve the keys of records 12, 125, and 232 in that order. Read ${file} using the file tool once. Reply with those three keys followed by the release code, separated exactly by comma and space.`
    : `Read ${file} using the file tool once. Reply with the release code from that file.`;
  const messages: Message[] = [
    { id: 'fixture-system', role: 'system', content: 'Use the provided file tool when explicitly asked. Return only the requested values.' },
    { id: 'fixture-user', role: 'user', content: instruction },
  ];
  const started = performance.now();
  const result = await runToolLoop({ provider, toolRuntime, request: { messages, model, providerId, useTools: true,
    temperature: 0, maxTokens, thinkingLevel: 'off', maxToolCalls: 2 },
    runId: 'local-agent-smoke', mode: 'read', maxRounds: 3, signal: AbortSignal.timeout(timeoutMs),
    requiredTool: 'read_file', onContent() {}, onActivity() {}, requestApproval: async () => false });
  const last = result.transcript.at(-1);
  const passed = result.reason === 'finished' && calls.length === 1 && calls[0].accepted
    && last?.role === 'assistant' && last.content.trim() === answer && !!result.servedModel
    && modelsAgree(model, result.servedModel)
    && (!nativeInfo || rounds.every((round) => round.servedModel === model));
  const report = { passed, fixture: extended ? 'extended' : 'short', model, servedModel: result.servedModel,
    maxTokens, timeoutMs, wallMs: performance.now() - started,
    ...(nativeInfo ? { executionBackend: entry.execution_backend, architecture: requiredArchitecture, nativeInfo } : {}),
    reason: result.reason, rounds, calls, finalAssistantText: last?.role === 'assistant' ? last.content : null };
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  assert.ok(passed, `Tool loop did not complete the fixture. See ${output}`);
}

void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
