import {
  IMPULSE_ACTION_ORDER,
  type ImpulseAction,
  type ImpulseDecision,
  type ImpulseDeliberation,
} from '../../api/impulse';

/**
 * The one prompt in this feature, and the one piece of parsing.
 *
 * Kept away from the loop because it is the part most likely to be rewritten repeatedly, and
 * because a prompt that lives in a function with no I/O can be asserted against. Everything the
 * model sees is assembled here from scratch on every tick: there is no accumulating conversation,
 * no history beyond a fixed window of the journal, and no growing tool list. That gives a stable
 * prefix, which is the only thing keeping the prompt cache useful across a day of ticks.
 *
 * The brief is written to make `sleep` easy to choose. This matters more than anything else in
 * the file. A model asked "what do you want to do?" will find something, every time, because
 * answering "nothing" reads as failing the task — and a loop whose null action is unreachable is
 * not a loop with free initiative, it is a loop that has to produce output on a timer. So the
 * instruction says plainly that most ticks should end in nothing, and the journal is shown partly
 * so the model can see its own recent decisions and notice when it is repeating itself.
 */

const BRIEF = `You are the impulse loop of a local assistant called Antimatter, running on the user's own machine.

Nobody has asked you anything. You woke because something changed. Your job is to decide what, if anything, is worth doing about it — then stop.

How to decide:
- Doing nothing is the normal, correct answer. Most of the time nothing here needs you. Choosing "sleep" is a real decision and is never a failure.
- Only "act" when there is concrete, bounded work a background agent could finish without asking anyone a question. Nobody is watching; nothing can be confirmed with the user mid-run.
- Only "speak" when a person would genuinely want to be interrupted right now by this. A notification they did not need costs more than one they never got. If it can wait until they next say something, it can wait.
- Use "note" to write a line in your own journal and carry a concern forward without bothering anyone. This is the right choice for something you want to keep track of but cannot usefully act on yet.
- Look at the recent journal. If you have already considered this and decided to let it be, let it be. Repeating yourself is the failure mode to avoid.

Reply with one JSON object and nothing else:
{
  "action": "sleep" | "note" | "act" | "speak",
  "reason": "one short line, always — including for sleep",
  "consumed": ["impulse.key", ...],
  "concerns": [{ "text": "one line worth carrying forward", "weight": 0.0-1.0 }],
  "resolved": ["concern-id", ...],
  "title": "short task title, only for act",
  "prompt": "what the agent should do, only for act",
  "message": "what to say, only for speak"
}

"consumed" lists the impulse keys your decision settles. A consumed key goes quiet for a while, so consume what you have dealt with — including what you have deliberately decided to ignore — and leave the rest.`;

const drivesBlock = (request: ImpulseDeliberation): string =>
  request.drives
    .map((reading) => `${reading.id}: ${reading.level.toFixed(2)}`)
    .join('  ');

const impulsesBlock = (request: ImpulseDeliberation): string =>
  request.impulses
    .map((impulse) => {
      const detail = impulse.detail
        ? ` (${Object.entries(impulse.detail)
            .map(([name, value]) => `${name}=${String(value)}`)
            .join(', ')})`
        : '';
      return `- [${impulse.key}] ${impulse.summary}${detail} — weight ${impulse.weight.toFixed(2)}`;
    })
    .join('\n');

const concernsBlock = (request: ImpulseDeliberation): string =>
  request.workingSet.length
    ? request.workingSet
        .map((concern) => `- ${concern.text} (id ${concern.id}, weight ${concern.weight.toFixed(2)}, seen ${concern.visits}×)`)
        .join('\n')
    : '- nothing carried forward';

const journalBlock = (request: ImpulseDeliberation): string =>
  request.recent.length
    ? request.recent
        .map((entry) => {
          const when = Math.max(0, Math.round((request.at - entry.at) / 60_000));
          return `- ${when}m ago: ${entry.action} — ${entry.reason}`;
        })
        .join('\n')
    : '- nothing yet';

/** The full text the gate model is asked. One system brief, one user block. */
export function composeDeliberation(request: ImpulseDeliberation): { system: string; user: string } {
  const clock = new Date(request.at);
  return {
    system: BRIEF,
    user: [
      `Local time: ${clock.toLocaleString()}`,
      '',
      `Drives: ${drivesBlock(request)}`,
      `Permitted actions: ${request.permitted.join(', ')}`,
      '',
      'What woke you:',
      impulsesBlock(request),
      '',
      'What you are carrying:',
      concernsBlock(request),
      '',
      'Your recent decisions:',
      journalBlock(request),
      '',
      'Decide. One JSON object.',
    ].join('\n'),
  };
}

/**
 * Finds the decision in whatever the model actually sent.
 *
 * Scanning from the last `{` backwards rather than taking the first one, because a reasoning model
 * narrates: the reply routinely contains an example object, a rejected draft, or a sentence with
 * a brace in it before the answer. The last balanced object is the one it settled on. A reply
 * with no object at all is not an error worth failing a tick over — it is a model that has said
 * nothing useful, which is `sleep`.
 */
function extractObject(reply: string): unknown {
  const text = reply.replace(/<\/?think>/g, ' ');
  for (let start = text.lastIndexOf('{'); start >= 0; start = text.lastIndexOf('{', start - 1)) {
    let depth = 0;
    let quoted = false;
    let escaped = false;
    for (let index = start; index < text.length; index++) {
      const character = text[index];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (character === '\\') {
        escaped = true;
        continue;
      }
      if (character === '"') quoted = !quoted;
      if (quoted) continue;
      if (character === '{') depth++;
      else if (character === '}') {
        depth--;
        if (depth === 0) {
          try {
            const parsed = JSON.parse(text.slice(start, index + 1));
            if (parsed && typeof parsed === 'object' && 'action' in parsed) return parsed;
          } catch {
            // Not valid JSON: keep walking back to an earlier brace.
          }
          break;
        }
      }
    }
  }
  return null;
}

const line = (value: unknown, max: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.replace(/\s+/g, ' ').trim().slice(0, max);
  return trimmed || undefined;
};

const keyList = (value: unknown, max: number): string[] =>
  Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, max)
    : [];

/**
 * Turns a reply into a decision, clamped to what is permitted.
 *
 * The clamp is downward along `IMPULSE_ACTION_ORDER` and both the asked-for action and the granted
 * one are returned, because the journal records both. A loop that silently downgraded a verdict
 * would be indistinguishable from one whose model had stopped asking for anything.
 */
export function parseDecision(
  reply: string,
  permitted: readonly ImpulseAction[]
): { decision: ImpulseDecision; intended: ImpulseAction } {
  const parsed = extractObject(reply) as Partial<ImpulseDecision> | null;
  const asked = IMPULSE_ACTION_ORDER.includes(parsed?.action as ImpulseAction)
    ? (parsed!.action as ImpulseAction)
    : 'sleep';

  const allowed = permitted.length ? permitted : (['sleep'] as ImpulseAction[]);
  const action = allowed.includes(asked)
    ? asked
    : // The next lowest action that is permitted. `sleep` is always in the list.
      [...IMPULSE_ACTION_ORDER]
        .slice(0, IMPULSE_ACTION_ORDER.indexOf(asked))
        .reverse()
        .find((candidate) => allowed.includes(candidate)) ?? 'sleep';

  const reason =
    line(parsed?.reason, 400) ??
    (parsed ? 'No reason given.' : 'The reply contained no decision.');

  const decision: ImpulseDecision = {
    action,
    reason: action === asked ? reason : `${reason} (asked to ${asked}; not permitted)`,
    consumed: keyList(parsed?.consumed, 16),
    concerns: Array.isArray(parsed?.concerns)
      ? parsed!.concerns!
          .map((concern) => ({
            text: line((concern as { text?: unknown })?.text, 300) ?? '',
            weight: Math.min(1, Math.max(0, Number((concern as { weight?: unknown })?.weight) || 0.6)),
          }))
          .filter((concern) => concern.text)
          .slice(0, 6)
      : [],
    resolved: keyList(parsed?.resolved, 16),
  };

  if (action === 'act') {
    decision.title = line(parsed?.title, 120) ?? 'Impulse work';
    decision.prompt = line(parsed?.prompt, 4000);
    if (parsed?.agentId) decision.agentId = line(parsed.agentId, 120);
  }
  if (action === 'speak') decision.message = line(parsed?.message, 2000);

  return { decision, intended: asked };
}
