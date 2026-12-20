/** A typed human correction within an existing response, distinct from spoken guidance. */
export interface TypedGuidance {
  id: string;
  text: string;
  at: number;
  contentOffset: number;
  status: 'queued' | 'delivered' | 'undelivered' | 'replaced' | 'cancelled';
}

export const MAX_TYPED_GUIDANCE_NOTES = 256;
export const MAX_TYPED_GUIDANCE_CHARACTERS = 32 * 1024;
const statuses = new Set<TypedGuidance['status']>(['queued', 'delivered', 'undelivered', 'replaced', 'cancelled']);

export function validTypedGuidance(value: unknown): value is TypedGuidance {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entry = value as Partial<TypedGuidance>;
  return typeof entry.id === 'string' && /^[a-zA-Z\d_-]{1,100}$/.test(entry.id) &&
    typeof entry.text === 'string' && !!entry.text.trim() && entry.text.length <= MAX_TYPED_GUIDANCE_CHARACTERS &&
    typeof entry.at === 'number' && Number.isFinite(entry.at) && entry.at >= 0 &&
    typeof entry.contentOffset === 'number' && Number.isSafeInteger(entry.contentOffset) && entry.contentOffset >= 0 &&
    statuses.has(entry.status as TypedGuidance['status']);
}

/** Preserve accepted text/position; authoritative delivery may arrive after terminal cleanup. */
export function normalizeTypedGuidance(value: unknown): TypedGuidance[] {
  if (!Array.isArray(value)) return [];
  const entries = new Map<string, TypedGuidance>();
  for (const incoming of value) {
    if (!validTypedGuidance(incoming)) continue;
    const previous = entries.get(incoming.id);
    if (!previous) {
      if (entries.size < MAX_TYPED_GUIDANCE_NOTES) entries.set(incoming.id, { ...incoming });
      continue;
    }
    const status = previous.status === 'delivered' || incoming.status === 'delivered' ? 'delivered'
      : previous.status !== 'queued' ? previous.status : incoming.status;
    entries.set(incoming.id, { ...previous, status });
  }
  return [...entries.values()];
}

export function mergeTypedGuidance(existing: readonly TypedGuidance[], incoming: TypedGuidance | readonly TypedGuidance[]): TypedGuidance[] {
  return normalizeTypedGuidance([...existing, ...(Array.isArray(incoming) ? incoming : [incoming])]);
}

/** A restored queue is evidence of acceptance, never evidence the model received it. */
export function settleRestoredTypedGuidance(existing: readonly TypedGuidance[]): TypedGuidance[] {
  return normalizeTypedGuidance(existing).map(entry => entry.status === 'queued' ? { ...entry, status: 'undelivered' } : entry);
}

export function hasDeliveredTypedGuidance(message: { role?: string; meta?: { typedGuidance?: readonly TypedGuidance[] } }): boolean {
  return message.meta?.typedGuidance?.some(entry => validTypedGuidance(entry) && entry.status === 'delivered') === true;
}

export function typedGuidanceStatusLabel(status: TypedGuidance['status'], active: boolean): string {
  if (status === 'delivered') return 'Added to agent context';
  if (status === 'replaced') return 'Replaced before delivery';
  if (status === 'cancelled') return 'Cancelled before delivery';
  return status === 'queued' && active ? 'Queued for next step' : 'Delivery not confirmed';
}
