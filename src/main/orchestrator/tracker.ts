import { existsSync, readFileSync } from 'node:fs';
import type { ServiceConfig } from './config';
import { OrchestratorError, type BlockerRef, type Issue } from './types';

/**
 * Issue tracker integration (spec §11).
 *
 * The orchestrator only ever sees the normalized §4.1.1 issue, so swapping trackers is a matter
 * of writing one adapter. Linear is the tracker the spec documents; a file-backed tracker is
 * provided so the scheduler can be exercised without network access or an API token.
 */

export interface Tracker {
  /** §11.1.1 — issues in the configured active states. */
  fetchCandidateIssues(): Promise<Issue[]>;
  /** §11.1.2 — used by startup terminal cleanup. */
  fetchIssuesByStates(states: string[]): Promise<Issue[]>;
  /** §11.1.3 — current state per issue id, for reconciliation. */
  fetchIssueStatesByIds(ids: string[]): Promise<Map<string, string>>;
}

const asString = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;

/** §11.3 — priority is an integer or nothing; "2" and 2.7 are not priorities. */
const asPriority = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) ? value : null;

const asTimestamp = (value: unknown): number | null => {
  if (typeof value !== 'string') return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const asBlockers = (value: unknown): BlockerRef[] =>
  Array.isArray(value)
    ? value.map((entry) => {
        const record = (entry ?? {}) as Record<string, unknown>;
        return {
          id: asString(record.id),
          identifier: asString(record.identifier),
          state: asString(record.state),
        };
      })
    : [];

/**
 * §11.3 — normalize a raw tracker payload. Returns null when the record is missing any field
 * dispatch depends on (§8.2), so a malformed row is skipped rather than dispatched blindly.
 */
export function normalizeIssue(raw: unknown): Issue | null {
  const record = (raw ?? {}) as Record<string, unknown>;
  const id = asString(record.id);
  const identifier = asString(record.identifier);
  const title = asString(record.title);
  const state = asString(record.state);
  if (!id || !identifier || !title || !state) return null;

  return {
    id,
    identifier,
    title,
    description: asString(record.description),
    priority: asPriority(record.priority),
    state,
    branchName: asString(record.branchName ?? record.branch_name),
    url: asString(record.url),
    labels: Array.isArray(record.labels)
      ? record.labels.filter((label): label is string => typeof label === 'string').map((label) => label.toLowerCase())
      : [],
    blockedBy: asBlockers(record.blockedBy ?? record.blocked_by),
    createdAt: asTimestamp(record.createdAt ?? record.created_at),
    updatedAt: asTimestamp(record.updatedAt ?? record.updated_at),
  };
}

/**
 * A tracker backed by a JSON file holding an array of issue records. `tracker.endpoint` is the
 * path to that file. It is re-read on every call, so editing the file is the same as someone
 * moving a ticket — which makes the whole scheduler exercisable end to end with no network.
 */
class FileTracker implements Tracker {
  constructor(
    private readonly path: string,
    private readonly activeStates: string[]
  ) {}

  private readAll(): Issue[] {
    if (!existsSync(this.path)) {
      throw new OrchestratorError('missing_tracker_project_slug', `Issue file not found: ${this.path}`);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.path, 'utf8'));
    } catch (error) {
      throw new OrchestratorError('workflow_parse_error', `Issue file is not valid JSON: ${(error as Error).message}`);
    }

    const rows = Array.isArray(parsed) ? parsed : (parsed as { issues?: unknown[] })?.issues;
    if (!Array.isArray(rows)) {
      throw new OrchestratorError('workflow_parse_error', `Issue file must hold an array, or an object with "issues".`);
    }

    return rows.map(normalizeIssue).filter((issue): issue is Issue => issue !== null);
  }

  private matching(states: string[]): Issue[] {
    const wanted = new Set(states.map((state) => state.toLowerCase()));
    return this.readAll().filter((issue) => wanted.has(issue.state.toLowerCase()));
  }

  async fetchCandidateIssues(): Promise<Issue[]> {
    return this.matching(this.activeStates);
  }

  async fetchIssuesByStates(states: string[]): Promise<Issue[]> {
    return this.matching(states);
  }

  async fetchIssueStatesByIds(ids: string[]): Promise<Map<string, string>> {
    const wanted = new Set(ids);
    const states = new Map<string, string>();
    for (const issue of this.readAll()) {
      if (wanted.has(issue.id)) states.set(issue.id, issue.state);
    }
    return states;
  }
}

/**
 * §11.2 — the Linear adapter. Its queries are specified in detail, but none of it can be
 * exercised without a token, so it refuses clearly rather than shipping untested GraphQL that
 * looks like it works.
 */
class LinearTracker implements Tracker {
  constructor(private readonly config: ServiceConfig) {}

  private refuse(): never {
    throw new OrchestratorError(
      'missing_tracker_api_key',
      `The Linear tracker is not implemented yet. Set tracker.kind to "file" to run the orchestrator locally, ` +
        `or supply LINEAR_API_KEY and project_slug (endpoint ${this.config.tracker.endpoint}) once it lands.`
    );
  }

  async fetchCandidateIssues(): Promise<Issue[]> {
    this.refuse();
  }

  async fetchIssuesByStates(): Promise<Issue[]> {
    this.refuse();
  }

  async fetchIssueStatesByIds(): Promise<Map<string, string>> {
    this.refuse();
  }
}

/**
 * Trackers beyond the two the spec names. A kind registers itself rather than being added to a
 * switch here, so a feature that brings its own source of work — Snitch's fix pipeline is the
 * first — does not have to reach into the orchestrator to be dispatchable.
 */
const registry = new Map<string, (config: ServiceConfig) => Tracker>([
  [
    'file',
    (config) => {
      if (!config.tracker.endpoint) {
        throw new OrchestratorError('missing_tracker_project_slug', 'tracker.endpoint must be the path to the issue file.');
      }
      return new FileTracker(config.tracker.endpoint, config.tracker.activeStates);
    },
  ],
  ['linear', (config) => new LinearTracker(config)],
]);

export function registerTracker(kind: string, factory: (config: ServiceConfig) => Tracker): void {
  registry.set(kind.trim().toLowerCase(), factory);
}

export const isSupportedTrackerKind = (kind: string | null): boolean =>
  !!kind && registry.has(kind.trim().toLowerCase());

export function createTracker(config: ServiceConfig): Tracker {
  const factory = config.tracker.kind ? registry.get(config.tracker.kind) : undefined;
  if (!factory) {
    throw new OrchestratorError('unsupported_tracker_kind', `Unsupported tracker.kind: ${config.tracker.kind ?? '(none)'}`);
  }
  return factory(config);
}
