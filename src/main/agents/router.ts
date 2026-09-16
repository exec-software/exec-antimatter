import type { StreamingProvider } from '../toolLoop';
import * as registry from './registry';
import type { AgentDefinition } from './types';

/**
 * The router: deciding which agent a piece of work belongs to.
 *
 * The main model does the deciding, because the question is about meaning — "regenerate the
 * title art" belongs to an asset agent and "why is this test flaky" does not, and no keyword
 * table gets that right for long. But routing must never be the thing that fails: if the model
 * is unreachable, slow, or answers with prose instead of JSON, we score the catalogue by hand
 * and carry on. A mediocre choice is recoverable; a dispatch that never happens is not.
 *
 * There are two callers, and they want different things. The Agents panel's route button was
 * pressed by someone who wants an agent, so it always gets one. A chat turn already has a home —
 * the chat, which holds every tool — so for a chat turn "nobody" is a legitimate answer, and for
 * most turns the right one.
 */

export interface Routed {
  agentId: string;
  agentName: string;
  title: string;
  /** Why this agent, in one line. Shown in the task list so a wrong route is obvious. */
  why: string;
  /** True when the fallback scorer decided rather than the model. */
  guessed: boolean;
}

/** What a chat turn should do: go to an agent, or stay in the chat, and why. */
export type Delegation = { kind: 'agent'; routed: Routed } | { kind: 'chat'; why: string };

export interface RouteDeps {
  provider: StreamingProvider;
  providerId: string;
  model: string;
}

/** What a piece of work has to be able to do, as the router judges it. */
export type Need = 'edit' | 'run';

/** Tools that change files. An agent with none of them cannot make or change code. */
const EDITORS = new Set(['write_file', 'edit_file', 'coding_write_file', 'coding_edit_file', 'coding_apply_patch']);
const RUNNERS = new Set(['run_command', 'coding_run_command']);

/**
 * Whether an agent can do what the work needs. Only full access counts: a run is unattended, so
 * under "ask" every change is refused for want of anyone to approve it. An empty allowlist means
 * every tool the policy allows; otherwise the allowlist has to contain one.
 */
export function canDo(agent: AgentDefinition, need: Need): boolean {
  if (agent.access !== 'full') return false;
  if (!agent.tools.length) return true;
  const wanted = need === 'edit' ? EDITORS : RUNNERS;
  return agent.tools.some((tool) => wanted.has(tool));
}

/**
 * Short enough to spend on every dispatch, specific enough to choose between near neighbours.
 *
 * The tools and the round budget ride along with the description because they are facts a route
 * has to respect. "Implement a GIMP clone and run it" once went to the Shell runner, whose
 * description says "builds" and whose three tools cannot write a file — the router was never
 * shown the second part.
 */
function catalogue(agents: AgentDefinition[]): string {
  return agents
    .map((agent) => {
      const tags = agent.tags.length ? ` [${agent.tags.join(', ')}]` : '';
      const tools = agent.tools.length ? agent.tools.join(', ') : 'every tool';
      // Unattended, "ask" is as read-only as "read": nobody is there to approve a change.
      const readOnly = agent.access === 'full' ? '' : '; read-only';
      return `- ${agent.id}: ${agent.description}${tags} (tools: ${tools}; ${agent.maxRounds} rounds${readOnly})`;
    })
    .join('\n');
}

const REPLY_SHAPE = `Reply with JSON only, no prose:
{"agent": "<id from the list>", "title": "<six words or fewer>", "why": "<one short sentence>"}`;

const INSTRUCTIONS = `You route work to specialised agents. ${REPLY_SHAPE}
Choose the single best fit. If nothing fits well, choose the closest and say so in "why".`;

/**
 * The chat's version. It leans hard towards staying put, because a wrong "none" costs nothing —
 * the chat does the work with every tool, in front of the person — while a wrong handoff sends
 * the work to something that cannot finish it, alone, with no way to be told.
 */
const CHAT_INSTRUCTIONS = `You decide whether a message typed into a chat should be handed to one of the specialised agents below, or answered in the chat itself.

The chat has every tool: it reads, writes and edits files and runs commands, and the person can watch it, steer it and tell it to carry on. An agent works alone in the background, sees only this one message, has only the tools listed beside it, and stops when its rounds run out.

Hand the message over only when one agent's description names exactly this job and the agent has every tool the job needs. Otherwise answer "none". Answer "none" for:
- making or changing a program: a feature, a bug fix, a failing test to repair, an application built from nothing — unless an agent's description says that is precisely what it does
- work that needs several kinds of step, such as change, then build, then run to check it
- conversation, questions about this chat, and messages that lean on earlier ones ("continue", "now do the same for the tests")

Decide "needs" first, from the job alone, before looking for an agent: "edit" if code, text or configuration has to be written or changed (an image or a recording that an agent generates does not count), and "run" if anything has to be built, run or tested, including to check that a change worked. Repairing something needs both.

Reply with JSON only, no prose:
{"needs": ["edit", "run"], "agent": "<id from the list, or none>", "title": "<six words or fewer>", "why": "<one short sentence>"}`;

/** Words worth matching on, minus the ones every request contains. */
const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 'is', 'it', 'this', 'that',
  'with', 'my', 'me', 'please', 'can', 'you', 'i', 'we', 'should', 'need', 'want', 'some',
]);

/**
 * Overlap between the request and each agent's own words. Crude on purpose: it exists to be
 * better than "always the first agent", not to be clever.
 */
function score(text: string, agent: AgentDefinition): number {
  const words = new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 2 && !STOPWORDS.has(word))
  );
  if (!words.size) return 0;

  const haystack = `${agent.name} ${agent.description} ${agent.tags.join(' ')}`.toLowerCase();
  let hits = 0;
  for (const word of words) if (haystack.includes(word)) hits += 1;
  // Tags are deliberate labels, so a tag match is worth more than a word buried in prose.
  const tagHits = agent.tags.filter((tag) => words.has(tag.toLowerCase())).length;
  return hits + tagHits * 2;
}

export function guess(text: string): Routed | null {
  const agents = registry.list();
  if (!agents.length) return null;

  const ranked = agents
    .map((agent) => ({ agent, points: score(text, agent) }))
    .sort((a, b) => b.points - a.points);
  const best = ranked[0];

  return {
    agentId: best.agent.id,
    agentName: best.agent.name,
    title: title(text),
    why: best.points > 0 ? `closest match on wording` : `no clear match; picked ${best.agent.name}`,
    guessed: true,
  };
}

/** A task needs a label before it has a result. The first clause of the request is usually it. */
function title(text: string): string {
  const first = text.trim().split(/[.\n!?]/)[0]?.trim() ?? '';
  const short = first.length > 58 ? `${first.slice(0, 55).trimEnd()}…` : first;
  return short || 'Untitled task';
}

interface Answer {
  agent?: unknown;
  needs?: unknown;
  title?: unknown;
  why?: unknown;
}

/** Pulls the object out of a reply that may be fenced, prefixed, or trailed with commentary. */
function parse(reply: string): Answer | null {
  // Asked to answer "none", a model will sometimes say exactly that and nothing else.
  if (/^\W*none\W*$/i.test(reply)) return { agent: 'none' };
  const start = reply.indexOf('{');
  if (start < 0) return null;
  const end = reply.lastIndexOf('}');
  // The whole object, or — when the model stopped one brace short — everything after the opening.
  const candidates = [end > start ? reply.slice(start, end + 1) : null, `${reply.slice(start).trimEnd()}}`];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const value = JSON.parse(candidate);
      if (value && typeof value === 'object') return value as Answer;
    } catch {
      // Try the next reading.
    }
  }
  return null;
}

const trimmed = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const needsOf = (value: unknown): Need[] =>
  Array.isArray(value) ? (['edit', 'run'] as const).filter((need) => value.includes(need)) : [];

/** One routing question to the model. Null when it could not be asked or did not answer in JSON. */
async function ask(
  message: string,
  instructions: string,
  agents: AgentDefinition[],
  deps: RouteDeps,
  signal?: AbortSignal
): Promise<Answer | null> {
  const result = await deps.provider.stream(
    {
      messages: [
        { id: 'route-system', role: 'system', content: `${instructions}\n\nAgents:\n${catalogue(agents)}` },
        { id: 'route-user', role: 'user', content: message },
      ],
      model: deps.model,
      providerId: deps.providerId,
      requestId: 'route',
      // A routing decision is a few tokens; a long answer means it misunderstood the job.
      maxTokens: 256,
      useTools: false,
    },
    () => {},
    undefined,
    signal
  );
  return parse(result.content);
}

const routedTo = (agent: AgentDefinition, answer: Answer, message: string): Routed => ({
  agentId: agent.id,
  agentName: agent.name,
  title: trimmed(answer.title) || title(message),
  why: trimmed(answer.why) || `routed to ${agent.name}`,
  guessed: false,
});

/** For the Agents panel: somebody asked for an agent, so there is always one. */
export async function route(message: string, deps: RouteDeps, signal?: AbortSignal): Promise<Routed | null> {
  const agents = registry.list();
  if (!agents.length) return null;
  if (agents.length === 1) {
    const only = agents[0];
    return { agentId: only.id, agentName: only.name, title: title(message), why: `${only.name} is the only agent installed`, guessed: false };
  }

  let answer: Answer | null;
  try {
    answer = await ask(message, INSTRUCTIONS, agents, deps, signal);
  } catch (error) {
    console.error('[router] the model could not be reached, scoring by hand:', error);
    return guess(message);
  }

  const chosen = trimmed(answer?.agent) ? registry.find(trimmed(answer?.agent)) : null;
  return chosen && answer ? routedTo(chosen, answer, message) : guess(message);
}

/**
 * For a chat turn: hand it to an agent only when one plainly fits, and otherwise keep it.
 *
 * Every way of not getting a clear answer keeps the turn in the chat, which is where it would
 * have gone before routing existed. The model decides whether an agent fits; this code decides
 * whether that agent can do the job, because the model once handed "write this and run it" to
 * an agent that could not write, and a capability is a fact rather than a judgement.
 */
export async function delegate(message: string, deps: RouteDeps, signal?: AbortSignal): Promise<Delegation> {
  const agents = registry.list();
  if (!agents.length) return { kind: 'chat', why: 'no agents are installed' };

  let answer: Answer | null;
  try {
    answer = await ask(message, CHAT_INSTRUCTIONS, agents, deps, signal);
  } catch (error) {
    return { kind: 'chat', why: `the router could not be asked (${(error as Error).message})` };
  }
  if (!answer) return { kind: 'chat', why: 'the router did not answer in JSON' };

  const why = trimmed(answer.why);
  const named = trimmed(answer.agent);
  if (!named || named.toLowerCase() === 'none') return { kind: 'chat', why: why || 'no agent fits' };

  const agent = registry.find(named);
  if (!agent) return { kind: 'chat', why: `the router named "${named}", which is not an installed agent` };

  const missing = needsOf(answer.needs).filter((need) => !canDo(agent, need));
  if (missing.length) {
    const cannot = missing.map((need) => (need === 'edit' ? 'edit files' : 'run commands')).join(' or ');
    return { kind: 'chat', why: `the router chose ${agent.name}, which cannot ${cannot}, and this needs to` };
  }

  return { kind: 'agent', routed: routedTo(agent, answer, message) };
}
