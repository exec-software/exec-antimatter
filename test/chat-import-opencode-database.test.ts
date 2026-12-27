import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { readOpenCodeDatabase } from '../src/main/chatImports/opencodeDatabase';
import { parseChatImport } from '../src/main/chatImports/parsers';

const SESSION_COLUMNS = 'id TEXT PRIMARY KEY, parent_id TEXT, title TEXT, time_created INTEGER, time_updated INTEGER, revert TEXT';
const V1 = `CREATE TABLE session (${SESSION_COLUMNS});
  CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT);
  CREATE TABLE part (id TEXT PRIMARY KEY, session_id TEXT, message_id TEXT, data TEXT);`;
const V2 = `CREATE TABLE session_v2 (${SESSION_COLUMNS});
  CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, data TEXT);`;
const V2_PARTS = 'CREATE TABLE session_part (message_id TEXT, session_id TEXT, ordinal INTEGER, type TEXT, data TEXT);';

function database(t: TestContext, setup: (db: DatabaseSync) => void): string {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), 'opencode-import-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'opencode.db');
  const db = new DatabaseSync(path);
  try { setup(db); } finally { db.close(); }
  return path;
}

function addLegacy(db: DatabaseSync, id: string, content: string, updated = 3000): void {
  db.prepare('INSERT INTO session VALUES (?, NULL, ?, 500, ?, NULL)').run(id, 'Legacy session', updated);
  db.prepare('INSERT INTO message VALUES (?, ?, 1000, ?)').run(`msg_user_${id}`, id, JSON.stringify({ role: 'user', system: 'private-system' }));
  db.prepare('INSERT INTO message VALUES (?, ?, 2000, ?)').run(`msg_answer_${id}`, id, JSON.stringify({ role: 'assistant', parentID: `msg_user_${id}` }));
  const part = db.prepare('INSERT INTO part VALUES (?, ?, ?, ?)');
  part.run(`prt_prompt_${id}`, id, `msg_user_${id}`, JSON.stringify({ type: 'text', text: 'Prompt' }));
  part.run(`prt_answer_${id}`, id, `msg_answer_${id}`, JSON.stringify({ type: 'text', text: content }));
  part.run(`prt_file_${id}`, id, `msg_answer_${id}`, JSON.stringify({ type: 'file', mime: 'image/png', url: 'data:private-file' }));
}

function addCurrent(db: DatabaseSync, inline: unknown[]): void {
  db.exec(`INSERT INTO session_v2 VALUES ('ses_current', NULL, 'Current session', 500, 3000, NULL);`);
  const message = db.prepare(`INSERT INTO session_message VALUES (?, 'ses_current', ?, ?, ?, ?)`);
  message.run('msg_user', 'user', 1, 1000, JSON.stringify({ text: 'Current prompt', files: [{ mime: 'image/png', uri: 'private-media-reference' }] }));
  message.run('msg_assistant', 'assistant', 2, 2000, JSON.stringify({ credentialID: 'private-credential', content: inline }));
}

function parsed(file: { content: string; name: string }) {
  return parseChatImport(file.content, file.name).conversations[0];
}

test('OpenCode legacy SQLite uses export identities and reads only transcript data', async (t) => {
  const path = database(t, (db) => {
    db.exec(`${V1} CREATE TABLE credential (value TEXT); INSERT INTO credential VALUES ('fixture-credential');`);
    addLegacy(db, 'ses_legacy', 'Legacy answer');
  });
  const before = readFileSync(path);
  const result = await readOpenCodeDatabase(path);
  assert.deepEqual(readFileSync(path), before);
  assert.equal(result.sessions.length, 1);
  assert.deepEqual(result.warnings, []);
  assert.doesNotMatch(result.sessions[0].content, /fixture-credential|private-system|private-file/);
  const record = parsed(result.sessions[0]);
  assert.equal(record.source, 'opencode');
  assert.equal(record.format, 'opencode-export');
  assert.equal(record.externalId, 'ses_legacy');
  assert.equal(record.title, 'Legacy session');
  assert.equal(record.messages[0].content, 'Prompt');
  assert.match(record.messages[1].content, /^Legacy answer\n\n\[Imported image omitted/);
});

test('OpenCode current SQLite prefers its projection and preserves split and inline part order', async (t) => {
  const path = database(t, (db) => {
    db.exec(V1 + V2 + V2_PARTS);
    addLegacy(db, 'ses_current', 'Duplicate legacy answer', 3500);
    addLegacy(db, 'ses_legacy_only', 'Separate legacy answer');
    addCurrent(db, [{ type: 'text', text: 'Inline answer', native: 'private-provider-state' }]);
    const part = db.prepare(`INSERT INTO session_part VALUES ('msg_assistant', 'ses_current', ?, ?, ?)`);
    part.run(1, 'tool', JSON.stringify({ id: 'call_fixture', name: 'fixture', state: {
      status: 'completed', input: { fixture: true }, content: [
        { type: 'text', text: 'Tool answer' }, { type: 'file', mime: 'image/png', uri: 'private-tool-file' },
      ],
    } }));
    part.run(0, 'text', JSON.stringify({ type: 'text', text: 'Projected answer' }));
    db.exec(`INSERT INTO session_message VALUES ('msg_config', 'ses_current', 'system', 3, 2300, '{"text":"private-config"}');`);
  });
  const result = await readOpenCodeDatabase(path);
  assert.equal(result.sessions.length, 2);
  assert.match(result.warnings.join(' '), /control messages/);
  const current = result.sessions.find((session) => session.name === 'ses_current.json')!;
  assert.doesNotMatch(current.content, /Duplicate legacy answer|private-/);
  const [prompt, answer] = parsed(current).messages;
  assert.match(prompt.content, /^Current prompt\n\n\[Imported image omitted/);
  assert.equal(answer.content, 'Projected answer\n\nInline answer');
  assert.equal(answer.meta.tools?.[0].callId, 'call_fixture');
  assert.equal(answer.meta.tools?.[0].contentOffset, 'Projected answer'.length);
  assert.match(answer.meta.tools?.[0].result ?? '', /Tool answer.*\n.*tool attachment omitted/);
});

test('OpenCode inline-only SQLite skips unresolved reverts and oversized rows', async (t) => {
  const path = database(t, (db) => {
    db.exec(V2);
    addCurrent(db, [{ type: 'text', text: 'Inline only' }]);
    db.exec(`INSERT INTO session_v2 VALUES ('ses_reverted', NULL, 'Reverted', 500, 4000, '{}');
      INSERT INTO session_v2 VALUES ('ses_oversized', NULL, 'Oversized', 500, 4000, NULL);
      INSERT INTO session_message VALUES ('msg_oversized', 'ses_oversized', 'user', 1, 1000, hex(zeroblob(4194305)));`);
  });
  const result = await readOpenCodeDatabase(path);
  assert.deepEqual(result.sessions.map((session) => session.name), ['ses_current.json']);
  assert.equal(parsed(result.sessions[0]).messages[1].content, 'Inline only');
  assert.match(result.warnings.join(' '), /unresolved OpenCode revert/);
  assert.match(result.warnings.join(' '), /oversized/);
});

test('OpenCode local reader rejects links and layouts without ordinary session tables', async (t) => {
  const path = database(t, (db) => {
    db.exec(`CREATE TABLE fake_sessions (id TEXT);
      CREATE VIEW session AS SELECT id FROM fake_sessions;
      CREATE TABLE message (id TEXT);
      CREATE TABLE part (id TEXT);`);
  });
  await assert.rejects(readOpenCodeDatabase(path), /Unsupported OpenCode database layout/);
  if (process.platform !== 'win32') {
    const link = `${path}.linked`;
    symlinkSync(path, link);
    await assert.rejects(readOpenCodeDatabase(link), /regular OpenCode database file/);
    symlinkSync(path, `${path}-wal`);
    await assert.rejects(readOpenCodeDatabase(path), /regular OpenCode database file/);
  }
});

test('OpenCode local reader includes committed WAL rows while the fixture is open for writing', async (t) => {
  const path = database(t, (db) => db.exec(V1));
  const writer = new DatabaseSync(path);
  try {
    writer.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0');
    addLegacy(writer, 'ses_committed', 'Only in WAL');
    writer.exec('BEGIN');
    addLegacy(writer, 'ses_uncommitted', 'Uncommitted fixture');
    const before = [readFileSync(path), readFileSync(`${path}-wal`)];
    const result = await readOpenCodeDatabase(path);
    assert.deepEqual(result.sessions.map((session) => session.name), ['ses_committed.json']);
    assert.match(parsed(result.sessions[0]).messages[1].content, /^Only in WAL/);
    assert.deepEqual([readFileSync(path), readFileSync(`${path}-wal`)], before);
  } finally {
    writer.close();
  }
});

test('OpenCode database scanning yields and can be cancelled between sessions', async (t) => {
  const path = database(t, (db) => {
    db.exec(V1);
    addLegacy(db, 'ses_first', 'First');
    addLegacy(db, 'ses_second', 'Second');
  });
  const cancelled = new Error('fixture cancelled');
  let checks = 0;
  await assert.rejects(readOpenCodeDatabase(path, () => { if (++checks === 3) throw cancelled; }), (error) => error === cancelled);
  assert.equal((await readOpenCodeDatabase(path)).sessions.length, 2);
});
