import { MODEL_RUNTIME_PROFILE_LIMITS as LIMITS } from '../api/modelRuntimeProfiles';
import { isLocalRuntimeBinding, validateLocalRuntimeSettings, type LocalRuntimeBinding, type LocalRuntimeSettings, type LocalRuntimeServiceManager } from './localRuntimeService';

/**
 * Runtime profiles for a model held by a beholdd router, rather than by a llama-server of its own.
 *
 * **Why this exists instead of reusing the systemd path.** `localRuntimeService` assumes the unit
 * IS a llama-server: it binds by parsing `--ctx-size`/`--parallel` out of the unit's argv, and
 * applies a profile by writing those flags into a drop-in. beholdd's `ExecStart` is
 * `beholdd --port 6767` — it carries no such flags, its own `/props` answers with `n_ctx: 0` and
 * no slot count, and its argument parser ends in `other => { eprintln!(...); usage() }` where
 * `usage()` diverges. So injecting `--ctx-size` into its unit would not reconfigure beholdd; it
 * would stop beholdd from starting at all. A per-model window and slot count are beholdd's own
 * state, so they have to be asked of beholdd.
 *
 * It also reaches engines the drop-in path never could: a beholdd on another box has no systemd
 * unit here to rewrite, and an HTTP call does not care which machine answers.
 *
 * Requires beholdd v10+, which added `GET`/`PUT /v1/models/:id/runtime`. An older one 404s, and
 * `discover` then returns null so the card reports no support rather than appearing to work.
 */
export interface BeholddRuntimeBinding {
  version: 1;
  /** Discriminates this from a `LocalRuntimeBinding`, which has no `kind`. */
  kind: 'beholdd';
  sourceId: string;
  model: string;
  endpoint: string;
  baseline: LocalRuntimeSettings;
}

export type RuntimeBinding = LocalRuntimeBinding | BeholddRuntimeBinding;

export interface RuntimeDiscoveryInput {
  sourceId: string;
  baseUrl: string;
  model: string;
  /** Beholdd rejects an unauthenticated read of a model's allocation. */
  apiKey?: string;
  /** The source's declared kind; `beholdd` is what makes this path worth trying at all. */
  kind?: string;
}

export function isBeholddRuntimeBinding(value: unknown): value is BeholddRuntimeBinding {
  if (!value || typeof value !== 'object') return false;
  const v = value as BeholddRuntimeBinding;
  try {
    if (v.version !== 1 || v.kind !== 'beholdd') return false;
    if (typeof v.sourceId !== 'string' || !v.sourceId || v.sourceId.length > 256) return false;
    if (typeof v.model !== 'string' || !v.model || v.model.length > 512) return false;
    if (address(v.endpoint) !== v.endpoint) return false;
    validateLocalRuntimeSettings(v.baseline);
    return true;
  } catch { return false; }
}

/** Normalised so a saved binding and a live source compare equal despite `/v1` or a trailing slash. */
export function address(value: string): string {
  const url = new URL(value);
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
  return `${url.origin}${url.pathname.replace(/\/v1\/?$/, '').replace(/\/$/, '')}`;
}

/**
 * A reload is minutes in the worst case: beholdd evicts the model, waits for the driver to hand
 * the memory back, re-reads the weights, and reallocates the whole KV cache before it answers.
 * Measured here at 17–20 s with the checkpoint still in page cache and ~3 min cold, so the
 * ceiling is set well above both. A profile switch that times out client-side while the server
 * is mid-reload is the worst outcome available — the engine would finish in a state the caller
 * has already given up on — so this waits rather than guesses.
 */
const APPLY_TIMEOUT_MS = 30 * 60_000;
const READ_TIMEOUT_MS = 15_000;

interface RuntimeReply {
  ok?: boolean;
  context?: number;
  slots?: number;
  baseline?: { context?: number; slots?: number };
  error?: string;
  observed?: { context?: number; slots?: number } | null;
  hint?: string;
}

export interface BeholddRuntimeServiceOptions {
  busy(sourceId: string): boolean | string;
  /** Test seam. Returns the parsed body and the HTTP status; it must not throw for a 4xx. */
  request?(input: { url: string; method: 'GET' | 'PUT'; apiKey?: string; body?: unknown; timeoutMs: number }):
    Promise<{ status: number; body: unknown }>;
}

export class BeholddRuntimeService {
  constructor(private readonly options: BeholddRuntimeServiceOptions) {}

  private async call(binding: { endpoint: string; model: string }, method: 'GET' | 'PUT', apiKey: string | undefined, body: unknown, timeoutMs: number) {
    const url = `${address(binding.endpoint)}/v1/models/${encodeURIComponent(binding.model)}/runtime`;
    if (this.options.request) return this.options.request({ url, method, apiKey, body, timeoutMs });
    const response = await fetch(url, {
      method,
      headers: { ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    // A non-JSON body is not an error here: the status is what decides, and a parse failure must
    // read as "this endpoint is not beholdd's" rather than crash the capture.
    const parsed = await response.json().catch(() => null);
    return { status: response.status, body: parsed as unknown };
  }

  /** The api key is not persisted in the binding. It belongs to the source's configuration, which
   *  the user can rotate; a copy frozen into a saved profile record would silently go stale, and
   *  storing a credential in the profile store is a cost with no benefit. */
  private keys = new Map<string, string | undefined>();

  remember(sourceId: string, apiKey: string | undefined): void {
    this.keys.set(sourceId, apiKey);
  }

  async discover(input: RuntimeDiscoveryInput): Promise<BeholddRuntimeBinding | null> {
    // Only attempt this for a source that says it is beholdd. Probing every local source would
    // put an unexpected request on engines that are not beholdd and cannot answer it.
    if (input.kind !== 'beholdd') return null;
    this.remember(input.sourceId, input.apiKey);
    let reply: { status: number; body: unknown };
    try {
      reply = await this.call({ endpoint: input.baseUrl, model: input.model }, 'GET', input.apiKey, undefined, READ_TIMEOUT_MS);
    } catch { return null; }
    // 404 is the honest answer from a beholdd older than v10, and from one that does not hold
    // this model. Either way there is nothing to bind.
    if (reply.status !== 200) return null;
    const body = reply.body as RuntimeReply | null;
    if (!body || body.ok !== true) return null;
    const baseline = settingsFrom(body.baseline?.context, body.baseline?.slots);
    if (!baseline) return null;
    return { version: 1, kind: 'beholdd', sourceId: input.sourceId, model: input.model, endpoint: address(input.baseUrl), baseline };
  }

  async inspect(binding: BeholddRuntimeBinding): Promise<LocalRuntimeSettings> {
    const reply = await this.call(binding, 'GET', this.keys.get(binding.sourceId), undefined, READ_TIMEOUT_MS);
    if (reply.status !== 200) throw new Error(`The engine would not report this model’s allocation (HTTP ${reply.status}).`);
    const body = reply.body as RuntimeReply | null;
    const settings = body?.ok === true ? settingsFrom(body.context, body.slots) : null;
    if (!settings) throw new Error('The engine’s reported allocation could not be read.');
    return settings;
  }

  // `async`, so a rejected profile arrives as a rejected promise rather than a synchronous throw.
  // Both validation failures below are the likeliest errors this method has, and a caller that
  // reaches for `.catch()` would miss them entirely if they were thrown on the way in.
  async apply(binding: BeholddRuntimeBinding, settings: LocalRuntimeSettings): Promise<LocalRuntimeSettings> {
    const wanted = validateLocalRuntimeSettings(settings);
    // beholdd owns one allocation per model and chooses the weights file from its own config, so
    // a profile that re-points `-m` has no meaning here. Refusing is better than applying the
    // window and slots while silently dropping the quantization the profile asked for.
    if (wanted.modelPath) throw new Error('Switching quantization is not available for a model served through beholdd; its weights file comes from beholdd’s own configuration.');
    return this.send(binding, { context: wanted.contextTokens, slots: wanted.parallel });
  }

  restore(binding: BeholddRuntimeBinding): Promise<LocalRuntimeSettings> {
    // Clearing the override, not re-sending the baseline's numbers, so beholdd goes back to
    // whatever its config.yaml says now rather than to what it said when this was captured.
    return this.send(binding, { restore: true });
  }

  private async send(binding: BeholddRuntimeBinding, body: unknown): Promise<LocalRuntimeSettings> {
    const busy = this.options.busy(binding.sourceId);
    if (busy) throw new Error(typeof busy === 'string' ? busy : 'This engine is busy. Wait for its current work to finish.');
    const reply = await this.call(binding, 'PUT', this.keys.get(binding.sourceId), body, APPLY_TIMEOUT_MS);
    const parsed = reply.body as RuntimeReply | null;
    if (reply.status !== 200 || parsed?.ok !== true) {
      // beholdd verifies against llama.cpp's own /slots before answering, so its failure text is
      // the most specific account available; surface it rather than a generic HTTP code. When the
      // engine did not come back at all it says so in `observed: null`, which is worth passing on
      // because it means a failed load rather than a wrong number.
      const detail = parsed?.error ?? `HTTP ${reply.status}`;
      const extra = parsed && 'observed' in parsed && parsed.observed === null ? ' The engine did not come back up; its log holds the spawn that failed.' : '';
      throw new Error(`The engine did not take this profile: ${detail}.${extra}`);
    }
    const settings = settingsFrom(parsed.context, parsed.slots);
    // beholdd only answers ok:true once llama.cpp has confirmed the allocation, so this should be
    // unreachable — but a reply we cannot parse must not be reported as a verified result.
    if (!settings) throw new Error('The engine accepted this profile but did not report what it applied.');
    return settings;
  }
}

function settingsFrom(context: unknown, slots: unknown): LocalRuntimeSettings | null {
  if (!Number.isSafeInteger(context) || !Number.isSafeInteger(slots)) return null;
  const candidate = { contextTokens: context as number, parallel: slots as number };
  // Bounded by the same limits as the systemd path. An engine reporting something outside them is
  // reported as unreadable rather than written into a profile the store would later reject.
  if (candidate.contextTokens < LIMITS.minContextTokens || candidate.contextTokens > LIMITS.maxContextTokens) return null;
  if (candidate.parallel < 1 || candidate.parallel > LIMITS.maxParallel) return null;
  if (candidate.contextTokens * candidate.parallel > LIMITS.maxTotalContextTokens) return null;
  return candidate;
}

/**
 * Sends each binding to the service that understands it.
 *
 * `discover` tries beholdd first and falls back to the systemd path, because the two are not
 * mutually exclusive in principle and a beholdd source is the narrower, cheaper test: it is
 * skipped outright unless the source declares itself beholdd.
 */
export class RuntimeServiceRouter {
  constructor(
    private readonly local: Pick<LocalRuntimeServiceManager, 'discover' | 'inspect' | 'apply' | 'restore'>,
    private readonly beholdd: BeholddRuntimeService,
  ) {}

  async discover(input: RuntimeDiscoveryInput): Promise<RuntimeBinding | null> {
    const viaBeholdd = await this.beholdd.discover(input);
    if (viaBeholdd) return viaBeholdd;
    return this.local.discover({ sourceId: input.sourceId, baseUrl: input.baseUrl, model: input.model });
  }

  inspect(binding: RuntimeBinding): Promise<LocalRuntimeSettings> {
    return isBeholddRuntimeBinding(binding) ? this.beholdd.inspect(binding) : this.local.inspect(binding);
  }

  apply(binding: RuntimeBinding, settings: LocalRuntimeSettings): Promise<LocalRuntimeSettings> {
    return isBeholddRuntimeBinding(binding) ? this.beholdd.apply(binding, settings) : this.local.apply(binding, settings);
  }

  restore(binding: RuntimeBinding): Promise<LocalRuntimeSettings> {
    return isBeholddRuntimeBinding(binding) ? this.beholdd.restore(binding) : this.local.restore(binding);
  }
}

/** Either shape, for the one validation point the profile store has. */
export function isRuntimeBinding(value: unknown): value is RuntimeBinding {
  return isBeholddRuntimeBinding(value) || isLocalRuntimeBinding(value);
}
