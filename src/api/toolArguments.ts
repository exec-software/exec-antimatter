import type { ToolCall } from './types';

export type InvalidToolArgumentReason = 'invalid_json' | 'output_limit';

/** Private transport argument understood only by Antimatter's bundled write_file implementation. */
export const CREATE_ONLY_TOOL_ARGUMENT = '_antimatter_create_only';

/** Function-call arguments are always one JSON object, never a scalar, array, or null. */
export function isToolArgumentObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Tool-call arguments are replayed as JSON on every later request. Keeping a truncated fragment
 * there makes an otherwise recovered turn poison its history forever, so invalid text is replaced
 * with a small, explicit JSON sentinel. The original call's result still contains the useful
 * error or salvage explanation.
 */
export function normalizedToolArguments(
  raw: string,
  reason: InvalidToolArgumentReason = 'invalid_json'
): string {
  const candidate = raw.trim() || '{}';
  try {
    const parsed: unknown = JSON.parse(candidate);
    if (isToolArgumentObject(parsed)) return candidate;
  } catch {
    // The sentinel below is also used for valid JSON whose top level is not an argument object.
  }
  return JSON.stringify({
    _antimatter: {
      invalidToolArguments: true,
      reason,
      originalCharacters: raw.length,
    },
  });
}

/** A history-safe copy; the raw call remains available to the executor for salvage. */
export function toolCallForHistory(call: ToolCall, reason?: InvalidToolArgumentReason): ToolCall {
  const args = normalizedToolArguments(call.function.arguments, reason);
  return args === call.function.arguments
    ? call
    : { ...call, function: { ...call.function, arguments: args } };
}
