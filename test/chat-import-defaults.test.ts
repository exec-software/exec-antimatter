import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { CHAT_IMPORT_LABELS } from '../src/api/chatImports';
import { defaultChatLocations, findDefaultChatFiles } from '../src/main/chatImports/defaults';
import { ChatImportService } from '../src/main/chatImports/service';
import * as conversations from '../src/main/conversations';

const sessionId = 'aabbccdd-0011-4233-8455-aabbccddeeff';
const linkedSession = 'beefccdd-0011-4233-8455-aabbccddeeff';
const at = '2026-12-01T12:00:00Z';
const antigravityTranscript = (root: string, id: string) => join(root, id, '.system_generated', 'logs', 'transcript.jsonl');
const question = JSON.stringify({ type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: at, content: 'Synthetic prompt.' });
const answer = JSON.stringify({ type: 'PLANNER_RESPONSE', source: 'MODEL', created_at: at, content: 'Synthetic response.' });
const checkCancelled = () => {};

function fixture(t: TestContext) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'antimatter-import-defaults-')));
  const home = join(directory, 'home');
  mkdirSync(home);
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const write = (path: string, content = question) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    return path;
  };
  return { directory, home, write };
}

test('Antigravity default discovery stays inside the transcript layout and skips linked roots, branches and files', async (t) => {
  const { directory, home, write } = fixture(t);
  const locations = defaultChatLocations('antigravity', home, {});
  const [app, cli, ide] = locations.map(({ path }) => path);
  const expected = write(antigravityTranscript(app, sessionId));
  write(join(app, sessionId, 'transcript.jsonl'));
  write(join(app, sessionId, '.system_generated', 'logs', 'other.jsonl'));
  write(antigravityTranscript(app, 'not-a-session-id'));
  const outside = join(directory, 'outside');
  const privateTranscript = write(antigravityTranscript(outside, sessionId));
  symlinkSync(join(outside, sessionId), join(app, linkedSession), 'junction');

  const link = antigravityTranscript(cli, linkedSession);
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(privateTranscript, link, 'file');
  mkdirSync(dirname(ide), { recursive: true });
  symlinkSync(outside, ide, 'junction');

  const discovered = await findDefaultChatFiles('antigravity', locations, checkCancelled);
  assert.deepEqual(discovered, { files: [{ path: expected, externalId: sessionId }], databases: [], warnings: [] });
});

test('a linked ancestor of a displayed default location does not widen the scan', async (t) => {
  const { directory, home, write } = fixture(t);
  const outside = join(directory, 'outside');
  write(join(outside, 'projects', 'workspace', 'agent-transcripts', sessionId, `${sessionId}.jsonl`));
  symlinkSync(outside, join(home, '.cursor'), 'junction');
  const discovered = await findDefaultChatFiles('cursor', defaultChatLocations('cursor', home, {}), checkCancelled);
  assert.deepEqual(discovered, { files: [], databases: [], warnings: [] });
});

test('Cursor and Gemini CLI default discovery follows only supported transcript paths', async (t) => {
  const { directory, home, write } = fixture(t);
  const locations = defaultChatLocations('cursor', home, {});
  const cursor = locations[0].path;
  const nested = write(join(cursor, 'workspace', 'agent-transcripts', sessionId, `${sessionId.toUpperCase()}.JSONL`));
  const flat = write(join(cursor, 'workspace', 'agent-transcripts', `${linkedSession}.jsonl`));
  write(join(cursor, '.hidden', 'agent-transcripts', 'do-not-read.jsonl'));
  write(join(cursor, 'workspace', 'other', 'do-not-read.jsonl'));
  write(join(cursor, 'workspace', 'agent-transcripts', 'nested', 'too-deep', 'do-not-read.jsonl'));
  assert.deepEqual((await findDefaultChatFiles('cursor', locations, checkCancelled)).files.sort((left, right) => left.path.localeCompare(right.path)),
    [{ path: nested, externalId: sessionId }, { path: flat, externalId: linkedSession }].sort((left, right) => left.path.localeCompare(right.path)));

  const configuredHome = join(directory, 'configured');
  const geminiLocations = defaultChatLocations('gemini', home, { GEMINI_CLI_HOME: configuredHome });
  const gemini = geminiLocations[0].path;
  const expect = [write(join(gemini, 'workspace', 'chats', 'session-a.jsonl')), write(join(gemini, 'workspace', 'chats', 'session-b.json'))];
  write(join(gemini, 'workspace', 'chats', 'credentials.json'));
  write(join(gemini, 'workspace', 'session-outside-chats.json'));
  write(join(home, '.gemini', 'tmp', 'workspace', 'chats', 'session-in-overridden-home.json'));
  assert.deepEqual((await findDefaultChatFiles('gemini', geminiLocations, checkCancelled)).files.map(({ path }) => path).sort(), expect.sort());
});

test('the default OpenCode path discovers the single intended database', async (t) => {
  const { directory, home, write } = fixture(t);
  const data = join(directory, 'data');
  const expected = write(join(data, 'opencode', 'opencode.db'), 'database-path fixture');
  write(join(data, 'opencode', 'auth.json'));
  write(join(data, 'opencode', 'other.db'));
  write(join(data, 'opencode', 'opencode.db-wal'));
  write(join(home, '.local', 'share', 'opencode', 'opencode.db'));
  const locations = defaultChatLocations('opencode', home, { XDG_DATA_HOME: data });
  assert.deepEqual(await findDefaultChatFiles('opencode', locations, checkCancelled), { files: [], databases: [expected], warnings: [] });
});

test('default import de-duplicates a native chat across editions and after the same transcript grows', async (t) => {
  const { directory, home, write } = fixture(t);
  const locations = defaultChatLocations('antigravity', home, {});
  const original = write(antigravityTranscript(locations[0].path, sessionId));
  const mirror = write(antigravityTranscript(locations[1].path, sessionId));
  const previous = conversations.location();
  conversations.useStorePath(join(directory, 'isolated-conversation-store.json'));
  const service = new ChatImportService({
    origins: () => conversations.snapshot().threads.flatMap(({ importedFrom }) => importedFrom ? [importedFrom] : []),
    import: conversations.importThreads,
  });
  t.after(() => { service.discard(1); conversations.useStorePath(previous); });

  const first = await service.prepareDefaults(1, 'antigravity', locations);
  assert.equal(first.fileCount, 2);
  assert.equal(first.candidates.length, 1);
  assert.equal(first.candidates[0].alreadyImported, false);
  assert.match(first.warnings.join(' '), /duplicate session/);
  assert.equal(conversations.snapshot().threads.length, 0);
  const result = service.commit(1, { batchId: first.batchId, ids: first.candidates.map(({ id }) => id), projectId: 'test-project' });
  assert.equal(result.importedThreadIds.length, 1);
  assert.equal(result.skipped, 0);
  const persisted = conversations.snapshot();
  assert.equal(persisted.threads[0].importedFrom?.externalId, sessionId);
  assert.equal(persisted.threads[0].messages[0].meta.sourceName, `Imported ${CHAT_IMPORT_LABELS.antigravity} history`);

  // A second import of the session retains the original copy rather than producing a duplicate.
  const updated = `${question}\n${answer}`;
  write(original, updated);
  rmSync(mirror);
  const second = await service.prepareDefaults(1, 'antigravity', locations);
  assert.equal(second.candidates.length, 1);
  assert.equal(second.candidates[0].alreadyImported, true);
  assert.equal(second.candidates[0].messageCount, 2);
  assert.deepEqual(service.commit(1, { batchId: second.batchId, ids: second.candidates.map(({ id }) => id), projectId: 'test-project' }),
    { importedThreadIds: [], skipped: 1 });
  assert.deepEqual(conversations.snapshot(), persisted);
  assert.equal(readFileSync(original, 'utf8'), updated);
});
