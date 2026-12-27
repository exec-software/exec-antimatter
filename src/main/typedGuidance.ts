import { randomUUID } from 'node:crypto';
import { MAX_TYPED_GUIDANCE_CHARACTERS, MAX_TYPED_GUIDANCE_NOTES, type TypedGuidance } from '../api/typedGuidance';

/** One editable pending note, with durable receipts for every replacement and outcome. */
export class TypedGuidanceQueue {
  private notes: TypedGuidance[] = [];
  private queued: TypedGuidance | null = null;
  private taken: TypedGuidance[] = [];

  enqueue(text: string, contentOffset: number, accept?: (changes: TypedGuidance[]) => void, clientId?: string): TypedGuidance[] {
    const clean = typeof text === 'string' ? text.trim() : '';
    if (!clean) throw new Error('Type a steering note before sending.');
    if (clean.length > MAX_TYPED_GUIDANCE_CHARACTERS) throw new Error('Steering notes must be no longer than 32,768 characters.');
    if (!Number.isSafeInteger(contentOffset) || contentOffset < 0) throw new Error('Invalid steering position.');
    // Clicking Steer now promotes the same accepted note; it does not create another receipt.
    if (this.queued?.text === clean && (!clientId || this.queued.id === clientId)) {
      const unchanged = [{ ...this.queued }]; accept?.(unchanged);
      return unchanged;
    }
    if (this.notes.length >= MAX_TYPED_GUIDANCE_NOTES) throw new Error('This response has reached its steering-note limit. Stop it and send a new message.');
    if (clientId && this.notes.some(note => note.id === clientId)) throw new Error('That steering note has already been used.');
    const changes: TypedGuidance[] = [];
    if (this.queued) changes.push({ ...this.queued, status: 'replaced' });
    const entry: TypedGuidance = { id: clientId ?? randomUUID(), text: clean, at: Date.now(), contentOffset, status: 'queued' };
    changes.push({ ...entry });
    // A rejected durable write must leave the old pending note intact and the new one unsent.
    accept?.(changes.map(change => ({ ...change })));
    if (this.queued) this.update(this.queued, 'replaced');
    this.notes.push(entry); this.queued = entry;
    return changes;
  }

  pending(): boolean { return this.queued !== null; }

  matches(id: string, text: string): boolean { return this.queued?.id === id && this.queued.text === text.trim(); }

  take(): string | null {
    const entry = this.queued;
    if (!entry) return null;
    this.queued = null; this.taken.push(entry);
    return entry.text;
  }

  delivered(): TypedGuidance[] {
    const changes = this.taken.map(entry => this.update(entry, 'delivered'));
    this.taken = [];
    return changes;
  }

  cancel(expectedId?: string, accept?: (changes: TypedGuidance[]) => void): TypedGuidance[] {
    if (!this.queued || (expectedId && this.queued.id !== expectedId)) return [];
    accept?.([{ ...this.queued, status: 'cancelled' }]);
    const changes = [this.update(this.queued, 'cancelled')]; this.queued = null;
    return changes;
  }

  finish(): TypedGuidance[] {
    const pending = this.queued ? [...this.taken, this.queued] : this.taken;
    this.queued = null; this.taken = [];
    return pending.map(entry => this.update(entry, 'undelivered'));
  }

  private update(entry: TypedGuidance, status: TypedGuidance['status']): TypedGuidance {
    entry.status = status;
    return { ...entry };
  }
}
