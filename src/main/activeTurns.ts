/**
 * Main-process ownership for interactive conversation turns.
 *
 * Renderer state is not authoritative: a reload can create a second renderer while the first
 * request is still unwinding. Keeping this registry beside the AbortControllers guarantees that
 * one conversation can never have two models appending to the same transcript and Carbon.
 */
export class ActiveTurns {
  private readonly byThread = new Map<string, string>();

  begin(threadId: string, runId: string): void {
    const active = this.byThread.get(threadId);
    if (active) {
      throw new Error(
        active === runId
          ? 'This turn is already running.'
          : 'This conversation already has a turn running. Stop it or wait for it to finish.'
      );
    }
    this.byThread.set(threadId, runId);
  }

  finish(threadId: string, runId: string): void {
    // An old finally block must never release a newer owner.
    if (this.byThread.get(threadId) === runId) this.byThread.delete(threadId);
  }

  runFor(threadId: string): string | null {
    return this.byThread.get(threadId) ?? null;
  }
}
