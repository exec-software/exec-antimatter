/** A permission menu belongs to the viewed conversation, never another background turn. */
export function accessRunForConversation(
  viewedThreadId: string | null,
  runningThreadId: string | null,
  runId: string | null
): string | null {
  return viewedThreadId && viewedThreadId === runningThreadId ? runId : null;
}
