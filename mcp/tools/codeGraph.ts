/**
 * `explore_code`: one call that answers where a name is defined, what reaches it, and what it
 * reaches.
 *
 * The point of the tool is the call count, not the cleverness. Answering "who calls this" with
 * `search_text` costs a regex sweep, a page of matching lines, and then a `read_file` for each
 * candidate to see which matches are real; this returns the definition's own source, its callers
 * with the function each sits in, its resolved outgoing calls, and its importers, in one result
 * that a model does not have to follow up on.
 *
 * It is off unless the workspace has a code graph directory, and it never indexes a workspace
 * that has not opted in.
 */
import { codeGraphDir, codeGraphEnabled } from '../../src/api/codeGraph';
import { CodeGraphService } from '../codeGraph/service';
import type { ExploreResult } from '../codeGraph/service';
import type { Definition } from '../codeGraph/cache';
import { clip, num, str, type ToolDef } from '../types';

/** One service per workspace for the life of the process; each holds an open SQLite handle. */
const services = new Map<string, CodeGraphService>();

function serviceFor(workspace: string): CodeGraphService {
  const existing = services.get(workspace);
  if (existing) return existing;
  const service = new CodeGraphService({ workspace, home: codeGraphDir(workspace) });
  services.set(workspace, service);
  return service;
}

const OFF = 'The code graph is off for this workspace. Turn it on in Settings → Experimental, '
  + 'then ask again. Until then use search_text and read_file.';

const location = (definition: Definition): string =>
  `${definition.path}:${definition.startLine}${definition.endLine > definition.startLine ? `-${definition.endLine}` : ''}`;

function render(result: ExploreResult, service: CodeGraphService, refreshed: string): string {
  const lines: string[] = [];
  if (!result.definitions.length) {
    lines.push(`No definition of ${result.name} in this workspace.`);
    if (result.similar.length) {
      lines.push('', 'Names containing it:');
      for (const entry of result.similar) lines.push(`  ${entry.name}  ${entry.kind}  ${entry.path}`);
    }
    if (result.totals.callers) {
      lines.push('', `It is called in ${result.totals.callers} place(s) without being defined here, `
        + 'so it is likely imported from a package.');
    }
    lines.push('', refreshed);
    return lines.join('\n');
  }

  const primary = result.definitions[0];
  lines.push(`${result.name} — ${result.definitions.length === 1 ? '1 definition' : `${result.definitions.length} definitions`}`);
  for (const definition of result.definitions) {
    const marker = definition === primary ? '*' : ' ';
    lines.push(`${marker} ${definition.kind}${definition.exported ? ' (exported)' : ''}  ${location(definition)}`
      + `${definition.container ? `  in ${definition.container}` : ''}`);
  }

  const body = service.source(primary);
  if (body) {
    lines.push('', `--- ${location(primary)} ---`, body);
  }

  if (result.callers.length) {
    lines.push('', `CALLED BY (${result.callers.length}${result.totals.callers > result.callers.length ? ` of ${result.totals.callers}` : ''})`);
    for (const caller of result.callers) {
      lines.push(`  ${caller.path}:${caller.line}${caller.from ? `  in ${caller.from}` : ''}`);
    }
  } else {
    lines.push('', 'CALLED BY: nothing in this workspace calls it by name.');
  }

  if (result.callees.length) {
    lines.push('', 'CALLS');
    for (const callee of result.callees) {
      const where = callee.definedAt
        ? callee.definedAt
        : callee.via === 'unresolved' ? 'not defined in this workspace'
        : `${callee.candidates} same-named definitions, none imported here`;
      lines.push(`  ${callee.name.padEnd(28)} ${where}`);
    }
  }

  if (result.subtypes.length) {
    lines.push('', `EXTENDED OR IMPLEMENTED BY (${result.subtypes.length}${result.totals.subtypes > result.subtypes.length ? ` of ${result.totals.subtypes}` : ''})`);
    for (const edge of result.subtypes) {
      lines.push(`  ${edge.path}:${edge.line}${edge.from ? `  ${edge.from}` : ''}  (${edge.kind})`);
    }
  }

  if (result.dependents.length) {
    lines.push('', `IMPORTED BY (${result.dependents.length}${result.totals.dependents > result.dependents.length ? ` of ${result.totals.dependents}` : ''})`);
    for (const dependent of result.dependents) {
      lines.push(`  ${dependent.path}:${dependent.line}`
        + `${dependent.local !== result.name ? `  as ${dependent.local}` : ''}`);
    }
  }

  lines.push('', refreshed);
  return lines.join('\n');
}

export const codeGraphTools: ToolDef[] = [
  {
    name: 'explore_code',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      'Find where a name is defined and how it connects: its definition source, every place that '
      + 'calls it, what it calls, what extends it, and which files import it — in one call. '
      + 'Prefer this to search_text when you want a symbol rather than a string. '
      + 'TypeScript and TSX; resolution is by name and by the importing file\'s own imports.',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: str('The name to look up, spelled exactly, for example "insideWorkspace".'),
        path: str('Narrow to definitions whose path contains this, when a name is defined twice.'),
        limit: num('Maximum definitions and edges of each kind. Default 20, maximum 100.'),
      },
      required: ['symbol'],
    },
    async run(args, { workspace }) {
      if (!codeGraphEnabled(workspace)) return OFF;
      const symbol = String(args.symbol ?? '').trim();
      if (!symbol) throw new Error('Name the symbol to explore.');

      const service = serviceFor(workspace);
      // Levelling the index with the working tree is part of answering, not a separate step: an
      // answer about a file the person edited a moment ago has to be about the edited file.
      const summary = service.refresh();
      const refreshed = `index: ${summary.counts.files} files, ${summary.counts.symbols} symbols, `
        + `${summary.counts.references} references`
        + `${summary.scanned ? `; re-read ${summary.scanned} changed file(s)` : ''}`
        + ` (${summary.milliseconds}ms)`
        + `${summary.unstored ? `; ${summary.unstored} record(s) could not be stored` : ''}`;

      const result = service.explore(symbol, {
        path: args.path ? String(args.path) : undefined,
        limit: args.limit === undefined ? undefined : Number(args.limit),
      });
      return clip(render(result, service, refreshed));
    },
  },

  {
    name: 'code_graph_status',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      'Report what the code graph holds for this workspace and how long a refresh took. Use it to '
      + 'check the index is current before trusting a broad conclusion drawn from explore_code.',
    inputSchema: { type: 'object', properties: {} },
    async run(_args, { workspace }) {
      if (!codeGraphEnabled(workspace)) return OFF;
      const service = serviceFor(workspace);
      const summary = service.refresh();
      const status = service.status();
      return [
        `workspace: ${workspace}`,
        `store: ${status.backend}`,
        `extractor revision: ${status.extractor}`,
        `files: ${summary.counts.files}`,
        `symbols: ${summary.counts.symbols}`,
        `references: ${summary.counts.references}`,
        `imports: ${summary.counts.imports}`,
        `last refresh: ${summary.milliseconds}ms, ${summary.scanned} file(s) re-read, ${summary.removed} removed`,
        summary.unstored ? `unstored records: ${summary.unstored}` : 'every record stored',
      ].join('\n');
    },
  },
];

/** Closes open database handles; the server calls this when it is asked to exit. */
export function closeCodeGraph(): void {
  for (const service of services.values()) {
    try { service.close(); } catch { /* A handle already gone is not a shutdown failure. */ }
  }
  services.clear();
}
