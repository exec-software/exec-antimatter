import type { ToolDefinition } from '../types';

type Schema = Record<string, unknown>;

const record = (value: unknown): Schema | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Schema : null;

// Legacy Beholdd validates every advertised schema before generation. The
// execution handlers still receive the original arguments and enforce bounds.
const removable = new Set([
  '$schema', '$id', '$comment', 'title', 'default', 'examples',
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum',
  'minItems', 'maxItems', 'minLength', 'maxLength',
]);
const passthrough = new Set(['type', 'description', 'required', 'additionalProperties']);

function coreSchema(schema: unknown): Schema | null {
  const source = record(schema);
  if (!source) return null;
  const entries: [string, unknown][] = [];
  let changed = false;
  for (const [key, value] of Object.entries(source)) {
    if (removable.has(key)) {
      changed = true;
      continue;
    }
    if (key === 'properties') {
      const properties = record(value);
      if (!properties) return null;
      const fields: [string, Schema][] = [];
      for (const [name, field] of Object.entries(properties)) {
        const projected = coreSchema(field);
        if (!projected) return null;
        changed ||= projected !== field;
        fields.push([name, projected]);
      }
      entries.push([key, Object.fromEntries(fields)]);
    } else if (key === 'items' || (key === 'additionalProperties' && typeof value !== 'boolean')) {
      const projected = coreSchema(value);
      if (!projected) return null;
      changed ||= projected !== value;
      entries.push([key, projected]);
    } else if (key === 'enum') {
      if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) return null;
      entries.push([key, value]);
    } else if (passthrough.has(key)) {
      entries.push([key, value]);
    } else {
      // References and compound schemas cannot be dropped without changing
      // the tool contract. Leave tools that rely on them out of this request.
      return null;
    }
  }
  return changed ? Object.fromEntries(entries) : source;
}

export function beholddCoreTools(tools: readonly ToolDefinition[]): {
  tools: readonly ToolDefinition[];
  omitted: ReadonlySet<string>;
} {
  const projected: ToolDefinition[] = [];
  const omitted = new Set<string>();
  for (const tool of tools) {
    const parameters = coreSchema(tool.function.parameters);
    if (parameters?.type === 'object') {
      projected.push(parameters === tool.function.parameters
        ? tool : { ...tool, function: { ...tool.function, parameters } });
    } else {
      omitted.add(tool.function.name);
    }
  }
  return {
    tools: projected.length === tools.length && projected.every((tool, index) => tool === tools[index])
      ? tools : projected,
    omitted,
  };
}

export function isBeholddSchemaRefusal(status: number, body: string): boolean {
  if (status !== 400) return false;
  try {
    const error = record(record(JSON.parse(body))?.error);
    return error?.param === 'tools' && error.type === 'invalid_request_error' &&
      error.code === 'invalid_request' && typeof error.message === 'string' &&
      /^parameters(?:[.][^:\r\n]+)?: unsupported JSON Schema keyword "[^"\r\n]+"$/.test(error.message);
  } catch {
    return false;
  }
}
