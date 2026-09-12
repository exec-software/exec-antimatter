import { existsSync, readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { OrchestratorError, type WorkflowDefinition } from './types';

/**
 * The WORKFLOW.md loader (spec §5.1–5.2).
 *
 * WORKFLOW.md is the repository-owned policy file: YAML front matter for runtime settings, and
 * a Markdown body that is the per-issue prompt template. Keeping it in the repo is the point —
 * the prompt and the runtime settings version with the code they drive.
 */

const FRONT_MATTER_FENCE = '---';

export interface ParsedWorkflow extends WorkflowDefinition {
  /** Absolute path the definition was read from, for logs and file watching. */
  path: string;
}

/**
 * Splits front matter from body without a regex over the whole file, so a `---` inside the
 * prompt body cannot be mistaken for the closing fence.
 */
function split(source: string): { frontMatter: string | null; body: string } {
  // Tolerate a UTF-8 BOM and CRLF line endings; both are common in edited Markdown.
  const text = source.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');

  if (lines[0]?.trim() !== FRONT_MATTER_FENCE) return { frontMatter: null, body: text };

  const closing = lines.findIndex((line, index) => index > 0 && line.trim() === FRONT_MATTER_FENCE);
  if (closing === -1) {
    throw new OrchestratorError('workflow_parse_error', 'Front matter opened with --- but never closed.');
  }

  return {
    frontMatter: lines.slice(1, closing).join('\n'),
    body: lines.slice(closing + 1).join('\n'),
  };
}

/** §5.2 — parse a WORKFLOW.md that is already in memory. */
export function parseWorkflow(source: string): WorkflowDefinition {
  const { frontMatter, body } = split(source);

  if (frontMatter === null) {
    // No front matter: the whole file is the prompt and the config map is empty.
    return { config: {}, promptTemplate: body.trim() };
  }

  let parsed: unknown;
  try {
    parsed = load(frontMatter);
  } catch (error) {
    throw new OrchestratorError('workflow_parse_error', `Front matter is not valid YAML: ${(error as Error).message}`);
  }

  // An empty front matter block is legal and means "no config".
  if (parsed === null || parsed === undefined) return { config: {}, promptTemplate: body.trim() };

  if (typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new OrchestratorError(
      'workflow_front_matter_not_a_map',
      `Front matter must be a map, got ${Array.isArray(parsed) ? 'a list' : typeof parsed}.`
    );
  }

  return { config: parsed as Record<string, unknown>, promptTemplate: body.trim() };
}

/** §5.1 — read and parse the workflow file at `path`. */
export function loadWorkflow(path: string): ParsedWorkflow {
  if (!existsSync(path)) {
    throw new OrchestratorError('missing_workflow_file', `No workflow file at ${path}`);
  }

  let source: string;
  try {
    source = readFileSync(path, 'utf8');
  } catch (error) {
    throw new OrchestratorError('missing_workflow_file', `Cannot read ${path}: ${(error as Error).message}`);
  }

  return { ...parseWorkflow(source), path };
}

/**
 * §5.4 — the prompt body is a template over the issue. A deliberately small renderer: only
 * `{{ issue.field }}` and `{{ attempt }}`, with unknown variables failing rather than silently
 * expanding to nothing. A prompt that quietly loses the issue description is worse than one
 * that refuses to render.
 */
export function renderPrompt(template: string, issue: Record<string, unknown>, attempt: number | null): string {
  const scope: Record<string, unknown> = { issue, attempt };

  return template.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_match, expression: string) => {
    const parts = expression.split('.');
    let value: unknown = scope;

    for (const part of parts) {
      if (value === null || value === undefined || typeof value !== 'object' || !(part in (value as object))) {
        throw new OrchestratorError('template_render_error', `Unknown template variable: ${expression}`);
      }
      value = (value as Record<string, unknown>)[part];
    }

    if (value === null || value === undefined) return '';
    if (Array.isArray(value)) return value.join(', ');
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  });
}

/** §5.4 — used when the workflow body is empty. A read failure is an error, not this. */
export const FALLBACK_PROMPT = 'You are working on an issue from the tracker.';
