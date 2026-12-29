import { lstatSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import type { DatabaseSync, StatementSync } from 'node:sqlite';

const MiB = 1024 * 1024;
const MAX_SESSIONS = 200;
const MAX_SESSION_BYTES = 32 * MiB;
const MAX_BATCH_BYTES = 64 * MiB;
const MAX_ROW_BYTES = 8 * MiB;
const MAX_RECORDS = 100_000;
const MAX_MESSAGES = 20_000;

type Row = Record<string, unknown>;
type ImportFile = { name: string; content: string };
type SessionExport = { info: Row; messages: MessageExport[] };
type MessageExport = { info: Row; parts: Row[]; inline?: unknown[] };
type Budget = { records: number; bytes: number };
type CancelCheck = () => void;

class SessionError extends Error {}
class BatchLimitError extends Error {}

// Only the ordinary session, message and part tables from OpenCode's known v1 and v2 layouts.
// v2.0 stores assistant content inline. Later versions may also project parts into session_part.
const SESSION_COLUMNS = `CASE WHEN octet_length(id) <= 1024 THEN id END AS id,
  CASE WHEN octet_length(parent_id) <= 1024 THEN parent_id END AS parent_id,
  CASE WHEN octet_length(title) <= 8192 THEN title END AS title,
  time_created, time_updated, revert IS NOT NULL AS has_revert`;
const MESSAGE_COLUMNS = `CASE WHEN octet_length(id) <= 1024 THEN id END AS id, time_created`;
const PART_MESSAGE = `CASE WHEN octet_length(message_id) <= 1024 THEN message_id END AS message_id`;
const SESSION_ORDER = 'ORDER BY sessions.time_updated DESC, sessions.id LIMIT ?';
const SCHEMA = {
  v1: {
    sessions: `SELECT ${SESSION_COLUMNS} FROM main.session AS sessions ${SESSION_ORDER}`,
    unmigrated: `SELECT ${SESSION_COLUMNS} FROM main.session AS sessions
      WHERE NOT EXISTS (SELECT 1 FROM main.session_v2 AS current WHERE current.id = sessions.id) ${SESSION_ORDER}`,
    messages: `SELECT ${MESSAGE_COLUMNS}, CASE WHEN octet_length(data) <= ? THEN data END AS data
      FROM main.message AS messages WHERE session_id = ? ORDER BY messages.time_created, messages.id LIMIT ?`,
    parts: `SELECT CASE WHEN octet_length(id) <= 1024 THEN id END AS id, ${PART_MESSAGE},
      CASE WHEN octet_length(data) <= ? THEN data END AS data
      FROM main.part AS parts WHERE session_id = ? ORDER BY parts.message_id, parts.id LIMIT ?`,
  },
  v2: {
    sessions: `SELECT ${SESSION_COLUMNS} FROM main.session_v2 AS sessions ${SESSION_ORDER}`,
    messages: `SELECT ${MESSAGE_COLUMNS}, CASE WHEN octet_length(type) <= 64 THEN type END AS type,
      CASE WHEN octet_length(data) <= ? THEN data END AS data
      FROM main.session_message WHERE session_id = ? ORDER BY seq LIMIT ?`,
    parts: `SELECT ${PART_MESSAGE}, CASE WHEN octet_length(type) <= 64 THEN type END AS type,
      CASE WHEN octet_length(data) <= ? THEN data END AS data
      FROM main.session_part AS parts WHERE session_id = ? ORDER BY parts.message_id, parts.ordinal LIMIT ?`,
  },
} as const;

type SchemaVersion = keyof typeof SCHEMA;

function object(value: unknown): Row | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Row : undefined;
}

function identifier(value: unknown, prefix: string): string {
  if (typeof value !== 'string' || !value.startsWith(prefix) || value.length > 256 || !/^[a-z0-9_-]+$/i.test(value)) {
    throw new SessionError('invalid session, message, or part identifier');
  }
  return value;
}

function timestamp(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 8.64e15) {
    throw new SessionError('invalid timestamp');
  }
  return value;
}

function assertLocalFile(file: string, optional = false): void {
  try {
    if (!lstatSync(file).isFile() || resolve(realpathSync(file)) !== file) {
      throw new Error('Choose a regular OpenCode database file and directory without links.');
    }
  } catch (error) {
    if (!optional || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

async function readRows(
  statement: StatementSync, sessionID: string, max: number, budget: Budget, sessionBudget: Budget,
  checkCancelled: CancelCheck, accept: (row: Row, data: Row) => void,
): Promise<void> {
  let count = 0;
  for (const row of statement.iterate(MAX_ROW_BYTES, sessionID, max + 1)) {
    if (++budget.records > MAX_RECORDS) throw new BatchLimitError();
    if (++count > max || ++sessionBudget.records > MAX_RECORDS) throw new SessionError('too many transcript records');
    if (budget.records % 128 === 0) {
      await setImmediate();
      checkCancelled();
    }
    if (typeof row.data !== 'string') throw new SessionError('an oversized or invalid transcript record');
    const bytes = Buffer.byteLength(row.data);
    budget.bytes += bytes;
    sessionBudget.bytes += bytes;
    if (budget.bytes > MAX_BATCH_BYTES) throw new BatchLimitError();
    if (sessionBudget.bytes > MAX_SESSION_BYTES) throw new SessionError('transcript exceeds 32 MiB');
    let data: Row | undefined;
    try { data = object(JSON.parse(row.data)); } catch { /* A malformed row is handled below. */ }
    if (!data) throw new SessionError('invalid transcript data');
    accept(row, data);
  }
}

function attachment(value: unknown): Row {
  const mime = object(value)?.mime;
  return { type: 'file', mime: typeof mime === 'string' && mime.length <= 256 ? mime : 'application/octet-stream', url: '' };
}

function toolOutput(items: unknown): { output: string; attachments: Row[] } {
  const content = (Array.isArray(items) ? items : []).map(object);
  return {
    output: content.flatMap((item) => item?.type === 'text' && typeof item.text === 'string' ? [item.text] : []).join('\n'),
    attachments: content.filter((item) => item?.type === 'file').map(attachment),
  };
}

function convertPart(part: Row, version: SchemaVersion): Row {
  if (part.type === 'text') return { type: 'text', text: part.text, synthetic: part.synthetic, ignored: part.ignored };
  if (part.type === 'file') return attachment(part);
  if (part.type !== 'tool') return { type: part.type };
  const state = object(part.state);
  if (!state) throw new SessionError('an invalid tool record');
  if (version === 'v1') {
    const metadata = object(state.metadata);
    return { type: 'tool', callID: part.callID, tool: part.tool, state: {
      status: state.status, input: state.input, output: state.output, error: state.error,
      time: { compacted: object(state.time)?.compacted },
      metadata: { interrupted: metadata?.interrupted, output: metadata?.output },
      attachments: Array.isArray(state.attachments) ? state.attachments.map(attachment) : state.attachments,
    } };
  }
  const status = state.status === 'streaming' ? 'pending' : state.status;
  const historical: Row = { status, input: status === 'pending' ? {} : state.input };
  if (status === 'completed') {
    if (!Array.isArray(state.content) || !state.content.length) throw new SessionError('a completed tool has no stored result');
    Object.assign(historical, toolOutput(state.content));
  } else if (status === 'error') {
    const message = object(state.error)?.message;
    if (typeof message !== 'string') throw new SessionError('a failed tool has no stored error');
    const partial = toolOutput(state.content).output;
    historical.error = message;
    if (partial) historical.metadata = { interrupted: true, output: partial };
  }
  return { type: 'tool', callID: part.id, tool: part.name, state: historical };
}

function pushPart(message: MessageExport, part: Row, id = `prt_db_${message.info.id}_${message.parts.length}`): void {
  message.parts.push({ ...part, id, messageID: message.info.id, sessionID: message.info.sessionID });
}

async function readSession(
  version: SchemaVersion, row: Row, id: string, messages: StatementSync, parts: StatementSync | undefined,
  budget: Budget, checkCancelled: CancelCheck, warnings: Set<string>,
): Promise<SessionExport> {
  if (row.has_revert) throw new SessionError('unresolved OpenCode revert');
  const info = {
    id, title: typeof row.title === 'string' && row.title.length ? row.title : 'OpenCode session',
    time: { created: timestamp(row.time_created), updated: timestamp(row.time_updated) },
    ...(row.parent_id === null ? {} : { parentID: identifier(row.parent_id, 'ses') }),
  };
  const byId = new Map<string, MessageExport>();
  const sessionBudget = { records: 0, bytes: 0 };
  let userID: string | undefined;
  let lastAnswer: MessageExport | undefined;
  await readRows(messages, id, MAX_MESSAGES, budget, sessionBudget, checkCancelled, (message, data) => {
    const role = version === 'v1' ? data.role : message.type;
    if (role !== 'user' && role !== 'assistant') {
      if (version === 'v1') throw new SessionError('an unsupported message role');
      if (role === 'idle') {
        if (lastAnswer && (data.outcome === 'failed' || data.outcome === 'interrupted')) lastAnswer.info.error = true;
        lastAnswer = undefined;
      } else {
        warnings.add('OpenCode control messages such as agent changes and compaction were omitted from database imports.');
      }
      return;
    }
    const messageID = identifier(message.id, 'msg');
    if (byId.has(messageID)) throw new SessionError('duplicate message identifier');
    const entry: MessageExport = {
      info: { id: messageID, sessionID: id, role, time: { created: timestamp(message.time_created) } }, parts: [],
    };
    if (role === 'user') {
      userID = messageID;
      if (version === 'v2') {
        pushPart(entry, { type: 'text', text: data.text });
        for (const file of Array.isArray(data.files) ? data.files : []) pushPart(entry, attachment(file));
      }
    } else if (version === 'v1') {
      entry.info.parentID = data.parentID;
      entry.info.summary = data.summary;
      if (data.error !== undefined) entry.info.error = true;
    } else {
      if (!userID) throw new SessionError('an assistant reply has no preceding user message');
      entry.info.parentID = userID;
      if (data.error !== undefined) entry.info.error = true;
      if (data.content !== undefined && !Array.isArray(data.content)) throw new SessionError('invalid inline assistant content');
      entry.inline = data.content as unknown[] | undefined;
      lastAnswer = entry;
    }
    byId.set(messageID, entry);
  });
  if (parts) await readRows(parts, id, MAX_RECORDS, budget, sessionBudget, checkCancelled, (part, data) => {
    const message = byId.get(identifier(part.message_id, 'msg'));
    if (!message) throw new SessionError('a part has no matching message');
    const fields = version === 'v1' ? data : { ...data, type: part.type };
    const partID = version === 'v1' ? identifier(part.id, 'prt') : undefined;
    pushPart(message, convertPart(fields, version), partID);
  });
  const transcript = Array.from(byId.values());
  for (const message of transcript) {
    for (const raw of message.inline ?? []) {
      if (++budget.records > MAX_RECORDS) throw new BatchLimitError();
      if (++sessionBudget.records > MAX_RECORDS) throw new SessionError('too many transcript parts');
      if (budget.records % 128 === 0) {
        await setImmediate();
        checkCancelled();
      }
      const part = object(raw);
      if (!part) throw new SessionError('invalid inline transcript part');
      pushPart(message, convertPart(part, 'v2'));
    }
    delete message.inline;
  }
  return { info, messages: transcript };
}

/** Read a bounded snapshot without invoking OpenCode or accessing its configuration, event or credential tables. */
export async function readOpenCodeDatabase(filePath: string, checkCancelled: CancelCheck = () => {}): Promise<{
  sessions: ImportFile[]; warnings: string[];
}> {
  const { DatabaseSync } = await import('node:sqlite').catch(() => { throw new Error('This runtime cannot read SQLite. Import session JSON exports instead.'); });
  checkCancelled();
  const path = resolve(filePath);
  assertLocalFile(path);
  assertLocalFile(`${path}-wal`, true);
  assertLocalFile(`${path}-shm`, true);
  assertLocalFile(`${path}-journal`, true);
  const db: DatabaseSync = new DatabaseSync(path, { readOnly: true, allowExtension: false });
  const sessions: ImportFile[] = [];
  const warnings = new Set<string>();
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
    const tables = new Map(db.prepare(`SELECT name, type FROM pragma_table_list WHERE schema = 'main' AND name IN
      ('session', 'message', 'part', 'session_v2', 'session_message', 'session_part')`).all().map(({ name, type }) => [name, type]));
    const v1 = ['session', 'message', 'part'].every((name) => tables.get(name) === 'table');
    const v2 = ['session_v2', 'session_message'].every((name) => tables.get(name) === 'table') &&
      (!tables.has('session_part') || tables.get('session_part') === 'table');
    if (!v1 && !v2) throw new Error('Unsupported OpenCode database layout. Import session JSON exports instead.');
    if (!v2 && tables.has('session_v2')) warnings.add('The newer OpenCode tables were unsupported. Only legacy sessions were scanned.');
    const candidates: { row: Row; version: SchemaVersion }[] = [];
    for (const version of ['v2', 'v1'] as const) {
      if (!(version === 'v2' ? v2 : v1)) continue;
      const sql = version === 'v1' && v2 ? SCHEMA.v1.unmigrated : SCHEMA[version].sessions;
      for (const row of db.prepare(sql).all(MAX_SESSIONS + 1)) candidates.push({ row, version });
    }
    candidates.sort((a, b) => Number(b.row.time_updated) - Number(a.row.time_updated));
    if (candidates.length > MAX_SESSIONS) warnings.add(`Only the ${MAX_SESSIONS} most recently updated OpenCode sessions were scanned. Use session JSON exports for older chats.`);
    const statements = {
      v1: v1 ? { messages: db.prepare(SCHEMA.v1.messages), parts: db.prepare(SCHEMA.v1.parts) } : undefined,
      v2: v2 ? { messages: db.prepare(SCHEMA.v2.messages), parts: tables.has('session_part') ? db.prepare(SCHEMA.v2.parts) : undefined } : undefined,
    };
    const budget = { records: 0, bytes: 0 };
    let outputBytes = 0;
    let skipped = 0;
    for (const { row, version } of candidates.slice(0, MAX_SESSIONS)) {
      await setImmediate();
      checkCancelled();
      try {
        const id = identifier(row.id, 'ses');
        const { messages, parts } = statements[version]!;
        const snapshot = await readSession(version, row, id, messages, parts, budget, checkCancelled, warnings);
        if (snapshot.messages.length === 0) continue;
        const content = JSON.stringify(snapshot);
        const bytes = Buffer.byteLength(content);
        if (bytes > MAX_SESSION_BYTES) throw new SessionError('transcript exceeds 32 MiB');
        if (outputBytes + bytes > MAX_BATCH_BYTES) throw new BatchLimitError();
        outputBytes += bytes;
        sessions.push({ name: `${id}.json`, content });
      } catch (error) {
        if (error instanceof BatchLimitError) {
          warnings.add('The OpenCode database import reached its batch limit. Use session JSON exports to import additional chats.');
          break;
        }
        if (!(error instanceof SessionError)) throw error;
        skipped++;
        if (skipped <= 12) warnings.add(`OpenCode session ${skipped} skipped during scan (${error.message}). Use a complete session JSON export if available.`);
      }
    }
    if (skipped > 12) warnings.add(`${skipped - 12} additional OpenCode sessions were skipped.`);
    return { sessions, warnings: Array.from(warnings) };
  } finally {
    db.close();
  }
}
