import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import type { ConversationWorkspaceBinding } from '../api/conversationWorkspace';
import * as conversations from './conversations';
import { writePrivateFileAtomic } from './privateState';

const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 8 * 1024 * 1024;

interface HostOptions {
  discoveryDirectory?: string;
  defaultWorkspace(): ConversationWorkspaceBinding;
  canWrite(threadId: string | null): boolean;
}

class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function send(response: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'Cache-Control': 'no-store',
    'Connection': 'close',
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
}

function failure(response: ServerResponse, status: number, message: string): void {
  send(response, status, { error: { message } });
}

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const type = request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/json') throw new RequestError(415, 'Expected a JSON request.');
  if (Number(request.headers['content-length']) > MAX_BODY_BYTES) throw new RequestError(413, 'Chat turn is too large.');
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new RequestError(413, 'Chat turn is too large.');
    chunks.push(chunk);
  }
  let body: unknown;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new RequestError(400, 'Invalid JSON request.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestError(400, 'Expected a JSON object.');
  return body as Record<string, unknown>;
}

function turnFromBody({ user, assistant, interrupted, model }: Record<string, unknown>): conversations.ParticleTurn {
  if (typeof user !== 'string' || !user.trim() || typeof assistant !== 'string' || (!assistant && interrupted !== true)) {
    throw new RequestError(400, 'A chat turn needs a user message and an assistant reply or interruption.');
  }
  if (interrupted !== undefined && typeof interrupted !== 'boolean') throw new RequestError(400, 'Invalid interruption status.');
  if (model !== undefined && (typeof model !== 'string' || model.length > 512 || /[\u0000-\u001f\u007f]/.test(model))) {
    throw new RequestError(400, 'Invalid model identifier.');
  }
  return { user, assistant, interrupted, model: model?.trim() || undefined };
}

function decodeThreadId(encoded: string): string {
  let id: string;
  try { id = decodeURIComponent(encoded); } catch { throw new RequestError(400, 'Invalid conversation identifier.'); }
  if (!id.trim() || id.length > 256 || /[\u0000-\u001f]/.test(id)) throw new RequestError(400, 'Invalid conversation identifier.');
  return id;
}

async function route(request: IncomingMessage, response: ServerResponse, options: HostOptions): Promise<void> {
  const path = request.url ?? '';
  if (path === '/v1/chats' && request.method === 'GET') {
    send(response, 200, conversations.particleChats());
    return;
  }
  const thread = /^\/v1\/chats\/([^/?#]+)(\/turn)?$/.exec(path);
  if (thread && !thread[2] && request.method === 'GET') {
    send(response, 200, conversations.particleChat(decodeThreadId(thread[1])));
    return;
  }
  if (request.method !== 'POST' || (path !== '/v1/chats' && !thread?.[2])) throw new RequestError(404, 'Unknown chat history route.');

  const threadId = thread ? decodeThreadId(thread[1]) : null;
  const body = await readBody(request);
  const turn = turnFromBody(body);
  if (!options.canWrite(threadId)) throw new RequestError(409, 'Antimatter is busy or this conversation already has an active turn.');
  // Keep the check and commit synchronous so neither a paired device nor the desktop can start a turn between them.
  if (threadId) {
    const { revision } = body;
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) throw new RequestError(400, 'Invalid conversation revision.');
    send(response, 200, conversations.appendParticleTurn(threadId, revision, turn));
    return;
  }
  const title = body.title === undefined
    ? turn.user.trim().replace(/\s+/g, ' ').slice(0, 240).replace(/[\uD800-\uDBFF]$/, '')
    : body.title;
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 240) throw new RequestError(400, 'Invalid conversation title.');
  send(response, 201, conversations.createParticleChat(title, turn, options.defaultWorkspace()));
}

function sendError(response: ServerResponse, error: unknown): void {
  if (response.destroyed) return;
  if (error instanceof RequestError) failure(response, error.status, error.message);
  else if (error instanceof conversations.ConversationNotFoundError) failure(response, 404, 'Conversation not found.');
  else if (error instanceof conversations.RevisionConflictError || error instanceof conversations.ParticleConversationCapacityError) {
    failure(response, 409, error.message);
  } else {
    console.warn('[particle-history] request failed:', error);
    failure(response, 500, 'Antimatter could not process this chat history request.');
  }
}

/** The main process remains the single writer. The short-lived token stays in owner-only app state. */
export async function startParticleHistory(options: HostOptions): Promise<{ stop(): void }> {
  const token = randomBytes(32).toString('hex');
  const authorization = Buffer.from(`Bearer ${token}`);
  const descriptor = join(options.discoveryDirectory ?? dirname(conversations.location()), 'particle-history.json');
  let port: number;
  const server = createServer({ headersTimeout: 5_000, requestTimeout: 15_000, connectionsCheckingInterval: 2_000 }, (request, response) => {
    const received = Buffer.from(request.headers.authorization ?? '');
    if (request.headers.origin || request.headers.host !== `${HOST}:${port}` ||
        received.length !== authorization.length || !timingSafeEqual(received, authorization)) {
      failure(response, 401, 'Particle must connect through the local Antimatter history file.');
      return;
    }
    void route(request, response, options).catch((error: unknown) => sendError(response, error));
  });
  server.maxConnections = 16;
  const close = () => {
    server.close();
    server.closeAllConnections();
  };
  let contents: string;
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, HOST, () => {
        server.off('error', reject);
        resolve();
      });
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('History listener has no TCP address.');
    port = address.port;
    contents = `${JSON.stringify({ version: 1, port, token })}\n`;
    writePrivateFileAtomic(descriptor, contents);
  } catch (error) {
    close();
    throw error;
  }
  const stop = () => {
    close();
    try {
      if (readFileSync(descriptor, 'utf8') === contents) rmSync(descriptor, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[particle-history] could not clean up discovery:', error);
    }
  };
  server.once('error', (error) => {
    console.warn('[particle-history] listener failed:', error);
    stop();
  });
  return { stop };
}
